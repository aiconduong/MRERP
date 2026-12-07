// Not a direct Python test file (test_report_day_cache covers it through the reports): the cache is optional,
// bounded and never fails a report.
import { describe, expect, it } from 'vitest'
import { crmTestApp } from '../platform/testing.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { read, write } from './snapshot_cache.js'

describe('snapshot_cache', () => {
  it('round-trips when enabled, misses when disabled or broken', async () => {
    const t = await crmTestApp([])
    await t.run(async () => {
      await write('k', { a: 1 })
      expect(await read('k')).toBeNull() // disabled by default
      t.config.extra.CRM_REPORT_CACHE_ENABLED = 'true'
      await write('k', [{ a: PyDecimal.of('1.50') }, 'x'])
      const back = await read('k')
      expect(back[0].a.toString()).toBe('1.50')
      expect(back[1]).toBe('x')
      const cache = t.rt.cache!
      const original = cache.get
      cache.get = async () => { throw new Error('ConnectionError') }
      expect(await read('k')).toBeNull()
      cache.get = original
      await cache.set('py', 'pickled-bytes', 60)
      expect(await read('py')).toBeNull()
    })
  })
})
