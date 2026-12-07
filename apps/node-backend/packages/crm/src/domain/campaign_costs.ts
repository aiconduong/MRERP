// crm_domain/campaign_costs.py — scoped, read-only cost ledger over the same published snapshots as CPQC.
//
// View: CostDetailsView (campaigns/cost-details/), wrapped like Python in cached_report(ttl=60) + report_snapshot()
// with a 50-digit Decimal context. Assumed shapes of not-yet-ported modules (see TODO-PORT.md):
//  - cpqc.converted(...) -> [costs, issues, signature, traces]; costs/traces Map (or object) keyed "employee|day";
//  - cpqc.sources/day_sources return covers as {account_id, date, reset_id, reset: {...}};
//  - cpqc.historical_accounts(team) -> CampaignAccount rows; employee_cpqc.scoped_rows -> CampaignDay rows with `reset`.
import { createHash } from 'node:crypto'
import { type Ctx, apiError, currentDb, defineView, localDate, notFound, now, permissionDenied, validationError } from '@mrerp/core'
import { pyJsonDumps } from '../../../core/src/extra/crm-cpqc-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { allowed_team, campaign_authenticate, campaign_initial } from './campaign_collection.js'
import { report_snapshot } from './report_snapshot.js'
import { dates } from './sheet_metrics.js'
import type { CampaignAccount, CampaignConnection } from './models.js'

const PREC = 50
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')

async function identifier(value: unknown): Promise<string> {
  return (await import('./campaigns.js')).identifier(value)
}

/** Lookup in a converted() answer keyed by (employee, day). */
function cell(m: any, eid: string | null, day: string): any {
  const key = `${eid === null ? 'None' : eid}|${day}`
  const alt = `${eid === null ? 'null' : eid}|${day}`
  if (m instanceof Map) return m.has(key) ? m.get(key) : m.get(alt)
  return m?.[key] ?? m?.[alt]
}
/** Iterates a converted() answer as [[eid, day], value]. */
function* cells(m: any): Generator<[[string | null, string], any]> {
  const entries: [unknown, any][] = m instanceof Map ? [...m.entries()] : Object.entries(m ?? {})
  for (const [k, v] of entries) {
    let eid: string | null, day: string
    if (Array.isArray(k)) { eid = k[0] === null || k[0] === undefined ? null : String(k[0]); day = String(k[1]) } else {
      const s = String(k), i = s.lastIndexOf('|')
      const e = s.slice(0, i)
      eid = e === 'None' || e === 'null' ? null : e; day = s.slice(i + 1)
    }
    yield [[eid, day], v]
  }
}

const pyInt = (raw: string): number => {
  const s = raw.replace(/(?<=\d)_(?=\d)/g, '')
  if (!/^\s*[+-]?\d+\s*$/.test(s)) throw new RangeError('ValueError')
  return Number(s.trim())
}

export async function read(request: { auth?: any; query: Record<string, string> }): Promise<Record<string, any>> {
  const q = request.query, ctx = request.auth
  const has = (k: string) => Boolean(q[k])
  const team = await allowed_team(ctx, q['team'] ?? null)
  let refs: any[] = ((ctx['performance_employees'] ?? ctx['employees']) as any[]).filter(e => e['team_uuid'] === team)
  const restricted = ctx['role'] === 'ads' && !ctx['team_read_access']
  if (restricted) refs = refs.filter(e => e['uuid'] === ctx['employee_uuid'])
  const { unit_people } = await import('./ads_units.js')
  // ADR-0094: FB is the Team's whole Facebook source; GG (no Google cost source yet) is empty.
  const unit_members = unit_people(ctx, team, q['unit'] ?? null)
  let people: Map<string, any> = new Map(refs.map(e => [e['uuid'], e]))
  const employee = has('employee') ? await identifier(q['employee']) : null
  if (employee && !people.has(employee)) throw permissionDenied()
  if (unit_members !== null) { people = new Map(); refs = [] }
  const unassigned = q['unassigned'] ?? '0'
  if (!['0', '1'].includes(unassigned)) throw validationError('Bộ lọc nhân sự không hợp lệ.')
  if (unassigned === '1' && ctx['role'] !== 'ceo') throw permissionDenied()
  const db = currentDb()
  // CampaignDay rows of current coverage (reset complete and still the account-day's coverage).
  const currentWhere: string[] = [`c.team_uuid = $1`, `r.status = 'complete'`,
    `EXISTS (SELECT 1 FROM crm_domain_campaigncoverage v WHERE v.reset_id = r.uuid AND v.date = d.date AND v.account_id = r.account_id)`]
  const currentParams: unknown[] = [team]
  if (unassigned === '1') currentWhere.push('d.employee_uuid IS NULL')
  else { currentParams.push(team, [...people.keys()]); currentWhere.push('d.team_uuid = $2', 'd.employee_uuid = ANY($3::uuid[])') }
  if (unit_members !== null) currentWhere.push('FALSE')
  const currentFrom = `FROM crm_domain_campaignday d JOIN crm_domain_campaignreset r ON r.uuid = d.reset_id JOIN crm_domain_campaignaccount a ON a.uuid = r.account_id
    JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id WHERE ${currentWhere.join(' AND ')}`
  const cpqc = await import('./cpqc.js')
  let account_query: (CampaignAccount & { connection?: CampaignConnection })[] = Array.from(await cpqc.historical_accounts(team))
  if (restricted || unassigned === '1') {
    const permitted = new Set((await db.query<{ id: string }>(`SELECT DISTINCT r.account_id AS id ${currentFrom}`, currentParams)).rows.map(r => String(r.id)))
    if (unassigned !== '1') {
      for (const r of (await db.query<{ id: string }>(`SELECT DISTINCT e.account_id AS id FROM crm_domain_employeecampaigncoverage e JOIN crm_domain_campaignreset r ON r.uuid = e.reset_id
          WHERE e.employee_uuid = $1 AND r.status = 'complete'`, [ctx['employee_uuid']])).rows) permitted.add(String(r.id))
    }
    account_query = account_query.filter(a => permitted.has(String(a.uuid)))
  }
  const allowed_accounts = new Map<string, CampaignAccount>(account_query.map(a => [String(a.uuid), a]))
  const account_id = has('account') ? await identifier(q['account']) : null
  if (account_id && !allowed_accounts.has(account_id)) throw permissionDenied()
  if (has('from') !== has('to')) throw validationError('Chọn đủ ngày bắt đầu và kết thúc.')
  let period: string[]
  if (has('from')) {
    period = dates(q['from'], q['to'])
  } else {
    let latest: string | null
    if (restricted || unassigned === '1') {
      latest = (await db.query<{ day: string | null }>(`SELECT MAX(d.date) AS day ${currentFrom}`, currentParams)).rows[0].day
    } else {
      latest = (await db.query<{ day: string | null }>(`SELECT MAX(v.date) AS day FROM crm_domain_campaigncoverage v JOIN crm_domain_campaignreset r ON r.uuid = v.reset_id
        WHERE v.account_id = ANY($1::uuid[]) AND r.status = 'complete'`, [[...allowed_accounts.keys()]])).rows[0].day
    }
    if (unassigned !== '1') {
      const overlay_day = (await db.query<{ day: string | null }>(`SELECT MAX(e.date) AS day FROM crm_domain_employeecampaigncoverage e JOIN crm_domain_campaignreset r ON r.uuid = e.reset_id
        WHERE e.account_id = ANY($1::uuid[]) AND r.status = 'complete' AND e.employee_uuid = ANY($2::uuid[])`, [[...allowed_accounts.keys()], [...people.keys()]])).rows[0].day
      const found = [latest, overlay_day].filter(Boolean) as string[]
      latest = found.length ? found.reduce((a, b) => (a > b ? a : b)) : null
    }
    const end = latest ? String(latest) : localDate(now())
    period = dates(end.slice(0, 8) + '01', end)
  }
  const { window, validate } = await import('./history_access.js')
  const bounds = window(ctx)
  if (!has('from') && bounds.min && String(period[0]) < bounds.min) period = dates(bounds.current_month + '-01', bounds.max)
  validate(ctx, { from: String(period[0]), to: String(period[period.length - 1]) })
  const start = period[0], end = period[period.length - 1]
  const [costs, issues, signature, traces] = await cpqc.converted(team, start, end, refs, null, true, true)
  if (has('row') && q['signature'] !== signature) {
    throw apiError(409, 'Nguồn đã thay đổi. Đóng chi tiết và tải lại bảng.')
  }
  const trace_index = new Map<string, any>()
  for (const [[eid, day], entries] of cells(traces)) {
    for (const t of entries as any[]) {
      if (!t['manual']) trace_index.set(JSON.stringify([eid, day, t['account_id'], t['campaign_id'], t['snapshot']]), t)
    }
  }
  const [, covers] = await cpqc.sources(team, start, end)
  const cover_map = new Set<string>()
  for (const c of covers as any[]) if (c.reset.status === 'complete') cover_map.add(`${c.account_id}|${String(c.date)}`)
  // Old full-catalog snapshots contain hundreds of thousands of zero rows.
  // The cost ledger needs only spend; coverage, not synthetic inventory, proves zero.
  const { overlays, scoped_rows } = await import('./employee_cpqc.js')
  const accounts = [...allowed_accounts.values()]
  const extra = await overlays(accounts, start, end, covers)
  const snapshot_cache = await import('./snapshot_cache.js')
  const groups = new Map<string, any>(), products = new Set<string>()
  const search = (q['search'] ?? '').trim().toLowerCase()
  const account_labels = accounts.map(a => [String(a.uuid), a.name, a.currency, a.timezone])
  const reference_labels = refs.map(e => Object.fromEntries(['uuid', 'name', 'code'].map(k => [k, e[k] ?? null])))
  for (const day of period) {
    const [, day_covers, , day_signature, day_extra] = await cpqc.day_sources(accounts, covers, [], extra, day)
    // Include conversion policy as well as raw coverage. Unknown/unselected
    // campaigns remain visible with their original currency and null CPQC.
    const policy_basis = [...cells(costs)].filter(([key]) => key[1] === String(day)).map(([key, value]) => [key, value['policy_uuid']])
    const ledger_key = 'cost-ledger-day:v2:' + sha256(pyJsonDumps([
      team, day_signature, policy_basis, reference_labels, account_labels,
      employee, account_id, unassigned, search, q['product'] ?? null]))
    const cached = await snapshot_cache.read(ledger_key)
    let day_groups: Map<string, any>, day_products: Set<string>
    if (cached === null) {
      const rows: any[] = Array.from(await scoped_rows(day_covers, day_extra, day, day, { nonzero: true }))
      day_groups = new Map(); day_products = new Set()
      const seen = new Set<string>()
      const sortKey = (r: any): [string, string, string] => {
        const a = allowed_accounts.get(String(r.reset.account_id))
        return [String(r.date), a ? a.account_id : '', String(r.campaign_id)]
      }
      rows.sort((x, y) => {
        const a = sortKey(x), b = sortKey(y)
        for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
        return 0
      })
      for (const raw of rows) {
        const account = allowed_accounts.get(String(raw.reset.account_id))
        if (!account || (account_id && String(account.uuid) !== account_id)) continue
        if (unassigned === '1') {
          if (raw.employee_uuid !== null && raw.employee_uuid !== undefined) continue
        } else if (String(raw.team_uuid) !== team || !people.has(String(raw.employee_uuid))) {
          continue
        }
        if (employee && String(raw.employee_uuid) !== employee) continue
        const unique = JSON.stringify([account.account_id, raw.campaign_id, String(raw.date)])
        if (seen.has(unique)) continue
        seen.add(unique)
        const product: string = await cpqc.campaign_product(raw.name)
        day_products.add(product)
        if (q['product'] && product !== q['product']) continue
        if (search && !String(raw.name).toLowerCase().includes(search) && !String(raw.campaign_id).includes(search)) continue
        const eid = raw.employee_uuid ? String(raw.employee_uuid) : null, d = String(raw.date)
        const trace = trace_index.get(JSON.stringify([eid, d, account.account_id, raw.campaign_id, String(raw.reset_id)]))
        const rate = trace ? trace['rate'] : null
        const key = [d, product, eid, String(account.uuid), raw.reset.currency, rate]
        const row_id = sha256(pyJsonDumps(key))
        if (!day_groups.has(row_id)) {
          const person = people.get(eid as string) ?? {}
          day_groups.set(row_id, {
            key: row_id, date: d, product, employee_uuid: eid,
            employee_name: Object.hasOwn(person, 'name') ? person['name'] : raw.employee_name,
            employee_code: Object.hasOwn(person, 'code') ? person['code'] : raw.employee_code,
            account_uuid: String(account.uuid), account_id: account.account_id, account_name: account.name,
            currency: raw.reset.currency, timezone: raw.reset.timezone, rate,
            spend: PyDecimal.of(0), cpqc: trace ? PyDecimal.of(0) : null, campaigns: [] as any[], policies: new Set<string>(), snapshots: new Set<string>(),
          })
        }
        const group = day_groups.get(row_id)
        group.spend = group.spend.add(PyDecimal.of(String(raw.spend)), PREC)
        if (trace) {
          group.cpqc = group.cpqc.add(PyDecimal.of(String(trace['amount'])), PREC)
          group.policies.add(cell(costs, eid, d)['policy_uuid'])
        }
        group.snapshots.add(String(raw.reset_id))
        group.campaigns.push({
          campaign_id: raw.campaign_id, name: raw.name, spend: PyDecimal.of(String(raw.spend)).toString(),
          cpqc: trace ? trace['amount'] : null, snapshot: String(raw.reset_id), basis: raw.basis,
          fetched_at: raw.reset.fetched_at ? isoUtc(raw.reset.fetched_at) : null,
        })
      }
      await snapshot_cache.write(ledger_key, [[...day_groups.entries()], [...day_products]])
    } else {
      day_groups = new Map(cached[0]); day_products = new Set(cached[1])
    }
    for (const [k, v] of day_groups) groups.set(k, v)
    for (const p of day_products) products.add(p)
  }
  let page: number
  try {
    page = pyInt(q['page'] ?? '1')
    if (page < 1) throw new RangeError('ValueError')
  } catch {
    throw validationError('Trang không hợp lệ.')
  }
  if (has('row')) {
    const row = groups.get(q['row'])
    if (!row) throw notFound()
    return { results: row.campaigns.slice((page - 1) * 50, page * 50), count: row.campaigns.length, page, source_signature: signature }
  }
  const total_spend = new Map<string, PyDecimal>()
  let total_cpqc = PyDecimal.of(0), converted_count = 0
  const rows = [...groups.values()]
  for (const row of rows) {
    total_spend.set(row.currency, (total_spend.get(row.currency) ?? PyDecimal.of(0)).add(row.spend, PREC))
    if (row.cpqc !== null) {
      total_cpqc = total_cpqc.add(row.cpqc, PREC)
      converted_count += 1
    }
    row.spend = row.spend.toString()
    row.cpqc = row.cpqc !== null ? row.cpqc.toString() : null
    row.campaign_count = row.campaigns.length
    delete row.campaigns
    const policies = [...row.policies].sort(), snapshots = [...row.snapshots].sort()
    delete row.policies; delete row.snapshots
    // dict key order: 'policies'/'snapshots' keep their place, 'campaign_count' is appended last.
    const count = row.campaign_count
    delete row.campaign_count
    Object.assign(row, { policies, snapshots, campaign_count: count })
  }
  const scoped_accounts = [...allowed_accounts.entries()].filter(([pk]) => !account_id || pk === account_id).map(([, a]) => a)
  const complete_accounts = scoped_accounts.filter(a => period.every(d => cover_map.has(`${a.uuid}|${d}`))).length
  const complete = scoped_accounts.length > 0 && complete_accounts === scoped_accounts.length && !truthy(issues) && converted_count === rows.length
  const known_values = [...cells(costs)].filter(([[eid], c]) => (!employee || eid === employee) && c['ad_cost'] !== null && c['ad_cost'] !== undefined)
    .map(([, c]) => PyDecimal.of(String(c['ad_cost'])))
  // A selected policy may legitimately exclude every visible raw campaign.
  // Preserve Statistics' confirmed zero, without inventing a rate for those rows.
  const known_zero = unassigned !== '1' && ((!rows.length && complete) || (
    !['account', 'product', 'search'].some(f => has(f)) &&
    known_values.length > 0 && known_values.every(v => v.isZero())))
  return {
    results: rows.slice((page - 1) * 50, page * 50), count: rows.length, page,
    from: String(start), to: String(end), source_signature: signature,
    totals: { spend: Object.fromEntries([...total_spend.entries()].map(([k, v]) => [k, v.toString()])), cpqc: converted_count || known_zero ? total_cpqc.toString() : null },
    coverage: { accounts: scoped_accounts.length, complete_accounts, complete },
    accounts: [...allowed_accounts.values()].map(a => ({ uuid: String(a.uuid), name: a.name, account_id: a.account_id })),
    products: [...products].sort(),
  }
}

function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false
  if (Array.isArray(v)) return v.length > 0
  if (v instanceof Map || v instanceof Set) return v.size > 0
  if (typeof v === 'object') return Object.keys(v as object).length > 0
  return true
}

/** reset.fetched_at.isoformat() (UTC, "+00:00"). */
function isoUtc(raw: string | Date): string {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(String(raw instanceof Date ? raw.toISOString() : raw).trim())
  if (!m) return String(raw)
  let tz = m[4] ?? 'Z'
  if (/^[+-]\d{2}$/.test(tz)) tz += ':00'
  const micro = (m[3] ?? '').padEnd(6, '0')
  const d = new Date(Date.parse(`${m[1]}T${m[2]}${tz}`))
  const iso = d.toISOString().slice(0, 19)
  return `${iso}${micro === '000000' ? '' : '.' + micro}+00:00`
}

async function get(request: Ctx): Promise<unknown> {
  return report_snapshot(() => read(request))
}

export const CostDetailsView = defineView({
  async get(request) {
    campaign_initial(request, 'CostDetailsView')
    // @cached_report(ttl=60): crm_domain.report_cache (another module); without it the report is read directly,
    // which is what Python does while CRM_REPORT_CACHE_ENABLED is off.
    let cache: any = null
    try { cache = await import('./report_cache.js') } catch { cache = null }
    if (cache?.cached_report) return cache.cached_report(get, { ttl: 60 })(request)
    return get(request)
  },
}, { authenticate: campaign_authenticate })
