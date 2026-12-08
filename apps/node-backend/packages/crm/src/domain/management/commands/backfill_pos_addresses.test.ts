import { describe, expect, it, vi } from 'vitest'
import { crmTestApp } from '../../../platform/testing.js'

const TEAM = '11111111-2222-4333-8444-555555555555'

vi.mock('../../pos_client.js', () => ({
  read_key: async () => 'k',
  iter_orders: async function* (_k: string, _s: unknown, start: number) {
    if (start === Date.parse('2026-12-01T00:00:00+07:00') / 1000) {
      yield { system_id: 1, inserted_at: '2026-12-01T00:00:00', link: 'https://v.example/', money_to_collect: 599, order_currency: 'PHP', shipping_address: { full_address: '1 Soi A' } }
    }
  },
}))

describe('backfill_pos_addresses', () => {
  it('adds only the address, only on apply, and a second run changes nothing', async () => {
    const { handle } = await import('./backfill_pos_addresses.js')
    const { create } = await import('../../models.js')
    const ladipage = await import('../../ladipage.js')
    const t = await crmTestApp([])
    const display = BigInt(ladipage.order_number('pos', '501', '1', '')).toString()
    await t.db.query(`INSERT INTO crm_domain_poskey (uuid, team_uuid, key_hint, key_revision, shops_revision, shops_seen, counts_from, last_error, created_at)
      VALUES ($1, $1, '0123', 'r', '', '[]', now(), '', now())`, [TEAM])
    await t.run(() => create('PosShop', { shop_id: '501', name: 's', team_uuid: TEAM, enabled: true, key_id: TEAM }))
    await t.run(() => create('WebcakeWebhookInbox', { organization_id: 'qa', team_uuid: TEAM, page_id: TEAM, display_id: display, payload_hash: 'h',
      config_hash: 'c', state: 'accepted', source_day: '2026-12-01', reason: '', receive_count: 1, attempts: 0, received_at: new Date(), last_received_at: new Date(), last_trace_id: 't', payload: { source_platform: 'ladipage', full_name: 'A' } }))
    const lines: string[] = []
    const stdout = { write: (s: string) => { lines.push(s) } } as any
    const row = async () => (await t.db.query<any>('SELECT payload, payload_hash FROM crm_domain_webcakewebhookinbox')).rows[0]
    await t.run(() => handle({ stdout }))
    expect((await row()).payload.address).toBeUndefined()
    expect(lines.join(' ')).toContain('fillable=1')
    await t.run(() => handle({ apply: true, stdout }))
    expect(await row()).toEqual({ payload: { source_platform: 'ladipage', full_name: 'A', address: '1 Soi A' }, payload_hash: 'h' })
    lines.length = 0
    await t.run(() => handle({ apply: true, stdout }))
    expect(lines.join(' ')).toContain('without_address=0')
  }, 60_000)
})
