// crm_domain/management/commands/ensure_team_cost_setup.py — ADR-0108: give every Team that already connected
// Facebook (own or shared source) the read schedule it would get today (team_cost_setup). Safe to run again;
// changes nothing already set.
import { atomic, currentDb } from '@mrerp/core'
import { writeLock } from '../../../../../core/src/extra/crm-facebook-helpers.js'
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import type { CampaignConnection } from '../../models.js'
import { ensure } from '../../team_cost_setup.js'

export const help = 'Create the missing Facebook read schedule of every Team whose source lists accounts.'

export async function handle(options: { stdout?: CommandOutput } = {}): Promise<void> {
  const out = outputWrapper(options.stdout)
  const db = currentDb()
  for (const connection of (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection')).rows) {
    if (!(await db.query('SELECT 1 FROM crm_domain_campaignaccount WHERE connection_id = $1 AND available LIMIT 1', [connection.uuid])).rows.length) {
      continue
    }
    const last = (await db.query(`SELECT actor_uuid FROM crm_domain_audit WHERE object_uuid = $1 AND action LIKE 'facebook\_source%'
      ORDER BY created_at DESC LIMIT 1`, [connection.uuid])).rows[0]
      ?? (await db.query(`SELECT actor_uuid FROM crm_domain_audit WHERE object_uuid = $1 AND kind = ANY($2::text[])
      ORDER BY created_at DESC LIMIT 1`, [connection.uuid, ['campaign', 'facebook']])).rows[0]
    if (!last) {
      out.write(`${connection.team_uuid}: no configuring person found, skipped`)
      continue
    }
    await atomic(async () => {
      await writeLock()
      const locked = (await currentDb().query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1 FOR UPDATE', [connection.uuid])).rows[0]
      await ensure(locked, String(last.actor_uuid))
    })
    out.write(`${connection.team_uuid}: ok`)
  }
}
