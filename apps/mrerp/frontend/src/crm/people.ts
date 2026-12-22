/** ADR-0168: CRM lists a person of two Teams once per Team. Pickers that are not about one Team show each person once. */
export function oncePerPerson<T extends { uuid: string }>(people: T[]): T[] {
  const seen = new Set<string>()
  return people.filter(person => !seen.has(person.uuid) && !!seen.add(person.uuid))
}
