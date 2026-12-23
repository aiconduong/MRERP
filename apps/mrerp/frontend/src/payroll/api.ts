import { request } from '../api'

// ADR-0183: Bảng lương tháng (/api/v1/payroll/).
const B = '/api/v1/payroll'
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export type PaymentMethod = 'transfer' | 'cash'

export type PayrollAuto = {
  days_official: number
  days_probation: number
  days_t3: number
  late_count: number
  company_transfer: number
}

export type PayrollRow = {
  employee_uuid: string
  code: string
  name: string
  title: string
  department: string
  block: string
  market: string
  joined_on: string | null
  official_on: string | null
  standard: number
  days_official: number
  days_probation: number
  days_t3: number
  late_count: number
  base_salary: number
  byDays: number
  trial: number
  first3: number
  responsibility_allowance: number
  other_allowance: number
  phone_allowance: number
  kpi_win: number
  kpi_ads: number
  bonus_holiday: number
  bonus_week_month: number
  bonus_quarter: number
  add_other: number
  add_other_reason: string
  gross: number
  bhxh_enabled: boolean
  bhxh_salary: number
  bhxh: number
  late_fine: number
  minus_other: number
  minus_other_reason: string
  reduce_85: boolean
  reduce_reason: string
  net: number
  paid: number
  due: number
  company_transfer: number
  cash: number
  bank: number
  payment_method: PaymentMethod
  note: string
  auto: PayrollAuto
}

export type PayrollMonthResponse = {
  month: string
  standard: number
  locked: boolean
  locked_at: string | null
  rows: PayrollRow[]
  totals: Record<string, number>
}

export type PayrollMineResponse = {
  month: string
  locked: boolean
  locked_at: string | null
  row: PayrollRow | null
}

export type EntryPatch = Partial<{
  kpi_win: number
  kpi_ads: number
  bonus_holiday: number
  bonus_week_month: number
  bonus_quarter: number
  add_other: number
  add_other_reason: string
  minus_other: number
  minus_other_reason: string
  reduce_85: boolean
  reduce_reason: string
  paid: number
  note: string
  days_official: number | null
  days_probation: number | null
  days_t3: number | null
  late_count: number | null
  company_transfer: number | null
}>

export type ProfilePatch = Partial<{
  base_salary: number
  responsibility_allowance: number
  other_allowance: number
  phone_allowance: number
  bhxh_enabled: boolean
  bhxh_salary: number
  official_on: string | null
  payment_method: PaymentMethod
}>

export const payrollApi = {
  month: (month: string, signal?: AbortSignal) =>
    request<PayrollMonthResponse>(`${B}/month/?month=${encodeURIComponent(month)}`, { signal }),
  patchEntry: (employeeUuid: string, month: string, body: EntryPatch) =>
    request<PayrollRow>(`${B}/month/${employeeUuid}/?month=${encodeURIComponent(month)}`, json('PATCH', body)),
  patchProfile: (employeeUuid: string, body: ProfilePatch) =>
    request<ProfilePatch & { employee_uuid: string }>(`${B}/profile/${employeeUuid}/`, json('PATCH', body)),
  lock: (month: string) =>
    request<PayrollMonthResponse>(`${B}/month/lock/`, json('POST', { month })),
  unlock: (month: string) =>
    request<{ month: string; locked: boolean }>(`${B}/month/unlock/`, json('POST', { month })),
  mine: (month: string, signal?: AbortSignal) =>
    request<PayrollMineResponse>(`${B}/mine/?month=${encodeURIComponent(month)}`, { signal }),
}

export const fmtMoney = (n: number) => new Intl.NumberFormat('vi-VN').format(Math.round(n))

export function fmtDate(iso: string | null): string {
  if (!iso) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso
}

export function currentVnMonth(): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit' }).formatToParts(new Date())
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026'
  const m = parts.find((p) => p.type === 'month')?.value ?? '01'
  return `${y}-${m}`
}

export function previousVnMonth(): string {
  const [y, m] = currentVnMonth().split('-').map(Number)
  const prev = m === 1 ? new Date(Date.UTC(y - 1, 11, 1)) : new Date(Date.UTC(y, m - 2, 1))
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`
}

export function paySchedule(month: string, bhxhEnabled: boolean): string {
  const [y, m] = month.split('-').map(Number)
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const nextM = m === 12 ? 1 : m + 1
  const mm = String(m).padStart(2, '0')
  const nextMm = String(nextM).padStart(2, '0')
  return bhxhEnabled ? `2 đợt: ${lastDay}/${mm} và 10/${nextMm}` : `1 đợt: 10/${nextMm}`
}

export function rowWarnings(r: PayrollRow): string[] {
  const w: string[] = []
  if (r.base_salary === 0) w.push('Chưa có lương cứng')
  if (r.bhxh_enabled && r.company_transfer === 0) w.push('Đóng BHXH nhưng TK CTY bằng 0')
  if (r.company_transfer > r.net) w.push('TK CTY lớn hơn thực nhận')
  if (r.net < 0) w.push('Thực nhận âm')
  return w
}
