// Node-side checks for crm_domain/pos_orders.py. The prod image has no Python test file for pos_orders / pos_client /
// pos_sync / pos_views / sales_reconciliation (test_pos.py exists only in the undeployed repo copy), so these
// expectations were produced by running the prod pos_orders.py functions on the same inputs.
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { crmTestApp } from '../platform/testing.js'
import * as pos from './pos_orders.js'
import { page_identity } from './webcake_dynamic.js'

describe('PosOrderTextRules', () => {
  it('test_utm_code_reads_code_then_campaign_then_nickname', () => {
    const links = ['https://x.com/p?utm_source=LINHTX%20-%20abc', 'https://x.com/p?utm_source=thaopv-vit-1',
      'https://x.com/p?utm_source=ab&utm_campaign=VIETANH', 'https://x.com/p?utm_source=187%F0%9F%91%9877',
      'https://x.com/p?utm_source=%F0%9F%8C%80may', 'https://x.com/p?utm_source=H', null, 'https://x.com/p?utm_source=%C4%90AIGG-x']
    expect(links.map(pos.utm_code)).toEqual(['LINHTX', 'THAOPV', 'VIETANH', '187', 'MAY', '', '', 'ĐAIGG'])
  })

  it('test_marketer_code_needs_exactly_one_code_word', () => {
    const orders = [{ marketer: { name: 'Nguyễn Tất Đạt TATDAT ADS GG THÁI LAN' } }, { marketer: { name: 'BHANH -  FB ADS THÁI LAN' } },
      { marketer: { name: 'Hưng Minh' } }, { marketer: null }, { marketer: { name: 'AAA BBB' } }]
    expect(orders.map(pos.marketer_code)).toEqual(['TATDAT', 'BHANH', '', '', ''])
  })

  it('test_note_fields_join_wrapped_lines_and_drop_trailing_comma', () => {
    const fields = pos.note_fields('Địa chỉ: 12 A\r\nGói: Buy 2 = 1299 PHP,\nlink: https://x.com/p?utm_source=AB\ncontinued=1\n  \nAds :  LINHTX ,\nhttps://only.value')
    expect(Object.entries(fields)).toEqual([
      ['Địa chỉ', '12 A'], ['Gói', 'Buy 2 = 1299 PHP'], ['link', 'https://x.com/p?utm_source=ABcontinued=1'], ['Ads', 'LINHTX ,https://only.value']])
  })

  it('test_whole_units_divides_thb_and_myr_only', () => {
    const out = [pos.whole_units(109900, 'THB'), pos.whole_units(47050, 'MYR'), pos.whole_units(109950.5, 'THB'),
      pos.whole_units(660, 'PHP'), pos.whole_units(null, 'THB'), pos.whole_units(5500.0, 'MYR')]
    expect(out.map(v => (v === null ? 'None' : String(v)))).toEqual(['1099', '470.5', '1099.505', '660', 'None', '55'])
    expect(pos.whole_units(109900, 'THB')).toBeInstanceOf(PyDecimal)
  })

  it('test_masked_phone_and_item_names', () => {
    expect([pos.masked('+63 912 345 6789'), pos.masked('12345'), pos.masked(null)]).toEqual(['6391•••789', '', ''])
    expect(pos.item_names({ items: [{ variation_info: { name: ' Book A ' } }, { name: 'B' }, 'x', { name: '  ' }] })).toEqual(['Book A', 'B'])
  })

  it('test_to_delivery_matches_python', async () => {
    const o1 = { system_id: 123, id: 9, inserted_at: '2026-12-01T03:04:05', link: 'https://edu.example/p?utm_source=LINHTX%20-%20x',
      items: [{ variation_info: { name: 'Book "A"' } }, { name: 'Book B' }], money_to_collect: 1299, order_currency: 'php',
      bill_phone_number: '09123', bill_full_name: 'N' }
    const o2 = { system_id: '77', inserted_at: '2026-12-01T03:04:05.123456Z', note: 'goi: Buy 1 = 599 PHP\nlink: https://a.example/x?utm_source=187abc',
      marketer: { name: 'X TATDAT ADS' }, total_quantity: 3, money_to_collect: 109900, order_currency: 'THB' }
    const o3 = { system_id: '78', inserted_at: '2026-12-01 03:04:05', total_quantity: 2, money_to_collect: 109900, order_currency: 'THB', link: 'https://t.example/' }
    const o4 = { system_id: 'x1', link: 'https://t.example/' }
    const o5 = { system_id: '79', inserted_at: 'bad', link: 'https://t.example/' }
    const o6 = { system_id: '80', inserted_at: '2026-12-01T00:00:00' }
    const o7 = { system_id: '81', note: 'radio_input_1: Buy = 1', inserted_at: '2026-12-01T00:00:00', link: 'https://t.example/' }
    const res = []
    for (const o of [o1, o2, o3, o4, o5, o6, o7]) res.push(await pos.to_delivery(o, 555, o === o2 ? { product: 'goi' } : null, null))
    expect(JSON.stringify(res)).toBe(JSON.stringify([
      [{ ads: 'LINHTX', product: 'Book "A"', goi: 'Buy 2 "Book \'A\'" "Book B" = 1299 PHP + Free Shipping', link: 'https://edu.example/p?utm_source=LINHTX%20-%20x', message_time: '2026-12-01T03:04:05+00:00', ladi_form_id: 'pos-555', phone: '09123', name: 'N' }, null],
      [{ goi: 'Buy 1 = 599 PHP', product: 'Buy 1 = 599 PHP', ads: 'TATDAT', link: 'https://a.example/x?utm_source=187abc', message_time: '2026-12-01T03:04:05.123456+00:00', ladi_form_id: 'pos-555' }, null],
      [{ goi: 'Buy 2 "POS" = 1099 THB + Free Shipping', link: 'https://t.example/', message_time: '2026-12-01T03:04:05+00:00', ladi_form_id: 'pos-555' }, null],
      [null, 'pos_invalid_order'], [null, 'pos_invalid_order'], [null, 'pos_missing_link'], [null, 'pos_webcake_order']]))
  })

  it('test_amount_over_a_million_is_worded_like_python_g_format', async () => {
    const [data] = await pos.to_delivery({ system_id: '1', inserted_at: '2026-12-01T00:00:00', link: 'https://v.example/', money_to_collect: 1250000, order_currency: 'VND' }, 1)
    expect(data!.goi).toBe('Buy 1 "POS" = 1.25e+06 VND + Free Shipping')
  })

  it('keeps the POS shipping address when the note has none', async () => {
    const base = { system_id: '7', inserted_at: '2026-12-08T00:00:00', link: 'https://v.example/', money_to_collect: 59900, order_currency: 'THB' }
    const [full] = await pos.to_payload({ ...base, shipping_address: { full_address: '1 Soi A, Bangkok', address: '1 Soi A' } }, 9)
    const [street] = await pos.to_payload({ ...base, shipping_address: { address: ' 2 Soi B ' } }, 9)
    const [noted] = await pos.to_payload({ ...base, note: 'address: 3 Note St', shipping_address: { full_address: 'other' } }, 9)
    const [none] = await pos.to_payload(base, 9)
    expect([full, street, noted, none].map(p => p!.address)).toEqual(['1 Soi A, Bangkok', '2 Soi B', '3 Note St', undefined])
  })

  it('test_canceled_pos_order_payload_status', async () => {
    const order = { system_id: '42', status: 6, inserted_at: '2026-12-01T00:00:00', link: 'https://v.example/p', note: 'goi: Buy 1 = 599 PHP' }
    const [payload, reason] = await pos.to_payload(order, 9)
    expect(reason).toBeNull()
    expect(payload!.status).toBe(pos.CANCELED)
    expect(payload!.display_id).toMatch(/^9\d{18}$/)
  })
})

describe('PosOrderDatabaseRules', () => {
  // 18/12/2026: one order of a Webcake preview page stopped the Malaysia and Trend Ads shops from 15/12.
  it('treats a Webcake preview link as a Webcake order: left to the webhook, or read from POS under the page uuid', async () => {
    const t = await crmTestApp([])
    const team = randomUUID(), page = randomUUID()
    const order = { system_id: '42', inserted_at: '2026-12-14T00:00:00', link: `https://www.webcake.me/preview/${page}?utm_source=x`,
      money_to_collect: 5900, order_currency: 'MYR' }
    await t.db.query(`INSERT INTO crm_domain_posconnection (team_uuid, key_hint, key_revision, shops_revision, shops_seen, only_ladipage, field_map,
      preview, note_fields, last_error, updated_at) VALUES ($1, '', '', '', '[]', true, '{}', '[]', '[]', '', now())`, [team])
    expect(await t.run(() => pos.to_payload(order, 9, null, team))).toEqual([null, 'pos_webcake_order'])
    await t.db.query('UPDATE crm_domain_posconnection SET only_ladipage = false WHERE team_uuid = $1', [team])
    const [payload, reason] = await t.run(() => pos.to_payload(order, 9, null, team))
    expect(reason).toBeNull()
    expect(page_identity(payload!)).toEqual([page, null])
  })

  it('test_takes_webcake_only_when_only_ladipage_is_off', async () => {
    const t = await crmTestApp([])
    const team = randomUUID()
    await t.db.query(`INSERT INTO crm_domain_posconnection (team_uuid, key_hint, key_revision, shops_revision, shops_seen, only_ladipage, field_map,
      preview, note_fields, last_error, updated_at) VALUES ($1, '', '', '', '[]', true, '{}', '[]', '[]', '', now())`, [team])
    expect(await t.run(() => pos.takes_webcake(team))).toBe(false)
    await t.db.query('UPDATE crm_domain_posconnection SET only_ladipage = false WHERE team_uuid = $1', [team])
    expect(await t.run(() => pos.takes_webcake(team))).toBe(true)
    expect(await t.run(() => pos.takes_webcake(null))).toBe(false)
  })

  it('test_campaign_code_reads_the_team_google_campaign', async () => {
    const t = await crmTestApp([])
    t.rt.now = () => new Date('2026-12-04T05:00:00Z')
    const team = randomUUID(), connection = randomUUID(), account = randomUUID()
    await t.db.query(`INSERT INTO crm_domain_googleadsconnection (uuid, team_uuid, source_id, source_revision, mcc_id, identity, version, updated_at, rate)
      VALUES ($1, $2, 's', '', '1', '', 1, now(), 1)`, [connection, team])
    await t.db.query(`INSERT INTO crm_domain_googleadsaccount (uuid, customer_id, name, currency, timezone, manager, status, available, connection_id)
      VALUES ($1, '1', 'a', 'VND', 'Asia/Ho_Chi_Minh', false, 'ENABLED', true, $2)`, [account, connection])
    const day = (id: string, name: string, date: string) => t.db.query(`INSERT INTO crm_domain_googleadscampaignday
      (campaign_id, name, status, date, cost_micros, currency, source_revision, fetched_at, account_id) VALUES ($1, $2, 'ENABLED', $3, 0, 'VND', '', now(), $4)`, [id, name, date, account])
    await day('111', 'OLDNAME - x', '2026-11-01')
    await day('111', 'VIETANH - VIT - 1', '2026-12-01') // newest name last: a renamed campaign follows its new name
    await day('222', 'TEST - x', '2026-12-01') // not a code
    await day('333', 'LINHTX - y', '2026-08-01') // older than 62 days
    pos._campaigns.clear()
    expect(await t.run(() => pos.campaign_code(team, 'https://p.example/?gad_campaignid=111'))).toBe('VIETANH')
    expect(await t.run(() => pos.campaign_code(team, 'https://p.example/?gad_campaignid=222'))).toBe('')
    expect(await t.run(() => pos.campaign_code(team, 'https://p.example/?gad_campaignid=333'))).toBe('')
    expect(await t.run(() => pos.campaign_code(null, 'https://p.example/?gad_campaignid=111'))).toBe('')
    expect(await t.run(() => pos.campaign_code(team, 'https://p.example/?' + Array.from({ length: 101 }, (_, i) => `a${i}=1`).join('&')))).toBe('')
  })
})
