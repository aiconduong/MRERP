// Port of leave_domain/actual_attendance.py: HR attendance Excel import (preview → mapping → commit) and the
// read model of imported attendance (ActualAttendanceViewSet, AttendanceImportViewSet). Same JSON, codes and messages.
import { createHash, randomUUID } from 'node:crypto'
import {
  ApiError, type Ctx, type Errors, MSG, type UploadedFile, type ViewDef, atomic, boolField, charField, currentDb, decimalField, defineView,
  intField, now, permissionDenied, rawResponse, respond, uuidField, validationError,
} from '@mrerp/core'
import { drfJsonDateTime, pyIsoUtc } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyUuid } from '../../../core/src/extra/crm-sales-py.js'
import { PyDecimal } from '../../../core/src/extra/erp-leave-a-pydecimal.js'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee, Team } from '../people_domain/models.js'
import { MAX_BYTES, METRICS, parse_workbook } from './attendance_parser.js'
import { FIELDS, type SummaryRecord, revision, summary_values, workday_limit } from './attendance_summary.js'
import { MONTH_KEYS, attach_hr_summary, casefold, name_key, timing } from './hr_month_parser.js'
import type { AttendanceEmployeeMapping, AttendanceImport, AttendanceRecord } from './models.js'
import { month_bounds, refuse_own_attendance } from './services.js'

export { MAX_BYTES, METRICS, parse_workbook }

export const IMPORT = 'leave_domain.import_attendance'
export const OWN = 'leave_domain.view_own_actual_attendance'
export const TEAM = 'leave_domain.view_team_actual_attendance'
export const COMPANY = 'leave_domain.view_company_attendance'

type User = Ctx['user']
const userId = (user: any): number | null => (user?.id ?? null)

// ---------------------------------------------------------------- exceptions

const IMPORT_CONFLICT = 'Dữ liệu đã thay đổi. Hãy tải file để xem trước lại.'
/** class ImportConflict(APIException): 409, code attendance_conflict. */
export const ImportConflict = (detail: string = IMPORT_CONFLICT) => new ApiError(409, detail, 'attendance_conflict')
export const isImportConflict = (e: unknown) => e instanceof ApiError && e.status === 409 && e.code === 'attendance_conflict'

/** Postgres IntegrityError (class 23). */
export const isIntegrityError = (e: unknown): boolean => typeof (e as any)?.code === 'string' && (e as any).code.startsWith('23')

const DJANGO_404 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>Not Found</title>\n</head>\n<body>\n  <h1>Not Found</h1><p>The requested resource was not found on this server.</p>\n</body>\n</html>\n'
/** The DefaultRouter lookup regex is [^/.]+: a pk with a dot does not resolve (Django HTML 404). */
export const withPk = (fn: (ctx: Ctx) => Promise<unknown>) => async (ctx: Ctx) =>
  (ctx.params.pk === undefined || ctx.params.pk.includes('.') ? rawResponse(404, DJANGO_404, 'text/html; charset=utf-8') : fn(ctx))

/** django.shortcuts.get_object_or_404 on a UUID pk: an invalid UUID is a django ValidationError (server error). */
export function uuidOr500(pk: unknown): string {
  try { return pyUuid(String(pk)) } catch { throw new Error(`“${String(pk)}” is not a valid UUID.`) }
}

// ---------------------------------------------------------------- DRF field helpers (not in core)

const fmt = (key: string, vars: Record<string, unknown> = {}) => MSG[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k]))
const push = (errors: Errors, name: string, msg: unknown) => { (errors[name] as unknown[] | undefined)?.push(msg) ?? (errors[name] = [msg]) }
const raise = (errors: Errors) => { if (Object.keys(errors).length) throw validationError(errors as any) }
const has = (data: any, name: string) => data != null && typeof data === 'object' && Object.prototype.hasOwnProperty.call(data, name)
const isMultipart = (ctx: Ctx) => /^multipart\/form-data|^application\/x-www-form-urlencoded/i.test(ctx.headers['content-type'] ?? '')
const pyTypeName = (v: unknown) => (typeof v === 'string' ? 'str' : Array.isArray(v) ? 'list' : typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float') : typeof v === 'boolean' ? 'bool' : v === null ? 'NoneType' : 'dict')

/** serializers.FileField() (required) on a multipart request. */
export function fileField(ctx: Ctx, name: string, errors: Errors, o: { required?: boolean } = {}): UploadedFile | undefined {
  const file = ctx.files.find(f => f.field === name)
  if (!file) {
    const v = ctx.data?.[name]
    if (has(ctx.data, name) && v !== '' && v !== undefined) { push(errors, name, fmt('FileField.invalid')); return }
    if (o.required ?? true) push(errors, name, fmt('FileField.required'))
    return
  }
  if (!file.filename) { push(errors, name, fmt('FileField.no_name')); return }
  if (!file.data.length) { push(errors, name, fmt('FileField.empty')); return }
  return file
}

/** serializers.RegexField(regex) (a CharField plus RegexValidator). */
export function regexField(data: any, name: string, errors: Errors, re: RegExp, o: { required?: boolean; html?: boolean } = {}): string | undefined {
  if (o.html && has(data, name) && data[name] === '' && o.required === false) return undefined
  const v = charField(data, name, errors, { required: o.required ?? true })
  if (typeof v === 'string' && !re.test(v)) { push(errors, name, fmt('RegexField.invalid')); return }
  return v ?? undefined
}

/** serializers.DictField(child=...) with a JSON body; child returns undefined after pushing its own errors. */
export function dictField<T>(data: any, name: string, errors: Errors, child: (v: unknown, errs: string[]) => T | undefined, o: { required?: boolean; default?: Record<string, T> } = {}): Record<string, T> | undefined {
  if (!has(data, name)) {
    if (o.default !== undefined) return { ...o.default }
    if (o.required ?? true) push(errors, name, fmt('DictField.required'))
    return
  }
  const v = data[name]
  if (v === null) { push(errors, name, fmt('DictField.null')); return }
  if (typeof v !== 'object' || Array.isArray(v)) { push(errors, name, fmt('DictField.not_a_dict', { input_type: pyTypeName(v) })); return }
  const out: Record<string, T> = {}, itemErrors: Record<string, string[]> = {}
  for (const [k, x] of Object.entries(v)) {
    const errs: string[] = []
    const r = child(x, errs)
    if (errs.length) itemErrors[k] = errs
    else out[k] = r as T
  }
  if (Object.keys(itemErrors).length) { errors[name] = itemErrors; return }
  return out
}

/** UUIDField() child: canonical lowercase text. */
export const uuidChild = (v: unknown, errs: string[]): string | undefined => {
  const e: Errors = {}
  const r = uuidField({ v }, 'v', e)
  if (e.v) { errs.push(...(e.v as string[])); return }
  return r as string
}

/** CharField(allow_blank=...) child. */
export const charChild = (allowBlank: boolean) => (v: unknown, errs: string[]): string | undefined => {
  const e: Errors = {}
  const r = charField({ v }, 'v', e, { allowBlank })
  if (e.v) { errs.push(...(e.v as string[])); return }
  return r as string
}

/** serializers.UUIDField().run_validation(value) for a query parameter (ValidationError is a list). */
export function runUuid(value: string | undefined | null): string {
  if (value === undefined || value === null) throw validationError([MSG['UUIDField.null']])
  const e: Errors = {}
  const r = uuidField({ v: value }, 'v', e)
  if (e.v) throw validationError(e.v as string[])
  return r as string
}

// ---------------------------------------------------------------- serializers

/** UploadSerializer */
export function UploadSerializer(ctx: Ctx): { file: UploadedFile; team_uuid?: string; month?: string } {
  const errors: Errors = {}, data = ctx.data
  const file = fileField(ctx, 'file', errors)
  const html = isMultipart(ctx)
  let team_uuid: string | null | undefined
  if (!(html && has(data, 'team_uuid') && data.team_uuid === '')) team_uuid = uuidField(data, 'team_uuid', errors, { required: false })
  const month = regexField(data, 'month', errors, /^\p{Nd}{4}-\p{Nd}{2}$/u, { required: false, html })
  raise(errors)
  const out: { file: UploadedFile; team_uuid?: string; month?: string } = { file: file! }
  if (team_uuid !== undefined && team_uuid !== null) out.team_uuid = team_uuid
  if (month !== undefined) out.month = month
  return out
}

export interface CommitData { mappings: Record<string, string>; replace_existing: boolean; summary_mappings: Record<string, string>; selected_codes?: string[] }

/** CommitSerializer */
export function CommitSerializer(data: any): CommitData {
  const errors: Errors = {}
  const mappings = dictField(data, 'mappings', errors, uuidChild)
  const replace_existing = boolField(data, 'replace_existing', errors, { default: false })
  const summary_mappings = dictField(data, 'summary_mappings', errors, charChild(true), { default: {} })
  let selected_codes: string[] | undefined
  if (has(data, 'selected_codes')) {
    const v = data.selected_codes
    if (v === null) push(errors, 'selected_codes', fmt('ListField.null'))
    else if (typeof v === 'string' || !Array.isArray(v)) push(errors, 'selected_codes', fmt('ListField.not_a_list', { input_type: pyTypeName(v) }))
    else {
      const itemErrors: Record<number, string[]> = {}, out: string[] = []
      v.forEach((x, i) => { const errs: string[] = []; const r = charChild(false)(x, errs); if (errs.length) itemErrors[i] = errs; else out.push(r!) })
      if (Object.keys(itemErrors).length) errors.selected_codes = itemErrors
      else selected_codes = out
    }
  }
  raise(errors)
  const out: CommitData = { mappings: mappings!, replace_existing: replace_existing as boolean, summary_mappings: summary_mappings! }
  if (selected_codes !== undefined) out.selected_codes = selected_codes
  return out
}

/** DraftMappingSerializer */
export function DraftMappingSerializer(data: any): { mappings: Record<string, string>; summary_mappings: Record<string, string> } {
  const errors: Errors = {}
  const mappings = dictField(data, 'mappings', errors, uuidChild)
  const summary_mappings = dictField(data, 'summary_mappings', errors, charChild(true), { default: {} })
  raise(errors)
  return { mappings: mappings!, summary_mappings: summary_mappings! }
}

type Change = PyDecimal | number | null
/** MonthSummaryChangesSerializer: only the provided fields, in declaration order (Decimals quantized to 4 places). */
function MonthSummaryChangesSerializer(data: unknown): { value?: Record<string, Change>; error?: unknown } {
  if (data !== null && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).some(k => !(FIELDS as readonly string[]).includes(k))) {
    return { error: ['Chỉ chỉnh công, nghỉ, ngày muộn và ngày về sớm.'] }
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return { error: { non_field_errors: [fmt('Serializer.invalid', { datatype: pyTypeName(data) })] } }
  }
  const errors: Errors = {}, out: Record<string, Change> = {}
  for (const f of ['workdays', 'leave_days'] as const) {
    if (!has(data, f)) continue
    const v = (data as any)[f]
    if (v === null) { out[f] = null; continue }
    const e: Errors = {}
    const r = decimal4({ v }, e)
    if (e.v) errors[f] = e.v
    else out[f] = r!
  }
  for (const f of ['late_days', 'early_days'] as const) {
    if (!has(data, f)) continue
    const v = (data as any)[f]
    if (v === null) { out[f] = null; continue }
    const r = intField(data, f, errors, { min: 0, max: 31, allowNull: true })
    if (!errors[f]) out[f] = r as number
  }
  if (Object.keys(errors).length) return { error: errors }
  return { value: out }
}

/** DecimalField(max_digits=6, decimal_places=4, min_value=0, max_value=31) -> PyDecimal quantized to 4 places. */
function decimal4(data: { v: unknown }, errors: Errors): PyDecimal | undefined {
  const r = decimalField(data, 'v', errors, { maxDigits: 6, decimalPlaces: 4, min: 0, max: 31 })
  if (errors.v || r === null || r === undefined) return
  return PyDecimal.of(r)
}

/** MonthSummaryEditSerializer */
export function MonthSummaryEditSerializer(data: any): { month: string; revision: string; changes: Record<string, Change>; reason: string } {
  const errors: Errors = {}
  const month = regexField(data, 'month', errors, /^\p{Nd}{4}-\p{Nd}{2}$/u)
  const rev = charField(data, 'revision', errors, { maxLength: 64 })
  let changes: Record<string, Change> | undefined
  if (!has(data, 'changes')) push(errors, 'changes', fmt('Serializer.required'))
  else if (data.changes === null) push(errors, 'changes', fmt('Serializer.null'))
  else {
    const r = MonthSummaryChangesSerializer(data.changes)
    if (r.error) errors.changes = r.error
    else changes = r.value
  }
  const reason = charField(data, 'reason', errors, { maxLength: 500 })
  raise(errors)
  return { month: month!, revision: rev as string, changes: changes!, reason: reason as string }
}

// ---------------------------------------------------------------- helpers

export async function require_import(user: User): Promise<void> {
  await get_actor_employee(user)
  const { can_view_attendance_code } = await import('../people_domain/attendance_access.js')
  if (!user.hasPerm(IMPORT) || !(await can_view_attendance_code(user as any))) {
    throw permissionDenied('Bạn không có quyền nhập bảng chấm công.')
  }
}

type StampRecord = Pick<AttendanceRecord, 'employee_id' | 'date' | 'version'>
export function stamp(records: StampRecord[]): Record<string, number> {
  return Object.fromEntries(records.map(r => [`${r.employee_id}/${r.date}`, r.version]))
}

/** The batch as Python holds it: model fields plus imported_by (username) when loaded with it. */
export type Batch = AttendanceImport & { imported_by_username?: string }

async function username(id: number): Promise<string> {
  return (await currentDb().query<{ username: string }>('SELECT username FROM auth_user WHERE id = $1', [id])).rows[0]?.username ?? ''
}

export async function import_summary(batch: Batch): Promise<Record<string, any>> {
  return {
    uuid: String(batch.uuid), filename: batch.filename, month: String(batch.month).slice(0, 7),
    created_at: drfJsonDateTime(batch.created_at), committed_at: drfJsonDateTime(batch.committed_at),
    row_count: batch.source.row_count, replaced_count: batch.replaced_count,
    imported_by: batch.imported_by_username ?? await username(batch.imported_by_id),
  }
}

export interface MatchEmployee { pk?: string; uuid?: string; employee_code: string; display_name: string }
const pkOf = (e: MatchEmployee) => String(e.pk ?? e.uuid)

/** Suggest unique MRE code + full-name pairs; never overwrite HR links. */
export function exact_employee_matches(rows: { code: string; name: string; aliases?: string[]; summary_only?: boolean }[], employees: MatchEmployee[], existing: Record<string, string>, o: { require_name?: boolean } = {}): Record<string, string> {
  const require_name = o.require_name ?? true
  const code_key = (value: string): string | null => {
    const v = value.replace(/\s+/gu, '').toUpperCase()
    return /^MRE\p{Nd}+$/u.test(v) ? v : null
  }
  const full_name = (value: string) => casefold(value.normalize('NFC')).split(/\s+/u).filter(Boolean).join(' ')
  const by_code = new Map<string, MatchEmployee[]>()
  for (const employee of employees) {
    const key = code_key(employee.employee_code)
    if (key) by_code.set(key, [...(by_code.get(key) ?? []), employee])
  }
  const source_counts = new Map<string | null, number>()
  for (const row of rows) { const k = code_key(row.code); source_counts.set(k, (source_counts.get(k) ?? 0) + 1) }
  const used = new Set(Object.values(existing).map(String))
  const result: Record<string, string> = { ...existing }
  for (const row of rows) {
    const names = [row.name, ...(row.aliases ?? [])].map(full_name).filter(Boolean)
    if (row.summary_only && require_name && !(row.code in existing)) {
      // a line of Bảng công without a code: only a full name that one single person has
      const same = employees.filter(e => names.includes(full_name(e.display_name)))
      if (same.length === 1 && !used.has(pkOf(same[0])) && !rows.some(r => r !== row && code_key(r.code) === code_key(same[0].employee_code) && code_key(r.code))) { result[row.code] = pkOf(same[0]); used.add(pkOf(same[0])) }
      continue
    }
    const key = code_key(row.code)
    const choices = (key && by_code.get(key)) || []
    if (row.code in existing || !key || source_counts.get(key) !== 1 || choices.length !== 1) continue
    const employee = choices[0]
    if (!used.has(pkOf(employee)) && (!require_name || names.includes(full_name(employee.display_name)))) {
      result[row.code] = pkOf(employee)
      used.add(pkOf(employee))
    }
  }
  return result
}

async function mappingsFor(codes: string[]): Promise<Record<string, string>> {
  const r = await currentDb().query<AttendanceEmployeeMapping>(
    'SELECT * FROM leave_domain_attendanceemployeemapping WHERE source_code = ANY($1::text[]) ORDER BY id', [codes])
  return Object.fromEntries(r.rows.map(m => [m.source_code, String(m.employee_id)]))
}

async function changedPeople(since: string): Promise<Set<string>> {
  const r = await currentDb().query<{ target_uuid: string }>(
    `SELECT target_uuid FROM people_domain_auditevent WHERE action = 'people.employee.updated' AND created_at > $1 AND changes ? 'attendance_code'`, [since])
  return new Set(r.rows.map(x => x.target_uuid))
}

/** Other spellings of a person in the same file: the name of their Bảng công line, and either name without the tag HR adds
 *  to tell two people apart ("Nguyễn Thị Huyền Trang - HCNS", "… TL", "… 2"). Only used next to an equal MRE code. */
function with_aliases(source: any): any[] {
  if (!source.cutoff) return source.employees
  const line = new Map<string, string>((source.summary_options ?? []).map((o: any) => [o.row, o.name]))
  const bare = (v: string) => v.replace(/[\s-]+(\d+|[A-Z]{2,5})\s*$/, '')
  return source.employees.map((e: any) => { const s = line.get(e.summary_row ?? '') ?? ''; return { ...e, aliases: [bare(e.name), s, bare(s)] } })
}

export async function preview_payload(batch: Batch): Promise<Record<string, any>> {
  // Re-read configured codes so HR can configure a profile and return to this file.
  const codes = batch.source.employees.map((e: any) => e.code)
  const configured = await mappingsFor(codes)
  const changed_people = await changedPeople(batch.created_at)
  batch.mappings = Object.fromEntries(Object.entries(batch.mappings).filter(([, v]) => !changed_people.has(String(v))))
  Object.assign(batch.mappings, configured)
  const employees = await eligible_employees(batch)
  if (batch.source.format === 'hr-month-v1') batch.mappings = exact_employee_matches(with_aliases(batch.source), employees, batch.mappings)
  const result = await import_summary(batch)
  Object.assign(result, {
    source: batch.source, mappings: batch.mappings,
    employee_options: employees.map(e => ({ uuid: String(e.uuid), code: e.employee_code, name: e.display_name, team: e.team_id ? e.team_name : 'Chưa vào Team' })),
  })
  const existing: Record<string, string[]> = {}
  for (const key of Object.keys(batch.baseline)) {
    const [employee, day] = key.split('/')
    ;(existing[employee] ??= []).push(day)
  }
  result.existing_days = existing
  result.saved_mappings = await mappingsFor(codes)
  return result
}

export function apply_summary_mappings(batch: Batch, mappings: Record<string, string>): void {
  if (batch.source.format !== 'hr-month-v1') return
  const options = new Map<string, any>((batch.source.summary_options ?? []).map((s: any) => [s.row, s]))
  const codes = new Set(batch.source.employees.map((e: any) => e.code))
  if (Object.keys(mappings).some(k => !codes.has(k)) || Object.values(mappings).some(v => v && !options.has(v))) {
    throw validationError('Dòng tổng kết HR không hợp lệ.')
  }
  const selected: unknown[] = []
  for (const e of batch.source.employees) {
    const key = e.code in mappings ? mappings[e.code] : (e.summary_row ?? null)
    const summary = options.get(key) ?? null
    e.summary_row = key
    e.hr_month_total = summary ? summary.workdays : null
    e.hr_leave_days = summary ? summary.leave_days : null
    if (summary) selected.push(key)
    attach_hr_summary(e, summary, batch.source.cutoff ?? null)
  }
  if (selected.length !== new Set(selected).size) throw validationError('Một dòng tổng kết HR chỉ ghép với một người.')
}

export type EligibleEmployee = Employee & { team_name: string | null }

export async function eligible_employees(batch: Pick<Batch, 'source'>): Promise<EligibleEmployee[]> {
  const params: unknown[] = []
  let extra = ''
  if (batch.source.team_uuid) {
    params.push(batch.source.team_uuid)
    extra = 'AND e.team_id = $1 AND t.is_active'
  }
  const r = await currentDb().query<EligibleEmployee>(
    `SELECT e.*, t.name AS team_name FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id
     WHERE e.employment_status IN ('official', 'probation') ${extra} ORDER BY e.employee_code`, params)
  return r.rows
}

/** Reuse only HR-confirmed within-file identity, never fuzzy-match an ERP person. */
export async function reuse_summary_links(parsed: any): Promise<void> {
  if (parsed.format !== 'hr-month-v1') return
  const unresolved = new Map<string, any>(parsed.employees.filter((e: any) => !e.summary_row).map((e: any) => [e.code, e]))
  if (!unresolved.size) return
  const previous = (await currentDb().query<AttendanceImport>(
    `SELECT * FROM leave_domain_attendanceimport WHERE committed_at IS NOT NULL AND source -> 'format' = '"hr-month-v1"'::jsonb
     ORDER BY committed_at DESC LIMIT 100`)).rows
  for (const prev of previous) {
    const old_options = new Map<string, any>((prev.source.summary_options ?? []).map((o: any) => [o.row, o]))
    for (const old of prev.source.employees) {
      const current = unresolved.get(old.code)
      const old_summary = old_options.get(old.summary_row ?? null)
      if (!current || !old_summary || name_key(current.name) !== name_key(old.name)) continue
      const matches = parsed.summary_options.filter((o: any) => name_key(o.name) === name_key(old_summary.name))
      const used = new Set(parsed.employees.map((e: any) => e.summary_row ?? null))
      if (matches.length !== 1 || used.has(matches[0].row)) continue
      Object.assign(current, { summary_row: matches[0].row, hr_month_total: matches[0].workdays, hr_leave_days: matches[0].leave_days })
      if (parsed.cutoff) attach_hr_summary(current, matches[0], parsed.cutoff)
      else for (const row of current.rows) {
        if (row.hr_month_summary) Object.assign(row, { hr_month_total: current.hr_month_total, hr_leave_days: current.hr_leave_days })
      }
      unresolved.delete(old.code)
    }
    if (!unresolved.size) break
  }
}

async function baselineFor(month: string): Promise<Record<string, number>> {
  const [start, end] = month_bounds(month)
  const r = await currentDb().query<StampRecord>(
    `SELECT r.employee_id, r.date, r.version FROM leave_domain_attendancerecord r JOIN people_domain_employee e ON e.uuid = r.employee_id
     WHERE r.date BETWEEN $1 AND $2 ORDER BY e.employee_code, r.date`, [start, end])
  return stamp(r.rows)
}

/** AttendanceImport.objects.create(...): the in-memory instance (dict order as built, like Django). */
async function createImport(o: { filename: string; content: Buffer; month: string; source: any; baseline: Record<string, number>; mappings: Record<string, string>; user: User }): Promise<Batch> {
  const ts = now()
  const row = (await currentDb().query<AttendanceImport>(
    `INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
     VALUES ($1, $1, $2, $3, $4, $5, $6, $7, $8, NULL, 0, $9) RETURNING *`,
    [ts, randomUUID(), Array.from(o.filename).slice(0, 255).join(''), createHash('sha256').update(o.content).digest('hex'), `${o.month}-01`,
      JSON.stringify(o.source), JSON.stringify(o.baseline), JSON.stringify(o.mappings), userId(o.user)])).rows[0]
  return { ...row, source: o.source, baseline: o.baseline, mappings: o.mappings, imported_by_username: (o.user as any).username }
}

/** Shared preview; no AttendanceRecord is written until deliberate confirmation. */
export async function prepare_batch(user: User, filename: string, content: Buffer, parsed: any, team: Pick<Team, 'uuid' | 'name'> | null = null, selected_month: string | null = null): Promise<Batch> {
  await require_import(user)
  await reuse_summary_links(parsed)
  if (selected_month && selected_month !== parsed.month) {
    throw validationError(`File thuộc tháng ${parsed.month}, khác tháng đã chọn. Chọn đúng tháng rồi tải lại.`)
  }
  if (team) { parsed.team_uuid = String(team.uuid); parsed.team_name = team.name }
  const baseline = await baselineFor(parsed.month)
  const mappings = await mappingsFor(parsed.employees.map((e: any) => e.code))
  return createImport({ filename, content, month: parsed.month, source: parsed, baseline, mappings, user })
}

async function saveBatch(batch: Batch, fields: ('source' | 'mappings' | 'committed_at' | 'replaced_count')[]): Promise<void> {
  const sets: string[] = [], params: unknown[] = [batch.uuid]
  for (const f of fields) {
    params.push(f === 'source' || f === 'mappings' ? JSON.stringify(batch[f]) : batch[f])
    sets.push(`${f} = $${params.length}`)
  }
  const ts = now()
  params.push(ts)
  sets.push(`updated_at = $${params.length}`)
  await currentDb().query(`UPDATE leave_domain_attendanceimport SET ${sets.join(', ')} WHERE uuid = $1`, params)
  batch.updated_at = ts.toISOString()
}

async function auditEvent(user: User, action: string, target_type: string, target_uuid: string, changes: Record<string, unknown>) {
  await currentDb().query(
    `INSERT INTO people_domain_auditevent (uuid, actor_id, action, target_type, target_uuid, changes, correlation_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [randomUUID(), userId(user), action, target_type, target_uuid, JSON.stringify(changes), randomUUID(), now()])
}

async function getBatch(pk: unknown, user: User, o: { lock?: boolean; uncommitted?: boolean } = {}): Promise<Batch> {
  const id = uuidOr500(pk)
  const r = await currentDb().query<Batch>(
    `SELECT * FROM leave_domain_attendanceimport WHERE uuid = $1 AND imported_by_id = $2 ${o.uncommitted ? 'AND committed_at IS NULL' : ''}
     ${o.lock ? 'FOR UPDATE' : ''}`, [id, userId(user)])
  if (!r.rows[0]) throw new ApiError(404, 'No AttendanceImport matches the given query.', 'not_found')
  return r.rows[0]
}

const sha256Hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
/** Python sorted() of str: code point order. */
const pySorted = (items: Iterable<string>) => [...items].sort((a, b) => {
  const x = Array.from(a), y = Array.from(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) { const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!; if (d) return d }
  return x.length - y.length
})
const setEq = <T>(a: Set<T>, b: Set<T>) => a.size === b.size && [...a].every(x => b.has(x))

export async function commit_batch(user: User, batch_uuid: string, mappings: Record<string, string>, replace_existing: boolean,
  summary_mappings: Record<string, string> | null = null, selected_codes: string[] | null = null): Promise<Batch> {
  return atomic(async () => {
    await require_import(user)
    const db = currentDb()
    const batch = await getBatch(batch_uuid, user, { lock: true })
    if (batch.committed_at) return batch // retry is idempotent
    if (batch.source.errors?.length) throw validationError('File còn lỗi. Hãy sửa file nguồn rồi tải lại.')
    if (selected_codes !== null && selected_codes !== undefined) {
      if (batch.source.format !== 'hr-month-v1') throw validationError('Nhập từng nhóm chỉ hỗ trợ mẫu Excel tháng HR.')
      const selected = new Set(selected_codes)
      const available = new Set<string>(batch.source.employees.map((e: any) => e.code))
      // Child receipt makes retries safe, including after the parent is reduced.
      const receipt_key = sha256Hex(pySorted(selected).join('|'))
      const receipt_id = batch.source.receipts?.[receipt_key]
      if (receipt_id) return getBatch(receipt_id, user)
      if (!selected.size || ![...selected].every(c => available.has(c)) || selected.size !== selected_codes.length) {
        throw validationError('Chọn những người đã ghép để nhập.')
      }
      const current_codes = Object.fromEntries((await db.query<AttendanceEmployeeMapping>('SELECT * FROM leave_domain_attendanceemployeemapping ORDER BY id')).rows
        .map(m => [m.source_code, String(m.employee_id)]))
      const changed_people = await changedPeople(batch.created_at)
      if (Object.entries(mappings).some(([code, person]) => selected.has(code) && changed_people.has(String(person)) && current_codes[code] !== String(person))) {
        throw ImportConflict('Mã chấm công đã thay đổi. Hãy mở lại bản xem trước.')
      }
      apply_summary_mappings(batch, summary_mappings ?? {})
      if (!setEq(selected, available)) {
        const source = structuredClone(batch.source)
        delete source.receipts
        source.employees = source.employees.filter((e: any) => selected.has(e.code))
        source.row_count = source.employees.reduce((n: number, e: any) => n + e.rows.length, 0)
        const ts = now()
        const child = (await db.query<Batch>(
          `INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
           VALUES ($1, $1, $2, $3, $4, $5, $6, $7, '{}', NULL, 0, $8) RETURNING uuid`,
          [ts, randomUUID(), batch.filename, batch.sha256, batch.month, JSON.stringify(source), JSON.stringify(batch.baseline), userId(user)])).rows[0]
        const result = await commit_batch(user, child.uuid, Object.fromEntries(Object.entries(mappings).filter(([k]) => selected.has(k))), replace_existing)
        const used_rows = new Set(source.employees.map((e: any) => e.summary_row ?? null))
        batch.source.employees = batch.source.employees.filter((e: any) => !selected.has(e.code))
        batch.source.summary_options = batch.source.summary_options.filter((o: any) => !used_rows.has(o.row))
        batch.source.row_count = batch.source.employees.reduce((n: number, e: any) => n + e.rows.length, 0)
        ;(batch.source.receipts ??= {})[receipt_key] = String(result.uuid)
        batch.mappings = Object.fromEntries(Object.entries(mappings).filter(([k]) => available.has(k) && !selected.has(k)).map(([k, v]) => [k, String(v)]))
        await saveBatch(batch, ['source', 'mappings'])
        return result
      }
    } else {
      apply_summary_mappings(batch, summary_mappings ?? {})
    }
    if (batch.source.format === 'hr-month-v1' && batch.source.employees.some((e: any) => !e.summary_row)) {
      throw validationError('Hãy ghép đủ dòng tổng kết HR để giữ đúng công và số nghỉ.')
    }
    mappings = Object.fromEntries(Object.entries(mappings).map(([k, v]) => [k, String(v)]))
    const codes = new Set<string>(batch.source.employees.map((e: any) => e.code))
    if (!setEq(new Set(Object.keys(mappings)), codes) || new Set(Object.values(mappings)).size !== codes.size) {
      throw validationError('Ghép mỗi mã với một nhân sự khác nhau, không bỏ sót mã.')
    }
    // Lock Employee in stable order: serializes first inserts as well as replacement.
    const employees = (await db.query<Employee>(
      'SELECT * FROM people_domain_employee WHERE uuid = ANY($1::uuid[]) ORDER BY uuid FOR UPDATE', [Object.values(mappings)])).rows
    if (employees.length !== codes.size) throw validationError('Nhân sự được chọn không tồn tại.')
    if (employees.some(e => !['official', 'probation'].includes(e.employment_status))) {
      throw validationError('Nhân sự đã nghỉ hoặc ngừng làm việc. Hãy kiểm tra lại liên kết.')
    }
    if (batch.source.team_uuid) {
      const team_id = batch.source.team_uuid
      // Recheck current membership at commit; preview is not an authorization boundary.
      const teamOk = (await db.query('SELECT 1 FROM people_domain_team WHERE uuid = $1 AND is_active', [team_id])).rows.length > 0
      if (!teamOk || employees.some(e => String(e.team_id) !== team_id || !['official', 'probation'].includes(e.employment_status))) {
        throw validationError('Chỉ ghép nhân sự đang làm việc trong Team đã chọn. Hãy xem trước lại.')
      }
    }
    // A verified ERP code identifies the person; it is not a request to replace
    // their one-to-one time-clock code. HR may explicitly confirm a name variant;
    // the chosen employee must still have the same unique MRE code.
    // Revalidate under the Employee locks; preview still requires both code and name.
    let exact = batch.source.format === 'hr-month-v1' ? exact_employee_matches(batch.source.employees, employees, {}, { require_name: false }) : {}
    for (const e of batch.source.employees) if (e.summary_only) exact[e.code] = mappings[e.code] // no clock code to remember
    exact = Object.fromEntries(Object.entries(exact).filter(([code, person]) => mappings[code] === person))
    const exactValues = new Set(Object.values(exact))
    const saved = (await db.query<AttendanceEmployeeMapping>(
      'SELECT * FROM leave_domain_attendanceemployeemapping WHERE source_code = ANY($1::text[]) OR employee_id = ANY($2::uuid[]) ORDER BY id',
      [[...codes], Object.values(mappings)])).rows
    for (const link of saved) {
      if (!codes.has(link.source_code) && exactValues.has(String(link.employee_id))) continue
      if (mappings[link.source_code] !== String(link.employee_id)) throw ImportConflict('Mã đã được ghép với nhân sự khác. Không thể đổi liên kết khi nhập.')
    }
    const configured = Object.fromEntries(saved.map(m => [m.source_code, String(m.employee_id)]))
    const changed_people = await changedPeople(batch.created_at)
    if (Object.entries(mappings).some(([code, person]) => changed_people.has(person) && configured[code] !== person && exact[code] !== person)) {
      throw ImportConflict('Mã chấm công trong hồ sơ đã thay đổi. Hãy mở lại bản xem trước để đối chiếu.')
    }
    const [start, end] = month_bounds(String(batch.month).slice(0, 7))
    const records = (await db.query<AttendanceRecord>(
      `SELECT r.* FROM leave_domain_attendancerecord r JOIN people_domain_employee e ON e.uuid = r.employee_id
       WHERE r.employee_id = ANY($1::uuid[]) AND r.date BETWEEN $2 AND $3 ORDER BY e.employee_code, r.date`, [Object.values(mappings), start, end])).rows
    // a month still running keeps getting phone punches: only the days this file writes must be unchanged
    const cutoff: string | null = batch.source.cutoff ?? null
    const touched = (date: string) => !cutoff || date <= cutoff
    const current = stamp(records.filter(r => touched(String(r.date))))
    const people = new Set(Object.values(mappings))
    const expected = Object.fromEntries(Object.entries(batch.baseline).filter(([k]) => people.has(k.split('/')[0]) && touched(k.split('/')[1])))
    const sameStamp = Object.keys(current).length === Object.keys(expected).length && Object.entries(current).every(([k, v]) => k in expected && expected[k] === v)
    if (!sameStamp) throw ImportConflict()
    const by_key = new Map(records.map(r => [`${r.employee_id}\u0000${r.date}`, r]))
    let replacements = 0
    for (const e of batch.source.employees) for (const row of e.rows) if (by_key.has(`${mappings[e.code]}\u0000${row.date}`)) replacements++
    if (replacements && !replace_existing) throw ImportConflict('Có ngày đã nhập. Chọn xác nhận thay thế trước khi lưu.')
    for (const item of batch.source.employees) {
      const employee_id = mappings[item.code]
      if (exact[item.code] !== employee_id) {
        // get_or_create(source_code=..., defaults={"employee_id": ...})
        const found = (await db.query('SELECT 1 FROM leave_domain_attendanceemployeemapping WHERE source_code = $1', [item.code])).rows.length
        if (!found) {
          const ts = now()
          await db.query(`INSERT INTO leave_domain_attendanceemployeemapping (created_at, updated_at, source_code, employee_id) VALUES ($1, $1, $2, $3)`,
            [ts, item.code, employee_id])
        }
      }
      if (cutoff) {
        // marks filled from an older copy of HR's Sheet give way to this file; a mark HR typed on the grid stays
        await db.query("DELETE FROM clock_domain_sheetcell WHERE employee_id = $1 AND source = 'sheet' AND date BETWEEN $2 AND $3", [employee_id, start, cutoff])
        // the month's totals sit on one row only
        await db.query('UPDATE leave_domain_attendancerecord SET data = data - $4::text[] WHERE employee_id = $1 AND date BETWEEN $2 AND $3 AND data ? $5',
          [employee_id, start, end, [...MONTH_KEYS], 'hr_month_summary'])
      }
      for (let row of item.rows) {
        const previous = by_key.get(`${employee_id}\u0000${row.date}`)
        const ts = now()
        if (previous) {
          if ('hr_summary_override' in previous.data) row = { ...row, hr_summary_override: previous.data.hr_summary_override }
          await db.query('UPDATE leave_domain_attendancerecord SET data = $2, batch_id = $3, version = $4, updated_at = $5 WHERE uuid = $1',
            [previous.uuid, JSON.stringify(row), batch.uuid, previous.version + 1, ts])
        } else {
          await db.query(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id)
            VALUES ($1, $1, $2, $3, $4, 1, $5, $6)`, [ts, randomUUID(), row.date, JSON.stringify(row), batch.uuid, employee_id])
        }
      }
    }
    batch.mappings = mappings
    batch.committed_at = now().toISOString()
    batch.replaced_count = replacements
    await saveBatch(batch, ['source', 'mappings', 'committed_at', 'replaced_count'])
    await auditEvent(user, 'attendance.import.committed', 'AttendanceImport', String(batch.uuid), { rows: batch.source.row_count, replaced: replacements })
    return batch
  })
}

// ---------------------------------------------------------------- ActualAttendanceViewSet

/** timezone.now().isoformat() (aware UTC, "+00:00"). */
const nowIso = () => pyIsoUtc(now())!

const dec = (v: unknown) => PyDecimal.from(v)
const truthy = (v: unknown) => !(v === null || v === undefined || v === false || v === 0 || v === '' ||
  (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0))

async function month_summary(ctx: Ctx) {
  return atomic(async () => {
    await require_import(ctx.user)
    const values = MonthSummaryEditSerializer(ctx.data)
    const [start, end] = month_bounds(values.month)
    const db = currentDb()
    const pk = uuidOr500(ctx.params.pk)
    const employee = (await db.query<Employee>(
      `SELECT * FROM people_domain_employee WHERE uuid = $1 AND employment_status IN ('official', 'probation') FOR UPDATE`, [pk])).rows[0]
    if (!employee) throw new ApiError(404, 'No Employee matches the given query.', 'not_found')
    await refuse_own_attendance(ctx.user, employee.uuid)
    const records = (await db.query<AttendanceRecord>(
      'SELECT * FROM leave_domain_attendancerecord WHERE employee_id = $1 AND date BETWEEN $2 AND $3 ORDER BY date FOR UPDATE',
      [employee.uuid, start, end])).rows as (AttendanceRecord & SummaryRecord)[]
    if (!records.length) throw validationError('Nhân sự chưa có công đã nhập trong tháng này.')
    if (revision(records) !== values.revision) throw ImportConflict('Bảng công đã thay đổi. Đóng phần sửa và mở lại sau khi tải lại dữ liệu.')
    const changes = values.changes
    const lastDay = Number(end.slice(8, 10))
    if (!Object.keys(changes).length || Object.values(changes).some(v => v !== null && (v instanceof PyDecimal ? v.gt(lastDay) : v > lastDay))) {
      throw validationError('Nhập chỉ số cần sửa, không vượt số ngày trong tháng.')
    }
    const limit = workday_limit(records)
    const wd = changes.workdays
    if (wd !== undefined && wd !== null && limit !== null && (wd as PyDecimal).gt(limit)) {
      throw validationError(`Số công không được vượt công tối đa của tháng: ${limit.toString()}.`)
    }
    const [, before, overrides] = summary_values(records)
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) delete overrides[key]
      else overrides[key] = value instanceof PyDecimal ? value.toString() : value
    }
    const anchor = records[0]
    const profile = (await db.query<{ display_name: string }>('SELECT display_name FROM people_domain_employee WHERE identity_user_id = $1', [userId(ctx.user)])).rows[0]
    anchor.data = {
      ...anchor.data, hr_summary_override: {
        values: overrides, reason: values.reason, actor: String(userId(ctx.user)),
        actor_name: profile?.display_name, at: nowIso(),
      },
    }
    anchor.version += 1
    await db.query('UPDATE leave_domain_attendancerecord SET data = $2, version = $3, updated_at = $4 WHERE uuid = $1',
      [anchor.uuid, JSON.stringify(anchor.data), anchor.version, now()])
    const [, after] = summary_values(records)
    await auditEvent(ctx.user, 'attendance.month_summary.updated', 'Employee', String(employee.uuid), {
      month: values.month, before, after, fields: Object.keys(changes), reason: values.reason,
    })
    return { month_summary: after, summary_revision: revision(records) }
  })
}

type ListedRecord = AttendanceRecord & {
  e_code: string; e_name: string; e_team_id: string | null; team_name: string | null; committed_at: string | null
}

async function actual_list(ctx: Ctx) {
  const user = ctx.user
  const actor = await get_actor_employee(user)
  const params: unknown[] = []
  let scope = 'FALSE'
  if (user.hasPerm(COMPANY)) scope = 'TRUE'
  else {
    const parts: string[] = []
    if (user.hasPerm(OWN)) { params.push(actor.uuid); parts.push(`r.employee_id = $${params.length}`) }
    if (user.hasPerm(TEAM)) {
      params.push(actor.uuid)
      parts.push(`(EXISTS (SELECT 1 FROM people_domain_teamleadership tl WHERE tl.team_id = e.team_id AND tl.leader_id = $${params.length})
        AND t.is_active AND e.employment_status IN ('official', 'probation'))`)
    }
    if (!(user.hasPerm(OWN) || user.hasPerm(TEAM))) throw permissionDenied('Bạn không có quyền xem bảng chấm công.')
    if (parts.length) scope = parts.join(' OR ')
  }
  const month = ctx.query.month ?? ''
  const [start, end] = month_bounds(month)
  // A batch source can contain the whole company/month. Do not repeat that
  // JSON for every day in this read model; only its timestamp is needed.
  params.push(start, end)
  const records = (await currentDb().query<ListedRecord>(
    `SELECT r.*, e.employee_code AS e_code, e.display_name AS e_name, e.team_id AS e_team_id, t.name AS team_name, b.committed_at
     FROM leave_domain_attendancerecord r
     JOIN people_domain_employee e ON e.uuid = r.employee_id
     LEFT JOIN people_domain_team t ON t.uuid = e.team_id
     JOIN leave_domain_attendanceimport b ON b.uuid = r.batch_id
     WHERE (${scope}) AND r.date BETWEEN $${params.length - 1} AND $${params.length}
     ORDER BY e.employee_code, r.date`, params)).rows
  const { can_view_attendance_code } = await import('../people_domain/attendance_access.js')
  const can_edit = user.hasPerm(IMPORT) && await can_view_attendance_code(user as any)
  const grouped = new Map<string, Record<string, any>>(), grouped_records = new Map<string, ListedRecord[]>()
  const get = (data: Record<string, any>, k: string) => (data[k] === undefined ? null : data[k])
  for (const record of records) {
    const key = String(record.employee_id)
    grouped_records.set(key, [...(grouped_records.get(key) ?? []), record])
    if (!grouped.has(key)) {
      grouped.set(key, {
        uuid: key, code: record.e_code, name: record.e_name, team: record.e_team_id ? record.team_name : 'Chưa vào Team',
        team_uuid: record.e_team_id ? String(record.e_team_id) : null, days: [],
      })
    }
    const item = grouped.get(key)!
    // Deliberate allow-list: source employee names/codes, importer and other employees never leak.
    item.days.push({
      ...Object.fromEntries([...METRICS, 'punches'].map(k => [k, get(record.data, k)])),
      date: record.date, imported_at: drfJsonDateTime(record.committed_at),
      hr_daily_mark: get(record.data, 'hr_daily_mark'),
      timing: timing(get(record.data, 'punches'), get(record.data, 'workdays')),
    })
    if (truthy(record.data.hr_month_summary)) {
      item.hr_month_total = get(record.data, 'hr_month_total')
      item.hr_leave_days = get(record.data, 'hr_leave_days')
      item.has_hr_month_summary = true
    }
  }
  for (const item of grouped.values()) {
    const recs = grouped_records.get(item.uuid)!
    const [source, effective, overrides, edit] = summary_values(recs)
    item.month_summary = effective
    const limit = workday_limit(recs)
    item.max_workdays = limit !== null ? limit.toString() : null
    item.summary_overridden_fields = Object.keys(overrides)
    if (can_edit) Object.assign(item, { summary_source: source, summary_revision: revision(recs), summary_edit: edit })
    item.totals = Object.fromEntries(METRICS.map(key => {
      const present = item.days.filter((d: any) => d[key] !== null)
      return [key, present.length ? present.reduce((s: PyDecimal, d: any) => s.add(dec(d[key])), PyDecimal.of(0n)).toString() : null]
    }))
    item.incomplete = item.days.some((d: any) => d.workdays === null || d.hours === null)
    item.days.sort((a: any, b: any) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    item.timing_counts = Object.fromEntries((['late_minutes', 'early_minutes'] as const).map(field =>
      [field, item.days.filter((d: any) => dec(d.timing[field] || '0').gt(0)).length]))
    item.timing_counts.missing_punch = item.days.filter((d: any) => d.timing.missing_punch).length
  }
  return { month, employees: [...grouped.values()], can_edit_summary: can_edit }
}

export const ActualAttendanceViewSet = {
  list: defineView({ get: actual_list }),
  month_summary: defineView({ patch: withPk(month_summary) }),
} satisfies Record<string, ViewDef>

// ---------------------------------------------------------------- AttendanceImportViewSet

async function exclude_row(ctx: Ctx) {
  return atomic(async () => {
    await require_import(ctx.user)
    const batch = await getBatch(ctx.params.pk, ctx.user, { lock: true, uncommitted: true })
    const code = ctx.data?.code
    if (typeof code !== 'string' || !code) throw validationError('Chọn dòng cần bỏ khỏi đợt nhập.')
    const rows = batch.source.employees
    const removed = rows.find((row: any) => row.code === code)
    if (removed === undefined) {
      if ((batch.source.excluded_rows ?? []).some((row: any) => row.code === code)) return preview_payload(batch)
      throw validationError('Dòng này không còn trong bản nháp. Hãy tải lại.')
    }
    ;(batch.source.excluded_rows ??= []).push(removed)
    batch.source.employees = rows.filter((row: any) => row.code !== code)
    batch.source.row_count = batch.source.employees.reduce((n: number, row: any) => n + row.rows.length, 0)
    delete batch.mappings[code]
    await saveBatch(batch, ['source', 'mappings'])
    await auditEvent(ctx.user, 'attendance.import.row_excluded', 'AttendanceImport', String(batch.uuid), { source_code: code })
    return preview_payload(batch)
  })
}

async function save_mapping(ctx: Ctx) {
  await require_import(ctx.user)
  const data = DraftMappingSerializer(ctx.data)
  const batch = await atomic(async () => {
    const batch = await getBatch(ctx.params.pk, ctx.user, { lock: true, uncommitted: true })
    const mappings = Object.fromEntries(Object.entries(data.mappings).map(([k, v]) => [k, String(v)]))
    const codes = new Set<string>(batch.source.employees.map((e: any) => e.code))
    const eligible = new Set((await eligible_employees(batch)).map(e => String(e.uuid)))
    const values = Object.values(mappings)
    if (Object.keys(mappings).some(k => !codes.has(k)) || values.some(v => !eligible.has(v)) || new Set(values).size !== Object.keys(mappings).length) {
      throw validationError('Liên kết nhân sự không hợp lệ hoặc bị trùng.')
    }
    const saved = (await currentDb().query<AttendanceEmployeeMapping>(
      'SELECT * FROM leave_domain_attendanceemployeemapping WHERE source_code = ANY($1::text[]) ORDER BY id', [[...codes]])).rows
    if (saved.some(m => mappings[m.source_code] !== String(m.employee_id))) throw ImportConflict('Không được đổi liên kết đã lưu từ lần nhập trước.')
    apply_summary_mappings(batch, data.summary_mappings)
    batch.mappings = mappings
    await saveBatch(batch, ['source', 'mappings'])
    return batch
  })
  return preview_payload(batch)
}

async function pending(ctx: Ctx) {
  await require_import(ctx.user)
  const params: unknown[] = [userId(ctx.user)]
  let extra = ''
  const month = ctx.query.month
  if (month) {
    const [start] = month_bounds(month)
    params.push(start)
    extra = 'AND month = $2'
  }
  const batches = (await currentDb().query<Batch>(
    `SELECT * FROM leave_domain_attendanceimport WHERE imported_by_id = $1 AND committed_at IS NULL ${extra} ORDER BY created_at DESC LIMIT 1`, params)).rows
  const out = []
  for (const b of batches) out.push(await preview_payload(b))
  return out
}

async function import_options(ctx: Ctx) {
  await require_import(ctx.user)
  const teams = (await currentDb().query<Team>('SELECT * FROM people_domain_team WHERE is_active ORDER BY name')).rows
  return teams.map(t => ({ uuid: String(t.uuid), name: t.name }))
}

async function import_list(ctx: Ctx) {
  await require_import(ctx.user)
  const batches = (await currentDb().query<Batch>(
    `SELECT b.*, u.username AS imported_by_username FROM leave_domain_attendanceimport b JOIN auth_user u ON u.id = b.imported_by_id
     WHERE b.committed_at IS NOT NULL AND b.sha256 NOT LIKE 'phone-clock-%' ORDER BY b.created_at DESC LIMIT 100`)).rows // ADR-0154: phone months are not file imports
  const out = []
  for (const b of batches) out.push(await import_summary(b))
  return out
}

/** Python exceptions caught by the preview view (ParseError, DefusedXmlException, ValueError, TypeError, KeyError). */
const isParseFailure = (e: unknown) => !(e instanceof ApiError)

async function import_preview(ctx: Ctx) {
  await require_import(ctx.user)
  const values = UploadSerializer(ctx)
  const upload = values.file
  if (!upload.filename.toLowerCase().endsWith('.xlsx') || upload.data.length > MAX_BYTES) throw validationError('Chỉ nhận .xlsx tối đa 10 MB.')
  const content = upload.data.subarray(0, MAX_BYTES + 1)
  let parsed: any
  try {
    parsed = await parse_workbook(content)
  } catch (exc) {
    if (isParseFailure(exc)) throw validationError('File Excel hỏng hoặc cấu trúc không được hỗ trợ.')
    throw exc
  }
  const selected_month = values.month
  await reuse_summary_links(parsed)
  if (selected_month && selected_month !== parsed.month) {
    throw validationError(`File thuộc tháng ${parsed.month}, khác tháng đã chọn. Chọn đúng tháng rồi tải lại.`)
  }
  if (values.team_uuid) {
    const team = (await currentDb().query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1 AND is_active', [values.team_uuid])).rows[0]
    if (!team) throw new ApiError(404, 'No Team matches the given query.', 'not_found')
    parsed.team_uuid = String(team.uuid)
    parsed.team_name = team.name
  }
  const baseline = await baselineFor(parsed.month)
  const mappings = await mappingsFor(parsed.employees.map((e: any) => e.code))
  const batch = await createImport({ filename: upload.filename, content, month: parsed.month, source: parsed, baseline, mappings, user: ctx.user })
  return respond(201, await preview_payload(batch))
}

async function import_commit(ctx: Ctx) {
  await require_import(ctx.user)
  const data = CommitSerializer(ctx.data)
  let batch: Batch
  try {
    batch = await commit_batch(ctx.user, ctx.params.pk, data.mappings, data.replace_existing, data.summary_mappings, data.selected_codes ?? null)
  } catch (exc) {
    if (isIntegrityError(exc)) throw ImportConflict()
    throw exc
  }
  return import_summary(batch)
}

export const AttendanceImportViewSet = {
  list: defineView({ get: import_list }),
  pending: defineView({ get: pending }),
  options: defineView({ get: import_options }),
  preview: defineView({ post: import_preview }),
  exclude_row: defineView({ post: withPk(exclude_row) }),
  save_mapping: defineView({ post: withPk(save_mapping) }),
  commit: defineView({ post: withPk(import_commit) }),
} satisfies Record<string, ViewDef>
