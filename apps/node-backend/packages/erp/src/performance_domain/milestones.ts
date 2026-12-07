// Port of performance_domain/milestones.py: monthly targets and indicative KPI awards; never payroll writes.
import { randomUUID } from 'node:crypto'
import { atomic, authUser, choiceField, charField, currentDb, defineView, intField, localDate, notFound, now, permissionDenied, respond, userById, uuidField, validationError } from '@mrerp/core'
import type { Ctx, Errors, RequestUser } from '@mrerp/core'
import { PyDecimal, pyFloatStr } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyDiv } from '../../../core/src/extra/crm-cpqc-py.js'
import { drfJsonDateTime, pyIsoUtc } from '../../../core/src/extra/crm-facebook-helpers.js'
import { get_actor_employee } from '../people_domain/access.js'
import { excluded_ads_employees } from '../people_domain/ads_participation.js'
import type { Employee } from '../people_domain/models.js'
import { notify } from '../dashboard_domain/services.js'
import { COMPANY, MANAGE, OWN, can_manage, teams } from './access.js'
import type { MonthlyMilestone } from './models.js'
import { MonthField_run_validation, monthField } from './serializers.js'

export const TIERS: [number, string][] = [
  [100_000_000, '3'], [130_000_000, '3.5'], [210_000_000, '4'], [300_000_000, '4.5'], [400_000_000, '5'], [500_000_000, '6'], [600_000_000, '6.5'],
]

/** award(actual) -> [rate, bonus]: the non-progressive tier rate and the rounded bonus (ROUND_HALF_UP). */
export function award(actual: PyDecimal): [PyDecimal, PyDecimal] {
  const tier = [...TIERS].reverse().find(([floor]) => actual.ge(floor))
  const rate = tier ? PyDecimal.of(tier[1]) : PyDecimal.of(0)
  const base = PyDecimal.of(0).gt(actual) ? PyDecimal.of(0) : actual
  return [rate, pyDiv(base.mul(rate), PyDecimal.of(100)).quantize('1', 'ROUND_HALF_UP')]
}

const fail = (errors: Errors) => { if (Object.keys(errors).length) throw validationError(errors as any) }

/** class Submit(serializers.Serializer) */
export function Submit(data: any): { month: string; target: number; note: string; version: number } {
  const errors: Errors = {}
  const month = monthField(data, 'month', errors)
  const target = choiceField(data, 'target', errors, TIERS.map(([floor]) => String(floor)))
  const note = charField(data, 'note', errors, { maxLength: 1000, allowBlank: true, default: '' })
  const version = intField(data, 'version', errors, { min: 0, default: 0 })
  fail(errors)
  return { month: month as string, target: Number(target), note: note as string, version: version as number }
}

/** class Decide(serializers.Serializer) */
export function Decide(data: any): { uuid: string; version: number; action: 'approve' | 'return'; reason: string } {
  const errors: Errors = {}
  const uuid = uuidField(data, 'uuid', errors)
  const version = intField(data, 'version', errors, { min: 1 })
  const action = choiceField(data, 'action', errors, ['approve', 'return'] as const)
  const reason = charField(data, 'reason', errors, { maxLength: 1000, allowBlank: true, default: '' })
  fail(errors)
  return { uuid: uuid as string, version: version as number, action: action as 'approve' | 'return', reason: reason as string }
}

export interface MilestoneQuery { where: string; params: unknown[] }

/** scope(user): SQL condition on performance_domain_monthlymilestone `m` joined to its employee `me`. */
export async function scope(user: RequestUser): Promise<MilestoneQuery> {
  const actor = await get_actor_employee(user)
  if (user.hasPerm(COMPANY)) return { where: 'TRUE', params: [] }
  const params: unknown[] = []
  const allowed: string[] = []
  if (user.hasPerm(OWN)) { params.push(actor.uuid); allowed.push(`m.employee_id = $${params.length}`) }
  if (user.hasPerm(MANAGE)) {
    params.push(await teams(user))
    const t = `$${params.length}::uuid[]`
    params.push(actor.uuid)
    allowed.push(`(m.team_id = ANY(${t}) AND me.team_id = ANY(${t}) AND NOT (m.employee_id = $${params.length}))`)
  }
  if (!user.hasPerm(OWN) && !user.hasPerm(MANAGE)) throw permissionDenied('Không có quyền đánh giá.')
  return { where: `(${allowed.join(' OR ')})`, params }
}

/** The snapshot row (RankingSnapshot) and its ads_data["profit"]["results"] metrics, first one per employee_uuid. */
interface Snapshot {
  id: number
  generation: number
  ads_generation: number
  ads_failed: boolean
  ads_updated_at: string | null
}
interface Metric { metric: Record<string, unknown>; sales: string | null; ad_cost: string | null }

/** str(<json value>) as Django sees it after json.loads: strings as is, ints as digits, floats via repr. */
function pyStrJson(text: string | null): string {
  if (text === null) return 'None'
  if (text.startsWith('"')) return JSON.parse(text) as string
  if (text === 'true') return 'True'
  if (text === 'false') return 'False'
  if (text === 'null') return 'None'
  if (/^-?\d+$/.test(text)) return text
  if (/^-?\d/.test(text)) return pyFloatStr(Number(text))
  return text // dict / list: never a valid Decimal
}

/** Python truthiness of a JSON value. */
const truthy = (v: unknown) => !(v === null || v === undefined || v === false || v === 0 || v === ''
  || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length))

async function metrics_of(snapshot: Snapshot | null): Promise<Map<string, Metric>> {
  const out = new Map<string, Metric>()
  if (!snapshot) return out
  const rows = (await currentDb().query<{ metric: unknown; sales: string | null; ad_cost: string | null }>(
    `SELECT e.elem AS metric, (e.elem->'sales')::text AS sales, (e.elem->'ad_cost')::text AS ad_cost
     FROM rewards_domain_rankingsnapshot s
     CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.ads_data->'profit'->'results') = 'array'
       THEN s.ads_data->'profit'->'results' ELSE '[]'::jsonb END) WITH ORDINALITY AS e(elem, ord)
     WHERE s.id = $1 ORDER BY e.ord`, [snapshot.id])).rows
  for (const r of rows) {
    const m = r.metric
    if (m === null || typeof m !== 'object' || Array.isArray(m)) continue
    const key = (m as Record<string, unknown>).employee_uuid
    if (typeof key === 'string' && !out.has(key)) out.set(key, { metric: m as Record<string, unknown>, sales: r.sales, ad_cost: r.ad_cost })
  }
  return out
}

interface Row extends MonthlyMilestone {
  employee_name: string
  employee_code: string
  employee_team_id: string | null
  employee_status: string
  team_name: string | null
  approver_name: string | null
}

export async function output(row: Row, user: RequestUser, snapshot: Snapshot | null, metrics: Map<string, Metric>, sync_error = false) {
  const found = metrics.get(String(row.employee_id))
  const metric = found?.metric ?? {}
  let actual: PyDecimal | null = null, rate: PyDecimal | null = null, bonus: PyDecimal | null = null
  let sales: PyDecimal | null = null, cost: PyDecimal | null = null
  try {
    sales = PyDecimal.of(pyStrJson(found?.sales ?? null))
    cost = PyDecimal.of(pyStrJson(found?.ad_cost ?? null))
    if (sales.isFinite() && cost.isFinite()) {
      actual = sales.sub(cost)
      ;[rate, bonus] = award(actual)
    }
  } catch { /* InvalidOperation, ValueError, TypeError */ }
  const current = `${localDate(now()).slice(0, 7)}-01`
  const provisional = row.month >= current || !truthy(metric.complete) || !snapshot || snapshot.ads_failed
    || snapshot.ads_generation < snapshot.generation || sync_error
  const approved = actual !== null && row.status === 'approved'
  let shortfall: string | null = null
  if (approved) {
    const diff = PyDecimal.of(row.target).sub(actual!)
    shortfall = PyDecimal.of(0).gt(diff) ? '0' : diff.toString()
  }
  return {
    uuid: String(row.uuid), employee_uuid: String(row.employee_id), employee_name: row.employee_name,
    // Overview placeholders are unsaved and may have no required Team FK.
    employee_code: row.employee_code, team_name: row.team_id ? row.team_name : '', month: String(row.month).slice(0, 7), target: String(row.target), status: row.status,
    note: row.note, reason: row.reason, version: row.version, history: row.history,
    can_decide: row.status === 'pending' && await can_manage(user, { employee_id: row.employee_id, team_id: row.team_id, employee: { team_id: row.employee_team_id, employment_status: row.employee_status } }),
    sales: actual !== null ? sales!.toString() : null, cpqc: actual !== null ? cost!.toString() : null,
    actual: actual !== null ? actual.toString() : null, rate: rate !== null ? rate.toString() : null,
    bonus: bonus !== null ? bonus.toString() : null, provisional: !!provisional,
    met: approved ? actual!.ge(row.target) : null,
    shortfall,
    source: 'facebook_sheet', updated_at: snapshot ? drfJsonDateTime(snapshot.ads_updated_at) : null,
    policy: 'ads-kpi-v1', approver: row.approver_name ?? null,
  }
}

const ROW_SELECT = `SELECT m.*, me.display_name AS employee_name, me.employee_code, me.team_id AS employee_team_id, me.employment_status AS employee_status,
    mt.name AS team_name, ma.display_name AS approver_name
  FROM performance_domain_monthlymilestone m
  JOIN people_domain_employee me ON me.uuid = m.employee_id
  LEFT JOIN people_domain_team mt ON mt.uuid = m.team_id
  LEFT JOIN people_domain_employee ma ON ma.uuid = m.approver_id`

/** excluded_ads_employees() as primary keys for an SQL exclusion (invalid UUIDs raise, as Django's pk__in does). */
function excludedKeys(): string[] {
  return [...excluded_ads_employees()].map(v => {
    const hex = v.replace(/urn:/g, '').replace(/uuid:/g, '').replace(/^[{}]+|[{}]+$/g, '').replace(/-/g, '')
    if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw new Error(`“${v}” is not a valid UUID.`)
    const h = hex.toLowerCase()
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  })
}

async function milestones_get(ctx: Ctx) {
  const user = ctx.user as RequestUser
  const month = MonthField_run_validation(ctx.query.month ?? null)
  const q = await scope(user)
  const excluded = excludedKeys()
  const db = currentDb()
  const snapshot = (await db.query<Snapshot>(
    'SELECT id, generation, ads_generation, ads_failed, ads_updated_at FROM rewards_domain_rankingsnapshot WHERE month = $1 ORDER BY id ASC LIMIT 1',
    [month.slice(0, 7)])).rows[0] ?? null
  const sync_error = (await db.query('SELECT 1 FROM rewards_domain_rankingsyncstate WHERE id = 1 AND error = true')).rows.length > 0
  const n = q.params.length
  const rows = (await db.query<Row>(
    `${ROW_SELECT} WHERE ${q.where} AND m.month = $${n + 1} AND NOT (m.employee_id = ANY($${n + 2}::uuid[])) ORDER BY me.employee_code ASC`,
    [...q.params, month, excluded])).rows
  const metrics = await metrics_of(snapshot)
  const actor = await get_actor_employee(user)
  const params: unknown[] = []
  let allowed = 'TRUE'
  if (!user.hasPerm(COMPANY)) {
    const parts = ['FALSE']
    if (user.hasPerm(OWN)) { params.push(actor.uuid); parts.push(`e.uuid = $${params.length}`) }
    if (user.hasPerm(MANAGE)) {
      params.push(await teams(user))
      const t = params.length
      params.push(actor.uuid)
      parts.push(`(e.team_id = ANY($${t}::uuid[]) AND NOT (e.uuid = $${params.length}))`)
    }
    allowed = `(${parts.join(' OR ')})`
  }
  params.push(excluded)
  const employees = (await db.query<Employee & { team_name: string | null }>(
    `SELECT e.*, t.name AS team_name FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id
     WHERE e.employment_status IN ('official', 'probation') AND ${allowed} AND NOT (e.uuid = ANY($${params.length}::uuid[]))
     ORDER BY e.employee_code ASC`, params)).rows
  const registered = new Map(rows.map(r => [r.employee_id, r]))
  const overview = []
  for (const employee of employees) {
    let row = registered.get(employee.uuid)
    const missing = row === undefined
    if (missing) {
      row = {
        created_at: '', updated_at: '', uuid: randomUUID(), employee_id: employee.uuid, team_id: employee.team_id, month, target: 0, status: 'none',
        note: '', reason: '', approver_id: null, version: 1, history: [], employee_name: employee.display_name, employee_code: employee.employee_code,
        employee_team_id: employee.team_id, employee_status: employee.employment_status, team_name: employee.team_name, approver_name: null,
      }
    }
    const item: Record<string, unknown> = await output(row!, user, snapshot, metrics, sync_error)
    if (missing) Object.assign(item, { uuid: null, target: null, version: 0, can_decide: false })
    overview.push(item)
  }
  const results = []
  for (const r of rows) results.push(await output(r, user, snapshot, metrics, sync_error))
  let can_register = !excluded_ads_employees().has(String(actor.uuid)) && user.hasPerm(OWN) && !!actor.team_id
  if (can_register) {
    can_register = !!(await db.query<{ is_active: boolean }>('SELECT is_active FROM people_domain_team WHERE uuid = $1', [actor.team_id])).rows[0]?.is_active
  }
  return respond(200, {
    overview, results, can_register,
    tiers: TIERS.map(([floor, rate]) => ({ target: String(floor), rate })),
  }, { 'cache-control': 'no-store' })
}

/** f"{month:%m/%Y}" */
const monthLabel = (month: string) => `${month.slice(5, 7)}/${month.slice(0, 4)}`

async function milestones_post(ctx: Ctx) {
  const user = ctx.user as RequestUser
  const actor = await get_actor_employee(user)
  const db0 = currentDb()
  const teamActive = actor.team_id
    ? !!(await db0.query<{ is_active: boolean }>('SELECT is_active FROM people_domain_team WHERE uuid = $1', [actor.team_id])).rows[0]?.is_active
    : false
  if (excluded_ads_employees().has(String(actor.uuid)) || !user.hasPerm(OWN) || !actor.team_id || !teamActive) {
    throw permissionDenied('Chưa có quyền đăng ký KPI hoặc Team hợp lệ.')
  }
  const v = Submit(ctx.data)
  const row = await atomic(async () => {
    const db = currentDb()
    await db.query('SELECT uuid FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [actor.uuid])
    const found = (await db.query<MonthlyMilestone>(
      'SELECT * FROM performance_domain_monthlymilestone WHERE employee_id = $1 AND month = $2 FOR UPDATE', [actor.uuid, v.month])).rows[0]
    if (found && (found.status !== 'returned' || found.version !== v.version)) {
      throw validationError('Phiếu đã gửi/duyệt hoặc vừa thay đổi. Tải lại để kiểm tra.')
    }
    if (!found && v.version !== 0) throw validationError('Phiếu không còn tồn tại.')
    const at = now()
    const history = [...((found?.history as unknown[]) ?? []), {
      event: 'submitted', actor: String(actor.uuid), target: String(v.target), note: v.note, at: pyIsoUtc(at),
    }]
    let saved: MonthlyMilestone
    if (!found) {
      saved = (await db.query<MonthlyMilestone>(
        `INSERT INTO performance_domain_monthlymilestone (created_at, updated_at, uuid, month, target, status, note, reason, version, history,
           approver_id, employee_id, team_id)
         VALUES ($1, $1, $2, $3, $4, 'pending', $5, '', 1, $6, NULL, $7, $8) RETURNING *`,
        [at, randomUUID(), v.month, v.target, v.note, JSON.stringify(history), actor.uuid, actor.team_id])).rows[0]
    } else {
      saved = (await db.query<MonthlyMilestone>(
        `UPDATE performance_domain_monthlymilestone SET team_id = $1, target = $2, note = $3, reason = '', status = 'pending', approver_id = NULL,
           version = $4, history = $5, updated_at = $6 WHERE uuid = $7 RETURNING *`,
        [actor.team_id, v.target, v.note, found.version + 1, JSON.stringify(history), at, found.uuid])).rows[0]
    }
    const links = (await db.query<Employee>(
      `SELECT e.* FROM people_domain_teamleadership tl JOIN people_domain_employee e ON e.uuid = tl.leader_id
       WHERE tl.team_id = $1 ORDER BY tl.created_at ASC, tl.uuid ASC`, [saved.team_id])).rows
    for (const leader of links) {
      if (!leader.identity_user_id) continue
      const leaderUser = await userById(db, leader.identity_user_id)
      if (!leaderUser || !leaderUser.is_active || !['official', 'probation'].includes(leader.employment_status)) continue
      if (!(await can_manage(await authUser(db, leaderUser), saved))) continue
      await notify({
        recipient: leader, kind: 'performance', title: 'Có đăng ký KPI cần duyệt',
        body: `${actor.display_name} · Tháng ${monthLabel(saved.month)}`, target_type: 'performance', target_uuid: saved.uuid,
        deduplication_key: `milestone:${saved.uuid}:submitted:${saved.version}:${leader.uuid}`,
      })
    }
    return saved
  })
  return respond(201, { uuid: String(row.uuid), version: row.version })
}

async function milestones_patch(ctx: Ctx) {
  const user = ctx.user as RequestUser
  const actor = await get_actor_employee(user)
  const v = Decide(ctx.data)
  const row = await atomic(async () => {
    const db = currentDb()
    const q = await scope(user)
    const found = (await db.query<MonthlyMilestone>(
      `SELECT m.* FROM performance_domain_monthlymilestone m JOIN people_domain_employee me ON me.uuid = m.employee_id
       WHERE ${q.where} AND m.uuid = $${q.params.length + 1} FOR UPDATE OF m`, [...q.params, v.uuid])).rows[0]
    if (!found) throw notFound('No MonthlyMilestone matches the given query.')
    if (excluded_ads_employees().has(String(found.employee_id)) || !(await can_manage(user, found))) {
      throw permissionDenied('Chỉ Leader phụ trách được duyệt, không tự duyệt.')
    }
    if (found.status !== 'pending' || found.version !== v.version) throw validationError('Phiếu đã thay đổi. Tải lại để kiểm tra.')
    if (v.action === 'return' && !v.reason.trim()) throw validationError('Cần ghi lý do yêu cầu chọn lại.')
    const status = v.action === 'approve' ? 'approved' : 'returned'
    const at = now()
    const history = [...(found.history as unknown[]), { event: status, actor: String(actor.uuid), reason: v.reason, at: pyIsoUtc(at) }]
    const saved = (await db.query<MonthlyMilestone>(
      `UPDATE performance_domain_monthlymilestone SET status = $1, reason = $2, approver_id = $3, version = $4, history = $5, updated_at = $6
       WHERE uuid = $7 RETURNING *`, [status, v.reason, actor.uuid, found.version + 1, JSON.stringify(history), at, found.uuid])).rows[0]
    await notify({
      recipient: { uuid: saved.employee_id }, kind: 'performance',
      title: saved.status === 'approved' ? 'Leader đã duyệt mốc KPI' : 'Leader yêu cầu chọn lại mốc KPI',
      body: `${actor.display_name} · Tháng ${monthLabel(saved.month)}` + (saved.reason ? ` · ${saved.reason}` : ''),
      target_type: 'performance', target_uuid: saved.uuid,
      deduplication_key: `milestone:${saved.uuid}:${saved.status}:${saved.version}`,
    })
    return saved
  })
  return { uuid: String(row.uuid), version: row.version }
}

export const MilestonesView = defineView({ get: milestones_get, post: milestones_post, patch: milestones_patch })
