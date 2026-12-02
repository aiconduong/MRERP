import type { CRMContext, Report } from './crm-api'

/** ADR-0087: markets come from ERP (employee market, Team = the market its members share). */
export const MARKETS = [
  { code: 'PH', name: 'Philippines', currency: 'PHP' },
  { code: 'TH', name: 'Thái Lan', currency: 'THB' },
  { code: 'MY', name: 'Malaysia', currency: 'MYR' },
] as const
export type Market = { code: string; name: string; currency: string }

export const marketTeams = (context: CRMContext, code: string) => context.teams.filter(t => t.market === code)
/** Markets that have at least one Team this viewer may read: the known ones first, then any other market ERP
 * sends (ADR-0108: a new market needs no code change; it shows under its ERP code until named here). */
export const availableMarkets = (context: CRMContext): Market[] => {
  const used = [...new Set(context.teams.map(t => t.market).filter((m): m is string => !!m))]
  const known: readonly Market[] = MARKETS
  return [...known.filter(m => used.includes(m.code)), ...used.filter(c => !known.some(m => m.code === c)).sort().map(code => ({ code, name: code, currency: '' }))]
}
export const teamMarket = (context: CRMContext, team: string) => context.teams.find(t => t.uuid === team.split(':')[0])?.market || ''
export const mixedTeams = (context: CRMContext) => context.teams.filter(t => (t.markets?.length ?? 0) > 1)

type Cell = { count?: number | string | null; value?: string | number | null; ad_cost?: string | number | null }
const plus = (a: Cell['value'], b: Cell['value']) => a == null ? (b == null ? null : Number(b)) : b == null ? Number(a) : Number(a) + Number(b)
function add(target: Cell, cell: Cell) {
  target.count = target.count == null ? (cell.count == null ? null : Number(cell.count)) : cell.count == null ? Number(target.count) : Number(target.count) + Number(cell.count)
  target.value = plus(target.value, cell.value)
  target.ad_cost = plus(target.ad_cost, cell.ad_cost)
}
function finish<T extends Cell>(cell: T): T & { ratio_applicable: boolean } {
  const money = (v: Cell['value']) => v == null ? null : Number(v).toFixed(2)
  return { ...cell, value: money(cell.value), ad_cost: money(cell.ad_cost), ratio_applicable: cell.value != null && cell.ad_cost != null && Number(cell.value) > 0 }
}

/**
 * One market report from the Teams' own reports (already in VND at each Team's monthly rate).
 * Each Team becomes one row of the ledger; a value missing for one Team is left out of the
 * sum rather than turning the whole market into "no data".
 */
export function marketReport(teams: { uuid: string; name: string; size: number }[], reports: Report[]): Report {
  const metrics: Cell = { count: null, value: null, ad_cost: null }
  const byDate = new Map<string, Cell>()
  const people: Report['groups'][string] = []
  const daily: Report['groups'][string] = []
  teams.forEach((team, i) => {
    const report = reports[i]
    add(metrics, report.metrics as Cell)
    people.push({ ...finish({ ...(report.metrics as Cell) }), key: team.uuid, name: team.name, employee_code: `${team.size} nhân sự · Xem từng nhân sự` } as Report['groups'][string][number])
    for (const row of report.groups.date ?? []) {
      daily.push({ ...finish({ ...(row as Cell) }), key: team.uuid, date: row.key } as Report['groups'][string][number])
      const day = byDate.get(row.key) ?? { count: null, value: null, ad_cost: null }
      add(day, row as Cell); byDate.set(row.key, day)
    }
  })
  const dates = [...byDate.values()]
  const days = (key: keyof Cell) => ({ known: dates.filter(d => d[key] != null).length, expected: dates.length, days: dates.filter(d => d[key] != null).length })
  return {
    source: 'facebook_sheet',
    coverage: { complete: false, missing: [], metrics: { ad_cost: days('ad_cost'), value: days('value'), count: days('count') } },
    metrics: finish(metrics) as Report['metrics'],
    groups: { employee_uuid: people, employee_date: daily, date: [...byDate].map(([key, cell]) => ({ ...finish(cell), key })) as Report['groups'][string] },
    definitions: 'Tổng thị trường = tổng các Team; doanh số mỗi Team đã quy VND theo tỷ giá tháng của Team.',
  }
}
