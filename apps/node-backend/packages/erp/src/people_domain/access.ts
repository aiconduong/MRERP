// Port of people_domain/access.py
import { currentDb, permissionDenied } from '@mrerp/core'
import type { RequestUser } from '@mrerp/core'
import { CHANGE_EMPLOYEE, VIEW_COMPANY_DIRECTORY, VIEW_HR_DETAIL } from './capabilities.js'
import { type Employee, employee_profile } from './models.js'

// User-confirmed 18/11/2026 (ADR-0084): a Leader edits only these fields of their own Team members.
// ADR-0121 (user 02/12/2026): the Ads code too ("HR và Leader").
export const LEADER_EDIT_FIELDS = new Set(['display_name', 'job_title', 'second_job_title', 'market', 'rank', 'ads_code'])

type UserArg = RequestUser | (Record<string, any> & { isAuthenticated?: boolean; is_active?: boolean; is_superuser?: boolean; id: number | null; hasPerm?(p: string): boolean })

const isActiveUser = (user: UserArg | null | undefined): boolean =>
  !!user && !!(user as any).isAuthenticated && !!(user as any).is_active

const hasPerm = (user: UserArg, perm: string): boolean => typeof (user as any).hasPerm === 'function' && (user as any).hasPerm(perm)

export async function get_actor_employee(user: UserArg): Promise<Employee> {
  if (!isActiveUser(user)) throw permissionDenied('Tài khoản không hợp lệ.')
  const employee = await employee_profile(user as { id: number })
  if (!employee) throw permissionDenied('Tài khoản chưa được liên kết với nhân sự.')
  if (!['probation', 'official'].includes(employee.employment_status)) throw permissionDenied('Trạng thái công việc không hợp lệ.')
  return employee
}

/**
 * SQL subquery (team_id, head_id): who decides the requests of each active Team (ADR-0182, user 22/12/2026). Its Leaders;
 * a Team with no Leader (Trend Ads, Trend Test) has its working Trưởng nhóm (rank captain) instead. This is about requests
 * only: a Trưởng nhóm gets none of the other rights of a Leader.
 */
export const TEAM_HEADS_SQL = `(SELECT tl.team_id, tl.leader_id AS head_id FROM people_domain_teamleadership tl JOIN people_domain_team t ON t.uuid = tl.team_id WHERE t.is_active
  UNION ALL SELECT c.team_id, c.uuid FROM people_domain_employee c JOIN people_domain_team t ON t.uuid = c.team_id
    WHERE t.is_active AND c.rank = 'captain' AND c.employment_status IN ('official', 'probation')
      AND NOT EXISTS (SELECT 1 FROM people_domain_teamleadership x WHERE x.team_id = c.team_id))`

/** The Teams whose requests this person decides. */
export async function headed_team_ids(employee_uuid: string): Promise<string[]> {
  return (await currentDb().query<{ team_id: string }>(`SELECT h.team_id FROM ${TEAM_HEADS_SQL} h WHERE h.head_id = $1`, [employee_uuid])).rows.map(r => r.team_id)
}

/**
 * visible_employee_queryset(user) as an SQL condition on people_domain_employee aliased `e`
 * ({ where, params }, params numbered from $1). TRUE means every employee (Meta.ordering employee_code applies).
 */
export interface EmployeeQuery { where: string; params: unknown[] }

/**
 * User 07/12/2026: "Administrator" is a login, not a staff member or a job title. The Employee row linked to a
 * superuser account is never listed (directory, org chart, Team leaders, CSV); the account itself keeps its rights
 * and still reads its own profile through employees/me/.
 */
export const not_admin_sql = (alias = 'e'): string =>
  `NOT EXISTS (SELECT 1 FROM auth_user au WHERE au.id = ${alias}.identity_user_id AND au.is_superuser)`

export async function visible_employee_queryset(user: UserArg): Promise<EmployeeQuery> {
  const q = await scope_employee_queryset(user)
  return { where: `(${q.where}) AND ${not_admin_sql()}`, params: q.params }
}

/** SQL condition: employee `e` works in one of the Teams of this subquery, as main or second Team (ADR-0168). */
export const works_in_sql = (teams: string, alias = 'e'): string =>
  `(${alias}.team_id IN (${teams}) OR EXISTS (SELECT 1 FROM people_domain_extrateam wx WHERE wx.employee_id = ${alias}.uuid AND wx.team_id IN (${teams})))`

async function scope_employee_queryset(user: UserArg): Promise<EmployeeQuery> {
  const actor = await get_actor_employee(user)
  if ((user as any).is_superuser || hasPerm(user, VIEW_HR_DETAIL)) {
    return { where: 'TRUE', params: [] } // Admin, HCNS (HR) and CEO see everyone.
  }
  if (hasPerm(user, VIEW_COMPANY_DIRECTORY)) {
    // Leader sees only the Teams they lead (ADR-0084), plus themself.
    return {
      where: `(${works_in_sql('SELECT tl.team_id FROM people_domain_teamleadership tl WHERE tl.leader_id = $1')} OR e.uuid = $1)`,
      params: [actor.uuid],
    }
  }
  // ADR-0168: the colleagues of both Teams for someone who works in two.
  if (actor.team_id) return { where: works_in_sql('SELECT $1::uuid UNION SELECT ax.team_id FROM people_domain_extrateam ax WHERE ax.employee_id = $2'), params: [actor.team_id, actor.uuid] }
  return { where: 'e.uuid = $1', params: [actor.uuid] }
}

/** Rows of visible_employee_queryset(user), ordered by employee_code. */
export async function visible_employees(user: UserArg): Promise<Employee[]> {
  const q = await visible_employee_queryset(user)
  return (await currentDb().query<Employee>(`SELECT e.* FROM people_domain_employee e WHERE ${q.where} ORDER BY e.employee_code`, q.params)).rows
}

export function can_view_hr_detail(user: UserArg): boolean {
  return hasPerm(user, VIEW_HR_DETAIL)
}

/** Admin (superuser), HCNS (HR) and CEO edit every employee and every field. */
export function is_full_editor(user: UserArg): boolean {
  return !!((user as any).is_superuser || hasPerm(user, CHANGE_EMPLOYEE))
}

export async function can_edit_employee(user: UserArg, employee: Pick<Employee, 'uuid' | 'team_id'>): Promise<boolean> {
  if (is_full_editor(user)) return true
  const actor = await employee_profile(user as { id: number | null })
  if (!(actor && employee.team_id && employee.uuid !== actor.uuid)) return false
  const r = await currentDb().query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2 LIMIT 1', [employee.team_id, actor.uuid])
  return r.rows.length > 0
}
