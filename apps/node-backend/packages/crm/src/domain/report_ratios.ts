// crm_domain/report_ratios.py — ratios use matching report-day coverage, including the current day.
import { now } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyFloatStr } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { truthy } from '../../../core/src/extra/crm-core-urllib.js'

export const RATIO_VERSION = 'displayed-total-ratio-v7'

/** Python str(v) for the values report rows carry. */
function pystr(v: unknown): string {
  if (v === null || v === undefined) return 'None'
  if (v === true) return 'True'
  if (v === false) return 'False'
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : pyFloatStr(v)
  return String(v)
}
/** Decimal(str(v)), or null where Python raises InvalidOperation/ValueError/TypeError. */
function dec(v: unknown): PyDecimal | null {
  if (v instanceof PyDecimal) return v
  try { return PyDecimal.of(pystr(v)) } catch { return null }
}
const get = (row: Record<string, any>, key: string, fallback: unknown = null) => key in row ? row[key] : fallback

export function daily_ratio_available(row: Record<string, any>, { positive_sales = false }: { positive_sales?: boolean } = {}): boolean {
  void positive_sales
  if (truthy(row.sales_partial) || truthy(row.sales_overlap_pending) || truthy(row.ratio_scope_mismatch)
      || !truthy(get(row, 'cost_sources_complete', get(row, 'cost_complete', false)))) return false
  const cost = dec(row.ad_cost)
  const sales = truthy(row.sales_confirmed_zero) ? PyDecimal.of('0') : dec(row.value)
  if (!cost || !sales) return false
  return cost.isFinite() && sales.isFinite() && cost.ge('0') && sales.ge('0')
}

/** Today in Asia/Ho_Chi_Minh (+07:00). */
function today(): string {
  const t = new Date(now().getTime() + 7 * 3600_000)
  return t.toISOString().slice(0, 10)
}

export function period_rows(rows: Record<string, any>[]): Record<string, any>[] {
  const day = today()
  // Future empty cells have no business window yet; a recorded future value
  // still blocks rather than being silently dropped from displayed totals.
  return rows.filter(r => !truthy(r.date) || r.date <= day
    || ['ad_cost', 'value', 'count'].some(k => r[k] !== null && r[k] !== undefined))
}

export function daily_total_available(rows: Record<string, any>[]): boolean {
  const relevant = period_rows(rows).filter(r => ['ad_cost', 'value', 'count'].some(k => r[k] !== null && r[k] !== undefined))
  return relevant.length > 0 && relevant.every(r => daily_ratio_available(r))
}

export function confirmed_zero_total(rows: Record<string, any>[]): boolean {
  return daily_total_available(rows) && period_rows(rows).every(r => {
    if (truthy(r.sales_confirmed_zero)) return true
    if (r.value === null || r.value === undefined) return false
    const v = dec(r.value)
    if (!v) throw new Error('decimal.InvalidOperation')
    return v.eq('0')
  })
}

/** Totals divide the displayed sums; coverage remains separate metadata. */
export function aggregate_ratio_available(values: Record<string, any>): boolean {
  const numbers = ['ad_cost', 'value'].map(k => dec(values[k]))
  if (numbers.some(n => n === null)) return false
  return numbers.every(n => n!.isFinite() && n!.ge('0'))
}
