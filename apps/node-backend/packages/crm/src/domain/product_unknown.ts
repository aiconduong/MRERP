// Port of crm_domain/product_unknown.py: what sits in "Chưa xác định sản phẩm", grouped so accounting can reconcile it.
//
// Read-only breakdown of the same projection as the product report. Every amount comes from the sources the report
// already sums, so the groups add up exactly to the report's unknown row; a remainder (e.g. cost not yet assigned to
// a person) is shown as its own group, never silently dropped. Leaders/CEO may add the raw name as an alias of an
// existing product (audited, Team-scoped).
import { type Ctx, atomic, currentDb, defineView, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyHead, pyLength, pySplitJoin, pyUuid } from '../../../core/src/extra/crm-sales-py.js'
import { pyStr } from '../../../core/src/extra/crm-webcake-a-py.js'
import { createAudit, writeLock } from '../../../core/src/extra/crm-facebook-helpers.js'
import { dec, decSum, traceItems, truth, tupleCmp } from '../../../core/src/extra/crm-products-b-py.js'
import { PLACEHOLDERS, PURCHASE, campaign_body, campaign_candidate, key, load_catalog, product_name_fields, resolve_campaign, webcake_evidence } from './product_mapping.js'
import { UNKNOWN, lazyDecorated, parameters, project, sales_rows, team_base_report, with_unit, type ViewMethod } from './product_report.js'
import { PRODUCT_POLICY } from './mkt_sales_display.js'

const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

export const REASONS: Record<string, string> = {
  unknown_product: 'Tên sản phẩm chưa có trong danh mục',
  explicit_product_unmapped: 'Tên sản phẩm chưa có trong danh mục',
  ambiguous_alias: 'Tên trùng với nhiều sản phẩm trong danh mục',
  multiple_selections: 'Khách chọn nhiều gói',
  conflicting_product_fields: 'Các trường sản phẩm trên form mâu thuẫn',
  missing_selection: 'Form không có trường sản phẩm',
  combo_primary_unknown: 'Đơn combo, chưa xác định sản phẩm chính',
  invalid_campaign_format: 'Tên campaign sai mẫu MÃNV-VIT-SẢN PHẨM',
  unrecognized_campaign_suffix: 'Không đọc được tên sản phẩm trong tên campaign',
  sheet_no_product: 'Doanh số từ Sheet, không có chi tiết sản phẩm',
  unassigned_cost: 'Chi phí chưa gán nhân sự hoặc chưa có tên campaign',
}
export const ASSIGNABLE = new Set(['unknown_product', 'explicit_product_unmapped'])

export function _money(value: PyDecimal): string {
  return value.toFixedPy()
}

export function _raw_order_product(payload: any): string {
  const [explicit, choices] = webcake_evidence(truth(payload) ? payload : {})
  for (const [, value] of explicit as [string, unknown][]) {
    if (typeof value === 'string' && !PLACEHOLDERS.has(key(value))) return pyHead(pySplitJoin(value), 200)
  }
  if (choices.length) return pyHead(choices.map(([, v]) => pySplitJoin(v.split('=')[0])).join(' / '), 200)
  const named = product_name_fields(truth(payload) ? payload : {}) // Trend forms (01/12/2026)
  return named.length === 1 ? pyHead(named[0][1], 200) : ''
}

interface Group { raw: string; reason_code: string; reason: string; assignable: boolean; count: number; amount: any; rows: any[]; gross?: string }

export function _group(groups: Map<string, Group>, raw: string, reason: string, count: number, amount: PyDecimal, row: any): void {
  const k = `${raw}\u0000${reason}`
  if (!groups.has(k)) {
    groups.set(k, { raw, reason_code: reason, reason: REASONS[reason], assignable: ASSIGNABLE.has(reason) && truth(raw),
      count: 0, amount: PyDecimal.of('0'), rows: [] })
  }
  const g = groups.get(k)!
  g.count += count
  g.amount = (g.amount as PyDecimal).add(amount)
  g.rows.push(row)
}

/** factor: the product table's sales display factor (90%); gross order values are kept alongside. */
export function _finish(groups: Map<string, Group>, factor: PyDecimal | null = null): any[] {
  const out = [...groups.values()].sort((a, b) => tupleCmp([(a.amount as PyDecimal).neg(), a.raw], [(b.amount as PyDecimal).neg(), b.raw]))
  for (const g of out) {
    if (factor !== null) {
      g.gross = _money(g.amount)
      g.amount = _money((g.amount as PyDecimal).mul(factor))
      for (const r of g.rows) {
        r.gross = r.amount
        r.amount = _money(dec(r.amount).mul(factor))
      }
    } else {
      g.amount = _money(g.amount)
    }
    g.rows.sort((a, b) => tupleCmp([truth(a.date) ? a.date : '', truth(a.label) ? a.label : ''], [truth(b.date) ? b.date : '', truth(b.label) ? b.label : '']))
  }
  return out
}

export async function breakdown(params: Record<string, any>, ctx: any): Promise<Record<string, any>> {
  const { report_cpqc, converted } = await import('./cpqc.js')
  const [team, period, employee] = await parameters(params, ctx)
  // Prod 01/12/2026: keep the GG/FB unit, as the product table does, or a GG popup shows the FB numbers.
  const q = with_unit({ team, from: String(period[0]), to: String(period[period.length - 1]), view: 'product_day' }, params, ctx, team)
  if (truth(params['account'])) q['account'] = params['account']
  if (ctx['role'] === 'ads' && !truth(ctx['team_read_access'])) q['employee'] = ctx['employee_uuid']
  const base = truth(employee) ? await report_cpqc({ ...q, employee }, ctx) : await team_base_report(q, ctx)
  const catalog = await load_catalog(team)
  const projection = await project(base, team, period, catalog)
  const unknown_cells = projection['groups']['employee_date'].filter((r: any) => r['employee_uuid'] === UNKNOWN)
  const report: Record<string, PyDecimal> = {}
  for (const m of ['value', 'ad_cost']) report[m] = decSum(unknown_cells.filter((r: any) => (r[m] ?? null) !== null).map((r: any) => r[m]))
  const report_count = unknown_cells.filter((r: any) => (r['count'] ?? null) !== null).reduce((s: number, r: any) => s + Number(r['count']), 0)
  const people = new Map<string, string>()
  const codeOf = (u: string) => (people.has(u) ? people.get(u) : '')
  for (const e of ('performance_employees' in ctx ? ctx['performance_employees'] : ctx['employees'])) people.set(e['uuid'], 'code' in e ? e['code'] : '')

  // Sales: Webcake orders that resolved to no product.
  const sales = new Map<string, Group>()
  for (const [row, ref, amount, , payload] of await sales_rows(base, team, period, catalog, true)) {
    if (truth(ref['product_uuid'])) continue
    const reason = ref['reason'] in REASONS ? ref['reason'] : 'unknown_product'
    const raw = _raw_order_product(payload)
    const source = row.source
    const money = truth(amount) ? amount as PyDecimal : PyDecimal.of('0')
    _group(sales, raw, reason, 1, money, {
      kind: 'order', label: truth(source.display_id) ? `WC-${source.display_id}` : 'Đơn Webcake',
      detail: source.page_name || '', employee: codeOf(String(row.binding.employee_uuid)),
      date: String(row.date), amount: _money(money), order_id: truth(row.order_id) ? String(row.order_id) : '',
    })
  }
  // Sales: Sheet days (current or historical) without a product split.
  for (const item of projection['historical_sources']) {
    if (('product_uuid' in item ? item['product_uuid'] : UNKNOWN) !== UNKNOWN || (item['value'] ?? null) === null) continue
    const raw = truth(item['product']) ? item['product'] : ''
    const reason = truth(raw) ? 'unknown_product' : 'sheet_no_product'
    const value = dec(item['value'])
    _group(sales, raw, reason, truth(item['count']) ? Number(item['count']) : 0, value, {
      kind: 'sheet', label: 'Sheet', detail: truth(item['version']) ? 'Bản đã công bố' : '',
      employee: 'employee_code' in item ? item['employee_code'] : '', date: item['date'] ?? null, amount: _money(value),
    })
  }

  // Cost: campaigns of assigned people whose name maps to no product.
  const costs = new Map<string, Group>()
  const refs = base['groups']['employee_uuid'].filter((r: any) => truth(r['employee_uuid'])).map((r: any) => ({ uuid: r['employee_uuid'] }))
  const traces = (await converted(team, period[0], period[period.length - 1], refs, null, true, true, base['selected_account'] ?? null))[3]
  const resolved = new Map<string, any>()
  const historical: string[] = base['historical_periods'] ?? []
  for (const [eid, day, entries] of traceItems(traces)) {
    if (historical.includes(day)) continue
    for (const entry of entries) {
      if (truth(entry['manual'])) continue // ADR-0112: a typed cost names its product
      const name: string = entry['name']
      if (!resolved.has(name)) resolved.set(name, resolve_campaign(name, catalog))
      const ref = resolved.get(name)
      if (truth(ref['product_uuid'])) continue
      const reason = ref['reason'] in REASONS ? ref['reason'] : 'unknown_product'
      const candidate = campaign_candidate(name)
      const raw = truth(candidate) ? candidate : (reason === 'invalid_campaign_format' ? '' : campaign_body(name))
      const amount = dec(entry['amount'])
      _group(costs, raw, reason, 1, amount, {
        kind: 'campaign', label: name, detail: 'account_id' in entry ? entry['account_id'] : '',
        employee: codeOf(eid), date: day, amount: _money(amount),
      })
    }
  }
  const traced = decSum([...costs.values()].map(g => g.amount))
  const remainder = report['ad_cost'].sub(traced)
  if (truth(remainder)) {
    // Same remainder the report keeps: cost without a person or campaign label (privacy contract).
    _group(costs, '', 'unassigned_cost', 0, remainder, {
      kind: 'unassigned', label: 'Chi phí chưa gán', detail: '', employee: '', date: '', amount: _money(remainder),
    })
  }
  const sales_total = decSum([...sales.values()].map(g => g.amount))
  const sales_count = [...sales.values()].reduce((s, g) => s + g.count, 0)
  const can_assign = can_assign_products(ctx, team)
  const products = can_assign
    ? (await currentDb().query<any>('SELECT uuid, name, version FROM crm_domain_productreference WHERE team_uuid = $1 ORDER BY name', [team])).rows
    : []
  const factor = PyDecimal.of('0.9') // same display as the product table (mkt_sales_display.project_products)
  const cost_count = [...costs.values()].reduce((s, g) => s + g.count, 0)
  return {
    team, from: String(period[0]), to: String(period[period.length - 1]), sales_display: { policy: PRODUCT_POLICY, factor: factor.toString() },
    report: { count: report_count, value: _money(report['value'].mul(factor)), gross: _money(report['value']), ad_cost: _money(report['ad_cost']) },
    sales: {
      count: sales_count, amount: _money(sales_total.mul(factor)), gross: _money(sales_total),
      groups: _finish(sales, factor),
      matches: sales_total.eq(report['value']) && sales_count === report_count,
    },
    costs: { count: cost_count, amount: _money(report['ad_cost']), groups: _finish(costs), matches: true },
    can_assign,
    products: products.map((p: any) => ({ uuid: String(p.uuid), name: p.name, version: p.version })),
  }
}

/** ctx['role'] == 'ceo' or (Leader and (no Team read access or the Team is writable)). */
function can_assign_products(ctx: any, team: string): boolean {
  return ctx['role'] === 'ceo' || (ctx['role'] === 'leader' && (
    !truth(ctx['team_read_access']) || (ctx['write_teams'] ?? []).some((t: any) => t['uuid'] === team)))
}

const unknown_product_get: ViewMethod = lazyDecorated(async () => {
  const { cached_report } = await import('./report_cache.js')
  return cached_report(async (_view: unknown, request: Ctx) => respond(200, await breakdown(request.query, request.auth)), { max_bytes: 4 * 1024 * 1024 })
})

export const UnknownProductView = defineView({
  get: (request: Ctx) => unknown_product_get(null, request),
})

const isPlainDict = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Add one raw name as an alias of an existing product of the Team (Leader of the Team or CEO). */
export const ProductAliasView = defineView({
  async post(request: Ctx) {
    const ctx = request.auth
    const data: Record<string, any> = isPlainDict(request.data) ? request.data : {}
    const fields = Object.keys(data)
    if (fields.length !== 4 || !['team', 'product', 'alias', 'version'].every(k => fields.includes(k))) {
      throw validationError('Thiếu thông tin gán sản phẩm.')
    }
    const { allowed_team } = await import('./campaigns.js')
    const team: string = await allowed_team(ctx, data['team'] ?? null)
    if (!can_assign_products(ctx, team)) throw permissionDenied('Chỉ Leader của Team hoặc CEO được gán sản phẩm.')
    const alias = pySplitJoin(pyStr(truth(data['alias']) ? data['alias'] : ''))
    if (!alias || pyLength(alias) > 200 || PLACEHOLDERS.has(key(alias)) || PURCHASE.test(alias)) throw validationError('Tên gán không hợp lệ.')
    let product: string
    try {
      product = pyUuid(pyStr(data['product'] ?? null))
    } catch {
      throw validationError('Sản phẩm không hợp lệ.')
    }
    if (typeof data['version'] !== 'number' || !Number.isInteger(data['version'])) throw validationError('Thiếu phiên bản sản phẩm.')
    return atomic(async () => {
      await writeLock()
      const db = currentDb()
      const row = (await db.query<any>('SELECT * FROM crm_domain_productreference WHERE uuid = $1 AND team_uuid = $2 LIMIT 1 FOR UPDATE', [product, team])).rows[0]
      if (row === undefined) throw permissionDenied('Sản phẩm ngoài Team.')
      if (row.version !== data['version']) return respond(409, { detail: 'Sản phẩm vừa được sửa. Tải lại rồi gán lại.' })
      const wanted = key(alias)
      const aliases: any[] = row.aliases
      if (new Set([key(row.name), ...aliases.map(a => key(a))]).has(wanted)) {
        return respond(200, { uuid: String(row.uuid), version: row.version, aliases })
      }
      const others = (await db.query<any>('SELECT name, aliases FROM crm_domain_productreference WHERE team_uuid = $1 AND NOT uuid = $2', [team, row.uuid])).rows
      for (const other of others) {
        if (new Set([key(other.name), ...(other.aliases as any[]).map(a => key(a))]).has(wanted)) {
          throw validationError('Tên này đang thuộc một sản phẩm khác của Team.')
        }
      }
      const before = { aliases, version: row.version }
      const next = [...aliases, alias]
      const version = row.version + 1
      const evidence = { reason: 'Gán từ bảng Chưa xác định sản phẩm', actor: ctx['employee_uuid'], type: 'leader_alias' }
      await db.query('UPDATE crm_domain_productreference SET aliases = $2, version = $3, evidence = $4, updated_at = $5 WHERE uuid = $1',
        [row.uuid, JSON.stringify(next), version, JSON.stringify(evidence), now()])
      await createAudit({
        actor_uuid: ctx['employee_uuid'], action: 'product.reference.aliases', kind: 'product', object_uuid: String(row.uuid),
        before, after: { aliases: next, version, team }, reason: 'Gán từ bảng Chưa xác định sản phẩm',
      })
      return respond(200, { uuid: String(row.uuid), version, aliases: next })
    })
  },
})
