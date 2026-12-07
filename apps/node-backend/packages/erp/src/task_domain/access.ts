// Port of task_domain/access.py. Querysets are returned as SQL conditions ({where, params}, params from $1) on the
// table aliased t (task_domain_task), g (task_domain_goal) or r (task_domain_recurrence); TRUE means every row.
import { type RequestUser, currentDb, permissionDenied } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { VIEW_COMPANY_TASKS, VIEW_TASK, VIEW_TEAM_TASKS } from './capabilities.js'

export interface Query { where: string; params: unknown[] }

type User = RequestUser

const LED = (n: number) => `SELECT tl.team_id FROM people_domain_teamleadership tl WHERE tl.leader_id = $${n}`

/** TeamLeadership.objects.filter(leader=actor).values_list("team_id", flat=True) */
export async function led_team_ids(actor: Pick<Employee, 'uuid'>): Promise<string[]> {
  const r = await currentDb().query<{ team_id: string }>('SELECT team_id FROM people_domain_teamleadership WHERE leader_id = $1', [actor.uuid])
  return r.rows.map(x => x.team_id)
}

function own_scope(alias: string, user: User, actor: Employee): Query {
  let where = `${alias}.creator_id = $1 OR ${alias}.assignee_id = $1`
  if (user.hasPerm(VIEW_TEAM_TASKS)) where += ` OR ${alias}.team_id IN (${LED(1)})`
  return { where: `(${where})`, params: [actor.uuid] }
}

export async function visible_tasks(user: User): Promise<Query> {
  const actor = await get_actor_employee(user)
  if (!user.hasPerm(VIEW_TASK)) throw permissionDenied('Bạn không có capability đọc Công việc.')
  if (user.hasPerm(VIEW_COMPANY_TASKS)) return { where: 'TRUE', params: [] }
  return own_scope('t', user, actor)
}

export async function visible_goals(user: User): Promise<Query> {
  const actor = await get_actor_employee(user)
  if (!user.hasPerm(VIEW_TASK)) throw permissionDenied('Bạn không có capability đọc mục tiêu công việc.')
  const parts = ["g.scope = 'company'"]
  const params: unknown[] = []
  if (actor.team_id) {
    params.push(actor.team_id)
    parts.push(`(g.scope = 'team' AND g.team_id = $${params.length})`)
  }
  if (user.hasPerm(VIEW_COMPANY_TASKS)) return { where: 'TRUE', params: [] }
  if (user.hasPerm(VIEW_TEAM_TASKS)) {
    params.push(actor.uuid)
    parts.push(`g.team_id IN (${LED(params.length)})`)
  }
  return { where: `(${parts.join(' OR ')})`, params }
}

export async function visible_recurrences(user: User): Promise<Query> {
  const actor = await get_actor_employee(user)
  if (!user.hasPerm(VIEW_TASK)) throw permissionDenied('Bạn không có capability đọc lịch công việc.')
  if (user.hasPerm(VIEW_COMPANY_TASKS)) return { where: 'TRUE', params: [] }
  return own_scope('r', user, actor)
}

export async function manages_team(user: User, team_id: string | null): Promise<boolean> {
  const actor = await get_actor_employee(user)
  if (user.hasPerm(VIEW_COMPANY_TASKS)) return true
  const r = await currentDb().query('SELECT 1 FROM people_domain_teamleadership WHERE leader_id = $1 AND team_id = $2 LIMIT 1', [actor.uuid, team_id])
  return r.rows.length > 0
}
