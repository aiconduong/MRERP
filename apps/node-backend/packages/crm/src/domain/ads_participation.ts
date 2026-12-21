// crm_domain/ads_participation.py — who of a report/ranking is an Ads person (ERP position, never CRM permissions).
import { currentDb } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'

// ERP positions (ADR-0084): platform-specific Ads titles plus the legacy label until HR re-assigns.
export const ADS_TITLES = new Set(['Ads Facebook', 'Ads Shopee', 'Ads Google', 'Ads TikTok', 'Nhân sự chạy Ads'])

const refsOf = (ctx: Record<string, any>): any[] => ctx['performance_employees'] ?? ctx['employees'] ?? []
const envList = (name: string): string[] => (process.env[name] ?? '').split(',').map(v => v.trim()).filter(Boolean)

/** ERP-owned position, never inferred from CRM permissions or source spend. */
export function ads_employee_ids(ctx: Record<string, any>): Set<string> {
  return new Set(refsOf(ctx).filter(e => ADS_TITLES.has(e['job_title']) && !['leader', 'manager', 'ceo'].includes(e['rank']))
    .map(e => String(e['uuid'])))
}

export function excluded_ads_employees(): Set<string> {
  return new Set(envList('ADS_EXCLUDED_EMPLOYEE_UUIDS'))
}

export function excluded_ads_ranking_employees(): Set<string> {
  return new Set([...excluded_ads_employees(), ...envList('ADS_RANKING_EXCLUDED_EMPLOYEE_UUIDS')])
}

const pyTruthyPayload = (v: any) => v !== null && v !== undefined && !(typeof v === 'object' && Object.keys(v).length === 0)

export function filter_ads_ranking(payload: any, ctx: Record<string, any> | null = null): any {
  const excluded = ctx === null || ctx === undefined ? excluded_ads_ranking_employees() : new Set<string>()
  const allowed = ctx !== null && ctx !== undefined ? ads_employee_ids(ctx) : null
  if (!pyTruthyPayload(payload)) return payload
  const rows = (payload['results'] ?? []).filter((r: any) => !excluded.has(r['employee_uuid'])
    && (allowed === null || allowed.has(String(r['employee_uuid'])))).map((r: any) => ({ ...r }))
  const distinct = [...new Set(rows.filter((r: any) => r['rank'] !== null && r['rank'] !== undefined).map((r: any) => r['rank']))]
    .sort((a: any, b: any) => (a < b ? -1 : a > b ? 1 : 0))
  const ranks = new Map(distinct.map((rank, i) => [rank, i + 1]))
  for (const row of rows) {
    if (row['rank'] !== null && row['rank'] !== undefined) row['rank'] = ranks.get(row['rank'])
  }
  return { ...payload, results: rows }
}

/** Leaders of these Teams who own a code in their Team's Ads code table. */
export async function code_owning_leaders(ctx: Record<string, any>, teams: Set<string>): Promise<Set<string>> {
  const leaders = new Map<string, string>() // `${uuid}|${team}` -> uuid
  for (const e of refsOf(ctx)) {
    if (e['rank'] === 'leader' && teams.has(String(e['team_uuid']))) leaders.set(`${e['uuid']}|${e['team_uuid']}`, String(e['uuid']))
  }
  if (!leaders.size) return new Set()
  const owners = (await currentDb().query(`SELECT team_uuid, employee_uuid FROM crm_domain_adscodealias
    WHERE team_uuid = ANY($1::uuid[]) AND employee_uuid = ANY($2::uuid[])`, [[...teams], [...new Set(leaders.values())]])).rows
  return new Set(owners.filter((r: any) => leaders.has(`${r.employee_uuid}|${r.team_uuid}`)).map((r: any) => String(r.employee_uuid)))
}

const truthyValue = (v: unknown) => v !== null && v !== undefined && v !== false && v !== 0 && v !== ''
const lastKey = (r: any) => String(r['key'] ?? '').split('/').at(-1)!
const isUnassigned = (r: any) => ['__unassigned__', 'unassigned'].includes(lastKey(r))
const hasSales = (r: any) => Number(r['count'] ?? 0) > 0
  || (r['value'] !== null && r['value'] !== undefined && !PyDecimal.of(String(r['value'])).isZero())
const addValue = (a: unknown, b: unknown) => (a === null || a === undefined ? PyDecimal.of(0) : PyDecimal.of(String(a)))
  .add(PyDecimal.of(String(b))).toString()

/** User 09/12/2026 ("Làm luôn"): a whole-Team table lists every number its totals hold. An ERP person whose title is
 * not an Ads title (e.g. "Test") but who has orders keeps a row; orders of a code no ERP profile holds (the Sheet's
 * "Chưa nhận diện · CODE" people) join the Team's "Chưa nhận diện" row. Totals were already counting them. */
export function keep_sales_rows(report: Record<string, any>, ctx: Record<string, any>, allowed: Set<string>): Record<string, any> {
  const people: any[] = report['groups']?.['employee_uuid'] ?? []
  const daily: any[] = report['groups']?.['employee_date'] ?? []
  const erp = new Set([...refsOf(ctx), ...(ctx['former_employees'] ?? [])].map((e: any) => String(e['uuid'])))
  const fold = new Set<string>()
  for (const p of people) {
    if (isUnassigned(p) || allowed.has(String((p['employee_uuid'] || p['key']) ?? 'None'))) continue
    if (!daily.some(r => r['key'] === p['key'] && hasSales(r))) continue
    if (p['employee_uuid'] && erp.has(String(p['employee_uuid']))) allowed.add(String(p['employee_uuid']))
    else fold.add(String(p['key']))
  }
  if (!fold.size) return report
  const groups = { ...report['groups'] }
  const outPeople = people.map(p => ({ ...p }))
  const outDaily = daily.map(r => ({ ...r }))
  const unassignedOf = new Map<string, any>()
  for (const p of outPeople) if (isUnassigned(p)) unassignedOf.set(String(p['team_uuid']), p)
  const cellOf = new Map<string, any>()
  for (const r of outDaily) if (isUnassigned(r)) cellOf.set(`${r['team_uuid']}\u0000${r['date']}`, r)
  for (const r of outDaily) {
    if (!fold.has(String(r['key'])) || !hasSales(r)) continue
    const team = String(r['team_uuid'])
    let person = unassignedOf.get(team)
    if (!person) {
      person = { key: `${team}/__unassigned__`, team_uuid: team, employee_uuid: null, name: 'Chưa nhận diện', employee_code: '', count: null, value: null }
      unassignedOf.set(team, person)
      outPeople.push(person)
    }
    let cell = cellOf.get(`${team}\u0000${r['date']}`)
    if (!cell) {
      cell = { key: person['key'], team_uuid: team, employee_uuid: null, name: person['name'], employee_code: '', date: r['date'], count: null, value: null, ad_cost: null }
      cellOf.set(`${team}\u0000${r['date']}`, cell)
      outDaily.push(cell)
    }
    for (const target of [cell, person]) {
      if (r['count'] !== null && r['count'] !== undefined) target['count'] = Number(target['count'] ?? 0) + Number(r['count'])
      if (r['value'] !== null && r['value'] !== undefined) target['value'] = addValue(target['value'], r['value'])
    }
  }
  groups['employee_uuid'] = outPeople
  groups['employee_date'] = outDaily
  return { ...report, groups }
}

export async function filter_ads_report(report: Record<string, any>, ctx: Record<string, any> | null = null): Promise<Record<string, any>> {
  let excluded = new Set([...excluded_ads_employees(), ...envList('CRM_REPORT_HIDDEN_EMPLOYEE_UUIDS')])
  let allowed: Set<string> | null = ctx !== null && ctx !== undefined ? ads_employee_ids(ctx) : null
  if (ctx !== null && ctx !== undefined) {
    excluded = new Set()
    // ADR-0102: people who left keep their rows for the days they ran (rankings still use current staff only).
    for (const e of ctx['former_employees'] ?? []) if (ADS_TITLES.has(e['job_title'])) allowed!.add(String(e['uuid']))
    const teams = new Set<string>()
    for (const r of report['groups']['employee_uuid'] ?? []) if (r['team_uuid']) teams.add(String(r['team_uuid']))
    // User 01/12/2026: a Leader who owns an Ads code of the Team keeps a row (not a ranking, not a tab).
    for (const e of await code_owning_leaders(ctx, teams)) allowed!.add(e)
    // ADR-0122: an ERP person a Leader added as a report tab keeps a row, whatever the job title.
    const { allowed_targets } = await import('./report_tabs.js')
    for (const team of teams) for (const e of await allowed_targets(ctx, team)) allowed!.add(String(e))
    if (ctx['role'] !== 'ads' || truthyValue(ctx['team_read_access'])) report = keep_sales_rows(report, ctx, allowed!)
  }
  // Totals and per-day aggregates intentionally retain the excluded person's cost.
  const groups: Record<string, any> = { ...report['groups'] }
  for (const key of ['employee_uuid', 'employee_date']) {
    // ADR-0128 (user 03/12/2026): the Team's one "Chưa nhận diện" row (cost and orders of Ads codes no ERP
    // profile holds yet) stays visible; cpqc builds it only for viewers who read the whole Team.
    groups[key] = (groups[key] ?? []).filter((r: any) => String(r['key'] ?? '').endsWith('/__unassigned__')
      || (!excluded.has(r['employee_uuid'])
        && (allowed === null || allowed.has(String((r['employee_uuid'] || r['key']) ?? 'None')))
        && !['__unassigned__', 'unassigned'].includes(String(r['key'] ?? '').split('/').at(-1)!)))
  }
  return { ...report, groups }
}
