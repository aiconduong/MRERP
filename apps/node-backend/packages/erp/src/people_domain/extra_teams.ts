// ADR-0168 (user 18/12/2026: "1 người có thể ở 2 thị trường"): a person's second Team. `team_id` and `market` on the profile
// stay the main Team (attendance, leave, approvals, Team documents); CRM counts the person in every Team listed here too.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, now, permissionDenied, validationError } from '@mrerp/core'
import { is_full_editor } from './access.js'
import { MARKETS, market_options } from './markets.js'
import { type Employee, type Team, type UserLike, require_employee_profile, user_id_of } from './models.js'
import { audit } from './services.js'

export interface ExtraTeam { team: string; team_name: string; market: string }
/** What the audit keeps; career.ts rebuilds old periods from it. */
export interface ExtraTeamRef { team: string; market: string }

/** Extra Teams of a person, oldest first. Team names come along for the profile and the org chart. */
export async function extra_teams_of(employee_uuid: string): Promise<ExtraTeam[]> {
  return (await currentDb().query<ExtraTeam>(
    `SELECT x.team_id AS team, t.name AS team_name, x.market FROM people_domain_extrateam x JOIN people_domain_team t ON t.uuid = x.team_id
     WHERE x.employee_id = $1 ORDER BY x.created_at, t.name`, [employee_uuid])).rows.map(r => ({ ...r, team: String(r.team) }))
}

/** Someone other than `employee` who holds this Ads code in one of the Teams, main or second (ADR-0121: one person per code in a Team). */
export async function ads_code_holder(team_ids: (string | null)[], ads_code: string, employee_uuid: string): Promise<Employee | null> {
  if (!ads_code) return null
  return (await currentDb().query<Employee>(
    `SELECT e.* FROM people_domain_employee e WHERE e.ads_code = $2 AND e.uuid <> $3
       AND (e.team_id = ANY($1::uuid[]) OR ($4::boolean AND e.team_id IS NULL)
         OR EXISTS (SELECT 1 FROM people_domain_extrateam x WHERE x.employee_id = e.uuid AND x.team_id = ANY($1::uuid[])))
     ORDER BY e.employee_code LIMIT 1`, [team_ids.filter(Boolean), ads_code, employee_uuid, team_ids.includes(null)])).rows[0] ?? null
}

export const ads_code_taken = (other: Employee) => `Mã Ads ${other.ads_code} đã là của ${other.display_name || other.employee_code} trong Team.`

const refs = (rows: ExtraTeamRef[]): ExtraTeamRef[] => rows.map(r => ({ team: String(r.team), market: r.market }))

/** Replaces a person's extra Teams and writes one audit line when something changed. Call inside a transaction. */
export async function replace_extra_teams(actor: UserLike, employee: Employee, next: ExtraTeamRef[]): Promise<void> {
  const db = currentDb()
  const before = refs(await extra_teams_of(employee.uuid))
  if (JSON.stringify(before) === JSON.stringify(refs(next))) return
  await db.query('DELETE FROM people_domain_extrateam WHERE employee_id = $1', [employee.uuid])
  for (const x of next) {
    await db.query('INSERT INTO people_domain_extrateam (uuid, employee_id, team_id, market, created_at, created_by_id) VALUES ($1, $2, $3, $4, $5, $6)',
      [randomUUID(), employee.uuid, x.team, x.market, now(), user_id_of(actor)])
  }
  await audit({ actor, action: 'people.extra_team.changed', target: employee, target_type: 'Employee', changes: { extra_teams: { from: before, to: refs(next) } } })
}

/** HR/CEO give a person a second Team and the market they work there, or take it away (team = null). */
export async function set_extra_team(o: { actor: UserLike; employee: Employee; team: Team | null; market: string }): Promise<Employee> {
  const { actor, team, market } = o
  // Not a Leader's right: a Leader who could add people of other Teams would see their profile (permission audit 18/12/2026).
  if (!is_full_editor(actor as any)) throw permissionDenied('Chỉ HR/CEO được chọn Team thứ hai.')
  if ((await require_employee_profile(actor)).uuid === o.employee.uuid) throw permissionDenied('Không được tự thay đổi quan hệ Team của chính mình.')
  return atomic(async () => {
    const db = currentDb()
    const locked = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [o.employee.uuid])).rows[0]
    if (team) {
      if (!locked.team_id) throw validationError({ team_uuid: 'Chọn Team chính trước.' })
      if (String(team.uuid) === String(locked.team_id)) throw validationError({ team_uuid: 'Team thứ hai phải khác Team chính.' })
      if (team.code.toUpperCase() === 'BACKOFFICE' || !(await market_options(locked)).length) throw validationError({ team_uuid: 'CEO và Team BackOffice không có Team thứ hai.' })
      if (!Object.hasOwn(MARKETS, market)) throw validationError({ market: 'Chọn thị trường: Philippines, Thái Lan hoặc Malaysia.' })
      const other = await ads_code_holder([team.uuid], locked.ads_code, locked.uuid)
      if (other) throw validationError({ team_uuid: ads_code_taken(other) })
    }
    await replace_extra_teams(actor, locked, team ? [{ team: team.uuid, market }] : [])
    return (await db.query<Employee>('UPDATE people_domain_employee SET version = $1, updated_at = $2 WHERE uuid = $3 RETURNING *', [locked.version + 1, now(), locked.uuid])).rows[0]
  })
}
