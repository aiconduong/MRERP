// Port of leave_domain/services.py: leave request lifecycle, the company attendance projection and HR adjustments.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, notFound, now, permissionDenied, validationError } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/erp-leave-a-pydecimal.js'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { audit } from '../people_domain/services.js'
import { can_edit_request, can_review_request } from './access.js'
import { type AttendanceAdjustment, type LeaveRequest, LeaveRequest_Status, REQUEST_KINDS, type RequestKind, kindOf } from './models.js'
import { fromordinal, overlaps, toordinal, workdays } from './periods.js'
import { choose_approver, choose_hr_follower, hr_followers_for, keep_hr_follower } from './routing.js'

type UserArg = Parameters<typeof get_actor_employee>[0]
const userId = (user: UserArg): number | null => ((user as any)?.id ?? null)

// dashboard_domain.services is imported inside the functions in Python too (lazy import).
const dashboard = async (): Promise<any> => import('../dashboard_domain/services.js' as string)

async function lockEmployee(pk: string): Promise<Employee> {
  const r = await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [pk])
  if (!r.rows[0]) throw new Error('Employee matching query does not exist.')
  return r.rows[0]
}

async function lockLeave(pk: string): Promise<LeaveRequest> {
  const r = await currentDb().query<LeaveRequest>('SELECT * FROM leave_domain_leaverequest WHERE uuid = $1 FOR UPDATE', [pk])
  if (!r.rows[0]) throw new Error('LeaveRequest matching query does not exist.')
  return r.rows[0]
}

/** Requests of the same kind that may clash: a leave only with leave, a time request only with one of its kind that day. */
async function overlapCandidates(requester: string, start_date: string, end_date: string, exclude: string | null = null, kind = 'leave') {
  const r = await currentDb().query<LeaveRequest>(
    `SELECT * FROM leave_domain_leaverequest WHERE requester_id = $1 AND status IN ('pending', 'approved') AND kind = $${exclude ? 5 : 4}
       AND start_date <= $2 AND end_date >= $3 ${exclude ? 'AND uuid <> $4' : ''} ORDER BY created_at DESC`,
    exclude ? [requester, end_date, start_date, exclude, kind] : [requester, end_date, start_date, kind])
  return r.rows
}
const ddmm = (iso: string) => `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}`
/** Notification text of a request: a time request names the day and the minutes. */
const noteText = (lr: { kind?: string; late_minutes?: number | null; start_date: string; end_date: string }) => {
  const k = kindOf(lr)
  return { noun: k.noun, body: k.minutes ? `${ddmm(lr.start_date)} · ${k.minutes} ${lr.late_minutes} phút` : `${lr.start_date} – ${lr.end_date}` }
}
/** A leave clashes on overlapping halves; a time request with any of its kind that day, unless its kind allows many (out). */
const clashes = (kind: RequestKind, candidates: LeaveRequest[], start_date: string, end_date: string, start_period: string, end_period: string) =>
  REQUEST_KINDS[kind].many ? false : REQUEST_KINDS[kind].minutes ? candidates.length > 0 : overlaps(candidates, start_date, end_date, start_period, end_period)

const asLeaveTarget = (lr: LeaveRequest) => ({ ...lr, __class__: 'LeaveRequest' })

export async function create_leave_request(o: {
  actor: UserArg; start_date: string; end_date: string; reason: string; start_period?: string; end_period?: string; approver_uuid?: string | null; hr_follower_uuid?: string | null
  kind?: RequestKind; late_minutes?: number | null
}): Promise<LeaveRequest> {
  const { actor, start_date, end_date, reason } = o
  // ADR-0164: a remote day is not routed for approval; it needs a day the Leader opened (remote.ts)
  if (o.kind === 'remote') return (await import('./remote.js')).confirm_remote({ actor, date: start_date, part: o.start_period && o.start_period === o.end_period ? o.start_period as 'am' | 'pm' : 'all', reason, hr_follower_uuid: o.hr_follower_uuid ?? null })
  const kind = o.kind ?? 'leave', late_minutes = REQUEST_KINDS[kind].minutes ? o.late_minutes ?? null : null
  const start_period = o.start_period ?? 'am', end_period = o.end_period ?? 'pm'
  let actor_employee = await get_actor_employee(actor)
  return atomic(async () => {
    actor_employee = await lockEmployee(actor_employee.uuid)
    const approver = await choose_approver(actor, o.approver_uuid ?? null)
    const followers = await hr_followers_for(actor_employee.uuid)
    const follower = o.hr_follower_uuid ? await choose_hr_follower(actor, o.hr_follower_uuid) : (followers[0] ?? null)
    const candidates = await overlapCandidates(actor_employee.uuid, start_date, end_date, null, kind)
    if (clashes(kind, candidates, start_date, end_date, start_period, end_period)) throw validationError({ dates: REQUEST_KINDS[kind].clash })
    const ts = now()
    const leave_request = (await currentDb().query<LeaveRequest>(
      `INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note, reviewed_at,
         version, requester_id, requester_team_id, reviewer_id, end_period, start_period, assigned_approver_id, hr_follower_id, kind, late_minutes)
       VALUES ($1, $1, $2, $3, $4, $5, 'pending', '', NULL, 1, $6, $7, NULL, $8, $9, $10, $11, $12, $13) RETURNING *`,
      [ts, randomUUID(), start_date, end_date, reason, actor_employee.uuid, actor_employee.team_id, end_period, start_period, approver.uuid, follower?.uuid ?? null, kind, late_minutes])).rows[0]
    await audit({
      actor, action: 'leave.request.created', target: asLeaveTarget(leave_request),
      changes: { start_date: String(start_date), end_date: String(end_date), start_period, end_period, status: LeaveRequest_Status.PENDING, approver_uuid: String(approver.uuid), hr_follower_uuid: follower ? String(follower.uuid) : null,
        ...(kind !== 'leave' ? { kind, late_minutes } : {}) },
    })
    const { notify_many } = await dashboard()
    const text = noteText(leave_request)
    await notify_many({ recipients: [approver], kind: 'leave', title: `${text.noun} cần duyệt`, body: text.body, target_type: 'leave', target_uuid: leave_request.uuid, key_prefix: `leave-created:${leave_request.uuid}` })
    if (followers.length) await notify_many({ recipients: followers, kind: 'leave', title: `${text.noun} mới (theo dõi)`, body: `${actor_employee.display_name}: ${text.body}`, target_type: 'leave', target_uuid: leave_request.uuid, key_prefix: `leave-followed:${leave_request.uuid}` })
    return leave_request
  })
}

export async function update_leave_request(o: {
  actor: UserArg; leave_request: LeaveRequest; start_date: string; end_date: string; reason: string; expected_version: number
  start_period?: string; end_period?: string; approver_uuid?: string | null; hr_follower_uuid?: string | null
  kind?: RequestKind; late_minutes?: number | null
}): Promise<LeaveRequest> {
  const { actor, leave_request, start_date, end_date, reason, expected_version } = o
  const start_period = o.start_period ?? 'am', end_period = o.end_period ?? 'pm'
  if (!(await can_edit_request(actor, leave_request))) throw permissionDenied('Chỉ đơn của bạn đang Chờ duyệt mới có thể sửa.')
  return atomic(async () => {
    const actor_employee = await lockEmployee(leave_request.requester_id)
    const locked = await lockLeave(leave_request.uuid)
    if (locked.status !== LeaveRequest_Status.PENDING) throw validationError({ status: 'Đơn đã được xử lý nên không thể sửa.' })
    if (locked.version !== expected_version) throw validationError({ expected_version: 'Đơn đã thay đổi. Hãy tải lại trước khi sửa.' })
    // the kind of a request never changes; a time request stays one day in its half
    const kind = (locked.kind ?? 'leave') as RequestKind, k = REQUEST_KINDS[kind]
    if (k.minutes && end_date !== start_date) throw validationError({ end_date: `${k.noun} chỉ cho một ngày.` })
    if (k.minutes && !o.late_minutes) throw validationError({ late_minutes: 'Ghi số phút.' })
    const late_minutes = k.minutes ? o.late_minutes! : null
    const candidates = await overlapCandidates(locked.requester_id, start_date, end_date, locked.uuid, kind)
    if (clashes(kind, candidates, start_date, end_date, start_period, end_period)) throw validationError({ dates: k.clash })
    const previous_dates = { start_date: String(locked.start_date), end_date: String(locked.end_date) }
    const reason_changed = locked.reason !== reason
    const old_approver = locked.assigned_approver_id
    const approver = await choose_approver(actor, o.approver_uuid || old_approver)
    const old_follower = locked.hr_follower_id ?? null
    const follower = await keep_hr_follower(actor, o.hr_follower_uuid, old_follower)
    const updated = (await currentDb().query<LeaveRequest>(
      `UPDATE leave_domain_leaverequest SET start_date = $2, end_date = $3, start_period = $4, end_period = $5, reason = $6,
         assigned_approver_id = $7, requester_team_id = $8, version = $9, updated_at = $10, hr_follower_id = $11, late_minutes = $12 WHERE uuid = $1 RETURNING *`,
      [locked.uuid, start_date, end_date, k.period ?? start_period, k.period ?? end_period, reason, approver.uuid, actor_employee.team_id, locked.version + 1, now(), follower?.uuid ?? null, late_minutes])).rows[0]
    await audit({
      actor, action: 'leave.request.updated', target: asLeaveTarget(updated),
      changes: {
        before: previous_dates,
        after: { start_date: String(start_date), end_date: String(end_date) },
        reason_changed,
        approver_uuid: String(updated.assigned_approver_id),
        hr_follower_uuid: updated.hr_follower_id ? String(updated.hr_follower_id) : null,
      },
    })
    if (old_approver !== updated.assigned_approver_id) {
      const { notify_many } = await dashboard()
      const text = noteText(updated)
      await notify_many({ recipients: [approver], kind: 'leave', title: `${text.noun} cần duyệt`, body: text.body, target_type: 'leave', target_uuid: updated.uuid, key_prefix: `leave-routed:${updated.uuid}:${updated.version}` })
    }
    if (follower && old_follower !== updated.hr_follower_id) {
      const already = (await currentDb().query('SELECT 1 FROM dashboard_domain_notification WHERE recipient_id = $1 AND target_uuid = $2 LIMIT 1', [follower.uuid, updated.uuid])).rows.length > 0
      if (!already) {
        const { notify_many } = await dashboard()
        const text = noteText(updated)
        await notify_many({ recipients: [follower], kind: 'leave', title: `${text.noun} mới (theo dõi)`, body: `${actor_employee.display_name}: ${text.body}`, target_type: 'leave', target_uuid: updated.uuid, key_prefix: `leave-followed:${updated.uuid}:${updated.version}` })
      }
    }
    return updated
  })
}

export async function review_leave_request(o: { actor: UserArg; leave_request: LeaveRequest; decision: string; note?: string }): Promise<LeaveRequest> {
  const { actor, leave_request, decision } = o
  const note = o.note ?? ''
  if (!(await can_review_request(actor, leave_request))) throw permissionDenied('Bạn không phải người duyệt hợp lệ của đơn này.')
  return atomic(async () => {
    // requester_team is optional, so lock the request row without an outer join.
    const locked = await lockLeave(leave_request.uuid)
    if (!(await can_review_request(actor, locked))) throw permissionDenied('Bạn không phải người duyệt hợp lệ của đơn này.')
    if (locked.status !== LeaveRequest_Status.PENDING) throw validationError({ status: 'Đơn này đã được xử lý.' })
    const previous = locked.status
    const ts = now()
    const updated = (await currentDb().query<LeaveRequest>(
      `UPDATE leave_domain_leaverequest SET status = $2, reviewer_id = $3, review_note = $4, reviewed_at = $5, version = $6, updated_at = $5
       WHERE uuid = $1 RETURNING *`,
      [locked.uuid, decision, userId(actor), note, ts, locked.version + 1])).rows[0]
    await audit({ actor, action: 'leave.request.reviewed', target: asLeaveTarget(updated), changes: { from: previous, to: decision, note: note ? 'provided' : 'empty' } })
    const requester = (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [updated.requester_id])).rows[0]
    const { notify } = await dashboard()
    await notify({
      recipient: requester,
      kind: 'leave',
      title: `${kindOf(updated).reviewed} ${decision === LeaveRequest_Status.APPROVED ? 'đã được duyệt' : 'bị từ chối'}`,
      body: noteText(updated).body,
      target_type: 'leave',
      target_uuid: updated.uuid,
      deduplication_key: `leave-reviewed:${updated.uuid}:${updated.version}`,
    })
    return updated
  })
}

/** Python int(str): optional sign, digits (underscores between digits), surrounding whitespace. */
function pyIntText(s: string): number {
  if (!/^\s*[+-]?\d+(?:_\d+)*\s*$/.test(s)) throw new RangeError('invalid literal for int()')
  return Number(s.replace(/_/g, '').trim())
}
const isoDate = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
export function days_in_month(year: number, month: number): number {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
}

/** ('YYYY-MM-01', 'YYYY-MM-<last>') for "YYYY-MM"; ValidationError otherwise. */
export function month_bounds(month_value: string): [string, string] {
  try {
    if (typeof month_value !== 'string') throw new TypeError()
    const i = month_value.indexOf('-')
    if (i < 0) throw new RangeError()
    const year = pyIntText(month_value.slice(0, i)), month = pyIntText(month_value.slice(i + 1))
    if (year < 1 || year > 9999 || month < 1 || month > 12) throw new RangeError()
    return [isoDate(year, month, 1), isoDate(year, month, days_in_month(year, month))]
  } catch {
    throw validationError({ month: 'Tháng phải có định dạng YYYY-MM.' })
  }
}

export function weekdays_between(start_date: string, end_date: string, holidays: Set<string> | null = null): number {
  const hol = holidays ?? new Set<string>()
  let days = 0
  for (let n = toordinal(start_date), last = toordinal(end_date); n <= last; n++) {
    const current = fromordinal(n)
    if ((n + 6) % 7 < 5 && !hol.has(current)) days += 1
  }
  return days
}

/** One row of the company attendance projection (numbers as Python ints / Decimals). */
export interface AttendanceRow {
  employee_uuid: string
  employee_code: string
  display_name: string
  team_name: string | null
  month: string
  scheduled_workdays: PyDecimal
  public_holiday_days: PyDecimal | number
  approved_leave_days: PyDecimal | number
  adjustment_days: number
  adjustment_reason: string
  projected_workdays: PyDecimal | number
}

const toDec = (v: PyDecimal | number) => (v instanceof PyDecimal ? v : PyDecimal.of(BigInt(v)))
/** int-or-Decimal + int-or-Decimal, keeping Python's int when both are ints. */
const addNum = (a: PyDecimal | number, b: PyDecimal | number): PyDecimal | number =>
  typeof a === 'number' && typeof b === 'number' ? a + b : toDec(a).add(toDec(b))

export async function attendance_projection(month_value: string): Promise<AttendanceRow[]> {
  const [month_start, month_end] = month_bounds(month_value)
  const db = currentDb()
  const holidays = new Set((await db.query<{ date: string }>(
    'SELECT date FROM leave_domain_publicholiday WHERE is_active AND date BETWEEN $1 AND $2 ORDER BY date', [month_start, month_end])).rows.map(r => r.date))
  const scheduled = workdays(month_start, month_end, holidays)
  const employees = (await db.query<Employee & { team_name: string | null }>(
    `SELECT e.*, t.name AS team_name FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id
     ORDER BY e.employee_code`)).rows
  const approved = (await db.query<Pick<LeaveRequest, 'requester_id' | 'start_date' | 'end_date' | 'start_period' | 'end_period'>>(
    `SELECT requester_id, start_date, end_date, start_period, end_period FROM leave_domain_leaverequest
     WHERE status = 'approved' AND kind = 'leave' AND start_date <= $1 AND end_date >= $2 ORDER BY created_at DESC`, [month_end, month_start])).rows
  const leave_days = new Map<string, PyDecimal | number>()
  for (const item of approved) {
    const overlap_start = item.start_date > month_start ? item.start_date : month_start
    const overlap_end = item.end_date < month_end ? item.end_date : month_end
    const days = workdays(overlap_start, overlap_end, holidays,
      overlap_start === item.start_date ? item.start_period : 'am', overlap_end === item.end_date ? item.end_period : 'pm')
    leave_days.set(item.requester_id, addNum(leave_days.get(item.requester_id) ?? 0, days))
  }
  const adjustments = new Map((await db.query<AttendanceAdjustment>(
    'SELECT * FROM leave_domain_attendanceadjustment WHERE month = $1', [month_start])).rows.map(a => [a.employee_id, a]))
  let public_holiday_days: PyDecimal | number = 0
  for (const day of holidays) public_holiday_days = addNum(public_holiday_days, workdays(day, day, new Set()))
  return employees.map(employee => _attendance_row({
    employee,
    month_value,
    scheduled,
    public_holiday_days,
    approved_leave_days: leave_days.get(employee.uuid) ?? 0,
    adjustment: adjustments.get(employee.uuid) ?? null,
  }))
}

export function _attendance_row(o: {
  employee: Employee & { team_name?: string | null }; month_value: string; scheduled: PyDecimal; public_holiday_days: PyDecimal | number
  approved_leave_days: PyDecimal | number; adjustment: AttendanceAdjustment | null
}): AttendanceRow {
  const { employee, adjustment } = o
  const adjustment_days = adjustment ? adjustment.days : 0
  const projected = o.scheduled.sub(toDec(o.approved_leave_days)).add(PyDecimal.of(BigInt(adjustment_days)))
  return {
    employee_uuid: employee.uuid,
    employee_code: employee.employee_code,
    display_name: employee.display_name || employee.employee_code,
    team_name: employee.team_id ? (employee.team_name ?? null) : null,
    month: o.month_value,
    scheduled_workdays: o.scheduled,
    public_holiday_days: o.public_holiday_days,
    approved_leave_days: o.approved_leave_days,
    adjustment_days,
    adjustment_reason: adjustment ? adjustment.reason : '',
    // max(0, ...): the int 0 wins ties, as in Python.
    projected_workdays: projected.gt(0) ? projected : 0,
  }
}

/** Permission audit 18/12/2026: HR edits everyone's attendance except their own (the CEO may), as in Bảng công. */
export async function refuse_own_attendance(user: UserArg, employee_uuid: string): Promise<void> {
  const actor = await get_actor_employee(user)
  if (actor.uuid === employee_uuid && actor.rank !== 'ceo') throw permissionDenied('Không tự sửa bảng công của chính mình. Hãy nhờ CEO.')
}

export async function adjust_attendance(o: { actor: UserArg; employee_uuid: string; month: string; days: number; reason: string }): Promise<AttendanceRow> {
  const { actor, employee_uuid, month, days, reason } = o
  const [month_start] = month_bounds(month)
  const employee = await atomic(async () => {
    // Lock only the Employee row. PostgreSQL rejects FOR UPDATE when the
    // nullable Team outer join is part of the locked query.
    const db = currentDb()
    const employee = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [employee_uuid])).rows[0]
    if (!employee) throw notFound('Không tìm thấy nhân sự cần điều chỉnh.')
    let adjustment = (await db.query<AttendanceAdjustment>(
      'SELECT * FROM leave_domain_attendanceadjustment WHERE employee_id = $1 AND month = $2 FOR UPDATE', [employee.uuid, month_start])).rows[0]
    const created = !adjustment
    const previous_days = created ? 0 : adjustment.days
    const ts = now()
    if (created) {
      adjustment = (await db.query<AttendanceAdjustment>(
        `INSERT INTO leave_domain_attendanceadjustment (created_at, updated_at, uuid, month, days, reason, adjusted_by_id, employee_id)
         VALUES ($1, $1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [ts, randomUUID(), month_start, days, reason, userId(actor), employee.uuid])).rows[0]
    } else {
      adjustment = (await db.query<AttendanceAdjustment>(
        'UPDATE leave_domain_attendanceadjustment SET days = $2, reason = $3, adjusted_by_id = $4, updated_at = $5 WHERE uuid = $1 RETURNING *',
        [adjustment.uuid, days, reason, userId(actor), ts])).rows[0]
    }
    await audit({
      actor, action: 'attendance.adjusted', target: { ...adjustment, __class__: 'AttendanceAdjustment' },
      changes: { employee_uuid: String(employee.uuid), month, from_days: previous_days, to_days: days, reason: 'provided' },
    })
    return employee
  })
  const row = (await attendance_projection(month)).find(r => r.employee_uuid === employee.uuid)
  if (!row) throw new Error('StopIteration')
  return row
}
