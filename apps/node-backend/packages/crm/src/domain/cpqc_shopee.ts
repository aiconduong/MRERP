// ADR-0176: the Shopee numbers inside the main CPQC table (whole Team and FB unit), so the Team total, Bảng xếp hạng
// and Top doanh số (which read report_cpqc) count them too.
//
// Each Shopee cell of a shop holder (ADR-0149: shop -> person, latest valid_from) is added to that person's day:
// - Shopee Ads cost ("Chi phí Dịch vụ Hiển thị", VND at the Team's month rate) -> ad_cost;
// - Shopee orders (order date, canceled ones left out) -> count, their total -> value (full amount; the 90% of
//   ADR-0075 is applied where the table is shown, as for Webcake).
// A shop nobody holds goes to the Team's "Chưa nhận diện" row. The GG unit and a single Facebook account filter show no
// Shopee numbers. A currency with no month rate leaves the day incomplete (cost_complete false), never a fake 0.
//
// Still a guess, to check against the live app (ADR-0149 Consequences): Shopee field names, and that CANCELLED /
// IN_CANCEL are the only canceled statuses (shopee_report.CANCELED_STATUSES).
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'

export const SHOPEE_DEFINITION = ' Cộng Shopee: chi phí Dịch vụ Hiển thị × tỷ giá tháng vào CPQC, đơn Shopee (ngày đặt, bỏ đơn huỷ) vào đơn/doanh số của người giữ shop.'

/** Hung 21/12/2026: Shopee has no Sheet ("toàn bộ chi phí hiển thị trên đó"), so its orders count on every day,
 * Sheet day or not (unlike Webcake, 09/12/2026). Switch off if a Team ever types Shopee orders into its Sheet. */
export const SHOPEE_SALES_ON_SHEET_DAYS = true

const D0 = () => PyDecimal.of('0')
const round = (d: PyDecimal) => d.quantize('1', 'ROUND_HALF_UP', 50).toFixedPy()
const present = (v: unknown) => v !== null && v !== undefined && v !== ''

export interface ShopeeScope {
  team: string
  unit: string
  selected_account: string | null
  /** whole-Team view: rows may be added for any holder and for "Chưa nhận diện" */
  show_unassigned: boolean
  /** the one person a limited view shows (an Ads person's own row, or the employee filter) */
  only_employee: string | null
  /** uuid -> ERP person (current and former) for the name of an added row */
  named: Map<string, any>
  /** people this table never lists (FB unit of a split Team: the Ads Google staff) */
  exclude?: Set<string>
}

export async function apply_shopee(result: Record<string, any>, period: string[], scope: ShopeeScope): Promise<Record<string, any>> {
  if (scope.unit === 'GG' || scope.selected_account) return result
  period = period.map(d => String(d).slice(0, 10))
  const { shopee_cells } = await import('./shopee_report_view.js')
  const { cells, issues } = await shopee_cells(scope.team, period)
  if (!cells.size) return result
  const { UNASSIGNED, UNRECOGNIZED } = await import('./cpqc.js')
  const { person_refs, summarize_report } = await import('./sheet_metrics.js')
  const { daily_ratio_available } = await import('./report_ratios.js')
  const people: any[] = person_refs(result.groups.employee_uuid)
  const daily: any[] = result.groups.employee_date.map((r: any) => ({ ...r }))
  const unassignedKey = `${scope.team}/${UNASSIGNED}`
  const idOf = (r: any) => (r.employee_uuid === null || r.employee_uuid === undefined) ? (String(r.key ?? '') === unassignedKey ? '' : null) : String(r.employee_uuid)
  const rowAt = new Map<string, any>()
  for (const r of daily) { const id = idOf(r); if (id !== null) rowAt.set(`${id}|${String(r.date).slice(0, 10)}`, r) }
  const visible = new Set(people.map(idOf).filter((id): id is string => id !== null))
  const allowed = (id: string) => !scope.exclude?.has(id) && (scope.show_unassigned || (id !== '' && id === scope.only_employee))
  const sheet_days = SHOPEE_SALES_ON_SHEET_DAYS ? new Set<string>() : await (await import('./webcake_reporting.js')).sheet_covered_days(scope.team, period)

  const ids = [...new Set([...cells.keys()].map(k => k.split('|')[0]))].filter(allowed).sort()
  for (const id of ids) {
    if (visible.has(id)) continue
    // A holder (or unheld shop) with Shopee numbers but no row yet: same shape as cpqc's added rows.
    const person = id
      ? { key: `${scope.team}/${id}`, employee_uuid: id, team_uuid: scope.team,
          name: scope.named.get(id)?.['name'] || 'Nhân sự trong lịch sử', employee_code: scope.named.get(id)?.['code'] ?? '' }
      : { key: unassignedKey, employee_uuid: null, team_uuid: scope.team, name: UNRECOGNIZED, employee_code: '' }
    people.push(person)
    for (const day of period) {
      const row = { ...person, date: day, value: null, count: null, ad_cost: null, cost_complete: true, ratio_applicable: false }
      daily.push(row)
      rowAt.set(`${id}|${day}`, row)
    }
    visible.add(id)
  }
  if (!ids.length) return result
  for (const id of ids) for (const day of period) {
    const c = cells.get(`${id}|${day}`)
    if (!c) continue
    const row = rowAt.get(`${id}|${day}`)
    const sales = !sheet_days.has(day)
    row.shopee = { ad_cost: c.complete ? round(c.cost) : null, count: c.orders, value: c.complete ? round(c.revenue) : null,
      complete: c.complete, sales_counted: sales }
    if (c.complete) row.ad_cost = round((present(row.ad_cost) ? PyDecimal.of(String(row.ad_cost)) : D0()).add(c.cost, 50))
    else row.cost_complete = false
    if (sales && c.orders) {
      row.count = (present(row.count) ? Number(row.count) : 0) + c.orders
      if (c.complete) row.value = round((present(row.value) ? PyDecimal.of(String(row.value)) : D0()).add(c.revenue, 50))
      else row.sales_partial = true
    }
    row.ratio_applicable = daily_ratio_available(row)
  }
  const out: Record<string, any> = { ...result, ...summarize_report(daily, people, period, { [scope.team]: true }, result.source) }
  // person_refs keeps only the identity keys: give the rebuilt person rows back their labels (former, …).
  const before = new Map<string, any>(result.groups.employee_uuid.map((p: any) => [String(p.key), p]))
  for (const p of out.groups.employee_uuid) {
    const old = before.get(String(p.key))
    if (old) for (const k of ['former']) if (k in old && !(k in p)) p[k] = old[k]
  }
  out.definitions = String(result.definitions ?? '') + SHOPEE_DEFINITION
  out.issues = [...new Set([...(result.issues ?? []), ...issues])].sort()
  out.shopee_included = true
  return out
}
