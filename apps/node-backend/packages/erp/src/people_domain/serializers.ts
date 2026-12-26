// Port of people_domain/serializers.py.
// Output serializers: `XSerializer.to_representation(instance, context)` (one row) and `.many(rows, context)`;
// context is DRF's {request}, where only request.user is read. Input serializers: `XSerializer.validate(data, opts)`
// returns validated_data (only the fields sent when partial) or throws the DRF 400 ValidationError.
import { approver_names } from './profile_approval.js'
import {
  type Errors, MSG, type RequestUser, boolField, charField, choiceField, currentDb, dateField, drfDateTime, intField, uuidField,
  validationError,
} from '@mrerp/core'
import { pyIsoUtc } from '../../../core/src/extra/crm-facebook-helpers.js'
import { not_admin_sql } from './access.js'
import { can_handover, display_username, is_retired } from './handover_services.js'
import type { NewEmployeeDetails } from './services.js'
import {
  type AccountHandover, type AuditEvent, type Department, type Employee, type EmploymentTransition, type Team, type TeamLeadership,
  type TeamMembershipHistory, employee_profile, get_employment_status_display, Employee_Rank, Employee_EmploymentStatus,
} from './models.js'

export interface SerializerContext { request?: { user: RequestUser } | null }
type Row = Record<string, unknown>

/** account_services.can_reset_password (ported separately; loaded lazily like the Python import cycle). */
async function can_reset_password(user: RequestUser, employee: Employee): Promise<boolean> {
  const m: any = await import('./account_services.js' as string)
  return !!(await m.can_reset_password(user, employee))
}

const userOf = (context?: SerializerContext): RequestUser | null => context?.request?.user ?? null
const authed = (user: RequestUser | null): user is RequestUser => !!user && user.isAuthenticated

async function requireProfile(user: RequestUser): Promise<Employee> {
  const e = await employee_profile(user)
  if (!e) throw new Error('User has no employee_profile.') // RelatedObjectDoesNotExist -> 500
  return e
}

async function teamOf(team_id: string | null): Promise<Team | null> {
  if (!team_id) return null
  return (await currentDb().query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1', [team_id])).rows[0] ?? null
}

async function attendanceCode(employee: Pick<Employee, 'uuid'>): Promise<string> {
  const r = await currentDb().query<{ source_code: string }>(
    'SELECT source_code FROM leave_domain_attendanceemployeemapping WHERE employee_id = $1 ORDER BY id LIMIT 1', [employee.uuid])
  return r.rows[0]?.source_code || ''
}

export const DATE = (v: string | null) => v // DateField: Postgres date text is already YYYY-MM-DD

// ---------------------------------------------------------------- organization

export const DepartmentSerializer = {
  fields: ['uuid', 'code', 'name', 'is_active', 'created_at', 'updated_at'],
  async to_representation(d: Department): Promise<Row> {
    return { uuid: String(d.uuid), code: d.code, name: d.name, is_active: d.is_active, created_at: drfDateTime(d.created_at), updated_at: drfDateTime(d.updated_at) }
  },
  async many(rows: Department[]) { const out = []; for (const r of rows) out.push(await this.to_representation(r)); return out },
}

export const TeamSerializer = {
  fields: ['uuid', 'code', 'name', 'is_active', 'leader_count', 'group_name', 'block_split', 'logo_url', 'created_at', 'updated_at'],
  async to_representation(t: Team): Promise<Row> {
    const n = (await currentDb().query<{ n: number }>(`SELECT count(*)::int AS n FROM people_domain_teamleadership tl JOIN people_domain_employee e ON e.uuid = tl.leader_id
       WHERE tl.team_id = $1 AND ${not_admin_sql()}`, [t.uuid])).rows[0].n
    // ADR-0147: the logo link carries the update time so a new logo is not served from the browser cache.
    const logo_url = t.logo_storage_key ? `/api/v1/people/teams/${t.uuid}/logo/?v=${new Date(t.updated_at).getTime()}` : null
    return { uuid: String(t.uuid), code: t.code, name: t.name, is_active: t.is_active, leader_count: n, group_name: t.group_name ?? '', block_split: t.block_split ?? '', logo_url, created_at: drfDateTime(t.created_at), updated_at: drfDateTime(t.updated_at) }
  },
  async many(rows: Team[]) { const out = []; for (const r of rows) out.push(await this.to_representation(r)); return out },
}

export const TeamLeadershipSerializer = {
  fields: ['uuid', 'leader', 'leader_name', 'leader_code', 'created_at'],
  async to_representation(l: TeamLeadership): Promise<Row> {
    const leader = (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [l.leader_id])).rows[0]
    return { uuid: String(l.uuid), leader: String(l.leader_id), leader_name: leader.display_name, leader_code: leader.employee_code, created_at: drfDateTime(l.created_at) }
  },
  async many(rows: TeamLeadership[]) { const out = []; for (const r of rows) out.push(await this.to_representation(r)); return out },
}

// ---------------------------------------------------------------- employee projections

const BASIC_FIELDS = ['uuid', 'employee_code', 'display_name', 'job_title', 'job_title_options', 'second_job_title', 'market', 'market_options', 'ads_code', 'org_block', 'can_edit', 'team', 'team_name',
  'extra_teams', 'can_view_career']
const LEADER_FIELDS = [...BASIC_FIELDS, 'identity_sync_state', 'employment_status', 'employment_status_label', 'rank', 'can_promote', 'has_account',
  'account_active', 'can_reset_password', 'can_manage_account', 'can_change_employment', 'can_provision_account']
/** 18/12/2026: contact and bank details, seen by HR/CEO and the person only (never in the Leader projection). */
const CONTACT_FIELDS = ['phone', 'email', 'bank_name', 'bank_account', 'bank_qr_url', 'profile_confirmed_at']
const HR_FIELDS = [...LEADER_FIELDS, 'joined_on', 'cv_url', 'hire_source', 'hire_source_label', 'hire_source_options', 'can_handover_account', 'account_handovers', 'attendance_code', 'username', 'national_id',
  'date_of_birth', 'address', ...CONTACT_FIELDS, 'version', 'created_at', 'updated_at']
const SELF_FIELDS = [...LEADER_FIELDS, 'joined_on', 'username', 'date_of_birth', 'address', ...CONTACT_FIELDS, 'version', 'created_at', 'updated_at', 'must_change_password', 'profile_return_note', 'profile_approvers']

/** Contact block of the HR and self projections. The QR picture is served by employees/<uuid>/bank-qr/ (HR/CEO and self). */
function contactOut(e: Employee, data: Row): void {
  data.phone = e.phone ?? ''
  data.email = e.email ?? ''
  data.bank_name = e.bank_name ?? ''
  data.bank_account = e.bank_account ?? ''
  data.bank_qr_url = e.bank_qr_storage_key ? `/api/v1/people/employees/${e.uuid}/bank-qr/?v=${encodeURIComponent(e.bank_qr_storage_key.split('/').pop() ?? '')}` : null
  data.profile_confirmed_at = e.profile_confirmed_at ? drfDateTime(e.profile_confirmed_at as any) : null
}

async function basicFields(e: Employee, context?: SerializerContext): Promise<Row> {
  const { job_title_options } = await import('./job_titles.js')
  const { market_options } = await import('./markets.js')
  const { can_edit_employee } = await import('./access.js')
  const { extra_teams_of } = await import('./extra_teams.js')
  const { can_view_career } = await import('./career.js')
  const user = userOf(context)
  const team = await teamOf(e.team_id)
  const data: Row = {
    uuid: String(e.uuid), employee_code: e.employee_code, display_name: e.display_name, job_title: e.job_title,
    job_title_options: await job_title_options(e), second_job_title: e.second_job_title ?? '', market: e.market, market_options: await market_options(e), ads_code: e.ads_code, org_block: e.org_block ?? '',
    can_edit: !!(user && user.isAuthenticated && await can_edit_employee(user, e)),
    team: e.team_id ? String(e.team_id) : null,
    extra_teams: await extra_teams_of(e.uuid),
    can_view_career: !!(user && user.isAuthenticated && await can_view_career(user, e)),
  }
  // CharField(source="team.name"): skipped (not null) when the employee has no Team.
  if (team) data.team_name = team.name
  return data
}

async function canSeeAccountState(e: Employee, context?: SerializerContext): Promise<boolean> {
  const user = userOf(context)
  if (!authed(user)) return false
  if (user.hasPerm('people_domain.view_hr_detail')) return true
  if ((await requireProfile(user)).uuid === e.uuid) return true
  return can_reset_password(user, e)
}

async function leaderFields(e: Employee, context?: SerializerContext): Promise<Row> {
  const db = currentDb()
  const user = userOf(context)
  const data = await basicFields(e, context)
  const seeAccount = await canSeeAccountState(e, context)
  const accountUser = e.identity_user_id
    ? (await db.query<{ is_active: boolean; sync_state: string | null }>(
      `SELECT u.is_active, l.sync_state FROM auth_user u LEFT JOIN identity_domain_identitylink l ON l.user_id = u.id WHERE u.id = $1`, [e.identity_user_id])).rows[0]
    : undefined
  data.identity_sync_state = !seeAccount || !e.identity_user_id ? null : accountUser?.sync_state ?? null
  data.employment_status = e.employment_status
  data.employment_status_label = get_employment_status_display(e)
  data.rank = e.rank
  // can_promote
  let can_promote = false
  if (user && user.isAuthenticated && user.hasPerm('people_domain.promote_employee')) {
    const actor_employee = await employee_profile(user)
    if (actor_employee) {
      const scope = user.hasPerm('people_domain.promote_any_employee') || (!!e.team_id && (await db.query(
        'SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2 LIMIT 1', [e.team_id, actor_employee.uuid])).rows.length > 0)
      can_promote = scope && e.employment_status === 'probation'
    }
  }
  data.can_promote = can_promote
  data.has_account = seeAccount ? !!e.identity_user_id : null
  data.account_active = seeAccount ? !!(e.identity_user_id && accountUser?.is_active) : null
  data.can_reset_password = !!(user && user.isAuthenticated && await can_reset_password(user, e))
  const { can_control_account } = await import('./account_services.js')
  const controls = !!(user && user.isAuthenticated && await can_control_account(user, e))
  data.can_manage_account = !!(controls && user && user.hasPerm('people_domain.manage_employee_account') && (await requireProfile(user)).uuid !== e.uuid && !(await is_retired(e)))
  data.can_change_employment = !!(controls && user && user.hasPerm('people_domain.change_employment_status') && (await requireProfile(user)).uuid !== e.uuid && !(await is_retired(e)))
  data.can_provision_account = !!(user && user.hasPerm('people_domain.provision_employee_account') && !e.identity_user_id)
  return data
}

/** EmployeeBasicSerializer.to_representation: attendance_code only for its explicit readers. */
async function withAttendance(data: Row, e: Employee, context?: SerializerContext): Promise<Row> {
  const { can_view_attendance_code } = await import('./attendance_access.js')
  if (await can_view_attendance_code(userOf(context) as any)) data.attendance_code = await attendanceCode(e)
  else delete data.attendance_code
  return data
}

async function accountHandovers(e: Employee): Promise<Row[]> {
  const db = currentDb()
  const result: Row[] = []
  const pairs: [string, 'received' | 'transferred'][] = [['successor_id', 'received'], ['previous_employee_id', 'transferred']]
  for (const [column, direction] of pairs) {
    const item = (await db.query<AccountHandover>(`SELECT * FROM people_domain_accounthandover WHERE ${column} = $1`, [e.uuid])).rows[0]
    if (item) {
      const otherId = direction === 'received' ? item.previous_employee_id : item.successor_id
      const other = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [otherId])).rows[0]
      result.push({
        direction, username: item.username, employee_uuid: String(other.uuid), display_name: other.display_name, employee_code: other.employee_code,
        ended_on: item.ended_on, joined_on: item.joined_on, created_at: pyIsoUtc(item.created_at), note: item.note,
      })
    }
  }
  return result
}

const many = <T>(one: (x: T, c?: SerializerContext) => Promise<Row>) => async (rows: T[], context?: SerializerContext) => {
  const out: Row[] = []
  for (const r of rows) out.push(await one(r, context))
  return out
}

export const EmployeeBasicSerializer = {
  fields: BASIC_FIELDS,
  async to_representation(e: Employee, context?: SerializerContext): Promise<Row> {
    return withAttendance(await basicFields(e, context), e, context)
  },
  get many() { return many<Employee>((e, c) => this.to_representation(e, c)) },
}

export const EmployeeLeaderSerializer = {
  fields: LEADER_FIELDS,
  async to_representation(e: Employee, context?: SerializerContext): Promise<Row> {
    return withAttendance(await leaderFields(e, context), e, context)
  },
  get many() { return many<Employee>((e, c) => this.to_representation(e, c)) },
}

async function hrFields(e: Employee, context?: SerializerContext): Promise<Row> {
  const data = await leaderFields(e, context)
  const user = userOf(context)
  data.joined_on = DATE(e.joined_on)
  const { HIRE_SOURCES, hire_source_label } = await import('./hire_sources.js')
  data.cv_url = e.cv_url ?? ''
  data.hire_source = e.hire_source ?? ''
  data.hire_source_label = hire_source_label(e.hire_source ?? '')
  data.hire_source_options = HIRE_SOURCES.map(s => ({ ...s }))
  data.can_handover_account = !!(user && await can_handover(user as any, e))
  data.account_handovers = await accountHandovers(e)
  data.attendance_code = await attendanceCode(e)
  data.username = await display_username(e)
  data.national_id = e.national_id
  data.date_of_birth = DATE(e.date_of_birth)
  data.address = e.address
  contactOut(e, data)
  data.version = e.version
  data.created_at = drfDateTime(e.created_at)
  data.updated_at = drfDateTime(e.updated_at)
  return data
}

export const EmployeeHRSerializer = {
  fields: HR_FIELDS,
  async to_representation(e: Employee, context?: SerializerContext): Promise<Row> {
    return withAttendance(await hrFields(e, context), e, context)
  },
  get many() { return many<Employee>((e, c) => this.to_representation(e, c)) },
}

export const EmployeeSelfSerializer = {
  fields: SELF_FIELDS,
  async to_representation(e: Employee, context?: SerializerContext): Promise<Row> {
    const db = currentDb()
    const data = await leaderFields(e, context)
    data.joined_on = DATE(e.joined_on)
    data.username = e.identity_user_id
      ? (await db.query<{ username: string }>('SELECT username FROM auth_user WHERE id = $1', [e.identity_user_id])).rows[0]?.username ?? null
      : null
    data.date_of_birth = DATE(e.date_of_birth)
    data.address = e.address
    contactOut(e, data)
    data.version = e.version
    data.created_at = drfDateTime(e.created_at)
    data.updated_at = drfDateTime(e.updated_at)
    const state = (await db.query<{ must_change_password: boolean }>('SELECT must_change_password FROM people_domain_employeeaccountstate WHERE employee_id = $1', [e.uuid])).rows[0]
    data.must_change_password = !!(state && state.must_change_password)
    data.profile_return_note = e.profile_return_note ?? ''
    data.profile_approvers = e.profile_approved_at ? [] : await approver_names()
    return withAttendance(data, e, context)
  },
  get many() { return many<Employee>((e, c) => this.to_representation(e, c)) },
}

/** EmployeeCreateResponseSerializer: the HR projection plus temporary_password when the instance carries one. */
export const EmployeeCreateResponseSerializer = {
  fields: [...HR_FIELDS, 'temporary_password'],
  async to_representation(e: Employee & { temporary_password?: string }, context?: SerializerContext): Promise<Row> {
    const data = await hrFields(e, context)
    if (e.temporary_password !== undefined) data.temporary_password = e.temporary_password === null ? null : String(e.temporary_password)
    return withAttendance(data, e, context)
  },
}

// ---------------------------------------------------------------- history / audit / access

async function actorDisplayName(actor_id: number | null): Promise<string | null> {
  if (actor_id === null) return null
  const e = (await currentDb().query<{ display_name: string }>('SELECT display_name FROM people_domain_employee WHERE identity_user_id = $1', [actor_id])).rows[0]
  return e ? e.display_name : null // source="actor.employee_profile.display_name": None when no profile
}

export const EmploymentHistorySerializer = {
  fields: ['uuid', 'from_status', 'from_label', 'to_status', 'to_label', 'note', 'actor_name', 'effective_at'],
  async to_representation(t: EmploymentTransition): Promise<Row> {
    const label = (s: string) => (Employee_EmploymentStatus as Record<string, string>)[s] ?? s
    return {
      uuid: String(t.uuid), from_status: t.from_status, from_label: label(t.from_status), to_status: t.to_status, to_label: label(t.to_status),
      note: t.note, actor_name: await actorDisplayName(t.actor_id), effective_at: drfDateTime(t.effective_at),
    }
  },
  get many() { return many<EmploymentTransition>(t => this.to_representation(t)) },
}

export const MembershipHistorySerializer = {
  fields: ['uuid', 'from_team', 'from_team_name', 'to_team', 'to_team_name', 'actor_name', 'effective_at'],
  async to_representation(h: TeamMembershipHistory): Promise<Row> {
    const from = await teamOf(h.from_team_id), to = await teamOf(h.to_team_id)
    return {
      uuid: String(h.uuid), from_team: h.from_team_id ? String(h.from_team_id) : null, from_team_name: from ? from.name : null,
      to_team: h.to_team_id ? String(h.to_team_id) : null, to_team_name: to ? to.name : null,
      actor_name: await actorDisplayName(h.actor_id), effective_at: drfDateTime(h.effective_at),
    }
  },
  get many() { return many<TeamMembershipHistory>(h => this.to_representation(h)) },
}

/** EmployeeHistorySerializer: {employment: [...], membership: [...]} */
export async function EmployeeHistorySerializer(employment: EmploymentTransition[], membership: TeamMembershipHistory[]): Promise<Row> {
  return { employment: await EmploymentHistorySerializer.many(employment), membership: await MembershipHistorySerializer.many(membership) }
}

export const AuditEventSerializer = {
  fields: ['uuid', 'actor_name', 'action', 'target_type', 'target_uuid', 'changes', 'correlation_id', 'created_at'],
  async get_actor_name(event: AuditEvent): Promise<string | null> {
    if (!event.actor_id) return null
    const db = currentDb()
    const employee = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [event.actor_id])).rows[0]
    if (employee) return employee.display_name || employee.employee_code
    return (await db.query<{ username: string }>('SELECT username FROM auth_user WHERE id = $1', [event.actor_id])).rows[0]?.username ?? null
  },
  async to_representation(event: AuditEvent, context?: SerializerContext): Promise<Row> {
    const changes = typeof event.changes === 'string' ? JSON.parse(event.changes) : event.changes
    const data: Row = {
      uuid: String(event.uuid), actor_name: await this.get_actor_name(event), action: event.action, target_type: event.target_type,
      target_uuid: event.target_uuid, changes, correlation_id: String(event.correlation_id), created_at: drfDateTime(event.created_at),
    }
    const { can_view_attendance_code } = await import('./attendance_access.js')
    if (!(await can_view_attendance_code(userOf(context) as any))) {
      data.changes = Object.fromEntries(Object.entries(changes as Record<string, unknown>).filter(([k]) => k !== 'attendance_code'))
    }
    return data
  },
  get many() { return many<AuditEvent>((e, c) => this.to_representation(e, c)) },
}

/** AccessAccountSerializer(access_projection(), many=True).data */
export const AccessAccountSerializer = {
  fields: ['employee_uuid', 'employee_code', 'display_name', 'team_name', 'username', 'account_active', 'groups', 'capabilities'],
  to_representation(r: Record<string, any>): Row {
    return {
      employee_uuid: String(r.employee_uuid), employee_code: String(r.employee_code), display_name: String(r.display_name),
      team_name: r.team_name === null ? null : String(r.team_name), username: r.username === null ? null : String(r.username),
      account_active: !!r.account_active, groups: (r.groups as unknown[]).map(String), capabilities: (r.capabilities as unknown[]).map(String),
    }
  },
  many(rows: Record<string, any>[]) { return rows.map(r => this.to_representation(r)) },
}

// ---------------------------------------------------------------- input serializers

const raise = (errors: Errors) => { if (Object.keys(errors).length) throw validationError(errors as Record<string, unknown>) }
const put = (out: Row, name: string, value: unknown) => { if (value !== undefined) out[name] = value }

/** Contact fields shared by the HR edit and the self edit (18/12/2026). Blank always allowed: the person fills them in. */
export function contactInput(data: any, errors: Errors, partial: boolean, out: Row): void {
  const phone = charField(data, 'phone', errors, { required: false, allowBlank: true, maxLength: 32, partial })
  if (typeof phone === 'string' && !errors.phone) {
    const v = phone.trim()
    if (v && (!/^[0-9+ ().-]+$/.test(v) || v.replace(/[^0-9]/g, '').length < 8)) errors.phone = ['Số điện thoại chỉ gồm số (ít nhất 8 số), dấu +, cách, chấm hoặc gạch.']
    else out.phone = v
  }
  const email = charField(data, 'email', errors, { required: false, allowBlank: true, maxLength: 254, partial })
  if (typeof email === 'string' && !errors.email) {
    const v = email.trim()
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) errors.email = ['Email không hợp lệ.']
    else out.email = v
  }
  const bank = charField(data, 'bank_name', errors, { required: false, allowBlank: true, maxLength: 80, partial })
  if (typeof bank === 'string' && !errors.bank_name) out.bank_name = bank.trim()
  const account = charField(data, 'bank_account', errors, { required: false, allowBlank: true, maxLength: 40, partial })
  if (typeof account === 'string' && !errors.bank_account) {
    const v = account.replace(/[\s.-]/g, '')
    if (v && !/^[0-9]{4,32}$/.test(v)) errors.bank_account = ['Số tài khoản chỉ gồm 4–32 chữ số.']
    else out.bank_account = v
  }
}
/** A field validator raising ValidationError(dict) nests the dict under the field name (DRF to_internal_value). */
function detailOf(e: unknown): unknown {
  const data = (e as any)?.data
  return data
}

export const EmployeeCreateSerializer = {
  async validate(data: any): Promise<{ employee_code: string; create_account: boolean; username: string } & NewEmployeeDetails> {
    const errors: Errors = {}, out: Row = {}
    const { CREATE_STATUSES, check_cv_url, check_hire_source } = await import('./hire_sources.js')
    let code = charField(data, 'employee_code', errors, { maxLength: 64 })
    if (code !== undefined && code !== null && !errors.employee_code) {
      const { normalize_employee_code } = await import('./employee_codes.js')
      try {
        code = normalize_employee_code(code)
        const exists = await currentDb().query('SELECT 1 FROM people_domain_employee WHERE UPPER(employee_code::text) = UPPER($1) LIMIT 1', [code])
        if (exists.rows.length) errors.employee_code = ['Mã nhân sự đã tồn tại.']
        else out.employee_code = code
      } catch (e) {
        if ((e as any)?.status === 400) errors.employee_code = detailOf(e)
        else throw e
      }
    }
    put(out, 'create_account', boolField(data, 'create_account', errors, { default: true }))
    put(out, 'username', charField(data, 'username', errors, { required: false, allowBlank: true, maxLength: 150 }))
    // ADR-0155: only the code and the name are required; status is HR's choice (Thử việc by default).
    put(out, 'display_name', charField(data, 'display_name', errors, { maxLength: 160 }))
    put(out, 'joined_on', dateField(data, 'joined_on', errors, { required: false, allowNull: true }))
    const cv = charField(data, 'cv_url', errors, { required: false, allowBlank: true, maxLength: 500 })
    if (typeof cv === 'string' && !errors.cv_url) { const bad = check_cv_url(cv); if (bad) errors.cv_url = [bad]; else out.cv_url = cv }
    const source = charField(data, 'hire_source', errors, { required: false, allowBlank: true, maxLength: 32 })
    if (typeof source === 'string' && !errors.hire_source) { const bad = check_hire_source(source); if (bad) errors.hire_source = [bad]; else out.hire_source = source }
    put(out, 'employment_status', choiceField(data, 'employment_status', errors, [...CREATE_STATUSES], { required: false }))
    raise(errors)
    const { account_username } = await import('./employee_codes.js')
    if (out.create_account ?? true) out.username = account_username(out.employee_code, (out.username as string | undefined) ?? '')
    else out.username = ''
    return out as unknown as { employee_code: string; create_account: boolean; username: string } & NewEmployeeDetails
  },
}

const NATIONAL_ID_UNIQUE = 'employee có national id đã tồn tại.'

/** EmployeeUpdateSerializer(employee, data=request.data, partial=True) */
export const EmployeeUpdateSerializer = {
  fields: ['joined_on', 'cv_url', 'hire_source', 'attendance_code', 'employee_code', 'display_name', 'national_id', 'date_of_birth', 'address', 'phone', 'email', 'bank_name', 'bank_account', 'job_title', 'second_job_title', 'market', 'ads_code', 'rank', 'expected_version'],
  async validate(data: any, opts: { instance?: Employee | null; partial?: boolean } = {}): Promise<Record<string, any>> {
    const partial = opts.partial ?? true
    const errors: Errors = {}, out: Row = {}
    put(out, 'joined_on', dateField(data, 'joined_on', errors, { required: false, allowNull: true, partial }))
    {
      const { check_cv_url, check_hire_source } = await import('./hire_sources.js')
      const cv = charField(data, 'cv_url', errors, { required: false, allowBlank: true, maxLength: 500, partial })
      if (typeof cv === 'string' && !errors.cv_url) { const bad = check_cv_url(cv); if (bad) errors.cv_url = [bad]; else out.cv_url = cv }
      const source = charField(data, 'hire_source', errors, { required: false, allowBlank: true, maxLength: 32, partial })
      if (typeof source === 'string' && !errors.hire_source) { const bad = check_hire_source(source); if (bad) errors.hire_source = [bad]; else out.hire_source = source }
    }
    put(out, 'attendance_code', charField(data, 'attendance_code', errors, { required: false, allowBlank: true, maxLength: 64, partial }))
    let code = charField(data, 'employee_code', errors, { required: false, maxLength: 64, partial })
    if (code !== undefined && code !== null && !errors.employee_code) {
      const { normalize_employee_code } = await import('./employee_codes.js')
      try { code = normalize_employee_code(code); out.employee_code = code } catch (e) {
        if ((e as any)?.status === 400) errors.employee_code = detailOf(e)
        else throw e
      }
    }
    put(out, 'display_name', charField(data, 'display_name', errors, { required: false, allowBlank: true, maxLength: 160, partial }))
    let nid = charField(data, 'national_id', errors, { required: false, allowBlank: true, allowNull: true, maxLength: 32, partial })
    if (nid !== undefined && !errors.national_id) {
      if (nid !== null) {
        const params: unknown[] = [nid]
        let sql = 'SELECT 1 FROM people_domain_employee WHERE national_id = $1'
        if (opts.instance) { sql += ' AND uuid <> $2'; params.push(opts.instance.uuid) }
        if ((await currentDb().query(sql + ' LIMIT 1', params)).rows.length) errors.national_id = [NATIONAL_ID_UNIQUE]
      }
      if (!errors.national_id) out.national_id = nid || null // validate_national_id
    }
    put(out, 'date_of_birth', dateField(data, 'date_of_birth', errors, { required: false, allowNull: true, partial }))
    put(out, 'address', charField(data, 'address', errors, { required: false, allowBlank: true, partial }))
    contactInput(data, errors, partial, out)
    put(out, 'job_title', charField(data, 'job_title', errors, { required: false, allowBlank: true, maxLength: 120, partial }))
    put(out, 'second_job_title', charField(data, 'second_job_title', errors, { required: false, allowBlank: true, maxLength: 120, partial }))
    put(out, 'market', charField(data, 'market', errors, { required: false, allowBlank: true, maxLength: 8, partial }))
    const ads = charField(data, 'ads_code', errors, { required: false, allowBlank: true, maxLength: 20, partial })
    if (ads !== undefined && ads !== null && !errors.ads_code) {
      // Same rule as the CRM code table (ADR-0096; \w so ĐAIGG fits): 2-20 letters, digits or _.
      const value = ads.toUpperCase().split(/[\s\x1c-\x1f\x85]+/u).join('')
      if (value && !/^[\p{L}\p{N}_]{2,20}$/u.test(value)) errors.ads_code = ['Mã Ads gồm 2–20 chữ, số hoặc dấu _, ví dụ BHANH.']
      else out.ads_code = value
    }
    put(out, 'rank', choiceField(data, 'rank', errors, Object.keys(Employee_Rank), { required: false, partial }))
    put(out, 'expected_version', intField(data, 'expected_version', errors, { min: 1, partial }))
    raise(errors)
    return out
  },
}

/** EmployeeSelfUpdateSerializer(employee, data=request.data, partial=True) */
export const EmployeeSelfUpdateSerializer = {
  fields: ['display_name', 'date_of_birth', 'address', 'phone', 'email', 'bank_name', 'bank_account', 'expected_version'],
  validate(data: any, opts: { partial?: boolean } = {}): Record<string, any> {
    const partial = opts.partial ?? true
    const errors: Errors = {}, out: Row = {}
    put(out, 'display_name', charField(data, 'display_name', errors, { required: false, allowBlank: true, maxLength: 160, partial }))
    put(out, 'date_of_birth', dateField(data, 'date_of_birth', errors, { required: false, allowNull: true, partial }))
    put(out, 'address', charField(data, 'address', errors, { required: false, allowBlank: true, partial }))
    contactInput(data, errors, partial, out)
    put(out, 'expected_version', intField(data, 'expected_version', errors, { min: 1, partial }))
    raise(errors)
    return out
  },
}

export const AccountProvisionSerializer = {
  validate(data: any): { username: string } {
    const errors: Errors = {}
    const username = charField(data, 'username', errors, { required: false, allowBlank: true, maxLength: 150, default: '' })
    raise(errors)
    return { username: (username ?? '') as string }
  },
}

const DJANGO_UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i

export const AccountHandoverSerializer = {
  async validate(data: any): Promise<{ employee_code: string; display_name: string; ended_on: string; joined_on: string; team?: Team | null; expected_version: number; note: string }> {
    const errors: Errors = {}, out: Row = {}
    put(out, 'employee_code', charField(data, 'employee_code', errors, { maxLength: 64 }))
    put(out, 'display_name', charField(data, 'display_name', errors, { maxLength: 160 }))
    put(out, 'ended_on', dateField(data, 'ended_on', errors))
    put(out, 'joined_on', dateField(data, 'joined_on', errors))
    // team = PrimaryKeyRelatedField(queryset=Team.objects.filter(is_active=True), required=False, allow_null=True)
    if (data && typeof data === 'object' && 'team' in data) {
      const v = data.team
      if (v === null || v === '') out.team = null
      else if (typeof v === 'boolean' || (typeof v !== 'string' && typeof v !== 'number')) {
        errors.team = [MSG['PrimaryKeyRelatedField.incorrect_type'].replace('{data_type}', typeof v === 'boolean' ? 'bool' : Array.isArray(v) ? 'list' : 'dict')]
      } else if (typeof v === 'string' && !DJANGO_UUID_RE.test(v.trim().replace(/^\{|\}$/g, '').replace(/^urn:uuid:/i, ''))) {
        errors.team = [`“${v}” is not a valid UUID.`]
      } else {
        const team = typeof v === 'string'
          ? (await currentDb().query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1::uuid AND is_active', [v.trim()])).rows[0]
          : undefined
        if (!team) errors.team = [MSG['PrimaryKeyRelatedField.does_not_exist'].replace('{pk_value}', String(v))]
        else out.team = team
      }
    }
    put(out, 'expected_version', intField(data, 'expected_version', errors, { min: 1 }))
    put(out, 'note', charField(data, 'note', errors, { maxLength: 2000 }))
    raise(errors)
    return out as any
  },
}

export const ChangePasswordSerializer = {
  validate(data: any): { current_password: string; new_password: string } {
    const errors: Errors = {}, out: Row = {}
    put(out, 'current_password', charField(data, 'current_password', errors))
    put(out, 'new_password', charField(data, 'new_password', errors))
    raise(errors)
    return out as any
  },
}

export const EmploymentCommandSerializer = {
  validate(data: any): { command: 'pause' | 'terminate' | 'reactivate'; note: string } {
    const errors: Errors = {}, out: Row = {}
    put(out, 'command', choiceField(data, 'command', errors, ['pause', 'terminate', 'reactivate']))
    put(out, 'note', charField(data, 'note', errors, { minLength: 1, maxLength: 2000 }))
    raise(errors)
    return out as any
  },
}

export const AccessUpdateSerializer = {
  validate(data: any): { employee_uuid: string; bundle: 'staff' | 'leader' | 'hr' | 'ceo' } {
    const errors: Errors = {}, out: Row = {}
    put(out, 'employee_uuid', uuidField(data, 'employee_uuid', errors))
    put(out, 'bundle', choiceField(data, 'bundle', errors, ['staff', 'leader', 'hr', 'ceo']))
    raise(errors)
    return out as any
  },
}

export const ImportResultSerializer = { to_representation: (r: { created: number }) => ({ created: r.created }) }

export const PromotionSerializer = {
  validate(data: any): { note: string } {
    const errors: Errors = {}, out: Row = {}
    put(out, 'note', charField(data, 'note', errors, { minLength: 1, maxLength: 1000 }))
    raise(errors)
    return out as any
  },
}

export const MembershipSerializer = {
  validate(data: any): { team_uuid: string | null } {
    const errors: Errors = {}, out: Row = {}
    put(out, 'team_uuid', uuidField(data, 'team_uuid', errors, { allowNull: true }))
    raise(errors)
    return out as any
  },
}

/** ADR-0168: the second Team and the market worked there; team_uuid null takes it away. */
export const ExtraTeamSerializer = {
  validate(data: any): { team_uuid: string | null; market: string } {
    const errors: Errors = {}, out: Row = {}
    put(out, 'team_uuid', uuidField(data, 'team_uuid', errors, { allowNull: true }))
    put(out, 'market', charField(data, 'market', errors, { required: false, allowBlank: true, maxLength: 8, default: '' }))
    raise(errors)
    return out as any
  },
}

export const LeadershipSerializer = {
  validate(data: any): { employee_uuid: string } {
    const errors: Errors = {}, out: Row = {}
    put(out, 'employee_uuid', uuidField(data, 'employee_uuid', errors))
    raise(errors)
    return out as any
  },
}

/** TemporaryPasswordSerializer / AccountCommandResponseSerializer / ApiErrorSerializer: OpenAPI-only response shapes. */
export interface TemporaryPassword { temporary_password: string }
export interface AccountCommandResponse { employee: Row; temporary_password?: string | null }
export interface ApiErrorShape { code: string; detail: string; correlation_id: string; errors?: Record<string, unknown> }
export const ApiErrorSerializer = { fields: ['code', 'detail', 'correlation_id', 'errors'] }
