// crm_domain/rewards_leaderboard.py — company Ads projection, with no order, customer or campaign source fields.
import { by_person } from './people_teams.js'
import { type Ctx, MSG, currentCache, defineView, localDate, money_tier, now, tier_ranking, validationError } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyDiv, pyJsonDumps, sha256hex } from '../../../core/src/extra/crm-cpqc-py.js'
import { cacheGet, cacheSet } from '../../../core/src/extra/crm-reports-py.js'
import { pyDateFromIso } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { RewardsSessionBridge } from './identity.js'
import { observed_totals, report_sheet } from './sheet_metrics.js'
import { scale_value } from './mkt_sales_display.js'
import { report_snapshot } from './report_snapshot.js'

type Errors = Record<string, string[]>
const fmt = (key: string, vars: Record<string, unknown> = {}) => MSG[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k]))
const has = (d: any, k: string) => d !== null && typeof d === 'object' && Object.prototype.hasOwnProperty.call(d, k)
const value = (d: any, k: string) => (typeof d?.get === 'function' && !has(d, k) ? d.get(k) : d[k])

/** serializers.RegexField(pattern, required=False) */
function regexField(data: any, name: string, pattern: RegExp, errors: Errors): string | undefined {
  if (!has(data, name)) return undefined
  const v = value(data, name)
  if (v === null) { errors[name] = [fmt('RegexField.null')]; return }
  if (typeof v === 'boolean' || (typeof v !== 'string' && typeof v !== 'number')) { errors[name] = [fmt('CharField.invalid')]; return }
  const s = String(v).trim()
  if (s === '') { errors[name] = [fmt('RegexField.blank')]; return }
  if (!pattern.test(s)) { errors[name] = [fmt('RegexField.invalid')]; return }
  return s
}

/** serializers.ChoiceField(choices, default=...) */
function choice<T extends string>(data: any, name: string, choices: readonly T[], fallback: T, errors: Errors): T {
  if (!has(data, name)) return fallback
  const v = value(data, name)
  if (v === null) { errors[name] = [fmt('ChoiceField.null')]; return fallback }
  const s = String(v)
  if (!(choices as readonly string[]).includes(s)) { errors[name] = [fmt('ChoiceField.invalid_choice', { input: s })]; return fallback }
  return s as T
}

/** RankingQuery serializer */
export function RankingQuery(params: Record<string, any>) {
  const errors: Errors = {}
  const month = regexField(params, 'month', /^\d{4}-\d{2}$/, errors)
  const report_source = choice(params, 'report_source', ['sheet', 'facebook_sheet'] as const, 'sheet', errors)
  const sort = choice(params, 'sort', ['revenue', 'profit', 'ratio'] as const, 'revenue', errors)
  if (Object.keys(errors).length) throw validationError(errors)
  return { ...(month !== undefined ? { month } : {}), report_source, sort } as { month?: string; report_source: 'sheet' | 'facebook_sheet'; sort: 'revenue' | 'profit' | 'ratio' }
}

/** fractions.Fraction of a Decimal, compared exactly. */
class Frac {
  constructor(readonly n: bigint, readonly d: bigint) {}
  static of(x: PyDecimal): Frac {
    const n = (x.sign ? -1n : 1n) * x.coef
    return x.exp >= 0 ? new Frac(n * 10n ** BigInt(x.exp), 1n) : new Frac(n, 10n ** BigInt(-x.exp))
  }
  div(o: Frac): Frac { const s = o.n < 0n ? -1n : 1n; return new Frac(this.n * o.d * s, this.d * o.n * s) }
  neg(): Frac { return new Frac(-this.n, this.d) }
  cmp(o: Frac): number { const a = this.n * o.d, b = o.n * this.d; return a < b ? -1 : a > b ? 1 : 0 }
}

const pyTruthy = (v: unknown) => !(v === null || v === undefined || v === false || v === 0 || v === '')
const strCmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function lastDay(iso: string): string {
  const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7))
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${iso.slice(0, 8)}${String(d).padStart(2, '0')}`
}

export async function ranking(params: Record<string, any>, ctx: any): Promise<Record<string, any>> {
  const values = RankingQuery(params)
  let start: string
  try {
    start = pyDateFromIso((values.month ?? localDate(now()).slice(0, 7)) + '-01')
  } catch {
    throw validationError('Tháng không hợp lệ.')
  }
  const source = values.report_source, mode = values.sort
  const people = await ranking_people(start, source, ctx)
  const P = 50
  const scored = people.map((row): Record<string, any> & { rank: number | null; _score: Frac | null } => {
    const sales = row.sales !== null ? PyDecimal.of(String(row.sales)) : null
    const cost = row.ad_cost !== null ? PyDecimal.of(String(row.ad_cost)) : null
    const valid = sales !== null && cost !== null && cost.gt(0)
    const ratio_valid = valid && sales!.gt(0)
    let score: Frac | null = mode === 'ratio'
      ? (ratio_valid ? Frac.of(cost!).div(Frac.of(sales!)) : null)
      : (valid ? Frac.of(sales!.sub(cost!, P)) : null)
    if (mode === 'revenue') score = sales !== null ? Frac.of(sales) : null
    return { ...row, rank: null, _score: score }
  })
  scored.sort((a, b) => {
    const an = a._score === null, bn = b._score === null
    if (an !== bn) return an ? 1 : -1
    if (!an) {
      const c = mode === 'ratio' ? (a._score as Frac).cmp(b._score as Frac) : (b._score as Frac).cmp(a._score as Frac)
      if (c) return c
    }
    return strCmp(a.employee_code, b.employee_code) || strCmp(a.employee_uuid, b.employee_uuid)
  })
  let previous: Frac | null = null, rank = 0
  const result: Record<string, any>[] = []
  for (const row of scored) {
    const { _score: score, ...out } = row
    if (score !== null) {
      if (rank === 0 || score.cmp(previous!) !== 0) rank += 1
      out.rank = rank
      previous = score
    }
    result.push(out)
  }
  return { month: start.slice(0, 7), source, sort: mode, results: result }
}

export const RANKING_SECONDS = 60

/**
 * The month's per-person totals before any sort. 18/12/2026: each tab of Bảng xếp hạng (and Top doanh số, and the
 * ERP sync) ran report_cpqc for every Team again (5-8.6 s per click). The totals are kept for 60 seconds under the
 * month, the source and the viewer's whole context, so switching tabs reuses them and new orders show within a
 * minute. (A per-Team data stamp was tried: busy Teams receive orders every few seconds, so it never matched.)
 */
async function ranking_people(start: string, source: string, ctx: any): Promise<Record<string, any>[]> {
  const end = lastDay(start)
  const key = 'rewards-ranking:v1:' + sha256hex(pyJsonDumps([start, source, ctx], { sort_keys: true }))
  const hit = await cacheGet(key, currentCache())
  if (Array.isArray(hit)) return hit
  const people = await work_out_people(start, end, source, ctx)
  await cacheSet(key, people, RANKING_SECONDS)
  return people
}

async function work_out_people(start: string, end: string, source: string, ctx: any): Promise<Record<string, any>[]> {
  const period = { from: start, to: end }
  const daily: Record<string, any>[] = []
  const references = new Map<string, any>((ctx.employees as any[]).map(e => [e.uuid, e]))
  const teams = new Map<string, string>((ctx.teams as any[]).map(t => [t.uuid, t.name]))
  // One committed MVCC snapshot across Teams; never wait on source publication.
  await report_snapshot(async () => {
    let reports: any[]
    if (source === 'sheet') reports = [await report_sheet(period, ctx)]
    else {
      const { report_cpqc } = await import('./cpqc.js')
      reports = []
      for (const t of teams.keys()) reports.push(await report_cpqc({ ...period, team: t }, ctx))
    }
    for (const report of reports) daily.push(...report.groups.employee_date.map((r: any) => ({ ...r })))
  })
  // ADR-0075 (user 04/12/2026: "0.9 cho tất cả mọi nơi … kể cả bảng xếp hạng, kể cả top doanh số"): the ranking, its
  // profit and %CPQC use the same 90% sales as Báo cáo. The ERP snapshot and KPI milestones read this result.
  for (const row of daily) scale_value(row)
  const grouped = new Map<string, any[]>()
  for (const row of daily) {
    const uid = row.employee_uuid
    if (references.has(uid)) {
      if (!grouped.has(uid)) grouped.set(uid, [])
      grouped.get(uid)!.push(row)
    }
  }
  const { ads_employee_ids } = await import('./ads_participation.js')
  const allowed: Set<string> = await ads_employee_ids(ctx)
  const result: Record<string, any>[] = []
  const P = 50
  for (const [uid, rows] of grouped) {
    if (!allowed.has(uid)) continue
    // Do not turn the entire HR roster into Ads participants.
    if (!rows.some(r => (r.value ?? null) !== null || (r.ad_cost ?? null) !== null)) continue
    const [total, coverage] = observed_totals(rows)
    const sales = total.value !== null ? PyDecimal.of(String(total.value)) : null
    const cost = total.ad_cost !== null ? PyDecimal.of(String(total.ad_cost)) : null
    // ADR-0160: profit and %CPQC whenever both totals exist (user 16/12/2026: "doanh số - cpqc hãy cập nhật dữ liệu luôn").
    // When the cost days and sales days differ or today's cost is not final, the row is an estimate: complete is false.
    // Prod 16/12/2026: a 0đ cost means CRM has not read that Team's cost yet, not free ads; no profit or %CPQC rank.
    const valid = sales !== null && cost !== null && cost.gt(0)
    const profit = valid ? sales!.sub(cost!, P) : null
    const ratio_valid = valid && sales!.gt(0)
    const ratio = ratio_valid ? pyDiv(cost!, sales!, P).mul(100, P) : null
    const contributions: Record<string, any>[] = []
    for (const team of [...new Set(rows.map(r => r.team_uuid))].sort(strCmp)) {
      const [part_total] = observed_totals(rows.filter(r => r.team_uuid === team))
      if (part_total.value === null && part_total.ad_cost === null) continue
      if (!teams.has(team)) throw new Error(`KeyError: '${team}'`)
      contributions.push({ team_uuid: team, team_name: teams.get(team), sales: part_total.value, ad_cost: part_total.ad_cost })
    }
    const person = references.get(uid)
    const complete = Boolean(total.ratio_applicable) && Object.values(coverage).every((v: any) => v.known === v.expected) && rows.every(r => !('cost_complete' in r) || pyTruthy(r.cost_complete))
    result.push({
      employee_uuid: uid, employee_code: person.code, display_name: person.name,
      teams: contributions, sales: total.value, ad_cost: total.ad_cost,
      profit: valid ? profit!.toFixedPy() : null,
      ratio: ratio_valid ? ratio!.quantize('.01', 'ROUND_HALF_EVEN', P).toFixedPy() : null,
      complete, rank: null,
    })
  }
  return result
}

export const TOP_SECONDS = 600

/** TopQuery serializer */
export function TopQuery(params: Record<string, any>) {
  const errors: Errors = {}
  const month = regexField(params, 'month', /^\d{4}-\d{2}$/, errors)
  const report_source = choice(params, 'report_source', ['sheet', 'facebook_sheet'] as const, 'facebook_sheet', errors)
  let top: number | undefined
  if (!has(params, 'top')) errors.top = [fmt('IntegerField.required')]
  else {
    const raw = value(params, 'top')
    const s = typeof raw === 'string' ? raw.trim() : raw
    const n = typeof s === 'number' ? s : typeof s === 'string' && /^[+-]?\d+(\.0*)?$/.test(s) ? Number(s) : NaN
    if (raw === null) errors.top = [fmt('IntegerField.null')]
    else if (typeof s === 'boolean' || !Number.isInteger(n)) errors.top = [fmt('IntegerField.invalid')]
    else if (n > 5) errors.top = [fmt('IntegerField.max_value', { max_value: 5 })]
    else if (n < 1) errors.top = [fmt('IntegerField.min_value', { min_value: 1 })]
    else top = n
  }
  if (Object.keys(errors).length) throw validationError(errors)
  return { ...(month !== undefined ? { month } : {}), report_source, top: top! } as { month?: string; report_source: 'sheet' | 'facebook_sheet'; top: number }
}

/** ADR-0135: the company Ads revenue ranking for Bảng tin, as names and Teams only.
 *
 * The ranking is the same for every reader (the rewards context lists the whole company), so one result is shared
 * for ten minutes; the full Đổi thưởng table keeps reading fresh numbers. */
export async function top_sellers(params: Record<string, any>, ctx: any): Promise<Record<string, any>> {
  const values = TopQuery(params)
  const month = values.month ?? localDate(now()).slice(0, 7)
  const key = `rewards-top:v3:${month}:${values.report_source}`
  let rows: any[] | undefined = await cacheGet(key, currentCache())
  if (rows === undefined || rows === null) {
    const full = await ranking({ month, report_source: values.report_source, sort: 'revenue' }, ctx)
    const homes = new Map<string, any>([...by_person<any>(ctx.employees)].map(([uuid, e]) => [uuid, e.team_uuid ?? null]))
    const names = new Map<string, string>((ctx.teams as any[]).map(t => [t.uuid, t.name]))
    rows = []
    for (const row of full.results) {
      if (row.rank === null || row.sales === null || PyDecimal.of(String(row.sales)).le(0)) continue
      const sold = (row.teams as any[]).filter(t => t.sales !== null)
      let best: unknown
      if (sold.length) {
        let top = sold[0]
        for (const t of sold.slice(1)) if (PyDecimal.of(String(t.sales)).gt(PyDecimal.of(String(top.sales)))) top = t
        best = top.team_name
      } else best = names.get(homes.get(row.employee_uuid)) ?? null
      rows.push({ employee_uuid: row.employee_uuid, employee_code: row.employee_code, display_name: row.display_name, team_name: best, rank: row.rank, sales_tier: money_tier(row.sales) })
      if (rows.length === 5) break
    }
    await cacheSet(key, rows, TOP_SECONDS)
  }
  return { month, source: values.report_source, results: rows.slice(0, values.top) }
}

export const RewardsLeaderboardView = defineView({
  async get(request: Ctx) {
    if ('top' in request.query) return top_sellers(request.query, request.auth)
    // ADR-0160: readers get 100M tiers, never the exact sales, cost or profit (sync and KPI read ranking() directly).
    return tier_ranking(await ranking(request.query, request.auth))
  },
}, { authenticate: RewardsSessionBridge })
