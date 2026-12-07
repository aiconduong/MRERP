// crm_domain/facebook_tokens.py — ADR-0124 (user 02/12/2026): several Facebook tokens per Team, one per Business Manager.
//
// Token 1 is the connection's own source (`CampaignConnection.source_id/source_revision`); further tokens are
// `CampaignToken` rows, each a separate reader source file (`team-<12hex>`). Every ad account is read by one
// token (`CampaignAccount.token`, null = Token 1). CRM never sees a token: only its HMAC revision.
import { currentDb, now } from '@mrerp/core'
import { createAudit, monotonic } from '../../../core/src/extra/crm-facebook-helpers.js'
import type { CampaignAccount, CampaignConnection, CampaignToken } from './models.js'

export const MAX_TOKENS = 10
export const OPEN = ['collecting', 'ready', 'blocked', 'paused', 'waiting']

export class Slot {
  constructor(
    /** CampaignToken, or null for Token 1 */
    public token: CampaignToken | null,
    public source: string,
    public revision: string,
    /** list of account ids from the last complete listing, or null when unknown */
    public listed: string[] | null,
  ) {}

  get id(): string | null {
    return this.token !== null ? this.token.uuid : null
  }
}

export function first_slot(connection: CampaignConnection): Slot {
  return new Slot(null, connection.source_id, connection.source_revision, connection.listed ?? null)
}

/** connection.tokens.order_by('created_at', 'uuid') */
export async function tokens_of(connection: CampaignConnection): Promise<CampaignToken[]> {
  return (await currentDb().query<CampaignToken>('SELECT * FROM crm_domain_campaigntoken WHERE connection_id = $1 ORDER BY created_at, uuid', [connection.uuid])).rows
}

/** Token 1 first, then the extra tokens in the order they were added. A shared (`legacy`) Team has one. */
export async function slots(connection: CampaignConnection): Promise<Slot[]> {
  const out = [first_slot(connection)]
  if (connection.source_id !== 'legacy') {
    for (const t of await tokens_of(connection)) out.push(new Slot(t, t.source_id, t.source_revision, t.listed ?? null))
  }
  return out
}

export async function slot_for(connection: CampaignConnection, token: CampaignToken | null): Promise<Slot | null> {
  const id = token !== null && token !== undefined ? token.uuid : null
  return (await slots(connection)).find(s => s.id === id) ?? null
}

/** (source, revision) of the token that reads this account. `account.token`/`account.connection` may be preloaded. */
export async function account_source(account: CampaignAccount & { token?: CampaignToken | null; connection?: CampaignConnection }): Promise<[string, string]> {
  let token = account.token
  if (token === undefined) {
    token = account.token_id ? (await currentDb().query<CampaignToken>('SELECT * FROM crm_domain_campaigntoken WHERE uuid = $1', [account.token_id])).rows[0] ?? null : null
  }
  if (token !== null && token !== undefined) return [token.source_id, token.source_revision]
  const connection = account.connection ?? (await currentDb().query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1', [account.connection_id])).rows[0]
  return [connection.source_id, connection.source_revision]
}

/** The account's token as stored now (callers compare it with a job's revision). */
export async function fresh_source(account_id: string): Promise<[string, string]> {
  const account = (await currentDb().query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE uuid = $1', [account_id])).rows[0]
  if (!account) throw new Error('CampaignAccount.DoesNotExist: CampaignAccount matching query does not exist.')
  return account_source(account)
}

export async function team_revisions(connection: CampaignConnection): Promise<string[]> {
  // Token 1 always counts, even unset (jobs of an unconfigured source carry the same empty revision).
  const revisions = new Set<string>([connection.source_revision])
  if (connection.source_id !== 'legacy') {
    for (const t of await tokens_of(connection)) if (t.source_revision) revisions.add(t.source_revision)
  }
  return [...revisions].sort()
}

/** A Team waits while any of its tokens rests after a Meta rate limit. Returns the latest retry_at (raw timestamp) or null. */
export async function team_cooldown(connection: CampaignConnection): Promise<any> {
  const { cooldown } = await import('./campaigns.js')
  const { tsKey } = await import('../../../core/src/extra/crm-facebook-helpers.js')
  let best: any = null
  for (const r of await team_revisions(connection)) {
    const v = await cooldown(r)
    if (v && (best === null || tsKey(v) > tsKey(best))) best = v
  }
  return best
}

/** `verify_read_only` once per distinct token. Returns the verifiers (their source metrics). */
export async function verify_sources(pairs: Iterable<[string, string]>, client: any, seconds: number): Promise<any[]> {
  const distinct = new Map<string, [string, string]>()
  for (const [s, r] of pairs) distinct.set(JSON.stringify([s, r]), [s, r])
  const sorted = [...distinct.values()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : (a[1] ?? '') < (b[1] ?? '') ? -1 : (a[1] ?? '') > (b[1] ?? '') ? 1 : 0))
  const out: any[] = []
  for (const [source, revision] of sorted) {
    const opts = { deadline: monotonic() + seconds, source, expected_revision: revision || 'invalid' }
    const verifier = typeof client === 'function' && client.prototype && typeof client.prototype.verify_read_only === 'function' ? new client(opts) : client(opts)
    await verifier.verify_read_only()
    out.push(verifier)
  }
  return out
}

/** A token of the Team changed: same effect as `adopt_revision` for Token 1 (caller holds the write lock). */
export async function bump(connection: CampaignConnection, actor: string, action: string, before: unknown, after: unknown): Promise<void> {
  const db = currentDb()
  connection.revision += 1
  const at = now()
  await db.query('UPDATE crm_domain_campaignconnection SET revision = $2, updated_at = $3 WHERE uuid = $1', [connection.uuid, connection.revision, at])
  connection.updated_at = at as any
  await db.query(`UPDATE crm_domain_campaignreset SET status = 'failed', error_code = 'revision', finished_at = $2, payload = '{}'::jsonb, resolved = '[]'::jsonb
    WHERE status IN ('queued', 'running', 'ready') AND account_id IN (SELECT uuid FROM crm_domain_campaignaccount WHERE connection_id = $1)`, [connection.uuid, at])
  await db.query(`UPDATE crm_domain_campaigncollection SET status = 'cancelled', error_code = 'revision', lease_id = NULL, lease_until = NULL, updated_at = $2
    WHERE connection_id = $1 AND status = ANY($3::text[])`, [connection.uuid, at, OPEN])
  await createAudit({ actor_uuid: actor, action, kind: 'facebook', object_uuid: connection.uuid, before, after })
}

/** "Token 1", "Token 2"… as the screen numbers them. */
export async function label(connection: CampaignConnection, token: CampaignToken | null): Promise<string> {
  const id = token !== null && token !== undefined ? token.uuid : null
  const all = await slots(connection)
  for (let i = 0; i < all.length; i++) if (all[i].id === id) return `Token ${i + 1}`
  return 'Token'
}

export const NOBODY: unique symbol = Symbol('NOBODY')

/** The other slot of the Team that already holds this exact token (same HMAC revision), if any.
 * `skip` is the slot id being changed (null = Token 1). */
export async function duplicate_of(connection: CampaignConnection, revision: string, skip: string | null | typeof NOBODY = NOBODY): Promise<Slot | null> {
  for (const slot of await slots(connection)) {
    if ((skip === NOBODY || slot.id !== skip) && slot.revision && slot.revision === revision) return slot
  }
  return null
}
