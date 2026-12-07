// Not in the Python suite (the prod image has no test for these one-off commands): the pure helpers of
// apply_pos_campaigns / apply_pos_canceled / apply_pos_marketers / apply_pos_updates / apply_utm_nicknames /
// fix_pos_minor_units, plus the database-only paths that do not need POS or the receiving path. Synthetic data only.
import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { CommandError, stringIO } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { PyDecimal } from '../../../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyFormatThousands0f } from '../../../../../core/src/extra/crm-pos-b-py.js'
import { crmTestApp } from '../../../platform/testing.js'
import * as campaigns from './apply_pos_campaigns.js'
import * as canceled from './apply_pos_canceled.js'
import * as marketers from './apply_pos_marketers.js'
import * as updates from './apply_pos_updates.js'
import * as nicknames from './apply_utm_nicknames.js'
import * as minor from './fix_pos_minor_units.js'

// pos_client imports webcake_sync (not ported yet); none of these tests reads POS.
vi.mock('../../pos_client.js', () => ({ read_key: async () => null, iter_orders: async function* () {} }))

const TEAM = '00000000-0000-4000-8000-00000000000a'
const PAGE = '00000000-0000-4000-8000-0000000000aa'

describe('pure helpers', () => {
  it('code_of reads the form Ads code', () => {
    for (const f of [campaigns.code_of, marketers.code_of, updates.code_of]) {
      expect(f({ fields: { radio: { ads: ' dat ' } } })).toBe('DAT')
      expect(f(null)).toBe('')
      expect(f({ fields: { radio: {} } })).toBe('')
      expect(() => f({ fields: { radio: null } })).toThrow(TypeError)
    }
  })

  it('with_code replaces only an existing Ads field', () => {
    expect(campaigns.with_code({ fields: { radio: { ads: 'A', goi: 'x' } }, page_id: 'p' }, 'B'))
      .toEqual({ fields: { radio: { ads: 'B', goi: 'x' } }, page_id: 'p' })
    expect(campaigns.with_code({ fields: { radio: { goi: 'x' } } }, 'B')).toEqual({ fields: { radio: { goi: 'x' } } })
    expect(nicknames.with_code({ fields: { radio: { ads: '' } } }, 'H1')).toEqual({ fields: { radio: { ads: 'H1' } } })
    expect(nicknames.with_code({ fields: { radio: { ads: 'DAT' } } }, 'H1')).toBeNull()
    expect(nicknames.with_code(null, 'H1')).toEqual({ fields: { radio: { ads: 'H1' } } })
  })

  it('kind sorts held orders', () => {
    expect(canceled.kind({ status: 'pos_canceled' })).toBe('canceled')
    expect(canceled.kind({ fields: { radio: { goi: 'Buy 1 = 399 THB' } } })).toBe('priced')
    expect(canceled.kind({ fields: { radio: { goi: 'Buy 1' } } })).toBe('waiting')
  })

  it('priced, without_ads and same_customer', () => {
    const [amount, currency] = updates.priced({ fields: { radio: { goi: 'Buy 3 = 1,449 THB + Free Shipping' } } })
    expect([amount!.toString(), currency]).toEqual(['1449', 'THB'])
    expect(updates.priced({ fields: { radio: { goi: 'Buy 3' } } })).toEqual([null, ''])
    expect(updates.priced({ fields: { radio: { goi: '= . THB' } } })).toEqual([null, ''])
    expect(updates.without_ads({ a: 1, fields: { radio: { ads: 'X', goi: 'y' } } })).toEqual({ a: 1, fields: { radio: { goi: 'y' } } })
    expect(updates.same_customer({ phone_number: '+66 81-000', inserted_at: 't' }, { phone_number: '6681000', inserted_at: 't' })).toBe(true)
    expect(updates.same_customer({ phone_number: '1', inserted_at: 't' }, { phone_number: '1', inserted_at: 'u' })).toBe(false)
    expect(pyFormatThousands0f(PyDecimal.of('1234567.5'))).toBe('1,234,568')
    expect(pyFormatThousands0f(PyDecimal.of('2.5'))).toBe('2')
  })

  it('corrected divides THB and MYR texts only', () => {
    const fix = minor.corrected('Buy 1 "Kem" = 47000 THB + Free Shipping')!
    expect([fix[0].toString(), fix[1].toString(), fix[2]]).toEqual(['47000', '470', 'Buy 1 "Kem" = 470 THB + Free Shipping'])
    expect(minor.corrected('Buy 1 "Kem" = 109950 MYR + Free Shipping')![2]).toBe('Buy 1 "Kem" = 1099.5 MYR + Free Shipping')
    expect(minor.corrected('Buy 1 "Kem" = 660 PHP + Free Shipping')).toBeNull()
    expect(minor.corrected('Buy 1 Kem = 47000 THB + Free Shipping')).toBeNull()
    const n = minor.fix_normalized({ combo: 'old', amount: '47000.00', currency: 'THB' }, 'old', PyDecimal.of('47000'), PyDecimal.of('470'), 'new')
    expect(n).toEqual({ combo: 'new', amount: '470', currency: 'THB' })
  })
})

describe('commands on the database', () => {
  async function setUp() {
    const t = await crmTestApp([])
    t.rt.now = () => new Date('2026-12-05T03:00:00Z')
    return t
  }

  async function receipt(db: any, over: Record<string, any>) {
    const id = randomUUID()
    const row = { display_id: 'pos-1', payload: {}, payload_hash: 'h', state: 'excluded', reason: 'ads_code_missing_excluded', last_trace_id: 'pos-1',
      source_day: '2026-12-02', review_decision: '', last_received_at: '2026-12-02T00:00:00Z', ...over }
    await db.query(`INSERT INTO crm_domain_webcakewebhookinbox (uuid, organization_id, page_id, display_id, payload, payload_hash, config_hash, state, reason,
      receive_count, attempts, received_at, last_received_at, last_trace_id, duplicate_group, normalized_phone, product, review_decision, review_version,
      normalized, source_day, team_uuid)
      VALUES ($1, 'synthetic', $2, $3, $4, $5, '', $6, $7, 1, 0, now(), $8, $9, '', '', '', $10, 1, '{}', $11, $12)`,
      [id, PAGE, row.display_id, JSON.stringify(row.payload), row.payload_hash, row.state, row.reason, row.last_received_at, row.last_trace_id,
        row.review_decision, row.source_day, TEAM])
    return id
  }

  it('commands refuse a bad Team, a bad day and a past month', async () => {
    const t = await setUp()
    for (const handle of [campaigns.handle, marketers.handle, updates.handle, nicknames.handle]) {
      await expect(t.run(() => handle({ team: 'x', date_from: '2026-12-01' }))).rejects.toThrow(new CommandError('Team UUID hoặc ngày không hợp lệ.'))
      await expect(t.run(() => handle({ team: TEAM, date_from: '2026-11-30' })))
        .rejects.toThrow('Ngày bắt đầu thuộc tháng đã qua; người dùng chỉ duyệt tính lại tháng hiện tại.')
    }
    await expect(t.run(() => canceled.handle({ team: TEAM, date_from: '2026-13-01' }))).rejects.toThrow('Team UUID hoặc ngày không hợp lệ.')
    await expect(t.run(() => minor.handle({ team: TEAM, date_from: '2026-12-01', before: '2026-12-03T00:00:00' }))).rejects.toThrow('--before cần có múi giờ.')
    await expect(t.run(() => minor.handle({ team: TEAM, date_from: '2026-12-01', before: 'nope' }))).rejects.toThrow('Team UUID, ngày hoặc giờ không hợp lệ.')
    await expect(t.run(() => minor.handle({ team: TEAM, date_from: '2026-11-26' }))).rejects.toThrow('Ngày bắt đầu thuộc tháng đã qua')
  })

  it('apply_utm_nicknames dry run lists nicknames without writing', async () => {
    const t = await setUp()
    await receipt(t.db, { display_id: 'a', payload: { location: 'https://x.test/p?utm_source=H1-abc', fields: { radio: {} } } })
    await receipt(t.db, { display_id: 'b', payload: { location: 'https://x.test/p?utm_source=H1', fields: { radio: { ads: '' } } }, source_day: '2026-12-03' })
    await receipt(t.db, { display_id: 'c', payload: { location: 'https://x.test/p?utm_source=H1' }, review_decision: 'keep' })
    await receipt(t.db, { display_id: 'd', payload: { location: 'https://x.test/p?utm_source=H1' }, last_trace_id: 'wc-1' })
    await receipt(t.db, { display_id: 'e', payload: { location: 'https://x.test/p?utm_source=H1', fields: { radio: { ads: 'DAT' } } } })
    const out = stringIO()
    await t.run(() => nicknames.handle({ team: TEAM, date_from: '2026-12-01', stdout: out }))
    expect(out.getvalue()).toBe('2026-12-02: 1 đơn\n2026-12-03: 1 đơn\nBiệt danh: H1 2\nTổng: 2 đơn (chạy thử, chưa ghi gì)\n')
    expect((await t.db.query<any>("SELECT count(*)::int AS n FROM crm_domain_webcakewebhookinbox WHERE state = 'pending'")).rows[0].n).toBe(0)
  })

  it('fix_pos_minor_units leaves receipts read after the old reader stopped', async () => {
    const t = await setUp()
    const id = await receipt(t.db, { state: 'accepted', reason: 'form_submitted', payload_hash: 'new',
      payload: { fields: { radio: { goi: 'Buy 1 "Kem" = 470 THB + Free Shipping' } } } })
    await t.db.query(`INSERT INTO crm_domain_webcakedeliveryevidence (receipt_id, payload_hash, payload, received_at)
      VALUES ($1, 'new', '{}', '2026-12-03T04:00:00Z')`, [id])
    const out = stringIO()
    await t.run(() => minor.handle({ team: TEAM, date_from: '2026-12-01', commit: true, stdout: out }))
    expect(out.getvalue()).toBe('Tổng: 0 đơn {}, 0 đơn bỏ "nội dung khác"\n')
    expect(await t.run(() => minor.read_by_old_reader({ uuid: id, payload_hash: 'new' }))).toBe(false)
  })

  it('apply_utm_nicknames --commit puts the receipt back in the queue with the nickname as its Ads code', async () => {
    const t = await setUp()
    const id = await receipt(t.db, { display_id: 'a', payload: { location: 'https://x.test/p?utm_source=H1', fields: { radio: { goi: 'x' } } } })
    const kept = await receipt(t.db, { display_id: 'b', payload: { location: 'https://x.test/p?utm_source=H1' }, review_decision: 'keep' })
    const out = stringIO()
    await t.run(() => nicknames.handle({ team: TEAM, date_from: '2026-12-01', commit: true, stdout: out }))
    expect(out.getvalue()).toBe('2026-12-02: 1 đơn\nBiệt danh: H1 1\nTổng: 1 đơn\nĐã đưa 1 đơn về chờ xử lý lại.\n')
    const row = (await t.db.query<any>('SELECT * FROM crm_domain_webcakewebhookinbox WHERE uuid = $1', [id])).rows[0]
    expect([row.state, row.reason, row.payload.fields.radio]).toEqual(['pending', 'received', { goi: 'x', ads: 'H1' }])
    expect(row.payload_hash).not.toBe('h')
    expect(row.next_attempt_at).not.toBeNull()
    const audit = (await t.db.query<any>('SELECT action, kind, object_uuid::text AS object_uuid, before, after FROM crm_domain_audit')).rows
    expect(audit).toEqual([{ action: nicknames.ACTION, kind: 'webcake', object_uuid: id,
      before: { payload_hash: 'h', state: 'excluded', reason: 'ads_code_missing_excluded' }, after: { payload_hash: row.payload_hash, ads: 'H1' } }])
    expect((await t.db.query<any>('SELECT state FROM crm_domain_webcakewebhookinbox WHERE uuid = $1', [kept])).rows[0].state).toBe('excluded')
    // A second run finds nothing left to do.
    const again = stringIO()
    await t.run(() => nicknames.handle({ team: TEAM, date_from: '2026-12-01', commit: true, stdout: again }))
    expect(again.getvalue()).toBe('Biệt danh: \nTổng: 0 đơn\n')
  })

  it('apply_pos_canceled refuses a Team without a receiving key', async () => {
    const t = await setUp()
    const { _impl } = await import('../../webcake_test.js')
    const original = _impl.config
    _impl.config = async () => ({ report_webhook: { enabled: true }, dynamic_webhook_connections: true }) // webcake_test.config
    try {
      await expect(t.run(() => canceled.handle({ team: TEAM, date_from: '2026-12-01', commit: true }))).rejects.toThrow('Team chưa có khóa nhận đơn.')
    } finally { _impl.config = original }
  })
})
