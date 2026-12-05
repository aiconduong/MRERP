import type { CRMContext } from './crm-api'

// The Leader test behind LeaderBadge (user 04/12/2026): ERP rank, read from the CRM context.
type People = Pick<CRMContext, 'employees' | 'performance_employees' | 'report_employees'>

export function isLeader(context: People, uuid?: string | null) {
  if (!uuid) return false
  return [...(context.performance_employees ?? []), ...(context.report_employees ?? []), ...context.employees].some(e => e.uuid === uuid && e.rank === 'leader')
}
