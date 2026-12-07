// Port of people_domain/management/commands/split_trend_teams.py: approved organization split; staff classification
// remains explicitly pending.
import { randomUUID } from 'node:crypto'
import { atomic, authUser, currentDb, now, userById } from '@mrerp/core'
import { MANAGE_MEMBERSHIP, MANAGE_ORGANIZATION } from '../../capabilities.js'
import type { Employee, Team, TeamLeadership } from '../../models.js'
import { assign_team, audit } from '../../services.js'

export const help = 'Prepare Trend Ads/Test with approved leaders; preserve unclassified Trend staff.'

export class CommandError extends Error {}

const DOES_NOT_EXIST = (model: string) => new Error(`${model} matching query does not exist.`)

export async function handle(options: { apply?: boolean; actor: string; stdout?: { write(s: string): unknown } }) {
  const out = options.stdout ?? process.stdout
  return atomic(async () => {
    const db = currentDb()
    const actor = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE employee_code = $1', [options.actor])).rows[0]
    if (!actor) throw DOES_NOT_EXIST('Employee')
    const row = actor.identity_user_id ? await userById(db, actor.identity_user_id) : null
    const user = row ? await authUser(db, row) : null
    if (!user || !user.is_active || !['official', 'probation'].includes(actor.employment_status)
        || !(user.hasPerm(MANAGE_ORGANIZATION) && user.hasPerm(MANAGE_MEMBERSHIP))) {
      throw new CommandError('Actor lacks organization/membership permissions.')
    }
    const old = (await db.query<Team>(`SELECT * FROM people_domain_team WHERE code = 'TREND' AND is_active FOR UPDATE`)).rows[0]
    if (!old) throw DOES_NOT_EXIST('Team')
    const moves: [string, string, string, string][] = [['TREND_TEST', 'Trend Test', 'MRE005', 'Phạm Hải Ninh'], ['TREND_ADS', 'Trend Ads', 'MRE020', 'Vương Đình Tâm']]
    for (const [code, name, employee_code, expected_name] of moves) {
      const leader = (await db.query<Employee>(`SELECT * FROM people_domain_employee WHERE employee_code = $1 AND rank = 'leader' FOR UPDATE`, [employee_code])).rows[0]
      if (!leader) throw DOES_NOT_EXIST('Employee')
      const leaderTeam = leader.team_id ? (await db.query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1', [leader.team_id])).rows[0] : null
      if (leader.display_name !== expected_name || (leader.team_id !== old.uuid && (!leaderTeam || leaderTeam.code !== code))) {
        throw new CommandError('Leader identity or current Team changed; review before applying.')
      }
      let target: Team | undefined = (await db.query<Team>('SELECT * FROM people_domain_team WHERE code = $1 ORDER BY name LIMIT 1', [code])).rows[0]
      if (target && (!target.is_active || target.name !== name)) throw new CommandError('Target Team configuration conflicts.')
      if (!options.apply) {
        out.write(`${employee_code}: ${old.code} -> ${code}\n`)
        continue
      }
      if (!target) {
        const at = now()
        target = (await db.query<Team>(
          `INSERT INTO people_domain_team (created_at, updated_at, uuid, code, name, is_active, department_id, ads_unit_split)
           VALUES ($1, $1, $2, $3, $4, true, NULL, false) RETURNING *`, [at, randomUUID(), code, name])).rows[0]
        await audit({ actor: user, action: 'people.team.created', target: { ...target, __class__: 'Team' }, changes: { code, name } })
      }
      if (leader.team_id !== target.uuid) await assign_team({ actor: user, employee: leader, team: target })
      let link = (await db.query<TeamLeadership>('SELECT * FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2', [target.uuid, leader.uuid])).rows[0]
      if (!link) {
        const at = now()
        link = (await db.query<TeamLeadership>(
          'INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id) VALUES ($1, $1, $2, $3, $4) RETURNING *',
          [at, randomUUID(), leader.uuid, target.uuid])).rows[0]
        await audit({ actor: user, action: 'people.leadership.created', target: { ...link, __class__: 'TeamLeadership' }, changes: { team: String(target.uuid), leader: String(leader.uuid) } })
      }
      const previous = (await db.query<TeamLeadership>('SELECT * FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2 LIMIT 1', [old.uuid, leader.uuid])).rows[0]
      if (previous) {
        const pk = String(previous.uuid)
        await db.query('DELETE FROM people_domain_teamleadership WHERE uuid = $1', [previous.uuid])
        await audit({ actor: user, action: 'people.leadership.removed', target: { ...old, __class__: 'Team' }, changes: { leadership_uuid: pk, leader: String(leader.uuid) } })
      }
    }
    const retained = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM people_domain_employee WHERE team_id = $1 AND NOT (rank = 'leader')`, [old.uuid])).rows[0].n
    out.write(`Trend staff retained pending classification: ${retained}\n`)
  })
}
