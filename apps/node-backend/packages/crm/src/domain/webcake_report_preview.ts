// crm_domain/webcake_report_preview.py — Explicit read-only preview on the real statistics table; never publishes test money.
import { currentDb, permissionDenied, validationError } from '@mrerp/core'
import { deepcopy } from '../../../core/src/extra/crm-products-b-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { dates, summarize_report } from './sheet_metrics.js'

export async function apply_test_sales(base: Record<string, any>, params: Record<string, any>, ctx: Record<string, any>): Promise<Record<string, any>> {
  const { scoped_config } = await import('./webcake_test.js' as string)
  const c = await scoped_config(ctx)
  if (params.team !== c.team_uuid) throw permissionDenied()
  if (![null, undefined, '', 'employee_day', 'employee_uuid'].includes(params.view)) throw validationError('Bản thử dùng bảng nhân sự.')
  const result = deepcopy(base)
  const period = dates(params.from ?? null, params.to ?? null)
  let totals: { date: string; sales: PyDecimal; orders: number }[] = []
  if (!(params.employee && params.employee !== c.employee_uuid)) {
    totals = (await currentDb().query<any>(`SELECT date, sum(amount) AS sales, count(uuid)::int AS orders FROM crm_domain_webcaketestreceipt
      WHERE page_id = $1 AND employee_uuid::text = $2 AND team_uuid::text = $3 AND date = ANY($4::date[]) AND state = 'accepted'
      GROUP BY date ORDER BY date`, [c.page_id, String(c.employee_uuid), String(c.team_uuid), period])).rows
      .map(r => ({ date: String(r.date).slice(0, 10), sales: PyDecimal.of(String(r.sales)), orders: Number(r.orders) }))
  }
  if (totals.length) {
    const people: Record<string, any>[] = (result.groups.employee_uuid as any[]).map(r => {
      const out: Record<string, any> = {}
      for (const k of ['key', 'team_uuid', 'employee_uuid', 'name', 'employee_code']) {
        if (!(k in r)) throw new Error(`KeyError: '${k}'`)
        out[k] = r[k]
      }
      return out
    })
    let identity = people.find(p => p.employee_uuid === c.employee_uuid) ?? null
    if (identity === null) {
      identity = { key: c.team_uuid + '/' + c.employee_uuid, team_uuid: c.team_uuid,
        employee_uuid: c.employee_uuid, name: c.employee_code, employee_code: c.employee_code }
      people.push(identity)
    }
    const daily: Record<string, any>[] = result.groups.employee_date
    for (const day of period) {
      if (!daily.some(r => r.key === identity!.key && r.date === day)) {
        daily.push({ ...identity, date: day, value: null, count: null, ad_cost: null, cost_complete: false })
      }
    }
    for (const part of totals) {
      const row = daily.find(r => r.key === identity!.key && r.date === part.date)
      if (!row) throw new Error('StopIteration')
      row.value = PyDecimal.of(row.value ? String(row.value) : '0').add(part.sales).toString()
      row.count = (row.count || 0) + part.orders
    }
    const summary = summarize_report(daily, people, period, { [c.team_uuid]: true }, base.source)
    Object.assign(result, summary)
  }
  result.test_preview = {
    employee_code: c.employee_code, order_count: totals.reduce((n, r) => n + r.orders, 0),
    sales: totals.reduce((s, r) => s.add(r.sales), PyDecimal.of(0)).toString(), currency: 'VND',
  }
  // Test revenue must not look like a verified advertising efficiency metric.
  result.metrics.ratio_applicable = false
  for (const rows of Object.values(result.groups as Record<string, any[]>)) {
    for (const row of rows) row.ratio_applicable = false
  }
  return result
}
