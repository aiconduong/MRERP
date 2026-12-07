// crm_domain/review_filters.py: shared person/day filters for review lists and their badge counts.
// Call only after applying authorization scope; filters never grant access.
// Node port: like policy.scope / history_access.visible, returns a SQL condition over the caller's row instead of a
// filtered queryset. `qs` is the model name (passed to ads_units.unit_filter); `alias` qualifies the columns.
import { validationError } from '@mrerp/core'
import { pyDateFromIso } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { pyUuid } from '../../../core/src/extra/crm-sales-py.js'
import { unit_filter } from './ads_units.js'

export function review_filters(qs: string | { name: string }, params: Record<string, any>,
  { day_field = 'date', ctx = null, alias }: { day_field?: string; ctx?: any; alias?: string } = {}): string {
  const col = (name: string) => (alias && !name.includes('.') ? `${alias}.${name}` : name)
  const parts: string[] = []
  if (ctx !== null && ctx !== undefined) {
    // ADR-0092: the selected Ads unit, and the viewer's own unit when limited to one.
    const unit = unit_filter(qs, ctx, params, 'employee_uuid', { alias })
    if (unit !== 'TRUE') parts.push(unit)
  }
  for (const key of ['team', 'employee']) {
    const raw = params[key]
    if (!raw) continue
    if (key === 'employee' && raw === 'unassigned') { parts.push(`${col('employee_uuid')} IS NULL`); continue }
    let value: string
    try { value = pyUuid(raw) } catch { throw validationError('Bộ lọc Team/nhân sự không hợp lệ.') }
    parts.push(`${col(key + '_uuid')} = '${value}'`)
  }
  const days: Record<string, string> = {}
  for (const [key, op] of [['from', '>='], ['to', '<=']] as const) {
    if (params[key]) {
      try { days[key] = pyDateFromIso(params[key]) } catch { throw validationError('Ngày lọc không hợp lệ.') }
      parts.push(`${col(day_field)} ${op} '${days[key]}'`)
    }
  }
  if ('from' in days && 'to' in days && days.from > days.to) throw validationError('Ngày bắt đầu phải trước ngày kết thúc.')
  return parts.length ? `(${parts.join(' AND ')})` : 'TRUE'
}
