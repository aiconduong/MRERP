// Port of recruitment_domain/access.py. Querysets are SQL conditions ({where, params}, params numbered from $1):
// visible_hiring_requests on recruitment_domain_hiringrequest aliased `hr`, visible_applications on
// recruitment_domain_application aliased `a`. 'TRUE' means every row.
import { type RequestUser, currentDb, permissionDenied } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { MANAGE_CANDIDATES, VIEW_COMPANY_RECRUITMENT } from './capabilities.js'
import type { Application } from './models.js'

export interface RecruitmentQuery { where: string; params: unknown[] }
type User = RequestUser

export async function led_team_ids(actor: Pick<Employee, 'uuid'>): Promise<string[]> {
  const r = await currentDb().query<{ team_id: string }>('SELECT team_id FROM people_domain_teamleadership WHERE leader_id = $1', [actor.uuid])
  return r.rows.map(x => x.team_id)
}

const LED = 'SELECT tl.team_id FROM people_domain_teamleadership tl WHERE tl.leader_id = $1'

export async function visible_hiring_requests(user: User): Promise<RecruitmentQuery> {
  const actor = await get_actor_employee(user)
  if (user.hasPerm(VIEW_COMPANY_RECRUITMENT)) return { where: 'TRUE', params: [] }
  return { where: `hr.team_id IN (${LED})`, params: [actor.uuid] }
}

export async function visible_applications(user: User): Promise<RecruitmentQuery> {
  const actor = await get_actor_employee(user)
  if (user.hasPerm(VIEW_COMPANY_RECRUITMENT)) return { where: 'TRUE', params: [] }
  return {
    where: `a.opening_id IN (SELECT o.uuid FROM recruitment_domain_jobopening o WHERE o.team_id IN (${LED}))`,
    params: [actor.uuid],
  }
}

export async function can_view_candidate_files(user: User, application: Pick<Application, 'uuid'>): Promise<boolean> {
  await get_actor_employee(user)
  if (!user.hasPerm(MANAGE_CANDIDATES)) return false
  const q = await visible_applications(user)
  const r = await currentDb().query(
    `SELECT 1 FROM recruitment_domain_application a WHERE (${q.where}) AND a.uuid = $${q.params.length + 1} LIMIT 1`,
    [...q.params, application.uuid])
  return r.rows.length > 0
}

export async function require_team_access(user: User, team_id: string): Promise<void> {
  const actor = await get_actor_employee(user)
  if (!user.hasPerm(VIEW_COMPANY_RECRUITMENT)) {
    const r = await currentDb().query('SELECT 1 FROM people_domain_teamleadership WHERE leader_id = $1 AND team_id = $2 LIMIT 1', [actor.uuid, team_id])
    if (!r.rows.length) throw permissionDenied('Bạn không có quyền với Team này.')
  }
}
