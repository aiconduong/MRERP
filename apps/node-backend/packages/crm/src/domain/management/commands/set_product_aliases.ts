// Port of crm_domain/management/commands/set_product_aliases.py.
// Operator-only, audited replacement of verified aliases within one Team.
import { atomic, currentDb } from '@mrerp/core'
import { createAudit } from '../../../../../core/src/extra/crm-facebook-helpers.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { pyLen, pyStrip, pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { get_or_create, save } from '../../models.js'
import { PLACEHOLDERS, key } from '../../product_mapping.js'

export const help = 'Operator-only, audited replacement of verified aliases within one Team.'

export interface Options {
  team: string
  product: string
  /** --expected-version */
  expected_version: number
  /** --alias (repeatable) */
  alias?: string[]
  actor: string
  reason: string
  stdout?: CommandOutput
}

export async function handle(o: Options): Promise<void> {
  const stdout = outputWrapper(o.stdout)
  const team = pyUUID(String(o.team)), product = pyUUID(String(o.product)), actor = pyUUID(String(o.actor))
  const expected_version = Number(o.expected_version)
  const reason = pyStrip(o.reason)
  const aliases = [...new Set((o.alias ?? []).map(a => pyStrip(a)))]
  if (pyLen(reason) < 10 || pyLen(reason) > 2000) throw new CommandError('Provide a reason/evidence of 10–2000 characters')
  if (aliases.length > 100 || aliases.some(a => pyLen(a) > 200 || PLACEHOLDERS.has(key(a)))) throw new CommandError('Invalid aliases')
  const row = await atomic(async () => {
    const db = currentDb()
    // Rare administrative operation, not in webhook or report request path.
    await get_or_create('WriteLock', { id: 1 })
    await db.query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
    const row = (await db.query<any>('SELECT * FROM crm_domain_productreference WHERE uuid = $1 AND team_uuid = $2 ORDER BY uuid LIMIT 1 FOR UPDATE', [product, team])).rows[0]
    if (!row) throw new CommandError('Product not found in this Team')
    if (row.version !== expected_version) throw new CommandError('Version conflict; read the current reference first')
    const wanted = new Set(aliases.map(a => key(a)))
    for (const other of (await db.query<any>('SELECT * FROM crm_domain_productreference WHERE team_uuid = $1 AND NOT (uuid = $2)', [row.team_uuid, row.uuid])).rows) {
      const theirs = [key(other.name), ...(other.aliases as any[]).map(a => key(a))]
      if (theirs.some(k => wanted.has(k))) throw new CommandError('Alias already identifies another product in this Team')
    }
    const before = { aliases: row.aliases, version: row.version }
    row.aliases = aliases
    row.version += 1
    row.evidence = { reason, actor: String(actor), type: 'operator_verified_aliases' }
    await save('ProductReference', row, { update_fields: ['aliases', 'version', 'evidence', 'updated_at'] })
    await createAudit({
      actor_uuid: actor, action: 'product.reference.aliases', kind: 'product', object_uuid: row.uuid, before,
      after: { aliases: row.aliases, version: row.version, team: String(row.team_uuid) }, reason,
    })
    return row
  })
  stdout.write(String(row.uuid) + ' version=' + String(row.version))
}
