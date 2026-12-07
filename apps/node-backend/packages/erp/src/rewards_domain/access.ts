// Port of rewards_domain/access.py
import { currentDb } from '@mrerp/core'
import type { RequestUser } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { GRANT_STARS_COMPANY, RECOGNIZE_COMPANY } from './capabilities.js'

type Target = Pick<Employee, 'uuid' | 'team_id'>

export async function _in_led_team(actor: Pick<Employee, 'uuid'>, target: Target): Promise<boolean> {
  if (!target.team_id) return false
  const r = await currentDb().query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2 LIMIT 1', [target.team_id, actor.uuid])
  return r.rows.length > 0
}

export async function can_recognize(user: RequestUser, target: Target): Promise<boolean> {
  const actor = await get_actor_employee(user)
  return actor.uuid !== target.uuid && (user.hasPerm(RECOGNIZE_COMPANY) || await _in_led_team(actor, target))
}

export async function can_grant_stars(user: RequestUser, target: Target): Promise<boolean> {
  const actor = await get_actor_employee(user)
  return actor.uuid !== target.uuid && (user.hasPerm(GRANT_STARS_COMPANY) || await _in_led_team(actor, target))
}
