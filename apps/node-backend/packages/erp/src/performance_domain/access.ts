// Port of performance_domain/access.py. visible_reviews(user) is an SQL condition on performance_domain_performancereview
// aliased `r` joined to its employee `re` (params numbered from $1).
import { currentDb, permissionDenied } from '@mrerp/core'
import type { RequestUser } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'

export const MANAGE = 'performance_domain.manage_team_reviews'
export const COMPANY = 'performance_domain.view_company_reviews'
export const REOPEN = 'performance_domain.reopen_reviews'
export const OWN = 'performance_domain.view_own_reviews'

type User = RequestUser | (Record<string, any> & { hasPerm(p: string): boolean })

export interface ReviewQuery { where: string; params: unknown[] }

/** teams(user): ids of the active Teams the actor leads. */
export async function teams(user: User): Promise<string[]> {
  const actor = await get_actor_employee(user as any)
  return (await currentDb().query<{ team_id: string }>(
    `SELECT tl.team_id FROM people_domain_teamleadership tl JOIN people_domain_team t ON t.uuid = tl.team_id
     WHERE tl.leader_id = $1 AND t.is_active = true`, [actor.uuid])).rows.map(r => r.team_id)
}

/** can_manage(user, review): also used for MonthlyMilestone rows (employee_id / team_id). */
export async function can_manage(user: User, review: { employee_id: string; team_id: string | null; employee?: Pick<Employee, 'team_id' | 'employment_status'> }): Promise<boolean> {
  const actor = await get_actor_employee(user as any)
  if (!user.hasPerm(MANAGE)) return false
  if (review.employee_id === actor.uuid) return false
  const employee = review.employee
    ?? (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [review.employee_id])).rows[0]
  if (review.team_id !== (employee.team_id ?? null)) return false
  if (!(await teams(user)).includes(review.team_id as string)) return false
  return ['probation', 'official'].includes(employee.employment_status)
}

export async function visible_reviews(user: User): Promise<ReviewQuery> {
  const actor = await get_actor_employee(user as any)
  if (user.hasPerm(COMPANY)) return { where: 'TRUE', params: [] }
  const params: unknown[] = []
  const scope: string[] = []
  if (user.hasPerm(OWN)) {
    params.push(actor.uuid)
    scope.push(`(r.employee_id = $${params.length} AND r.status IN ('finalized', 'acknowledged'))`)
  }
  if (user.hasPerm(MANAGE)) {
    params.push(await teams(user))
    const t = `$${params.length}::uuid[]`
    params.push(actor.uuid)
    scope.push(`(r.team_id = ANY(${t}) AND re.team_id = ANY(${t}) AND NOT (r.employee_id = $${params.length}))`)
  }
  if (!user.hasPerm(OWN) && !user.hasPerm(MANAGE)) throw permissionDenied('Bạn không có quyền xem đánh giá.')
  return { where: `(${scope.join(' OR ')})`, params }
}

/** eligible_employees(user): active members of the led Teams except the actor (Employee ordering employee_code). */
export async function eligible_employees(user: User): Promise<(Employee & { team_name: string })[]> {
  const actor = await get_actor_employee(user as any)
  if (!user.hasPerm(MANAGE)) return []
  return (await currentDb().query<Employee & { team_name: string }>(
    `SELECT e.*, t.name AS team_name FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id
     WHERE e.team_id = ANY($1::uuid[]) AND e.employment_status IN ('probation', 'official') AND NOT (e.uuid = $2)
     ORDER BY e.employee_code ASC`, [await teams(user), actor.uuid])).rows
}
