// Port of reader/cost_group.py.
// One bounded CPQC read. Without a run: fresh authorization at both ends.
// With an ADR-0078 run: authorization at run start and again by CRM before publication.
import { MetaError, check_period, type MetaClient, type Params } from './meta.js'
import type { Run } from './cost_run.js'
import { dget, dumps, is_dict, truthy } from './py.js'

export const ACCOUNT_FIELDS = 'id,name,currency,timezone_name'
export const INSIGHT_FIELDS = 'account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency'
export const MAX_RESULT_BYTES = 7 * 1024 * 1024

const removeprefix = (s: string, prefix: string) => (s.startsWith(prefix) ? s.slice(prefix.length) : s)

export async function read_cost_group(
  client: MetaClient, query: Record<string, string>, params: Params, token: string, revision: string,
  revision_of: (token: string) => string, token_value: () => string, { run = null }: { run?: Run | null } = {},
) {
  const result: Record<string, unknown> = {}
  const deadline = client.deadline
  // Reserve time for the mandatory final permission request, including pacing.
  client.deadline = deadline - 70
  let size = 0

  const current = () => {
    if (revision_of(token_value()) !== revision) throw new MetaError('revision')
  }
  const clean = (row: unknown, fields: string): Record<string, string> => {
    if (!is_dict(row) || fields.split(',').some(k => typeof row[k] !== 'string' || row[k].includes(token))) throw new MetaError('invalid_data')
    return Object.fromEntries(fields.split(',').map(key => [key, row[key]]))
  }

  for (const account_id of query.accounts.split(',')) {
    try {
      current()
      // Do not carry the previous account's timezone to the metadata GET.
      client.account_timezone = null
      const listed = run ? run.accounts[account_id] ?? null : null
      // A run reuses its verified me/adaccounts listing; an account absent
      // from that listing keeps the original per-account metadata GET.
      const account = clean(truthy(listed) ? listed : await client.get(account_id, { fields: ACCOUNT_FIELDS }), ACCOUNT_FIELDS)
      if (removeprefix(account.id, 'act_') !== removeprefix(account_id, 'act_')) throw new MetaError('invalid_data')
      client.account_timezone = account.timezone_name
      check_period(params, client.account_timezone)
      const rows: Record<string, string>[] = []
      const cursors = new Set<string>()
      let pages = 0
      const page_params: Params = { ...params }
      for (;;) {
        current()
        const raw = await client.get(account_id + '/insights', page_params)
        if (!is_dict(raw) || !Array.isArray(raw.data)) throw new MetaError('invalid_data')
        const page = raw.data.map((row: unknown) => clean(row, INSIGHT_FIELDS))
        if (page.some((row: Record<string, string>) => row.account_id !== removeprefix(account_id, 'act_') || row.account_currency !== account.currency)) {
          throw new MetaError('invalid_data')
        }
        size += Buffer.byteLength(dumps(page))
        rows.push(...page)
        pages += 1
        if (rows.length > 100000 || size > MAX_RESULT_BYTES || pages > 10000) {
          // A group budget is not evidence of malformed source data.
          // Fail the group retryably so CRM falls back to single reads.
          throw new MetaError('timeout')
        }
        const paging = truthy(raw.paging) ? raw.paging : {}
        if (!is_dict(paging)) throw new MetaError('invalid_data')
        if (!truthy(paging.next)) break
        const cursor = dget(truthy(paging.cursors) ? paging.cursors : {}, 'after')
        if (typeof cursor !== 'string' || !/^[A-Za-z0-9_=+/.~-]{1,4096}$/.test(cursor) || cursor.includes(token) || cursors.has(cursor)) {
          throw new MetaError('invalid_data')
        }
        cursors.add(cursor)
        page_params.after = cursor
      }
      current()
      check_period(params, client.account_timezone)
      result[account_id] = { account, data: rows, pages }
    } catch (error) {
      // Malformed account data is isolated; never return its partial pages.
      // ADR-0080: a 403 on one account is isolated too. Token-wide loss of
      // ads_read is still caught by the final check (or by CRM before
      // publication inside a run). Deadline and source-wide errors invalidate the group.
      if (!(error instanceof MetaError) || !['invalid_data', 'permission'].includes(error.code)) throw error
      result[account_id] = { error: error.code }
    }
  }
  client.deadline = deadline
  client.account_timezone = null
  current()
  if (run === null) {
    await client.verify_read_only()
    current()
  }
  check_period(params)
  return { revision, accounts: result, timing: client.metrics, from: query.from, to: query.to, complete: true }
}
