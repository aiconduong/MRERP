// Port of test_source_guard.py (ADR-0115: CRM only reads its sources). The code-scanning tests read the Node
// modules of this directory instead of the Python files.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runWith } from '@mrerp/core'
import { describe, expect, it } from 'vitest'
import { Request, SourceWriteBlocked, build_opener, check } from './source_guard.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const APPS = fileURLToPath(new URL('../../../../../', import.meta.url)) // apps/
const URLS = ['https://api.webcake.io/api/v1/pages/all', 'https://pos.pages.fm/api/v1/shops/1/orders',
  'https://graph.facebook.com/v21.0/act_1/campaigns', 'https://googleads.googleapis.com/v20/customers/1/googleAds:mutate',
  'https://sheets.googleapis.com/v4/spreadsheets/x', 'https://api.ladipage.com/x']
// Modules allowed to open network connections themselves: they only talk to MRERP's own services or to CRM's
// own readers (facebook-reader, google-ads-reader), never to a source host.
const INTERNAL_ONLY = new Set(['identity.ts', 'automation_context.ts', 'facebook_configuration.ts', 'google_ads.ts', 'reader_client.ts'])
const SOURCE_LITERAL = /webcake\.io|pages\.fm|graph\.facebook\.com|googleapis\.com|docs\.google\.com|ladipage\.com/

const codeFiles = () => readdirSync(HERE).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.startsWith('sim_')).sort()

describe('GuardTests', () => {
  it('test_only_get_reaches_a_source', () => {
    for (const url of URLS) {
      check(Request(url)) // a read is fine
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(() => check(Request(url, { method }))).toThrow(SourceWriteBlocked)
      expect(() => check(Request(url, { data: Buffer.from('{}') }))).toThrow(SourceWriteBlocked) // a body makes urllib send POST
    }
  })

  it('test_a_write_never_leaves_the_machine', async () => {
    const calls: string[] = []
    const fetch = (async (url: string) => { calls.push(url); return new Response('{}') }) as any
    await runWith({ db: null as any, fetch }, async () => {
      const opener = build_opener()
      await expect(opener.open(Request('https://api.webcake.io/api/v1/pages/1', { method: 'PUT' }))).rejects.toThrow(SourceWriteBlocked)
      expect(calls).toEqual([])
      await opener.open(Request('https://api.webcake.io/api/v1/pages/all'))
      expect(calls).toEqual(['https://api.webcake.io/api/v1/pages/all'])
    })
  })

  it('test_webcake_and_pos_open_through_the_guard', () => {
    for (const name of ['webcake_sync.ts', 'webcake_history.ts', 'pos_client.ts']) {
      if (!existsSync(HERE + name)) continue // not ported yet
      expect(readFileSync(HERE + name, 'utf8'), name).toMatch(/from '\.\/source_guard\.js'/)
    }
  })

  it('test_no_other_module_opens_the_network_or_names_a_source_host_outside_the_guard', () => {
    const guarded = new Set(['webcake_sync.ts', 'webcake_history.ts', 'pos_client.ts', 'source_guard.ts'])
    for (const name of codeFiles()) {
      const text = readFileSync(HERE + name, 'utf8')
      const rawNetwork = /\bhttpFetch\s*\(|(?<![\w.])fetch\s*\(|from 'node:(https?|net)'|from '(undici|node-fetch|axios)'/.test(text)
      if (guarded.has(name)) continue
      if (rawNetwork) expect(INTERNAL_ONLY.has(name), `${name}: Mở kết nối mạng phải đi qua source_guard (ADR-0115).`).toBe(true)
      if (INTERNAL_ONLY.has(name)) expect(SOURCE_LITERAL.test(text), `${name}: Module nội bộ không được gọi thẳng tới nguồn.`).toBe(false)
    }
  })

  it('test_readers_never_write', () => {
    // Python skips this when the reader sources are not in the image; the Node port has none.
    if (!existsSync(APPS + 'facebook-reader')) return
    const meta = readFileSync(APPS + 'facebook-reader/meta.py', 'utf8')
    expect(new Set([...meta.matchAll(/method\s*=\s*["'](\w+)/g)].map(m => m[1]))).toEqual(new Set(['GET']))
    const gads = readFileSync(APPS + 'google-ads-reader/gads.py', 'utf8')
    expect(gads).not.toMatch(/f?['"][^'"\n]*:mutate/)
    expect(gads).toContain("endswith('/googleAds:search')")
  })

  it('test_no_bulk_attach_extension', () => {
    expect(existsSync(APPS + 'webcake-attach-extension'), 'Tiện ích ghi vào Webcake đã gỡ (ADR-0115).').toBe(false)
  })
})
