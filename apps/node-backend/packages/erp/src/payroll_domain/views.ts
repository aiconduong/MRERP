// ADR-0183: Bảng lương tháng API (/api/v1/payroll/).
import { type Ctx, type ViewDef, apiError, atomic, currentDb, defineView, drfDateTime, notFound, now, permissionDenied, validationError } from '@mrerp/core'
import { type SheetPersonIn, sheetRows, vnParts } from '../clock_domain/views.js'
import { get_actor_employee, not_admin_sql } from '../people_domain/access.js'
import { MANAGE_PAYROLL } from '../people_domain/capabilities.js'
import { title_sql } from '../people_domain/job_titles.js'
import type { Employee } from '../people_domain/models.js'
import { audit } from '../platform/audit.js'
import {
  type EntryData,
  type PayrollRow,
  type ProfileData,
  computeAutoAttendance,
  computePayrollRow,
  standardDays,
} from './calc.js'

export const PREFIX = '/api/v1/payroll/'
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const db = () => currentDb()
const bad = (message: string) => apiError(400, message, 'validation_error')
const conflict = (message: string) => apiError(409, message, 'conflict')
const isManager = (ctx: Ctx, e: Employee) => e.rank === 'ceo' || !!(ctx.user as any).is_superuser || ctx.user.hasPerm(MANAGE_PAYROLL)

function parseMonth(raw: unknown, fallback?: string): string {
  if ((raw === undefined || raw === null || raw === '') && fallback) return fallback
  const s = String(raw ?? '')
  if (!MONTH_RE.test(s)) throw bad('Tháng không hợp lệ (định dạng YYYY-MM)')
  return s
}

function cmpCode(a: string, b: string) {
  const na = /^([A-Za-z]+)(\d+)$/.exec(a), nb = /^([A-Za-z]+)(\d+)$/.exec(b)
  if (na && nb && na[1] === nb[1]) return Number(na[2]) - Number(nb[2])
  return a.localeCompare(b)
}

function nonNegInt(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw validationError({ [field]: 'Phải là số nguyên không âm' })
  return v
}

function nullableNonNegInt(v: unknown, field: string): number | null {
  if (v === null) return null
  return nonNegInt(v, field)
}

function nullableHalfStep(v: unknown, field: string): number | null {
  if (v === null) return null
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || Math.round(v * 2) !== v * 2) {
    throw validationError({ [field]: 'Phải là số không âm, bội số 0,5' })
  }
  return v
}

function optString(v: unknown, field: string, max = 500): string {
  if (typeof v !== 'string') throw validationError({ [field]: 'Chuỗi không hợp lệ' })
  return v.trim().slice(0, max)
}

interface EmpRow extends SheetPersonIn {
  code: string
  name: string
  employment_status: string
}

interface ProfileRow {
  employee_id: string
  base_salary: string
  responsibility_allowance: string
  other_allowance: string
  phone_allowance: string
  bhxh_enabled: boolean
  bhxh_salary: string
  official_on: string | null
  payment_method: 'transfer' | 'cash'
}

interface EntryRow {
  employee_id: string
  kpi_win: string
  kpi_ads: string
  bonus_holiday: string
  bonus_week_month: string
  bonus_quarter: string
  add_other: string
  add_other_reason: string
  minus_other: string
  minus_other_reason: string
  reduce_85: boolean
  reduce_reason: string
  paid: string
  note: string
  days_official: string | null
  days_probation: string | null
  days_t3: string | null
  late_count: number | null
  company_transfer: string | null
}

function toProfile(r: ProfileRow | undefined, fallbackOfficialOn: string | null): ProfileData {
  if (!r) {
    return {
      base_salary: 0,
      responsibility_allowance: 0,
      other_allowance: 0,
      phone_allowance: 0,
      bhxh_enabled: false,
      bhxh_salary: 5_700_000,
      official_on: fallbackOfficialOn,
      payment_method: 'transfer',
    }
  }
  return {
    base_salary: Number(r.base_salary),
    responsibility_allowance: Number(r.responsibility_allowance),
    other_allowance: Number(r.other_allowance),
    phone_allowance: Number(r.phone_allowance),
    bhxh_enabled: Boolean(r.bhxh_enabled),
    bhxh_salary: Number(r.bhxh_salary),
    official_on: r.official_on ?? fallbackOfficialOn,
    payment_method: r.payment_method,
  }
}

function toEntry(r: EntryRow | undefined): EntryData {
  if (!r) {
    return {
      kpi_win: 0, kpi_ads: 0, bonus_holiday: 0, bonus_week_month: 0, bonus_quarter: 0,
      add_other: 0, add_other_reason: '', minus_other: 0, minus_other_reason: '',
      reduce_85: false, reduce_reason: '', paid: 0, note: '',
      days_official: null, days_probation: null, days_t3: null, late_count: null, company_transfer: null,
    }
  }
  return {
    kpi_win: Number(r.kpi_win),
    kpi_ads: Number(r.kpi_ads),
    bonus_holiday: Number(r.bonus_holiday),
    bonus_week_month: Number(r.bonus_week_month),
    bonus_quarter: Number(r.bonus_quarter),
    add_other: Number(r.add_other),
    add_other_reason: r.add_other_reason ?? '',
    minus_other: Number(r.minus_other),
    minus_other_reason: r.minus_other_reason ?? '',
    reduce_85: Boolean(r.reduce_85),
    reduce_reason: r.reduce_reason ?? '',
    paid: Number(r.paid),
    note: r.note ?? '',
    days_official: r.days_official !== null ? Number(r.days_official) : null,
    days_probation: r.days_probation !== null ? Number(r.days_probation) : null,
    days_t3: r.days_t3 !== null ? Number(r.days_t3) : null,
    late_count: r.late_count !== null ? Number(r.late_count) : null,
    company_transfer: r.company_transfer !== null ? Number(r.company_transfer) : null,
  }
}

const TOTAL_FIELDS = [
  'days_official', 'days_probation', 'days_t3', 'late_count',
  'base_salary', 'byDays', 'trial', 'first3', 'responsibility_allowance', 'other_allowance', 'phone_allowance',
  'kpi_win', 'kpi_ads', 'bonus_holiday', 'bonus_week_month', 'bonus_quarter', 'add_other', 'gross',
  'bhxh', 'late_fine', 'minus_other', 'net', 'paid', 'due', 'company_transfer', 'cash', 'bank',
] as const

function sumTotals(rows: PayrollRow[]) {
  const totals = Object.fromEntries(TOTAL_FIELDS.map(k => [k, 0])) as Record<(typeof TOTAL_FIELDS)[number], number>
  for (const r of rows) {
    for (const k of TOTAL_FIELDS) totals[k] += Number(r[k] ?? 0)
  }
  return totals
}

async function computeMonthRows(month: string, onlyEmployeeId?: string): Promise<PayrollRow[]> {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const from = `${month}-01`
  const to = `${month}-${String(last).padStart(2, '0')}`
  const today = vnParts(now()).date

  const whereEmp = onlyEmployeeId ? 'e.uuid = $3' : 'TRUE'
  const empParams = onlyEmployeeId ? [from, to, onlyEmployeeId] : [from, to]
  const people = (await db().query<EmpRow>(
    `SELECT e.uuid, e.employee_code AS code, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS name,
       ${title_sql()} AS title, t.name AS team, COALESCE(e.org_block, '') AS block, e.market,
       e.employment_status,
       CASE WHEN e.employment_status = 'probation' THEN 'probation' ELSE 'official' END AS status,
       to_char(e.joined_on, 'YYYY-MM-DD') AS joined_on
     FROM people_domain_employee e
     LEFT JOIN people_domain_team t ON t.uuid = e.team_id
     WHERE ${not_admin_sql('e')} AND (e.joined_on IS NULL OR e.joined_on <= $2) AND (
       e.employment_status IN ('probation', 'official')
       OR (
         e.employment_status IN ('terminated', 'paused')
         AND EXISTS (
           SELECT 1 FROM people_domain_employmenttransition tr
           WHERE tr.employee_id = e.uuid AND tr.to_status = e.employment_status
             AND (tr.effective_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date >= $1
         )
       )
     ) AND ${whereEmp}`,
    empParams,
  )).rows.sort((a, b) => cmpCode(a.code, b.code))

  if (!people.length) return []

  const ids = people.map(p => p.uuid)
  const [profilesRes, entriesRes, officialRes, leaveTransRes] = await Promise.all([
    db().query<ProfileRow>(
      `SELECT employee_id, base_salary, responsibility_allowance, other_allowance, phone_allowance,
         bhxh_enabled, bhxh_salary, to_char(official_on, 'YYYY-MM-DD') AS official_on, payment_method
       FROM payroll_domain_profile WHERE employee_id = ANY($1)`,
      [ids],
    ),
    db().query<EntryRow>(
      `SELECT employee_id, kpi_win, kpi_ads, bonus_holiday, bonus_week_month, bonus_quarter,
         add_other, add_other_reason, minus_other, minus_other_reason, reduce_85, reduce_reason,
         paid, note, days_official, days_probation, days_t3, late_count, company_transfer
       FROM payroll_domain_entry WHERE employee_id = ANY($1) AND month = $2`,
      [ids, from],
    ),
    db().query<{ employee_id: string; d: string }>(
      `SELECT employee_id, to_char(min(effective_at AT TIME ZONE 'Asia/Ho_Chi_Minh'), 'YYYY-MM-DD') AS d
       FROM people_domain_employmenttransition
       WHERE from_status = 'probation' AND to_status = 'official' AND employee_id = ANY($1)
       GROUP BY employee_id`,
      [ids],
    ),
    db().query<{ employee_id: string; from_status: string; left_date: string }>(
      `SELECT DISTINCT ON (employee_id) employee_id, from_status,
         to_char(effective_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS left_date
       FROM people_domain_employmenttransition
       WHERE employee_id = ANY($1) AND to_status IN ('terminated', 'paused')
       ORDER BY employee_id, effective_at DESC`,
      [ids],
    ),
  ])

  const profileMap = new Map(profilesRes.rows.map(r => [r.employee_id, r]))
  const entryMap = new Map(entriesRes.rows.map(r => [r.employee_id, r]))
  const officialMap = new Map(officialRes.rows.map(r => [r.employee_id, r.d]))
  const leaveMap = new Map(leaveTransRes.rows.map(r => [r.employee_id, r]))

  const resolved = people.map(p => {
    const profile = toProfile(profileMap.get(p.uuid), officialMap.get(p.uuid) ?? null)
    const inactive = p.employment_status === 'terminated' || p.employment_status === 'paused'
    const leftInfo = inactive ? leaveMap.get(p.uuid) : undefined
    const baseStatus: 'probation' | 'official' = inactive
      ? (leftInfo?.from_status === 'probation' ? 'probation' : 'official')
      : (p.employment_status === 'probation' ? 'probation' : 'official')
    const sheetStatus: 'probation' | 'official' = profile.official_on && profile.official_on > to ? 'probation' : baseStatus
    const inactiveAfter = inactive ? (leftInfo?.left_date ?? null) : null
    return { p, profile, sheetStatus, inactiveAfter }
  })

  const built = await sheetRows(resolved.map(x => ({ ...x.p, status: x.sheetStatus })), month, today)
  const sheetByEmp = new Map(built.rows.map(r => [r.id, r]))
  const standard = standardDays(month)

  return resolved.map(({ p, profile, sheetStatus, inactiveAfter }) => {
    const entry = toEntry(entryMap.get(p.uuid))
    const sRow = sheetByEmp.get(p.uuid) ?? null
    const offs = built.offs.get(p.uuid) ?? {}
    const lates = built.lates.get(p.uuid) ?? new Set<string>()
    const autoAtt = computeAutoAttendance({
      month,
      cutoff: built.cutoff,
      today,
      holSet: built.holSet,
      days: built.days,
      row: sRow,
      offs,
      lates,
      status: sheetStatus,
      joined_on: p.joined_on,
      official_on: profile.official_on,
      inactive_after: inactiveAfter,
    })
    return computePayrollRow(
      {
        employee_uuid: p.uuid,
        code: p.code,
        name: p.name,
        title: p.title,
        department: p.team ?? '',
        block: p.block,
        market: p.market,
        joined_on: p.joined_on,
      },
      standard,
      autoAtt,
      profile,
      entry,
    )
  })
}

async function getLockedMonth(month: string) {
  const r = (await db().query<{ locked_at: string; rows: PayrollRow[] }>(
    'SELECT locked_at, rows FROM payroll_domain_month WHERE month = $1',
    [`${month}-01`],
  )).rows[0]
  return r ?? null
}

async function ensureEmployee(uuid: string) {
  if (!UUID_RE.test(uuid)) throw notFound('Không tìm thấy nhân sự')
  const r = (await db().query<{ uuid: string }>('SELECT uuid FROM people_domain_employee WHERE uuid = $1', [uuid])).rows[0]
  if (!r) throw notFound('Không tìm thấy nhân sự')
}

async function month_get(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  if (!isManager(ctx, actor)) throw permissionDenied('Chỉ HCNS và CEO được xem bảng lương')
  const month = parseMonth(ctx.query?.month, vnParts(now()).date.slice(0, 7))
  const locked = await getLockedMonth(month)
  const rows = locked ? locked.rows : await computeMonthRows(month)
  return {
    month,
    standard: standardDays(month),
    locked: !!locked,
    locked_at: locked ? drfDateTime(locked.locked_at) : null,
    rows,
    totals: sumTotals(rows),
  }
}

async function entry_patch(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  if (!isManager(ctx, actor)) throw permissionDenied('Chỉ HCNS và CEO được sửa bảng lương')
  const month = parseMonth(ctx.query?.month)
  const empId = ctx.params.employee_uuid
  await ensureEmployee(empId)
  const d = ctx.data ?? {}
  const from = `${month}-01`
  const locked = await getLockedMonth(month)
  if (locked) {
    const keys = Object.keys(d)
    if (!keys.length || keys.some(k => k !== 'paid' && k !== 'note')) {
      throw conflict('Bảng lương tháng này đã chốt')
    }
    const idx = locked.rows.findIndex(r => r.employee_uuid === empId)
    if (idx === -1) throw notFound('Nhân sự không có trong bản chốt tháng này')
    const cur = locked.rows[idx]
    const nextPaid = 'paid' in d ? nonNegInt(d.paid, 'paid') : cur.paid
    const nextNote = 'note' in d ? optString(d.note, 'note') : cur.note
    const updatedRow: PayrollRow = { ...cur, paid: nextPaid, note: nextNote, due: cur.net - nextPaid }
    const nextRows = locked.rows.map((r, i) => (i === idx ? updatedRow : r))
    await atomic(async () => {
      await db().query(
        `INSERT INTO payroll_domain_entry (employee_id, month, paid, note, updated_by_id, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (employee_id, month) DO UPDATE SET
           paid = EXCLUDED.paid, note = EXCLUDED.note, updated_by_id = EXCLUDED.updated_by_id, updated_at = EXCLUDED.updated_at`,
        [empId, from, nextPaid, nextNote, actor.uuid, now()],
      )
      await db().query('UPDATE payroll_domain_month SET rows = $2 WHERE month = $1', [from, JSON.stringify(nextRows)])
      await audit(ctx, { actorId: ctx.user.id, action: 'payroll.entry.updated', targetType: 'payroll_entry', targetUuid: empId, changes: { month, fields: keys, locked: true } })
    })
    return updatedRow
  }

  const curRow = (await db().query<EntryRow>(
    `SELECT employee_id, kpi_win, kpi_ads, bonus_holiday, bonus_week_month, bonus_quarter,
       add_other, add_other_reason, minus_other, minus_other_reason, reduce_85, reduce_reason,
       paid, note, days_official, days_probation, days_t3, late_count, company_transfer
     FROM payroll_domain_entry WHERE employee_id = $1 AND month = $2`,
    [empId, from],
  )).rows[0]
  const next = toEntry(curRow)

  const intFields = ['kpi_win', 'kpi_ads', 'bonus_holiday', 'bonus_week_month', 'bonus_quarter', 'add_other', 'minus_other', 'paid'] as const
  for (const k of intFields) {
    if (k in d) next[k] = nonNegInt(d[k], k)
  }
  if ('company_transfer' in d) next.company_transfer = nullableNonNegInt(d.company_transfer, 'company_transfer')
  if ('late_count' in d) next.late_count = nullableNonNegInt(d.late_count, 'late_count')
  if ('days_official' in d) next.days_official = nullableHalfStep(d.days_official, 'days_official')
  if ('days_probation' in d) next.days_probation = nullableHalfStep(d.days_probation, 'days_probation')
  if ('days_t3' in d) next.days_t3 = nullableHalfStep(d.days_t3, 'days_t3')
  if ('reduce_85' in d) {
    if (typeof d.reduce_85 !== 'boolean') throw validationError({ reduce_85: 'Giá trị reduce_85 không hợp lệ' })
    next.reduce_85 = d.reduce_85
  }
  for (const k of ['add_other_reason', 'minus_other_reason', 'reduce_reason', 'note'] as const) {
    if (k in d) next[k] = optString(d[k], k)
  }

  if (next.add_other > 0 && !next.add_other_reason.trim()) throw validationError({ add_other_reason: 'Vui lòng nhập lý do cộng khác' })
  if (next.minus_other > 0 && !next.minus_other_reason.trim()) throw validationError({ minus_other_reason: 'Vui lòng nhập lý do trừ khác' })
  if (next.reduce_85 && !next.reduce_reason.trim()) throw validationError({ reduce_reason: 'Vui lòng nhập lý do giảm 85%' })

  await atomic(async () => {
    await db().query(
      `INSERT INTO payroll_domain_entry (
         employee_id, month, kpi_win, kpi_ads, bonus_holiday, bonus_week_month, bonus_quarter,
         add_other, add_other_reason, minus_other, minus_other_reason, reduce_85, reduce_reason,
         paid, note, days_official, days_probation, days_t3, late_count, company_transfer, updated_by_id, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
       ON CONFLICT (employee_id, month) DO UPDATE SET
         kpi_win = EXCLUDED.kpi_win, kpi_ads = EXCLUDED.kpi_ads,
         bonus_holiday = EXCLUDED.bonus_holiday, bonus_week_month = EXCLUDED.bonus_week_month,
         bonus_quarter = EXCLUDED.bonus_quarter, add_other = EXCLUDED.add_other,
         add_other_reason = EXCLUDED.add_other_reason, minus_other = EXCLUDED.minus_other,
         minus_other_reason = EXCLUDED.minus_other_reason, reduce_85 = EXCLUDED.reduce_85,
         reduce_reason = EXCLUDED.reduce_reason, paid = EXCLUDED.paid, note = EXCLUDED.note,
         days_official = EXCLUDED.days_official, days_probation = EXCLUDED.days_probation,
         days_t3 = EXCLUDED.days_t3, late_count = EXCLUDED.late_count,
         company_transfer = EXCLUDED.company_transfer, updated_by_id = EXCLUDED.updated_by_id, updated_at = EXCLUDED.updated_at`,
      [
        empId, from, next.kpi_win, next.kpi_ads, next.bonus_holiday, next.bonus_week_month, next.bonus_quarter,
        next.add_other, next.add_other_reason, next.minus_other, next.minus_other_reason, next.reduce_85, next.reduce_reason,
        next.paid, next.note, next.days_official, next.days_probation, next.days_t3, next.late_count, next.company_transfer,
        actor.uuid, now(),
      ],
    )
    await audit(ctx, { actorId: ctx.user.id, action: 'payroll.entry.updated', targetType: 'payroll_entry', targetUuid: empId, changes: { month, fields: Object.keys(d) } })
  })

  const rows = await computeMonthRows(month, empId)
  return rows[0] ?? null
}

async function profile_patch(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  if (!isManager(ctx, actor)) throw permissionDenied('Chỉ HCNS và CEO được sửa hồ sơ lương')
  const empId = ctx.params.employee_uuid
  await ensureEmployee(empId)

  const d = ctx.data ?? {}
  const curRow = (await db().query<ProfileRow>(
    `SELECT employee_id, base_salary, responsibility_allowance, other_allowance, phone_allowance,
       bhxh_enabled, bhxh_salary, to_char(official_on, 'YYYY-MM-DD') AS official_on, payment_method
     FROM payroll_domain_profile WHERE employee_id = $1`,
    [empId],
  )).rows[0]
  const next = toProfile(curRow, null)

  for (const k of ['base_salary', 'responsibility_allowance', 'other_allowance', 'phone_allowance', 'bhxh_salary'] as const) {
    if (k in d) next[k] = nonNegInt(d[k], k)
  }
  if ('bhxh_enabled' in d) {
    if (typeof d.bhxh_enabled !== 'boolean') throw validationError({ bhxh_enabled: 'Giá trị bhxh_enabled không hợp lệ' })
    next.bhxh_enabled = d.bhxh_enabled
  }
  if ('official_on' in d) {
    if (d.official_on === null || d.official_on === '') next.official_on = null
    else if (typeof d.official_on !== 'string' || !DATE_RE.test(d.official_on) || Number.isNaN(Date.parse(`${d.official_on}T00:00:00Z`))) {
      throw validationError({ official_on: 'Ngày chính thức không hợp lệ' })
    } else next.official_on = d.official_on
  }
  if ('payment_method' in d) {
    if (d.payment_method !== 'transfer' && d.payment_method !== 'cash') {
      throw validationError({ payment_method: 'Hình thức trả lương không hợp lệ' })
    }
    next.payment_method = d.payment_method
  }

  await atomic(async () => {
    await db().query(
      `INSERT INTO payroll_domain_profile (
         employee_id, base_salary, responsibility_allowance, other_allowance, phone_allowance,
         bhxh_enabled, bhxh_salary, official_on, payment_method, updated_by_id, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (employee_id) DO UPDATE SET
         base_salary = EXCLUDED.base_salary,
         responsibility_allowance = EXCLUDED.responsibility_allowance,
         other_allowance = EXCLUDED.other_allowance,
         phone_allowance = EXCLUDED.phone_allowance,
         bhxh_enabled = EXCLUDED.bhxh_enabled,
         bhxh_salary = EXCLUDED.bhxh_salary,
         official_on = EXCLUDED.official_on,
         payment_method = EXCLUDED.payment_method,
         updated_by_id = EXCLUDED.updated_by_id,
         updated_at = EXCLUDED.updated_at`,
      [
        empId, next.base_salary, next.responsibility_allowance, next.other_allowance, next.phone_allowance,
        next.bhxh_enabled, next.bhxh_salary, next.official_on, next.payment_method, actor.uuid, now(),
      ],
    )
    await audit(ctx, { actorId: ctx.user.id, action: 'payroll.profile.updated', targetType: 'payroll_profile', targetUuid: empId, changes: { fields: Object.keys(d) } })
  })

  return { employee_uuid: empId, ...next }
}

async function month_lock(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  if (!isManager(ctx, actor)) throw permissionDenied('Chỉ HCNS và CEO được chốt bảng lương')
  const month = parseMonth(ctx.data?.month)
  if (await getLockedMonth(month)) throw conflict('Bảng lương tháng này đã chốt')
  const rows = await computeMonthRows(month)
  const lockedAt = now()
  await atomic(async () => {
    await db().query(
      'INSERT INTO payroll_domain_month (month, locked_at, locked_by_id, rows) VALUES ($1, $2, $3, $4)',
      [`${month}-01`, lockedAt, actor.uuid, JSON.stringify(rows)],
    )
    await audit(ctx, { actorId: ctx.user.id, action: 'payroll.month.locked', targetType: 'payroll_month', targetUuid: actor.uuid, changes: { month, count: rows.length } })
  })
  return { month, standard: standardDays(month), locked: true, locked_at: drfDateTime(lockedAt.toISOString()), rows, totals: sumTotals(rows) }
}

async function month_unlock(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  if (!isManager(ctx, actor)) throw permissionDenied('Chỉ HCNS và CEO được mở chốt bảng lương')
  const month = parseMonth(ctx.data?.month)
  await atomic(async () => {
    const res = await db().query('DELETE FROM payroll_domain_month WHERE month = $1 RETURNING month', [`${month}-01`])
    if (!res.rowCount) throw conflict('Bảng lương tháng này chưa chốt')
    await audit(ctx, { actorId: ctx.user.id, action: 'payroll.month.unlocked', targetType: 'payroll_month', targetUuid: actor.uuid, changes: { month } })
  })
  return { month, locked: false }
}

async function mine_get(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  const month = parseMonth(ctx.query?.month, vnParts(now()).date.slice(0, 7))
  const locked = await getLockedMonth(month)
  if (!locked) return { month, locked: false, locked_at: null, row: null }
  const row = locked.rows.find(r => r.employee_uuid === actor.uuid) ?? null
  return { month, locked: true, locked_at: drfDateTime(locked.locked_at), row }
}

export const MonthView = defineView({ get: month_get })
export const EntryView = defineView({ patch: entry_patch })
export const ProfileView = defineView({ patch: profile_patch })
export const LockView = defineView({ post: month_lock })
export const UnlockView = defineView({ post: month_unlock })
export const MineView = defineView({ get: mine_get })

export const views: [string, ViewDef][] = [
  ['month/', MonthView],
  ['month/<uuid:employee_uuid>/', EntryView],
  ['profile/<uuid:employee_uuid>/', ProfileView],
  ['month/lock/', LockView],
  ['month/unlock/', UnlockView],
  ['mine/', MineView],
]
