// Port of rewards_domain/crm_context.py: read-only company ranking context; never a CRM business-access grant.
// Mounted by config/urls.ts at api/v1/integrations/crm/rewards-context/ (signed by the CRM in production).
import { currentDb, defineView } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import { local_gate } from '../people_domain/crm_bridge.js'
import { crm_title } from '../people_domain/job_titles.js'
import type { Employee, Team } from '../people_domain/models.js'
import { require_capability } from '../people_domain/views.js'
import { VIEW_REWARDS } from './capabilities.js'

export const RewardsCRMContextView = defineView({
  async get(request) {
    local_gate()
    const actor = await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    // Include historic references so moving/inactivating a Team never moves sales.
    const db = currentDb()
    const teams = (await db.query<Team>('SELECT * FROM people_domain_team ORDER BY name')).rows
    const people = (await db.query<Employee>('SELECT * FROM people_domain_employee ORDER BY employee_code')).rows
    return {
      purpose: 'rewards_leaderboard', role: 'rewards_reader',
      employee_uuid: actor.uuid,
      teams: teams.map(t => ({ uuid: t.uuid, name: t.name })),
      employees: people.map(e => ({ uuid: e.uuid, code: e.employee_code, name: e.display_name, job_title: crm_title(e), rank: e.rank, team_uuid: e.team_id ? e.team_id : null })),
    }
  },
})
