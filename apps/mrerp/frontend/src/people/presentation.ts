import type { Employee } from '../types'

export const rankLabels: Record<string, string> = {
  staff: 'Staff', captain: 'Trưởng nhóm', leader: 'Leader', manager: 'Manager', ceo: 'CEO',
}

export function initials(employee?: Employee) {
  const value = employee?.display_name || employee?.employee_code || 'MR'
  return value.split(' ').map((part) => part[0]).join('').slice(-2).toUpperCase()
}

const rankOrder: Record<string, number> = { ceo: 0, manager: 1, leader: 2, captain: 3, staff: 4 }

/** ADR-0168: "Ads Facebook + Test" for someone who holds both. */
export const titleOf = (employee: Employee) => [employee.job_title, employee.second_job_title].filter(Boolean).join(' + ')

/** Every Team a person works in: the main one first, then the extra ones, each with the market they work there. */
export const placesOf = (employee: Employee) => [
  ...(employee.team ? [{ team: employee.team, team_name: employee.team_name ?? '', market: employee.market ?? '' }] : []), ...(employee.extra_teams ?? []),
]
/** Markets without repeats, the main one first. */
export const marketsOf = (employee: Employee) => [...new Set([employee.market ?? '', ...(employee.extra_teams ?? []).map((item) => item.market)])].filter(Boolean)
export const inTeam = (employee: Employee, team: string) => placesOf(employee).some((place) => place.team === team)

/** The market most people of each Team work in. */
export function teamMarkets(employees: Employee[]) {
  const count = new Map<string, Map<string, number>>()
  for (const employee of employees) for (const place of placesOf(employee)) {
    if (!place.market) continue
    const own = count.get(place.team) ?? new Map<string, number>()
    own.set(place.market, (own.get(place.market) ?? 0) + 1); count.set(place.team, own)
  }
  return Object.fromEntries([...count].map(([team, own]) => [team, [...own].sort((a, b) => b[1] - a[1])[0][0]]))
}

/** Leaders first, then by name (Vietnamese order). */
export function byRank(a: Employee, b: Employee) {
  return (rankOrder[a.rank ?? 'staff'] ?? 9) - (rankOrder[b.rank ?? 'staff'] ?? 9)
    || (a.display_name || a.employee_code).localeCompare(b.display_name || b.employee_code, 'vi')
}

/** Client-side search over what the server already returned for this account (term is lower-cased). */
export function matches(employee: Employee, term: string) {
  if (!term) return true
  return `${employee.display_name ?? ''} ${employee.employee_code} ${titleOf(employee)}`.toLocaleLowerCase('vi').includes(term)
}
