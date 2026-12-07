// Port of crm_domain/management/commands/retire_legacy_employee_refreshes.py.
// Retire pre-known-only Reload jobs without modifying published snapshots.
import { atomic, currentDb } from '@mrerp/core'
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { retire_legacy } from '../../employee_cpqc.js'

export const help = 'Dry-run by default; --apply stops legacy employee Reload jobs only.'

/** telemetry__kind='employee_day', open status, and telemetry__known_only missing or false. */
const CANDIDATES = `telemetry -> 'kind' = '"employee_day"'::jsonb
  AND status = ANY(ARRAY['collecting', 'ready', 'blocked', 'paused', 'waiting', 'deferred'])
  AND (NOT (telemetry ? 'known_only') OR telemetry -> 'known_only' = 'false'::jsonb)`

export async function handle(options: { apply?: boolean; stdout?: CommandOutput } = {}): Promise<void> {
  const candidates = (await currentDb().query<{ uuid: string; connection_id: string }>(
    `SELECT uuid, connection_id FROM crm_domain_campaigncollection WHERE ${CANDIDATES}`)).rows
  let count = 0
  for (const { uuid, connection_id } of candidates) {
    await atomic(async () => {
      const db = currentDb()
      await db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT (id) DO NOTHING')
      await db.query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
      const connection = (await db.query('SELECT uuid FROM crm_domain_campaignconnection WHERE uuid = $1 FOR UPDATE', [connection_id])).rows[0]
      if (!connection) throw new Error('CampaignConnection matching query does not exist.')
      const batch = (await db.query(`SELECT * FROM crm_domain_campaigncollection WHERE ${CANDIDATES} AND uuid = $1 ORDER BY uuid LIMIT 1 FOR UPDATE`, [uuid])).rows[0]
      if (!batch) return
      count += 1
      if (options.apply) await retire_legacy(batch)
    })
  }
  outputWrapper(options.stdout).write(`${options.apply ? 'Retired' : 'Would retire'}: ${count}`)
}
