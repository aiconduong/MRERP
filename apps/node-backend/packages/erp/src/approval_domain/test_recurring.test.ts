// ADR-0210: khoản định kỳ, approved once and made again every period at the paying step.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localDate } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import * as services from './services.js'
import { next_period } from './models.js'
import { create_recurring } from './tasks.js'
import { register } from './urls.js'

const BASE = '/api/v1/approvals/requests/'
const K = 1000
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])
const day = (offset = 0) => localDate(new Date(Date.now() + offset * 86_400_000))
let bills = 0
function multipart(fields: Record<string, unknown>, file = false) {
  const b = 'BoUnDaRyRecurring', parts = Object.entries(fields).map(([k, v]) => Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  if (file) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="files"; filename="bill.png"\r\nContent-Type: image/png\r\n\r\n`), PNG, Buffer.from(`${++bills}\r\n`))
  return [Buffer.concat([...parts, Buffer.from(`--${b}--\r\n`)]), { 'content-type': `multipart/form-data; boundary=${b}` }] as const
}

describe('Khoản định kỳ (ADR-0210)', () => {
  let t: TestApp, media: string, alpha: string, fund: string
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}
  const as_ = (who: string) => t.client.login(uid[who])
  const get = async (who: string, uuid: string) => { await as_(who); return t.client.get(`${BASE}${uuid}/`) }
  const create = async (who: string, fields: Record<string, unknown>) => {
    await as_(who)
    const r = await t.client.post(BASE, ...multipart({ due_date: day(2), content: 'Mua giấy', ...(String(fields.kind).startsWith('buy_') ? { recipient: emp[who], beneficiary: 'company', has_vat: false } : {}), ...fields }))
    expect(r.status, r.text).toBe(201)
    return r.json
  }
  const decide = async (who: string, uuid: string, decision: string, extra: Record<string, unknown> = {}) => {
    await as_(who)
    return t.client.post(`${BASE}${uuid}/decide/`, { decision, note: decision === 'approve' ? '' : 'Lý do', ...extra })
  }
  const pay = async (who: string, uuid: string, paid_amount: number) => {
    await as_(who)
    return t.client.post(`${BASE}${uuid}/decide/`, ...multipart({ decision: 'approve', paid_amount, ...(paid_amount === 300 * K ? {} : { mismatch_reason: 'Giá mới' }) }, true))
  }
  const told = async (who: string, uuid: string) => (await t.db.query(
    'SELECT title, deduplication_key AS key FROM dashboard_domain_notification WHERE target_uuid = $1 AND recipient_id = $2 ORDER BY created_at', [uuid, emp[who]])).rows as any[]
  /** Staff ask for something paid every period from 31/01/2031, 300.000, and their Leader agrees. */
  const agreed = async (fields: Record<string, unknown> = {}) => {
    const r = await create('staff', { kind: 'buy_material', amount: 300 * K, due_date: '2031-01-31', repeat: 'month', content: 'Gói AI cho Team', beneficiary: alpha, has_vat: true, ...fields })
    expect((await decide('leader', r.uuid, 'approve')).status).toBe(200)
    return r
  }
  const running = async (fields: Record<string, unknown> = {}) => {
    const r = await agreed(fields)
    const done = await pay('keeper', r.uuid, 300 * K)
    expect(done.json.status, done.text).toBe('approved')
    return r
  }
  /** The worker at noon of that day in Vietnam. */
  const work = (date: string) => t.run(() => services.make_recurring_requests(new Date(`${date}T05:00:00Z`)))
  const made = async () => (await t.db.query(
    `SELECT r.*, r.due_date::text AS due_date FROM approval_domain_officialrequest r
      WHERE r.recurring_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM approval_domain_recurring c WHERE c.source_request_id = r.uuid) ORDER BY r.due_date`)).rows as any[]
  const list = async (who: string) => { await as_(who); return t.client.get('/api/v1/approvals/recurring/') }
  const stop = async (who: string, uuid: string) => { await as_(who); return t.client.post(`/api/v1/approvals/recurring/${uuid}/stop/`, {}) }
  const only = async () => (await list('boss')).json.results[0]

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'req-recurring-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    services._deps.notify = async o => {
      const { currentDb } = await import('@mrerp/core')
      return (await currentDb().query(
        `INSERT INTO dashboard_domain_notification (uuid, kind, title, body, target_type, target_uuid, deduplication_key, read_at, created_at, recipient_id)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, NULL, now(), $7) ON CONFLICT (deduplication_key) DO NOTHING RETURNING uuid`,
        [o.kind, o.title, o.body, o.target_type, o.target_uuid ?? null, o.deduplication_key ?? null, o.recipient.uuid])).rows[0] ?? null
    }
    alpha = await makeTeam(t.db, { code: 'ALPHA', name: 'Alpha' })
    const bo = await makeTeam(t.db, { code: 'BACKOFFICE', name: 'BackOffice' })
    for (const [who, code, team, group, rank] of [['ceo', 'CEO01', null, 'People CEO', 'ceo'], ['boss', 'SEP01', bo, 'People Staff'], ['hr', 'HCNS01', bo, 'People Staff'],
      ['keeper', 'GQ01', bo, 'People Staff'], ['keeper2', 'GQ02', bo, 'People Staff'], ['acc', 'KT01', bo, 'People Staff'], ['leader', 'LD01', alpha, 'People Leader'], ['staff', 'NV01', alpha, 'People Staff'],
      ['admin', 'AD01', null, 'People CEO']] as const) {
      uid[who] = await makeUser(t.db, { username: `${who}.demo`, groups: [group], superuser: who === 'admin' })
      emp[who] = await makeEmployee(t.db, { code, userId: uid[who], teamId: team, rank })
    }
    await makeLeader(t.db, alpha, emp.leader)
    await t.db.query("UPDATE people_domain_employee SET job_title = 'Kế toán' WHERE uuid = $1", [emp.acc])
    for (const [who, position] of [['boss', 'director'], ['hr', 'hr_buyer']]) {
      await t.db.query('INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id) VALUES (now(), now(), gen_random_uuid(), $1, $2)', [position, emp[who]])
    }
    const mk = async (name: string, keeper: string, amount: number, role: string) => (await t.db.query(
      `INSERT INTO rewards_domain_fund (uuid, created_at, updated_at, name, amount, note, photo, keeper_id, status, role, scope)
       VALUES (gen_random_uuid(), now(), now(), $1, $2, '', 'gift', $3, 'active', $4, 'requests') RETURNING uuid`, [name, amount, emp[keeper], role])).rows[0].uuid as string
    fund = await mk('Quỹ nguyên liệu', 'keeper', 100_000 * K, 'material')
    await mk('Quỹ gốc', 'boss', 0, 'root')
  })
  afterEach(() => { services._deps.notify = null; rmSync(media, { recursive: true, force: true }) })

  it('keeps the first day of the month where the month has it', () => {
    const chain = (anchor: string, period: 'month' | 'year', n: number) => {
      const out: string[] = []
      for (let due = anchor; out.length < n;) out.push(due = next_period(anchor, due, period))
      return out
    }
    expect(chain('2031-01-31', 'month', 4)).toEqual(['2031-02-28', '2031-03-31', '2031-04-30', '2031-05-31'])
    expect(chain('2031-01-30', 'month', 2)).toEqual(['2031-02-28', '2031-03-30'])
    expect(chain('2032-01-29', 'month', 2)).toEqual(['2032-02-29', '2032-03-29'])
    expect(chain('2031-11-30', 'month', 3)).toEqual(['2031-12-30', '2032-01-30', '2032-02-29'])
    expect(chain('2032-02-29', 'year', 4)).toEqual(['2033-02-28', '2034-02-28', '2035-02-28', '2036-02-29'])
  })

  it('takes repeat only on Nguyên liệu and Khoản khác not paid yet', async () => {
    const send = async (who: string, fields: Record<string, unknown>, file = false) => {
      await as_(who)
      return t.client.post(BASE, ...multipart({ due_date: day(), content: 'x', amount: 100 * K, repeat: 'month', recipient: emp[who], beneficiary: 'company', has_vat: false, ...fields }, file))
    }
    const NO = ['Loại này không lặp lại được.']
    expect((await send('staff', { kind: 'buy_device' })).json.errors.repeat).toEqual(NO)
    expect((await send('hr', { kind: 'buy_admin' })).json.errors.repeat).toEqual(NO)
    expect((await send('staff', { kind: 'buy_material', already_paid: true }, true)).json.errors.repeat).toEqual(NO)
    expect((await send('staff', { kind: 'proposal', signer: 'ceo' })).json.errors.repeat).toEqual(NO)
    expect((await send('staff', { kind: 'buy_material', repeat: 'week' })).json.errors.repeat).toHaveLength(1)
    const plain = await send('staff', { kind: 'buy_material', repeat: '' })
    expect(plain.status, plain.text).toBe(201); expect(plain.json.repeat).toBeNull()
    const yearly = await send('staff', { kind: 'buy_other', repeat: 'year' })
    expect(yearly.status, yearly.text).toBe(201); expect(yearly.json.repeat).toBe('year')
  })

  it('makes nothing until the first request is paid, nor when it is cancelled or refused', async () => {
    const r = await agreed(), other = await agreed()
    expect(r.repeat).toBe('month')
    await as_('staff'); expect((await t.client.post(`${BASE}${other.uuid}/cancel/`, {})).json.status).toBe('cancelled')
    const no = await create('staff', { kind: 'buy_material', amount: 300 * K, due_date: '2031-01-31', repeat: 'month' })
    expect((await decide('leader', no.uuid, 'refuse')).json.status).toBe('refused')
    expect(await work('2031-02-28')).toEqual({ created: 0, failed: 0 })
    expect((await list('boss')).json.results).toEqual([])
    await pay('keeper', r.uuid, 300 * K)
    expect((await work('2031-02-28')).created).toBe(1)
  })

  it('makes the next period 5 days before, at the paying step, once', async () => {
    const r = await running()
    expect((await work('2031-02-22')).created).toBe(0)
    expect((await work('2031-02-23')).created).toBe(1)
    expect((await work('2031-02-23')).created).toBe(0)
    const [m, ...more] = await made(), source = (await t.db.query('SELECT * FROM approval_domain_officialrequest WHERE uuid = $1', [r.uuid])).rows[0] as any
    expect(more).toEqual([])
    expect(m).toMatchObject({ due_date: '2031-02-28', status: 'in_review', content: 'Gói AI cho Team', already_paid: false, paid_amount: null, has_vat: true })
    for (const key of ['kind', 'requester_id', 'requester_team_id', 'fund_id', 'recipient_id', 'beneficiary_team_id', 'beneficiary_company', 'recurring_id']) expect(m[key], key).toEqual(source[key])
    expect(Number(m.amount)).toBe(300 * K)

    const seen = (await get('keeper', m.uuid)).json
    expect(seen).toMatchObject({ step_key: 'hr_pay', can_decide: true, repeat: 'month', files: [], advance: null })
    expect(seen.decisions.map((d: any) => [d.step, d.action, d.note, d.actor.uuid])).toEqual([0, 1].map(step => [step, 'skip', 'Khoản định kỳ đã duyệt.', emp.staff]))
    const logged = (await t.db.query('SELECT DISTINCT actor_user_id FROM approval_domain_requestdecision WHERE request_id = $1', [m.uuid])).rows
    expect(logged).toEqual([{ actor_user_id: uid.staff }])
    expect((await told('keeper', m.uuid)).map(n => n.title)).toEqual([`${seen.code} chờ bạn: Người giữ quỹ chuyển khoản, up bill`])
    expect((await told('staff', m.uuid)).map(n => n.title)).toEqual([`${seen.code} tạo cho kỳ 28/02/2031`])
    expect(await told('leader', m.uuid)).toEqual([])
    expect(await told('boss', m.uuid)).toEqual([])

    // Sent back by the payer, it returns to the payer, like any request.
    expect((await decide('keeper', m.uuid, 'reject')).json.status).toBe('rejected')
    await as_('staff')
    expect((await t.client.post(`${BASE}${m.uuid}/resubmit/`, { note: 'Đã thêm' })).json).toMatchObject({ status: 'in_review', step_key: 'hr_pay' })
    // The database refuses a second request of one period.
    await expect(t.db.query('UPDATE approval_domain_officialrequest SET recurring_id = $2, due_date = $3 WHERE uuid = $1', [r.uuid, m.recurring_id, '2031-02-28'])).rejects.toThrow(/official_request_one_per_period/)
  })

  it('makes every period missed while the worker was down', async () => {
    await running()
    expect(await work('2031-04-26')).toEqual({ created: 3, failed: 0 })
    expect((await made()).map(m => m.due_date)).toEqual(['2031-02-28', '2031-03-31', '2031-04-30'])
    expect((await only()).next_due).toBe('2031-05-31')
  })

  it('repeats yearly, and asks for a tạm ứng when the fund is short', async () => {
    await running({ repeat: 'year' })
    await t.db.query('UPDATE rewards_domain_fund SET amount = $2 WHERE uuid = $1', [fund, 100 * K])
    expect((await work('2032-01-25')).created).toBe(0)
    expect((await work('2032-01-26')).created).toBe(1)
    const [m] = await made()
    expect(m.due_date).toBe('2032-01-31')
    expect((await get('keeper', m.uuid)).json.advance).toMatchObject({ amount: 200 * K, status: 'in_review' })
  })

  it('takes the amount last accepted, not one still waiting, and goes on after a period is cancelled', async () => {
    await running()
    await work('2031-02-23')
    const [feb] = await made()
    expect((await pay('keeper', feb.uuid, 350 * K)).json.mismatch.pending).toBe(true)
    await work('2031-03-26')
    expect((await made()).map(m => Number(m.amount))).toEqual([300 * K, 300 * K])
    expect((await decide('boss', feb.uuid, 'approve')).json.status).toBe('approved')
    expect((await only()).amount).toBe(350 * K)
    const mar = (await made())[1]
    await as_('staff'); expect((await t.client.post(`${BASE}${mar.uuid}/cancel/`, {})).json.status).toBe('cancelled')
    await work('2031-04-25')
    expect((await made()).map(m => [m.due_date, Number(m.amount), m.status])).toEqual([
      ['2031-02-28', 300 * K, 'approved'], ['2031-03-31', 300 * K, 'cancelled'], ['2031-04-30', 350 * K, 'in_review']])
  })

  it('shows each person their own, and all of them to Sếp duyệt, CEO and Kế toán BackOffice', async () => {
    const r = await running()
    const seen = async (who: string) => (await list(who)).json.results.map((x: any) => x.can_stop)
    for (const [who, expected] of [['staff', [true]], ['keeper', [true]], ['boss', [true]], ['ceo', [false]], ['acc', [false]], ['leader', []], ['hr', []], ['keeper2', []]] as const) {
      expect(await seen(who), who).toEqual(expected)
    }
    expect(await only()).toEqual({ uuid: expect.any(String), title: 'Gói AI cho Team', period: 'month', amount: 300 * K, next_due: '2031-02-28', requester: r.requester, can_stop: true })
    // The fund has another keeper now.
    await t.db.query('UPDATE rewards_domain_fund SET keeper_id = $2 WHERE uuid = $1', [fund, emp.keeper2])
    expect(await seen('keeper')).toEqual([]); expect(await seen('keeper2')).toEqual([true])
  })

  it('is stopped by its creator, its payer or Sếp duyệt only, and keeps what was made', async () => {
    for (const who of ['staff', 'keeper', 'boss']) {
      const r = await running(), { uuid } = await only()
      for (const [other, status] of [['leader', 404], ['hr', 404], ['ceo', 403], ['acc', 403]] as const) expect((await stop(other, uuid)).status, other).toBe(status)
      await work('2031-02-23')
      const before = (await made()).length
      const done = await stop(who, uuid)
      expect(done.status, `${who}: ${done.text}`).toBe(204)
      expect((await stop(who, uuid)).status, 'twice').toBe(404)
      expect((await work('2031-03-31')).created).toBe(0)
      expect(await made()).toHaveLength(before)
      expect((await made()).at(-1).status).toBe('in_review')
      const row = (await t.db.query('SELECT stopped_by_id FROM approval_domain_recurring WHERE uuid = $1', [uuid])).rows[0]
      expect(row).toEqual({ stopped_by_id: emp[who] })
      expect((await t.db.query("SELECT actor_id FROM people_domain_auditevent WHERE action = 'approval.recurring.stopped' AND target_uuid = $1", [r.uuid])).rows).toEqual([{ actor_id: uid[who] }])
    }
  })

  it('refuses a locked account and a visitor', async () => {
    await running()
    const { uuid } = await only()
    await as_('staff')
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [uid.staff])
    for (const r of [await t.client.post(`/api/v1/approvals/recurring/${uuid}/stop/`, {}), await t.client.get('/api/v1/approvals/recurring/')]) expect([401, 403]).toContain(r.status)
    await as_('keeper')
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.keeper])
    expect((await t.client.post(`/api/v1/approvals/recurring/${uuid}/stop/`, {})).status).toBe(403)
    expect(await only()).toMatchObject({ uuid })
  })

  it('stops when the creator left, and tells Sếp duyệt once', async () => {
    const r = await running()
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.staff])
    expect(await work('2031-02-23')).toEqual({ created: 0, failed: 0 })
    await work('2031-02-24')
    expect(await made()).toEqual([])
    expect((await told('boss', r.uuid)).filter(n => n.title.startsWith('Đã dừng'))).toEqual([{ title: `Đã dừng khoản định kỳ ${r.code}`, key: expect.any(String) }])
    expect((await list('boss')).json.results).toEqual([])
  })

  it('still makes the request when its fund cannot be used, and tells Sếp duyệt; no account is no obstacle', async () => {
    await running()
    await t.db.query("UPDATE rewards_domain_fund SET status = 'paused' WHERE uuid = $1", [fund])
    await t.db.query('UPDATE people_domain_employee SET identity_user_id = NULL WHERE uuid = $1', [emp.staff])
    expect(await work('2031-02-23')).toEqual({ created: 1, failed: 0 })
    const [m] = await made()
    expect((await told('boss', m.uuid)).map(n => n.title)).toEqual([expect.stringContaining('quỹ không dùng được')])
    expect((await t.db.query('SELECT DISTINCT actor_user_id, actor_id FROM approval_domain_requestdecision WHERE request_id = $1', [m.uuid])).rows).toEqual([{ actor_user_id: null, actor_id: emp.staff }])
  })

  it('does nothing today for a far date, and its SQL runs again without a change', async () => {
    await running()
    expect(await t.run(() => create_recurring())).toEqual({ created: 0, failed: 0 })
    const stmts = readFileSync(join(process.cwd(), 'schema/erp-request-recurring.sql'), 'utf8').split(/;\s*(?:\r?\n|$)/).map(s => s.trim()).filter(Boolean)
    for (const s of stmts) await t.db.query(s)
    expect((await list('boss')).json.results).toHaveLength(1)
  })
})
