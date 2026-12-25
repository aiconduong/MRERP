// ADR-0209: Sếp duyệt decides in place of the Leader, the CEO in place of Sếp duyệt, on leave or after 24 hours.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localDate } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import * as services from './services.js'
import { emit_reminders_now } from './tasks.js'
import { register } from './urls.js'

const BASE = '/api/v1/approvals/requests/'
const K = 1000
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])
const day = (offset = 0) => localDate(new Date(Date.now() + offset * 86_400_000))
let bills = 0
function multipart(fields: Record<string, unknown>, file = false) {
  const b = 'BoUnDaRyStandIn', parts = Object.entries(fields).map(([k, v]) => Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  if (file) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="files"; filename="bill.png"\r\nContent-Type: image/png\r\n\r\n`), PNG, Buffer.from(`${++bills}\r\n`))
  return [Buffer.concat([...parts, Buffer.from(`--${b}--\r\n`)]), { 'content-type': `multipart/form-data; boundary=${b}` }] as const
}

describe('Deciding in place of an absent approver (ADR-0209)', () => {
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
  /** Staff ask for a small purchase: waits for their Leader. */
  const atLeader = (amount = 300 * K) => create('staff', { kind: 'buy_material', amount })
  const decide = async (who: string, uuid: string, decision: string, extra: Record<string, unknown> = {}) => {
    await as_(who)
    return t.client.post(`${BASE}${uuid}/decide/`, { decision, note: decision === 'approve' ? '' : 'Lý do', ...extra })
  }
  const pay = async (who: string, uuid: string, paid_amount: number) => {
    await as_(who)
    return t.client.post(`${BASE}${uuid}/decide/`, ...multipart({ decision: 'approve', paid_amount, mismatch_reason: 'Phí giao' }, true))
  }
  const leave = async (who: string, o: { kind?: string; status?: string; from?: string; to?: string; start?: string; end?: string } = {}) => (await t.db.query(
    `INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note, version, requester_id, start_period, end_period, kind, late_minutes)
     VALUES (now(), now(), gen_random_uuid(), $1, $2, 'x', $3, '', 1, $4, $5, $6, $7, $8) RETURNING uuid`,
    [o.from ?? day(), o.to ?? day(), o.status ?? 'approved', emp[who], o.start ?? 'am', o.end ?? 'pm', o.kind ?? 'leave', ['late', 'early', 'out'].includes(o.kind ?? '') ? 60 : null])).rows[0].uuid as string
  const waited = (uuid: string, hours: number) => t.db.query("UPDATE approval_domain_officialrequest SET step_started_at = now() - $2 * interval '1 hour' WHERE uuid = $1", [uuid, hours])
  const told = async (who: string, uuid: string) => (await t.db.query(
    'SELECT title, deduplication_key AS key FROM dashboard_domain_notification WHERE target_uuid = $1 AND recipient_id = $2 ORDER BY created_at', [uuid, emp[who]])).rows as any[]
  const asked = async (who: string, uuid: string) => (await told(who, uuid)).filter(n => n.title.endsWith('cần bạn duyệt thay'))
  const actors = async (uuid: string) => (await get('admin', uuid)).json.actors.map((a: any) => a.uuid).sort()
  const people = (...who: string[]) => who.map(w => emp[w]).sort()
  const vias = async (uuid: string) => (await t.db.query(
    "SELECT step, action, via, actor_id FROM approval_domain_requestdecision WHERE request_id = $1 AND action <> 'skip' ORDER BY created_at", [uuid])).rows as any[]

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'req-standin-'))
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
      ['keeper', 'GQ01', bo, 'People Staff'], ['leader', 'LD01', alpha, 'People Leader'], ['leader2', 'LD02', alpha, 'People Leader'], ['staff', 'NV01', alpha, 'People Staff'],
      ['admin', 'AD01', null, 'People CEO']] as const) {
      uid[who] = await makeUser(t.db, { username: `${who}.demo`, groups: [group], superuser: who === 'admin' })
      emp[who] = await makeEmployee(t.db, { code, userId: uid[who], teamId: team, rank })
    }
    await makeLeader(t.db, alpha, emp.leader)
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

  it('lets Sếp duyệt decide for a Leader on leave all day, told once and at once', async () => {
    await leave('leader', { from: day(-1), to: day(1), start: 'pm', end: 'am' }) // today is a whole day of it
    const r = await atLeader(600 * K)
    expect(await actors(r.uuid)).toEqual(people('leader', 'boss'))
    expect(await asked('boss', r.uuid)).toEqual([{ title: `${r.code} cần bạn duyệt thay`, key: `approval-standin:${r.uuid}:1:0:${emp.boss}` }])
    expect((await told('boss', r.uuid)).some(n => n.title.includes('chờ bạn'))).toBe(false)
    expect((await told('leader', r.uuid)).some(n => n.title.includes('chờ bạn: Leader duyệt'))).toBe(true)
    await t.run(() => emit_reminders_now()); await t.run(() => emit_reminders_now())
    expect(await asked('boss', r.uuid)).toHaveLength(1)

    await as_('boss')
    expect((await t.client.get(`${BASE}?scope=todo`)).json.results.map((x: any) => x.uuid)).toEqual([r.uuid])
    expect((await get('boss', r.uuid)).json).toMatchObject({ can_decide: true, can_return: true, can_refuse: true })
    const done = await decide('boss', r.uuid, 'approve')
    expect(done.json, done.text).toMatchObject({ step_key: 'boss', can_decide: true })
    expect(done.json.decisions.at(-1)).toMatchObject({ via: 'stand_in', actor: { uuid: emp.boss } })
    expect((await decide('leader', r.uuid, 'approve')).status).toBe(403) // too late
    // The same person still decides their own step afterwards.
    expect((await decide('boss', r.uuid, 'approve')).json.step_key).toBe('hr_pay')
    expect((await vias(r.uuid)).map(d => [d.step, d.via])).toEqual([[0, 'stand_in'], [1, 'direct']])
  })

  it('leaves the step to its Leader, who may still decide while on leave', async () => {
    await leave('leader')
    const r = await atLeader()
    expect((await decide('leader', r.uuid, 'approve')).json.step_key).toBe('hr_pay')
    expect((await vias(r.uuid))[0]).toMatchObject({ via: 'direct', actor_id: emp.leader })
    expect((await decide('boss', r.uuid, 'approve')).status).toBe(403)
  })

  it('may send back or refuse in place of the Leader', async () => {
    await leave('leader')
    const back = await atLeader(), no = await atLeader()
    expect((await decide('boss', back.uuid, 'reject')).json.status).toBe('rejected')
    expect((await decide('boss', no.uuid, 'refuse')).json.status).toBe('refused')
    for (const r of [back, no]) expect((await vias(r.uuid))[0].via).toBe('stand_in')
    // Sent again: a new round, so they are told again.
    await as_('staff'); await t.client.post(`${BASE}${back.uuid}/resubmit/`, { note: 'Đã sửa' })
    expect((await asked('boss', back.uuid)).map(n => n.key)).toEqual([1, 2].map(n => `approval-standin:${back.uuid}:${n}:0:${emp.boss}`))
  })

  it('stays closed unless every Leader has approved leave for the whole day', async () => {
    const r = await atLeader()
    const only = async (why: string) => {
      expect(await actors(r.uuid), why).toEqual(people('leader'))
      expect((await decide('boss', r.uuid, 'approve')).status, why).toBe(403)
      await t.db.query('DELETE FROM leave_domain_leaverequest')
    }
    await only('at work')
    await leave('leader', { end: 'am' }); await only('morning')
    await leave('leader', { start: 'pm' }); await only('afternoon')
    await leave('leader', { from: day(-1), start: 'am', end: 'am' }); await only('until this noon')
    await leave('leader', { status: 'pending' }); await only('not approved')
    await leave('leader', { from: day(1), to: day(1) }); await only('tomorrow')
    await leave('leader', { kind: 'remote' }); await only('remote')
    await leave('leader', { kind: 'out' }); await only('out')
    await leave('leader', { kind: 'late', end: 'am' }); await only('late')

    // A morning and an afternoon make the day.
    await leave('leader', { end: 'am' }); await leave('leader', { start: 'pm' })
    expect(await actors(r.uuid)).toEqual(people('leader', 'boss'))
    await t.run(() => emit_reminders_now())
    expect(await asked('boss', r.uuid)).toHaveLength(1)
    // The leave is cancelled: the right goes with it.
    await t.db.query("UPDATE leave_domain_leaverequest SET status = 'cancelled'"); await only('cancelled')

    await makeLeader(t.db, alpha, emp.leader2)
    await leave('leader')
    expect(await actors(r.uuid)).toEqual(people('leader', 'leader2'))
    await leave('leader2')
    expect(await actors(r.uuid)).toEqual(people('leader', 'leader2', 'boss'))
  })

  it('opens after 24 hours, and the reminder task tells them once', async () => {
    const r = await atLeader()
    await waited(r.uuid, 23)
    await t.run(() => emit_reminders_now())
    expect((await decide('boss', r.uuid, 'approve')).status).toBe(403)
    expect(await asked('boss', r.uuid)).toEqual([])
    await waited(r.uuid, 25)
    await t.run(() => emit_reminders_now()); await t.run(() => emit_reminders_now())
    expect(await asked('boss', r.uuid)).toHaveLength(1)
    // The two-hour reminders stay with the Leader.
    expect((await told('boss', r.uuid)).some(n => n.title.startsWith('Nhắc duyệt'))).toBe(false)
    expect((await decide('boss', r.uuid, 'approve')).json.step_key).toBe('hr_pay')
    expect((await vias(r.uuid))[0].via).toBe('stand_in')
  })

  it('counts the 24 hours from the current step, and changes no other step', async () => {
    const r = await atLeader(600 * K)
    await waited(r.uuid, 30)
    expect((await decide('leader', r.uuid, 'approve')).json.step_key).toBe('boss')
    expect(await actors(r.uuid)).toEqual(people('boss'))
    await decide('boss', r.uuid, 'approve')
    await waited(r.uuid, 30); await leave('keeper')
    expect(await actors(r.uuid)).toEqual(people('keeper'))
    const checking = await create('staff', { kind: 'buy_device', amount: 100 * K })
    expect(checking.step_key).toBe('hr_check')
    await waited(checking.uuid, 30); await leave('hr')
    expect(await actors(checking.uuid)).toEqual(people('hr'))
  })

  it('lets the CEO decide the step of Sếp duyệt', async () => {
    const r = await atLeader(600 * K)
    await leave('boss')
    await decide('leader', r.uuid, 'approve')
    expect(await actors(r.uuid)).toEqual(people('boss', 'ceo'))
    expect(await asked('ceo', r.uuid)).toHaveLength(1)
    expect((await decide('ceo', r.uuid, 'approve')).json.step_key).toBe('hr_pay')
    expect((await vias(r.uuid)).map(d => d.via)).toEqual(['direct', 'stand_in'])
  })

  it('lets the CEO settle a differing amount, or send it back', async () => {
    const r = await atLeader()
    await decide('leader', r.uuid, 'approve')
    await leave('boss')
    expect((await pay('keeper', r.uuid, 310 * K)).json.mismatch.pending).toBe(true)
    expect(await actors(r.uuid)).toEqual(people('boss', 'ceo'))
    expect((await decide('ceo', r.uuid, 'reject')).json).toMatchObject({ step_key: 'hr_pay', mismatch: null, mismatch_return_note: 'Lý do' })
    const log = (await t.db.query("SELECT changes FROM people_domain_auditevent WHERE action = 'approval.request.mismatch_returned'")).rows[0] as any
    expect(log.changes.via).toBe('stand_in')
    await pay('keeper', r.uuid, 320 * K)
    expect(await asked('ceo', r.uuid)).toHaveLength(2) // two waits, one notice each
    const done = await decide('ceo', r.uuid, 'approve')
    expect(done.json, done.text).toMatchObject({ status: 'approved', paid_amount: 320 * K })
    expect((await vias(r.uuid)).map(d => d.via)).toEqual(['direct', 'stand_in'])
    expect(Number((await t.db.query('SELECT amount FROM rewards_domain_fund WHERE uuid = $1', [fund])).rows[0].amount)).toBe((100_000 - 320) * K)
  })

  it('writes Sếp duyệt settling a differing amount as their own decision', async () => {
    const r = await atLeader()
    await decide('leader', r.uuid, 'approve'); await pay('keeper', r.uuid, 310 * K)
    expect((await decide('boss', r.uuid, 'approve')).json.status).toBe('approved')
    expect((await vias(r.uuid)).at(-1)).toMatchObject({ via: 'direct', actor_id: emp.boss })
  })

  it('never opens a tạm ứng', async () => {
    await leave('boss')
    const r = await create('keeper', { kind: 'advance', amount: 500 * K, fund_uuid: fund })
    await waited(r.uuid, 30)
    await t.run(() => emit_reminders_now())
    expect(await actors(r.uuid)).toEqual(people('boss'))
    expect(await asked('ceo', r.uuid)).toEqual([])
    expect((await decide('ceo', r.uuid, 'approve')).status).toBe(403)
  })

  it('never lets the creator, or whoever paid, decide in place of somebody', async () => {
    // The CEO asks Sếp duyệt to sign; Sếp duyệt is away.
    const own = await create('ceo', { kind: 'proposal', signer: 'director' })
    await leave('boss'); await waited(own.uuid, 30)
    expect(await actors(own.uuid)).toEqual(people('boss'))
    expect((await decide('ceo', own.uuid, 'approve')).status).toBe(403)

    // The CEO keeps the fund and paid another amount.
    const r = await atLeader()
    await decide('leader', r.uuid, 'approve')
    await t.db.query('UPDATE rewards_domain_fund SET keeper_id = $2 WHERE uuid = $1', [fund, emp.ceo])
    expect((await pay('ceo', r.uuid, 310 * K)).json.mismatch.pending).toBe(true)
    expect(await actors(r.uuid)).toEqual(people('boss'))
    expect((await decide('ceo', r.uuid, 'approve')).status).toBeGreaterThanOrEqual(400)
    expect((await get('boss', r.uuid)).json.mismatch.pending).toBe(true)
  })
})
