// Not in the Python suite: the apply_team_blacklist command (ADR-0125) on synthetic orders, plus the
// initialize_webcake_blacklist first-run command. Phones are synthetic; output never contains them.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { stringIO } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { crmTestApp } from '../../../platform/testing.js'
import { handle } from './apply_team_blacklist.js'
import { handle as initialize } from './initialize_webcake_blacklist.js'

const TEAM = '00000000-0000-4000-8000-00000000000a'
const PAGE = '00000000-0000-4000-8000-0000000000aa'

describe('apply_team_blacklist', () => {
  let dir = ''
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = '' })

  async function setUp() {
    dir = mkdtempSync(join(tmpdir(), 'apply-blacklist-'))
    const blacklist = join(dir, 'phone-blacklist.json')
    writeFileSync(blacklist, JSON.stringify({ version: 4, entries: [{ phone: '9170000001', blocked: true, reason: 'QA' }] }))
    const t = await crmTestApp([], { config: { extra: { WEBCAKE_BLACKLIST_PATH: blacklist } } })
    t.rt.now = () => new Date('2026-12-05T03:00:00Z')
    const db = t.db
    await db.query(`INSERT INTO crm_domain_webcakereportbinding (id, organization_id, page_id, employee_uuid, team_uuid, employee_code, date_from,
      new_orders_from, price_mode, amount, currency, reporting_enabled, attribution_key)
      VALUES (1, 'synthetic', $1, $2, $3, 'QA', '2026-12-01', '2026-12-01T00:00:00Z', 'source', NULL, 'PHP', true, '')`, [PAGE, randomUUID(), TEAM])
    const orders: Record<string, string> = {}
    const rows: [number, string, string, string | null][] = [
      [1, '2026-12-02', '639170000001', '699.00'], [2, '2026-12-03', '09170000001', '1199.50'],
      [3, '2026-12-03', '09170000002', '500.00'], [4, '2026-11-30', '639170000001', '100.00'], [5, '2026-12-04', '9170000001', null],
    ]
    for (const [id, date, phone, amount] of rows) {
      const order = randomUUID()
      orders[id] = order
      await db.query(`INSERT INTO crm_domain_order (uuid, code, team_uuid, team_name, employee_uuid, employee_name, date, version, updated_at, source,
        customer_name, customer_phone, customer_address, processing, delivery, payment, waybill, carrier, cod_due, value)
        VALUES ($1, $2, $3, 'EDU', NULL, '', $4, 1, now(), 'webcake', 'Synthetic', '', '', '', '', '', '', '', NULL, NULL)`, [order, 'WC-' + id, TEAM, date])
      await db.query(`INSERT INTO crm_domain_webcakesourceorder (id, organization_id, source_id, display_id, page_name, source_created_at, source_updated_at,
        amount, currency, known_test, details, last_seen_at, platform) VALUES ($1, 'synthetic', $2, $3, 'QA', now(), now(), NULL, 'PHP', false, $4, now(), '')`,
        [id, randomUUID(), String(id), JSON.stringify({ phone_number: phone, page_id: PAGE })])
      await db.query(`INSERT INTO crm_domain_webcakereportorder (id, date, state, reason, amount, currency, business_hash, revision, updated_at, binding_id, source_id, order_id)
        VALUES ($1, $2, 'accepted', '', $3, 'PHP', $4, 1, now(), 1, $1, $5)`, [id, date, amount, 'h' + id, order])
      await db.query(`INSERT INTO crm_domain_webcakewebhookinbox (uuid, organization_id, page_id, display_id, payload, payload_hash, config_hash, state, reason,
        receive_count, attempts, received_at, last_received_at, last_trace_id, duplicate_group, normalized_phone, product, review_decision, review_version, normalized)
        VALUES ($1, 'synthetic', $2, $3, '{}', '', '', 'accepted', '', 1, 0, now(), now(), '', '', '', '', '', 1, '{}')`, [randomUUID(), PAGE, String(id)])
    }
    // Order 2 is already used by a settlement: PROTECT keeps it.
    await db.query(`INSERT INTO crm_domain_settlement (uuid, code, period, carrier, waybill, version, updated_at, order_id)
      VALUES ($1, 'S-1', '2026-12', 'QA', 'W1', 1, now(), $2)`, [randomUUID(), orders[2]])
    return { t, db, orders }
  }

  it('dry run lists days and money without writing', async () => {
    const { t, db } = await setUp()
    const out = stringIO()
    await t.run(() => handle({ team: TEAM, date_from: '2026-12-01', stdout: out }))
    expect(out.getvalue()).toBe('2026-12-02: 1 đơn · 699.00 PHP\n2026-12-03: 1 đơn · 1199.50 PHP\n2026-12-04: 1 đơn · 0 PHP\nTổng: 3 đơn (chạy thử, chưa ghi gì)\n')
    expect(out.getvalue()).not.toMatch(/917/)
    expect((await db.query("SELECT count(*)::int AS n FROM crm_domain_webcakereportorder WHERE state = 'accepted'")).rows[0].n).toBe(5)
  })

  it('commit excludes, deletes unused orders, keeps protected ones and audits', async () => {
    const { t, db, orders } = await setUp()
    const out = stringIO()
    await t.run(() => handle({ team: TEAM, date_from: '2026-12-01', commit: true, stdout: out }))
    expect(out.getvalue().split('\n').slice(-2)).toEqual(['Đã loại 2 đơn; 1 đơn đã được dùng ở nơi khác nên giữ nguyên', ''])
    const states = (await db.query<any>('SELECT id, state, reason, revision, order_id::text AS order_id FROM crm_domain_webcakereportorder ORDER BY id')).rows
    expect(states).toEqual([
      { id: 1, state: 'excluded', reason: 'phone_blacklisted', revision: 2, order_id: null },
      { id: 2, state: 'accepted', reason: '', revision: 1, order_id: orders[2] },
      { id: 3, state: 'accepted', reason: '', revision: 1, order_id: orders[3] },
      { id: 4, state: 'accepted', reason: '', revision: 1, order_id: orders[4] },
      { id: 5, state: 'excluded', reason: 'phone_blacklisted', revision: 2, order_id: null },
    ])
    const left = (await db.query<any>('SELECT code FROM crm_domain_order ORDER BY code')).rows.map(r => r.code)
    expect(left).toEqual(['WC-2', 'WC-3', 'WC-4'])
    const inbox = (await db.query<any>("SELECT display_id, state, reason FROM crm_domain_webcakewebhookinbox WHERE state = 'excluded' ORDER BY display_id")).rows
    expect(inbox).toEqual([{ display_id: '1', state: 'excluded', reason: 'phone_blacklisted' }, { display_id: '5', state: 'excluded', reason: 'phone_blacklisted' }])
    const audit = (await db.query<any>("SELECT after, reason, object_uuid::text AS obj FROM crm_domain_audit WHERE action = 'team_blacklist.retroactive'")).rows
    expect(audit).toEqual([{ obj: TEAM, reason: 'ADR-0125 hồi tố tháng hiện tại', after: { team_uuid: TEAM, from: '2026-12-01', orders: 2, protected: 1, amount: { PHP: '699.00' } } }])
  })

  it('refuses a closed month, a bad Team and a broken blacklist', async () => {
    const { t } = await setUp()
    await expect(t.run(() => handle({ team: TEAM, date_from: '2026-11-30' }))).rejects.toThrow('Ngày bắt đầu thuộc tháng đã qua; người dùng chỉ duyệt hồi tố tháng hiện tại.')
    await expect(t.run(() => handle({ team: 'x', date_from: '2026-12-01' }))).rejects.toThrow('Team UUID hoặc ngày không hợp lệ.')
    const out = stringIO()
    await t.run(() => handle({ team: TEAM, date_from: '2026-11-30', allow_closed_month: true, stdout: out }))
    expect(out.getvalue()).toContain('2026-11-30: 1 đơn · 100.00 PHP')
    writeFileSync(join(dir, 'phone-blacklist.json'), 'broken')
    await expect(t.run(() => handle({ team: TEAM, date_from: '2026-12-01' }))).rejects.toThrow('Chưa đọc được blacklist; không làm gì.')
  })
})

describe('initialize_webcake_blacklist', () => {
  let dir = ''
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = '' })

  it('creates the first version once from a reviewed list', async () => {
    dir = mkdtempSync(join(tmpdir(), 'init-blacklist-'))
    const target = join(dir, 'sub', 'phone-blacklist.json')
    const source = join(dir, 'source.json')
    writeFileSync(source, JSON.stringify({ numbers: ['0900000001', '090 000 0001', '0900000002'] }))
    const t = await crmTestApp([], { config: { extra: { WEBCAKE_BLACKLIST_PATH: target } } })
    t.rt.now = () => new Date('2026-12-05T03:00:00Z')
    const out = stringIO()
    await t.run(() => initialize({ source, reason: 'Reviewed list', stdout: out }))
    expect(out.getvalue()).toBe('{"version": 1, "imported": 2, "duplicate_input": 1, "invalid": 0}\n')
    expect(readFileSync(target, 'utf8')).toBe('{"version": 1, "entries": [{"phone": "0900000001", "blocked": true, "reason": "Reviewed list"}, '
      + '{"phone": "0900000002", "blocked": true, "reason": "Reviewed list"}], "audit": [{"version": 1, "actor": "local_operator", '
      + '"at": "2026-12-05T03:00:00+00:00", "reason": "Reviewed list", "count": 2}]}')
    await expect(t.run(() => initialize({ source, reason: 'again' }))).rejects.toThrow('Blacklist already exists. Use the versioned management API.')
    rmSync(target)
    writeFileSync(source, JSON.stringify({ numbers: ['bad'] }))
    await expect(t.run(() => initialize({ source, reason: 'x' }))).rejects.toThrow('Source has invalid or empty data.')
    expect(existsSync(target)).toBe(false)
  })
})
