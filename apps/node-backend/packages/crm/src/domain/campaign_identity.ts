// crm_domain/campaign_identity.py: preserve exact source codes already bound to an ERP UUID, never guess names.
import { works_in } from './people_teams.js'
import { currentDb } from '@mrerp/core'

/** ' '.join(s.upper().split()) */
const squash = (s: string): string => s.toUpperCase().split(/\s+/u).filter(Boolean).join(' ')

/** Project identity triples, not campaign names/observation JSON per report. [employee_code, employee_uuid, team_uuid] */
export async function historical_owners(): Promise<[string | null, string | null, string | null][]> {
  const rows = (await currentDb().query<{ code: string | null; employee: string | null; team: string | null }>(
    `SELECT DISTINCT entry->>'employee_code' AS code, entry->>'employee_uuid' AS employee, entry->>'team_uuid' AS team
       FROM "crm_domain_campaignrecognition" CROSS JOIN LATERAL jsonb_array_elements(history) AS entry`)).rows
  return rows.map(r => [r.code, r.employee, r.team])
}

/**
 * Use a verified, unambiguous campaign alias across every report month.
 *
 * This changes display labels only, never source matching or historical ownership.
 * Multiple aliases have no canonical choice: retain the ERP name in that case.
 */
export async function report_display_references(refs: Record<string, any>[]): Promise<Record<string, Record<string, any>>> {
  const aliases = new Map<string, Set<string>>()
  for (const ref of await source_references(refs)) {
    const code = String(ref['code']).trim().toUpperCase()
    if (code && !/^(?:MRE\s*)?\d+$/u.test(code)) {
      if (!aliases.has(ref['uuid'])) aliases.set(ref['uuid'], new Set())
      aliases.get(ref['uuid'])!.add(code)
    }
  }
  const out: Record<string, Record<string, any>> = {}
  for (const ref of refs) {
    const set = aliases.get(ref['uuid']) ?? new Set<string>()
    const only = set.size === 1 ? [...set][0] : null
    out[ref['uuid']] = { ...ref, ...(only !== null ? { name: only, code: only } : {}) }
  }
  return out
}

export async function source_references(refs: Record<string, any>[]): Promise<Record<string, any>[]> {
  const owners = new Map<string, Map<string, [string, string]>>()
  const add = (code: string, uuid: string, team: string) => {
    if (!owners.has(code)) owners.set(code, new Map())
    owners.get(code)!.set(JSON.stringify([uuid, team]), [uuid, team])
  }
  for (const employee of refs) add(squash(employee['code']), employee['uuid'], employee['team_uuid'])
  // Include conflicting historical owners even when they are no longer in scope.
  // Return no identity or alias for those owners to the caller.
  for (const [raw_code, employee_uuid, team_uuid] of await historical_owners()) {
    const code = squash(raw_code || '')
    if (code && employee_uuid && team_uuid) add(code, employee_uuid, team_uuid)
  }
  const result = [...refs]
  const current_codes = new Set(refs.map(e => squash(e['code'])))
  for (const [code, bindings] of owners) {
    if (current_codes.has(code)) continue
    const held = [...bindings.values()]
    const uuid = held[0][0]
    // ADR-0168: a person of two Teams may have run the code in both; it is still theirs alone, in each Team they work in.
    const rows = refs.filter(e => e['uuid'] === uuid && held.every(([u, t]) => u === uuid && works_in(e).includes(t)))
    result.push(...rows.map(e => ({ ...e, code })))
  }
  return result
}

/** Only restore missing bindings when the whole history agrees on one owner. */
export function repairable_history(history: Record<string, any>[], owner: Record<string, any>, match: (name: string) => Record<string, any> | null): Record<string, any>[] {
  const target = [owner['uuid'], owner['team_uuid']]
  if (history.some(h => h['employee_uuid'] && (h['employee_uuid'] !== target[0] || (h['team_uuid'] ?? null) !== target[1]))) return history
  const result: Record<string, any>[] = []
  for (let entry of history) {
    const recognized = match(entry['name'] ?? '')
    if (!entry['employee_uuid'] && recognized && recognized['uuid'] === target[0] && recognized['team_uuid'] === target[1]) {
      entry = { ...entry, employee_uuid: owner['uuid'], team_uuid: owner['team_uuid'], employee_name: owner['name'], employee_code: recognized['code'], basis: 'source_code_restored' }
    }
    result.push(entry)
  }
  return result
}

/** Python str.split()[-1] / casefold() stand-ins. */
const lastWord = (name: string): string => {
  const parts = name.split(/\s+/u).filter(Boolean)
  return parts.length ? parts[parts.length - 1] : ''
}
const casefold = (s: string): string => s.toLowerCase().replace(/ß/g, 'ss')

/**
 * User 01/12/2026: every Team gets a report tab per Ads person (not only those with a historical alias).
 *
 * The tab shows the campaign alias (history, then the Team's Ads code table when it has exactly one code for the
 * person), else the short given name (the full name when two people of the Team share it). Read once per context
 * request; never polled.
 */
export async function report_tab_labels(refs: Record<string, any>[], labels: Record<string, any>): Promise<Record<string, string>> {
  const erp_like = /^(?:MRE\s*)?\d+$/iu
  const teams = [...new Set(refs.filter(r => r['team_uuid']).map(r => String(r['team_uuid'])))]
  const table = new Map<string, Set<string>>()
  if (teams.length) {
    const rows = (await currentDb().query<{ team_uuid: string; code: string; employee_uuid: string }>(
      'SELECT team_uuid, code, employee_uuid FROM crm_domain_adscodealias WHERE team_uuid = ANY($1::uuid[])', [teams.filter(t => /^[0-9a-f-]{32,36}$/i.test(t))])).rows
    for (const r of rows) {
      const key = `${String(r.team_uuid)}|${String(r.employee_uuid)}`
      if (!table.has(key)) table.set(key, new Set())
      table.get(key)!.add(r.code.trim().toUpperCase())
    }
  }
  const short = (ref: Record<string, any>) => lastWord(ref['name'] || '')
  const teamKey = (ref: Record<string, any>) => String(ref['team_uuid'] ?? 'None')
  const shared = new Map<string, number>()
  for (const ref of refs) {
    const k = `${teamKey(ref)}|${casefold(short(ref))}`
    shared.set(k, (shared.get(k) ?? 0) + 1)
  }
  const result: Record<string, string> = {}
  for (const ref of refs) {
    const alias = String((labels[ref['uuid']] ?? {})['code'] || '').trim()
    const codes = table.get(`${teamKey(ref)}|${String(ref['uuid'])}`) ?? new Set<string>()
    let label: string
    if (alias && !erp_like.test(alias)) label = alias
    else if (codes.size === 1) label = [...codes][0]
    else if (short(ref) && shared.get(`${teamKey(ref)}|${casefold(short(ref))}`) === 1) label = short(ref)
    else label = ref['name'] || ref['code'] || ''
    result[ref['uuid']] = label
  }
  return result
}
