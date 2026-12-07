// Port of reader/cost_run.py.
// ADR-0078: one ads_read check and one account-metadata listing per scheduled CPQC run.
//
// The run lives only in this process memory. It is bound to the token revision,
// expires quickly and never stores Insights rows, cursors or the token itself.
// A restart, expiry or token change makes CRM begin a new run.
import { MetaError, clock, type MetaClient } from './meta.js'
import { is_dict, token_hex } from './py.js'

export const ACCOUNT_FIELDS = 'id,name,currency,timezone_name'
export const TTL_SECONDS = 1800
export const MAX_RUNS = 8
export const MAX_ACCOUNTS = 5000

export interface Run { revision: string; accounts: Record<string, Record<string, string>>; expires: number }
export const _RUNS = new Map<string, Run>()

/** Caller has just verified ads_read on this client. */
export async function begin(client: MetaClient, token: string, revision: string) {
  const accounts: Record<string, Record<string, string>> = {}
  const fields = ACCOUNT_FIELDS.split(',')
  for await (const row of client.pages('me/adaccounts', { fields: ACCOUNT_FIELDS })) {
    if (!is_dict(row) || fields.some(k => typeof row[k] !== 'string' || row[k].includes(token)) || !/^act_\p{Nd}{1,40}$/u.test(row.id)) {
      throw new MetaError('invalid_data')
    }
    if (Object.prototype.hasOwnProperty.call(accounts, row.id) || Object.keys(accounts).length >= MAX_ACCOUNTS) throw new MetaError('invalid_data')
    accounts[row.id] = Object.fromEntries(fields.map(k => [k, row[k]]))
  }
  const run_id = token_hex(16)
  const now = clock.monotonic()
  for (const [key, value] of [..._RUNS]) if (value.expires <= now) _RUNS.delete(key)
  while (_RUNS.size >= MAX_RUNS) {
    let oldest: string | null = null
    for (const [key, value] of _RUNS) if (oldest === null || value.expires < _RUNS.get(oldest)!.expires) oldest = key
    _RUNS.delete(oldest!)
  }
  _RUNS.set(run_id, { revision, accounts, expires: now + TTL_SECONDS })
  // ADR-0080: the same verified listing lets CRM add newly granted accounts of a
  // Team source without another request. Metadata only, never Insights.
  return { revision, run: run_id, accounts: Object.keys(accounts).length, listing: Object.values(accounts), expires_in: TTL_SECONDS, timing: client.metrics }
}

export function lookup(run_id: string, revision: string): Run {
  let run = _RUNS.get(run_id)
  if (run && run.expires <= clock.monotonic()) {
    _RUNS.delete(run_id)
    run = undefined
  }
  // CRM begins a new run; never fall back to an unverified read.
  if (!run || run.revision !== revision) throw new MetaError('run')
  return run
}
