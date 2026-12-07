// crm_domain/source_accounts.py — ADR-0080 phase 2: ad accounts of a Team source follow the token's grants on Meta.
//
// Only a Team's own source (`team-…`) is mirrored. The shared `legacy` source keeps the CEO's explicit per-Team
// assignment, because one token there sees the accounts of every Team. Rows are never deleted: an account that
// lost its grant becomes unavailable and keeps its published history.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb } from '@mrerp/core'
import { createAudit, pyLen, validZone, writeLock } from '../../../core/src/extra/crm-facebook-helpers.js'
import type { CampaignAccount, CampaignConnection } from './models.js'
import type { Slot } from './facebook_tokens.js'

export const OPEN = ['collecting', 'ready', 'blocked', 'paused', 'waiting']

export interface ListedAccount { name: string; currency: string; timezone: string }

const isDict = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Return {account_id: {name, currency, timezone}} for well-formed rows only (insertion order kept). */
export function clean(rows: unknown): Map<string, ListedAccount> {
  const out = new Map<string, ListedAccount>()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!isDict(row)) continue
    const account_id = row.id, name = row.name
    const currency = row.currency, zone = row.timezone_name
    if (typeof account_id !== 'string' || !/^act_\p{Nd}{1,40}$/u.test(account_id)
      || typeof name !== 'string' || !(pyLen(name) > 0 && pyLen(name) <= 255)
      || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)
      || typeof zone !== 'string' || pyLen(zone) > 80) continue
    if (!validZone(zone)) continue
    out.set(account_id, { name, currency, timezone: zone })
    if (out.size > 1000) break
  }
  return out
}

/** WriteLock + CampaignConnection.objects.select_for_update().get(pk=connection_id) */
export async function _lock(connection_id: string): Promise<CampaignConnection> {
  await writeLock()
  const row = (await currentDb().query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1 FOR UPDATE', [connection_id])).rows[0]
  if (!row) throw new Error('CampaignConnection.DoesNotExist: CampaignConnection matching query does not exist.')
  return row
}

/** ADR-0124: keep the account ids of a token's last complete listing (Token 1 on the connection). */
export async function remember_listing(connection: CampaignConnection, slot: Slot, ids: Iterable<string>): Promise<void> {
  const sorted = [...ids].sort()
  slot.listed = sorted
  if (slot.token === null) {
    await currentDb().query('UPDATE crm_domain_campaignconnection SET listed = $2::jsonb WHERE uuid = $1', [connection.uuid, JSON.stringify(sorted)])
    connection.listed = sorted
  } else {
    await currentDb().query('UPDATE crm_domain_campaigntoken SET listed = $2::jsonb WHERE uuid = $1', [slot.token.uuid, JSON.stringify(sorted)])
    slot.token.listed = sorted
  }
}

/** ADR-0124: the accounts `slot` reads go to the first of `others` whose last listing has them; the rest stop
 * counting (rows and history stay). Caller holds the write lock. Returns [moved, retired]. */
export async function release(connection: CampaignConnection, slot: Slot, others: Slot[]): Promise<[number, number]> {
  const db = currentDb()
  let moved = 0, retired = 0
  const rows = (await db.query<CampaignAccount>(`SELECT * FROM crm_domain_campaignaccount WHERE connection_id = $1 AND ${slot.id === null ? 'token_id IS NULL' : 'token_id = $2'} FOR UPDATE`,
    slot.id === null ? [connection.uuid] : [connection.uuid, slot.id])).rows
  for (const account of rows) {
    const other = others.find(s => s.listed && s.listed.includes(account.account_id))
    if (other !== undefined) {
      account.token_id = other.id
      moved += 1
    } else {
      retired += account.available ? 1 : 0
      account.token_id = null
      account.available = false
    }
    await db.query('UPDATE crm_domain_campaignaccount SET token_id = $2, available = $3 WHERE uuid = $1', [account.uuid, account.token_id, account.available])
  }
  return [moved, retired]
}

export interface MirrorResult { added: number; removed: number; kept: number; moved?: number }

/** Caller holds the write lock. Returns counts; never touches `legacy`.
 *
 * ADR-0124: `slot` is the token that produced the listing (default Token 1). An account another token of the
 * Team already reads stays with that token (the token added first keeps it, as POS shops do). An account the
 * listing misses moves to another token whose last listing has it, and stops counting only if none has. */
export async function mirror(connection: CampaignConnection, rows: unknown, actor: string | null, { mark_missing = true, slot = null }: { mark_missing?: boolean; slot?: Slot | null } = {}): Promise<MirrorResult> {
  if (connection.source_id === 'legacy') return { added: 0, removed: 0, kept: 0 }
  const db = currentDb()
  const { first_slot, slots } = await import('./facebook_tokens.js')
  slot = slot ?? first_slot(connection)
  const listed = clean(rows)
  // Only a complete, fully parsed listing may retire accounts: an older reader
  // without `timezone_name` or a partial listing must never empty the Team.
  const complete = listed.size > 0 && Array.isArray(rows) && listed.size === rows.length
  if (complete) await remember_listing(connection, slot, listed.keys())
  const team = new Map<string | null, Slot>()
  for (const s of await slots(connection)) team.set(s.id, s)
  team.set(slot.id, slot)
  const existing = new Map<string, CampaignAccount>()
  for (const a of (await db.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE connection_id = $1 FOR UPDATE', [connection.uuid])).rows) existing.set(a.account_id, a)
  let added = 0, kept = 0, removed = 0, moved = 0
  for (const [account_id, data] of listed) {
    const current = existing.get(account_id)
    if (current === undefined) {
      await db.query(`INSERT INTO crm_domain_campaignaccount (uuid, account_id, name, currency, timezone, available, connection_id, token_id)
        VALUES ($1, $2, $3, $4, $5, true, $6, $7)`, [randomUUID(), account_id, data.name, data.currency, data.timezone, connection.uuid, slot.id])
      added += 1
      continue
    }
    if ((current.token_id ?? null) !== slot.id) {
      const owner = team.get(current.token_id ?? null)
      if (owner !== undefined && ((owner.listed ?? []).includes(account_id) || (owner.listed === null && current.available))) {
        continue // another token of the Team reads it already
      }
      moved += 1
    }
    const changed = current.currency !== data.currency || current.timezone !== data.timezone
    if (changed && (await db.query('SELECT 1 FROM crm_domain_campaigncoverage WHERE account_id = $1 LIMIT 1', [current.uuid])).rows.length) {
      // Published days were converted with the old currency/timezone: keep them, stop new reads.
      await db.query('UPDATE crm_domain_campaignaccount SET available = false, token_id = $2 WHERE uuid = $1', [current.uuid, slot.id])
      kept += 1
      continue
    }
    await db.query('UPDATE crm_domain_campaignaccount SET available = true, token_id = $2, name = $3, currency = $4, timezone = $5 WHERE uuid = $1',
      [current.uuid, slot.id, data.name, data.currency, data.timezone])
  }
  const open_collection = (await db.query('SELECT 1 FROM crm_domain_campaigncollection WHERE connection_id = $1 AND status = ANY($2::text[]) LIMIT 1', [connection.uuid, OPEN])).rows.length > 0
  if (mark_missing && complete && !open_collection) {
    const others = [...team.values()].filter(s => s.id !== slot!.id)
    for (const account of existing.values()) {
      if ((account.token_id ?? null) !== slot.id || listed.has(account.account_id) || !account.available) continue
      const other = others.find(s => s.listed && s.listed.includes(account.account_id))
      if (other !== undefined) {
        await db.query('UPDATE crm_domain_campaignaccount SET token_id = $2 WHERE uuid = $1', [account.uuid, other.id])
        moved += 1
      } else {
        removed += (await db.query('UPDATE crm_domain_campaignaccount SET available = false WHERE uuid = $1', [account.uuid])).rowCount
      }
    }
  }
  const result: MirrorResult = { added, removed, kept }
  if (moved) result.moved = moved
  if (added || removed || kept || moved) {
    const after = slot.token === null ? result : { ...result, token: String(slot.token.uuid) }
    await createAudit({ actor_uuid: actor as string, action: 'campaign.source_accounts', kind: 'campaign', object_uuid: connection.uuid, before: {}, after })
  }
  // ADR-0097: accounts the token now reads join this month's CPQC rule at its own rate.
  const { extend_policy } = await import('./cpqc_auto.js')
  await extend_policy(connection, actor)
  // ADR-0108: a Team with its own source gets a read schedule without hand setup (no rule needed).
  const { ensure } = await import('./team_cost_setup.js')
  await ensure(connection, actor)
  return result
}

/** Add newly granted accounts seen by a verified cost run (never removes). */
export async function add_listed_accounts(connection_id: string, revision: string, rows: unknown): Promise<number> {
  return atomic(async () => {
    const db = currentDb()
    const connection = await _lock(connection_id)
    if (connection.source_id === 'legacy') return 0
    const { slots } = await import('./facebook_tokens.js')
    // ADR-0124: the token whose verified run saw the accounts reads them.
    const slot = (await slots(connection)).find(s => s.revision && s.revision === revision)
    if (slot === undefined) return 0
    const known = new Set((await db.query<{ account_id: string }>('SELECT account_id FROM crm_domain_campaignaccount WHERE connection_id = $1', [connection.uuid])).rows.map(r => r.account_id))
    const fresh = [...clean(rows)].filter(([k]) => !known.has(k))
    for (const [account_id, data] of fresh) {
      await db.query(`INSERT INTO crm_domain_campaignaccount (uuid, account_id, name, currency, timezone, available, connection_id, token_id)
        VALUES ($1, $2, $3, $4, $5, true, $6, $7)`, [randomUUID(), account_id, data.name, data.currency, data.timezone, connection.uuid, slot.id])
    }
    if (fresh.length) {
      const actor = (await db.query<{ actor_uuid: string }>('SELECT actor_uuid FROM crm_domain_campaignschedule WHERE connection_id = $1 ORDER BY connection_id LIMIT 1', [connection.uuid])).rows[0]?.actor_uuid
      if (actor) {
        await createAudit({ actor_uuid: actor, action: 'campaign.source_accounts', kind: 'campaign', object_uuid: connection.uuid, before: {}, after: { added: fresh.length, removed: 0, kept: 0 } })
        const { extend_policy } = await import('./cpqc_auto.js')
        await extend_policy(connection, actor) // ADR-0097
      }
    }
    return fresh.length
  })
}
