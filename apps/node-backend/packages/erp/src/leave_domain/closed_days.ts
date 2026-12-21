// Days the whole company is off: Sundays, public holidays and Ngày nghỉ chung that cover a group (ADR-0164).
import { currentDb } from '@mrerp/core'
import { type CompanyDay, hasGroup, loadCompanyDays } from './company_days.js'

export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()

export interface ClosedDays { holidays: Set<string>; company: CompanyDay[]; closed: (date: string) => boolean }
export async function load_closed_days(from: string, to: string): Promise<ClosedDays> {
  const rows = (await currentDb().query<{ date: string }>(
    "SELECT to_char(date, 'YYYY-MM-DD') AS date FROM leave_domain_publicholiday WHERE is_active AND date BETWEEN $1 AND $2", [from, to])).rows
  const holidays = new Set(rows.map(r => r.date)), company = await loadCompanyDays(from, to)
  return { holidays, company, closed: date => weekday(date) === 0 || holidays.has(date) || company.some(d => hasGroup(d) && d.start_date <= date && d.end_date >= date) }
}
