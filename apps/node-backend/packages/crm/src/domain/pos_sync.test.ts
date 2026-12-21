// Node-side checks for crm_domain/pos_sync.py (no Python test targets it in the prod image). Runs once the modules it
// reaches (webcake_sync, webcake_test, webcake_attribution) are ported.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { crmTestApp } from '../platform/testing.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ready = ['webcake_sync.ts', 'webcake_test.ts', 'webcake_attribution.ts'].every(f => existsSync(HERE + f)) || process.env.POS_TEST_STUB === '1'
const TEAM = '11111111-2222-4333-8444-555555555555'
const KEY = 'pos_user_abcdefghijklmnopqrstuvwxyz0123'

describe.skipIf(!ready)('PosSyncTests', () => {
  it('test_new_key_lists_shops_then_reads_old_pages_into_the_preview', async () => {
    const client = await import('./pos_client.js')
    const sync = await import('./pos_sync.js')
    const t = await crmTestApp([])
    // patch('crm_domain.webcake_test.config'): prod reads /run/webcake-test/config.json; here the Team has no receiving
    // key (Webcake receiving off), so pos_orders.team_config answers None as for a Team before its cutover.
    const { _impl } = await import('./webcake_test.js')
    _impl.config = async () => ({ enabled: true, token: 'synthetic-'.repeat(10), currency: 'VND', amount: '1000', report_webhook: { enabled: false } })
    const dir = mkdtempSync(join(tmpdir(), 'pos-keys-'))
    t.config.extra.POS_KEYS_DIR = dir
    try {
      t.rt.now = () => new Date('2026-12-04T05:00:00Z')
      await t.run(() => client.save_key(TEAM, KEY))
      await t.db.query(`INSERT INTO crm_domain_poskey (uuid, team_uuid, key_hint, key_revision, shops_revision, shops_seen, counts_from, last_error, created_at)
        VALUES ($1, $1, '0123', 'rev1', '', '[]', '2026-11-04 17:00:00+00', '', now())`, [TEAM])
      const urls: string[] = []
      t.rt.fetch = (async (url: string) => {
        urls.push(new URL(url).pathname)
        if (url.includes('/shops?')) return new Response(JSON.stringify({ shops: [{ id: 501, name: 'EDU shop' }] }))
        if (url.includes('/shops/501?')) return new Response(JSON.stringify({ shop: { currency: 'php' } }))
        return new Response(JSON.stringify({ total_pages: 1, data: [
          { id: 1, system_id: 1, inserted_at: '2026-10-01T00:00:00', link: 'https://edu.example/p?utm_source=LINHTX', money_to_collect: 599, order_currency: 'PHP' },
          { id: 2, system_id: 2, inserted_at: '2026-10-02T00:00:00' },
        ] }))
      }) as any
      expect(await t.run(() => sync.auto_pos())).toBe(true) // lists the key's shops
      const key = (await t.db.query('SELECT shops_revision, shops_seen, last_error FROM crm_domain_poskey')).rows[0]
      expect(key).toEqual({ shops_revision: 'rev1', shops_seen: ['501'], last_error: '' })
      expect(await t.run(() => sync.auto_pos())).toBe(true) // fills the currency
      expect((await t.db.query('SELECT currency, enabled, key_id FROM crm_domain_posshop')).rows).toEqual([{ currency: 'PHP', enabled: true, key_id: TEAM }])
      expect(await t.run(() => sync.auto_pos())).toBe(true) // reads one day
      const shop = (await t.db.query("SELECT last_error, orders_seen, cursor_until::text AS cursor FROM crm_domain_posshop")).rows[0]
      expect(shop).toEqual({ last_error: '', orders_seen: 2, cursor: '2026-11-05 17:00:00+00' })
      const connection = (await t.db.query('SELECT preview FROM crm_domain_posconnection')).rows[0]
      expect(connection.preview.map((p: any) => [p.order, p.old, p.reason])).toEqual([['1', true, ''], ['skipped', undefined, 'skipped']])
      expect(connection.preview[1].skipped).toEqual({ pos_missing_link: 1 })
      const audit = (await t.db.query("SELECT action, after FROM crm_domain_audit ORDER BY created_at, action DESC")).rows
      expect(audit.map(a => a.action)).toEqual(['pos_sync.started', 'pos_sync.finished'])
      expect(audit[1].after).toEqual({ shop_id: '501', read: 2, written: 0, until: '2026-11-05T17:00:00+00:00' })
      expect(urls.every(u => u.startsWith('/api/v1/shops'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('shows an unexpected failure on the shop instead of leaving it looking fine', async () => {
    const client = await import('./pos_client.js')
    const sync = await import('./pos_sync.js')
    const t = await crmTestApp([])
    const { _impl } = await import('./webcake_test.js')
    const dir = mkdtempSync(join(tmpdir(), 'pos-keys-'))
    t.config.extra.POS_KEYS_DIR = dir
    try {
      t.rt.now = () => new Date('2026-12-04T05:00:00Z')
      await t.run(() => client.save_key(TEAM, KEY))
      await t.db.query(`INSERT INTO crm_domain_poskey (uuid, team_uuid, key_hint, key_revision, shops_revision, shops_seen, counts_from, last_error, created_at)
        VALUES ($1, $1, '0123', 'rev1', 'rev1', '[]', '2026-11-04 17:00:00+00', '', now())`, [TEAM])
      await t.db.query(`INSERT INTO crm_domain_posshop (shop_id, team_uuid, name, currency, enabled, key_id, last_error, orders_seen, updated_at)
        VALUES ('501', $1, 'Shop', 'PHP', true, $1, '', 0, now())`, [TEAM])
      _impl.config = async () => { throw new Error('boom') }
      await expect(t.run(() => sync.auto_pos())).rejects.toThrow('boom')
      const shop = (await t.db.query('SELECT last_error, last_ok_at, cursor_until FROM crm_domain_posshop')).rows[0]
      expect(shop).toEqual({ last_error: sync.ORDER_FAILED, last_ok_at: null, cursor_until: null })
      expect(await t.run(() => sync.auto_pos())).toBe(false) // waits the normal 10 minutes
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
