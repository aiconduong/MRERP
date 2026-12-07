// Node-side checks for crm_domain/pos_client.py and pos_sync.py helpers (no Python test file targets them in the prod
// image). They need webcake_sync.ts (SyncError) and run once that module is ported.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { crmTestApp } from '../platform/testing.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ready = existsSync(HERE + 'webcake_sync.ts') || process.env.POS_TEST_STUB === '1'

describe.skipIf(!ready)('PosClientTests', () => {
  it('test_key_file_round_trip_and_invalid_key', async () => {
    const client = await import('./pos_client.js')
    const t = await crmTestApp([])
    const dir = mkdtempSync(join(tmpdir(), 'pos-keys-'))
    t.config.extra.POS_KEYS_DIR = dir
    try {
      const id = '0F9A4A2E-1111-4222-8333-444455556666'
      await t.run(() => client.save_key(id, 'pos_user_abcdefghijklmnopqrstuvwxyz'))
      expect(await t.run(() => client.read_key(id.toLowerCase()))).toBe('pos_user_abcdefghijklmnopqrstuvwxyz')
      expect(await t.run(() => client.read_key('not-a-uuid'))).toBeNull()
      await t.run(() => client.save_key(id, 'short'))
      expect(await t.run(() => client.read_key(id))).toBeNull()
      await t.run(() => client.delete_key(id))
      await t.run(() => client.delete_key(id)) // missing file is fine
      expect(await t.run(() => client.read_key(id))).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('test_iter_orders_reads_every_page_and_only_gets', async () => {
    const client = await import('./pos_client.js')
    const t = await crmTestApp([])
    const calls: { url: string; method: string }[] = []
    t.rt.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET' })
      const page = Number(new URL(url).searchParams.get('page_number'))
      return new Response(JSON.stringify({ success: true, total_pages: 2, data: [{ id: page }, 'x'] }))
    }) as any
    const rows = await t.run(() => client.orders('pos_user_abcdefghijklmnopqrstuvwxyz', '123', 1700000000.9, 1700003600.2))
    expect(rows).toEqual([{ id: 1 }, { id: 2 }])
    expect(calls.map(c => c.method)).toEqual(['GET', 'GET'])
    expect(calls[0].url).toBe('https://pos.pages.fm/api/v1/shops/123/orders?page_number=1&page_size=50&updateStatus=updated_at'
      + '&startDateTime=1700000000&endDateTime=1700003600&api_key=pos_user_abcdefghijklmnopqrstuvwxyz')
  })

  it('test_errors_never_carry_the_url', async () => {
    const client = await import('./pos_client.js')
    const t = await crmTestApp([])
    const reason = async (status: number, body = '{}') => {
      t.rt.fetch = (async () => new Response(body, { status })) as any
      try {
        await t.run(() => client.shops('pos_user_abcdefghijklmnopqrstuvwxyz'))
        return 'ok'
      } catch (e: any) {
        return e.message
      }
    }
    expect(await reason(401)).toBe('auth_required')
    expect(await reason(403)).toBe('auth_required')
    expect(await reason(429)).toBe('rate_limited')
    expect(await reason(500)).toBe('upstream_unavailable')
    expect(await reason(200, 'not json')).toBe('invalid_response')
    expect(await reason(200, '{"success": false, "shops": []}')).toBe('invalid_response')
    expect(await reason(200, '{"shops": [{"id": "abc"}]}')).toBe('invalid_response')
    t.rt.fetch = (async () => new Response('{"shops": [{"id": 77, "name": "Shop"}]}')) as any
    expect(await t.run(() => client.shops('pos_user_abcdefghijklmnopqrstuvwxyz'))).toEqual([{ shop_id: '77', name: 'Shop' }])
  })

  it('test_page_limit_known_from_first_page', async () => {
    const client = await import('./pos_client.js')
    const t = await crmTestApp([])
    let calls = 0
    t.rt.fetch = (async () => { calls += 1; return new Response(JSON.stringify({ total_pages: 401, data: [] })) }) as any
    await expect(t.run(() => client.orders('pos_user_abcdefghijklmnopqrstuvwxyz', '1', 0, 1))).rejects.toThrow('page_limit')
    expect(calls).toBe(1)
  })
})

describe.skipIf(!ready)('PosSyncWindowTests', () => {
  it('test_counts_from_is_thirty_days_before_the_local_day', async () => {
    const sync = await import('./pos_sync.js')
    const { pyIsoformat } = await import('../../../core/src/extra/crm-sales-py.js')
    const start = sync.counts_from({ counts_from: null }, new Date('2026-12-04T18:30:00Z')) // 05/12 01:30 in Vietnam
    expect(pyIsoformat(start)).toBe('2026-11-05T00:00:00+07:00')
    expect(pyIsoformat(sync.counts_from({ counts_from: '2026-11-01 17:00:00+00' }))).toBe('2026-11-01T17:00:00+00:00')
  })
})
