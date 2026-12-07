// Port of reader/source_info.py.
// ADR-0080: describe the configured source for the connection screen.
//
// Returns who issued the token (Meta user or system user), the Developer App, the
// granted permissions and the ad accounts with their owning Business Manager.
// Never returns the token, a token fragment, a cursor or any other field.
import { MetaError, type MetaClient } from './meta.js'
import { is_dict, is_int, py_len } from './py.js'

export const ACCOUNT_FIELDS = 'id,name,account_status,currency,timezone_name,business{id,name}'
// A read-only token (ads_read only) may not see an account's owning Business Manager: Meta refuses
// the whole listing (error 100). The listing is then read again without it (19/11/2026).
export const BASIC_FIELDS = 'id,name,account_status,currency,timezone_name'
export const MAX_ACCOUNTS = 5000
export const MAX_BUSINESSES = 5

export function _pair(raw: unknown, token: string): { id: string; name: string } {
  if (!is_dict(raw) || typeof raw.id !== 'string' || !/^\p{Nd}{1,40}$/u.test(raw.id)
      || typeof raw.name !== 'string' || raw.name.includes(token) || py_len(raw.name) > 300) {
    throw new MetaError('invalid_data')
  }
  return { id: raw.id, name: raw.name }
}

export interface Account {
  id: string; name: string; currency: string; timezone_name: string; account_status: number | boolean
  business: { id: string; name: string } | null
}

/**
 * 'system_user' when the identity is listed among a Business Manager's system users,
 * 'user' when every owning BM was checked and it is not, null when it could not be checked.
 */
export async function _identity_kind(client: MetaClient, identity_id: string, accounts: Account[]): Promise<string | null> {
  const businesses = [...new Set(accounts.filter(a => a.business).map(a => a.business!.id))].sort().slice(0, MAX_BUSINESSES)
  if (!businesses.length) return null
  for (const business of businesses) {
    try {
      for await (const row of client.pages(business + '/system_users', { fields: 'id' })) {
        if (is_dict(row) && row.id === identity_id) return 'system_user'
      }
    } catch (error) {
      if (error instanceof MetaError && ['permission', 'invalid_data'].includes(error.code)) return null
      throw error
    }
  }
  return 'user'
}

/** Caller has just verified ads_read on this client (client.granted is set). */
export async function describe(client: MetaClient, token: string, revision: string, revision_of: (token: string) => string, token_value: () => string) {
  const identity: Record<string, unknown> = _pair(await client.get('me', { fields: 'id,name' }), token)
  const app = _pair(await client.get('app', { fields: 'id,name' }), token)
  let accounts: Account[]
  try {
    accounts = await _accounts(client, token, ACCOUNT_FIELDS)
  } catch (error) {
    if (!(error instanceof MetaError) || error.code !== 'invalid_data') throw error
    accounts = await _accounts(client, token, BASIC_FIELDS)
  }
  identity.kind = await _identity_kind(client, identity.id as string, accounts)
  if (revision_of(token_value()) !== revision) throw new MetaError('revision')
  const permissions = (client.granted ?? []).filter(p => typeof p === 'string' && /^[a-z_]{1,64}$/.test(p))
  return { revision, identity, app, permissions, accounts, timing: client.metrics }
}

export async function _accounts(client: MetaClient, token: string, fields: string): Promise<Account[]> {
  const accounts: Account[] = []
  const seen = new Set<string>()
  for await (const row of client.pages('me/adaccounts', { fields })) {
    if (!is_dict(row) || typeof row.id !== 'string' || !/^act_\p{Nd}{1,40}$/u.test(row.id)
        || seen.has(row.id) || typeof row.name !== 'string' || row.name.includes(token)
        || typeof row.currency !== 'string' || !is_int(row.account_status)
        || typeof row.timezone_name !== 'string' || row.timezone_name.includes(token)) {
      throw new MetaError('invalid_data')
    }
    const business = Object.prototype.hasOwnProperty.call(row, 'business') ? row.business : null
    seen.add(row.id)
    accounts.push({
      id: row.id, name: row.name, currency: row.currency, timezone_name: row.timezone_name,
      account_status: row.account_status,
      business: business !== null ? _pair(business, token) : null,
    })
    if (accounts.length > MAX_ACCOUNTS) throw new MetaError('invalid_data')
  }
  return accounts
}
