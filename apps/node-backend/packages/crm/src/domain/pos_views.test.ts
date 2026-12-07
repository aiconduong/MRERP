// Node-side checks for crm_domain/pos_views.py (PosView at /api/v1/crm/webcake/manage/pos/). No Python test targets it
// in the prod image. Runs once webcake_sync.ts, webcake_manage.ts, webcake_teams.ts and webcake_test.ts are ported.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { context, crmTestApp } from '../platform/testing.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ready = ['webcake_sync.ts', 'webcake_manage.ts', 'webcake_teams.ts', 'webcake_test.ts'].every(f => existsSync(HERE + f)) || process.env.POS_TEST_STUB === '1'
const TEAM = '11111111-2222-4333-8444-555555555555'
const KEY = 'pos_user_abcdefghijklmnopqrstuvwxyz0123'
const URL_ = '/api/v1/crm/webcake/manage/pos/'

async function setup() {
  const { PosView } = await import('./pos_views.js')
  // patch('crm_domain.webcake_test.config'): prod reads /run/webcake-test/config.json (ensure_team_receiver needs it).
  const { _impl } = await import('./webcake_test.js')
  _impl.config = async () => ({ enabled: true, token: 'synthetic-'.repeat(10), currency: 'VND', amount: '1000', dynamic_webhook_connections: true,
    webhook_public_url: 'https://crm.example.test/api/v1/crm/webcake-test/receive/',
    report_webhook: { enabled: true, organization_id: 'synthetic', actor_uuid: '00000000-0000-4000-8000-000000000001', team_uuid: TEAM,
      report_binding: { currency: 'VND', price_mode: 'source', date_from: '2026-01-01', new_orders_from: '2026-01-01T00:00:00Z' } } })
  const t = await crmTestApp([app => app.mount(URL_, PosView)])
  t.erp.context = context({ role: 'leader', teams: [{ uuid: TEAM, name: 'EDU' }], webcake_teams: [{ uuid: TEAM, name: 'EDU' }] })
  const dir = mkdtempSync(join(tmpdir(), 'pos-keys-'))
  t.config.extra.POS_KEYS_DIR = dir
  t.config.extra.WEBCAKE_CONNECTION_KEYS_DIR = dir // ensure_team_receiver saves the Team's receiving key here
  return { t, done: () => rmSync(dir, { recursive: true, force: true }) }
}

describe.skipIf(!ready)('PosViewTests', () => {
  it('test_add_key_lists_status_without_the_key', async () => {
    const { t, done } = await setup()
    try {
      t.rt.now = () => new Date('2026-12-04T18:30:00Z')
      const r = await t.request('PUT', URL_, { team_uuid: TEAM, key: KEY })
      expect(r.status).toBe(200)
      expect(r.headers['cache-control']).toBe('no-store')
      expect(r.text).not.toContain(KEY)
      expect(Object.keys(r.json)).toEqual(['keys', 'configured', 'key_hint', 'only_ladipage', 'field_map', 'note_fields', 'confirmed_at',
        'preview', 'shops', 'taken_shops', 'available_shops', 'listing', 'key_error', 'errors'])
      expect(r.json.keys).toEqual([{ id: TEAM, key_hint: '0123', listing: true, error: '', configured: true, counts_from: '2026-11-04T17:00:00Z', shops: 0 }])
      expect(r.json.confirmed_at).toBe('2026-11-04T17:00:00Z')
      const again = await t.request('PUT', URL_, { team_uuid: TEAM, key: KEY })
      expect(again.status).toBe(400)
      expect(again.json).toEqual({ detail: 'Khóa này đã có trong Team.' })
      const bad = await t.request('PUT', URL_, { team_uuid: TEAM, key: 'short key!' })
      expect(bad.json).toEqual({ detail: 'Khóa POS không hợp lệ.' })
    } finally { done() }
  })

  it('test_settings_need_a_key_and_shop_of_another_team_is_409', async () => {
    const { t, done } = await setup()
    try {
      const first = await t.request('PATCH', URL_, { team_uuid: TEAM, shops: [] })
      expect(first.json).toEqual({ detail: 'Dán khóa POS trước.' })
      await t.request('PUT', URL_, { team_uuid: TEAM, key: KEY })
      await t.db.query(`INSERT INTO crm_domain_posshop (shop_id, team_uuid, name, currency, enabled, last_error, orders_seen, updated_at)
        VALUES ('9', '99999999-2222-4333-8444-555555555555', 'Other', '', true, '', 0, now())`)
      const taken = await t.request('PATCH', URL_, { team_uuid: TEAM, shops: [{ shop_id: '9', enabled: true }] })
      expect(taken.status).toBe(409)
      expect(taken.json).toEqual({ detail: 'Shop này đã thuộc Team khác.' })
      const map = await t.request('PATCH', URL_, { team_uuid: TEAM, field_map: { other: 'x' } })
      expect(map.status).toBe(400)
      const ok = await t.request('PATCH', URL_, { team_uuid: TEAM, field_map: { ads: 'Mã', link: '' }, only_ladipage: false })
      expect(ok.status).toBe(200)
      expect(ok.json.field_map).toEqual({ ads: 'Mã' })
      expect(ok.json.only_ladipage).toBe(false)
    } finally { done() }
  })

  it('test_delete_key', async () => {
    const { t, done } = await setup()
    try {
      await t.request('PUT', URL_, { team_uuid: TEAM, key: KEY })
      const missing = await t.request('DELETE', `${URL_}?team=${TEAM}&key_id=99999999-2222-4333-8444-555555555555`)
      expect(missing.json).toEqual({ detail: 'Không tìm thấy khóa này trong Team.' })
      const r = await t.request('DELETE', `${URL_}?team=${TEAM}&key_id=${TEAM}`)
      expect(r.status).toBe(200)
      expect(r.json.keys).toEqual([])
      const audit = (await t.db.query("SELECT action, before FROM crm_domain_audit WHERE kind = 'pos' ORDER BY created_at")).rows
      expect(audit.map(a => a.action)).toEqual(['pos.key_added', 'pos.key_removed'])
      expect(audit[1].before).toEqual({ key_hint: '0123', key: TEAM })
    } finally { done() }
  })
})
