// Port of people_domain/models.py: one interface per Django model (row shape of the table <app>_<model>),
// TextChoices as {value: label} constants, and the small relation helpers the Python code reaches through
// attribute access (user.employee_profile, employee.team, employee.account_state ...).
import { currentDb } from '@mrerp/core'
import type { RequestUser } from '@mrerp/core'

export interface TimeStampedModel {
  created_at: string
  updated_at: string
}

/** people_domain_department (Meta.ordering = ["name"]) */
export interface Department extends TimeStampedModel {
  uuid: string
  code: string
  name: string
  is_active: boolean
}

/** people_domain_team (Meta.ordering = ["name"]) */
export interface Team extends TimeStampedModel {
  uuid: string
  department_id: string | null
  code: string
  name: string
  is_active: boolean
  ads_unit_split: boolean
  /** ADR-0147 (schema/erp-org-chart.sql): display grouping, block split and logo for Sơ đồ tổ chức. */
  group_name: string
  block_split: string
  logo_storage_key: string
  logo_content_type: string
}

/** Employee.EmploymentStatus */
export const Employee_EmploymentStatus = {
  probation: 'Thử việc',
  official: 'Chính thức',
  paused: 'Tạm nghỉ',
  terminated: 'Nghỉ việc',
} as const
export const EmploymentStatus = Employee_EmploymentStatus
export type EmploymentStatusValue = keyof typeof Employee_EmploymentStatus

/** Employee.Rank */
export const Employee_Rank = {
  staff: 'Staff',
  captain: 'Captain',
  leader: 'Leader',
  manager: 'Manager',
  ceo: 'CEO',
} as const
export const Rank = Employee_Rank
export type RankValue = keyof typeof Employee_Rank

/** people_domain_employee (Meta.ordering = ["employee_code"]) */
export interface Employee extends TimeStampedModel {
  uuid: string
  employee_code: string
  identity_user_id: number | null
  display_name: string
  national_id: string | null
  date_of_birth: string | null
  joined_on: string | null
  address: string
  job_title: string
  /** ADR-0168: the other half of an Ads + Test pair ('' = one position). */
  second_job_title: string
  market: string
  ads_code: string
  department_id: string | null
  team_id: string | null
  rank: string
  employment_status: string
  version: number
  /** ADR-0147: khối chosen by HR/Leader when the job title does not decide it ('' = automatic). */
  org_block: string
  /** ADR-0155: link to the CV ('' = none) and where the hire came from (hire_sources.ts key, '' = none). */
  cv_url: string
  hire_source: string
  /** schema/erp-employee-contact.sql (18/12/2026): contact and bank details; HR/CEO and the person only. */
  phone: string
  email: string
  bank_name: string
  bank_account: string
  bank_qr_storage_key: string
  bank_qr_content_type: string
  /** When the person ticked "Tôi đã kiểm tra và xác nhận đúng" (once); null = not yet, the profile opens at login. */
  profile_confirmed_at: string | Date | null
  profile_approved_at: string | Date | null
  profile_approved_by_id: string | null
  profile_return_note: string
}

/** Employee max_length per CharField (full_clean). */
export const EMPLOYEE_MAX_LENGTH: Record<string, number> = {
  employee_code: 64, display_name: 160, national_id: 32, phone: 32, email: 254, bank_name: 80, bank_account: 32, job_title: 120, second_job_title: 120, market: 8, ads_code: 20, rank: 16, employment_status: 16,
}

/** people_domain_teamleadership */
export interface TeamLeadership extends TimeStampedModel {
  uuid: string
  team_id: string
  leader_id: string
}

/** people_domain_employmenttransition (Meta.ordering = ["-effective_at"]) */
export interface EmploymentTransition {
  uuid: string
  employee_id: string
  from_status: string
  to_status: string
  note: string
  actor_id: number
  effective_at: string
}

/** people_domain_teammembershiphistory (Meta.ordering = ["-effective_at"]) */
export interface TeamMembershipHistory {
  uuid: string
  employee_id: string
  from_team_id: string | null
  to_team_id: string | null
  actor_id: number
  effective_at: string
}

/** people_domain_employeeaccountstate */
export interface EmployeeAccountState {
  id: number
  employee_id: string
  must_change_password: boolean
  revoked_group_names: string[]
  previous_active_status: string | null
  updated_at: string
}

/** people_domain_auditevent (Meta.ordering = ["-created_at"]) */
export interface AuditEvent {
  uuid: string
  actor_id: number | null
  action: string
  target_type: string
  target_uuid: string
  changes: Record<string, unknown>
  correlation_id: string
  created_at: string
}

/** people_domain_accounthandover */
export interface AccountHandover {
  uuid: string
  previous_employee_id: string
  successor_id: string
  username: string
  ended_on: string
  joined_on: string
  actor_id: number
  note: string
  created_at: string
}

/** CRMAccessGrant.role choices */
export const CRMAccessGrant_Role = {
  '': 'Không cấp',
  ceo: 'CEO',
  leader: 'Leader',
  accountant: 'Kế toán',
  ads: 'Ads',
} as const

/** people_domain_crmaccessgrant */
export interface CRMAccessGrant extends TimeStampedModel {
  id: number
  employee_id: string
  role: string
  version: number
}

/** Employee.get_employment_status_display() */
export const get_employment_status_display = (employee: Pick<Employee, 'employment_status'>): string =>
  (Employee_EmploymentStatus as Record<string, string>)[employee.employment_status] ?? employee.employment_status

/** Employee.__str__ */
export const employee_str = (employee: Pick<Employee, 'display_name' | 'employee_code'>): string => employee.display_name || employee.employee_code

// ---------------------------------------------------------------- relation helpers

/** Anything carrying a Django user id: an AuthUser, a raw auth_user row or a plain id. */
export type UserLike = RequestUser | { id: number | null } | number | null | undefined

export const user_id_of = (user: UserLike): number | null =>
  user == null ? null : typeof user === 'number' ? user : (user as { id: number | null }).id ?? null

/** getattr(user, 'employee_profile', None) */
export async function employee_profile(user: UserLike): Promise<Employee | null> {
  const id = user_id_of(user)
  if (id == null) return null
  const r = await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [id])
  return r.rows[0] ?? null
}

/** user.employee_profile (raises RelatedObjectDoesNotExist -> HTTP 500 when missing, as in Django). */
export async function require_employee_profile(user: UserLike): Promise<Employee> {
  const e = await employee_profile(user)
  if (!e) throw new Error('User has no employee_profile.')
  return e
}

export async function get_employee(pk: string): Promise<Employee | null> {
  const r = await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [pk])
  return r.rows[0] ?? null
}

/** employee.team (None when team_id is NULL). */
export async function employee_team(employee: Pick<Employee, 'team_id'>): Promise<Team | null> {
  if (!employee.team_id) return null
  const r = await currentDb().query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1', [employee.team_id])
  return r.rows[0] ?? null
}

/** getattr(employee, 'account_state', None) */
export async function employee_account_state(employee: Pick<Employee, 'uuid'>): Promise<EmployeeAccountState | null> {
  const r = await currentDb().query<EmployeeAccountState>('SELECT * FROM people_domain_employeeaccountstate WHERE employee_id = $1', [employee.uuid])
  return r.rows[0] ?? null
}

/** getattr(employee, 'outgoing_handover' / 'incoming_handover', None) */
export async function outgoing_handover(employee: Pick<Employee, 'uuid'>): Promise<AccountHandover | null> {
  const r = await currentDb().query<AccountHandover>('SELECT * FROM people_domain_accounthandover WHERE previous_employee_id = $1', [employee.uuid])
  return r.rows[0] ?? null
}
export async function incoming_handover(employee: Pick<Employee, 'uuid'>): Promise<AccountHandover | null> {
  const r = await currentDb().query<AccountHandover>('SELECT * FROM people_domain_accounthandover WHERE successor_id = $1', [employee.uuid])
  return r.rows[0] ?? null
}
