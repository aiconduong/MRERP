// Port of crm_domain/product_report.py: read-only product projection of the published MKT ledger, never a second ledger.
// Dates travel as ISO text; money is PyDecimal (exponent kept, like Python's Decimal).
// Modules not ported yet (cpqc, campaigns, ads_participation, report_tabs, ads_code_fix, report_cache,
// report_microcache) are loaded when first used, so this module and its pure parts load on their own.
import { type Ctx, currentDb, defineView, permissionDenied, respond, validationError } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyInt, pyUuid } from '../../../core/src/extra/crm-sales-py.js'
import { quotePlus, pyStr } from '../../../core/src/extra/crm-facebook-helpers.js'
import { addOrZero, decEq, decSum, deepcopy, responseData, traceItems, truth, tupleCmp } from '../../../core/src/extra/crm-products-b-py.js'
import { selected_unit, platform_q } from './ads_units.js'
import { type Catalog, load_catalog, lookup, resolve_campaign, resolve_webcake } from './product_mapping.js'
import { dates, summarize_report } from './sheet_metrics.js'
import { sales_amount, vnd, webcake_shipping, rate_config } from './sales_amount.js'
import { remember, request_memo } from './request_memo.js'
import { daily_ratio_available } from './report_ratios.js'
import { project_products, scale_value } from './mkt_sales_display.js'

export const UNKNOWN = 'unknown'
export const UNKNOWN_NAME = 'Chưa xác định sản phẩm'

/** Lazily loaded sibling module (not every module is ported yet). */
const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

export type ViewMethod = (view: unknown, request: any) => Promise<any>

/** A decorated view method (@cached_report / @micro_cached) built on first use. */
export function lazyDecorated(build: () => Promise<ViewMethod>): ViewMethod {
  let impl: Promise<ViewMethod> | null = null
  return async (view, request) => {
    impl ??= build().catch(e => { impl = null; throw e })
    return (await impl)(view, request)
  }
}

/** @cached_report(ttl=600, max_bytes=4 * 1024 * 1024, shared=True) */
export const _team_base: ViewMethod = lazyDecorated(async () => {
  const { cached_report } = await import('./report_cache.js')
  return cached_report(async (_view: unknown, request: any) => {
    const { report_cpqc } = await import('./cpqc.js')
    return respond(200, await report_cpqc(request.query_params ?? request.query, request.auth))
  }, { ttl: 600, max_bytes: 4 * 1024 * 1024, shared: true })
})

export async function team_base_report(params: Record<string, any>, ctx: any): Promise<any> {
  // Reuse the expensive Team projection across employee tabs. This is the
  // same publication/permission-bound cache as the endpoint, within its DB
  // snapshot; identity is still authenticated on every external request.
  const path = '/api/v1/crm/reports/products/_team_base/'
  const items = Object.entries(params).sort((a, b) => tupleCmp(a, b))
  const query = items.map(([k, v]) => `${quotePlus(k)}=${quotePlus(pyStr(v))}`).join('&')
  const request = {
    auth: ctx, query_params: params, query: params, path, headers: {}, responseHeaders: {}, state: {},
    fullPath: path + '?' + query, get_full_path: () => path + '?' + query,
    queryList: (k: string) => (params[k] === undefined || params[k] === null ? [] : [String(params[k])]),
  }
  return responseData(await _team_base(null, request))
}

export async function parameters(params: Record<string, any>, ctx: any): Promise<[string, string[], string]> {
  const { allowed_team } = await import('./campaigns.js')
  const team: string = await allowed_team(ctx, params['team'] ?? null)
  const period = dates(params['from'] ?? null, params['to'] ?? null)
  let employee: string = params['employee'] ?? ''
  if (ctx['role'] === 'ads' && !truth(ctx['team_read_access'])) {
    if (truth(employee) && employee !== ctx['employee_uuid']) throw permissionDenied('Chỉ xem dữ liệu trong phạm vi được cấp.')
    employee = ctx['employee_uuid']
  }
  if (truth(employee)) {
    const { allowed_targets } = await import('./report_tabs.js')
    const { ads_employee_ids } = await import('./ads_participation.js')
    const refs: any[] = 'performance_employees' in ctx ? ctx['performance_employees'] : ctx['employees']
    const ads: Set<string> = new Set(await ads_employee_ids(ctx))
    const allowed = new Set(refs.filter(e => e['team_uuid'] === team).map(e => e['uuid']).filter(u => ads.has(u)))
    for (const t of await allowed_targets(ctx, team)) allowed.add(t)
    if (!allowed.has(employee)) throw permissionDenied('Nhân sự Ads ngoài phạm vi Team.')
  }
  selected_unit(ctx, team, params['unit'] ?? null) // ADR-0092/0094: validates the unit early
  return [team, period, employee]
}

/** Carry the Ads unit (requested or the viewer's own) into the CPQC report query (ADR-0092). */
export function with_unit(q: Record<string, any>, params: Record<string, any>, ctx: any, team: string): Record<string, any> {
  const unit = selected_unit(ctx, team, params['unit'] ?? null)
  if (truth(unit)) q['unit'] = unit
  return q
}

export async function product_filter(value: unknown, team: string): Promise<string> {
  if (value === UNKNOWN) return value
  let product: string
  try {
    product = pyUuid(value)
  } catch {
    throw validationError('Sản phẩm báo cáo không hợp lệ.')
  }
  const found = await currentDb().query('SELECT 1 FROM crm_domain_productreference WHERE uuid = $1 AND team_uuid = $2 LIMIT 1', [product, team])
  if (!found.rows.length) throw permissionDenied('Sản phẩm ngoài Team.')
  const catalog = await load_catalog(team)
  return catalog.redirects[product] ?? product
}

/** User 01/12/2026 (ADR-0094): a GG/FB table's products come from the orders of that platform only, the same
 * orders its sales column counts (webcake_reporting.apply_report_sales). Python narrows a queryset; here the SQL
 * condition over the report order (alias o), its binding (b) and its source (s) is returned ('' = no narrowing). */
export function unit_orders(base: any, qs = ''): string {
  const unit = base['sales_unit']
  if (!truth(unit)) return qs
  const q = platform_q(unit['unit'], unit['google_staff'] ?? [], { alias: 'o', platform: 's.platform', employee: 'b.employee_uuid' })
  return qs ? `${qs} AND ${q}` : q
}

export interface SalesRow {
  order_id: string | null
  date: string
  amount: string | null
  currency: string
  binding: { employee_uuid: string; page_id: string }
  source: { organization_id: string; display_id: string; page_name: string; pk: number }
  shipping: Record<string, any>
}

/** Only orders actually contributing to MKT; overlapping historical cells stay historical.
 * Python yields (row, reference, amount, complete[, payload]); the list is returned here. */
export async function sales_rows(base: any, team: string, period: string[], catalog: Catalog | any[], payloads = false): Promise<any[][]> {
  // 17/12/2026: one request memo for the whole read, so the Team's code owners are read once, not once per person.
  return request_memo(() => _sales_rows(base, team, period, catalog, payloads))
}

async function _sales_rows(base: any, team: string, period: string[], catalog: Catalog | any[], payloads: boolean): Promise<any[][]> {
  // ADR-0128: the Team's "Chưa nhận diện" row (no person uuid) carries the orders of codes nobody holds.
  const fix = await import('./ads_code_fix.js')
  const UNASSIGNED: string = fix.UNASSIGNED
  const row_id = (r: any) => (r['employee_uuid'] === null || r['employee_uuid'] === undefined)
    && String(r['key'] ?? '').endsWith('/' + UNASSIGNED) ? UNASSIGNED : (r['employee_uuid'] ?? null)
  const active = new Set<string>()
  const employees = new Set<string>()
  const cellKey = (e: unknown, d: unknown) => `${e === null || e === undefined ? '\u0001None' : String(e)}\u0000${String(d)}`
  for (const r of base['groups']['employee_date']) {
    if (r['sales_origin'] === 'webcake') {
      const id = row_id(r)
      active.add(cellKey(id, r['date']))
      if (truth(id)) employees.add(String(id))
    }
  }
  // ADR-0122: orders counted under an Ads code count for whoever holds the code now.
  // The "Chưa nhận diện" marker is not a person uuid: its orders come in through the stand-ins sources_of adds (17/12/2026 fix).
  const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
  const sources: string[] = [...await fix.sources_of(team, employees)].map(String).filter(isUuid)
  const db = currentDb()
  const start = period[0], end = period[period.length - 1]
  let where = `o.state = 'accepted' AND b.reporting_enabled AND b.team_uuid = $1 AND b.employee_uuid = ANY($2::uuid[]) AND o.date BETWEEN $3 AND $4`
  where = unit_orders(base, where)
  // Plain values: only what this projection and its callers read (order_ids, product_unknown).
  const rows: SalesRow[] = (await db.query<any>(
    `SELECT o.order_id, o.date, o.amount, o.currency, b.employee_uuid, b.page_id, s.organization_id, s.display_id, s.page_name,
            o.source_id, s.details->'normalized'->'version' AS n_version, s.details->'normalized'->'shipping' AS n_shipping,
            s.details->'shipping_fee' AS shipping_fee
       FROM crm_domain_webcakereportorder o
       JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id
       JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id
      WHERE ${where}`, [team, sources, start, end])).rows.map(v => ({
    order_id: v.order_id, date: v.date, amount: v.amount, currency: v.currency,
    binding: { employee_uuid: String(v.employee_uuid), page_id: String(v.page_id) },
    source: { organization_id: v.organization_id, display_id: v.display_id, page_name: v.page_name, pk: Number(v.source_id) },
    shipping: { normalized: { version: v.n_version ?? null, shipping: v.n_shipping ?? null }, shipping_fee: v.shipping_fee ?? null },
  }))
  const inbox_key = (row: SalesRow) => `${row.source.organization_id}\u0000${row.binding.page_id}\u0000${row.source.display_id}`
  const targets = new Map<string, string>()
  const target = async (e: string) => {
    if (!targets.has(e)) targets.set(e, String(await fix.target_of(team, e)))
    return targets.get(e)!
  }
  // 17/12/2026: only the orders of counted cells need a payload; the period's other webhook payloads are not loaded.
  const counted: SalesRow[] = []
  for (const row of rows) if (active.has(cellKey(await target(row.binding.employee_uuid), String(row.date)))) counted.push(row)
  const inbox = new Map<string, any>()
  for (let i = 0; i < counted.length; i += 2000) {
    const part = counted.slice(i, i + 2000)
    for (const r of (await db.query<any>(
      `SELECT w.organization_id, w.page_id, w.display_id, w.payload FROM crm_domain_webcakewebhookinbox w
         JOIN unnest($5::text[], $6::uuid[], $7::text[]) AS k(organization_id, page_id, display_id)
           ON w.organization_id = k.organization_id AND w.page_id = k.page_id AND w.display_id = k.display_id
        WHERE w.team_uuid = $1 AND w.employee_uuid = ANY($2::uuid[]) AND w.source_day BETWEEN $3 AND $4`,
      [team, sources, start, end, part.map(r => String(r.source.organization_id)), part.map(r => r.binding.page_id), part.map(r => String(r.source.display_id))])).rows) {
      inbox.set(`${r.organization_id}\u0000${String(r.page_id)}\u0000${r.display_id}`, r.payload)
    }
  }
  const needed: number[] = []
  for (const row of counted) if (!inbox.has(inbox_key(row))) needed.push(row.source.pk)
  const details = new Map<number, any>()
  for (let i = 0; i < needed.length; i += 2000) {
    for (const r of (await db.query<any>('SELECT id, details FROM crm_domain_webcakesourceorder WHERE id = ANY($1::bigint[])', [needed.slice(i, i + 2000)])).rows) {
      details.set(Number(r.id), r.details)
    }
  }
  const rates: Record<string, any> = {}
  for (const month of new Set(period.map(day => String(day).slice(0, 7)))) {
    rates[month] = await remember(['sales-rate', String(team), month], () => rate_config(team, month))
  }
  const out: any[][] = []
  for (const row of counted) {
    const day = String(row.date)
    const k = inbox_key(row)
    let payload: any
    if (inbox.has(k)) payload = inbox.get(k)
    else if (details.has(row.source.pk)) payload = details.get(row.source.pk)
    else throw new Error(`KeyError: ${row.source.pk}`)
    const reference = resolve_webcake(payload, catalog as any)
    const [native, complete] = sales_amount(row.amount, webcake_shipping(row.shipping))
    const amount = vnd(native, row.currency, rates[day.slice(0, 7)])
    // Detail views (unknown-product breakdown) also need the form payload.
    out.push(payloads ? [row, reference, amount, complete, payload] : [row, reference, amount, complete])
  }
  return out
}

export async function project(base: any, team: string, period: string[], catalog: Catalog | any[]): Promise<any> {
  const names = new Map<string, string>([[UNKNOWN, UNKNOWN_NAME]])
  const cells = new Map<string, any>()
  const ck = (p: string, d: string) => `${p}\u0000${d}`
  const cell = (product: string, day: string) => {
    const k = ck(product, day)
    if (!cells.has(k)) {
      cells.set(k, { key: `${team}/${product}`, team_uuid: team, employee_uuid: product, date: day, count: null, value: null,
        ad_cost: null, cost_complete: false, sales_scope_partial: true, ratio_applicable: false })
    }
    return cells.get(k)
  }
  const add = (product: string, day: string, metric: string, amount: unknown) => {
    if (amount !== null && amount !== undefined) {
      const c = cell(product, day)
      if (metric === 'count') c[metric] = (truth(c[metric]) ? c[metric] : 0) + pyIntOf(amount)
      else c[metric] = addOrZero(c[metric], amount)
    }
  }
  for (const product of base['product_costs']['rows']) {
    const pid: string = truth(product['product_uuid']) ? product['product_uuid'] : UNKNOWN
    names.set(pid, pid !== UNKNOWN ? product['name'] : UNKNOWN_NAME)
    for (const day of product['days']) add(pid, day['date'], 'ad_cost', day['ad_cost'])
  }
  for (const [row, ref, amount, complete] of await sales_rows(base, team, period, catalog)) {
    const pid: string = truth(ref['product_uuid']) ? ref['product_uuid'] : UNKNOWN, day = String(row.date)
    names.set(pid, pid !== UNKNOWN ? ref['name'] : UNKNOWN_NAME)
    add(pid, day, 'count', 1)
    add(pid, day, 'value', amount)
    cell(pid, day)['sales_partial'] = truth(cell(pid, day)['sales_partial'] ?? false) || !complete || amount === null || amount === undefined
  }
  const historical: any[] = []
  for (const r of base['groups']['employee_date']) {
    if (truth(r['history_policy']) && r['sales_origin'] === 'sheet_history') {
      for (const item of r['history_products'] ?? []) {
        const ref = lookup(item['name'], catalog as any)
        const pid: string = truth(ref['product_uuid']) ? ref['product_uuid']! : UNKNOWN
        names.set(pid, pid !== UNKNOWN ? ref['name'] : UNKNOWN_NAME)
        add(pid, r['date'], 'count', item['count'])
        add(pid, r['date'], 'value', item['value'])
        const picked: any = {}
        for (const k of ['employee_uuid', 'employee_code', 'date', 'version', 'published_at']) picked[k] = r[k] ?? null
        historical.push({ ...picked, product_uuid: pid, product: item['name'], count: item['count'], value: item['value'] })
      }
      continue
    }
    if (r['sales_origin'] !== 'webcake' && ((r['count'] ?? null) !== null || (r['value'] ?? null) !== null)) {
      add(UNKNOWN, r['date'], 'count', r['count'] ?? null)
      add(UNKNOWN, r['date'], 'value', r['value'] ?? null)
      const picked: any = {}
      for (const k of ['employee_uuid', 'employee_code', 'date', 'count', 'value', 'version', 'published_at']) picked[k] = r[k] ?? null
      historical.push(picked)
    }
  }
  // Unassigned CPQC has no campaign labels (privacy contract); retain explicitly.
  const known_by_day = new Map<string, PyDecimal[]>()
  for (const c of cells.values()) {
    if (c['ad_cost'] !== null && c['ad_cost'] !== undefined) {
      if (!known_by_day.has(c['date'])) known_by_day.set(c['date'], [])
      known_by_day.get(c['date'])!.push(c['ad_cost'])
    }
  }
  for (const target of base['groups']['date']) {
    const day = target['key']
    const known = known_by_day.get(day) ?? []
    if ((target['ad_cost'] ?? null) !== null) {
      const remainder = PyDecimal.of(String(target['ad_cost'])).sub(decSum(known))
      if (truth(remainder) || !known.length) add(UNKNOWN, day, 'ad_cost', remainder)
    }
  }
  const products = new Set([...cells.values()].map(c => c['employee_uuid'] as string))
  // A published historical day with no sales is a confirmed zero, including
  // when filtering an employee whose product detail list is empty that day.
  const history_days = new Set(base['groups']['employee_date']
    .filter((r: any) => r['sales_origin'] === 'sheet_history' && truth(r['history_policy'])).map((r: any) => r['date']))
  for (const target of base['groups']['date']) {
    if (history_days.has(target['key']) && target['count'] === 0
        && (target['value'] ?? null) !== null && PyDecimal.of(String(target['value'])).isZero()) {
      for (const pid of products) Object.assign(cell(pid, target['key']), { count: 0, value: PyDecimal.of('0') })
    }
  }
  const rows_by_day = new Map<string, any[]>()
  for (const r of base['groups']['employee_date']) {
    if (!rows_by_day.has(r['date'])) rows_by_day.set(r['date'], [])
    rows_by_day.get(r['date'])!.push(r)
  }
  const day_costs_complete = new Map<string, boolean>()
  for (const day of period.map(String)) {
    const source_rows = rows_by_day.get(day) ?? []
    const unknown = cells.get(ck(UNKNOWN, day)) ?? {}
    // An unresolved cost/order might belong to any named product. Preserve
    // its money in totals, but do not claim a complete product ratio yet.
    day_costs_complete.set(day, source_rows.length > 0 && source_rows.every(r =>
      truth('cost_sources_complete' in r ? r['cost_sources_complete'] : (r['cost_complete'] ?? false))
      && !truth(r['ratio_scope_mismatch'])) && !['count', 'value', 'ad_cost'].some(m => truth(unknown[m])))
  }
  const order = [...products].sort((a, b) => tupleCmp([a === UNKNOWN, names.get(a)], [b === UNKNOWN, names.get(b)]))
  const daily: any[] = []
  for (const pid of order) {
    for (const day of period.map(String)) {
      const c = cell(pid, day)
      c['cost_sources_complete'] = day_costs_complete.get(day)! && pid !== UNKNOWN
      const source_rows = rows_by_day.get(day) ?? []
      c['cost_window_complete'] = source_rows.length > 0 && source_rows.every(r => truth(r['cost_window_complete'] ?? false))
      c['sales_reconciled'] = source_rows.length > 0 && source_rows.every(r => truth(r['sales_reconciled'] ?? false))
      c['sales_confirmed_zero'] = c['sales_reconciled'] && c['value'] instanceof PyDecimal && c['value'].isZero()
      c['ratio_scope'] = 'configured_sources'
      c['ratio_applicable'] = daily_ratio_available(c)
      const fmt: any = {}
      for (const m of ['value', 'ad_cost']) fmt[m] = c[m] !== null && c[m] !== undefined ? (c[m] as PyDecimal).toFixedPy() : null
      daily.push({ ...c, name: names.get(pid), employee_code: '', ...fmt })
    }
  }
  const people = order.map(p => ({ key: `${team}/${p}`, team_uuid: team, employee_uuid: p, name: names.get(p), employee_code: '' }))
  const result: any = summarize_report(daily, people, period, { [team]: true }, 'facebook_sheet')
  // Refuse a silently divergent projection, including null versus confirmed zero.
  const actualDates = result['groups']['date'], expectedDates = base['groups']['date']
  for (let i = 0; i < Math.min(actualDates.length, expectedDates.length); i++) {
    for (const metric of ['count', 'value', 'ad_cost']) {
      if (!decEq(actualDates[i][metric] ?? null, expectedDates[i][metric] ?? null)) {
        throw validationError('Chưa đối chiếu được tổng sản phẩm. Tổng hợp MKT vẫn được giữ nguyên.')
      }
    }
  }
  result['metrics'] = deepcopy(base['metrics'])
  result['groups']['date'] = deepcopy(base['groups']['date'])
  result['coverage'] = deepcopy(base['coverage'])
  result['issues'] = base['issues'] ?? []
  result['historical_sources'] = historical
  result['webcake_sales'] = base['webcake_sales'] ?? null
  return result
}

/** int(x) of a count (int or numeric text). */
function pyIntOf(v: unknown): number {
  if (typeof v === 'number') return Math.trunc(v)
  if (typeof v === 'boolean') return Number(v)
  if (v instanceof PyDecimal) return Number(v.toFixedPy().split('.')[0])
  const n = pyInt(v)
  if (n === null) throw new Error(`ValueError: invalid literal for int() with base 10: '${String(v)}'`)
  return n
}

export async function build_report(params: Record<string, any>, ctx: any): Promise<any> {
  const { report_cpqc } = await import('./cpqc.js')
  const { ads_employee_ids } = await import('./ads_participation.js')
  const [team, period, employee] = await parameters(params, ctx)
  const q = with_unit({ team, from: String(period[0]), to: String(period[period.length - 1]), view: 'product_day' }, params, ctx, team)
  if (truth(params['account'])) q['account'] = params['account']
  if (ctx['role'] === 'ads' && !truth(ctx['team_read_access'])) q['employee'] = ctx['employee_uuid']
  // A restricted Ads identity never receives a larger Team total.
  const team_base = await team_base_report(q, ctx)
  // Restricted Ads: the "Team" base already is exactly this employee's report.
  const same = truth(employee) && q['employee'] === employee
  const base = truth(employee) && !same ? await report_cpqc({ ...q, employee }, ctx) : team_base
  const result = await project(base, team, period, await load_catalog(team))
  const allowed: Set<string> = new Set(await ads_employee_ids(ctx))
  const roster: any[] = team_base['groups']['employee_uuid']
  result['ads'] = roster.filter(r => allowed.has(r['employee_uuid'])).map(r => ({ uuid: r['employee_uuid'], code: r['employee_code'], name: r['name'] }))
  result['team_metrics'] = { ...team_base['metrics'] }
  result['selected_employee'] = employee
  result['team_uuid'] = team
  result['definitions'] = ''
  // Every scaled cell above is a fresh object owned by this result: no deep copy needed.
  return project_products(result, false)
}

// What the product screen (ProductReportWorkspace → CRMAdsLedger, rankSales) reads.
export const SCREEN_ROW = ['key', 'date', 'count', 'value', 'ad_cost', 'name', 'employee_code', 'employee_uuid',
  'cost_complete', 'ratio_applicable'] as const
export const SCREEN_TOP = ['source', 'metrics', 'team_metrics', 'issues', 'ads', 'selected_employee', 'team_uuid', 'sales_display'] as const

/** Response trim only; the numbers are the ones build_report produced. */
export function screen_payload(result: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {}
  for (const k of SCREEN_TOP) if (k in result) out[k] = result[k]
  const groups = result['groups'] ?? {}
  out['groups'] = {}
  for (const name of ['employee_uuid', 'employee_date', 'date']) {
    out['groups'][name] = (groups[name] ?? []).map((row: any) => {
      const r: any = {}
      for (const k of SCREEN_ROW) if (k in row) r[k] = row[k]
      return r
    })
  }
  if ('coverage' in result) out['coverage'] = { metrics: result['coverage']['metrics'] ?? {} }
  return out
}

const product_report_get: ViewMethod = lazyDecorated(async () => {
  const { cached_report, STALE_SECONDS } = await import('./report_cache.js')
  const { micro_cached } = await import('./report_microcache.js')
  const inner = async (_view: unknown, request: Ctx) => respond(200, screen_payload(await build_report(request.query, request.auth)))
  // 26/11 load test: tab clicks repeat the same read within seconds
  return micro_cached(10)(cached_report(inner, { ttl: 600, max_bytes: 4 * 1024 * 1024, stale_ttl: STALE_SECONDS, shared: true }))
})

export const ProductReportView = defineView({
  get: (request: Ctx) => product_report_get(null, request),
})

export async function order_ids(params: Record<string, any>, ctx: any): Promise<(string | null)[]> {
  const { report_cpqc } = await import('./cpqc.js')
  const [team, period, employee] = await parameters(params, ctx)
  const pid = await product_filter(params['report_product'] ?? null, team)
  const q = with_unit({ team, from: String(period[0]), to: String(period[period.length - 1]) }, params, ctx, team)
  if (truth(employee)) q['employee'] = employee
  const base = await report_cpqc(q, ctx)
  return (await sales_rows(base, team, period, await load_catalog(team)))
    .filter(([row, ref]) => truth(row.order_id) && (truth(ref['product_uuid']) ? ref['product_uuid'] : UNKNOWN) === pid)
    .map(([row]) => row.order_id)
}

const product_sources_get: ViewMethod = lazyDecorated(async () => {
  const { cached_report } = await import('./report_cache.js')
  return cached_report(async (_view: unknown, request: Ctx) => {
    const query = request.query
    const [team, period, employee] = await parameters(query, request.auth)
    const pid = await product_filter(query['report_product'] ?? null, team)
    const page = 'page' in query ? pyInt(query['page']) : 1
    if (page === null || page < 1) throw validationError('Trang không hợp lệ.')
    const q = with_unit({ team, from: String(period[0]), to: String(period[period.length - 1]), view: 'product_day' }, query, request.auth, team)
    if (truth(employee)) q['employee'] = employee
    if (truth(query['account'])) q['account'] = query['account']
    const { report_cpqc, converted } = await import('./cpqc.js')
    const base = await report_cpqc(q, request.auth)
    const catalog = await load_catalog(team)
    if (query['kind'] === 'history') {
      const rows = (await project(base, team, period, catalog))['historical_sources']
        .filter((r: any) => ('product_uuid' in r ? r['product_uuid'] : UNKNOWN) === pid)
      for (const r of rows) scale_value(r) // same 90% display as the product table
      return respond(200, { count: rows.length, rows: rows.slice((page - 1) * 50, page * 50) })
    }
    const refs = base['groups']['employee_uuid'].filter((r: any) => truth(r['employee_uuid'])).map((r: any) => ({ uuid: r['employee_uuid'] }))
    const traces = (await converted(team, period[0], period[period.length - 1], refs, null, true, true, base['selected_account'] ?? null))[3]
    const rows: any[] = []
    const resolved = new Map<string, any>()
    const historical: string[] = base['historical_periods'] ?? []
    for (const [eid, day, entries] of traceItems(traces)) {
      if (historical.includes(day)) continue
      for (const entry of entries) {
        if (truth(entry['manual'])) continue // ADR-0112: typed costs are not campaigns
        if (!resolved.has(entry['name'])) resolved.set(entry['name'], resolve_campaign(entry['name'], catalog))
        const ref = resolved.get(entry['name'])
        if ((truth(ref['product_uuid']) ? ref['product_uuid'] : UNKNOWN) === pid) rows.push({ ...entry, employee_uuid: eid, date: day })
      }
    }
    rows.sort((a, b) => tupleCmp([a['date'], a['employee_uuid'], a['account_id'], a['campaign_id']], [b['date'], b['employee_uuid'], b['account_id'], b['campaign_id']]))
    return respond(200, {
      count: rows.length, rows: rows.slice((page - 1) * 50, page * 50),
      unassigned_ad_cost: pid === UNKNOWN ? (base['unassigned_ad_cost'] ?? null) : null,
    })
  }, {})
})

export const ProductSourcesView = defineView({
  get: (request: Ctx) => product_sources_get(null, request),
})
