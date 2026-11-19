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
// The user's chart order and names (19/11/2026): "Trend GG", "Trend FB", "Thái Lan GG", "Thái Lan FB".
const UNIT_ORDER = ['GG', 'FB']
const unitLabel = (team: Team, unit: string) => `${team.name.replace(/ Ads$/, '')} ${unit}`

export function teamChoices(context: CRMContext, teams: Team[] = context.teams): TeamChoice[] {
  const scope = context.unit_scope ?? {}
  return teams.flatMap(t => {
    const units = UNIT_ORDER.filter(u => (t.units ?? []).includes(u))
    if (!units.length) return [{ value: t.uuid, team: t.uuid, unit: '', label: t.name }]
    const own = scope[t.uuid]
    // An Ads Facebook/Google employee sees only their unit; the server enforces it too.
    if (own) return [{ value: t.uuid, team: t.uuid, unit: own, label: unitLabel(t, own) }]
    // Only the units, as in the chart; the whole Team is "Tất cả Team" of its market.
    return units.map(u => ({ value: `${t.uuid}:${u}`, team: t.uuid, unit: u, label: unitLabel(t, u) }))
  })
}

export const teamOf = (value: string) => value.split(':')[0]

/** A default Team that is split opens on its first unit, since the selector lists only units. */
export function defaultChoice(context: CRMContext, team: string) {
  const units = context.teams.find(t => t.uuid === team)?.units ?? []
  const first = UNIT_ORDER.find(u => units.includes(u))
  return !first || context.unit_scope?.[team] ? team : `${team}:${first}`
}

/** An older link (`team=<split Team>`) on a screen that lists units opens on the first unit. */
export function unitInUrl(context: CRMContext) {
  if (typeof window === 'undefined' || !/^\/crm\/(orders|ads|reports)(\/|$)/.test(window.location.pathname)) return context
  const q = new URLSearchParams(window.location.search), team = q.get('team') || ''
  const choice = team && !team.includes(':') ? defaultChoice(context, team) : team
  if (choice !== team) { q.set('team', choice); window.history.replaceState(window.history.state, '', `${window.location.pathname}?${q}`) }
  return context
}

export const unitOf = (context: CRMContext, value: string) => value.split(':')[1] || context.unit_scope?.[teamOf(value)] || ''

/**
 * People offered in a unit's person filter (ADR-0094). FB is the Team's whole Facebook source, so
 * everyone; GG keeps the Ads Google people.
 */
export const inUnit = (person: Person, unit: string) => unit !== 'GG' || (person.job_title === UNIT_TITLE.GG && !['leader', 'manager', 'ceo'].includes(person.rank ?? ''))

/** ADR-0096: the GG unit's costs come from the Team's Google Ads reads, not yet in Team totals or rankings. */
export const GOOGLE_PENDING = 'Khối GG: chi phí lấy từ Google Ads của Team, đọc cùng giờ với Facebook; chưa cộng vào tổng Team và xếp hạng. Team chưa có khóa Google thì khối này trống (cấu hình trong Cấu hình kết nối).'

export const choiceLabel = (context: CRMContext, value: string) =>
  teamChoices(context).find(c => c.value === value)?.label ?? context.teams.find(t => t.uuid === teamOf(value))?.name
