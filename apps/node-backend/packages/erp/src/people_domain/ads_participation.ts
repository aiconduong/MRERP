// Port of people_domain/ads_participation.py
import { currentConfig } from '@mrerp/core'
import { ads_employee_ids } from './job_titles.js'

/** os.environ lookup: ErpConfig.extra first (tests/override), then the process environment. */
function env(name: string): string {
  const extra = currentConfig<{ extra?: Record<string, string | undefined> } | undefined>()?.extra
  return extra?.[name] ?? process.env[name] ?? ''
}

const csvSet = (value: string) => new Set(value.split(',').map(v => v.trim()).filter(Boolean))

export function excluded_ads_employees(): Set<string> {
  return csvSet(env('ADS_EXCLUDED_EMPLOYEE_UUIDS'))
}

export function excluded_ads_ranking_employees(): Set<string> {
  return new Set([...excluded_ads_employees(), ...csvSet(env('ADS_RANKING_EXCLUDED_EMPLOYEE_UUIDS'))])
}

/** Python truthiness of a payload dict (None / {} are falsy). */
const truthy = (v: unknown) => v !== null && v !== undefined && !(typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0)

export async function filter_ads_ranking<T extends Record<string, any> | null | undefined>(payload: T): Promise<T> {
  const allowed = await ads_employee_ids()
  if (!truthy(payload)) return payload
  const p = payload as Record<string, any>
  const rows: Record<string, any>[] = ((p.results ?? []) as Record<string, any>[])
    .filter(r => allowed.has(r.employee_uuid === null || r.employee_uuid === undefined ? 'None' : String(r.employee_uuid)))
    .map(r => ({ ...r }))
  // sorted({r['rank'] ...}): distinct ranks in ascending order, renumbered densely from 1.
  const distinct = [...new Set(rows.filter(r => r.rank !== null && r.rank !== undefined).map(r => r.rank))]
  distinct.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const ranks = new Map(distinct.map((rank, i) => [rank, i + 1]))
  for (const row of rows) if (row.rank !== null && row.rank !== undefined) row.rank = ranks.get(row.rank)
  return { ...p, results: rows } as unknown as T
}
