// ADR-0204: a purchase reaching hr_pay with a fund that is short makes its own tạm ứng for Sếp duyệt.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localDate } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import * as services from './services.js'
import { register } from './urls.js'

const BASE = '/api/v1/approvals/requests/'
const K = 1000
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])
let bills = 0 // every bill is another file: the same one is refused on a second request (ADR-0208)
function multipart(fields: Record<string, unknown>, file = false) {
  const b = 'BoUnDaRyAdvance', parts = Object.entries(fields).map(([k, v]) => Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  if (file) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="files"; filename="bill.png"\r\nContent-Type: image/png\r\n\r\n`), PNG, Buffer.from(`${++bills}\r\n`))
  return [Buffer.concat([...parts, Buffer.from(`--${b}--\r\n`)]), { 'content-type': `multipart/form-data; boundary=${b}` }] as const
}

describe('Automatic tạm ứng (ADR-0204)', () => {
  let t: TestApp, media: string, fund: string, bank: string
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}
  const as_ = (who: string) => t.client.login(uid[who])
  const get = async (who: string, uuid: string) => { await as_(who); return (await t.client.get(`${BASE}${uuid}/`)) }
  const post = async (who: string, path: string, body: Record<string, unknown> = {}) => { await as_(who); return t.client.post(`${BASE}${path}`, body) }
  const create = async (who: string, fields: Record<string, unknown>) => {
    await as_(who)
    return t.client.post(BASE, ...multipart({ due_date: localDate(new Date(Date.now() + 2 * 86_400_000)), content: 'Mua giấy', ...(String(fields.kind).startsWith('buy_') ? { recipient: emp[who], beneficiary: 'company', has_vat: false } : {}), ...fields }))
  }
  /** A purchase of the Leader within their limit: waits at hr_pay at once. */
  const buy = async (amount: number) => { const r = await create('leader', { kind: 'buy_material', amount }); expect(r.json, r.text).toMatchObject({ step_key: 'hr_pay' }); return r.json }
  const decide = (who: string, uuid: string, decision: string, extra: Record<string, unknown> = {}) => post(who, `${uuid}/decide/`, { decision, note: decision === 'approve' ? '' : 'Lý do', ...extra })
  const pay = async (who: string, uuid: string, paid_amount: number) => { await as_(who); return t.client.post(`${BASE}${uuid}/decide/`, ...multipart({ decision: 'approve', paid_amount }, true)) }
  const advances = async () => (await t.db.query(
    "SELECT uuid, number, amount, status, requester_id, fund_id, advance_for_id, content, due_date::text AS due_date, current_step FROM approval_domain_officialrequest WHERE kind = 'advance' ORDER BY number")).rows as any[]
  const amounts = async () => (await advances()).map(a => [Number(a.amount), a.status])
  const money = async (id = fund) => Number((await t.db.query('SELECT amount FROM rewards_domain_fund WHERE uuid = $1', [id])).rows[0].amount)
  const setMoney = (amount: number, id = fund) => t.db.query('UPDATE rewards_domain_fund SET amount = $2 WHERE uuid = $1', [id, amount])
  const setKeeper = (who: string, id = fund) => t.db.query('UPDATE rewards_domain_fund SET keeper_id = $2 WHERE uuid = $1', [id, emp[who]])
  const told = async (who: string, uuid: string) => (await t.db.query(
    'SELECT title, deduplication_key AS key FROM dashboard_domain_notification WHERE target_uuid = $1 AND recipient_id = $2 ORDER BY created_at', [uuid, emp[who]])).rows as any[]

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'req-advance-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    services._deps.notify = async o => {
      const { currentDb } = await import('@mrerp/core')
      return (await currentDb().query(
        `INSERT INTO dashboard_domain_notification (uuid, kind, title, body, target_type, target_uuid, deduplication_key, read_at, created_at, recipient_id)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, NULL, now(), $7) ON CONFLICT (deduplication_key) DO NOTHING RETURNING uuid`,
        [o.kind, o.title, o.body, o.target_type, o.target_uuid ?? null, o.deduplication_key ?? null, o.recipient.uuid])).rows[0] ?? null
    }
    const alpha = await makeTeam(t.db, { code: 'ALPHA', name: 'Alpha' }), bo = await makeTeam(t.db, { code: 'BACKOFFICE', name: 'BackOffice' })
    for (const [who, code, team, group] of [['boss', 'SEP01', bo, 'People Staff'], ['hr', 'HCNS01', bo, 'People Staff'], ['keeper', 'GQ01', bo, 'People Staff'],
      ['keeper2', 'GQ02', bo, 'People Staff'], ['leader', 'LD01', alpha, 'People Leader'], ['staff', 'NV01', alpha, 'People Staff'], ['admin', 'AD01', null, 'People CEO']] as const) {
      uid[who] = await makeUser(t.db, { username: `${who}.demo`, groups: [group], superuser: who === 'admin' })
      emp[who] = await makeEmployee(t.db, { code, userId: uid[who], teamId: team })
    }
    await makeLeader(t.db, alpha, emp.leader)
    for (const [who, position] of [['boss', 'director'], ['hr', 'hr_buyer']]) {
      await t.db.query('INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id) VALUES (now(), now(), gen_random_uuid(), $1, $2)', [position, emp[who]])
    }
    const mk = async (name: string, keeper: string, amount: number, role: string) => (await t.db.query(
      `INSERT INTO rewards_domain_fund (uuid, created_at, updated_at, name, amount, note, photo, keeper_id, status, role, scope)
       VALUES (gen_random_uuid(), now(), now(), $1, $2, '', 'gift', $3, 'active', $4, 'requests') RETURNING uuid`, [name, amount, emp[keeper], role])).rows[0].uuid as string
    fund = await mk('Quỹ nguyên liệu', 'keeper', 100 * K, 'material')
    bank = await mk('Quỹ gốc', 'boss', 0, 'root')
  })
  afterEach(() => { services._deps.notify = null; rmSync(media, { recursive: true, force: true }) })

  it('makes one tạm ứng of what is missing when a purchase starts at hr_pay', async () => {
    const r = await buy(300 * K)
    const [a, ...more] = await advances()
    expect(more).toEqual([])
    expect(a).toMatchObject({ amount: 200 * K, status: 'in_review', requester_id: emp.keeper, fund_id: fund, advance_for_id: r.uuid, current_step: 0, due_date: localDate(new Date()),
      content: `Tự tạo: Quỹ nguyên liệu thiếu tiền cho ${r.code}` })
    const code = `YC-${String(a.number).padStart(4, '0')}`
    expect(r.advance).toEqual({ uuid: a.uuid, code, amount: 200 * K, status: 'in_review', can_open: false }); expect(r.advance_for).toBeNull()
    const seen = (await get('boss', a.uuid)).json
    expect(seen).toMatchObject({ code, can_decide: true, can_return: false, can_refuse: true, advance: null, advance_for: { uuid: r.uuid, code: r.code, can_open: true }, can_request_advance: false })
    expect((await told('boss', a.uuid)).some(n => n.title.includes('chờ bạn: Sếp duyệt'))).toBe(true)
    expect((await t.db.query("SELECT changes FROM people_domain_auditevent WHERE action = 'approval.request.created' AND target_uuid = $1", [a.uuid])).rows[0].changes).toMatchObject({ advance_for: r.code, amount: 200 * K })
  })

  it('never takes from a fund of Đổi thưởng, but still pays an old purchase from the fund it has (ADR 20261225-quy-rieng-cho-yeu-cau)', async () => {
    const gift = (await t.db.query(`INSERT INTO rewards_domain_fund (uuid, created_at, updated_at, name, amount, note, photo, keeper_id, status)
      VALUES (gen_random_uuid(), now(), now(), 'Quỹ sự kiện', 9000000, '', 'gift', $1, 'active') RETURNING uuid`, [emp.keeper2])).rows[0].uuid as string
    const old = await buy(80 * K); await buy(300 * K); const [a] = await advances()
    expect((await get('boss', a.uuid)).json.fund_choices.map((f: any) => f.uuid)).toEqual([bank])
    expect((await decide('boss', a.uuid, 'approve', { fund_uuid: gift })).status).toBe(400)
    expect((await create('keeper2', { kind: 'advance', amount: 100 * K, fund_uuid: gift })).status, 'nor into one').toBe(400)
    expect((await create('boss', { kind: 'buy_other', amount: 100 * K, fund_uuid: gift })).status, 'nor chosen for a purchase').toBe(400)
    expect([await money(gift), await money()]).toEqual([9000 * K, 100 * K])

    await t.db.query('UPDATE approval_domain_officialrequest SET fund_id = $2 WHERE uuid = $1', [old.uuid, gift])
    expect((await pay('keeper2', old.uuid, 80 * K)).json.status).toBe('approved')
    expect([await money(gift), await money()]).toEqual([8920 * K, 100 * K])
  })

  it('says whether the reader may open the linked request, as opening it does', async () => {
    const r = await buy(300 * K), [a] = await advances()
    for (const [who, sees] of [['keeper', true], ['boss', true], ['leader', false]] as const) {
      expect((await get(who, r.uuid)).json.advance.can_open, who).toBe(sees)
      expect((await get(who, a.uuid)).status, who).toBe(sees ? 200 : 404)
    }
    for (const who of ['keeper', 'boss']) {
      expect((await get(who, a.uuid)).json.advance_for.can_open, who).toBe(true)
      expect((await get(who, r.uuid)).status, who).toBe(200)
    }
    // Their fund went to somebody else: they still read the tạm ứng they asked for, not the purchase.
    await setKeeper('keeper2')
    expect((await get('keeper', a.uuid)).json.advance_for).toEqual({ uuid: r.uuid, code: r.code, can_open: false })
    expect((await get('keeper', r.uuid)).status).toBe(404)
  })

  it('makes it when the last approval brings the purchase to hr_pay, and again after it was sent back', async () => {
    const r = (await create('staff', { kind: 'buy_material', amount: 300 * K })).json
    expect(await advances()).toEqual([])
    await decide('leader', r.uuid, 'approve')
    expect(await amounts()).toEqual([[200 * K, 'in_review']])

    expect((await decide('keeper', r.uuid, 'reject')).json.status).toBe('rejected')
    expect(await amounts()).toEqual([[200 * K, 'cancelled']])
    await setMoney(150 * K)
    const again = await post('staff', `${r.uuid}/resubmit/`, { note: 'Đã bổ sung' })
    expect(again.json, again.text).toMatchObject({ step_key: 'hr_pay', advance: { amount: 150 * K, status: 'in_review' } })
    expect(await amounts()).toEqual([[200 * K, 'cancelled'], [150 * K, 'in_review']])
  })

  it('counts everything waiting for the fund and every open tạm ứng once', async () => {
    await setMoney(500 * K)
    await buy(300 * K); expect(await advances()).toEqual([])
    await buy(400 * K); expect(await amounts()).toEqual([[200 * K, 'in_review']])
    await buy(100 * K); expect(await amounts()).toEqual([[200 * K, 'in_review'], [100 * K, 'in_review']]) // 800 waiting, 500 there, 300 coming

    // One the keeper asked for by hand counts too, also while it is sent back to them.
    const hand = (await create('keeper', { kind: 'advance', amount: 250 * K, fund_uuid: fund })).json
    await buy(200 * K); expect(await advances()).toHaveLength(3)
    expect((await decide('boss', hand.uuid, 'reject')).json.status).toBe('rejected')
    await buy(100 * K); expect((await amounts()).at(-1)).toEqual([50 * K, 'in_review'])
    // Never more than the purchase itself, whatever else the fund lacks. A purchase before hr_pay does not count.
    await setMoney(0)
    await create('staff', { kind: 'buy_material', amount: 400 * K })
    await buy(70 * K); expect((await amounts()).at(-1)).toEqual([70 * K, 'in_review'])
  })

  it('makes none when the fund has enough, for the root fund, or for a fund not in use', async () => {
    await buy(100 * K)
    const device = (await create('staff', { kind: 'buy_device', amount: 400 * K })).json
    expect((await decide('hr', device.uuid, 'approve')).json).toMatchObject({ step_key: 'hr_pay', advance: null, can_request_advance: false })
    expect((await pay('hr', device.uuid, 400 * K)).json.status).toBe('approved'); expect(await money(bank)).toBe(-400 * K)
    await setMoney(500 * K); const later = (await create('staff', { kind: 'buy_material', amount: 450 * K })).json
    await t.db.query("UPDATE rewards_domain_fund SET status = 'paused' WHERE uuid = $1", [fund])
    await decide('leader', later.uuid, 'approve')
    expect(await advances()).toEqual([])
  })

  it('waits for Sếp duyệt also when they keep the fund, and lets them decide that one', async () => {
    await setKeeper('boss')
    const r = await buy(300 * K), [a] = await advances()
    expect(a).toMatchObject({ status: 'in_review', requester_id: emp.boss }); expect(await money()).toBe(100 * K)
    await as_('boss')
    expect((await t.client.get(`${BASE}?scope=todo`)).json.results.map((x: any) => x.uuid).sort()).toEqual([a.uuid, r.uuid].sort())
    expect((await get('boss', a.uuid)).json).toMatchObject({ can_decide: true, can_cancel: false })
    expect((await decide('boss', a.uuid, 'approve', { fund_uuid: bank })).json.status).toBe('approved')
    expect([await money(), await money(bank)]).toEqual([300 * K, -200 * K])
    expect((await pay('boss', r.uuid, 300 * K)).json.status).toBe('approved')
  })

  it('moves the money on approval and tells the payer on the waiting purchase', async () => {
    const r = await buy(300 * K), [a] = await advances()
    expect((await pay('keeper', r.uuid, 300 * K)).status, 'still short').toBe(400)
    await setKeeper('keeper2') // the tạm ứng is for the fund, whoever keeps it by now
    expect((await decide('leader', a.uuid, 'approve', { fund_uuid: bank })).status).toBe(404)
    expect((await decide('keeper', a.uuid, 'approve', { fund_uuid: bank })).status).toBe(403)
    expect((await decide('boss', a.uuid, 'approve')).status, 'no source').toBe(400)
    const done = await decide('boss', a.uuid, 'approve', { fund_uuid: bank })
    expect(done.json, done.text).toMatchObject({ status: 'approved', source_fund: { uuid: bank } })
    expect((await t.db.query('SELECT fund_id, delta::int AS delta, kind FROM rewards_domain_fundentry WHERE request_id = $1 ORDER BY delta', [a.uuid])).rows).toEqual([
      { fund_id: bank, delta: -200 * K, kind: 'advance_out' }, { fund_id: fund, delta: 200 * K, kind: 'advance_in' }])
    expect((await told('keeper2', r.uuid)).at(-1)).toEqual({ title: `${r.code} đã đủ tiền, chi tiếp`, key: `approval-funded:${a.uuid}:${emp.keeper2}` })
    expect((await pay('keeper2', r.uuid, 300 * K)).json.status).toBe('approved'); expect(await money()).toBe(0)
  })

  it('keeps the purchase waiting after a refusal, and only its payer may ask again', async () => {
    const r = await buy(300 * K), [a] = await advances(), again = `${r.uuid}/advance/`
    expect((await post('keeper', again)).status, 'one is open').toBe(409)
    expect((await decide('boss', a.uuid, 'refuse')).json.status).toBe('refused')
    expect((await told('keeper', r.uuid)).at(-1).title).toBe(`${r.code} chưa được cấp tạm ứng`)
    expect((await get('keeper', r.uuid)).json).toMatchObject({ status: 'in_review', step_key: 'hr_pay', can_request_advance: true, advance: { uuid: a.uuid, status: 'refused' } })

    for (const who of ['leader', 'boss', 'admin']) { expect((await get(who, r.uuid)).json.can_request_advance, who).toBe(false); expect((await post(who, again)).status, who).toBe(403) }
    for (const who of ['keeper2', 'staff']) expect((await post(who, again)).status, who).toBe(404)
    expect((await post('keeper', again, { expected_version: r.version + 5 })).status).toBe(409)
    await setMoney(300 * K)
    const enough = await post('keeper', again); expect(enough.status).toBe(400); expect(enough.json.detail).toBe('Quỹ không còn thiếu.')
    expect((await get('keeper', r.uuid)).json.can_request_advance).toBe(false)
    await setMoney(120 * K)
    const asked = await post('keeper', again, { expected_version: r.version })
    expect(asked.status, asked.text).toBe(200); expect(asked.json).toMatchObject({ uuid: r.uuid, can_request_advance: false, advance: { amount: 180 * K, status: 'in_review' } })

    await setMoney(300 * K); await pay('keeper', r.uuid, 300 * K)
    expect((await post('keeper', again)).status, 'already paid').toBe(409)
    const early = (await create('staff', { kind: 'buy_material', amount: 400 * K })).json
    expect((await post('leader', `${early.uuid}/advance/`)).status, 'not at hr_pay').toBe(409)
  })

  it('counts a differing amount by what was paid, and makes no tạm ứng while it waits for Sếp duyệt (ADR-0208)', async () => {
    await setMoney(500 * K)
    const r = await buy(300 * K)
    await as_('keeper')
    const sent = await t.client.post(`${BASE}${r.uuid}/decide/`, ...multipart({ decision: 'approve', paid_amount: 450 * K, mismatch_reason: 'Giá tăng' }, true))
    expect(sent.json, sent.text).toMatchObject({ mismatch: { pending: true }, can_request_advance: false })
    expect(await advances()).toEqual([])
    await buy(100 * K); expect(await amounts()).toEqual([[50 * K, 'in_review']]) // 450 + 100 waiting, 500 there

    // Short for the paid amount: no tạm ứng by the payer nor by the app; it goes on once money was moved in.
    await setMoney(400 * K)
    const ask = await post('keeper', `${r.uuid}/advance/`); expect(ask.status).toBe(409); expect(ask.json.detail).toBe('Đơn đang chờ Sếp duyệt xử bill lệch.')
    const short = await decide('boss', r.uuid, 'approve')
    expect(short.status).toBe(400); expect(short.json.detail).toBe('Quỹ còn thiếu 50.000 ₫. Chuyển tiền vào quỹ rồi đồng ý lại.')
    expect((await get('boss', r.uuid)).json).toMatchObject({ mismatch: { pending: true }, can_decide: true, my_decision: null })
    expect(await amounts()).toHaveLength(1); expect(await money()).toBe(400 * K)
    await setMoney(450 * K)
    expect((await decide('boss', r.uuid, 'approve')).json.status).toBe('approved'); expect(await money()).toBe(0)
  })

  it('is never sent back nor cancelled by hand; one asked for by hand keeps its rules', async () => {
    await buy(300 * K); const [a] = await advances()
    const back = await decide('boss', a.uuid, 'reject'); expect(back.status).toBe(400); expect(back.text).toContain('Tạm ứng tự tạo không trả về được')
    const cancel = await post('keeper', `${a.uuid}/cancel/`); expect(cancel.status).toBe(403); expect(cancel.json.detail).toContain('không tự huỷ được')
    expect((await get('keeper', a.uuid)).json).toMatchObject({ can_cancel: false, can_decide: false })
    expect(await amounts()).toEqual([[200 * K, 'in_review']])

    const hand = (await create('keeper', { kind: 'advance', amount: 50 * K, fund_uuid: fund })).json
    expect(hand).toMatchObject({ can_cancel: true, advance_for: null })
    expect((await get('boss', hand.uuid)).json.can_return).toBe(true)
    expect((await decide('boss', hand.uuid, 'reject')).json.status).toBe('rejected')
    expect((await post('keeper', `${hand.uuid}/cancel/`)).json.status).toBe('cancelled')
    // By hand, nobody decides their own: Sếp duyệt took over the position meanwhile.
    const own = (await create('keeper', { kind: 'advance', amount: 50 * K, fund_uuid: fund })).json
    await t.db.query("UPDATE approval_domain_approvalposition SET employee_id = $1 WHERE position = 'director'", [emp.keeper])
    expect((await decide('keeper', own.uuid, 'approve', { fund_uuid: bank })).status).toBe(403)
    // The Admin still deletes one the app made.
    expect((await post('admin', `${a.uuid}/delete/`, { reason: 'Nhầm' })).status).toBe(204)
  })

  it('closes with the purchase when it is cancelled or deleted, not when it is paid', async () => {
    const cancelled = await buy(300 * K)
    expect((await post('leader', `${cancelled.uuid}/cancel/`)).json).toMatchObject({ status: 'cancelled', advance: { status: 'cancelled' } })
    const deleted = await buy(300 * K)
    expect((await post('admin', `${deleted.uuid}/delete/`, { reason: 'Nhầm' })).status).toBe(204)
    expect(await amounts()).toEqual([[200 * K, 'cancelled'], [200 * K, 'cancelled']])
    expect((await advances())[1].advance_for_id).toBeNull()
    expect((await t.db.query("SELECT 1 FROM people_domain_auditevent WHERE action = 'approval.request.cancelled' AND changes ? 'advance_for'")).rows).toHaveLength(2)

    const paid = await buy(300 * K)
    await setMoney(300 * K); expect((await pay('keeper', paid.uuid, 300 * K)).json.status).toBe('approved')
    expect((await amounts()).at(-1)).toEqual([200 * K, 'in_review'])
    const before = (await told('keeper', paid.uuid)).length
    expect((await decide('boss', (await advances()).at(-1).uuid, 'approve', { fund_uuid: bank })).json.status).toBe('approved')
    expect(await told('keeper', paid.uuid), 'nothing left to pay').toHaveLength(before)
  })

  it('tells the payer of a purchase only when they can open it', async () => {
    await setMoney(900 * K)
    const r = (await create('staff', { kind: 'buy_material', amount: 300 * K })).json
    expect(await told('keeper', r.uuid)).toEqual([]); expect((await get('keeper', r.uuid)).status).toBe(404)
    expect((await told('leader', r.uuid)).map(n => n.title)).toContain(`Yêu cầu mới ${r.code}`)
    await decide('leader', r.uuid, 'approve')
    expect((await told('keeper', r.uuid)).map(n => n.title)).toEqual([`${r.code} chờ bạn: Người giữ quỹ chuyển khoản, up bill`])
    expect((await get('keeper', r.uuid)).status).toBe(200)
  })

  it('runs erp-request-advance.sql twice without error, and the database keeps one open tạm ứng per purchase', async () => {
    const r = await buy(300 * K), [a] = await advances()
    const stmts = readFileSync(join(process.cwd(), 'schema/erp-request-advance.sql'), 'utf8').split(/;\s*(?:\r?\n|$)/).map(s => s.trim()).filter(Boolean)
    for (let i = 0; i < 2; i++) for (const s of stmts) await t.db.query(s)
    expect((await advances())[0].advance_for_id).toBe(r.uuid)
    const hand = (await create('keeper', { kind: 'advance', amount: 50 * K, fund_uuid: fund })).json
    const link = (uuid: string) => t.db.query('UPDATE approval_domain_officialrequest SET advance_for_id = $2 WHERE uuid = $1', [uuid, r.uuid])
    await expect(link(hand.uuid)).rejects.toThrow(/official_request_one_open_advance/)
    await expect(link(r.uuid)).rejects.toThrow(/official_request_advance_for/)
    await decide('boss', a.uuid, 'refuse'); await link(hand.uuid)
  })
})
