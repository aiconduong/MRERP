import type { Employee } from '../types'

export const rankLabels: Record<string, string> = {
  staff: 'Staff', captain: 'Trưởng nhóm', leader: 'Leader', manager: 'Manager', ceo: 'CEO',
}

export function initials(employee?: Employee) {
  const value = employee?.display_name || employee?.employee_code || 'MR'
  return value.split(' ').map((part) => part[0]).join('').slice(-2).toUpperCase()
}

const rankOrder: Record<string, number> = { ceo: 0, manager: 1, leader: 2, captain: 3, staff: 4 }

/** Leaders first, then by name (Vietnamese order). */
export function byRank(a: Employee, b: Employee) {
  return (rankOrder[a.rank ?? 'staff'] ?? 9) - (rankOrder[b.rank ?? 'staff'] ?? 9)
    || (a.display_name || a.employee_code).localeCompare(b.display_name || b.employee_code, 'vi')
}

/** Client-side search over what the server already returned for this account (term is lower-cased). */
export function matches(employee: Employee, term: string) {
  if (!term) return true
  return `${employee.display_name ?? ''} ${employee.employee_code} ${employee.job_title ?? ''}`.toLocaleLowerCase('vi').includes(term)
}
