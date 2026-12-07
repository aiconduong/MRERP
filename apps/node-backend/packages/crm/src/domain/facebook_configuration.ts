// crm_domain/facebook_configuration.py: forwards only a browser-encrypted envelope to the reader (ADR-0038, ADR-0080).
//
// ADR-0080 phase 2: each Team may own a source (`team-…`). The Team's Leader and the CEO add or replace it. The shared
// `legacy` source stays limited to the CEO and the designated Leader, because replacing it affects every Team on it.
// Facebook/BM stays read-only: the reader configuration API only stores/removes CRM's own reader token files.
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { type Ctx, atomic, currentDb, defineView, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { createAudit, pyDumps, pyIsoUtc } from '../../../core/src/extra/crm-facebook-helpers.js'
import { MetaClient, MetaError, NoRedirect, list, reader_request, setting } from './reader_client.js'
import { mirror, release } from './source_accounts.js'
import { campaignAuthenticate, campaign_initial as campaignViewInitial } from './campaigns.js'
import { MAX_TOKENS, type Slot, bump, duplicate_of, first_slot, label, slot_for, slots, tokens_of } from './facebook_tokens.js'
import type { CampaignConnection, CampaignToken } from './models.js'

void NoRedirect
void first_slot

export const TEAM_SOURCE = /^team-[a-f0-9]{12}$/
const REVISION = /^[a-f0-9]{64}$/

const isDict = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v)

async function allowed_team(ctx: any, value: unknown): Promise<string> {
  const m = await import('./campaigns.js')
  return await m.allowed_team(ctx, value)
}

async function _manager(ctx: any, team: string): Promise<boolean> {
  const m = await import('./campaign_source.js')
  return Boolean(await m._manager(ctx, team))
}

export function designated(ctx: any, team: string): boolean {
  let data: any
  try {
    data = JSON.parse(readFileSync(setting('FACEBOOK_CONFIG_DESIGNATION', '/run/facebook-configurator.json'), 'utf8'))
  } catch {
    return false // OSError, ValueError
  }
  if (!isDict(data)) {
    // data.get(...) on a JSON list/number raises AttributeError in Python (a server error).
    throw new Error("AttributeError: object has no attribute 'get'")
  }
  return data['enabled'] === true && ctx['role'] === 'leader'
    && (!ctx['team_read_access'] || (ctx['write_teams'] ?? []).some((t: any) => t?.['uuid'] === team))
    && 'employee_uuid' in data && ctx['employee_uuid'] === data['employee_uuid'] && 'team_uuid' in data && team === data['team_uuid']
}

/** POST to the reader configuration API (mTLS, 30 s, no proxy, no redirects). Never logs the body. */
export async function configuration_call(operation: string, body: Record<string, unknown>): Promise<any> {
  if (!['status', 'challenge', 'rotate', 'remove', 'restore'].includes(operation)) throw new MetaError('invalid_data')
  const folder = '/run/reader-config-client'
  let response
  try {
    response = await reader_request('https://facebook-reader:8444/configuration/' + operation, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: pyDumps(body), timeoutSeconds: 30, maxBytes: 524288,
      tls: { ca: folder + '/ca.crt', cert: folder + '/client.crt', key: folder + '/client.key' },
    })
  } catch {
    throw new MetaError('network')
  }
  if (response.status < 200 || response.status >= 300) {
    let err: any
    try { err = JSON.parse(response.body.subarray(0, 2048).toString('utf8')) } catch { err = {} }
    throw new MetaError(isDict(err) ? (Object.hasOwn(err, 'code') ? err.code : 'network') : 'network')
  }
  // A rotation returns the account listing (metadata only, at most 1000 rows).
  if (response.body.length > 524288) throw new MetaError('invalid_data')
  let result: any
  try { result = JSON.parse(response.body.toString('utf8')) } catch { throw new MetaError('network') }
  if (!isDict(result) || !REVISION.test(result.revision === undefined ? '' : String(result.revision))) throw new MetaError('invalid_data')
  return result
}

async function getConnection(uuid: string): Promise<CampaignConnection> {
  return (await currentDb().query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1', [uuid])).rows[0]
}

/** connection.refresh_from_db() */
async function refresh(connection: CampaignConnection): Promise<void> {
  Object.assign(connection, await getConnection(connection.uuid))
}

export async function adopt_revision(revision: string, actor: string, source = 'legacy'): Promise<void> {
  // Caller holds the same write lock as publication/connection changes.
  const db = currentDb()
  const rows = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE source_id = $1 AND NOT (source_revision = $2) FOR UPDATE', [source, revision])).rows
  for (const connection of rows) {
    const before = connection.source_revision
    const at = now()
    await db.query('UPDATE crm_domain_campaignconnection SET source_revision = $2, revision = $3, updated_at = $4 WHERE uuid = $1', [connection.uuid, revision, connection.revision + 1, at])
    await db.query(`UPDATE crm_domain_campaignreset SET status = 'failed', error_code = 'revision', finished_at = $2, payload = '{}'::jsonb, resolved = '[]'::jsonb
      WHERE status IN ('queued', 'running', 'ready') AND account_id IN (SELECT uuid FROM crm_domain_campaignaccount WHERE connection_id = $1)`, [connection.uuid, now()])
    await db.query(`UPDATE crm_domain_campaigncollection SET status = 'cancelled', error_code = 'revision', lease_id = NULL, lease_until = NULL, updated_at = $2
      WHERE connection_id = $1 AND status IN ('collecting', 'ready', 'blocked', 'paused', 'waiting')`, [connection.uuid, now()])
    await createAudit({ actor_uuid: actor, action: 'facebook_source_revision', kind: 'facebook', object_uuid: connection.uuid, before: { revision: before }, after: { revision } })
  }
  if (source === 'legacy') {
    await db.query(`UPDATE crm_domain_facebookfetch SET status = 'failed', error_code = 'revision', finished_at = $2
      WHERE status IN ('queued', 'running') AND NOT (source_revision = $1)`, [revision, now()])
  }
}

/** Server-side rules; the screen only mirrors them. Returns [can_rotate, can_create]. */
export async function permissions(ctx: any, team: string, connection: CampaignConnection | null): Promise<[boolean, boolean]> {
  const configured = Boolean(connection && connection.source_revision)
  let can_rotate: boolean
  if (connection !== null && connection.source_id !== 'legacy') can_rotate = await _manager(ctx, team)
  else can_rotate = configured && (ctx['role'] === 'ceo' || designated(ctx, team))
  const can_create = (await _manager(ctx, team)) && (connection === null || connection.source_id === 'legacy')
  return [can_rotate, can_create]
}

export async function legacy_accounts(): Promise<string[]> {
  const rows = (await currentDb().query<{ account_id: string }>(`SELECT DISTINCT a.account_id FROM crm_domain_campaignaccount a
    JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id WHERE c.source_id = 'legacy' AND a.available`)).rows
  return rows.map(r => r.account_id).sort()
}

/** An older reader only knows `legacy` and rejects unknown keys. */
export function reader_body(source: string, body: Record<string, unknown>): Record<string, unknown> {
  return source === 'legacy' ? body : { ...body, source }
}

/** ADR-0124: a promotion (Token 2 becomes Token 1 after Token 1 is removed) is a switch of Token 1's source. */
export const SWITCHES = ['facebook_source_created', 'facebook_source_restored', 'facebook_source_removed', 'facebook_source_rotated', 'facebook_token_promoted']

async function lastSwitch(connection: CampaignConnection): Promise<any> {
  return (await currentDb().query('SELECT * FROM crm_domain_audit WHERE object_uuid = $1 AND action = ANY($2::text[]) ORDER BY created_at DESC LIMIT 1', [connection.uuid, SWITCHES])).rows[0] ?? null
}

/** What "Quay lại token trước" switches to: the token the Team used right before the current one.
 *
 * ['shared', null]: the shared token; ['own', source]: a kept Team token; ['swap', source]: the token the reader
 * kept when this source was last replaced. Read from the Team's own audit trail. */
export async function switch_target(connection: CampaignConnection): Promise<[string, string | null]> {
  const last = await lastSwitch(connection)
  const current = connection.source_id
  if (last !== null) {
    const before = isDict(last.before) && Object.keys(last.before).length ? last.before : {}
    const after = isDict(last.after) && Object.keys(last.after).length ? last.after : {}
    if (last.action === 'facebook_source_created' && current !== 'legacy') return ['shared', null]
    if (last.action === 'facebook_source_restored' && after['source'] === current && 'source' in before) {
      const left = before['source']
      if (current !== 'legacy' && left === 'legacy') return ['shared', null]
      if (current === 'legacy' && left && TEAM_SOURCE.test(String(left))) return ['own', left]
    }
  }
  return ['swap', current]
}

/** datetime.fromtimestamp(saved, timezone.utc).isoformat() for an int `saved`, else null. */
function savedAt(saved: unknown): string | null {
  return typeof saved === 'number' && Number.isInteger(saved) ? pyIsoUtc(new Date(saved * 1000)) : null
}

/** ADR-0088: fingerprint and time of the real previous token, for people who may switch back. Never the token. */
export async function previous_token(ctx: any, connection: CampaignConnection | null, can_rotate: boolean, can_create: boolean): Promise<{ previous: any; can_restore: boolean }> {
  const none = { previous: null, can_restore: false }
  if (connection === null || !connection.source_revision) return none
  let [kind, source] = await switch_target(connection)
  // Same rights as the switch itself: back to a kept Team token is a Team change, the rest needs the source's right.
  if (!(kind === 'own' ? can_create : can_rotate)) return none
  const actor = ctx['employee_uuid']
  const left = (await lastSwitch(connection))?.created_at ?? null
  let fingerprint: string, saved_at: string | null, configured: boolean
  try {
    if (kind === 'shared') {
      const state = await configuration_call('status', { actor })
      fingerprint = String(state.revision || ''); saved_at = left ? pyIsoUtc(left) : null; configured = state.configured === true
    } else if (kind === 'own') {
      const state = await configuration_call('status', reader_body(source!, { actor }))
      fingerprint = String(state.revision || ''); saved_at = left ? pyIsoUtc(left) : null; configured = state.configured === true
    } else {
      const state = await configuration_call('status', reader_body(source!, { actor }))
      const previous = isDict(state.previous) ? state.previous : {}
      fingerprint = String(previous.revision || '')
      saved_at = savedAt(previous.saved_at)
      configured = Boolean(previous.configured)
      kind = source === 'legacy' ? 'shared' : 'own'
    }
  } catch (e) {
    if (e instanceof MetaError) return none
    throw e
  }
  if (!configured || !REVISION.test(fingerprint)) return none
  return { previous: { fingerprint: fingerprint.slice(0, 8), saved_at, kind }, can_restore: true }
}

/** The Team reads again with the shared token. With keep, its own token stays on the server so the Team can switch
 * back to it; without, the own token is removed. Caller holds the write lock. */
export async function back_to_shared(connection: CampaignConnection, source: string, actor: string, keep = false): Promise<string> {
  const shared = await configuration_call('status', { actor })
  if (shared.configured !== true) throw validationError('Token chung chưa được cấu hình; chưa thể bỏ token riêng.')
  if (!keep) await configuration_call('remove', { actor, source })
  connection.source_id = 'legacy'
  connection.updated_at = now() as any
  await currentDb().query('UPDATE crm_domain_campaignconnection SET source_id = $2, updated_at = $3 WHERE uuid = $1', [connection.uuid, connection.source_id, connection.updated_at])
  if (!keep) {
    await createAudit({ actor_uuid: actor, action: 'facebook_source_removed', kind: 'facebook', object_uuid: connection.uuid, before: { source }, after: { source: 'legacy' } })
  }
  await adopt_revision(shared.revision, actor, 'legacy')
  // Accounts the shared token reads count again (the Team token may have retired some); none are created.
  // Accounts only the Team token could read stop counting: the shared token cannot read them.
  try {
    const rows = await list(new MetaClient(null, null, 'legacy', shared.revision).pages('me/adaccounts', { fields: 'id' }))
    const listed = rows.filter(isDict).map(a => a.id)
    await currentDb().query('UPDATE crm_domain_campaignaccount SET available = true WHERE connection_id = $1 AND account_id = ANY($2::text[])', [connection.uuid, listed])
    await currentDb().query('UPDATE crm_domain_campaignaccount SET available = false WHERE connection_id = $1 AND NOT (account_id = ANY($2::text[]))', [connection.uuid, listed])
  } catch (e) {
    if (!(e instanceof MetaError)) throw e // The next connection check or reconcile restores them.
  }
  return shared.revision
}

/** Switch a Team from the shared token back to its kept own token. Caller holds the write lock. */
export async function back_to_own(connection: CampaignConnection, source: string, actor: string): Promise<[string, any]> {
  const state = await configuration_call('status', reader_body(source, { actor }))
  if (state.configured !== true) throw validationError('Token trước đó không còn trên máy chủ; hãy dán lại token.')
  const client = new MetaClient(null, null, source, state.revision)
  await client.verify_read_only()
  const listing = await list(client.pages('me/adaccounts', { fields: 'id,name,currency,timezone_name' }))
  connection.source_id = source
  connection.updated_at = now() as any
  await currentDb().query('UPDATE crm_domain_campaignconnection SET source_id = $2, updated_at = $3 WHERE uuid = $1', [connection.uuid, source, connection.updated_at])
  await adopt_revision(state.revision, actor, source)
  await refresh(connection)
  return [state.revision, await mirror(connection, listing, actor)]
}

async function sourceInUse(source: string): Promise<boolean> {
  const db = currentDb()
  return (await db.query('SELECT 1 FROM crm_domain_campaignconnection WHERE source_id = $1 LIMIT 1', [source])).rows.length > 0
    || (await db.query('SELECT 1 FROM crm_domain_campaigntoken WHERE source_id = $1 LIMIT 1', [source])).rows.length > 0
}

/** Only the two newest tokens are kept: a Team token left behind by an earlier switch is removed. */
export async function drop_kept_own(connection: CampaignConnection, actor: string, keep: string | null = null): Promise<void> {
  const [kind, kept] = await switch_target(connection)
  if (kind === 'own' && kept && kept !== keep && !(await sourceInUse(kept))) {
    try {
      await configuration_call('remove', { actor, source: kept })
    } catch (e) {
      if (!(e instanceof MetaError)) throw e // Removing an orphan secret must not block saving the new token.
    }
  }
}

export async function unused_source(source: unknown): Promise<boolean> {
  return typeof source === 'string' && TEAM_SOURCE.test(source) && !(await sourceInUse(source))
}

export async function new_source(): Promise<string> {
  for (;;) {
    const source = 'team-' + randomBytes(6).toString('hex')
    if (await unused_source(source)) return source
  }
}

/** ADR-0124: only a Team reading with its own token (not the shared one) may hold further tokens. */
export function own_team(connection: CampaignConnection | null): boolean {
  return connection !== null && connection !== undefined && connection.source_id !== 'legacy' && Boolean(connection.source_revision)
}

async function deleteToken(token: CampaignToken): Promise<void> {
  await currentDb().query('DELETE FROM crm_domain_campaigntoken WHERE uuid = $1', [token.uuid])
}

/** ADR-0124: drop an extra token. Its accounts go to the Team's other tokens that list them; the rest stop counting
 * (history stays). Caller holds the write lock. */
export async function remove_extra(connection: CampaignConnection, slot: Slot, actor: string, keep: Slot | null = null): Promise<{ moved: number; retired: number }> {
  await configuration_call('remove', { actor, source: slot.source })
  let others = (await slots(connection)).filter(s => s.id !== slot.id)
  if (keep !== null) others = [keep, ...others.filter(s => s.id !== keep.id)]
  const [moved, retired] = await release(connection, slot, others)
  const token = slot.token!
  await deleteToken(token)
  await bump(connection, actor, 'facebook_token_removed', { source: slot.source, token: String(token.uuid), revision: slot.revision.slice(0, 8) }, { moved, retired })
  return { moved, retired }
}

/** After a token changed: when it is now the same token as another box of the Team, the earlier box keeps the
 * accounts and the later box is removed. Returns the kept box's label, or null. */
export async function drop_duplicate(connection: CampaignConnection, actor: string, changed_id: string | null): Promise<string | null> {
  const team = await slots(connection)
  const changed = team.find(s => s.id === changed_id) ?? null
  const twin = changed && await duplicate_of(connection, changed.revision, changed.id)
  if (!twin) return null
  const ids = team.map(s => s.id)
  const [keep, later] = ids.indexOf(twin.id) < ids.indexOf(changed!.id) ? [twin, changed!] : [changed!, twin]
  const name = await label(connection, keep.token)
  await remove_extra(connection, later, actor, keep)
  return name
}

/** ADR-0124 (user 02/12/2026: "thêm xóa được bất cứ BM nào"): Token 1 is removed while other tokens exist.
 * Token 2 becomes Token 1; Token 1's accounts go to the token whose listing has them, else stop counting. */
export async function promote(connection: CampaignConnection, actor: string): Promise<{ moved: number; retired: number }> {
  const team = await slots(connection)
  const [old, nxt] = [team[0], team[1]]
  await configuration_call('remove', { actor, source: old.source })
  const [moved, retired] = await release(connection, old, team.slice(1))
  await currentDb().query('UPDATE crm_domain_campaignaccount SET token_id = NULL WHERE connection_id = $1 AND token_id = $2', [connection.uuid, nxt.id])
  connection.source_id = nxt.source; connection.source_revision = nxt.revision; connection.listed = nxt.listed
  connection.updated_at = now() as any
  await currentDb().query('UPDATE crm_domain_campaignconnection SET source_id = $2, source_revision = $3, listed = $4::jsonb, updated_at = $5 WHERE uuid = $1',
    [connection.uuid, connection.source_id, connection.source_revision, connection.listed === null || connection.listed === undefined ? null : JSON.stringify(connection.listed), connection.updated_at])
  await deleteToken(nxt.token!)
  await bump(connection, actor, 'facebook_token_promoted', { source: old.source, revision: old.revision.slice(0, 8) },
    { source: nxt.source, revision: nxt.revision.slice(0, 8), moved, retired })
  return { moved, retired }
}

/** ADR-0124: boxes Token 2…N for the screen: fingerprint and the kept previous token. Never a token. */
export async function extra_tokens(ctx: any, connection: CampaignConnection | null, manager: boolean): Promise<any[]> {
  const out: any[] = []
  if (!own_team(connection)) return out
  const all = (await slots(connection!)).slice(1)
  for (let n = 0; n < all.length; n++) {
    const slot = all[n], i = n + 2
    let previous: any = null
    if (manager) {
      try {
        const state = await configuration_call('status', reader_body(slot.source, { actor: ctx['employee_uuid'] }))
        const kept = isDict(state.previous) ? state.previous : {}
        const fingerprint = String(kept.revision || ''), saved = kept.saved_at
        if (kept.configured && REVISION.test(fingerprint)) {
          previous = { fingerprint: fingerprint.slice(0, 8), kind: 'own', saved_at: savedAt(saved) }
        }
      } catch (e) {
        if (!(e instanceof MetaError)) throw e
        previous = null
      }
    }
    out.push({ id: String(slot.id), label: `Token ${i}`, fingerprint: slot.revision.slice(0, 8), previous, can_restore: Boolean(previous), can_configure: manager, can_remove: manager })
  }
  return out
}

async function getToken(uuid: string): Promise<CampaignToken> {
  return (await currentDb().query<CampaignToken>('SELECT * FROM crm_domain_campaigntoken WHERE uuid = $1', [uuid])).rows[0]
}

/** challenge / rotate / restore / reconcile / remove on one extra token (ADR-0124). Caller holds the lock. */
export async function extra_action(action: string, connection: CampaignConnection, extra: CampaignToken, actor: string, envelope: unknown = null): Promise<any> {
  const slot = (await slot_for(connection, extra))!
  if (action === 'challenge') {
    const result = await configuration_call('challenge', reader_body(slot.source, { actor, accounts: [] }))
    return { ...result, actor, source: slot.source, token: String(extra.uuid) }
  }
  if (action === 'remove') {
    const result = await remove_extra(connection, slot, actor)
    return { configured: true, removed: true, source: 'own', accounts: result }
  }
  const before = slot.revision
  let result: any, listing: any, audit: string | null
  if (action === 'rotate') {
    result = await configuration_call('rotate', reader_body(slot.source, { actor, envelope, accounts: [] }))
    listing = result.accounts; audit = 'facebook_token_rotated'
  } else if (action === 'restore') {
    result = await configuration_call('restore', reader_body(slot.source, { actor, accounts: [] }))
    listing = result.accounts; audit = 'facebook_token_restored'
  } else { // reconcile
    result = await configuration_call('status', reader_body(slot.source, { actor }))
    const client = new MetaClient(null, null, slot.source, result.revision)
    await client.verify_read_only()
    listing = await list(client.pages('me/adaccounts', { fields: 'id,name,currency,timezone_name' })); audit = null
  }
  if ((Object.hasOwn(result, 'source') ? result.source : 'legacy') !== slot.source || !REVISION.test(result.revision === undefined ? '' : String(result.revision))) {
    throw new MetaError('invalid_data')
  }
  const revision: string = result.revision
  if (revision !== before) {
    await currentDb().query('UPDATE crm_domain_campaigntoken SET source_revision = $2 WHERE uuid = $1', [extra.uuid, revision])
    await bump(connection, actor, audit || 'facebook_token_revision', { token: String(extra.uuid), revision: before.slice(0, 8) },
      { token: String(extra.uuid), source: slot.source, revision: revision.slice(0, 8) })
  } else if (audit) {
    await createAudit({ actor_uuid: actor, action: audit, kind: 'facebook', object_uuid: connection.uuid,
      before: { token: String(extra.uuid), revision: before.slice(0, 8) }, after: { token: String(extra.uuid), revision: revision.slice(0, 8) } })
  }
  await refresh(connection)
  Object.assign(extra, await getToken(extra.uuid))
  const synced = await mirror(connection, listing, actor, { slot: await slot_for(connection, extra) })
  const merged = await drop_duplicate(connection, actor, extra.uuid)
  return {
    configured: true, revision, source: 'own', accounts: synced,
    ...(action === 'restore' ? { restored: true } : {}),
    ...(merged ? { merged_into: merged, detail: `Token này đã có ở ${merged}; đã gộp vào ${merged}.` } : {}),
  }
}

/** ADR-0124: "+ Thêm token": a new reader source for the Team. The same token twice is refused. */
export async function add_token(connection: CampaignConnection, source: string, actor: string, envelope: unknown): Promise<any> {
  if ((await tokens_of(connection)).length + 1 >= MAX_TOKENS) throw validationError(`Mỗi Team tối đa ${MAX_TOKENS} token.`)
  const result = await configuration_call('rotate', reader_body(source, { actor, envelope, accounts: [] }))
  if ((Object.hasOwn(result, 'source') ? result.source : 'legacy') !== source) throw new MetaError('invalid_data')
  const revision: string = result.revision
  const twin = await duplicate_of(connection, revision)
  let shared = false
  if (twin === null) {
    try {
      shared = (await configuration_call('status', { actor })).revision === revision
    } catch (e) {
      if (!(e instanceof MetaError)) throw e
      shared = false
    }
  }
  if (twin !== null || shared) {
    await configuration_call('remove', { actor, source })
    throw validationError(shared ? 'Token này là token chung của công ty; không thêm vào Team.' : `Token này đã có ở ${await label(connection, twin!.token)}.`)
  }
  const token = (await currentDb().query<CampaignToken>(`INSERT INTO crm_domain_campaigntoken (uuid, source_id, source_revision, listed, created_at, created_by, connection_id)
    VALUES ($1, $2, $3, NULL, $4, $5, $6) RETURNING *`, [randomUUID(), source, revision, now(), actor, connection.uuid])).rows[0]
  await bump(connection, actor, 'facebook_token_added', {}, { token: String(token.uuid), source, revision: revision.slice(0, 8) })
  await refresh(connection)
  const synced = await mirror(connection, result.accounts, actor, { slot: await slot_for(connection, token) })
  return { configured: true, revision, source: 'own', token: String(token.uuid), accounts: synced }
}

/** `class FacebookConfigurationView(CampaignView)`: CampaignView.initial and its Cache-Control from campaigns.ts. */
const campaign_initial = (request: Ctx): void => campaignViewInitial(request, 'FacebookConfigurationView')

const SHAPES: Record<string, string[][]> = {
  challenge: [['team', 'action'], ['team', 'action', 'mode'], ['team', 'action', 'token']],
  rotate: [['team', 'action', 'envelope'], ['team', 'action', 'envelope', 'source']],
  reconcile: [['team', 'action'], ['team', 'action', 'token']], remove: [['team', 'action'], ['team', 'action', 'token']],
  restore: [['team', 'action'], ['team', 'action', 'token']],
}
const sameKeys = (keys: string[], shape: string[]) => keys.length === shape.length && shape.every(k => keys.includes(k))

export const FacebookConfigurationView = defineView({
  async get(request: Ctx) {
    campaign_initial(request)
    const team = await allowed_team(request.auth, request.query.team ?? null)
    const connection = (await currentDb().query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE team_uuid = $1 LIMIT 1', [team])).rows[0] ?? null
    const [can_rotate, can_create] = await permissions(request.auth, team, connection)
    const source = connection === null ? null : (connection.source_id === 'legacy' ? 'shared' : 'own')
    const shared = source === 'shared'
      ? Number((await currentDb().query<{ n: number }>(`SELECT count(*)::int AS n FROM crm_domain_campaignconnection WHERE source_id = 'legacy'`)).rows[0].n)
      : source ? 1 : 0
    const manager = await _manager(request.auth, team)
    const tokens = await extra_tokens(request.auth, connection, manager)
    return {
      can_configure: can_rotate, can_create, source, shared_teams: shared,
      ...(await previous_token(request.auth, connection, can_rotate, can_create)),
      // ADR-0124: Token 2…N; Token 1 is the fields above.
      tokens, max_tokens: MAX_TOKENS,
      can_add: manager && own_team(connection) && tokens.length + 1 < MAX_TOKENS,
    }
  },

  async post(request: Ctx) {
    campaign_initial(request)
    const data = request.data as Record<string, any>
    const team = await allowed_team(request.auth, data['team'] ?? null)
    const action = data['action']
    // ADR-0124: `token` addresses Token 2…N; `mode: add` starts a new one.
    if (typeof action !== 'string' || !Object.hasOwn(SHAPES, action) || !SHAPES[action].some(s => sameKeys(Object.keys(data), s))) {
      throw validationError('Chỉ nhận yêu cầu cấu hình đã mã hóa.')
    }
    let mode = Object.hasOwn(data, 'mode') ? data['mode'] : 'rotate'
    if (!['rotate', 'create', 'add'].includes(mode)) throw validationError('Chế độ cấu hình không hợp lệ.')
    const token_id = Object.hasOwn(data, 'token') ? data['token'] : null
    if ('token' in data && (typeof token_id !== 'string' || !/^[0-9a-f-]{36}$/.test(token_id))) throw validationError('Token không hợp lệ.')
    let envelope: any = null
    if (action === 'rotate') {
      envelope = data['envelope']
      const limits: Record<string, number> = { nonce: 64, key: 1024, iv: 24, ciphertext: 24000 }
      if (!isDict(envelope) || !sameKeys(Object.keys(envelope), Object.keys(limits)) || Object.entries(limits).some(([k, n]) =>
        typeof envelope[k] !== 'string' || !(Array.from(envelope[k] as string).length >= 1 && Array.from(envelope[k] as string).length <= n)
        || !/^[A-Za-z0-9_+/=-]+$/.test(envelope[k]))) {
        throw validationError('Yêu cầu mã hóa không hợp lệ.')
      }
    }
    const actor: string = request.auth['employee_uuid']
    try {
      return await atomic(async () => {
        const db = currentDb()
        await db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT (id) DO NOTHING')
        await db.query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
        let connection: CampaignConnection | null = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE team_uuid = $1 LIMIT 1 FOR UPDATE', [team])).rows[0] ?? null
        const [can_rotate, can_create] = await permissions(request.auth, team, connection)
        const current = connection ? connection.source_id : null
        // ADR-0124: further tokens only for the Team's CEO/Leader, only on a Team with its own Token 1.
        const manager = (await _manager(request.auth, team)) && own_team(connection)
        if (token_id !== null) {
          const extra = manager ? (await db.query<CampaignToken>('SELECT * FROM crm_domain_campaigntoken WHERE connection_id = $1 AND uuid = $2 LIMIT 1 FOR UPDATE', [connection!.uuid, token_id])).rows[0] ?? null : null
          if (extra === null) throw permissionDenied('Không có quyền với token này.')
          return await extra_action(action, connection!, extra, actor)
        }
        if (action === 'challenge' && mode === 'add') {
          if (!manager) throw permissionDenied('Thêm token cần token riêng của Team và quyền CEO hoặc Leader của Team.')
          if ((await tokens_of(connection!)).length + 1 >= MAX_TOKENS) throw validationError(`Mỗi Team tối đa ${MAX_TOKENS} token.`)
          const source = await new_source()
          const result = await configuration_call('challenge', reader_body(source, { actor, accounts: [] }))
          return { ...result, actor, source }
        }
        if (action === 'rotate' && own_team(connection) && (Object.hasOwn(data, 'source') ? data['source'] : current) !== current) {
          const source = data['source']
          const extra = (await db.query<CampaignToken>('SELECT * FROM crm_domain_campaigntoken WHERE connection_id = $1 AND source_id = $2 LIMIT 1 FOR UPDATE', [connection!.uuid, typeof source === 'string' ? source : JSON.stringify(source)])).rows[0] ?? null
          if (!manager) throw permissionDenied('Không có quyền cấu hình nguồn của Team này.')
          if (extra !== null) return await extra_action('rotate', connection!, extra, actor, envelope)
          if (!(await unused_source(source))) throw validationError('Nguồn không hợp lệ.')
          return await add_token(connection!, source, actor, envelope)
        }
        if (action === 'remove' && own_team(connection) && (await tokens_of(connection!)).length) {
          if (!manager) throw permissionDenied('Chỉ xóa được token riêng của Team mình.')
          const result = await promote(connection!, actor)
          return { configured: true, removed: true, promoted: true, source: 'own', accounts: result }
        }
        let source: any
        if (action === 'challenge') {
          source = mode === 'create' ? 'team-' + randomBytes(6).toString('hex') : current
        } else if (action === 'rotate') {
          source = Object.hasOwn(data, 'source') ? data['source'] : current
          if (source !== current) {
            // A new Team source: a fresh id that no Team uses yet.
            if (!(await unused_source(source))) throw validationError('Nguồn không hợp lệ.')
            mode = 'create'
          }
        } else {
          source = current
        }
        if (action === 'remove') {
          // ADR-0080: drop the Team's own token; the Team returns to the shared source.
          if (source === null || source === 'legacy' || !can_rotate) throw permissionDenied('Chỉ xóa được token riêng của Team mình.')
          const revision = await back_to_shared(connection!, source, actor)
          return { configured: true, revision, source: 'shared', accounts: null }
        }
        if (action === 'restore') {
          // ADR-0088: switch to the token used right before the current one; the current one becomes the previous.
          if (source === null) throw permissionDenied('Không có quyền cấu hình nguồn của Team này.')
          const [kind, target] = await switch_target(connection!)
          if (kind === 'shared' && (await tokens_of(connection!)).length) {
            throw validationError('Team đang có nhiều token: xóa các token khác trước khi quay về token chung.')
          }
          if (kind === 'shared') {
            if (!can_rotate) throw permissionDenied('Không có quyền cấu hình nguồn của Team này.')
            const revision = await back_to_shared(connection!, source, actor, true)
            await createAudit({ actor_uuid: actor, action: 'facebook_source_restored', kind: 'facebook', object_uuid: connection!.uuid, before: { source }, after: { revision, source: 'legacy' } })
            return { configured: true, restored: true, revision, source: 'shared', accounts: null }
          }
          if (kind === 'own') {
            if (!can_create) throw permissionDenied('Không có quyền cấu hình nguồn của Team này.')
            const [revision, synced] = await back_to_own(connection!, target!, actor)
            await createAudit({ actor_uuid: actor, action: 'facebook_source_restored', kind: 'facebook', object_uuid: connection!.uuid, before: { source: 'legacy' }, after: { revision, source: target } })
            return { configured: true, restored: true, revision, source: 'own', accounts: synced }
          }
          if (!can_rotate) throw permissionDenied('Không có quyền cấu hình nguồn của Team này.')
          const accounts = source === 'legacy' ? await legacy_accounts() : []
          if (source === 'legacy' && !accounts.length) throw validationError('Chưa có tài khoản nguồn được cấp.')
          const before = connection!.source_revision
          const result = await configuration_call('restore', reader_body(source, { actor, accounts }))
          if ((Object.hasOwn(result, 'source') ? result.source : 'legacy') !== source) throw new MetaError('invalid_data')
          await adopt_revision(result.revision, actor, source)
          let synced: any = null, merged: string | null = null
          if (source !== 'legacy') {
            await refresh(connection!)
            synced = await mirror(connection!, result.accounts, actor)
            merged = await drop_duplicate(connection!, actor, null) // ADR-0124
          }
          await createAudit({ actor_uuid: actor, action: 'facebook_source_restored', kind: 'facebook', object_uuid: connection!.uuid, before: { revision: before }, after: { revision: result.revision, source } })
          return {
            configured: true, restored: true, revision: result.revision,
            source: source === 'legacy' ? 'shared' : 'own', accounts: synced,
            ...(merged ? { merged_into: merged } : {}),
          }
        }
        if (!(mode === 'create' ? can_create : can_rotate) || source === null) throw permissionDenied('Không có quyền cấu hình nguồn của Team này.')
        const accounts = source === 'legacy' ? await legacy_accounts() : []
        if (source === 'legacy' && !accounts.length) throw validationError('Chưa có tài khoản nguồn được cấp.')
        let result: any, listing: any
        if (action === 'challenge') {
          result = await configuration_call('challenge', reader_body(source, { actor, accounts }))
          return { ...result, actor, source }
        }
        if (action === 'rotate') {
          result = await configuration_call('rotate', reader_body(source, { actor, envelope, accounts }))
          if ((Object.hasOwn(result, 'source') ? result.source : 'legacy') !== source) throw new MetaError('invalid_data')
          listing = result.accounts
        } else {
          result = await configuration_call('status', reader_body(source, { actor }))
          const client = new MetaClient(null, null, source, result.revision)
          await client.verify_read_only()
          listing = await list(client.pages('me/adaccounts', { fields: 'id,name,currency,timezone_name' }))
          const ids = new Set(listing.filter(isDict).map((a: any) => a.id))
          if (source === 'legacy' && !accounts.every(a => ids.has(a))) throw new MetaError('permission')
        }
        if (mode === 'create') {
          // CampaignConnection(team_uuid=team, source_revision='') already has its uuid (pk) before saving.
          const fresh = connection === null
          connection = connection ?? { uuid: randomUUID(), team_uuid: team, revision: 1, updated_at: now() as any, source_id: 'legacy', source_revision: '', listed: null }
          const before = connection.source_id
          await drop_kept_own(connection, actor, source)
          connection.source_id = source
          connection.updated_at = now() as any
          if (fresh) {
            await db.query(`INSERT INTO crm_domain_campaignconnection (uuid, team_uuid, revision, updated_at, source_id, source_revision, listed) VALUES ($1, $2, $3, $4, $5, $6, NULL)`,
              [connection.uuid, connection.team_uuid, connection.revision, connection.updated_at, connection.source_id, connection.source_revision])
          } else {
            await db.query(`UPDATE crm_domain_campaignconnection SET team_uuid = $2, revision = $3, updated_at = $4, source_id = $5, source_revision = $6, listed = $7::jsonb WHERE uuid = $1`,
              [connection.uuid, connection.team_uuid, connection.revision, connection.updated_at, connection.source_id, connection.source_revision, connection.listed === null || connection.listed === undefined ? null : JSON.stringify(connection.listed)])
          }
          await createAudit({ actor_uuid: actor, action: 'facebook_source_created', kind: 'facebook', object_uuid: connection.uuid, before: { source: before }, after: { source } })
        } else if (action === 'rotate' && connection !== null) {
          // Marks that the Team's previous token is now the one the reader kept on this rotation.
          await createAudit({ actor_uuid: actor, action: 'facebook_source_rotated', kind: 'facebook', object_uuid: connection.uuid, before: { revision: connection.source_revision }, after: { source, revision: result.revision } })
        }
        await adopt_revision(result.revision, actor, source)
        let synced: any = null, merged: string | null = null
        if (source !== 'legacy') {
          await refresh(connection!)
          synced = await mirror(connection!, listing, actor)
          merged = await drop_duplicate(connection!, actor, null) // ADR-0124: Token 1 now equals a later box
        }
        return {
          configured: true, revision: result.revision,
          source: source === 'legacy' ? 'shared' : 'own', accounts: synced,
          ...(merged ? { merged_into: merged } : {}),
        }
      })
    } catch (error) {
      if (error instanceof MetaError) return respond(409, { detail: error.message, code: error.code })
      throw error
    }
  },
}, { authenticate: campaignAuthenticate })
