// Port of performance_domain/serializers.py. Output serializers are async (relations are queried); input serializers
// validate with the DRF field helpers and throw the DRF 400 shape.
import { MSG, charField, currentDb, decimalField, drfDateTime, intField, uuidField, validationError } from '@mrerp/core'
import type { Errors, RequestUser } from '@mrerp/core'
import { OWN, REOPEN, can_manage } from './access.js'
import { type PerformanceKPI, type PerformanceReview, type PerformanceReviewRevision, get_status_display } from './models.js'

const push = (errors: Errors, name: string, msg: string) => { (errors[name] as string[] | undefined)?.push(msg) ?? (errors[name] = [msg]) }

/** Python type(x).__name__ for JSON values. */
export const pyTypeName = (v: unknown) =>
  v === null ? 'NoneType' : Array.isArray(v) ? 'list' : typeof v === 'string' ? 'str' : typeof v === 'boolean' ? 'bool'
    : typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float') : 'dict'

/** strptime(value, "%Y-%m") on a 7-character value. */
function parseMonth(value: string): string | null {
  if (Array.from(value).length !== 7) return null
  const m = /^(\d{4})-(0[1-9]|1[0-2]|[1-9])$/.exec(value)
  if (!m || Number(m[1]) < 1) return null
  return `${m[1]}-${m[2].padStart(2, '0')}-01`
}

/**
 * MonthField (a CharField): "YYYY-MM" -> the first day of the month ("YYYY-MM-01"). Field helper style:
 * appends errors[name] and returns undefined on failure.
 */
export function monthField(data: any, name: string, errors: Errors, o: { required?: boolean } = {}): string | undefined {
  const value = charField(data, name, errors, { required: o.required ?? true })
  if (value === undefined || value === null) return undefined
  const month = parseMonth(value)
  if (month === null) { push(errors, name, 'Tháng phải có dạng YYYY-MM.'); return undefined }
  return month
}

/** MonthField().run_validation(value) for a lone value (None when the query parameter is missing). */
export function MonthField_run_validation(value: string | null | undefined): string {
  const errors: Errors = {}
  const month = monthField(value === undefined ? { v: null } : { v: value }, 'v', errors)
  if (errors.v) throw validationError(errors.v as string[])
  return month as string
}

/** MonthField.to_representation */
export const month_repr = (value: string) => value.slice(0, 7)

/** serializers.UUIDField().run_validation(value) for a lone value. */
export function UUIDField_run_validation(value: string): string {
  const errors: Errors = {}
  const out = uuidField({ v: value }, 'v', errors)
  if (errors.v) throw validationError(errors.v as string[])
  return out as string
}

// ---------------------------------------------------------------- output

export function KPISerializer(k: PerformanceKPI) {
  return { title: k.title, description: k.description, weight: k.weight, completion: k.completion ?? null, comment: k.comment }
}

export function RevisionSerializer(r: PerformanceReviewRevision) {
  return { uuid: r.uuid, event: r.event, reason: r.reason, snapshot: r.snapshot, created_at: drfDateTime(r.created_at) }
}

export interface ReviewContext { request: { user: RequestUser; employee_uuid: string | null } }

export async function ReviewSerializer(obj: PerformanceReview, context: ReviewContext) {
  const db = currentDb()
  const employee = (await db.query<{ display_name: string; employee_code: string; team_id: string | null; employment_status: string }>(
    'SELECT display_name, employee_code, team_id, employment_status FROM people_domain_employee WHERE uuid = $1', [obj.employee_id])).rows[0]
  const team = (await db.query<{ name: string }>('SELECT name FROM people_domain_team WHERE uuid = $1', [obj.team_id])).rows[0]
  const leader = (await db.query<{ display_name: string }>('SELECT display_name FROM people_domain_employee WHERE uuid = $1', [obj.leader_id])).rows[0]
  const kpis = (await db.query<PerformanceKPI>(
    'SELECT * FROM performance_domain_performancekpi WHERE review_id = $1 ORDER BY position ASC, uuid ASC', [obj.uuid])).rows
  const revisions = (await db.query<PerformanceReviewRevision>(
    'SELECT * FROM performance_domain_performancereviewrevision WHERE review_id = $1 ORDER BY created_at ASC', [obj.uuid])).rows
  const user = context.request.user
  return {
    uuid: obj.uuid,
    employee: obj.employee_id,
    employee_name: employee.display_name,
    employee_code: employee.employee_code,
    team: obj.team_id,
    team_name: team.name,
    leader_name: leader.display_name,
    month: month_repr(obj.month),
    status: obj.status,
    status_label: get_status_display(obj),
    total_score: obj.total_score ?? null,
    leader_comment: obj.leader_comment,
    employee_feedback: obj.employee_feedback,
    finalized_at: drfDateTime(obj.finalized_at),
    acknowledged_at: drfDateTime(obj.acknowledged_at),
    version: obj.version,
    kpis: kpis.map(KPISerializer),
    revisions: revisions.map(RevisionSerializer),
    can_edit: obj.status === 'draft' && await can_manage(user, { employee_id: obj.employee_id, team_id: obj.team_id, employee }),
    can_reopen: obj.status !== 'draft' && user.hasPerm(REOPEN),
    can_acknowledge: obj.status === 'finalized' && user.hasPerm(OWN) && obj.employee_id === context.request.employee_uuid,
  }
}
ReviewSerializer.many = async (rows: PerformanceReview[], context: ReviewContext) => {
  const out = []
  for (const row of rows) out.push(await ReviewSerializer(row, context))
  return out
}

// ---------------------------------------------------------------- input

const fail = (errors: Errors) => { if (Object.keys(errors).length) throw validationError(errors as any) }

export interface KPIData { title: string; description?: string; weight: string; completion: string | null; comment?: string }

/** KPISerializer as input (ModelSerializer fields: title, description, weight, completion, comment). */
function kpiItem(item: unknown): { value?: KPIData; errors?: Errors } {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) {
    return { errors: { non_field_errors: [MSG['Serializer.invalid'].replace('{datatype}', pyTypeName(item))] } }
  }
  const errors: Errors = {}
  const title = charField(item, 'title', errors, { maxLength: 180 })
  const description = charField(item, 'description', errors, { required: false, allowBlank: true })
  const weight = decimalField(item, 'weight', errors, { maxDigits: 5, decimalPlaces: 2, min: 0, max: 100 })
  const completion = decimalField(item, 'completion', errors, { maxDigits: 5, decimalPlaces: 2, min: 0, max: 100, allowNull: true, default: null })
  const comment = charField(item, 'comment', errors, { required: false, allowBlank: true })
  if (Object.keys(errors).length) return { errors }
  const out: KPIData = { title: title as string, weight: weight as string, completion: (completion ?? null) as string | null }
  if (description !== undefined) out.description = description as string
  if (comment !== undefined) out.comment = comment as string
  return { value: out }
}

/** KPISerializer(many=True, required=False, allow_empty=True, max_length=50) */
function kpiList(data: any, name: string, errors: Errors): KPIData[] | undefined {
  if (!(data != null && typeof data === 'object' && Object.prototype.hasOwnProperty.call(data, name))) return undefined
  const value = data[name]
  if (value === null) { push(errors, name, MSG['ListSerializer.null']); return undefined }
  if (!Array.isArray(value)) {
    errors[name] = { non_field_errors: [MSG['ListSerializer.not_a_list'].replace('{input_type}', pyTypeName(value))] }
    return undefined
  }
  if (value.length > 50) {
    errors[name] = { non_field_errors: [MSG['ListSerializer.max_length'].replace('{max_length}', '50')] }
    return undefined
  }
  const out: KPIData[] = [], itemErrors: Errors[] = []
  let failed = false
  for (const item of value) {
    const r = kpiItem(item)
    if (r.errors) { failed = true; itemErrors.push(r.errors) } else { out.push(r.value!); itemErrors.push({}) }
  }
  if (failed) { errors[name] = itemErrors; return undefined }
  return out
}

export function CreateReviewSerializer(data: any): { employee_uuid: string; month: string } {
  const errors: Errors = {}
  const employee_uuid = uuidField(data, 'employee_uuid', errors)
  const month = monthField(data, 'month', errors)
  fail(errors)
  return { employee_uuid: employee_uuid as string, month: month as string }
}

export interface UpdateReviewData { version: number; leader_comment?: string; kpis?: KPIData[] }

export function UpdateReviewSerializer(data: any): UpdateReviewData {
  const errors: Errors = {}
  const version = intField(data, 'version', errors, { min: 1 })
  const leader_comment = charField(data, 'leader_comment', errors, { maxLength: 5000, allowBlank: true, required: false })
  const kpis = kpiList(data, 'kpis', errors)
  fail(errors)
  const out: UpdateReviewData = { version: version as number }
  if (leader_comment !== undefined) out.leader_comment = leader_comment as string
  if (kpis !== undefined) out.kpis = kpis
  return out
}

export interface CommandData { version: number; reason?: string; employee_feedback?: string }

export function CommandSerializer(data: any): CommandData {
  const errors: Errors = {}
  const version = intField(data, 'version', errors, { min: 1 })
  const reason = charField(data, 'reason', errors, { maxLength: 1000, required: false, allowBlank: true })
  const employee_feedback = charField(data, 'employee_feedback', errors, { maxLength: 5000, required: false, allowBlank: true })
  fail(errors)
  const out: CommandData = { version: version as number }
  if (reason !== undefined) out.reason = reason as string
  if (employee_feedback !== undefined) out.employee_feedback = employee_feedback as string
  return out
}

export function ContextQuerySerializer(data: any): { employee_uuid: string; month: string } {
  return CreateReviewSerializer(data)
}

/** KPISourceSerializer / ReviewEmployeeSerializer / TaskContextSerializer: OpenAPI schema only. */
export const KPISourceSerializer = { fields: ['month', 'kpis'] as const }
export const ReviewEmployeeSerializer = { fields: ['uuid', 'display_name', 'employee_code', 'team_name'] as const }

export function TaskContextSerializer(t: { uuid: string; title: string; due_at: string | null; progress: number; status: string }) {
  return { uuid: t.uuid, title: t.title, due_at: drfDateTime(t.due_at), progress: t.progress, status: t.status }
}
