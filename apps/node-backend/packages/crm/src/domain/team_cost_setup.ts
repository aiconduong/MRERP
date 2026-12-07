// crm_domain/team_cost_setup.py — ADR-0108 (26/11, user: "every Team, not only EDU"): a Team that connects Facebook
// gets its cost without hand setup.
//
// Facebook now works like Google:
// - cost is read on a schedule (CampaignSchedule, five daily slots like EDU), created here once the Team's source
//   lists accounts — own token or the CEO's shared one. A schedule someone turned off is never turned back on;
// - no CPQC rule is needed: without one the report counts VIT campaigns at the Team's month rate box
//   (cpqc.default_policy). A rule the CEO commits still replaces that default. So nothing is copied or invented here.
import { currentDb, now } from '@mrerp/core'
import { createAudit } from '../../../core/src/extra/crm-facebook-helpers.js'
import { type CampaignConnection, create } from './models.js'

/** A read schedule for a Team whose source lists accounts. Returns true when one was created. */
export async function ensure_schedule(connection: CampaignConnection, actor: string | null | undefined): Promise<boolean> {
  const db = currentDb()
  if (!actor || (await db.query('SELECT 1 FROM crm_domain_campaignschedule WHERE connection_id = $1 LIMIT 1', [connection.uuid])).rows.length) {
    return false
  }
  if (!(await db.query('SELECT 1 FROM crm_domain_campaignaccount WHERE connection_id = $1 AND available LIMIT 1', [connection.uuid])).rows.length) {
    return false
  }
  const row = await create('CampaignSchedule', {
    connection_id: connection.uuid, actor_uuid: String(actor), mode: 'selective', enabled: true,
    state: 'scheduled', next_run_at: now(), version: 1,
  })
  await createAudit({
    actor_uuid: String(actor), action: 'campaign.schedule_auto', kind: 'campaign', object_uuid: connection.uuid,
    before: {}, after: { mode: row.mode, enabled: true },
  })
  return true
}

/** Caller holds the write lock (as mirror() and the CEO's shared-source save do). */
export async function ensure(connection: CampaignConnection, actor: string | null | undefined): Promise<void> {
  await ensure_schedule(connection, actor)
}
