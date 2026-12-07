// Port of leave_domain/attendance_summary.py: HR month totals, with explicit audited overrides separate from source data.
import { createHash } from 'node:crypto'
import { PyDecimal, pyMin } from '../../../core/src/extra/erp-leave-a-pydecimal.js'
import { timing } from './hr_month_parser.js'

export const FIELDS = ['workdays', 'leave_days', 'late_days', 'early_days'] as const

/** An AttendanceRecord as these helpers read it (pk = uuid). */
export interface SummaryRecord { uuid: string; version: number; date: string; data: Record<string, any> }

const truthy = (v: unknown) => !(v === null || v === undefined || v === false || v === 0 || v === '' ||
  (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0))

export function workday_limit(records: SummaryRecord[]): PyDecimal | null {
  const limits = records.filter(r => truthy(r.data.hr_month_summary) && r.data.hr_max_workdays !== null && r.data.hr_max_workdays !== undefined)
    .map(r => PyDecimal.from(r.data.hr_max_workdays))
  return limits.length ? pyMin(...limits) : null
}

export function cap_workdays(values: Record<string, any>, limit: PyDecimal | null): Record<string, any> {
  const result: Record<string, any> = { ...values }
  if (limit !== null && result.workdays !== null && result.workdays !== undefined) {
    result.workdays = pyMin(PyDecimal.from(result.workdays), limit).toString()
  }
  return result
}

/** json.dumps(sorted((str(pk), version) ...)) hashed with sha256. */
export function revision(records: SummaryRecord[]): string {
  const items = records.map(r => [String(r.uuid), r.version] as [string, number])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]))
  const json = '[' + items.map(([k, v]) => `[${JSON.stringify(k)}, ${v}]`).join(', ') + ']'
  return createHash('sha256').update(json, 'utf8').digest('hex')
}

/** [source, values (source + overrides, capped), overrides, edit] */
export function summary_values(records: SummaryRecord[]): [Record<string, any>, Record<string, any>, Record<string, any>, Record<string, any>] {
  const source_row = records.find(r => truthy(r.data.hr_month_summary))
  let source: Record<string, any>
  if (source_row) {
    const keys = ['hr_month_total', 'hr_leave_days', 'hr_late_days', 'hr_early_days']
    source = Object.fromEntries(FIELDS.map((f, i) => [f, source_row.data[keys[i]] ?? null]))
  } else {
    const timings = records.map(r => timing(r.data.punches ?? null, r.data.workdays ?? null))
    const anyWorkdays = records.some(r => r.data.workdays !== null && r.data.workdays !== undefined)
    let total = PyDecimal.of(0n)
    for (const r of records) total = total.add(PyDecimal.from(truthy(r.data.workdays) ? r.data.workdays : '0'))
    source = {
      workdays: anyWorkdays ? total.toString() : null,
      leave_days: null,
      late_days: timings.filter(t => PyDecimal.from(t.late_minutes || '0').gt(0)).length,
      early_days: timings.filter(t => PyDecimal.from(t.early_minutes || '0').gt(0)).length,
    }
  }
  let anchor = records[0]
  for (const r of records.slice(1)) if (r.date < anchor.date) anchor = r
  const edit = anchor.data.hr_summary_override ?? {}
  const overrides = Object.fromEntries(Object.entries(edit.values ?? {}).filter(([k]) => (FIELDS as readonly string[]).includes(k)))
  const limit = workday_limit(records)
  source = cap_workdays(source, limit)
  return [source, cap_workdays({ ...source, ...overrides }, limit), overrides, edit]
}
