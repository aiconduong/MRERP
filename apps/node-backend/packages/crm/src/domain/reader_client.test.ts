// Port of test_facebook.ReaderClientTests and test_combined_reader.CombinedReaderTests (reader_client.py).
import { describe, expect, it, vi } from 'vitest'
import { runWith } from '@mrerp/core'
import { MetaClient, MetaError, list } from './reader_client.js'

const A64 = 'a'.repeat(64)

/** A runtime without a database: the reader client only needs the clock and the outbound transport. */
function rt(over: { fetch?: typeof fetch; now?: () => Date } = {}) {
  return { db: null as any, config: { extra: {} }, ...over }
}

describe('ReaderClientTests', () => {
  it('test_fixed_operations_and_cursor_loop', async () => {
    await runWith(rt(), async () => {
      const client = new MetaClient()
      const call = vi.fn().mockResolvedValueOnce({ data: [1], cursor: 'a' }).mockResolvedValueOnce({ data: [2], cursor: null })
      client.call = call
      expect(await list(client.pages('me/adaccounts', { fields: 'id,name,currency,timezone_name' }))).toEqual([1, 2])
      expect(call.mock.calls.at(-1)).toEqual(['accounts', { cursor: 'a' }])
      client.call = vi.fn().mockResolvedValue({ data: [], cursor: 'a' })
      await expect(list(client.pages('me/adaccounts', { fields: 'id,name,currency,timezone_name' }))).rejects.toBeInstanceOf(MetaError)
      for (const path of ['https://evil.test', 'me/permissions', 'act_1/ads']) {
        await expect(list(client.pages(path, {}))).rejects.toBeInstanceOf(MetaError)
      }
    })
  })

  it('test_no_credentials_or_fallback_transport', async () => {
    const requests: { url: string; init: RequestInit }[] = []
    let fail = false
    const fetchStub = (async (url: any, init: any) => {
      requests.push({ url: String(url), init })
      if (fail) throw new Error('sensitive')
      return new Response(`{"configured":true,"revision":"${A64}"}`, { status: 200 })
    }) as typeof fetch
    await runWith(rt({ fetch: fetchStub }), async () => {
      await new MetaClient().verify_read_only()
      const req = requests.at(-1)!
      expect(req.init.method).toBe('GET')
      expect(req.url.startsWith('https://facebook-reader:8443/v1/legacy/status')).toBe(true)
      expect((req.init.headers as Record<string, string>)['Authorization']).toBeUndefined()
      fail = true
      const error = await new MetaClient().verify_read_only().catch(e => e)
      expect(error).toBeInstanceOf(MetaError)
      expect(String(error.message)).not.toContain('sensitive')
    })
  })

  it('test_changed_revision_fails', async () => {
    const fetchStub = (async () => new Response(`{"revision":"${'b'.repeat(64)}"}`, { status: 200 })) as unknown as typeof fetch
    await runWith(rt({ fetch: fetchStub }), async () => {
      const error = await new MetaClient({ expected_revision: A64 }).verify_read_only().catch(e => e)
      expect(error).toBeInstanceOf(MetaError)
      expect(error.code).toBe('revision')
    })
  })
})

describe('CombinedReaderTests', () => {
  // The Python test ran inside November 2026 (the insights period must be the current month).
  const november = () => new Date('2026-11-10T03:00:00Z')
  const params = (since: string) => ({ fields: 'account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency,actions', level: 'campaign', time_increment: 1, time_range: `{"since":"${since}","until":"${since}"}` })

  it('test_first_page_is_not_discarded_or_queried_twice', async () => {
    await runWith(rt({ now: november }), async () => {
      const client = new MetaClient({ expected_revision: A64 })
      const first = { account: { id: 'act_1', currency: 'USD', timezone_name: 'UTC', name: 'QA' }, data: [{ campaign_id: '1' }], cursor: 'next' }
      const call = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce({ data: [{ campaign_id: '2' }], cursor: null })
      client.call = call
      await client.prepare_account_insights('act_1', '2026-11-03', '2026-11-03')
      expect((await client.get('act_1', { fields: 'id,name,currency,timezone_name' }))['currency']).toBe('USD')
      const rows = await list(client.pages('act_1/insights', params('2026-11-03')))
      expect(rows).toEqual([{ campaign_id: '1' }, { campaign_id: '2' }])
      expect(call.mock.calls.length).toBe(2)
      expect(call.mock.calls.at(-1)![0]).toBe('insights')
      expect(call.mock.calls.at(-1)![1]['cursor']).toBe('next')
      expect(client.page_count).toBe(2)
    })
  })

  it('test_prepared_page_cannot_be_used_for_another_period', async () => {
    await runWith(rt({ now: november }), async () => {
      const client = new MetaClient({ expected_revision: A64 })
      client.call = vi.fn().mockResolvedValue({ account: {}, data: [], cursor: null })
      await client.prepare_account_insights('act_1', '2026-11-03', '2026-11-03')
      await expect(list(client.pages('act_1/insights', params('2026-11-02')))).rejects.toBeInstanceOf(MetaError)
    })
  })
})
