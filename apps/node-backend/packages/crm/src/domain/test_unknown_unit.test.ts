// Port of crm_domain/test_unknown_unit.py.
// Prod 01/12/2026: "Chưa xác định sản phẩm" opened from Trend GG showed the FB numbers (same as Trend FB): the
// breakdown rebuilt its report query without the Ads unit. It now carries the unit like the product table does.
import { describe, expect, it, vi } from 'vitest'
import { type Db, runWith } from '@mrerp/core'

const state = vi.hoisted(() => ({ seen: [] as any[], unit: '' }))
const empty = { groups: { employee_uuid: [], employee_date: [] }, historical_periods: [], selected_account: null }
const base = async (q: any) => { state.seen.push({ ...q }); return empty }

vi.mock('./product_report.js', async importOriginal => {
  const real: any = await importOriginal()
  return {
    ...real,
    parameters: async () => ['team-1', ['2026-12-01', '2026-12-31'], ''],
    team_base_report: (q: any) => base(q),
    project: async () => ({ groups: { employee_date: [] }, historical_sources: [] }),
    sales_rows: async () => [],
  }
})
vi.mock('./ads_units.js', async importOriginal => ({ ...(await importOriginal<any>()), selected_unit: () => state.unit }))
vi.mock('./product_mapping.js', async importOriginal => ({ ...(await importOriginal<any>()), load_catalog: async () => [] }))
vi.mock('./cpqc.js', () => ({ report_cpqc: (q: any) => base(q), converted: async () => [{}, [], null, {}] }))

const product_unknown = await import('./product_unknown.js')

async function run_breakdown(params: Record<string, any>, unit: string) {
  state.seen = []
  state.unit = unit
  // ProductReference.objects.filter(...).order_by(...).values(...) returns [] (patched in Python).
  const db = { query: async () => ({ rows: [] }), tx: (fn: any) => fn(db) } as unknown as Db
  await runWith({ db }, () => product_unknown.breakdown(params, { role: 'ceo', employees: [], employee_uuid: 'me' }))
  return state.seen
}

describe('UnknownUnitTests', () => {
  it('test_gg_unit_reaches_the_report_query', async () => {
    expect((await run_breakdown({ team: 'team-1', unit: 'GG' }, 'GG')).map(q => q.unit ?? null)).toEqual(['GG'])
  })

  it('test_whole_team_has_no_unit', async () => {
    expect((await run_breakdown({ team: 'team-1' }, '')).map(q => q.unit ?? null)).toEqual([null])
  })
})
