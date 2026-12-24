// ADR-0195 / ADR-0196: request kinds, routes and limits by creator, already paid, the chosen signer, hr_pay and funds.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localDate } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import * as services from './services.js'
import { register } from './urls.js'

const BASE = '/api/v1/approvals'
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])
const png = (name = 'bill.png') => ({ name, data: PNG, type: 'image/png' })

function multipart(fields: Record<string, unknown>, files: { name: string; data: Buffer; type: string }[] = []) {
  const b = 'BoUnDaRyNewKinds', parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) {
    if (v !== null && v !== undefined) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${String(v)}\r\n`))
  }
  for (const f of files) {
    parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="files"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`), f.data, Buffer.from('\r\n'))
  }
  parts.push(Buffer.from(`--${b}--\r\n`))
  return [Buffer.concat(parts), { 'content-type': `multipart/form-data; boundary=${b}` }] as const
}

describe('Request kinds and limits (ADR-0195 / ADR-0196)', () => {
  let t: TestApp, media: string, alpha: string, bo: string, noLead: string
  let hrFund: string, bossFund: string, staffFund: string
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}

  const as_ = (who: string) => t.client.login(uid[who])
  const day = (offset: number) => localDate(new Date(Date.now() + offset * 86_400_000))
  const due = () => day(2)
  const create = async (who: string, fields: Record<string, unknown>, files = [png()]) => {
    await as_(who)
    return t.client.post(`${BASE}/requests/`, ...multipart({ due_date: due(), content: 'Test yêu cầu', ...fields }, files))
  }
  const decide = async (who: string, uuid: string, decision: string, note = '', extra: Record<string, unknown> = {}, files: { name: string; data: Buffer; type: string }[] = []) => {
    await as_(who)
    if (files.length || extra.paid_amount != null) {
      return t.client.post(`${BASE}/requests/${uuid}/decide/`, ...multipart({ decision, note, ...extra }, files))
    }
    return t.client.post(`${BASE}/requests/${uuid}/decide/`, { decision, note, ...extra })
  }
  const DECIDER: Record<string, string> = { leader: 'leader', hr_check: 'hr_buyer', boss: 'boss', hr_pay: 'hr_buyer' }
  /** Approves a purchase to its end and returns the steps somebody really decided. */
  const walk = async (first: any): Promise<string[]> => {
    const steps: string[] = []
    let item = first
    while (item.status === 'in_review') {
      steps.push(item.step_key)
      const pay = item.step_key === 'hr_pay'
      const res = await decide(DECIDER[item.step_key], item.uuid, 'approve', '', pay ? { paid_amount: item.amount, fund_uuid: hrFund } : {}, pay ? [png()] : [])
      if (res.status !== 200) throw new Error(`${item.kind} ${item.step_key}: ${res.text}`)
      item = res.json
    }
    expect(item.status).toBe('approved')
    return steps
  }

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'req-kinds-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    services._deps.notify = async o => {
      const { currentDb } = await import('@mrerp/core')
      return (await currentDb().query(
        `INSERT INTO dashboard_domain_notification (uuid, kind, title, body, target_type, target_uuid, deduplication_key, read_at, created_at, recipient_id)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, NULL, now(), $7) ON CONFLICT (deduplication_key) DO NOTHING RETURNING uuid`,
        [o.kind, o.title, o.body, o.target_type, o.target_uuid ?? null, o.deduplication_key ?? null, o.recipient.uuid])).rows[0] ?? null
    }
    alpha = await makeTeam(t.db, { code: 'ALPHA', name: 'Alpha' })
    bo = await makeTeam(t.db, { code: 'BACKOFFICE', name: 'BackOffice' })
    noLead = await makeTeam(t.db, { code: 'NOLEAD', name: 'NoLead' })

    const make = async (key: string, code: string, o: { team?: string | null; rank?: string; group?: string; title?: string } = {}) => {
      uid[key] = await makeUser(t.db, { username: `${key}.demo`, groups: [o.group ?? 'People Staff'] })
      emp[key] = await makeEmployee(t.db, { code, userId: uid[key], teamId: o.team ?? null, rank: o.rank })
      if (o.title) await t.db.query('UPDATE people_domain_employee SET job_title = $1 WHERE uuid = $2', [o.title, emp[key]])
    }
    await make('ceo', 'CEO01', { rank: 'ceo', group: 'People CEO' })
    await make('boss', 'SEP01', { team: bo })
    await make('hr_buyer', 'HCNS01', { team: bo, title: 'HCNS' })
    await make('hr_title', 'HCNS02', { team: bo, title: 'HCNS' }) // HCNS by job title, holds no position
    await make('acc_bo', 'KT01', { team: bo, title: 'Kế toán' })
    await make('leader', 'LD01', { team: alpha, group: 'People Leader' })
    await make('staff', 'NV01', { team: alpha })
    await make('nolead_staff', 'NV02', { team: noLead })
    await make('other', 'NV03', { team: bo })
    await makeLeader(t.db, alpha, emp.leader)

    for (const [who, pos] of [['boss', 'director'], ['hr_buyer', 'hr_buyer']] as const) {
      await t.db.query(
        `INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id)
         VALUES (clock_timestamp(), clock_timestamp(), gen_random_uuid(), $1, $2)`,
        [pos, emp[who]],
      )
    }
    const mkFund = async (name: string, keeperId: string, amount: number) => (await t.db.query<{ uuid: string }>(
      `INSERT INTO rewards_domain_fund (uuid, created_at, updated_at, name, amount, note, photo, keeper_id, status)
       VALUES (gen_random_uuid(), now(), now(), $1, $2, '', 'gift', $3, 'active') RETURNING uuid`,
      [name, amount, keeperId],
    )).rows[0].uuid
    hrFund = await mkFund('Quỹ HCNS', emp.hr_buyer, 100_000_000)
    bossFund = await mkFund('Quỹ Sếp', emp.boss, 10_000_000)
    staffFund = await mkFund('Quỹ nhân viên', emp.staff, 300_000)
  })

  afterEach(() => {
    services._deps.notify = null
    services._deps.allow_retired = false
    rmSync(media, { recursive: true, force: true })
  })

  const M = 1_000_000, H = 500_000
  // Creator, kind, amount -> the steps left. At the limit and one đồng above it.
  const ROUTES: [string, string, number, string[]][] = [
    ['staff', 'buy_material', H, ['leader', 'hr_pay']],
    ['staff', 'buy_material', H + 1, ['leader', 'boss', 'hr_pay']],
    ['staff', 'buy_device', H, ['hr_check', 'hr_pay']],
    ['staff', 'buy_device', H + 1, ['hr_check', 'boss', 'hr_pay']],
    ['staff', 'buy_other', H, ['leader', 'hr_check', 'hr_pay']],
    ['staff', 'buy_other', H + 1, ['leader', 'hr_check', 'boss', 'hr_pay']],
    ['leader', 'buy_material', M, ['hr_pay']],
    ['leader', 'buy_material', M + 1, ['boss', 'hr_pay']],
    ['leader', 'buy_device', M, ['hr_check', 'hr_pay']],
    ['leader', 'buy_device', M + 1, ['hr_check', 'boss', 'hr_pay']],
    ['leader', 'buy_other', M, ['hr_check', 'hr_pay']],
    ['leader', 'buy_other', M + 1, ['hr_check', 'boss', 'hr_pay']],
    // HCNS: the limit of everything but Đồ dùng hành chính is 0.
    ['hr_title', 'buy_material', 1, ['boss', 'hr_pay']],
    ['hr_title', 'buy_device', 1, ['boss', 'hr_pay']],
    ['hr_title', 'buy_other', 1, ['boss', 'hr_pay']],
    ['hr_title', 'buy_admin', H, ['hr_pay']],
    ['hr_title', 'buy_admin', H + 1, ['boss', 'hr_pay']],
    ['boss', 'buy_material', M + 1, ['hr_pay']],
    ['boss', 'buy_device', M + 1, ['hr_pay']],
    ['boss', 'buy_other', M + 1, ['hr_pay']],
    ['boss', 'buy_admin', M + 1, ['hr_pay']],
    // A Team with no Leader: nobody checked it, so no limit for these two kinds.
    ['nolead_staff', 'buy_material', 1, ['boss', 'hr_pay']],
    ['nolead_staff', 'buy_other', 1, ['hr_check', 'boss', 'hr_pay']],
    ['nolead_staff', 'buy_device', H, ['hr_check', 'hr_pay']],
    ['ceo', 'buy_material', M, ['hr_pay']],
    ['ceo', 'buy_device', M + 1, ['hr_check', 'boss', 'hr_pay']],
  ]
  it.each(['staff', 'leader', 'hr_title', 'boss', 'nolead_staff', 'ceo'])('routes every purchase of %s by kind and amount', async who => {
    for (const [, kind, amount, steps] of ROUTES.filter(x => x[0] === who)) {
      const made = await create(who, { kind, amount }, [])
      expect(made.status, `${kind} ${amount}: ${made.text}`).toBe(201)
      expect(await walk(made.json), `${who} ${kind} ${amount}`).toEqual(steps)
    }
  }, 60_000)

  it('says why a step was skipped, and refuses everyone who is not the approver of the step', async () => {
    const skips = async (who: string, kind: string, amount: number) =>
      (await create(who, { kind, amount }, [])).json.decisions.filter((d: any) => d.action === 'skip').map((d: any) => d.note)
    expect(await skips('boss', 'buy_other', 100_000)).toEqual(['Sếp duyệt tự tạo.', 'Sếp duyệt tự tạo.', 'Sếp duyệt tự tạo.'])
    expect(await skips('hr_title', 'buy_other', 100_000)).toEqual(['HCNS tạo, không qua bước này.', 'HCNS tạo, không qua bước này.'])
    expect(await skips('leader', 'buy_material', 100_000)).toEqual(['Người tạo là Leader của Team.', 'Trong hạn mức.'])

    const r = await create('staff', { kind: 'buy_material', amount: 600_000 }, [])
    expect((await decide('other', r.json.uuid, 'approve')).status).toBe(404)
    expect((await decide('boss', r.json.uuid, 'approve')).status).toBe(403)
    expect((await decide('staff', r.json.uuid, 'approve')).status).toBe(403)
    expect((await decide('leader', r.json.uuid, 'approve')).json.step_key).toBe('boss')
    expect((await decide('ceo', r.json.uuid, 'approve')).status).toBe(403)
    expect((await decide('hr_buyer', r.json.uuid, 'approve')).status).toBe(404) // hr_pay not reached yet

    // Đồ dùng hành chính: HCNS and Sếp duyệt only. An account that is locked creates nothing.
    for (const who of ['staff', 'leader', 'ceo']) expect((await create(who, { kind: 'buy_admin', amount: 100_000 }, [])).status, who).toBe(403)
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [uid.staff])
    expect([401, 403]).toContain((await create('staff', { kind: 'buy_material', amount: 100_000 }, [])).status)
  })

  it('already paid: needs the bill and a day not in the future, and ends with paying the creator back', async () => {
    const paid = { kind: 'buy_material', amount: 200_000, already_paid: 'true', due_date: day(0) }
    const noBill = await create('staff', paid, [])
    expect(noBill.status).toBe(400)
    expect(noBill.text).toContain('Cần ít nhất 1 bill mua.')
    const future = await create('staff', { ...paid, due_date: day(1) })
    expect(future.status).toBe(400)
    expect(future.text).toContain('Ngày đã chi không được ở tương lai.')
    expect((await create('staff', { kind: 'proposal', signer: 'ceo', already_paid: 'true', due_date: day(0) })).status).toBe(400)

    for (const kind of ['buy_material', 'buy_device', 'buy_other']) {
      const r = await create('staff', { ...paid, kind, due_date: day(-3) })
      expect(r.status, r.text).toBe(201)
      expect(r.json.already_paid).toBe(true)
      expect(r.json.step_labels.at(-1)).toBe('HCNS trả lại tiền, up bill')
      expect(r.json.files.map((f: any) => f.is_bill)).toEqual([true])
      const row = (await t.db.query('SELECT already_paid, signer FROM approval_domain_officialrequest WHERE uuid = $1', [r.json.uuid])).rows[0]
      expect(row).toEqual({ already_paid: true, signer: null })
    }
    // Not paid yet: no file needed, a day in the past is refused, each kind keeps its own last label.
    const plain = await create('staff', { kind: 'buy_material', amount: 200_000, already_paid: 'false' }, [])
    expect(plain.json.already_paid).toBe(false)
    expect(plain.json.step_labels.at(-1)).toBe('HCNS chuyển khoản, up bill')
    expect((await create('staff', { kind: 'buy_device', amount: 200_000 }, [])).json.step_labels.at(-1)).toBe('HCNS mua, up bill')
    expect((await create('staff', { kind: 'buy_material', amount: 200_000, due_date: day(-1) }, [])).status).toBe(400)
  })

  it('doc_sign, proposal, general: only the chosen approver decides, never the creator', async () => {
    expect((await create('staff', { kind: 'doc_sign', signer: 'ceo' }, [])).status).toBe(400) // the document
    const none = await create('staff', { kind: 'proposal' }, [])
    expect(none.status).toBe(400)
    expect(none.text).toContain('Chọn người duyệt.')
    expect((await create('staff', { kind: 'proposal', signer: 'leader' }, [])).status).toBe(400)
    expect((await create('staff', { kind: 'buy_material', amount: 100_000, signer: 'ceo' }, [])).status).toBe(400)

    for (const [signer, decider, other, key] of [['ceo', 'ceo', 'boss', 'ceo'], ['director', 'boss', 'ceo', 'boss']]) {
      const r = await create('staff', { kind: 'doc_sign', amount: 999_999, signer }, [png('vb.png')])
      expect(r.status, r.text).toBe(201)
      expect(r.json).toMatchObject({ amount: null, signer, step_key: key, already_paid: false })
      expect((await t.db.query('SELECT signer FROM approval_domain_officialrequest WHERE uuid = $1', [r.json.uuid])).rows[0].signer).toBe(signer)
      expect([403, 404]).toContain((await decide(other, r.json.uuid, 'approve')).status)
      const done = await decide(decider, r.json.uuid, 'approve')
      expect(done.json.status).toBe('approved')
      expect(done.json.decisions.filter((d: any) => d.action === 'approve')).toHaveLength(1)
    }

    for (const [who, signer] of [['ceo', 'ceo'], ['boss', 'director']]) {
      const self = await create(who, { kind: 'general', signer }, [])
      expect(self.status).toBe(400)
      expect(self.text).toContain('Không được chọn chính mình.')
    }
    // The CEO's own request waits for Sếp duyệt; an Admin's own request waits for the CEO.
    const fromCeo = await create('ceo', { kind: 'proposal', signer: 'director' }, [])
    expect(fromCeo.json).toMatchObject({ status: 'in_review', step_key: 'boss' })
    expect((await decide('ceo', fromCeo.json.uuid, 'approve')).status).toBe(403)
    await t.db.query('UPDATE auth_user SET is_superuser = true WHERE id = $1', [uid.other])
    expect((await create('other', { kind: 'proposal', signer: 'ceo' }, [])).json).toMatchObject({ status: 'in_review', step_key: 'ceo' })
  })

  it('lists a signing request only to the approver the creator chose', async () => {
    await t.db.query(
      `INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id)
       VALUES (now(), now(), gen_random_uuid(), 'ceo_assistant', $1)`, [emp.other])
    const toCeo = (await create('staff', { kind: 'proposal', signer: 'ceo' }, [])).json.uuid
    const toBoss = (await create('staff', { kind: 'proposal', signer: 'director' }, [])).json.uuid
    const list = async (who: string) => { await as_(who); return (await t.client.get(`${BASE}/requests/`)).json.results.map((x: any) => x.uuid) }
    expect(await list('other')).toEqual([toCeo])
    expect(await list('boss')).toEqual([toBoss])
    expect(await list('nolead_staff')).toEqual([])
  })

  it('form options: limits, signers and creatable kinds of each creator', async () => {
    const options = async (who: string) => { await as_(who); return (await t.client.get(`${BASE}/form-options/`)).json }
    const staff = await options('staff')
    expect(staff.limits).toEqual({ buy_material: H, buy_device: H, buy_admin: H, buy_other: H })
    expect(staff.signer_options).toEqual(['ceo', 'director'])
    expect(staff.creatable).not.toContain('buy_admin')
    expect(staff.creatable).toContain('advance')
    expect(staff.routes.buy_other.map((x: any) => x.key)).toEqual(['leader', 'hr_check', 'boss', 'hr_pay'])
    expect((await options('leader')).limits).toMatchObject({ buy_material: M, buy_device: M, buy_other: M })
    const hr = await options('hr_title') // keeps no fund: it is chosen at hr_pay now
    expect(hr.limits).toEqual({ buy_material: 0, buy_device: 0, buy_admin: H, buy_other: 0 })
    expect(hr.creatable).toContain('buy_admin')
    const boss = await options('boss')
    expect(boss.creatable).toContain('buy_admin')
    expect(boss.signer_options).toEqual(['ceo'])
    expect(boss.routes.buy_other.filter((x: any) => !x.skipped).map((x: any) => x.key)).toEqual(['hr_pay'])
    expect((await options('ceo')).signer_options).toEqual(['director'])

    // No HCNS at all: said once, though both hr_check and hr_pay need them.
    await t.db.query("DELETE FROM approval_domain_approvalposition WHERE position = 'hr_buyer'")
    expect((await options('staff')).missing_steps_by_kind.buy_device).toHaveLength(1)
    const blocked = await create('staff', { kind: 'buy_device', amount: 100_000 }, [])
    expect(blocked.status).toBe(400)
    expect(blocked.text.split('Chưa chọn HCNS mua hàng trong Cài đặt.')).toHaveLength(2)
  })

  it('allows hr_buyer creator to complete hr_pay themselves but not hr_check or other steps', async () => {
    const r = await create('hr_buyer', { kind: 'buy_device', amount: 600_000 }, [])
    expect(r.status).toBe(201)
    // hr_check is skipped because creator holds hr_buyer -> goes to boss
    expect(r.json.step_key).toBe('boss')
    expect((await decide('hr_buyer', r.json.uuid, 'approve')).status).toBe(403)
    expect((await decide('boss', r.json.uuid, 'approve')).json.step_key).toBe('hr_pay')
    const done = await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 600_000, fund_uuid: hrFund }, [png()])
    expect(done.status).toBe(200)
    expect(done.json.status).toBe('approved')
  })

  it('blocks missing director/hr_buyer when needed and rejects stand_in on new flows', async () => {
    const rStand = await create('staff', { kind: 'buy_material', amount: 600_000, stand_in: emp.other })
    expect(rStand.status).toBe(400)

    await t.db.query("DELETE FROM approval_domain_approvalposition WHERE position = 'director'")
    expect((await create('staff', { kind: 'buy_material', amount: 600_000 })).status).toBe(400)
    // Within limit (<= 500k) doesn't need director -> succeeds!
    expect((await create('staff', { kind: 'buy_material', amount: 500_000 })).status).toBe(201)

    await t.db.query("DELETE FROM approval_domain_approvalposition WHERE position = 'hr_buyer'")
    expect((await create('staff', { kind: 'buy_material', amount: 500_000 })).status).toBe(400)
  })

  it('validates hr_pay bill, paid_amount, and optimistic version conflict', async () => {
    const r = await create('leader', { kind: 'buy_material', amount: 500_000 })
    const v = r.json.version
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 500_000, fund_uuid: hrFund })).status).toBe(400) // missing bill
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { fund_uuid: hrFund }, [png()])).status).toBe(400) // missing paid_amount
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 500_001, fund_uuid: hrFund }, [png()])).status).toBe(400) // exceeds approved
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 450_000, fund_uuid: hrFund, expected_version: v }, [png()])).status).toBe(200)
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 450_000, fund_uuid: hrFund, expected_version: v }, [png()])).status).toBe(409)
  })

  it('supports return (reject) + resubmit at every step, and refuse with required reason except hr_pay', async () => {
    const r = await create('staff', { kind: 'buy_material', amount: 600_000 })
    // Return at leader and resubmit -> stays at leader
    const rej1 = await decide('leader', r.json.uuid, 'reject', 'Thiếu ảnh rõ')
    expect(rej1.json.status).toBe('rejected')
    await as_('staff')
    const res1 = await t.client.post(`${BASE}/requests/${r.json.uuid}/resubmit/`, ...multipart({ note: 'Đã bổ sung' }, [png()]))
    expect(res1.json.step_key).toBe('leader')
    await decide('leader', r.json.uuid, 'approve')

    // Return at boss and resubmit -> stays at boss
    await decide('boss', r.json.uuid, 'reject', 'Xem lại giá')
    await as_('staff')
    const res2 = await t.client.post(`${BASE}/requests/${r.json.uuid}/resubmit/`, ...multipart({ note: 'Đã sửa giá' }))
    expect(res2.json.step_key).toBe('boss')
    await decide('boss', r.json.uuid, 'approve')

    // hr_pay cannot refuse (AC 12), but can return
    expect((await decide('hr_buyer', r.json.uuid, 'refuse', 'Không chi')).status).toBe(400)
    await decide('hr_buyer', r.json.uuid, 'reject', 'Sai STK')
    await as_('staff')
    const res3 = await t.client.post(`${BASE}/requests/${r.json.uuid}/resubmit/`, ...multipart({ note: 'Đã sửa STK' }))
    expect(res3.json.step_key).toBe('hr_pay')

    // Refuse at leader requires reason and closes permanently
    const r2 = await create('staff', { kind: 'buy_material', amount: 600_000 })
    expect((await decide('leader', r2.json.uuid, 'refuse', '')).status).toBe(400)
    const ref = await decide('leader', r2.json.uuid, 'refuse', 'Không phù hợp')
    expect(ref.json.status).toBe('refused')
    await as_('staff')
    expect((await t.client.post(`${BASE}/requests/${r2.json.uuid}/resubmit/`, ...multipart({ note: 'Xin lại' }))).status).toBe(409)
  })

  it('retires old kinds for new creation while allowing payment linked to approved legacy purchase', async () => {
    for (const oldKind of ['purchase', 'signature', 'other', 'payment']) {
      expect((await create('staff', { kind: oldKind, amount: 100_000, level: 'low' })).status, oldKind).toBe(400)
    }
    const parentId = (await t.db.query<{ uuid: string }>(
      `INSERT INTO approval_domain_officialrequest (created_at, updated_at, uuid, number, kind, content, amount, due_date, level, status, current_step, furthest_step, round, version, paused_minutes, voucher_no, sent_at, step_started_at, requester_id)
       VALUES (now(), now(), gen_random_uuid(), 99, 'purchase', 'Chủ trương cũ', 500000, $2, 'low', 'approved', 5, 5, 1, 1, 0, '', now(), now(), $1) RETURNING uuid`, [emp.staff, due()])).rows[0].uuid
    await t.db.query(
      `INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id)
       VALUES (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'payment_accountant', $1),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'chief_accountant', $1),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'general_accountant', $1),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'purchase_head', $2),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'ceo_assistant', $2),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'treasurer', $2)`, [emp.acc_bo, emp.other])
    const pay = await create('staff', { kind: 'payment', parent: parentId, amount: 400_000, level: 'low' })
    expect(pay.status, pay.text).toBe(201)
  })

  it('tells Sếp duyệt and Kế toán BackOffice about a purchase that skipped the boss step, and keeps others out', async () => {
    const told = async (uuid: string) => (await t.db.query<{ code: string; body: string }>(
      `SELECT e.employee_code AS code, n.body FROM dashboard_domain_notification n JOIN people_domain_employee e ON e.uuid = n.recipient_id
       WHERE n.target_uuid = $1 AND n.title LIKE 'Thông tin %' ORDER BY 1`, [uuid])).rows
    const r = await create('leader', { kind: 'buy_material', amount: 800_000, content: 'Mua domain, email' }, [])
    const infos = await told(r.json.uuid)
    expect(infos.map(x => x.code)).toEqual(['KT01', 'SEP01'])
    expect(infos[0].body).toContain('Mua domain, email')
    expect(infos[0].body).toContain('800.000 ₫')
    // The boss step is not the second one here: found by its key.
    const other = await create('staff', { kind: 'buy_other', amount: 500_000 }, [])
    await decide('leader', other.json.uuid, 'approve')
    expect(await told(other.json.uuid)).toEqual([])
    await decide('hr_buyer', other.json.uuid, 'approve')
    expect((await told(other.json.uuid)).map(x => x.code)).toEqual(['KT01', 'SEP01'])
    // Created by Sếp duyệt: only Kế toán BackOffice. Approved by Sếp duyệt: nobody.
    expect((await told((await create('boss', { kind: 'buy_device', amount: 9_000_000 }, [])).json.uuid)).map(x => x.code)).toEqual(['KT01'])
    const big = await create('leader', { kind: 'buy_material', amount: 2_000_000 }, [])
    await decide('boss', big.json.uuid, 'approve')
    expect(await told(big.json.uuid)).toEqual([])

    for (const [who, status] of [['nolead_staff', 404], ['other', 404], ['boss', 200], ['acc_bo', 200]] as const) {
      await as_(who)
      for (const uuid of [r.json.uuid, other.json.uuid]) expect((await t.client.get(`${BASE}/requests/${uuid}/`)).status, who).toBe(status)
    }
  })

  it('deducts fund on hr_pay (never below 0, ADR-0197), also for buy_admin, and transfers between funds on advance', async () => {
    const bal = async (id: string) => Number((await t.db.query('SELECT amount FROM rewards_domain_fund WHERE uuid = $1', [id])).rows[0].amount)
    const entries = async (id: string) => (await t.db.query<{ kind: string; delta: string; note: string }>(
      'SELECT kind, delta, note FROM rewards_domain_fundentry WHERE fund_id = $1 ORDER BY id DESC', [id])).rows

    // 1. hr_pay deducts paid_amount ; one đồng short -> 400 and nothing changes (ADR-0197)
    const r = await create('leader', { kind: 'buy_material', amount: 500_000, content: 'Mua domain' })
    expect(r.status).toBe(201)
    // fund_choices only visible to active decider at hr_pay (not leader)
    await as_('leader')
    expect((await t.client.get(`${BASE}/requests/${r.json.uuid}/`)).json.fund_choices).toBeUndefined()
    await as_('hr_buyer')
    expect((await t.client.get(`${BASE}/requests/${r.json.uuid}/`)).json.fund_choices).toHaveLength(1)
    // Other person's fund at hr_pay -> 400
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 450_000, fund_uuid: staffFund }, [png()])).status).toBe(400)

    await t.db.query('UPDATE rewards_domain_fund SET amount = 449999 WHERE uuid = $1', [hrFund])
    const short = await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 450_000, fund_uuid: hrFund, expected_version: r.json.version }, [png()])
    expect(short.status).toBe(400); expect(short.json.detail).toBe('Quỹ không đủ số dư.')
    expect(await bal(hrFund)).toBe(449_999); expect(await entries(hrFund)).toHaveLength(0)
    expect((await t.client.get(`${BASE}/requests/${r.json.uuid}/`)).json).toMatchObject({ status: 'in_review', step_key: 'hr_pay' })
    await t.db.query('UPDATE rewards_domain_fund SET amount = 1200000 WHERE uuid = $1', [hrFund])

    const paid = await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 450_000, fund_uuid: hrFund, expected_version: r.json.version }, [png()])
    expect(paid.status).toBe(200)
    expect(paid.json.fund).toEqual({ uuid: hrFund, name: 'Quỹ HCNS' })
    expect(await bal(hrFund)).toBe(750_000)
    expect((await entries(hrFund))[0]).toMatchObject({ kind: 'request_out', delta: -450_000 })
    expect((await entries(hrFund))[0].note).toContain('Mua domain')
    // Resending same hr_pay decision (409) does not add a second ledger row
    const countBeforeDup = (await entries(hrFund)).length
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 450_000, fund_uuid: hrFund, expected_version: r.json.version }, [png()])).status).toBe(409)
    expect((await entries(hrFund))).toHaveLength(countBeforeDup)

    // 2. buy_admin picks its fund at hr_pay like the other purchases: nothing leaves before that, whoever approved it
    expect((await create('hr_buyer', { kind: 'buy_admin', amount: 180_000, fund_uuid: hrFund }, [])).status).toBe(400)
    const adm = await create('hr_buyer', { kind: 'buy_admin', amount: 600_000 }, [])
    expect(adm.status, adm.text).toBe(201)
    expect((await decide('boss', adm.json.uuid, 'approve')).json.step_key).toBe('hr_pay')
    expect(await bal(hrFund)).toBe(750_000)
    await t.db.query("UPDATE rewards_domain_fund SET status = 'paused' WHERE uuid = $1", [hrFund])
    expect((await decide('hr_buyer', adm.json.uuid, 'approve', '', { paid_amount: 580_000, fund_uuid: hrFund }, [png()])).status).toBe(400)
    await t.db.query("UPDATE rewards_domain_fund SET status = 'active' WHERE uuid = $1", [hrFund])
    expect(await bal(hrFund)).toBe(750_000)
    expect((await decide('hr_buyer', adm.json.uuid, 'approve', '', { paid_amount: 580_000, fund_uuid: hrFund }, [png()])).json.status).toBe('approved')
    expect(await bal(hrFund)).toBe(170_000)

    // 3. advance: boss picks source fund != target fund; other's fund (hrFund) -> 400; transfers amount atomically
    const adv = await create('staff', { kind: 'advance', amount: 2_000_000, fund_uuid: staffFund, content: 'Tạm ứng tuần 1' }, [])
    expect(adv.status, adv.text).toBe(201)
    expect((await decide('boss', adv.json.uuid, 'approve', '', { fund_uuid: staffFund })).status).toBe(400) // same fund
    expect((await decide('boss', adv.json.uuid, 'approve', '', { fund_uuid: hrFund })).status).toBe(400) // other's fund
    const advDone = await decide('boss', adv.json.uuid, 'approve', '', { fund_uuid: bossFund })
    expect(advDone.status, advDone.text).toBe(200)
    expect(advDone.json.fund).toEqual({ uuid: staffFund, name: 'Quỹ nhân viên' })
    expect(advDone.json.source_fund).toEqual({ uuid: bossFund, name: 'Quỹ Sếp' })
    expect(await bal(bossFund)).toBe(8_000_000)
    expect(await bal(staffFund)).toBe(2_300_000)
    expect((await entries(bossFund))[0]).toMatchObject({ kind: 'advance_out', delta: -2_000_000 })
    expect((await entries(staffFund))[0]).toMatchObject({ kind: 'advance_in', delta: 2_000_000 })

  })

  it('keeps the advance permissions, and the SQL file runs again without error', async () => {
    // director cannot create advance (403); a user without a usable fund cannot either
    expect((await create('boss', { kind: 'advance', amount: 100_000, fund_uuid: bossFund }, [])).status).toBe(403)
    await as_('leader')
    const opts = (await t.client.get(`${BASE}/form-options/`)).json
    expect(opts.creatable).not.toContain('advance')
    expect(opts.creatable).not.toContain('buy_admin')
    expect((await create('leader', { kind: 'advance', amount: 100_000, fund_uuid: staffFund }, [])).status).toBe(400)

    const sql = readFileSync(join(process.cwd(), 'schema/erp-request-kinds.sql'), 'utf8')
    const stmts = sql.split(/;\s*(?:\r?\n|$)/).map(s => s.trim()).filter(Boolean)
    for (const s of stmts) await t.db.query(s)
    for (const s of stmts) await t.db.query(s)
  })

  it('lists the own request of the HCNS buyer in "Cần tôi xử lý" only at the paying step', async () => {
    const paying = await create('hr_buyer', { kind: 'buy_admin', amount: H })
    expect(paying.json, paying.text).toMatchObject({ step_key: 'hr_pay' })
    const waiting = await create('hr_buyer', { kind: 'buy_material', amount: H })
    expect(waiting.json, waiting.text).toMatchObject({ step_key: 'boss' })
    const todo = (await t.client.get(`${BASE}/requests/?scope=todo`)).json.results.map((r: any) => r.uuid)
    expect(todo).toEqual([paying.json.uuid])
    // Their own work does not count as somebody else's request.
    expect((await t.client.get(`${BASE}/form-options/`)).json).toMatchObject({ todo_count: 1, sees_others: false })
  })

  it('approves legacy payment through lock without touching any fund', async () => {
    const parentId = (await t.db.query<{ uuid: string }>(
      `INSERT INTO approval_domain_officialrequest (created_at, updated_at, uuid, number, kind, content, amount, due_date, level, status, current_step, furthest_step, round, version, paused_minutes, voucher_no, sent_at, step_started_at, requester_id)
       VALUES (now(), now(), gen_random_uuid(), 100, 'purchase', 'Chủ trương cũ', 500000, $2, 'low', 'approved', 5, 5, 1, 1, 0, '', now(), now(), $1) RETURNING uuid`, [emp.staff, due()])).rows[0].uuid
    await t.db.query(
      `INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id)
       VALUES (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'payment_accountant', $1),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'chief_accountant', $1),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'general_accountant', $1),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'purchase_head', $2),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'ceo_assistant', $2),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'treasurer', $2)`, [emp.acc_bo, emp.other])
    const beforeCount = Number((await t.db.query<{ n: number }>('SELECT count(*)::int AS n FROM rewards_domain_fundentry')).rows[0].n)
    const pay = await create('staff', { kind: 'payment', parent: parentId, amount: 400_000, level: 'low' })
    expect(pay.status, pay.text).toBe(201)
    const id = pay.json.uuid
    for (const [who, extra] of [
      ['leader', {}], ['other', {}], ['acc_bo', {}], ['acc_bo', {}], ['acc_bo', {}],
      ['other', {}], ['ceo', {}], ['other', { voucher_no: 'PC-1' }], ['acc_bo', { confirm_lock: true }],
    ] as [string, Record<string, unknown>][]) {
      const res = await decide(who, id, 'approve', '', extra)
      expect(res.status, `${who}: ${res.text}`).toBe(200)
    }
    const afterCount = Number((await t.db.query<{ n: number }>('SELECT count(*)::int AS n FROM rewards_domain_fundentry')).rows[0].n)
    expect(afterCount).toBe(beforeCount)
  })
})
