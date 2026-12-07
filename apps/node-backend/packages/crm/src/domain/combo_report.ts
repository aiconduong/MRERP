// Port of crm_domain/combo_report.py: statistics-only sales overlay; reward rankings retain their published source.
import { currentDb } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { dates, summarize_report } from './sheet_metrics.js'
import { rate_config, sales_amount, vnd } from './sales_amount.js'

const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

interface Cell { count: number; priced_count: number; value: PyDecimal; has_amount?: boolean }

export async function apply_combo_sales(base: any, params: Record<string, any>, ctx: any): Promise<any> {
  const { allowed_team } = await import('./campaigns.js')
  const team: string = await allowed_team(ctx, params['team'] ?? null)
  const period = dates(params['from'] ?? null, params['to'] ?? null)
  const sql = [`SELECT employee_uuid, date, pricing FROM crm_domain_companyordersource
    WHERE state = 'accepted' AND order_id IS NOT NULL AND team_uuid = $1 AND date = ANY($2::date[])`]
  const args: unknown[] = [team, period]
  if (params['employee']) {
    sql.push('AND employee_uuid = $3')
    args.push(params['employee'])
  }
  const sources = (await currentDb().query<any>(sql.join(' '), args)).rows
  const people = new Map<string, any>()
  for (const p of base['groups']['employee_uuid']) {
    const identity: any = {}
    for (const k of ['key', 'team_uuid', 'employee_uuid', 'name', 'employee_code']) {
      if (!(k in p)) throw new Error(`KeyError: '${k}'`)
      identity[k] = p[k]
    }
    people.set(p['key'], identity)
  }
  const refs = new Map<string, any>()
  for (const e of ('performance_employees' in ctx ? ctx['performance_employees'] : ctx['employees'])) refs.set(e['uuid'], e)
  const teamRow = (ctx['teams'] as any[]).find(t => t['uuid'] === team)
  if (!teamRow) throw new Error('StopIteration')
  const team_name: string = teamRow['name']
  const rates: Record<string, any> = {}
  for (const month of new Set(period.map(d => String(d).slice(0, 7)))) rates[month] = await rate_config(team, month)
  const fx = rates[String(period[0]).slice(0, 7)]
  const totals = new Map<string, Cell>()
  for (const source of sources) {
    const employee = String(source.employee_uuid)
    const key = `${team}/${employee}`
    const ref = refs.get(employee) ?? {}
    if (!people.has(key)) {
      people.set(key, {
        key, team_uuid: team, employee_uuid: employee,
        name: ('name' in ref ? ref['name'] : 'Nhân sự lưu trong lịch sử') + ' · ' + team_name,
        employee_code: 'code' in ref ? ref['code'] : '',
      })
    }
    const day = String(source.date)
    const ck = `${key}\u0000${day}`
    if (!totals.has(ck)) totals.set(ck, { count: 0, priced_count: 0, value: PyDecimal.of('0') })
    const cell = totals.get(ck)!
    cell.count += 1
    const price = source.pricing
    const rate = rates[day.slice(0, 7)]
    if ((price['amount'] ?? null) !== null && vnd(PyDecimal.of('0'), price['currency'] ?? null, rate) !== null) {
      const [native, complete] = sales_amount(price['amount'], price['shipping'] ?? null)
      cell.priced_count += Number(complete)
      const money = vnd(native, price['currency'], rate)
      if (money === null) throw new TypeError("unsupported operand type(s) for +=: 'decimal.Decimal' and 'NoneType'")
      cell.value = cell.value.add(money)
      cell.has_amount = true
    }
  }
  const existing = new Map<string, any>()
  for (const r of base['groups']['employee_date']) existing.set(`${r['key']}\u0000${r['date']}`, r)
  const daily: any[] = []
  for (const [key, identity] of people) {
    for (const day of period) {
      const date = String(day)
      const sales = totals.get(`${key}\u0000${date}`)
      const row = {
        ...identity, ...(existing.get(`${key}\u0000${date}`) ?? { ad_cost: null, cost_complete: false }),
        date, count: sales ? sales.count : null,
        value: sales && sales.has_amount ? sales.value.toFixedPy() : null,
        priced_count: sales ? sales.priced_count : 0,
        sales_partial: true, ratio_applicable: false,
      }
      daily.push(row)
    }
  }
  const result: any = summarize_report(daily, [...people.values()], period, { [team]: true }, base['source'])
  for (const rows of Object.values(result['groups']) as any[][]) {
    for (const row of rows) Object.assign(row, { sales_partial: true, ratio_applicable: false })
  }
  Object.assign(result['metrics'], { sales_partial: true, ratio_applicable: false })
  result['coverage']['complete'] = false
  result['sales_fx'] = { ...fx }
  result['sales_source'] = 'accepted_company_orders'
  result['definitions'] = 'Doanh số từ tiền hàng + ship của đơn đã nhập; tỷ giá theo Team/tháng.'
  for (const key of ['issues', 'source_signature', 'accounts', 'selected_account', 'product_costs']) {
    if (key in base) result[key] = base[key]
  }
  return result
}

export async function report_combo_cpqc(params: Record<string, any>, ctx: any): Promise<any> {
  const { report_cpqc } = await import('./cpqc.js')
  return apply_combo_sales(await report_cpqc(params, ctx), params, ctx)
}
