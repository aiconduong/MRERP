// ADR-0168 (user 18/12/2026: "1 người có thể ở 2 thị trường"): ERP sends a person who works in two Teams once per Team,
// the main Team first. Those rows carry own_teams (every Team of the person) and, on the second Team's row, also: true.
// A one-Team person has one row with neither field, and every helper here then gives exactly what it was given.

const str = (v: unknown) => String(v ?? 'None')

/** The viewer's own Teams; before ADR-0168 ERP sent only team_uuid. */
export const own_teams = (ctx: any): string[] =>
  ((ctx?.own_team_uuids?.length ? ctx.own_team_uuids : [ctx?.team_uuid]) as unknown[]).filter(t => t !== null && t !== undefined).map(String)

/** Every Team a listed person works in now. */
export const works_in = (person: any): string[] => (person?.own_teams?.length ? person.own_teams.map(String) : [str(person?.team_uuid)])

/** The person's row in this Team, else their first (main) row; undefined when not listed. */
export function person_in_team<T extends Record<string, any>>(people: Iterable<T>, uuid: unknown, team: unknown): T | undefined {
  let first: T | undefined
  for (const e of people) {
    if (str(e.uuid) !== str(uuid)) continue
    if (str(e.team_uuid) === str(team)) return e
    first ??= e
  }
  return first
}

/** One Team per person, for readers that match a code to exactly one row: this Team's row when they work here, else the main one. */
export function one_team<T extends Record<string, any>>(people: T[], team: unknown): T[] {
  if (!people.some(e => e.own_teams)) return people
  const chosen = new Map<string, string>()
  for (const e of people) {
    if (str(e.team_uuid) === str(team) || !chosen.has(str(e.uuid))) chosen.set(str(e.uuid), str(e.team_uuid))
  }
  return people.filter(e => chosen.get(str(e.uuid)) === str(e.team_uuid))
}

/** Each person once, the main Team's row (lists and lookups that are not about one Team). */
export function by_person<T extends Record<string, any>>(people: Iterable<T>): Map<string, T> {
  const out = new Map<string, T>()
  for (const e of people) if (!out.has(e.uuid)) out.set(e.uuid, e)
  return out
}
