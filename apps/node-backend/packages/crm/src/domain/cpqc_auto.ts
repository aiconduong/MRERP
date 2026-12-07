// crm_domain/cpqc_auto.py — ADR-0097: a Team's Facebook accounts newly read by its source join the month's CPQC rule.
//
// User 19/11/2026: changing the token must not leave new accounts out of CPQC. The rate is never guessed: it is
// the rate already entered in the CRM rule for that currency (by the Leader or CEO). When the rule has no single
// rate for the currency, nothing is added and the source panel lists the accounts still outside the rule.
//
// Google entries (10-digit customer ids, ADR-0096) are copied unchanged; nothing is removed.
import { randomUUID } from 'node:crypto'
import { currentDb, localDate, now } from '@mrerp/core'
import { createAudit } from '../../../core/src/extra/crm-facebook-helpers.js'
import type { CampaignAccount, CampaignConnection, CpqcPolicy } from './models.js'

export const NOTE = 'Tự thêm {n} tài khoản Facebook mới của nguồn Team, cùng chế độ và tỷ giá đang có (ADR-0097).'

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))

/** The committed rule the reports use for `day` (latest commit wins), or null. */
export async function current_policy(team: string, day: string | null = null): Promise<CpqcPolicy | null> {
  day = day ?? localDate(now())
  return (await currentDb().query<CpqcPolicy>(`SELECT * FROM crm_domain_cpqcpolicy WHERE team_uuid = $1 AND committed_at IS NOT NULL
    AND date_from <= $2 AND date_to >= $2 ORDER BY committed_at DESC, uuid DESC LIMIT 1`, [team, iso(day)])).rows[0] ?? null
}

/** Available Facebook accounts of the source that the rule does not count. */
export async function outside(connection: CampaignConnection, policy: CpqcPolicy | null): Promise<CampaignAccount[]> {
  const counted = new Set((policy ? (policy.rules?.accounts ?? []) : []).map((a: any) => a['account_id']))
  const rows = (await currentDb().query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE connection_id = $1 AND available ORDER BY name', [connection.uuid])).rows
  return rows.filter(a => a.account_id.startsWith('act_') && !counted.has(a.account_id))
}

export function rate_for(policy: CpqcPolicy, currency: string): unknown {
  if (currency === 'VND') return '1'
  const rates = new Set<unknown>()
  for (const a of policy.rules?.accounts ?? []) {
    if (a?.currency === currency && String(a?.account_id ?? '').startsWith('act_')) rates.add(a['rate'])
  }
  return rates.size === 1 ? [...rates][0] : null
}

/** month_bounds(day): first and last day of the month of `day`. */
function month_bounds(day: string): [string, string] {
  const y = +day.slice(0, 4), m = +day.slice(5, 7)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return [`${day.slice(0, 7)}-01`, `${day.slice(0, 7)}-${String(last).padStart(2, '0')}`]
}

/** Python s[-2000:] by code points. */
const tail = (s: string, n: number) => { const a = Array.from(s); return a.slice(Math.max(0, a.length - n)).join('') }

/** Caller holds the write lock and the connection row. Returns the names added (possibly empty). */
export async function extend_policy(connection: CampaignConnection, actor: string | null): Promise<string[]> {
  if (connection.source_id === 'legacy' || !actor) return []
  const db = currentDb()
  let policy = await current_policy(connection.team_uuid)
  const today = localDate(now())
  if (policy === null) {
    // ADR-0108: next month the report carries the latest earlier rule forward; new accounts join it too.
    policy = (await db.query<CpqcPolicy>(`SELECT * FROM crm_domain_cpqcpolicy WHERE team_uuid = $1 AND committed_at IS NOT NULL AND date_to < $2
      ORDER BY date_to DESC, committed_at DESC, uuid DESC LIMIT 1`, [connection.team_uuid, today])).rows[0] ?? null
    if (policy === null) return [] // no rule: the report's default (VIT campaigns × month rate) already counts every account
  }
  const added: [CampaignAccount, unknown][] = []
  for (const account of await outside(connection, policy)) {
    const rate = rate_for(policy, account.currency)
    if (rate !== null) added.push([account, rate])
  }
  if (!added.length) return []
  const { sources } = await import('./cpqc.js')
  const { record_publication } = await import('./report_publication.js')
  const rules = { ...policy.rules, accounts: [...policy.rules['accounts'], ...added.map(([a, rate]) => ({ account_id: a.account_id, currency: a.currency, rate }))] }
  const evidence = tail(policy.evidence.trim() + '\n' + NOTE.replace('{n}', String(added.length)), 2000)
  const at = now()
  let first = iso(policy.date_from), last = iso(policy.date_to)
  if (last < today) [first, last] = month_bounds(today)
  const baseline = (await sources(String(connection.team_uuid), first, last))[3]
  const extended = (await db.query<CpqcPolicy>(`INSERT INTO crm_domain_cpqcpolicy (uuid, team_uuid, actor_uuid, date_from, date_to, rules, evidence,
      inventory_complete, baseline, preview, created_at, committed_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10::jsonb, $11, $12) RETURNING *`,
  [randomUUID(), connection.team_uuid, actor, first, last, JSON.stringify(rules), evidence, policy.inventory_complete, baseline,
    JSON.stringify({ auto_from: String(policy.uuid), added: added.map(([a]) => a.account_id) }), now(), at])).rows[0]
  await record_publication('policy', extended.uuid, first, last)
  await createAudit({
    actor_uuid: actor, action: 'cpqc.policy.auto_extend', kind: 'cpqc', object_uuid: extended.uuid,
    before: { policy_uuid: String(policy.uuid) },
    after: { policy_uuid: String(extended.uuid), accounts: added.map(([a]) => a.account_id) },
  })
  return added.map(([a]) => a.name)
}
