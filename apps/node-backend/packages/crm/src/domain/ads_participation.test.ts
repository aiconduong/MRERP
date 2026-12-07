// Port of crm_domain/test_ads_participation.py (AdsParticipationTests).
import { afterEach, describe, expect, it } from 'vitest'
import { runWith } from '@mrerp/core'
import { filter_ads_ranking, filter_ads_report } from './ads_participation.js'

const KEYS = ['ADS_EXCLUDED_EMPLOYEE_UUIDS', 'ADS_RANKING_EXCLUDED_EMPLOYEE_UUIDS', 'CRM_REPORT_HIDDEN_EMPLOYEE_UUIDS']
const saved = Object.fromEntries(KEYS.map(k => [k, process.env[k]]))
/** @patch.dict('os.environ', values) */
function env(values: Record<string, string>) { for (const [k, v] of Object.entries(values)) process.env[k] = v }
const run = <T>(fn: () => T) => runWith({ db: null as any }, fn)
const deepcopy = <T>(v: T): T => structuredClone(v)

describe('AdsParticipationTests', () => {
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  })

  it('test_confirmed_ads_position_overrides_legacy_hidden_list', async () => {
    env({ ADS_EXCLUDED_EMPLOYEE_UUIDS: 'ads', ADS_RANKING_EXCLUDED_EMPLOYEE_UUIDS: 'ads', CRM_REPORT_HIDDEN_EMPLOYEE_UUIDS: 'ads' })
    const ctx = { employees: [{ uuid: 'ads', job_title: 'Nhân sự chạy Ads', rank: 'staff' }] }
    const rows = [{ employee_uuid: 'ads', ad_cost: '50' }]
    const report = { metrics: { ad_cost: '50' }, groups: { employee_uuid: rows, employee_date: rows } }
    expect((await run(() => filter_ads_report(report, ctx)))['groups']['employee_uuid']).toEqual(rows)
    const ranking = { results: [{ employee_uuid: 'ads', rank: 1 }] }
    expect(filter_ads_ranking(ranking, ctx)).toEqual(ranking)
  })

  it('test_position_filters_all_months_without_losing_team_money', async () => {
    const ctx = { employees: [
      { uuid: 'ads', job_title: 'Nhân sự chạy Ads', rank: 'staff' },
      { uuid: 'test', job_title: 'Nhân sự Test', rank: 'staff' },
      { uuid: 'leader', job_title: 'Nhân sự chạy Ads', rank: 'leader' },
      { uuid: 'unknown', job_title: '', rank: 'staff' }] }
    for (const month of ['2026-10', '2026-11', '2026-12']) {
      const rows = ['ads', 'test', 'leader', 'unknown'].map(key => ({ employee_uuid: key, date: month + '-01', ad_cost: '10' }))
      const data = { metrics: { ad_cost: '40' }, groups: { employee_uuid: rows, employee_date: rows, date: [{ ad_cost: '40' }] } }
      const result = await run(() => filter_ads_report(data, ctx))
      expect(result['groups']['employee_uuid'].map((r: any) => r['employee_uuid'])).toEqual(['ads'])
      expect(result['metrics']).toEqual(data['metrics'])
      expect(result['groups']['date']).toEqual(data['groups']['date'])
      expect(data['groups']['employee_uuid'].length).toBe(4)
    }
  })

  it('test_missing_position_does_not_infer_ads_from_permission', () => {
    const result = filter_ads_ranking({ results: [{ employee_uuid: 'x', rank: 1 }] }, { role: 'ads', employees: [{ uuid: 'x' }] })
    expect(result['results']).toEqual([])
  })

  it('test_hide_person_preserves_totals_and_reranks', async () => {
    env({ ADS_EXCLUDED_EMPLOYEE_UUIDS: 'leader' })
    const rows = [{ employee_uuid: 'leader', ad_cost: '30' }, { employee_uuid: 'staff', ad_cost: '70' }]
    const data = { metrics: { ad_cost: '100' }, groups: { employee_uuid: rows, employee_date: rows, date: [{ ad_cost: '100' }] } }
    const original = deepcopy(data)
    const result = await run(() => filter_ads_report(data))
    expect(result['metrics']).toEqual(original['metrics'])
    expect(result['groups']['date']).toEqual(original['groups']['date'])
    expect(result['groups']['employee_uuid'].map((r: any) => r['employee_uuid'])).toEqual(['staff'])
    expect(data).toEqual(original)
    const board = { results: [{ employee_uuid: 'leader', rank: 1 }, { employee_uuid: 'a', rank: 2 }, { employee_uuid: 'b', rank: 2 }, { employee_uuid: 'c', rank: 3 }] }
    expect(filter_ads_ranking(board)['results'].map((r: any) => r['rank'])).toEqual([1, 1, 2])
  })

  // Stale in the prod image too: since ADR-0128 filter_ads_report keeps the Team's '/__unassigned__' row, so this
  // assertion fails against the deployed Python code as well. Kept as written; `it.fails` records the divergence.
  it.fails('test_report_only_hiding_keeps_all_money_and_ranking', async () => {
    env({ ADS_EXCLUDED_EMPLOYEE_UUIDS: '', CRM_REPORT_HIDDEN_EMPLOYEE_UUIDS: 'test-a,test-b' })
    const rows = ['test-a', 'test-b', 'staff', '__unassigned__'].map(uid => ({ key: 'team/' + uid, employee_uuid: uid === '__unassigned__' ? null : uid }))
    const data = { metrics: { ad_cost: '100' }, unassigned_ad_cost: '20', groups: { employee_uuid: rows, employee_date: rows, date: [{ ad_cost: '100' }] } }
    const result = await run(() => filter_ads_report(data))
    expect(result['groups']['employee_uuid'].map((r: any) => r['employee_uuid'])).toEqual(['staff'])
    expect(result['metrics']).toEqual(data['metrics'])
    expect(result['unassigned_ad_cost']).toBe('20')
    expect(result['groups']['date']).toEqual(data['groups']['date'])
    const board = { results: [{ employee_uuid: 'test-a', rank: 1 }] }
    expect(filter_ads_ranking(board)).toEqual(board)
  })
})
