// crm_domain/mkt_sales_display.py — MKT sales display only; never change source or worker calculations.
// Values are scaled with Python Decimal semantics (prec 50, exponent kept): '100' * 0.9 -> '90.0'.
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { truthy } from '../../../core/src/extra/crm-core-urllib.js'

export const POLICY = 'mkt-all-ninety-v3' // v3 (04/12/2026): Sheet and order-based reports also show 90%
export const GROUPS = ['employee_uuid', 'employee_date', 'date', 'team_uuid'] as const
const FACTOR = PyDecimal.of('0.9')

/** Decimal(str(v)) for values reports carry (strings, ints, PyDecimal). */
const dec = (v: unknown): PyDecimal => v instanceof PyDecimal ? v : PyDecimal.of(typeof v === 'number' || typeof v === 'bigint' ? v : String(v))
/** copy.deepcopy for JSON-like reports (plain objects/arrays copied; other values such as PyDecimal are immutable). */
function deepcopy<T>(v: T, memo = new Map<unknown, unknown>()): T {
  if (Array.isArray(v) || (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype)) {
    if (memo.has(v)) return memo.get(v) as T
    const out: any = Array.isArray(v) ? [] : {}
    memo.set(v, out)
    for (const [k, x] of Object.entries(v as object)) out[k] = deepcopy(x, memo)
    return out
  }
  return v
}

/** Copy only the containers project() changes: metrics and the four group lists.
 *
 * project() only sets or removes top-level keys of those cells, so a shallow copy of each cell leaves `report`
 * untouched. If one cell object appears twice, keep deepcopy so a shared cell is still scaled once. */
export function _copy_cells(report: Record<string, any>): Record<string, any> {
  const groups = report.groups ?? {}
  const cells = [report.metrics, ...GROUPS.flatMap(name => groups[name] ?? [])]
  if (new Set(cells).size !== cells.length) return deepcopy(report)
  const result: Record<string, any> = { ...report }
  result.metrics = { ...report.metrics }
  if ('groups' in report) {
    result.groups = { ...groups }
    for (const name of GROUPS) {
      if (name in groups) result.groups[name] = groups[name].map((c: any) => ({ ...c }))
    }
  }
  return result
}

const eqMarker = (a: any, b: Record<string, string>) =>
  !!a && typeof a === 'object' && !Array.isArray(a) && Object.keys(a).length === Object.keys(b).length && Object.entries(b).every(([k, v]) => a[k] === v)

export function project(report: Record<string, any>, _ctx?: unknown): Record<string, any> {
  // All viewers, including administrators, use the same approved projection.
  // The legacy ERP claim remains compatible but grants no gross exception.
  const result = truthy(report.sales_display) ? deepcopy(report) : _copy_cells(report)
  const previous = result.sales_display
  const marker = { policy: POLICY, factor: '0.9' }
  if (truthy(previous)) {
    // Do not silently scale twice or reproject a response from another viewer.
    if (!eqMarker(previous, marker)) throw new Error('MKT projection requires an unprojected report')
    return result
  }
  const cells: any[] = [result.metrics]
  for (const name of GROUPS) cells.push(...((result.groups ?? {})[name] ?? []))
  for (const cell of cells) {
    if (cell.value !== null && cell.value !== undefined) cell.value = dec(cell.value).mul(FACTOR, 50).toFixedPy()
    // Historical source aggregates are internal projection inputs; do
    // not expose gross sales or account details through the MKT response.
    for (const key of ['history_value', 'history_count', 'history_ad_cost', 'history_products', 'history_costs']) delete cell[key]
  }
  result.sales_display = marker
  return result
}

export const PRODUCT_POLICY = 'product-all-ninety-v1'

export function scale_value(cell: Record<string, any>, factor: PyDecimal | string = FACTOR): void {
  if (cell.value !== null && cell.value !== undefined) cell.value = dec(cell.value).mul(dec(factor), 50).toFixedPy()
}

/** Tổng hợp sản phẩm: same 90% sales display as MKT for every viewer (user request 16/11/2026).
 * Only displayed sales change; order counts, CPQC, stored data and order prices stay gross. */
export function project_products(report: Record<string, any>, copy = true): Record<string, any> {
  const result = copy ? deepcopy(report) : report
  const marker = { policy: PRODUCT_POLICY, factor: '0.9' }
  if (truthy(result.sales_display)) {
    if (!eqMarker(result.sales_display, marker)) throw new Error('Product projection requires an unprojected report')
    return result
  }
  const cells: any[] = [result.metrics || {}, result.team_metrics || {}]
  for (const name of GROUPS) cells.push(...((result.groups ?? {})[name] ?? []))
  cells.push(...(result.historical_sources || []))
  for (const cell of cells) scale_value(cell)
  result.sales_display = marker
  return result
}

/** ADR-0075 (user 04/12/2026: 0.9 everywhere): one displayed sales total, as a string; None stays None. */
export function ninety(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return dec(value).mul(FACTOR, 50).toFixedPy()
}
