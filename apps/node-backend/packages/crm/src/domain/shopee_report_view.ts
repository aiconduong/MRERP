// ADR-0149: the Shopee table of the cost report. One row per person holding a shop (plus "Chưa nhận diện" for
// shops nobody holds), one cell per day: Shopee Ads cost (converted at the Team's month rate box, like Google),
// Shopee orders and their revenue. Revenue is shown at 90% (ADR-0075); CPQC = cost ÷ orders.
import { type Ctx, defineView, permissionDenied, respond } from '@mrerp/core'
import { pyDiv } from '../../../core/src/extra/crm-cpqc-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { dates } from './sheet_metrics.js'

const NO_STORE = { 'Cache-Control': 'no-store' }
const D0 = () => PyDecimal.of('0')

export interface ShopeeDay { employee_uuid: string | null; date: string; cost: string; currency: string; orders: number; revenue: string }

export interface ShopeeCell { cost: PyDecimal; orders: number; revenue: PyDecimal; complete: boolean }

/** The Team's Shopee numbers per `${employee_uuid ?? ''}|${day}`, in VND at the Team's month rate box (full revenue,
 * not the 90% shown). A currency with no month rate leaves the cell incomplete: its money is not counted. Shared by
 * the Shopee table and the main CPQC table (cpqc_shopee.ts, ADR-0176). */
export async function shopee_cells(team: string, period: string[]): Promise<{ cells: Map<string, ShopeeCell>; issues: string[] }> {
  const { shopee_days } = await import('./shopee_report.js')
  const { rate_config } = await import('./sales_amount.js')
  const start = period[0], end = period[period.length - 1]
  const rows: ShopeeDay[] = await shopee_days(team, start, end)
  const rates = new Map<string, Record<string, string>>()
  const issues = new Set<string>()
  const cells = new Map<string, ShopeeCell>()
  for (const r of rows) {
    const month = String(r.date).slice(0, 7)
    if (!rates.has(month)) rates.set(month, { ...(await rate_config(team, month)).rates })
    const rate = rates.get(month)![r.currency] ?? (r.currency === 'VND' ? '1' : undefined)
    const key = `${r.employee_uuid ?? ''}|${String(r.date).slice(0, 10)}`
    const cell = cells.get(key) ?? { cost: D0(), orders: 0, revenue: D0(), complete: true }
    if (rate === undefined) {
      issues.add(`Chưa có tỷ giá ${r.currency} của tháng ${month}; chi phí và doanh số Shopee bằng ${r.currency} chưa được tính.`)
      cell.complete = false
    } else {
      cell.cost = cell.cost.add(PyDecimal.of(String(r.cost || '0')).mul(PyDecimal.of(rate), 50))
      cell.revenue = cell.revenue.add(PyDecimal.of(String(r.revenue || '0')).mul(PyDecimal.of(rate), 50))
    }
    cell.orders += Number(r.orders || 0)
    cells.set(key, cell)
  }
  return { cells, issues: [...issues].sort() }
}

export async function shopee_table(ctx: Record<string, any>, team: string, period: string[]) {
  const { ninety } = await import('./mkt_sales_display.js')
  const { cells, issues } = await shopee_cells(team, period)
  const everyone: any[] = [...(ctx['performance_employees'] ?? ctx['employees'] ?? []), ...(ctx['former_employees'] ?? [])]
  const named = new Map<string, any>(everyone.map(e => [String(e['uuid']), e]))
  const ids = [...new Set([...cells.keys()].map(k => k.split('|')[0]))]
  const people = ids.map(id => {
    const who = id ? named.get(id) ?? {} : {}
    return { employee_uuid: id || null, name: id ? who['name'] || 'Nhân sự trong lịch sử' : 'Chưa nhận diện', employee_code: id ? who['code'] ?? '' : '' }
  }).sort((a, b) => (a.employee_uuid === null ? 1 : 0) - (b.employee_uuid === null ? 1 : 0) || String(a.name).localeCompare(String(b.name), 'vi'))
  const round = (d: PyDecimal) => d.quantize('1', 'ROUND_HALF_UP', 50).toFixedPy()
  const daily = []
  for (const p of people) for (const day of period) {
    const c = cells.get(`${p.employee_uuid ?? ''}|${day}`)
    if (!c) continue
    // A cell missing a month rate shows no money (never a 0 that looks real).
    daily.push({ employee_uuid: p.employee_uuid, date: day, ad_cost: c.complete ? round(c.cost) : null, count: c.orders,
      value: c.complete ? ninety(round(c.revenue)) : null,
      cpqc: c.complete && c.orders ? round(pyDiv(c.cost, PyDecimal.of(String(c.orders)), 50)) : null, complete: c.complete })
  }
  return { people, daily, issues,
    definitions: 'CPQC Shopee = chi phí Dịch vụ Hiển thị của shop × tỷ giá tháng ÷ số đơn Shopee (theo ngày đặt, bỏ đơn huỷ) của người giữ shop. Doanh số hiển thị 90%.' }
}

export const ShopeeReportView = defineView({
  async get(request: Ctx) {
    const ctx = request.auth
    if (ctx['role'] === 'accountant' && !ctx['team_read_access']) throw permissionDenied()
    const { allowed_team } = await import('./campaigns.js')
    const team: string = await allowed_team(ctx, request.query['team'] ?? null)
    const period = dates(request.query['from'] ?? null, request.query['to'] ?? null)
    const result = await shopee_table(ctx, team, period)
    const readsTeam = Boolean(ctx['team_read_access']) || ['ceo', 'leader', 'rewards_reader'].includes(ctx['role'])
    if (!readsTeam) { // an Ads person sees only their own row
      const own = String(ctx['employee_uuid'] ?? '')
      result.people = result.people.filter(p => p.employee_uuid === own)
      result.daily = result.daily.filter(d => d.employee_uuid === own)
      result.issues = result.daily.some(d => !d.complete) ? ['Có ngày thiếu tỷ giá tháng; chi phí và doanh số Shopee của ngày đó chưa được tính.'] : []
    }
    return respond(200, { team, from: period[0], to: period[period.length - 1], ...result }, NO_STORE)
  },
})
