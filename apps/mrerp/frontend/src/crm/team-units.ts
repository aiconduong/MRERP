import type { CRMContext } from './crm-api'

/**
 * ADR-0092: Ads units inside a Team. A split Team (units FB/GG from ERP) is offered as one choice
 * per unit; a selector value is `<team uuid>` or `<team uuid>:FB`. The server splits the value and
 * checks the unit; these helpers only shape the selector and local filters.
 */
export type TeamChoice = { value: string; team: string; unit: string; label: string }
type Team = CRMContext['teams'][number]
type Person = { team_uuid: string; job_title?: string; rank?: string }

const UNIT_TITLE: Record<string, string> = { FB: 'Ads Facebook', GG: 'Ads Google' }

export function teamChoices(context: CRMContext, teams: Team[] = context.teams): TeamChoice[] {
  const scope = context.unit_scope ?? {}
  return teams.flatMap(t => {
    const units = (t.units ?? []).filter(u => u in UNIT_TITLE)
    if (!units.length) return [{ value: t.uuid, team: t.uuid, unit: '', label: t.name }]
    const own = scope[t.uuid]
    // An Ads Facebook/Google employee sees only their unit; the server enforces it too.
    if (own) return [{ value: t.uuid, team: t.uuid, unit: own, label: `${own} ${t.name}` }]
    return [...units.map(u => ({ value: `${t.uuid}:${u}`, team: t.uuid, unit: u, label: `${u} ${t.name}` })),
      { value: t.uuid, team: t.uuid, unit: '', label: `${t.name} · Cả Team` }]
  })
}

export const teamOf = (value: string) => value.split(':')[0]

export const unitOf = (context: CRMContext, value: string) => value.split(':')[1] || context.unit_scope?.[teamOf(value)] || ''

/** Whether a person belongs to the selected unit (no unit: the whole Team). */
export const inUnit = (person: Person, unit: string) => !unit || (person.job_title === UNIT_TITLE[unit] && !['leader', 'manager', 'ceo'].includes(person.rank ?? ''))

export const choiceLabel = (context: CRMContext, value: string) =>
  teamChoices(context).find(c => c.value === value)?.label ?? context.teams.find(t => t.uuid === teamOf(value))?.name
