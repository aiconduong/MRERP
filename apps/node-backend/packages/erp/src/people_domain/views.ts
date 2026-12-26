// Port of people_domain/views.py (EmployeeViewSet, AccessViewSet, AuditViewSet, TeamViewSet) plus the DefaultRouter
// API root. urls.ts mounts each route on the same Django path. Same JSON, status codes and messages as DRF.
import {
  type AuthUser, type Ctx, type Errors, MSG, type ViewDef, apiError, charField, currentDb, cycleKey, defineView, noContent,
  notFound, now, pageWindow, permissionDenied, rawResponse, respond, sessionAuthHash, validationError,
} from '@mrerp/core'
import { randomUUID } from 'node:crypto'
import { FileNotFoundError, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { pyUuid as py_uuid } from '../../../core/src/extra/crm-sales-py.js'
import {
  LEADER_EDIT_FIELDS, can_edit_employee, can_view_hr_detail, get_actor_employee, is_full_editor, not_admin_sql, visible_employee_queryset, works_in_sql,
} from './access.js'
import {
  ADD_EMPLOYEE, CHANGE_EMPLOYMENT_STATUS, CHANGE_OWN_PASSWORD, CHANGE_OWN_PROFILE, IMPORT_EXPORT_EMPLOYEE, MANAGE_ACCESS,
  MANAGE_ACCOUNT, MANAGE_MEMBERSHIP, MANAGE_ORGANIZATION, PROMOTE_EMPLOYEE, PROVISION_ACCOUNT, RESET_PASSWORD, VIEW_ADMIN_PANEL,
  VIEW_COMPANY_DIRECTORY, VIEW_EMPLOYEE,
} from './capabilities.js'
import {
  change_employment, change_own_password, provision_employee_account, reset_employee_password, set_employee_account_lock,
} from './account_services.js'
import { access_projection, set_access_bundle, visible_audit_queryset } from './admin_services.js'
import { admin_overview, matrix_projection, role_members, roles_adopted, set_matrix_cell, set_role_member } from './matrix_services.js'
import { create_grant, list_grants, revoke_grant } from './grant_services.js'
import { missing_fields, missing_text } from './profile_approval.js'
import { can_view_career, career_log, remove_career, save_career } from './career.js'
import { set_extra_team } from './extra_teams.js'
import { export_employee_rows, import_employee_csv } from './csv_services.js'
import { people_settings } from './identity_adapter.js'
import type { AuditEvent, Employee, EmploymentTransition, Team, TeamLeadership, TeamMembershipHistory } from './models.js'
import {
  AccessAccountSerializer, AccessUpdateSerializer, AccountHandoverSerializer, AccountProvisionSerializer, AuditEventSerializer,
  ChangePasswordSerializer, EmployeeBasicSerializer, EmployeeCreateSerializer, EmployeeHRSerializer, EmployeeHistorySerializer,
  EmployeeLeaderSerializer, EmployeeSelfSerializer, EmployeeSelfUpdateSerializer, EmployeeUpdateSerializer,
  EmploymentCommandSerializer, ExtraTeamSerializer, LeadershipSerializer, MembershipSerializer, PromotionSerializer, type SerializerContext,
  TeamLeadershipSerializer, TeamSerializer,
} from './serializers.js'
import {
  assign_team, audit, create_probation_employee, promote_employee, update_employee_details, update_self_profile,
} from './services.js'

type Actor = Ctx['user']

// ---------------------------------------------------------------- helpers

/** account_operation_key(request): the Idempotency-Key header as a UUID, or None. */
export function account_operation_key(request: Ctx): string | null {
  const value = request.headers['idempotency-key']
  if (!value) return null
  try {
    return py_uuid(value)
  } catch {
    throw validationError('Idempotency-Key phải là UUID.')
  }
}

export async function require_capability(user: Actor, capability: string): Promise<void> {
  await get_actor_employee(user)
  if (!user.hasPerm(capability)) throw permissionDenied('Bạn không có capability phù hợp.')
}

const context = (ctx: Ctx): SerializerContext => ({ request: { user: ctx.user } })

/** uuid.UUID(value) -> canonical text, or null when Python would raise ValueError. */
function pyUuid(value: string): string | null {
  try { return py_uuid(value) } catch { return null }
}

const DJANGO_404 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>Not Found</title>\n</head>\n<body>\n  <h1>Not Found</h1><p>The requested resource was not found on this server.</p>\n</body>\n</html>\n'

/** The DefaultRouter lookup regex is [^/.]+: a pk with a dot does not resolve (Django HTML 404). */
const badLookup = (value: string | undefined) => value === undefined || value.includes('.')
const html404 = () => rawResponse(404, DJANGO_404, 'text/html; charset=utf-8')

/**
 * Django get_object_or_404 on a UUID primary key: an invalid UUID raises django ValidationError, which DRF does not
 * handle (server error); a missing row is Http404("No <Model> matches the given query.").
 */
function uuidOr500(pk: string): string {
  const value = pyUuid(pk)
  if (value === null) throw new Error(`“${pk}” is not a valid UUID.`)
  return value
}

const shift = (sql: string, by: number) => sql.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + by}`)

async function employeeOr404(pk: string, scope?: { where: string; params: unknown[] }, extra?: { where: string; params: unknown[] }): Promise<Employee> {
  const value = uuidOr500(pk)
  const where: string[] = [], params: unknown[] = []
  for (const part of [scope, extra]) {
    if (!part) continue
    where.push(`(${shift(part.where, params.length)})`)
    params.push(...part.params)
  }
  params.push(value)
  where.push(`e.uuid = $${params.length}`)
  const r = await currentDb().query<Employee>(`SELECT e.* FROM people_domain_employee e WHERE ${where.join(' AND ')}`, params)
  if (!r.rows[0]) throw notFound('No Employee matches the given query.')
  return r.rows[0]
}

async function refreshEmployee(pk: string): Promise<Employee> {
  return (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [pk])).rows[0]
}

/** Django icontains: UPPER(col::text) LIKE UPPER('%value%') with \ % _ escaped. */
const likeContains = (value: string) => `%${value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')}%`

/** Python str.strip() (whitespace). */
const pyStrip = (s: string) => s.replace(/^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/gu, '')

const pageRequest = (ctx: Ctx) => ({ absoluteUrl: ctx.absoluteUrl(), query: ctx.query })

// ---------------------------------------------------------------- EmployeeViewSet

/** EmployeeViewSet.get_queryset() as an SQL condition on people_domain_employee `e`. */
async function employee_queryset(ctx: Ctx): Promise<{ where: string; params: unknown[] }> {
  await require_capability(ctx.user, VIEW_EMPLOYEE)
  const q = await visible_employee_queryset(ctx.user)
  const where = [`(${q.where})`], params = [...q.params]
  const search = pyStrip(ctx.query.search ?? '')
  const team_uuid = ctx.query.team
  if (search) {
    params.push(likeContains(search))
    const n = params.length
    where.push(`(UPPER(e.employee_code::text) LIKE UPPER($${n}) OR UPPER(e.display_name::text) LIKE UPPER($${n}) OR UPPER(e.job_title::text) LIKE UPPER($${n}) OR UPPER(e.second_job_title::text) LIKE UPPER($${n}))`)
  }
  if (team_uuid) {
    params.push(uuidOr500(team_uuid))
    where.push(works_in_sql(`$${params.length}::uuid`))
  }
  return { where: where.join(' AND '), params }
}

function employee_serializer(ctx: Ctx) {
  if (can_view_hr_detail(ctx.user)) return EmployeeHRSerializer
  if (ctx.user.hasPerm(VIEW_COMPANY_DIRECTORY)) return EmployeeLeaderSerializer
  return EmployeeBasicSerializer
}

async function employee_list(ctx: Ctx) {
  const db = currentDb()
  const q = await employee_queryset(ctx)
  const count = async (extra = '') => (await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM people_domain_employee e WHERE ${q.where}${extra}`, q.params)).rows[0].n
  const counts = { all: await count(), official: await count(` AND e.employment_status = 'official'`), probation: await count(` AND e.employment_status = 'probation'`) }
  const status = ctx.query.employment_status ?? ''
  let where = q.where
  if (status) {
    if (status !== 'official' && status !== 'probation') throw validationError({ employment_status: 'Trạng thái lọc không hợp lệ.' })
    where += ` AND e.employment_status = '${status}'`
  }
  const total = status ? counts[status as 'official' | 'probation'] : counts.all
  const page = pageWindow(pageRequest(ctx), total)
  const rows = (await db.query<Employee>(
    `SELECT e.* FROM people_domain_employee e WHERE ${where} ORDER BY e.employee_code LIMIT ${page.limit} OFFSET ${page.offset}`, q.params)).rows
  const body: Record<string, unknown> = page.body(await employee_serializer(ctx).many(rows, context(ctx)))
  body.status_counts = counts
  return body
}

async function employee_retrieve(ctx: Ctx) {
  if (badLookup(ctx.params.pk)) return html404()
  const employee = await employeeOr404(ctx.params.pk, await employee_queryset(ctx))
  return employee_serializer(ctx).to_representation(employee, context(ctx))
}

async function employee_create(ctx: Ctx) {
  await require_capability(ctx.user, ADD_EMPLOYEE)
  const data = await EmployeeCreateSerializer.validate(ctx.data)
  const [employee, temporary_password] = await create_probation_employee({ actor: ctx.user, ...data })
  const payload = await EmployeeHRSerializer.to_representation(employee, context(ctx))
  if (temporary_password) payload.temporary_password = temporary_password
  return respond(201, payload)
}

async function employee_partial_update(ctx: Ctx) {
  if (badLookup(ctx.params.pk)) return html404()
  const employee = await employeeOr404(ctx.params.pk, await visible_employee_queryset(ctx.user))
  if (!(await can_edit_employee(ctx.user, employee))) throw permissionDenied('Bạn không có quyền sửa hồ sơ nhân sự này.')
  const full = is_full_editor(ctx.user)
  const keys = ctx.data && typeof ctx.data === 'object' ? Object.keys(ctx.data) : []
  if (!full && keys.some(k => !LEADER_EDIT_FIELDS.has(k) && k !== 'expected_version')) {
    throw permissionDenied('Leader chỉ sửa họ tên, vị trí, thị trường và cấp bậc của nhân sự trong Team mình.')
  }
  const validated = await EmployeeUpdateSerializer.validate(ctx.data, { instance: employee, partial: true })
  if (!('expected_version' in validated)) return respond(400, { expected_version: 'Trường này là bắt buộc.' })
  const updated = await update_employee_details({ actor: ctx.user, employee, validated_data: { ...validated } })
  const result = can_view_hr_detail(ctx.user) ? EmployeeHRSerializer : EmployeeLeaderSerializer
  return result.to_representation(updated, context(ctx))
}

async function employee_me(ctx: Ctx) {
  let employee = await get_actor_employee(ctx.user)
  if (ctx.method === 'PATCH') {
    await require_capability(ctx.user, CHANGE_OWN_PROFILE)
    const validated = EmployeeSelfUpdateSerializer.validate(ctx.data, { partial: true })
    if (!('expected_version' in validated)) throw validationError({ expected_version: 'Trường này là bắt buộc.' })
    employee = await update_self_profile({ actor: ctx.user, validated_data: { ...validated } })
  }
  return EmployeeSelfSerializer.to_representation(employee, context(ctx))
}

/**
 * 18/12/2026 (người dùng duyệt mockup ho-so-cong): the person ticks "Tôi đã kiểm tra và xác nhận đúng" once. Saves the
 * fields sent with it (same rules as PATCH me/), then stamps profile_confirmed_at; a second call keeps the first stamp.
 * 26/12/2026: only a complete profile can be confirmed; HCNS then approves it (profile_approval.ts).
 */
async function employee_confirm_profile(ctx: Ctx) {
  let employee = await get_actor_employee(ctx.user)
  const validated = EmployeeSelfUpdateSerializer.validate(ctx.data, { partial: true })
  if (!('expected_version' in validated)) throw validationError({ expected_version: 'Trường này là bắt buộc.' })
  const missing = missing_fields({ ...employee, ...validated } as Employee)
  if (missing.length) throw validationError({ missing: missing_text(missing) })
  if (Object.keys(validated).some(k => k !== 'expected_version')) {
    await require_capability(ctx.user, CHANGE_OWN_PROFILE)
    employee = await update_self_profile({ actor: ctx.user, validated_data: { ...validated } })
  } else if (employee.version !== validated.expected_version) {
    throw validationError({ version: 'Hồ sơ đã thay đổi. Hãy tải lại trước khi lưu.' })
  }
  if (!employee.profile_confirmed_at) {
    employee = (await currentDb().query<Employee>(
      `UPDATE people_domain_employee SET profile_confirmed_at = $1, profile_return_note = '' WHERE uuid = $2 AND profile_confirmed_at IS NULL RETURNING *`, [now(), employee.uuid])).rows[0]
      ?? (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [employee.uuid])).rows[0]
    await audit({ actor: ctx.user, action: 'people.employee.profile_confirmed', target: employee, changes: {} })
  }
  return EmployeeSelfSerializer.to_representation(employee, context(ctx))
}

const BANK_QR_MAX = 2 * 1024 * 1024
const BANK_QR_TYPES = new Set(['image/jpeg', 'image/png'])

/** Own bank QR picture: POST (one PNG/JPG, up to 2 MB, field "file") replaces it, DELETE removes it. */
async function employee_my_bank_qr(ctx: Ctx) {
  const employee = await get_actor_employee(ctx.user)
  if (ctx.method === 'GET') return bankQrFile(employee)
  await require_capability(ctx.user, CHANGE_OWN_PROFILE)
  const db = currentDb()
  if (ctx.method === 'DELETE') {
    if (employee.bank_qr_storage_key) {
      const saved = (await db.query<Employee>(`UPDATE people_domain_employee SET bank_qr_storage_key = '', bank_qr_content_type = '', updated_at = $1 WHERE uuid = $2 RETURNING *`, [now(), employee.uuid])).rows[0]
      await delete_stored_file(employee.bank_qr_storage_key)
      await audit({ actor: ctx.user, action: 'people.employee.updated', target: saved, changes: { bank_qr: { changed: true } } })
      return EmployeeSelfSerializer.to_representation(saved, context(ctx))
    }
    return EmployeeSelfSerializer.to_representation(employee, context(ctx))
  }
  const uploads = ctx.files.filter(f => f.field === 'file')
  if (uploads.length !== 1) throw validationError({ file: 'Hãy chọn một ảnh mã QR.' })
  const stored = await save_upload(uploads[0], 'bank-qr', { max_file_size: BANK_QR_MAX })
  if (!BANK_QR_TYPES.has(stored.content_type)) {
    await delete_stored_file(stored.storage_key)
    throw validationError({ file: 'Chỉ nhận ảnh PNG hoặc JPG.' })
  }
  const saved = (await db.query<Employee>('UPDATE people_domain_employee SET bank_qr_storage_key = $1, bank_qr_content_type = $2, updated_at = $3 WHERE uuid = $4 RETURNING *',
    [stored.storage_key, stored.content_type, now(), employee.uuid])).rows[0]
  if (employee.bank_qr_storage_key) await delete_stored_file(employee.bank_qr_storage_key)
  await audit({ actor: ctx.user, action: 'people.employee.updated', target: saved, changes: { bank_qr: { changed: true } } })
  return EmployeeSelfSerializer.to_representation(saved, context(ctx))
}

/** Someone's bank QR picture: HR/CEO (HR detail) or the person; Leader and others get 404 like an unknown employee. */
async function employee_bank_qr(ctx: Ctx) {
  const target = pyUuid(ctx.params.pk)
  const db = currentDb()
  const employee = target ? (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [target])).rows[0] : undefined
  if (!employee) throw notFound()
  if (!can_view_hr_detail(ctx.user)) {
    const own = await get_actor_employee(ctx.user)
    if (own.uuid !== employee.uuid) throw notFound()
  }
  return bankQrFile(employee)
}

async function bankQrFile(employee: Employee) {
  if (!employee.bank_qr_storage_key) throw notFound()
  try { return await protected_file_response(employee.bank_qr_storage_key, `qr-${employee.employee_code}`, employee.bank_qr_content_type) }
  catch (e) { if (e instanceof FileNotFoundError) throw notFound(); throw e }
}

/** django.contrib.auth.update_session_auth_hash: new session key, hash of the new password. */
async function update_session_auth_hash(ctx: Ctx): Promise<void> {
  const db = currentDb()
  await cycleKey(db, ctx.session)
  const user = ctx.user as AuthUser
  const pw = (await db.query<{ password: string }>('SELECT password FROM auth_user WHERE id = $1', [user.id])).rows[0]?.password
  if (pw !== undefined) ctx.session.set('_auth_user_hash', sessionAuthHash(pw, ctx.settings.secretKey))
}

async function employee_change_password(ctx: Ctx) {
  if (people_settings().IDENTITY_MODE === 'native') {
    // An active account must be able to clear its temporary-password requirement, even before it receives any
    // business capability.
    await get_actor_employee(ctx.user)
  } else {
    await require_capability(ctx.user, CHANGE_OWN_PASSWORD)
  }
  const data = ChangePasswordSerializer.validate(ctx.data)
  await change_own_password({ actor: ctx.user, ...data })
  await update_session_auth_hash(ctx)
  return noContent()
}

async function employee_promote(ctx: Ctx) {
  await require_capability(ctx.user, PROMOTE_EMPLOYEE)
  const target = await employeeOr404(ctx.params.pk)
  const data = PromotionSerializer.validate(ctx.data)
  const updated = await promote_employee({ actor: ctx.user, target, ...data })
  return EmployeeLeaderSerializer.to_representation(updated)
}

async function employee_membership(ctx: Ctx) {
  await require_capability(ctx.user, MANAGE_MEMBERSHIP)
  const employee = await employeeOr404(ctx.params.pk)
  const data = MembershipSerializer.validate(ctx.data)
  let team: Team | null = null
  if (data.team_uuid) {
    team = (await currentDb().query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1 AND is_active', [data.team_uuid])).rows[0] ?? null
    if (!team) throw notFound('No Team matches the given query.')
  }
  const updated = await assign_team({ actor: ctx.user, employee, team })
  return EmployeeLeaderSerializer.to_representation(updated)
}

/** ADR-0168: the second Team of a person who works in two markets (HR/CEO only; team_uuid null takes it away). */
async function employee_extra_team(ctx: Ctx) {
  await require_capability(ctx.user, MANAGE_MEMBERSHIP)
  const employee = await employeeOr404(ctx.params.pk)
  const data = ExtraTeamSerializer.validate(ctx.data)
  let team: Team | null = null
  if (data.team_uuid) {
    team = (await currentDb().query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1 AND is_active', [data.team_uuid])).rows[0] ?? null
    if (!team) throw notFound('No Team matches the given query.')
  }
  const updated = await set_extra_team({ actor: ctx.user, employee, team, market: data.market })
  return EmployeeHRSerializer.to_representation(updated, context(ctx))
}

/** ADR-0168: Nhật ký sự nghiệp. Read by the person, their Leaders, HR and CEO; POST/PATCH/DELETE (HR/CEO) return the whole log. */
async function employee_career(ctx: Ctx) {
  await get_actor_employee(ctx.user)
  const employee = await employeeOr404(ctx.params.pk)
  if (!(await can_view_career(ctx.user, employee))) throw permissionDenied('Bạn không có quyền xem nhật ký sự nghiệp của người này.')
  if (ctx.method === 'DELETE') await remove_career({ actor: ctx.user, employee, entry: ctx.params.entry })
  else if (ctx.method === 'POST' || ctx.method === 'PATCH') await save_career({ actor: ctx.user, employee, entry: ctx.params.entry ?? null, data: ctx.data })
  const log = await career_log(ctx.user, employee)
  return ctx.method === 'POST' ? respond(201, log) : log
}

async function employee_provision_account(ctx: Ctx) {
  await require_capability(ctx.user, PROVISION_ACCOUNT)
  const employee = await employeeOr404(ctx.params.pk)
  const data = AccountProvisionSerializer.validate(ctx.data)
  const [updated, password] = await provision_employee_account({ actor: ctx.user, employee, operation_id: account_operation_key(ctx), ...data })
  return { employee: await EmployeeHRSerializer.to_representation(updated, context(ctx)), temporary_password: password }
}

async function employee_handover_account(ctx: Ctx) {
  const { HANDOVER_CAPABILITIES, handover_account } = await import('./handover_services.js')
  for (const capability of HANDOVER_CAPABILITIES) await require_capability(ctx.user, capability)
  const employee = await employeeOr404(ctx.params.pk)
  const data = await AccountHandoverSerializer.validate(ctx.data)
  const [successor, password] = await handover_account({ actor: ctx.user, employee, ...data })
  return respond(201, { employee: await EmployeeHRSerializer.to_representation(successor, context(ctx)), temporary_password: password },
    { 'cache-control': 'no-store' })
}

async function employee_reset_password(ctx: Ctx) {
  await require_capability(ctx.user, RESET_PASSWORD)
  const employee = await employeeOr404(ctx.params.pk)
  const password = await reset_employee_password({ actor: ctx.user, employee, operation_id: account_operation_key(ctx) })
  return { employee: await EmployeeLeaderSerializer.to_representation(employee, context(ctx)), temporary_password: password }
}

function lockView(locked: boolean) {
  return async (ctx: Ctx) => {
    await require_capability(ctx.user, MANAGE_ACCOUNT)
    const employee = await employeeOr404(ctx.params.pk)
    await set_employee_account_lock({ actor: ctx.user, employee, locked, operation_id: account_operation_key(ctx) })
    return { employee: await EmployeeHRSerializer.to_representation(await refreshEmployee(employee.uuid), context(ctx)) }
  }
}

async function employee_retry_account(ctx: Ctx) {
  await require_capability(ctx.user, MANAGE_ACCOUNT)
  if (people_settings().IDENTITY_MODE !== 'oidc') throw notFound()
  const { retry } = await import('../identity_domain/accounts.js')
  let employee = await employeeOr404(ctx.params.pk)
  let password: string | null
  ;[employee, password] = (await retry({ actor: ctx.user as AuthUser, employee: employee as any })) as [Employee, string | null]
  return { employee: await EmployeeHRSerializer.to_representation(employee, context(ctx)), temporary_password: password }
}

async function employee_employment(ctx: Ctx) {
  await require_capability(ctx.user, CHANGE_EMPLOYMENT_STATUS)
  const employee = await employeeOr404(ctx.params.pk)
  const data = EmploymentCommandSerializer.validate(ctx.data)
  const updated = await change_employment({ actor: ctx.user, employee, ...data })
  return EmployeeHRSerializer.to_representation(updated, context(ctx))
}

async function employee_history(ctx: Ctx) {
  const db = currentDb()
  await get_actor_employee(ctx.user)
  const employee = await employeeOr404(ctx.params.pk)
  if (!(await can_view_career(ctx.user, employee))) {
    throw permissionDenied('Bạn không có scope xem lịch sử Employee này.')
  }
  const employment = (await db.query<EmploymentTransition>(
    'SELECT * FROM people_domain_employmenttransition WHERE employee_id = $1 ORDER BY effective_at DESC', [employee.uuid])).rows
  const membership = (await db.query<TeamMembershipHistory>(
    'SELECT * FROM people_domain_teammembershiphistory WHERE employee_id = $1 ORDER BY effective_at DESC', [employee.uuid])).rows
  return EmployeeHistorySerializer(employment, membership)
}

async function employee_import_csv(ctx: Ctx) {
  await require_capability(ctx.user, IMPORT_EXPORT_EMPLOYEE)
  // parser_classes=[MultiPartParser]: any other non-empty body is 415.
  const type = (ctx.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
  if (ctx.rawBody.length && type !== 'multipart/form-data') {
    throw apiError(415, MSG['exception.UnsupportedMediaType'].replace('{media_type}', ctx.headers['content-type'] ?? ''), 'unsupported_media_type')
  }
  const uploaded_file = ctx.files.filter(f => f.field === 'file').at(-1)
  if (!uploaded_file) throw validationError({ file: 'File CSV là bắt buộc.' })
  return { created: await import_employee_csv({ actor: ctx.user, uploaded_file }) }
}

/** csv.writer (excel dialect, QUOTE_MINIMAL, \r\n). */
function csvLine(row: unknown[]): string {
  if (row.length === 1 && (row[0] === '' || row[0] === null || row[0] === undefined)) return '""\r\n'
  return row.map(v => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }).join(',') + '\r\n'
}

async function employee_export_csv(ctx: Ctx) {
  await require_capability(ctx.user, IMPORT_EXPORT_EMPLOYEE)
  const body = '\ufeff' + (await export_employee_rows()).map(csvLine).join('')
  return rawResponse(200, Buffer.from(body, 'utf8'), 'text/csv; charset=utf-8', { 'content-disposition': 'attachment; filename="mrerp-employees.csv"' })
}

/** Detail routes resolve only when the pk matches the router lookup regex [^/.]+. */
const withPk = (fn: (ctx: Ctx) => Promise<unknown>) => async (ctx: Ctx) => (badLookup(ctx.params.pk) ? html404() : fn(ctx))

export const EmployeeViewSet = {
  list: defineView({ get: employee_list, post: employee_create }),
  me: defineView({ get: employee_me, patch: employee_me }),
  change_password: defineView({ post: employee_change_password }),
  confirm_profile: defineView({ post: employee_confirm_profile }),
  my_bank_qr: defineView({ get: employee_my_bank_qr, post: employee_my_bank_qr, delete: employee_my_bank_qr }),
  bank_qr: defineView({ get: withPk(employee_bank_qr) }),
  import_csv: defineView({ post: employee_import_csv }),
  export_csv: defineView({ get: employee_export_csv }),
  detail: defineView({ get: withPk(employee_retrieve), patch: withPk(employee_partial_update) }),
  promote: defineView({ post: withPk(employee_promote) }),
  membership: defineView({ put: withPk(employee_membership) }),
  extra_team: defineView({ put: withPk(employee_extra_team) }),
  career: defineView({ get: withPk(employee_career), post: withPk(employee_career) }),
  career_entry: defineView({ patch: withPk(employee_career), delete: withPk(employee_career) }),
  provision_account: defineView({ post: withPk(employee_provision_account) }),
  handover_account: defineView({ post: withPk(employee_handover_account) }),
  reset_password: defineView({ post: withPk(employee_reset_password) }),
  lock_account: defineView({ post: withPk(lockView(true)) }),
  retry_account: defineView({ post: withPk(employee_retry_account) }),
  unlock_account: defineView({ post: withPk(lockView(false)) }),
  employment: defineView({ post: withPk(employee_employment) }),
  history: defineView({ get: withPk(employee_history) }),
} satisfies Record<string, ViewDef>

// ---------------------------------------------------------------- AccessViewSet / AuditViewSet

export const AccessViewSet = {
  list: defineView({
    async get(ctx) {
      await require_capability(ctx.user, VIEW_ADMIN_PANEL)
      return AccessAccountSerializer.many(await access_projection() as any)
    },
  }),
  bundle: defineView({
    async put(ctx) {
      await require_capability(ctx.user, MANAGE_ACCESS)
      // ADR-0161: once the matrix is adopted, rights follow roles; per-person bundles are gone.
      if (await roles_adopted()) throw apiError(410, 'Dùng Ma trận phân quyền.')
      const data = AccessUpdateSerializer.validate(ctx.data)
      const employee = await employeeOr404(data.employee_uuid)
      await set_access_bundle({ actor: ctx.user, employee, bundle: data.bundle })
      return noContent()
    },
  }),
} satisfies Record<string, ViewDef>

// ADR-0161: Quản trị hệ thống. Reads need view_people_admin_panel; changes need manage_people_access (checked again in the service).
const bodyString = (data: any, field: string): string => {
  const v = data?.[field]
  if (typeof v !== 'string' || !v) throw validationError({ [field]: 'Trường này là bắt buộc.' })
  return v
}
const bodyBool = (data: any, field: string): boolean => {
  if (typeof data?.[field] !== 'boolean') throw validationError({ [field]: 'Phải là true hoặc false.' })
  return data[field]
}

export const AdminMatrixViewSet = {
  overview: defineView({
    async get(ctx) {
      await require_capability(ctx.user, VIEW_ADMIN_PANEL)
      return admin_overview()
    },
  }),
  matrix: defineView({
    async get(ctx) {
      await require_capability(ctx.user, VIEW_ADMIN_PANEL)
      return matrix_projection()
    },
  }),
  cell: defineView({
    async put(ctx) {
      await require_capability(ctx.user, MANAGE_ACCESS)
      const version = Number(ctx.data?.version)
      if (!Number.isInteger(version)) throw validationError({ version: 'Thiếu phiên bản.' })
      return set_matrix_cell({ actor: ctx.user, role_key: bodyString(ctx.data, 'role_key'), code: bodyString(ctx.data, 'code'), on: bodyBool(ctx.data, 'on'), version })
    },
  }),
  members: defineView({
    async get(ctx) {
      await require_capability(ctx.user, VIEW_ADMIN_PANEL)
      return role_members(String(ctx.params.key))
    },
    async put(ctx) {
      await require_capability(ctx.user, MANAGE_ACCESS)
      const employee_uuid = pyUuid(bodyString(ctx.data, 'employee_uuid'))
      if (!employee_uuid) throw validationError({ employee_uuid: 'Mã nhân sự không hợp lệ.' })
      await set_role_member({ actor: ctx.user, role_key: String(ctx.params.key), employee_uuid, on: bodyBool(ctx.data, 'on') })
      return noContent()
    },
  }),
  grants: defineView({
    async get(ctx) {
      const emp = ctx.query?.employee ? pyUuid(String(ctx.query.employee)) : null
      if (ctx.query?.employee && !emp) throw validationError({ employee: 'Mã nhân sự không hợp lệ.' })
      return list_grants({ actor: ctx.user, status: ctx.query?.status ? String(ctx.query.status) : undefined, employee: emp })
    },
    async post(ctx) {
      const employee_uuid = pyUuid(bodyString(ctx.data, 'employee_uuid'))
      if (!employee_uuid) throw validationError({ employee_uuid: 'Mã nhân sự không hợp lệ.' })
      return respond(201, await create_grant({
        actor: ctx.user,
        employee_uuid,
        code: bodyString(ctx.data, 'code'),
        expires_on: ctx.data?.expires_on,
        note: ctx.data?.note,
      }))
    },
  }),
  grantRevoke: defineView({
    async post(ctx) {
      return revoke_grant({ actor: ctx.user, grant_uuid: String(ctx.params.grant_uuid) })
    },
  }),
} satisfies Record<string, ViewDef>

export const AuditViewSet = {
  list: defineView({
    async get(ctx) {
      await get_actor_employee(ctx.user)
      const q = visible_audit_queryset(ctx.user)
      const db = currentDb()
      const total = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM people_domain_auditevent a WHERE ${q.where}`, q.params)).rows[0].n
      const page = pageWindow(pageRequest(ctx), total)
      const rows = (await db.query<AuditEvent>(
        `SELECT a.* FROM people_domain_auditevent a WHERE ${q.where} ORDER BY a.created_at DESC LIMIT ${page.limit} OFFSET ${page.offset}`, q.params)).rows
      return page.body(await AuditEventSerializer.many(rows, context(ctx)))
    },
  }),
} satisfies Record<string, ViewDef>

// ---------------------------------------------------------------- TeamViewSet (OrganizationViewSetMixin + ModelViewSet)

const require_read = (ctx: Ctx) => require_capability(ctx.user, VIEW_EMPLOYEE)
const require_write = (ctx: Ctx) => require_capability(ctx.user, MANAGE_ORGANIZATION)

/** TeamViewSet.get_queryset(): active Teams (ordering name), scoped to the actor. */
async function team_queryset(ctx: Ctx): Promise<{ where: string; params: unknown[] }> {
  const actor = await get_actor_employee(ctx.user)
  if (ctx.user.hasPerm(VIEW_COMPANY_DIRECTORY) || can_view_hr_detail(ctx.user)) return { where: 't.is_active', params: [] }
  if (actor.team_id) return { where: 't.is_active AND t.uuid = $1', params: [actor.team_id] }
  return { where: 'FALSE', params: [] }
}

/** GenericAPIView.get_object(): DRF get_object_or_404 turns an invalid UUID into a plain 404. */
async function team_object(ctx: Ctx): Promise<Team> {
  const q = await team_queryset(ctx)
  const pk = pyUuid(ctx.params.pk)
  if (pk === null) throw notFound()
  const r = await currentDb().query<Team>(`SELECT t.* FROM people_domain_team t WHERE ${q.where} AND t.uuid = $${q.params.length + 1}`, [...q.params, pk])
  if (!r.rows[0]) throw notFound('No Team matches the given query.')
  return r.rows[0]
}

const TEAM_UNIQUE = 'team có code đã tồn tại.'

/** TeamSerializer input (code, name writable; the rest read-only). */
type TeamInput = { code?: string; name?: string; group_name?: string; block_split?: string }
/** ADR-0147: how a Team's people split into khối on Sơ đồ tổ chức. */
export const BLOCK_SPLITS = ['', 'ads_test', 'google_facebook'] as const
const BLOCKS_OF: Record<string, string[]> = { '': [], ads_test: ['ads', 'test'], google_facebook: ['google', 'facebook'] }
async function validate_team(data: any, o: { instance?: Team; partial: boolean }): Promise<TeamInput> {
  const errors: Errors = {}, out: TeamInput = {}
  const code = charField(data, 'code', errors, { maxLength: 24, partial: o.partial })
  if (code !== undefined && code !== null && !errors.code) {
    const params: unknown[] = [code]
    let sql = 'SELECT 1 FROM people_domain_team WHERE code = $1'
    if (o.instance) { sql += ' AND uuid <> $2'; params.push(o.instance.uuid) }
    if ((await currentDb().query(sql + ' LIMIT 1', params)).rows.length) errors.code = [TEAM_UNIQUE]
    else out.code = code
  }
  const name = charField(data, 'name', errors, { maxLength: 120, partial: o.partial })
  if (name !== undefined && name !== null && !errors.name) out.name = name
  // ADR-0147: optional display fields; leaving them out keeps the stored value even on PUT.
  if (data && typeof data === 'object' && 'group_name' in data) {
    const value = data.group_name
    if (value !== null && typeof value !== 'string') errors.group_name = ['Nhóm phải là chữ.']
    else if ((value ?? '').trim().length > 60) errors.group_name = ['Nhóm tối đa 60 ký tự.']
    else out.group_name = (value ?? '').trim()
  }
  if (data && typeof data === 'object' && 'block_split' in data) {
    const value = data.block_split ?? ''
    if (!(BLOCK_SPLITS as readonly unknown[]).includes(value)) errors.block_split = ['Cách chia khối không hợp lệ.']
    else out.block_split = value
  }
  if (Object.keys(errors).length) throw validationError(errors)
  return out
}

const teamTarget = (t: Team) => ({ ...t, __class__: 'Team' })

async function team_list(ctx: Ctx) {
  await require_read(ctx)
  const q = await team_queryset(ctx)
  const db = currentDb()
  const total = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM people_domain_team t WHERE ${q.where}`, q.params)).rows[0].n
  const page = pageWindow(pageRequest(ctx), total)
  const rows = (await db.query<Team>(`SELECT t.* FROM people_domain_team t WHERE ${q.where} ORDER BY t.name LIMIT ${page.limit} OFFSET ${page.offset}`, q.params)).rows
  return page.body(await TeamSerializer.many(rows))
}

async function team_create(ctx: Ctx) {
  await require_write(ctx)
  const data = await validate_team(ctx.data, { partial: false })
  const at = now()
  const team = (await currentDb().query<Team>(
    `INSERT INTO people_domain_team (created_at, updated_at, uuid, code, name, is_active, department_id, ads_unit_split)
     VALUES ($1, $1, $2, $3, $4, true, NULL, false) RETURNING *`, [at, randomUUID(), data.code, data.name])).rows[0]
  await audit({ actor: ctx.user, action: 'people.team.created', target: teamTarget(team), changes: { code: team.code, name: team.name } })
  return respond(201, await TeamSerializer.to_representation(team))
}

async function team_retrieve(ctx: Ctx) {
  if (badLookup(ctx.params.pk)) return html404()
  await require_read(ctx)
  return TeamSerializer.to_representation(await team_object(ctx))
}

function team_update(partial: boolean) {
  return async (ctx: Ctx) => {
    if (badLookup(ctx.params.pk)) return html404()
    await require_write(ctx)
    const instance = await team_object(ctx)
    // Permission audit 18/12/2026: manage organization (Leaders hold it) renamed any Team; CRM follows the Team code.
    await require_leads_or_company(ctx, instance, 'Chỉ CEO hoặc Leader của Team được sửa Team.')
    const data = await validate_team(ctx.data, { instance, partial })
    const before = { code: instance.code, name: instance.name, group_name: instance.group_name, block_split: instance.block_split }
    const team = (await currentDb().query<Team>(
      'UPDATE people_domain_team SET code = $1, name = $2, group_name = $3, block_split = $4, updated_at = $5 WHERE uuid = $6 RETURNING *',
      [data.code ?? instance.code, data.name ?? instance.name, data.group_name ?? instance.group_name, data.block_split ?? instance.block_split, now(), instance.uuid])).rows[0]
    const changes: Record<string, unknown> = {}
    for (const field of ['code', 'name', 'group_name', 'block_split'] as const) {
      if (before[field] !== team[field]) changes[field] = { from: before[field], to: team[field] }
    }
    await audit({ actor: ctx.user, action: 'people.team.updated', target: teamTarget(team), changes })
    return TeamSerializer.to_representation(team)
  }
}

async function team_destroy(ctx: Ctx): Promise<never> {
  if (badLookup(ctx.params.pk)) return html404() as never
  throw permissionDenied('Slice đầu tiên không hỗ trợ xóa cứng organization.')
}

async function team_leaders(ctx: Ctx) {
  if (badLookup(ctx.params.pk)) return html404()
  const team = await team_object(ctx)
  const db = currentDb()
  if (ctx.method === 'GET') {
    await require_read(ctx)
    const links = (await db.query<TeamLeadership>(`SELECT tl.* FROM people_domain_teamleadership tl JOIN people_domain_employee e ON e.uuid = tl.leader_id
      WHERE tl.team_id = $1 AND ${not_admin_sql()}`, [team.uuid])).rows
    return TeamLeadershipSerializer.many(links)
  }
  await require_capability(ctx.user, MANAGE_MEMBERSHIP)
  const data = LeadershipSerializer.validate(ctx.data)
  const leader = (await db.query<Employee>(`SELECT * FROM people_domain_employee WHERE uuid = $1 AND rank = 'leader'`, [data.employee_uuid])).rows[0]
  if (!leader) throw notFound('No Employee matches the given query.')
  if (leader.uuid === (await get_actor_employee(ctx.user)).uuid) {
    throw permissionDenied('Không được tự gán quyền Leader–Team cho chính mình.')
  }
  // Security review 18/12/2026: a Leader made another Leader the Leader of any Team; now only Teams they lead.
  await require_leads_or_company(ctx, team, 'Chỉ HR/CEO hoặc Leader của Team được gán Leader.')
  let link = (await db.query<TeamLeadership>('SELECT * FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2', [team.uuid, leader.uuid])).rows[0]
  let created = false
  if (!link) {
    const at = now()
    link = (await db.query<TeamLeadership>(
      `INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id) VALUES ($1, $1, $2, $3, $4) RETURNING *`,
      [at, randomUUID(), leader.uuid, team.uuid])).rows[0]
    created = true
  }
  if (created) {
    await audit({ actor: ctx.user, action: 'people.leadership.created', target: { ...link, __class__: 'TeamLeadership' }, changes: { team: String(team.uuid), leader: String(leader.uuid) } })
  }
  return respond(created ? 201 : 200, await TeamLeadershipSerializer.to_representation(link))
}

async function team_remove_leader(ctx: Ctx) {
  if (badLookup(ctx.params.pk) || badLookup(ctx.params.employee_uuid)) return html404()
  await require_capability(ctx.user, MANAGE_MEMBERSHIP)
  const team = await team_object(ctx)
  const employee_uuid = ctx.params.employee_uuid
  const db = currentDb()
  const link = (await db.query<TeamLeadership>(
    'SELECT * FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2', [team.uuid, uuidOr500(employee_uuid)])).rows[0]
  if (!link) throw notFound('No TeamLeadership matches the given query.')
  if (link.leader_id === (await get_actor_employee(ctx.user)).uuid) {
    throw permissionDenied('Không được tự gỡ quan hệ Leader–Team của chính mình.')
  }
  await require_leads_or_company(ctx, team, 'Chỉ HR/CEO hoặc Leader của Team được gỡ Leader.')
  const target_uuid = String(link.uuid)
  await db.query('DELETE FROM people_domain_teamleadership WHERE uuid = $1', [link.uuid])
  await audit({ actor: ctx.user, action: 'people.leadership.removed', target: teamTarget(team), changes: { leadership_uuid: target_uuid, leader: String(employee_uuid) } })
  return noContent()
}

async function team_archive(ctx: Ctx) {
  if (badLookup(ctx.params.pk)) return html404()
  await require_capability(ctx.user, MANAGE_ORGANIZATION)
  const team = await team_object(ctx)
  const db = currentDb()
  const members = (await db.query('SELECT 1 FROM people_domain_employee WHERE team_id = $1 UNION ALL SELECT 1 FROM people_domain_extrateam WHERE team_id = $1 LIMIT 1', [team.uuid])).rows.length
  const leaders = members ? 0 : (await db.query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 LIMIT 1', [team.uuid])).rows.length
  if (members || leaders) throw validationError({ team: 'Phải chuyển hết nhân sự và gỡ toàn bộ Leader trước khi archive Team.' })
  const saved = (await db.query<Team>('UPDATE people_domain_team SET is_active = false, updated_at = $1 WHERE uuid = $2 RETURNING *', [now(), team.uuid])).rows[0]
  await audit({ actor: ctx.user, action: 'people.team.archived', target: teamTarget(saved), changes: { is_active: false } })
  return TeamSerializer.to_representation(saved)
}

// ---------------------------------------------------------------- ADR-0147: logo Team and khối per person

/** Any active Team by uuid (not scoped like team_object: a Leader may lead a Team that is not their own team_id). */
async function team_by_pk(ctx: Ctx): Promise<Team> {
  const pk = pyUuid(ctx.params.pk)
  if (pk === null) throw notFound()
  const team = (await currentDb().query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1 AND is_active', [pk])).rows[0]
  if (!team) throw notFound('No Team matches the given query.')
  return team
}

/** HR/CEO (manage organization) or a Leader of this Team. Everyone else gets 403. */
async function require_team_look(ctx: Ctx, team: Team): Promise<void> {
  // Security review 18/12/2026: manage organization alone (Leaders hold it) no longer covers every Team; ADR-0147 says
  // HR/CEO or the Leader of this Team.
  await require_leads_or_company(ctx, team, 'Chỉ HR/CEO hoặc Leader của Team được đổi logo và khối.')
}

/** HR/CEO (company scope) or a Leader of this Team; everyone else gets 403. */
async function require_leads_or_company(ctx: Ctx, team: Team, message: string): Promise<void> {
  if (can_view_hr_detail(ctx.user)) return
  const actor = await get_actor_employee(ctx.user)
  const leads = (await currentDb().query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2 LIMIT 1', [team.uuid, actor.uuid])).rows.length
  if (!leads) throw permissionDenied(message)
}

const LOGO_MAX = 2 * 1024 * 1024
const LOGO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

async function team_logo(ctx: Ctx) {
  if (badLookup(ctx.params.pk)) return html404()
  const team = await team_by_pk(ctx)
  const db = currentDb()
  if (ctx.method === 'GET') {
    // A logo is not sensitive: any signed-in employee may load it (the chart shows only Teams they can see).
    await get_actor_employee(ctx.user)
    if (!team.logo_storage_key) throw notFound()
    try { return await protected_file_response(team.logo_storage_key, `logo-${team.code}`, team.logo_content_type) }
    catch (e) { if (e instanceof FileNotFoundError) throw notFound(); throw e }
  }
  await require_team_look(ctx, team)
  if (ctx.method === 'DELETE') {
    if (!team.logo_storage_key) return noContent()
    const saved = (await db.query<Team>(`UPDATE people_domain_team SET logo_storage_key = '', logo_content_type = '', updated_at = $1 WHERE uuid = $2 RETURNING *`, [now(), team.uuid])).rows[0]
    await delete_stored_file(team.logo_storage_key)
    await audit({ actor: ctx.user, action: 'people.team.logo_removed', target: teamTarget(saved), changes: {} })
    return noContent()
  }
  const uploads = ctx.files.filter(f => f.field === 'logo')
  if (uploads.length !== 1) throw validationError({ logo: 'Hãy chọn một ảnh logo.' })
  const stored = await save_upload(uploads[0], 'team-logos', { max_file_size: LOGO_MAX })
  if (!LOGO_TYPES.has(stored.content_type)) {
    await delete_stored_file(stored.storage_key)
    throw validationError({ logo: 'Logo phải là ảnh JPG, PNG hoặc WebP.' })
  }
  const saved = (await db.query<Team>('UPDATE people_domain_team SET logo_storage_key = $1, logo_content_type = $2, updated_at = $3 WHERE uuid = $4 RETURNING *',
    [stored.storage_key, stored.content_type, now(), team.uuid])).rows[0]
  if (team.logo_storage_key) await delete_stored_file(team.logo_storage_key)
  await audit({ actor: ctx.user, action: 'people.team.logo_changed', target: teamTarget(saved), changes: { size: stored.size } })
  return TeamSerializer.to_representation(saved)
}

/** PUT {employee_uuid, block}: the khối of one active member of this Team; '' goes back to automatic. */
async function team_blocks(ctx: Ctx) {
  if (badLookup(ctx.params.pk)) return html404()
  const team = await team_by_pk(ctx)
  await require_team_look(ctx, team)
  const data = (ctx.data ?? {}) as { employee_uuid?: unknown; block?: unknown }
  const allowed = BLOCKS_OF[team.block_split] ?? []
  const block = data.block ?? ''
  if (typeof block !== 'string' || (block !== '' && !allowed.includes(block))) throw validationError({ block: 'Khối không hợp lệ với cách chia của Team.' })
  const employee_uuid = typeof data.employee_uuid === 'string' ? pyUuid(data.employee_uuid) : null
  if (employee_uuid === null) throw validationError({ employee_uuid: 'Thiếu nhân sự.' })
  const db = currentDb()
  const employee = (await db.query<Employee>(`SELECT * FROM people_domain_employee WHERE uuid = $1 AND team_id = $2 AND employment_status IN ('probation', 'official')`, [employee_uuid, team.uuid])).rows[0]
  if (!employee) throw notFound('Nhân sự không thuộc Team này.')
  if (employee.org_block !== block) {
    await db.query('UPDATE people_domain_employee SET org_block = $1, updated_at = $2 WHERE uuid = $3', [block, now(), employee.uuid])
    await audit({ actor: ctx.user, action: 'people.employee.org_block_changed', target: teamTarget(team), changes: { employee: String(employee.uuid), from: employee.org_block, to: block } })
  }
  return { employee_uuid: String(employee.uuid), block }
}

export const TeamViewSet = {
  list: defineView({ get: team_list, post: team_create }),
  detail: defineView({ get: team_retrieve, put: team_update(false), patch: team_update(true), delete: team_destroy }),
  leaders: defineView({ get: team_leaders, post: team_leaders }),
  remove_leader: defineView({ delete: team_remove_leader }),
  archive: defineView({ post: team_archive }),
  logo: defineView({ get: team_logo, post: team_logo, delete: team_logo }),
  blocks: defineView({ put: team_blocks }),
} satisfies Record<string, ViewDef>

// ---------------------------------------------------------------- DefaultRouter API root

export const APIRootView = defineView({
  get(ctx) {
    const base = `${ctx.secure ? 'https' : 'http'}://${ctx.host}/api/v1/people/`
    return { employees: `${base}employees/`, teams: `${base}teams/`, access: `${base}access/`, audit: `${base}audit/` }
  },
})
