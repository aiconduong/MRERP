// Port of people_domain/markets.py: market of an employee (user-confirmed 18/11/2026): Philippines, Thailand, Malaysia.
// CEO and the BackOffice Team (operations) have no market.
import type { Employee } from './models.js'
import { is_backoffice } from './job_titles.js'

export const MARKETS: Record<string, string> = { PH: 'Philippines', TH: 'Thái Lan', MY: 'Malaysia' }

export async function market_options(employee: Pick<Employee, 'rank' | 'team_id'>): Promise<string[]> {
  if (employee.rank === 'ceo' || await is_backoffice(employee)) return []
  return Object.keys(MARKETS)
}
