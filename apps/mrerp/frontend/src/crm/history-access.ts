import type { CRMContext } from './crm-api'
import { monthPeriod } from './sales-period'

export function historyBounds(context: CRMContext) {
  if (context.history_window) return { min: context.history_window.min || undefined, max: context.history_window.max || undefined }
  if (context.company_scope || ['ceo', 'accountant'].includes(context.role)) return {}
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit' }).formatToParts(new Date())
  const year = Number(parts.find(p => p.type === 'year')!.value), month = Number(parts.find(p => p.type === 'month')!.value)
  const start = new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10)
  return { min: start, max: monthPeriod(`${year}-${String(month).padStart(2, '0')}`).to }
}

export function limitHistory(params: URLSearchParams, context: CRMContext) {
  const { min, max } = historyBounds(context)
  if (!min || !max) return params
  for (const key of ['from', 'to']) {
    const value = params.get(key)
    if (value && (value < min || value > max)) params.set(key, key === 'from' ? max.slice(0, 7) + '-01' : max)
  }
  const month = params.get('month')
  if (month && (month < min.slice(0, 7) || month > max.slice(0, 7))) params.set('month', max.slice(0, 7))
  return params
}

export function reviewDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day.split('-').reverse().join('/') : 'Chưa có ngày'
}
