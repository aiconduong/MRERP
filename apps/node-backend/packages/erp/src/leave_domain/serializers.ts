// Port of leave_domain/serializers.py. Output serializers are async functions returning the DRF JSON (same keys and
// order); input serializers validate request data with the DRF messages and throw validationError like is_valid().
import {
  type Errors, charField, choiceField, currentDb, dateField, drfDateTime, intField, uuidField, validationError,
} from '@mrerp/core'
import { MSG } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/erp-leave-a-pydecimal.js'
import { can_edit_request, can_review_request } from './access.js'
import { LEAVE_STATUS_LABELS, type LeaveRequest, LeaveRequest_Status } from './models.js'
import { toordinal } from './periods.js'
import type { AttendanceRow } from './services.js'

type UserArg = Parameters<typeof can_review_request>[0]

const raise = (errors: Errors) => { if (Object.keys(errors).length) throw validationError(errors) }

/** LeaveRequestSerializer(leave_request, context={"request": request}).data */
export async function LeaveRequestSerializer(leave_request: LeaveRequest, context: { user?: UserArg | null } = {}) {
  const db = currentDb()
  const rel = (await db.query<{ requester_code: string; requester_name: string; team_name: string | null; reviewer_name: string | null; approver_name: string | null }>(
    `SELECT rq.employee_code AS requester_code, rq.display_name AS requester_name, t.name AS team_name,
            rv.display_name AS reviewer_name, ap.display_name AS approver_name
     FROM people_domain_employee rq
     LEFT JOIN people_domain_team t ON t.uuid = $2
     LEFT JOIN people_domain_employee rv ON $3::integer IS NOT NULL AND rv.identity_user_id = $3::integer
     LEFT JOIN people_domain_employee ap ON ap.uuid = $4
     WHERE rq.uuid = $1`,
    [leave_request.requester_id, leave_request.requester_team_id, leave_request.reviewer_id, leave_request.assigned_approver_id])).rows[0]
  const user = context.user ?? null
  const can_review = !!(user && await can_review_request(user, leave_request) && leave_request.status === LeaveRequest_Status.PENDING)
  const can_edit = !!(user && await can_edit_request(user, leave_request))
  return {
    uuid: String(leave_request.uuid),
    requester_code: rel.requester_code,
    requester_name: rel.requester_name,
    team_name: leave_request.requester_team_id ? rel.team_name : null,
    start_date: leave_request.start_date,
    end_date: leave_request.end_date,
    start_period: leave_request.start_period,
    end_period: leave_request.end_period,
    reason: leave_request.reason,
    status: leave_request.status,
    status_label: LEAVE_STATUS_LABELS[leave_request.status] ?? leave_request.status,
    reviewer_name: leave_request.reviewer_id !== null ? (rel.reviewer_name ?? null) : null,
    approver_uuid: leave_request.assigned_approver_id ? String(leave_request.assigned_approver_id) : null,
    approver_name: leave_request.assigned_approver_id ? (rel.approver_name ?? null) : null,
    review_note: leave_request.review_note,
    reviewed_at: drfDateTime(leave_request.reviewed_at),
    version: leave_request.version,
    can_review,
    can_edit,
    created_at: drfDateTime(leave_request.created_at),
    updated_at: drfDateTime(leave_request.updated_at),
  }
}

export interface LeaveRequestCreateData {
  approver_uuid?: string; start_date: string; end_date: string; start_period: string; end_period: string; reason: string
}

function createFields(data: any, errors: Errors): LeaveRequestCreateData {
  const out: Record<string, unknown> = {}
  const approver_uuid = uuidField(data, 'approver_uuid', errors, { required: false })
  if (approver_uuid !== undefined) out.approver_uuid = approver_uuid
  out.start_date = dateField(data, 'start_date', errors)
  out.end_date = dateField(data, 'end_date', errors)
  out.start_period = choiceField(data, 'start_period', errors, ['am', 'pm'], { default: 'am' })
  out.end_period = choiceField(data, 'end_period', errors, ['am', 'pm'], { default: 'pm' })
  out.reason = charField(data, 'reason', errors, { minLength: 1, maxLength: 2000 })
  return out as unknown as LeaveRequestCreateData
}

function validateDates(attrs: LeaveRequestCreateData) {
  if (attrs.end_date < attrs.start_date) throw validationError({ end_date: 'Ngày kết thúc phải từ ngày bắt đầu trở đi.' })
  if (toordinal(attrs.end_date) - toordinal(attrs.start_date) > 365) throw validationError({ end_date: 'Mỗi đơn tối đa 366 ngày.' })
  if (attrs.end_date === attrs.start_date && attrs.start_period === 'pm' && attrs.end_period === 'am') {
    throw validationError({ end_period: 'Buổi kết thúc phải sau hoặc cùng buổi bắt đầu.' })
  }
  return attrs
}

/** LeaveRequestCreateSerializer(data=...).is_valid(raise_exception=True); returns validated_data. */
export function LeaveRequestCreateSerializer(data: any): LeaveRequestCreateData {
  const errors: Errors = {}
  const attrs = createFields(data, errors)
  raise(errors)
  return validateDates(attrs)
}

/** LeaveRequestUpdateSerializer: the create fields plus expected_version (>= 1). */
export function LeaveRequestUpdateSerializer(data: any): LeaveRequestCreateData & { expected_version: number } {
  const errors: Errors = {}
  const attrs = createFields(data, errors) as LeaveRequestCreateData & { expected_version: number }
  attrs.expected_version = intField(data, 'expected_version', errors, { min: 1 }) as number
  raise(errors)
  return validateDates(attrs) as LeaveRequestCreateData & { expected_version: number }
}

/** LeaveApproverSerializer (schema of the approver-options entries) */
export interface LeaveApproverSerializer { uuid: string; employee_code: string; display_name: string }
/** LeaveApproverOptionsSerializer (schema of GET requests/approver-options/) */
export interface LeaveApproverOptionsSerializer { route: 'team' | 'ceo'; approvers: LeaveApproverSerializer[]; default_approver_uuid: string | null }

/** LeaveReviewSerializer */
export function LeaveReviewSerializer(data: any): { decision: string; note?: string } {
  const errors: Errors = {}
  const out: { decision: string; note?: string } = { decision: '' }
  out.decision = choiceField(data, 'decision', errors, [LeaveRequest_Status.APPROVED, LeaveRequest_Status.REJECTED]) as string
  const note = charField(data, 'note', errors, { required: false, allowBlank: true, maxLength: 2000 })
  if (note !== undefined) out.note = note as string
  raise(errors)
  if (out.decision === LeaveRequest_Status.REJECTED && !(out.note ?? '').trim()) throw validationError({ note: 'Nhập lý do từ chối đơn nghỉ.' })
  return out
}

/** LeaveCalendarSerializer (schema of GET requests/calendar/ rows) */
export interface LeaveCalendarSerializer {
  uuid: string; name: string; employee_code: string; team_name: string | null
  start_date: string; end_date: string; start_period: string; end_period: string
}

/** float(value) for FloatField */
const toFloat = (v: PyDecimal | number) => (v instanceof PyDecimal ? Number(v.toString()) : v)

/** AttendanceRowSerializer(row).data (FloatField values become JSON numbers). */
export function AttendanceRowSerializer(row: AttendanceRow) {
  return {
    employee_uuid: String(row.employee_uuid),
    employee_code: row.employee_code,
    display_name: row.display_name,
    team_name: row.team_name,
    month: row.month,
    scheduled_workdays: toFloat(row.scheduled_workdays),
    public_holiday_days: toFloat(row.public_holiday_days),
    approved_leave_days: toFloat(row.approved_leave_days),
    adjustment_days: row.adjustment_days,
    adjustment_reason: row.adjustment_reason,
    projected_workdays: toFloat(row.projected_workdays),
  }
}

/** AttendanceAdjustmentSerializer */
export function AttendanceAdjustmentSerializer(data: any): { employee_uuid: string; month: string; days: number; reason: string } {
  const errors: Errors = {}
  const employee_uuid = uuidField(data, 'employee_uuid', errors)
  // RegexField(r"^\d{4}-\d{2}$"): a CharField (trimmed) plus RegexValidator.
  let month = charField(data, 'month', errors)
  if (typeof month === 'string' && !/^\p{Nd}{4}-\p{Nd}{2}$/u.test(month)) {
    errors.month = [...((errors.month as string[]) ?? []), MSG['RegexField.invalid']]
    month = undefined
  }
  const days = intField(data, 'days', errors, { min: -31, max: 31 })
  const reason = charField(data, 'reason', errors, { minLength: 1, maxLength: 500 })
  raise(errors)
  return { employee_uuid: employee_uuid as string, month: month as string, days: days as number, reason: reason as string }
}
