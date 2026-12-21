// Port of crm_domain/test_report_cache.py (ReportCacheTests, StaleReportTests).
// patch('crm_domain.report_cache.cache.get/add') -> the runtime cache's methods are swapped for the test.
// patch('crm_domain.product_mapping.VERSION', ...) -> a mocked module whose VERSION reads `mapping.version`.
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { respond, type DjangoCache } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'

const mapping = vi.hoisted(() => ({ version: null as string | null }))
vi.mock('./product_mapping.js', async importOriginal => {
  const real: any = await importOriginal()
  return { ...real, get VERSION() { return mapping.version ?? real.VERSION } }
})

const { cached_report } = await import('./report_cache.js')

interface Req { auth: Record<string, any>; fullPath: string; query?: Record<string, string>; headers?: Record<string, string> }

function suite(name: string, extra: (h: { t: () => CrmTestApp; calls: () => number; bump: () => number; request: (o?: any) => Req }) => void) {
  describe(name, () => {
    let t: CrmTestApp
    let calls = 0
    let original: DjangoCache

    beforeEach(async () => {
      t = await crmTestApp([])
      ;(t.config as any).CRM_REPORT_CACHE_ENABLED = true
      original = { ...t.rt.cache! }
      calls = 0
      mapping.version = null
    })

    const request = ({ actor = 'one', teams = ['a'], expanded = true } = {}): Req => ({
      auth: { role: 'viewer', employee_uuid: actor, team_read_access: expanded, teams: teams.map(uuid => ({ uuid })) },
      fullPath: '/report?day=1',
    })
    const reader = () => cached_report(async (_view: unknown, request: Req) => {
      calls += 1
      return respond(200, { teams: request.auth.teams })
    })
    /** with patch('crm_domain.report_cache.cache.<name>', ...) */
    const patchCache = (over: Partial<DjangoCache>) => Object.assign(t.rt.cache!, over)
    const unpatch = () => Object.assign(t.rt.cache!, original)

    it('test_same_scope_shared_but_changed_scope_not_shared', async () => {
      const read = reader()
      await t.run(async () => {
        const first = await read(null, request())
        const same = await read(null, request({ actor: 'two' }))
        expect(first.body).toEqual(same.body)
        expect(calls).toBe(1)
        const changed = await read(null, request({ teams: ['b'] }))
        expect(calls).toBe(2)
        expect(first.body).not.toEqual(changed.body)
      })
    })

    it('test_legacy_own_scope_never_shared_between_people', async () => {
      const read = reader()
      await t.run(async () => {
        await read(null, request({ expanded: false }))
        await read(null, request({ actor: 'two', expanded: false }))
      })
      expect(calls).toBe(2)
    })

    it('test_admin_and_ceo_display_claim_never_share_cached_response', async () => {
      for (const admin_first of [true, false]) {
        t.rt.cache = (await crmTestApp([])).rt.cache // cache.clear()
        calls = 0
        const read = cached_report(async (_view: unknown, request: Req) => {
          calls += 1
          return respond(200, { gross: request.auth.mkt_sales_gross === true })
        })
        const first = request(); first.auth.mkt_sales_gross = admin_first
        const second = request(); second.auth.mkt_sales_gross = !admin_first
        await t.run(async () => {
          expect((await read(null, first)).body).toEqual({ gross: admin_first })
          expect((await read(null, second)).body).toEqual({ gross: !admin_first })
          expect((await read(null, first)).body).toEqual({ gross: admin_first })
        })
        expect(calls).toBe(2)
      }
    })

    it('test_cache_error_falls_back_to_scoped_reader', async () => {
      const read = reader()
      patchCache({ get: async () => { throw new Error('ConnectionError') } })
      const result = await t.run(() => read(null, request()))
      unpatch()
      expect(result.status).toBe(200)
      expect(calls).toBe(1)
    })

    it('test_errors_not_cached', async () => {
      const denied = cached_report(async (_view: unknown, _request: Req) => {
        calls += 1
        return respond(403, { detail: 'denied' })
      })
      // Avoid waiting on the anti-stampede lease in this failure-only test.
      patchCache({ add: async () => true })
      for (let i = 0; i < 2; i++) expect((await t.run(() => denied(null, request()))).status).toBe(403)
      unpatch()
      expect(calls).toBe(2)
    })

    it('test_oversized_response_is_not_kept_in_cache', async () => {
      const large = cached_report(async (_view: unknown, _request: Req) => {
        calls += 1
        return respond(200, { data: 'x'.repeat(513 * 1024) })
      })
      patchCache({ add: async () => true })
      await t.run(async () => { await large(null, request()); await large(null, request()) })
      unpatch()
      expect(calls).toBe(2)
    })

    // 18/12/2026: Thailand's 2.5 MB cost report was never cached and its lock stayed for 10 s, so every next open
    // within that time waited 2 s for a value that never came before working the report out itself.
    it('test_oversized_response_releases_the_lock_so_the_next_reader_does_not_wait', async () => {
      const large = cached_report(async (_view: unknown, _request: Req) => {
        calls += 1
        return respond(200, { data: 'x'.repeat(513 * 1024) })
      })
      await t.run(() => large(null, request()))
      const started = performance.now()
      await t.run(() => large(null, request()))
      expect(performance.now() - started).toBeLessThan(1000)
      expect(calls).toBe(2)
    })

    // CRM Redis has a 96 MB cap with noeviction: a large report is kept compressed so busy Teams cannot fill it.
    it('test_large_report_is_kept_compressed_and_read_back_whole', async () => {
      const { PyDecimal } = await import('../../../core/src/extra/crm-sheet-a-pydecimal.js')
      const { encodeValue } = await import('../../../core/src/extra/crm-reports-py.js')
      const body = { rows: Array.from({ length: 20000 }, (_, i) => ({ key: `team/person-${i % 40}`, value: PyDecimal.of('1234.50'), n: i })) }
      const large = cached_report(null, { max_bytes: 4 * 1024 * 1024 })(async (_view: unknown, _request: Req) => {
        calls += 1
        return respond(200, body)
      })
      const stored: number[] = []
      const set = t.rt.cache!.set
      t.rt.cache!.set = async (key: string, value: string | number, ttl: number) => { stored.push(String(value).length); return set(key, value, ttl) }
      const first = await t.run(() => large(null, request()))
      const second = await t.run(() => large(null, request()))
      t.rt.cache!.set = set
      expect(calls).toBe(1)
      const raw = encodeValue(first.body).length
      expect(Math.max(...stored)).toBeLessThan(raw / 4)
      expect(encodeValue(second.body)).toBe(encodeValue(first.body))
      expect((second.body as any).rows[7].value).toBeInstanceOf(PyDecimal)
    })

    it('test_cost_report_budget_fits_a_busy_team_month', async () => {
      const { STATISTICS_MAX_BYTES } = await import('./report_cache.js')
      expect(STATISTICS_MAX_BYTES).toBeGreaterThanOrEqual(4 * 1024 * 1024) // Thailand, 18/12/2026: 2.5 MB
    })

    it('test_explicit_size_budget_can_cache_product_table', async () => {
      const large = cached_report(null, { max_bytes: 2 * 1024 * 1024 })(async (_view: unknown, _request: Req) => {
        calls += 1
        return respond(200, { data: 'x'.repeat(600 * 1024) })
      })
      await t.run(async () => { await large(null, request()); await large(null, request()) })
      expect(calls).toBe(1)
    })

    it('test_product_catalog_change_invalidates_only_product_view', async () => {
      const team = randomUUID()
      const req = request({ teams: [team] })
      req.query = { view: 'product_day', team }
      const read = reader()
      await t.run(async () => {
        await read(null, req); await read(null, req)
        expect(calls).toBe(1)
        const product = await create('ProductReference', { team_uuid: team, name: 'ALPHA', name_key: 'alpha' })
        await read(null, req)
        expect(calls).toBe(2)
        await t.db.query(`UPDATE crm_domain_productreference SET aliases = '["FIRST BOOK"]'::jsonb, version = version + 1 WHERE uuid = $1`, [product.uuid])
        await read(null, req)
        expect(calls).toBe(3)
        req.query = { view: 'employee_day', team }
        req.fullPath = '/report?view=employee_day'
        await read(null, req)
        await t.db.query(`UPDATE crm_domain_productreference SET aliases = '[]'::jsonb, version = version + 1 WHERE uuid = $1`, [product.uuid])
        await read(null, req)
      })
      expect(calls).toBe(4)
    })

    it('test_product_parser_version_bypasses_old_cache_without_source_mutation', async () => {
      const team = randomUUID()
      const req = request({ teams: [team] })
      req.query = { view: 'product_day', team }
      const read = reader()
      await t.run(async () => {
        mapping.version = 'old-parser'
        await read(null, req); await read(null, req)
        expect(calls).toBe(1)
        mapping.version = 'new-parser'
        await read(null, req)
      })
      expect(calls).toBe(2)
    })

    extra({ t: () => t, calls: () => calls, bump: () => ++calls, request })
  })
}

suite('ReportCacheTests', () => {})

suite('StaleReportTests', h => {
  // The product table may show the same viewer's last report while a fresh one builds.
  const stale_reader = (options: Record<string, any> = {}) => cached_report(null, options)(async (_view: unknown, request: Req) => {
    const n = h.bump()
    return respond(200, { call: n, gross: request.auth.mkt_sales_gross === true })
  })
  /** Simulate new data: the data-fingerprinted entry no longer matches. */
  const fresh_expired = (addTrue = false) => {
    const cache = h.t().rt.cache!
    const saved = { ...cache }
    cache.get = async (key: string) => (key.startsWith('published-report:v2:') ? null : saved.get(key))
    if (addTrue) cache.add = async () => true
    return () => Object.assign(cache, saved)
  }

  it('test_same_scope_gets_last_report_then_fresh_header_rebuilds', async () => {
    const t = h.t()
    const read = stale_reader({ stale_ttl: 600 })
    await t.run(async () => {
      expect((await read(null, h.request())).body).toEqual({ call: 1, gross: false })
      const restore = fresh_expired()
      const stale = await read(null, h.request())
      expect(stale.body).toEqual({ call: 1, gross: false, stale_report: true })
      expect(h.calls()).toBe(1)
      const fresh_request = h.request(); fresh_request.headers = { 'X-Report-Fresh': '1' }
      const cache = t.rt.cache!, add = cache.add
      cache.add = async () => true
      expect((await read(null, fresh_request)).body).toEqual({ call: 2, gross: false })
      cache.add = add
      expect((await read(null, h.request())).body).toEqual({ call: 2, gross: false, stale_report: true })
      restore()
    })
  })

  it('test_stale_report_never_crosses_authorization_scope', async () => {
    const t = h.t()
    const read = stale_reader({ stale_ttl: 600 })
    await t.run(async () => {
      const admin = h.request(); admin.auth.mkt_sales_gross = true
      await read(null, admin)
      const restore = fresh_expired(true)
      expect((await read(null, h.request())).body).not.toHaveProperty('stale_report') // 90% viewer
      expect((await read(null, h.request({ teams: ['b'] }))).body).not.toHaveProperty('stale_report')
      expect((await read(null, h.request({ actor: 'two', expanded: false }))).body).not.toHaveProperty('stale_report')
      restore()
    })
    expect(h.calls()).toBe(4)
  })

  it('test_opt_in_stale_only_for_clients_that_ask', async () => {
    const t = h.t()
    const read = stale_reader({ stale_ttl: 600, stale_opt_in: true })
    await t.run(async () => {
      await read(null, h.request())
      const restore = fresh_expired(true)
      expect((await read(null, h.request())).body).not.toHaveProperty('stale_report') // e.g. market report, warmer
      const asking = h.request(); asking.headers = { 'X-Report-Stale': '1' }
      expect(((await read(null, asking)).body as any).stale_report).toBe(true)
      restore()
    })
    expect(h.calls()).toBe(2)
  })

  it('test_default_reports_keep_no_stale_fallback', async () => {
    const t = h.t()
    const read = stale_reader()
    await t.run(async () => {
      await read(null, h.request())
      const restore = fresh_expired(true)
      expect((await read(null, h.request())).body).not.toHaveProperty('stale_report')
      restore()
    })
    expect(h.calls()).toBe(2)
  })
})
