// ADR-0159: one star wallet (opening stars, monthly stars, giving moves stars), settings, and the ADR-0151 bill → paid flow.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makePassword } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { handle as grant_star_allowance } from './management/commands/grant_star_allowance.js'
import { ensure_allowance, ensure_allowance_all, months_after } from './wallets.js'
import { star_balance } from './services.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

const R = '/api/v1/rewards'
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d0b6a80000000049454e44ae426082', 'hex')

function billForm(fields: Record<string, string>, files: { field: string; name: string; data: Buffer; type: string }[]) {
  const boundary = 'BoUnDaRywalletstest'
  const parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  for (const f of files) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`))
    parts.push(f.data, Buffer.from('\r\n'))
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

const BANK = { bank_name: 'Vietcombank', bank_account: '0123456789', beneficiary: 'NGUYEN VAN A', bill_amount_vnd: '40000' }

describe('Star wallet (ADR-0159)', () => {
  let t: TestApp
  let media: string
  const uid: Record<string, number> = {}
  const emp: Record<string, { uuid: string; team_id: string | null }> = {}
  let gift: string

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'wallet-media-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
    for (const u of (await t.db.query<{ id: number; username: string }>('SELECT id, username FROM auth_user')).rows) uid[u.username] = u.id
    for (const [name, code] of [['staff', 'STF01'], ['other', 'OTH01'], ['leader', 'LDR01'], ['hr', 'HRA01'], ['ceo', 'CEO01']]) {
      emp[name] = (await t.db.query('SELECT uuid, team_id FROM people_domain_employee WHERE employee_code = $1', [code])).rows[0]
    }
    gift = (await t.db.query(`INSERT INTO rewards_domain_rewardgift (created_at, updated_at, uuid, title, description, category, cost, stock, active)
      VALUES (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'Sách', '', 'Học tập', 40, 5, true) RETURNING uuid`)).rows[0].uuid
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  const login = (name: string) => t.client.login(uid[name])
  const give = (to: string, amount: number, key = randomUUID(), message = 'Cảm ơn') => t.client.post(`${R}/give/`, { recipient_uuid: emp[to].uuid, amount, request_key: key, message })
  const balance = (name: string) => t.run(() => star_balance({ uuid: emp[name].uuid }))
  const position = (name: string, pos: string) => t.db.query(
    'INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id) VALUES (now(), now(), gen_random_uuid(), $1, $2)', [pos, emp[name].uuid])
  const credit = (name: string, amount: number) => t.db.query(`INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
    VALUES (gen_random_uuid(), $1, 'grant', 'test', NULL, clock_timestamp(), $2, $3, NULL)`, [amount, uid['hr.demo'], emp[name].uuid])
  const redeem = () => t.client.post(`${R}/redemptions/`, { gift_uuid: gift, expected_cost: 40, request_key: randomUUID() })
  const decide = (pk: string, action: string, note = 'Kiểm thử') => t.client.post(`${R}/redemptions/${pk}/decision/`, { action, note })
  const sendBill = (pk: string, withFile = true, fields: Record<string, string> = BANK) => {
    const f = billForm(fields, withFile ? [{ field: 'bill', name: 'bill.png', data: PNG, type: 'image/png' }] : [])
    return t.client.post(`${R}/redemptions/${pk}/bill/`, f.body, f.headers)
  }

  it('opening the wallet adds 100 stars once; giving moves stars from my balance to the colleague', async () => {
    await login('staff.demo')
    const w0 = (await t.client.get(`${R}/wallet/`)).json
    expect(w0.wallet).toMatchObject({ balance: 100, held: 0, vnd: 100000, monthly: 50, opening: 100 })
    expect(w0.wallet.next_on).toMatch(/^\d{4}-\d{2}-01$/)
    expect(w0).toMatchObject({ max_per_gift: 5, vnd_per_star: 1000 })
    expect((await t.client.get(`${R}/wallet/`)).json.wallet.balance).toBe(100)
    const r = await give('other', 5)
    expect(r.status, r.text).toBe(201)
    expect(r.json).toMatchObject({ amount: 5, message: 'Cảm ơn', recipient: emp.other.uuid, sender: emp.staff.uuid })
    expect((await t.client.get(`${R}/wallet/`)).json.wallet).toMatchObject({ balance: 95, given_this_month: 5 })
    expect(await balance('staff')).toBe(95)
    const note = await t.db.query("SELECT title FROM dashboard_domain_notification WHERE recipient_id = $1 AND kind = 'reward'", [emp.other.uuid])
    expect(note.rows).toEqual([{ title: 'Bạn được tặng 5 sao' }])
    await login('other.demo')
    const w1 = (await t.client.get(`${R}/wallet/`)).json
    expect(w1.wallet).toMatchObject({ balance: 105, held: 0, vnd: 105000 })
    // User 26/12/2026: the receiver gets the name the giver chose to show, never the giver's id (star_show.test.ts).
    expect(w1.received[0]).toMatchObject({ amount: 5, message: 'Cảm ơn' })
    expect(w1.received[0]).not.toHaveProperty('sender')
    expect(w1.received[0]).not.toHaveProperty('sender_name')
    const giver = (await t.db.query('SELECT display_name FROM people_domain_employee WHERE uuid = $1', [emp.staff.uuid])).rows[0].display_name
    for (const [path, rows] of [['stars/me/', 'ledger'], ['stars/history/', 'results']]) {
      const answer = await t.client.get(`${R}/${path}`)
      expect(answer.status, path).toBe(200)
      expect(answer.json[rows].find((x: any) => x.entry_type === 'gift'), path).toMatchObject({ amount: 5, reason: 'Cảm ơn', actor_name: null })
      expect(answer.text, path).not.toContain(giver)
    }
    // The gift waits until its notification is read; the list says the name the giver chose to show.
    const waiting = await t.client.get(`${R}/waiting-gifts/`)
    expect(waiting.json).toEqual([{ uuid: expect.any(String), amount: 5, message: 'Cảm ơn', from_name: giver, reason: '' }])
    await login('staff.demo')
    expect((await t.client.get(`${R}/waiting-gifts/`)).json).toEqual([])
    await login('other.demo')
    await t.db.query('UPDATE dashboard_domain_notification SET read_at = clock_timestamp() WHERE uuid = $1', [waiting.json[0].uuid])
    expect((await t.client.get(`${R}/waiting-gifts/`)).json).toEqual([])
    // Notifications sent before the change lose the name too.
    await t.db.query("UPDATE dashboard_domain_notification SET title = 'Ai Đó tặng bạn 5 sao' WHERE target_type = 'star_gift'")
    await t.db.query(readFileSync(new URL('../../../../schema/erp-star-gift-hide-giver.sql', import.meta.url), 'utf8'))
    expect((await t.db.query("SELECT title FROM dashboard_domain_notification WHERE target_type = 'star_gift'")).rows).toEqual([{ title: 'Bạn được tặng 5 sao' }])
    // Ngôi sao tháng counts stars received this month, never the opening or monthly stars.
    expect((await t.client.get(`${R}/leaderboard/?period=month`)).json).toEqual([expect.objectContaining({ employee_uuid: emp.other.uuid, stars: 5 })])
  })

  it('any number up to my balance; refuses self, over my balance and people who left', async () => {
    await login('staff.demo')
    expect((await t.client.post(`${R}/give/`, { recipient_uuid: emp.staff.uuid, amount: 1, request_key: randomUUID() })).status).toBe(400)
    expect((await give('other', 60)).status).toBe(201) // user 25/12/2026: no more 5-star cap
    expect((await give('other', 41)).json.errors).toEqual({ amount: ['Ví của bạn còn 40 sao.'] })
    expect((await give('other', 1.5)).status).toBe(400)
    expect((await give('other', 0)).status).toBe(400)
    await t.db.query('UPDATE rewards_domain_starsettings SET opening_stars = 8 WHERE id = 1')
    await login('leader.demo')
    expect((await give('other', 5)).status).toBe(201)
    expect((await give('other', 4)).json.errors).toEqual({ amount: ['Ví của bạn còn 3 sao.'] })
    expect((await give('staff', 3)).status).toBe(201)
    expect((await give('staff', 1)).status).toBe(400)
    expect(await balance('leader')).toBe(0)
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.ceo.uuid])
    await login('staff.demo')
    expect((await give('ceo', 1)).json.errors).toEqual({ recipient_uuid: ['Người nhận không còn làm việc.'] })
    expect((await give('other', 1)).status).toBe(201)
  })

  it('every month after the opening month adds the monthly stars once', async () => {
    expect(months_after('2026-12', '2027-02')).toEqual(['2027-01', '2027-02'])
    expect(months_after('2026-12', '2026-12')).toEqual([])
    const staff = (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [emp.staff.uuid])).rows[0]
    await t.run(() => ensure_allowance(staff, uid['hr.demo']))
    expect(await balance('staff')).toBe(100)
    // Pretend the wallet opened three months ago: three monthly credits, and never twice.
    const [y, m] = new Date().toISOString().slice(0, 7).split('-').map(Number)
    const back = new Date(Date.UTC(y, m - 1 - 3, 15)).toISOString().slice(0, 7)
    await t.db.query('UPDATE rewards_domain_starwallet SET opened_month = $2 WHERE employee_id = $1', [emp.staff.uuid, back])
    await t.run(() => ensure_allowance(staff, uid['hr.demo']))
    await t.run(() => ensure_allowance(staff, uid['hr.demo']))
    expect(await balance('staff')).toBe(250)
    expect((await t.db.query("SELECT count(*)::int AS n FROM rewards_domain_starledgerentry WHERE employee_id = $1 AND entry_type = 'allowance'", [emp.staff.uuid])).rows[0].n).toBe(3)
    // People not working get nothing.
    const left = { ...(await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [emp.ceo.uuid])).rows[0], employment_status: 'terminated' }
    await t.run(() => ensure_allowance(left, uid['hr.demo']))
    expect(await balance('ceo')).toBe(0)
  })

  // 18/12/2026: the HR/CEO wallet list ran ~4 queries per person on every open (~1 s).
  it('opening every wallet at once gives the same stars as one by one, in a few queries', async () => {
    const working = (await t.db.query<any>("SELECT * FROM people_domain_employee WHERE employment_status IN ('probation', 'official') ORDER BY uuid")).rows
    const [y, m] = new Date().toISOString().slice(0, 7).split('-').map(Number)
    const back = new Date(Date.UTC(y, m - 1 - 2, 15)).toISOString().slice(0, 7)
    // Staff opened two months ago (one by one), the rest have no wallet yet.
    await t.run(() => ensure_allowance(working.find(e => e.uuid === emp.staff.uuid), uid['hr.demo']))
    await t.db.query('UPDATE rewards_domain_starwallet SET opened_month = $2 WHERE employee_id = $1', [emp.staff.uuid, back])
    const real = (t.db as any).query.bind(t.db)
    let queries = 0
    ;(t.db as any).query = (...a: any[]) => { queries += 1; return real(...a) }
    try {
      await t.run(() => ensure_allowance_all(uid['hr.demo']))
      await t.run(() => ensure_allowance_all(uid['hr.demo']))
    } finally { (t.db as any).query = real }
    expect(queries).toBeLessThanOrEqual(10)
    expect(await balance('staff')).toBe(200)
    expect(await balance('other')).toBe(100)
    expect(await balance('ceo')).toBe(100)
    const keys = (await t.db.query<any>(`SELECT idempotency_key, amount, entry_type, reason FROM rewards_domain_starledgerentry
      WHERE employee_id = $1 ORDER BY idempotency_key`, [emp.staff.uuid])).rows
    const months = months_after(back, new Date().toISOString().slice(0, 7))
    expect(keys).toEqual([
      ...months.map(mm => ({ idempotency_key: `allowance:${emp.staff.uuid}:${mm}`, amount: 50, entry_type: 'allowance', reason: `Sao tháng ${mm.slice(5)}/${mm.slice(0, 4)}` })),
      { idempotency_key: `opening:${emp.staff.uuid}`, amount: 100, entry_type: 'opening', reason: 'Sao mở ví' },
    ].sort((a, b) => (a.idempotency_key < b.idempotency_key ? -1 : 1)))
    expect((await t.db.query<any>('SELECT count(*)::int AS n FROM rewards_domain_starwallet')).rows[0].n).toBe(working.length)
  })

  it('grant_star_allowance: dry run writes nothing, commit opens every working wallet once', async () => {
    const quiet = { write: () => true }
    const working = Number((await t.db.query("SELECT count(*) AS n FROM people_domain_employee WHERE employment_status IN ('probation', 'official')")).rows[0].n)
    const dry = await t.run(() => grant_star_allowance({ actor_user_id: uid['hr.demo'], stdout: quiet }))
    expect(dry).toEqual({ people: working, entries: working, stars: working * 100 })
    expect(await balance('staff')).toBe(0)
    expect((await t.run(() => grant_star_allowance({ commit: true, actor_user_id: uid['hr.demo'], stdout: quiet }))).entries).toBe(working)
    expect((await t.run(() => grant_star_allowance({ commit: true, actor_user_id: uid['hr.demo'], stdout: quiet }))).entries).toBe(0)
    expect(await balance('staff')).toBe(100)
  })

  it('the same request key does not give twice', async () => {
    await login('staff.demo')
    const key = randomUUID()
    const a = await give('other', 3, key)
    const b = await give('other', 3, key)
    expect(a.status).toBe(201)
    expect(b.status).toBe(200)
    expect(b.json.uuid).toBe(a.json.uuid)
    expect(await balance('other')).toBe(3)
    expect((await give('other', 4, key)).status).toBe(400)
  })

  it('only HR/CEO change the settings and see every wallet', async () => {
    await login('staff.demo')
    expect((await t.client.put(`${R}/star-settings/`, { monthly_give: 100, max_per_gift: 10, vnd_per_star: 2000 })).status).toBe(403)
    expect((await t.client.get(`${R}/wallets/`)).status).toBe(403)
    await login('leader.demo')
    expect((await t.client.put(`${R}/star-settings/`, { monthly_give: 100, max_per_gift: 10, vnd_per_star: 2000 })).status).toBe(403)
    await login('hr.demo')
    const r = await t.client.put(`${R}/star-settings/`, { monthly_give: 30, max_per_gift: 3, vnd_per_star: 2000 })
    expect(r.json).toEqual({ monthly_give: 30, max_per_gift: 3, vnd_per_star: 2000, opening_stars: 100 })
    expect((await t.client.put(`${R}/star-settings/`, { monthly_give: 30, max_per_gift: 3, vnd_per_star: 2000, opening_stars: -1 })).status).toBe(400)
    expect((await t.client.put(`${R}/star-settings/`, { monthly_give: 30, max_per_gift: 0, vnd_per_star: 2000 })).status).toBe(400)
    expect((await t.client.put(`${R}/star-settings/`, { monthly_give: 30, vnd_per_star: 2000 })).json).toEqual({ monthly_give: 30, max_per_gift: 3, vnd_per_star: 2000, opening_stars: 100 })
    const wallets = (await t.client.get(`${R}/wallets/`)).json
    expect(wallets.find((w: any) => w.uuid === emp.staff.uuid)).toMatchObject({ balance: 100, given: 0 })
    await login('staff.demo')
    expect((await t.client.get(`${R}/star-settings/`)).json).toEqual({ monthly_give: 30, max_per_gift: 3, vnd_per_star: 2000, opening_stars: 100 })
    expect((await give('other', 4)).status).toBe(201) // the old cap (3) no longer stops a gift
  })

  it('give audience lists everyone working except me', async () => {
    await login('staff.demo')
    const people = (await t.client.get(`${R}/give-audience/`)).json.map((p: any) => p.uuid)
    expect(people).toContain(emp.other.uuid)
    expect(people).toContain(emp.ceo.uuid)
    expect(people).not.toContain(emp.staff.uuid)
  })

  it('bill → paid: the employee sends the bill, the payment accountant confirms the money', async () => {
    await t.db.query('UPDATE rewards_domain_starsettings SET opening_stars = 0 WHERE id = 1')
    await credit('staff', 100)
    await position('other', 'payment_accountant')
    await login('staff.demo')
    const r = (await redeem()).json
    expect(await balance('staff')).toBe(60)
    expect((await sendBill(r.uuid, false)).json.errors).toEqual({ bill: ['Cần ảnh bill.'] })
    expect((await sendBill(r.uuid, true, { ...BANK, bank_account: 'x' })).status).toBe(400)
    const sent = await sendBill(r.uuid)
    expect(sent.status, sent.text).toBe(200)
    expect(sent.json).toMatchObject({ status: 'bill_submitted', status_label: 'Chờ chuyển tiền', bank_name: 'Vietcombank', bank_account: '0123456789', bill_amount_vnd: 40000, has_bill: true, has_qr: false })
    expect((await t.client.get(`${R}/stars/me/`)).json.held).toBe(40)
    expect((await t.client.get(`${R}/redemptions/${r.uuid}/file/?kind=bill`)).status).toBe(200)
    expect((await decide(r.uuid, 'pay')).status).toBe(403)

    // HR/CEO see it but do not confirm the money and cannot reject a sent bill.
    await login('hr.demo')
    expect((await decide(r.uuid, 'pay')).status).toBe(403)
    expect((await decide(r.uuid, 'reject')).status).toBe(403)

    await login('other.demo')
    expect((await t.db.query("SELECT count(*)::int AS n FROM dashboard_domain_notification WHERE recipient_id = $1 AND kind = 'reward'", [emp.other.uuid])).rows[0].n).toBe(1)
    const queue = (await t.client.get(`${R}/redemptions/?status=bill_submitted`)).json.results
    expect(queue.map((x: any) => x.uuid)).toEqual([r.uuid])
    expect(queue[0].bank_account).toBe('0123456789')
    expect((await t.client.get(`${R}/redemptions/${r.uuid}/file/?kind=bill`)).status).toBe(200)
    expect((await t.client.get(`${R}/redemptions/${r.uuid}/file/?kind=qr`)).status).toBe(404)
    const paid = await decide(r.uuid, 'pay', 'CK lúc 10h')
    expect(paid.status, paid.text).toBe(200)
    expect(paid.json).toMatchObject({ status: 'paid', pay_note: 'CK lúc 10h' })
    expect(paid.json.paid_at).toBeTruthy()
    expect((await decide(r.uuid, 'pay')).status).toBe(200)

    await login('staff.demo')
    expect((await decide(r.uuid, 'cancel')).status).toBe(400)
    expect((await sendBill(r.uuid)).status).toBe(400)
    expect(await balance('staff')).toBe(60)
    expect((await t.client.get(`${R}/stars/me/`)).json.held).toBe(0)
  })

  it('a rejected bill refunds the stars once; outsiders never see bank details', async () => {
    await t.db.query('UPDATE rewards_domain_starsettings SET opening_stars = 0 WHERE id = 1')
    await credit('staff', 100)
    await position('leader', 'payment_accountant')
    await position('ceo', 'chief_accountant')
    await login('staff.demo')
    const r = (await redeem()).json
    expect((await sendBill(r.uuid)).status).toBe(200)

    await login('other.demo')
    expect((await t.client.get(`${R}/redemptions/`)).json.results).toEqual([])
    expect((await t.client.get(`${R}/redemptions/${r.uuid}/file/?kind=bill`)).status).toBe(404)
    expect((await sendBill(r.uuid)).status).toBe(404)
    expect((await decide(r.uuid, 'reject')).status).toBe(404)

    await login('ceo.demo')
    const seen = (await t.client.get(`${R}/redemptions/?status=bill_submitted`)).json.results
    expect(seen[0].bank_account).toBe('0123456789')

    await login('leader.demo')
    expect((await t.client.post(`${R}/redemptions/${r.uuid}/decision/`, { action: 'reject', note: '' })).status).toBe(400)
    expect((await decide(r.uuid, 'reject', 'Bill mờ')).status).toBe(200)
    expect((await decide(r.uuid, 'reject', 'Bill mờ')).status).toBe(200)
    expect(await balance('staff')).toBe(100)
    expect((await t.db.query("SELECT count(*)::int AS n FROM rewards_domain_starledgerentry WHERE entry_type = 'refund'")).rows[0].n).toBe(1)
    expect((await t.db.query('SELECT stock FROM rewards_domain_rewardgift WHERE uuid = $1', [gift])).rows[0].stock).toBe(5)
  })

  it('the payment accountant cannot confirm their own redemption; the employee may cancel a sent bill', async () => {
    await t.db.query('UPDATE rewards_domain_starsettings SET opening_stars = 0 WHERE id = 1')
    await credit('other', 100)
    await position('other', 'payment_accountant')
    await login('other.demo')
    const r = (await redeem()).json
    expect((await sendBill(r.uuid)).status).toBe(200)
    expect((await decide(r.uuid, 'pay')).status).toBe(403)
    expect((await decide(r.uuid, 'cancel', 'Không mua nữa')).status).toBe(200)
    expect(await balance('other')).toBe(100)
  })
})
