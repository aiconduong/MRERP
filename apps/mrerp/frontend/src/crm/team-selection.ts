import type { CRMContext } from './crm-api'

// A default is a navigation preference, never a permission grant.
export function defaultCRMTeam(context: CRMContext): string {
  if (context.default_team_uuid !== undefined) {
    return context.teams.find(t => t.uuid === context.default_team_uuid)?.uuid ?? ''
  }
  const own = context.teams.find(t => t.uuid === context.team_uuid)
  if (context.role === 'ceo' || own?.code.toUpperCase() === 'BACKOFFICE') {
    return context.teams.find(t => t.code.toUpperCase() === 'EDU')?.uuid ?? ''
  }
  return own?.uuid ?? ''
}

export function withDefaultCRMTeam(params: URLSearchParams, context: CRMContext) {
  // Explicit team= means the user cleared the selection. Preserve deep links,
  // including invalid ones: the server must reject them, not silently redirect.
  if (!params.has('team')) params.set('team', defaultCRMTeam(context))
  return params
}

export function crmNavigationContext(context: CRMContext): CRMContext {
  // Hide the administrative Team in CRM selectors, not its members' access.
  // Resolve their EDU default before removing their home Team from the list.
  return {
    ...context,
    default_team_uuid: defaultCRMTeam(context) || null,
    teams: crmTeamOptions(context.teams),
  }
}

export function crmTeamOptions<T extends { code: string }>(teams: T[]): T[] {
  // Legacy TREND memberships stay in ERP until HR provides the split.
  // Only the two replacement Teams are offered for new CRM navigation.
  // Trend Test stays in ERP but is not used in CRM (user, 18/11/2026).
  // ADR-0149 (10/12/2026): Sàn is shown again in CRM (Shopee).
  return teams.filter(team => !['BACKOFFICE', 'TREND', 'TREND_TEST'].includes(team.code.trim().toUpperCase()))
}
