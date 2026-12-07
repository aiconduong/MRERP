// Port of test_report_ratios.py.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runWith } from '@mrerp/core'
import { describe, expect, it } from 'vitest'
import { aggregate_ratio_available, confirmed_zero_total, daily_ratio_available, daily_total_available } from './report_ratios.js'

const has = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))
const at = <T>(iso: string, fn: () => T): T => runWith({ db: null as any, now: () => new Date(iso) }, fn)
const deepcopy = <T>(v: T): T => structuredClone(v)

describe('ReconciledRatiosTests', () => {
  const full = { ad_cost: '30', value: '100', count: 1, sales_reconciled: true,
    cost_sources_complete: true, cost_window_complete: true, ratio_scope: 'configured_sources' } as Record<string, any>

  it('test_missing_or_mismatched_scope_never_shows_ratio', () => {
    expect(daily_ratio_available(full)).toBe(true)
    for (const flags of [{ cost_sources_complete: false }, { sales_partial: true }, { sales_overlap_pending: true }, { ratio_scope_mismatch: true }]) {
      expect(daily_ratio_available({ ...full, ...flags })).toBe(false)
    }
    for (const value of [null, 'NaN', 'Infinity', '-1', 'unknown']) {
      for (const field of ['value', 'ad_cost']) expect(daily_ratio_available({ ...full, [field]: value })).toBe(false)
    }
  })

  it('test_confirmed_zero_does_not_overwrite_money', () => {
    at('2026-11-11T08:00:00Z', () => {
      for (const value of ['0', null]) {
        const r = { ...full, value, sales_confirmed_zero: true }
        const before = deepcopy(r)
        expect(daily_ratio_available(r)).toBe(true)
        expect(confirmed_zero_total([r])).toBe(true)
        expect(r).toEqual(before)
      }
      expect(daily_ratio_available({ ...full, value: null })).toBe(false)
      expect(daily_ratio_available({ ...full, value: '0', sales_reconciled: false })).toBe(true)
    })
  })

  it('test_period_requires_every_elapsed_day_future_empty_is_ignored', async () => {
    const person = { key: 'ads', employee_uuid: 'ads', team_uuid: 'team' }
    const rows: Record<string, any>[] = [{ ...person, ...full, date: '2026-11-10' },
      { ...person, ...{ ...full, value: '900', ad_cost: '90', count: 9 }, date: '2026-11-11' },
      { ...person, date: '2026-11-12', count: null, value: null, ad_cost: null }]
    const before = deepcopy(rows)
    await runWith({ db: null as any, now: () => new Date('2026-11-11T08:00:00Z') }, async () => {
      if (has('./sheet_metrics.ts')) {
        const { summarize_report } = await import('./sheet_metrics.js' as string)
        const result = await summarize_report(rows, [person], ['2026-11-10', '2026-11-11', '2026-11-12'], { team: true }, 'facebook_sheet')
        for (const r of [result.metrics, result.groups.employee_uuid[0], result.groups.team_uuid[0]]) {
          expect(r.ratio_applicable).toBe(true)
          expect([r.value, r.ad_cost, r.count]).toEqual(['1000', '120', 10])
        }
        expect(rows).toEqual(before)
      }
      rows[0].sales_partial = true
      expect(daily_total_available(rows)).toBe(false)
      expect(daily_total_available([before[0], { date: '2026-11-09', value: null, ad_cost: null, count: null }])).toBe(true)
      expect(daily_total_available([])).toBe(false)
    })
  })

  it.skipIf(!has('./sheet_metrics.ts'))('test_hidden_cost_is_not_dropped_to_make_team_ratio_valid', async () => {
    const { summarize_report } = await import('./sheet_metrics.js' as string)
    const rows = [{ ...full, key: 'a', team_uuid: 't', employee_uuid: 'a', date: '2026-11-10' },
      { key: 'hidden', team_uuid: 't', employee_uuid: null, date: '2026-11-10', ad_cost: '10', value: null, count: null }]
    const r = (await runWith({ db: null as any }, () => summarize_report(rows, [], ['2026-11-10'], { t: true }, 'facebook_sheet'))).metrics
    expect([r.ad_cost, r.value, r.count]).toEqual(['40', '100', 1])
    expect(r.ratio_applicable).toBe(true)
  })

  it.skipIf(!has('./cpqc.ts'))('test_intraday_and_source_timezone_do_not_block', async () => {
    const { finalized_day } = await import('./cpqc.js' as string)
    const day = '2026-11-10'
    const acc = { timezone: 'Asia/Ho_Chi_Minh' }
    const reset = { fetched_at: new Date('2026-11-10T17:00:00Z') }
    expect(finalized_day(reset, acc, day)).toBe(true)
    reset.fetched_at = new Date('2026-11-10T16:59:00Z')
    expect(finalized_day(reset, acc, day)).toBe(true)
    reset.fetched_at = new Date('2026-11-11T17:00:00Z')
    expect(finalized_day(reset, { timezone: 'Asia/Manila' }, day)).toBe(true)
    expect(finalized_day(reset, { timezone: 'invalid' }, day)).toBe(true)
  })

  it('test_observed_scope_does_not_require_history_reader_or_midnight', () => {
    at('2026-11-11T08:00:00Z', () => {
      const row = { ...full, sales_reconciled: false, cost_window_complete: false }
      const before = deepcopy(row)
      expect(daily_ratio_available(row)).toBe(true)
      expect(daily_total_available([row])).toBe(true)
      expect(row).toEqual(before)
      expect(daily_total_available([row, { ...row, value: null }])).toBe(false)
    })
  })

  it.skipIf(!has('./sheet_metrics.ts'))('test_period_and_daily_team_totals_use_displayed_sums', async () => {
    const { summarize_report } = await import('./sheet_metrics.js' as string)
    const rows = [{ ...full, key: 'a', team_uuid: 't', employee_uuid: 'a', date: '2026-11-10', sales_partial: true },
      { key: 'hidden', team_uuid: 't', employee_uuid: null, date: '2026-11-10', ad_cost: '10', value: null, count: null }]
    const original = deepcopy(rows)
    const result = await runWith({ db: null as any }, () => summarize_report(rows, [], ['2026-11-10'], { t: true }, 'facebook_sheet'))
    for (const r of [result.metrics, ...result.groups.date, ...result.groups.team_uuid]) {
      expect(r.ratio_applicable).toBe(true)
      expect([r.ad_cost, r.value]).toEqual(['40', '100'])
    }
    expect(rows).toEqual(original)
  })

  it('test_aggregate_zero_is_numeric_and_missing_is_not_fabricated', () => {
    for (const [cost, sales] of [['0', '100'], ['30', '0'], ['0.000001', '10000000']]) {
      expect(aggregate_ratio_available({ ad_cost: cost, value: sales })).toBe(true)
    }
    expect(aggregate_ratio_available({ ad_cost: '30', value: null })).toBe(false)
  })
})
