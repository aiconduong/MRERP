// Port of crm_domain/google_cost.py.
// ADR-0096: CPQC of the GG unit from the Team's Google Ads reads (never calls Google).
//
// Same output shape as cpqc.converted() so the existing report, product table and summaries work
// unchanged. Rules mirror Facebook:
// - owner = the employee whose code starts the campaign name (cpqc's `recognizable`, historical codes
//   included); no unique owner -> "Chưa phân bổ";
// - `vit_only` keeps only `CODE - VIT - …` campaigns; a `selected` policy lists Facebook campaigns only,
//   so Google spend is left out and the report says so;
// - amount = cost_micros / 1e6 × the GG unit's box of that month for the account's currency: USD/VND for USD
//   accounts, 1 for VND, PhP/VND for PHP (the corner of the MKT summary, user 20/11/2026). It never comes from
//   the FB unit or from another Team;
// - the campaign mode comes from the Team's own CPQC rule; without one, VIT only (the accounting default);
// - a day counts as observed only when an `ok` read covered it; otherwise its cost is missing, not 0.
//
// Node shapes: converted() returns [result, issues, signature, traces] where result and traces are Maps keyed by
// cell_key(employee, day) = "<employee>|<YYYY-MM-DD>" (as manual_ad_cost.cell_key); by_code is a Map keyed by
// "<code>|<YYYY-MM-DD>" with PyDecimal values.
import { currentDb } from '@mrerp/core'
import { pyDiv, sha256hex } from '../../../core/src/extra/crm-cpqc-py.js'
import { pyDumps, pyIsoUtc, pyStrUtc } from '../../../core/src/extra/crm-facebook-helpers.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pySplit, pyStrip } from '../../../core/src/extra/crm-sales-py.js'
import { pyStr, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { CLOSED_STATUSES } from './google_sync.js'
import type { CpqcPolicy, GoogleAdsAccount, GoogleAdsCampaignDay } from './models.js'
import { type Catalog, type ProductRow, lookup, resolve_campaign } from './product_mapping.js'
import { dates } from './sheet_metrics.js'

export const MICROS = PyDecimal.of(1_000_000)
/** owner(): the campaign's code belongs to another Team's person. */
export const OTHER_TEAM: { readonly other_team: true } = Object.freeze({ other_team: true as const })

/** Same key as manual_ad_cost.cell_key. */
export const cell_key = (employee: string, day: string) => `${employee}|${day}`

const cpqc = () => import('./cpqc.js')
const ads_code_fix = () => import('./ads_code_fix.js')

/** Readable client accounts of the Team's MCC, plus any that still have read history. */
export async function team_accounts(team: unknown): Promise<GoogleAdsAccount[]> {
  return (await currentDb().query<GoogleAdsAccount>(`SELECT a.* FROM crm_domain_googleadsaccount a
    JOIN crm_domain_googleadsconnection c ON c.uuid = a.connection_id
    WHERE c.team_uuid = $1 AND NOT a.manager
      AND (a.available OR EXISTS (SELECT 1 FROM crm_domain_googleadssync s WHERE s.account_id = a.uuid AND s.state = 'ok'))
    ORDER BY a.name, a.customer_id`, [String(team)])).rows
}

export async function team_policies(team: unknown, start: string, end: string): Promise<CpqcPolicy[]> {
  const db = currentDb()
  const policies = (await db.query<CpqcPolicy>(`SELECT * FROM crm_domain_cpqcpolicy WHERE team_uuid = $1 AND committed_at IS NOT NULL
    AND date_from <= $3 AND date_to >= $2 ORDER BY committed_at, uuid`, [String(team), start, end])).rows
  const previous = (await db.query<CpqcPolicy>(`SELECT * FROM crm_domain_cpqcpolicy WHERE team_uuid = $1 AND committed_at IS NOT NULL
    AND date_to < $2 ORDER BY date_to DESC, committed_at DESC, uuid DESC LIMIT 1`, [String(team), start])).rows[0]
  return [...(previous ? [previous] : []), ...policies]
}

/** The code a campaign name starts with ('DONGNT - VIT - …' -> 'DONGNT'); '' when the name breaks the rule. */
export function unknown_code(name: unknown): string {
  const parts = (pyTruthy(name) ? pyStr(name) : '').split('-').map(pyStrip)
  const code = parts.length ? parts[0].toUpperCase() : ''
  // Prod 01/12/2026: Vietnamese capitals (ĐAIGG) are codes too; \w is Unicode letters, digits and '_'.
  return parts.length >= 2 && /^[\p{L}\p{N}_]{2,20}$/u.test(code) ? code : ''
}

const normCode = (code: unknown) => pySplit(pyStr(code).toUpperCase()).join(' ')

export type Owner = (name: string) => Promise<any>

/** The Team's people with every Ads code they own (ERP code, history, CRM code table), and everyone readable. */
export async function owner_references(ctx: any, team: unknown): Promise<{ people: any[]; refs: any[] }> {
  const { source_references } = await import('./campaign_identity.js')
  // Plan approved 20/11/2026: people who left keep the costs of the days they ran (codes are never reissued).
  const people: any[] = [...(Object.hasOwn(ctx, 'performance_employees') ? ctx.performance_employees : (ctx.employees ?? [])), ...(ctx.former_employees ?? [])]
  const refs = people.filter(e => pyStr(e.team_uuid ?? null) === String(team) && pyTruthy(e.code))
  const by_uuid = new Map(refs.map(e => [pyStr(e.uuid), e]))
  // User 20/11/2026: Ads codes on campaign names (TULT, DONGNT…) are mapped to the Team's people in CRM.
  const aliases = (await currentDb().query<{ code: string; team_uuid: string; employee_uuid: string }>(
    'SELECT code, team_uuid, employee_uuid FROM crm_domain_adscodealias')).rows
  return { people, refs: [...(await source_references(refs)), ...aliases
    .filter(a => String(a.team_uuid) === String(team) && by_uuid.has(String(a.employee_uuid)))
    .map(a => ({ ...by_uuid.get(String(a.employee_uuid)), code: a.code }))] }
}

/** Name -> employee resolver with the same code rule (and historical codes) as Facebook campaigns. */
export async function owners(ctx: any, team: unknown): Promise<Owner> {
  const { recognizable } = await import('./campaigns.js')
  const { canonical_name } = await ads_code_fix()
  const { people, refs } = await owner_references(ctx, team)
  // ERP codes (MRE…) of another Team's person: those campaigns are not this Team's (left out entirely).
  // User 26/11/2026: another Team's Ads code table no longer counts here (each Team has its own; GIANG in
  // Malaysia never hides Trend's GIANG campaigns).
  const here = new Set(people.filter(e => pyStr(e.team_uuid ?? null) === String(team)).map(e => pyStr(e.uuid))) // ADR-0168: in two Teams, this one too
  const elsewhere = new Set(people.filter(e => pyTruthy(e.code) && !here.has(pyStr(e.uuid))).map(e => normCode(e.code)))
  const cache = new Map<string, any>()

  return async (name: string) => {
    name = await canonical_name(team, name) as string // ADR-0118: a fixed typo reads as the right code
    const k = name === null || name === undefined ? '\u0000None' : String(name)
    if (!cache.has(k)) {
      const found = await recognizable(pyTruthy(name) ? name : '', refs)
      if (found && pyStr(found.team_uuid ?? null) === String(team)) cache.set(k, found)
      else cache.set(k, elsewhere.has(unknown_code(name)) ? OTHER_TEAM : null)
    }
    return cache.get(k)
  }
}

export async function signature(team: unknown, start: string, end: string, accounts: GoogleAdsAccount[]): Promise<string> {
  const syncs = (await currentDb().query<{ id: number; finished_at: string }>(`SELECT id, finished_at FROM crm_domain_googleadssync
    WHERE account_id = ANY($1::uuid[]) AND state = 'ok' AND date_from <= $3 AND date_to >= $2 ORDER BY id`,
  [accounts.map(a => a.uuid), start, end])).rows.map(s => [s.id, pyStrUtc(s.finished_at)])
  const basis = [String(team), start, end, accounts.map(a => [String(a.uuid), a.customer_id, a.currency]), syncs]
  return sha256hex(pyDumps(basis))
}

const byCodePoint = (a: string, b: string) => {
  const x = Array.from(a), y = Array.from(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!
    if (d) return d
  }
  return x.length - y.length
}

export interface ConvertedOptions {
  include_traces?: boolean
  nonzero_only?: boolean
  account_uuid?: string | null
  include_unassigned?: boolean
  /** Receives the unassigned cost per (Ads code, day), keyed "<code>|<day>"; '' = a name without a code. */
  by_code?: Map<string, PyDecimal> | null
}

export type CostCell = {
  ad_cost: string | null; cost_complete: boolean; cost_sources_complete: boolean; cost_window_complete: boolean
  policy_uuid: string | null; snapshots: unknown[]
}

/** converted(ctx, team, start, end, refs, include_traces=True, nonzero_only=False, account_uuid=None, include_unassigned=False, by_code=None) */
export async function converted(ctx: any, team: unknown, start: string, end: string, refs: any[],
  { include_traces = true, nonzero_only = false, account_uuid = null, include_unassigned = false, by_code = null }: ConvertedOptions = {},
): Promise<[Map<string, CostCell>, string[], string, Map<string, any[]>]> {
  const { UNASSIGNED, is_vit, policy_for } = await cpqc()
  const { canonical_name } = await ads_code_fix()
  const db = currentDb()
  start = String(start); end = String(end)
  let accounts = await team_accounts(team)
  if (account_uuid) accounts = accounts.filter(a => String(a.uuid) === account_uuid)
  const policies = await team_policies(team, start, end)
  const { rate_config } = await import('./sales_amount.js')
  const month_rates = new Map<string, Record<string, string>>()
  for (const m of new Set(dates(start, end).map(d => d.slice(0, 7)))) {
    const config = await rate_config(String(team), m, 'GG')
    month_rates.set(m, { ...config.rates }) // ADR-0108: every currency's box (MYR, THB…), not only USD/PHP
  }
  const ids = accounts.map(a => a.uuid)
  const covered = new Map<string, Set<string>>()
  for (const s of (await db.query<{ account_id: string; date_from: string; date_to: string }>(`SELECT account_id, date_from, date_to FROM crm_domain_googleadssync
    WHERE account_id = ANY($1::uuid[]) AND state = 'ok' AND date_from <= $3 AND date_to >= $2`, [ids, start, end])).rows) {
    const first = String(s.date_from), last = String(s.date_to)
    for (const day of dates(first > start ? first : start, last < end ? last : end)) {
      if (!covered.has(day)) covered.set(day, new Set())
      covered.get(day)!.add(String(s.account_id))
    }
  }
  const byUuid = new Map(accounts.map(a => [String(a.uuid), a]))
  const rows = new Map<string, (GoogleAdsCampaignDay & { account: GoogleAdsAccount })[]>()
  for (const row of (await db.query<GoogleAdsCampaignDay>(`SELECT * FROM crm_domain_googleadscampaignday
    WHERE account_id = ANY($1::uuid[]) AND date BETWEEN $2 AND $3 ORDER BY id`, [ids, start, end])).rows) {
    if (nonzero_only && !Number(row.cost_micros)) continue
    const day = String(row.date)
    if (!rows.has(day)) rows.set(day, [])
    rows.get(day)!.push({ ...row, account: byUuid.get(String(row.account_id))! })
  }
  const owner = await owners(ctx, team)
  const result = new Map<string, CostCell>(), issues = new Set<string>(), traces = new Map<string, any[]>()
  for (const day of dates(start, end)) {
    const policy = await policy_for(policies, day)
    const mode = policy ? policy.rules['mode'] : 'vit_only'
    const rates = month_rates.get(day.slice(0, 7))!
    const configs = new Map<string, { currency: string; rate: string }>()
    for (const a of accounts) if (Object.hasOwn(rates, a.currency)) configs.set(a.customer_id, { currency: a.currency, rate: rates[a.currency] })
    const sums = new Map<string, PyDecimal>(refs.map(e => [pyStr(e.uuid), PyDecimal.of('0')]))
    if (include_unassigned) sums.set(UNASSIGNED, PyDecimal.of('0'))
    const day_trace = new Map<string, any[]>([...sums.keys()].map(k => [k, []]))
    const seen = covered.get(day) ?? new Set<string>()
    const missing_rate = accounts.filter(a => !configs.has(a.customer_id))
    // User 21/11/2026: a closed (CANCELED) account can no longer be read, so it never makes a day incomplete;
    // what was read before it closed still counts below.
    const unobserved = accounts.filter(a => !seen.has(String(a.uuid)) && !(CLOSED_STATUSES as readonly string[]).includes(a.status))
    if (missing_rate.length) issues.add('Có tài khoản Google tính tiền bằng loại tiền chưa có tỷ giá; chi phí của tài khoản đó chưa được tính.')
    if (unobserved.length) issues.add('Chưa có lượt đọc Google thành công cho một số ngày; số liệu khối GG còn thiếu.')
    if (mode === 'selected') issues.add('Quy tắc CPQC đang chọn campaign Facebook; chi phí Google chưa được tính.')
    let complete = accounts.length > 0 && !missing_rate.length && !unobserved.length && mode !== 'selected'
    let observed = false
    for (const row of rows.get(day) ?? []) {
      const account = row.account
      const config = configs.get(account.customer_id)
      if (!seen.has(String(account.uuid)) || !config || config.currency !== row.currency) continue
      observed = true
      if (mode === 'selected') continue
      if (mode === 'vit_only' && !(await is_vit(row.name))) continue
      const person = await owner(row.name)
      if (person === OTHER_TEAM) continue
      const cost = BigInt(row.cost_micros)
      if (person && pyTruthy(person.left_on) && day > String(person.left_on) && cost) {
        issues.add(`Camp của người đã nghỉ (${pyStr(pyTruthy(person.name) ? person.name : (person.code ?? null))}) vẫn tiêu tiền sau ngày nghỉ.`)
      }
      const eid = person ? pyStr(person.uuid) : UNASSIGNED
      if (person === null && cost) complete = false
      if (!sums.has(eid)) continue
      const spend = pyDiv(PyDecimal.of(cost), MICROS, 50)
      const amount = spend.mul(PyDecimal.of(config.rate), 50)
      sums.set(eid, sums.get(eid)!.add(amount, 50))
      let codeOfName: string | null = null
      if (by_code !== null && by_code !== undefined && eid === UNASSIGNED && !amount.isZero()) {
        codeOfName = unknown_code(await canonical_name(team, row.name)) // ADR-0118
        const k = cell_key(codeOfName, day)
        by_code.set(k, (by_code.get(k) ?? PyDecimal.of('0')).add(amount, 50))
      }
      if (include_traces) { // unassigned rows too: the GG table shows them as "Chưa phân bổ"
        day_trace.get(eid)!.push({
          account_id: account.customer_id, campaign_id: row.campaign_id, name: row.name,
          spend: spend.toFixedPy(), currency: row.currency, rate: config.rate,
          amount: amount.toFixedPy(), snapshot: '', platform: 'google',
          fetched_at: pyIsoUtc(row.fetched_at), basis: 'code_prefix',
          website_leads: null, leads_available: false, cpa: null, lead_query: null,
          ...(eid === UNASSIGNED ? { unknown_code: codeOfName ?? unknown_code(await canonical_name(team, row.name)) } : {}),
        })
      }
    }
    observed = observed || accounts.some(a => seen.has(String(a.uuid)) && configs.has(a.customer_id))
    for (const [eid, amount] of sums) {
      result.set(cell_key(eid, day), {
        ad_cost: observed && (!amount.isZero() || complete) ? amount.toFixedPy() : null,
        cost_complete: complete, cost_sources_complete: complete, cost_window_complete: complete,
        policy_uuid: policy ? String(policy.uuid) : null, snapshots: [],
      })
      traces.set(cell_key(eid, day), day_trace.get(eid)!)
    }
  }
  if (!accounts.length) issues.add('Team chưa có tài khoản Google Ads đọc được.')
  return [result, [...issues].sort(byCodePoint), await signature(team, start, end, accounts), traces]
}

/** Google names use ' - ' between parts and products may contain '-': read the product part first. */
export function product_reference(name: unknown, catalog: Catalog | ProductRow[]): Record<string, any> {
  const parts = (pyTruthy(name) ? pyStr(name) : '').split(' - ').map(pyStrip)
  if (parts.length >= 3 && ['VIT', 'TEST'].includes(parts[1].toUpperCase()) && parts[2]) {
    const found = lookup(parts[2], catalog)
    if (found.reason === 'matched') return { ...found, source: 'google_segment' }
    if (!catalog.length) return { ...found, name: pySplit(parts[2]).join(' ').toUpperCase() }
  }
  return resolve_campaign(pyTruthy(name) ? pyStr(name) : '', catalog)
}
