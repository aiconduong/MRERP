// ADR-0205 / ADR-0206 / ADR-0203: request kinds, routes and limits by creator, already paid, the chosen signer, hr_pay and funds.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localDate } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import * as services from './services.js'
import { emit_reminders_now } from './tasks.js'
import { register } from './urls.js'

const BASE = '/api/v1/approvals'
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])
const TEA = '7ea00000-0000-4000-8000-000000000001' // Quỹ trà sữa, seeded by the schema
/** Every call is another file: the same bill is refused on a second request (ADR-0208). */
let bills = 0
const png = (name = 'bill.png') => ({ name, data: Buffer.concat([PNG, Buffer.from(String(++bills))]), type: 'image/png' })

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

describe('Request kinds and limits (ADR-0205 / ADR-0206)', () => {
  let t: TestApp, media: string, alpha: string, bo: string, noLead: string
  let hrFund: string, bossFund: string, staffFund: string, matFund: string, otherFund: string
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}

  const as_ = (who: string) => t.client.login(uid[who])
  const day = (offset: number) => localDate(new Date(Date.now() + offset * 86_400_000))
  const due = () => day(2)
  const create = async (who: string, fields: Record<string, unknown>, files = [png()]) => {
    await as_(who)
    return t.client.post(`${BASE}/requests/`, ...multipart({ due_date: due(), content: 'Test yêu cầu', ...(String(fields.kind).startsWith('buy_') ? { recipient: emp[who], beneficiary: 'company', has_vat: false } : {}), ...fields }, files))
  }
  const decide = async (who: string, uuid: string, decision: string, note = '', extra: Record<string, unknown> = {}, files: { name: string; data: Buffer; type: string }[] = []) => {
    await as_(who)
    if (files.length || extra.paid_amount != null) {
      return t.client.post(`${BASE}/requests/${uuid}/decide/`, ...multipart({ decision, note, ...extra }, files))
    }
    return t.client.post(`${BASE}/requests/${uuid}/decide/`, { decision, note, ...extra })
  }
  const DECIDER: Record<string, string> = { leader: 'leader', hr_check: 'hr_buyer', boss: 'boss' }
  /** ADR-0203: what this creator has to send for this kind. */
  const chosenFund = (who: string, kind: string) => (who === 'boss' || who === 'ceo' || (kind === 'buy_other' && who.startsWith('hr_')) ? { fund_uuid: otherFund } : {})
  /** Approves a purchase to its end and returns the steps somebody really decided. */
  const walk = async (first: any): Promise<string[]> => {
    const steps: string[] = []
    let item = first
    while (item.status === 'in_review') {
      steps.push(item.step_key)
      const pays = item.step_key === 'hr_pay', picks = item.kind === 'buy_other' && item.step_key === 'hr_check'
      const who = pays ? Object.keys(emp).find(k => emp[k] === item.actors[0].uuid)! : DECIDER[item.step_key]
      const res = await decide(who, item.uuid, 'approve', '', pays ? { paid_amount: item.amount } : picks ? { fund_uuid: otherFund } : {}, pays ? [png()] : [])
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
    await make('keeper_m', 'GQ01', { team: bo }) // keep a fund, hold no position
    await make('keeper_o', 'GQ02', { team: bo })
    await makeLeader(t.db, alpha, emp.leader)

    for (const [who, pos] of [['boss', 'director'], ['hr_buyer', 'hr_buyer']] as const) {
      await t.db.query(
        `INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id)
         VALUES (clock_timestamp(), clock_timestamp(), gen_random_uuid(), $1, $2)`,
        [pos, emp[who]],
      )
    }
    const mkFund = async (name: string, keeperId: string, amount: number, role = '') => (await t.db.query<{ uuid: string }>(
      `INSERT INTO rewards_domain_fund (uuid, created_at, updated_at, name, amount, note, photo, keeper_id, status, role, scope)
       VALUES (gen_random_uuid(), now(), now(), $1, $2, '', 'gift', $3, 'active', $4, 'requests') RETURNING uuid`,
      [name, amount, keeperId, role],
    )).rows[0].uuid
    hrFund = await mkFund('Quỹ HCNS', emp.hr_buyer, 100_000_000, 'admin')
    bossFund = await mkFund('Quỹ Sếp', emp.boss, 10_000_000, 'root')
    staffFund = await mkFund('Quỹ nhân viên', emp.staff, 300_000)
    matFund = await mkFund('Quỹ nguyên liệu', emp.keeper_m, 100_000_000, 'material')
    otherFund = await mkFund('Quỹ khác', emp.keeper_o, 100_000_000)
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
    // The CEO as Sếp duyệt, whatever the amount (ADR 20261225-yeu-cau-ceo-va-truong-nhom).
    ['ceo', 'buy_material', 20 * M, ['hr_pay']],
    ['ceo', 'buy_device', 20 * M, ['hr_pay']],
    ['ceo', 'buy_other', 20 * M, ['hr_pay']],
    ['ceo', 'buy_admin', 20 * M, ['hr_pay']],
  ]
  it.each(['staff', 'leader', 'hr_title', 'boss', 'nolead_staff', 'ceo'])('routes every purchase of %s by kind and amount', async who => {
    for (const [, kind, amount, steps] of ROUTES.filter(x => x[0] === who)) {
      const made = await create(who, { kind, amount, ...chosenFund(who, kind) }, [])
      expect(made.status, `${kind} ${amount}: ${made.text}`).toBe(201)
      expect(await walk(made.json), `${who} ${kind} ${amount}`).toEqual(steps)
    }
  }, 60_000)

  it('says why a step was skipped, and refuses everyone who is not the approver of the step', async () => {
    const skips = async (who: string, kind: string, amount: number) =>
      (await create(who, { kind, amount, ...chosenFund(who, kind) }, [])).json.decisions.filter((d: any) => d.action === 'skip').map((d: any) => d.note)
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

    // Đồ dùng hành chính: HCNS and Sếp duyệt and the CEO only. An account that is locked creates nothing.
    for (const who of ['staff', 'leader']) expect((await create(who, { kind: 'buy_admin', amount: 100_000 }, [])).status, who).toBe(403)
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
      expect(r.json.step_labels.at(-1)).toBe(`${kind === 'buy_device' ? 'HCNS' : 'Người giữ quỹ'} trả lại tiền, up bill`)
      expect(r.json.files.map((f: any) => f.is_bill)).toEqual([true])
      const row = (await t.db.query('SELECT already_paid, signer FROM approval_domain_officialrequest WHERE uuid = $1', [r.json.uuid])).rows[0]
      expect(row).toEqual({ already_paid: true, signer: null })
    }
    // Not paid yet: no file needed, a day in the past is refused, each kind keeps its own last label.
    const plain = await create('staff', { kind: 'buy_material', amount: 200_000, already_paid: 'false' }, [])
    expect(plain.json.already_paid).toBe(false)
    expect(plain.json.step_labels.at(-1)).toBe('Người giữ quỹ chuyển khoản, up bill')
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

  it('a purchase needs its recipient, beneficiary and VAT, and keeps what was sent (ADR-0207)', async () => {
    const buy = (extra: Record<string, unknown> = {}) => create('staff', { kind: 'buy_material', amount: 200_000, beneficiary: alpha, has_vat: 'true', recipient: emp.other, ...extra }, [])
    const row = async (uuid: string) => (await t.db.query(
      'SELECT recipient_id, beneficiary_team_id, beneficiary_company, has_vat FROM approval_domain_officialrequest WHERE uuid = $1', [uuid])).rows[0]

    // A Team, somebody else as recipient, with VAT.
    const team = await buy()
    expect(team.status, team.text).toBe(201)
    expect(team.json).toMatchObject({ recipient: { uuid: emp.other, code: 'NV03' }, beneficiary_name: 'Alpha', has_vat: true })
    expect(await row(team.json.uuid)).toEqual({ recipient_id: emp.other, beneficiary_team_id: alpha, beneficiary_company: false, has_vat: true })
    const audited = (await t.db.query("SELECT changes FROM people_domain_auditevent WHERE action = 'approval.request.created' AND target_uuid = $1", [team.json.uuid])).rows[0].changes
    expect(audited).toMatchObject({ recipient_uuid: emp.other, beneficiary_team_uuid: alpha, beneficiary_company: false, has_vat: true })
    // The whole company, the creator as recipient, "no VAT" kept as false and not as missing; already paid or not.
    for (const [paid, files] of [['false', []], ['true', [png()]]] as const) {
      const own = await create('staff', { kind: 'buy_device', amount: 200_000, already_paid: paid, due_date: day(0), recipient: emp.staff, beneficiary: 'company', has_vat: 'false' }, [...files])
      expect(own.status, own.text).toBe(201)
      expect(own.json).toMatchObject({ recipient: { uuid: emp.staff }, beneficiary_name: 'Toàn công ty', has_vat: false })
      expect(await row(own.json.uuid)).toEqual({ recipient_id: emp.staff, beneficiary_team_id: null, beneficiary_company: true, has_vat: false })
    }

    const refused = async (extra: Record<string, unknown>, field: string, message: string) => {
      const r = await buy(extra)
      expect(r.status, r.text).toBe(400)
      expect(Object.keys(r.json.errors)).toEqual([field])
      expect(r.text).toContain(message)
    }
    for (const missing of [undefined, '']) {
      await refused({ recipient: missing }, 'recipient', 'Chọn người nhận.')
      await refused({ beneficiary: missing }, 'beneficiary', 'Chọn Team thụ hưởng.')
      await refused({ has_vat: missing }, 'has_vat', 'Chọn có VAT hay không.')
    }
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.nolead_staff])
    await refused({ recipient: emp.nolead_staff }, 'recipient', 'Người nhận không còn làm việc.')
    const closed = await makeTeam(t.db, { code: 'CLOSED', name: 'Closed', active: false })
    for (const beneficiary of [closed, 'rác', "x' OR 1=1", emp.staff]) await refused({ beneficiary }, 'beneficiary', 'Team không còn dùng được.')
    await refused({ has_vat: 'có' }, 'has_vat', '')

    // A closed Team stays readable on a request made before.
    await t.db.query('UPDATE people_domain_team SET is_active = false WHERE uuid = $1', [alpha])
    await as_('staff')
    expect((await t.client.get(`${BASE}/requests/${team.json.uuid}/`)).json.beneficiary_name).toBe('Alpha')
    expect((await t.client.get(`${BASE}/form-options/`)).json.teams).toEqual([{ uuid: bo, name: 'BackOffice' }, { uuid: noLead, name: 'NoLead' }])
  })

  it('the other kinds have no recipient, beneficiary or VAT (ADR-0207)', async () => {
    for (const base of [{ kind: 'proposal', signer: 'ceo' }, { kind: 'advance', amount: 100_000, fund_uuid: staffFund }]) {
      for (const [field, value] of [['recipient', emp.staff], ['beneficiary', 'company'], ['has_vat', 'false']]) {
        const r = await create('staff', { ...base, [field]: value }, [])
        expect(r.status, r.text).toBe(400)
        expect(Object.keys(r.json.errors)).toEqual([field])
        expect(r.text).toContain('Loại yêu cầu này không có trường này.')
      }
      const blank = await create('staff', { ...base, recipient: '', beneficiary: '', has_vat: '' }, [])
      expect(blank.status, blank.text).toBe(201)
      expect(blank.json).toMatchObject({ recipient: null, beneficiary_name: null, has_vat: null })
    }
    await as_('staff')
    const nulls = await t.client.post(`${BASE}/requests/`, { kind: 'proposal', signer: 'ceo', due_date: due(), content: 'x', recipient: null, beneficiary: null, has_vat: null })
    expect(nulls.status, nulls.text).toBe(201)
  })

  it('sent back and sent again, a purchase keeps its three fields; one without them still runs (ADR-0207)', async () => {
    const r = await create('staff', { kind: 'buy_material', amount: 200_000, recipient: emp.other, beneficiary: alpha, has_vat: 'true' }, [])
    expect((await decide('leader', r.json.uuid, 'reject', 'Sửa lại')).json.status).toBe('rejected')
    await as_('staff')
    const again = await t.client.post(`${BASE}/requests/${r.json.uuid}/resubmit/`, ...multipart({ note: 'Đã sửa', content: 'Mới', recipient: emp.staff, beneficiary: 'company', has_vat: 'false' }))
    expect(again.status, again.text).toBe(200)
    expect(again.json).toMatchObject({ status: 'in_review', recipient: { uuid: emp.other }, beneficiary_name: 'Alpha', has_vat: true })

    await t.db.query('UPDATE approval_domain_officialrequest SET recipient_id = NULL, beneficiary_team_id = NULL, has_vat = NULL WHERE uuid = $1', [r.json.uuid])
    await as_('leader')
    const old = (await t.client.get(`${BASE}/requests/${r.json.uuid}/`)).json
    expect(old).toMatchObject({ recipient: null, beneficiary_name: null, has_vat: null })
    expect((await walk(old)).at(-1)).toBe('hr_pay')
  })

  it('erp-request-beneficiary.sql runs again without a change (ADR-0207)', async () => {
    const r = await create('staff', { kind: 'buy_material', amount: 200_000 }, [])
    const sql = readFileSync(join(process.cwd(), 'schema/erp-request-beneficiary.sql'), 'utf8')
    for (const stmt of sql.split(/;\s*(?:\r?\n|$)/).map(x => x.trim()).filter(Boolean)) await t.db.query(stmt)
    await as_('staff')
    expect((await t.client.get(`${BASE}/requests/${r.json.uuid}/`)).json).toMatchObject({ beneficiary_name: 'Toàn công ty', has_vat: false })
  })

  it('form options: limits, signers and creatable kinds of each creator', async () => {
    const options = async (who: string) => { await as_(who); return (await t.client.get(`${BASE}/form-options/`)).json }
    const staff = await options('staff')
    expect(staff.limits).toEqual({ buy_material: H, buy_device: H, buy_admin: H, buy_other: H })
    expect(staff.signer_options).toEqual(['ceo', 'director'])
    expect(staff).toMatchObject({ me: { uuid: emp.staff, code: 'NV01' }, team_uuid: alpha })
    expect(staff.creatable).not.toContain('buy_admin')
    expect(staff.creatable).toContain('advance')
    expect(staff.routes.buy_other.map((x: any) => x.key)).toEqual(['leader', 'hr_check', 'boss', 'hr_pay'])
    expect((await options('leader')).limits).toMatchObject({ buy_material: M, buy_device: M, buy_other: M })
    const hr = await options('hr_title') // keeps no fund
    expect(hr.limits).toEqual({ buy_material: 0, buy_device: 0, buy_admin: H, buy_other: 0 })
    expect(hr.creatable).toContain('buy_admin')
    const boss = await options('boss')
    expect(boss.creatable).toContain('buy_admin')
    expect(boss.signer_options).toEqual(['ceo'])
    expect(boss.routes.buy_other.filter((x: any) => !x.skipped).map((x: any) => x.key)).toEqual(['hr_pay'])
    expect(await options('ceo')).toMatchObject({ me: { uuid: emp.ceo }, team_uuid: null })
    const ceo = await options('ceo')
    expect(ceo.signer_options).toEqual(['director'])
    expect(ceo.creatable).toContain('buy_admin')
    for (const kind of ['buy_material', 'buy_device', 'buy_admin', 'buy_other']) expect(ceo.routes[kind].filter((x: any) => !x.skipped).map((x: any) => x.key), kind).toEqual(['hr_pay'])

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
    const done = await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 600_000 }, [png()])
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
    expect((await create('staff', { kind: 'buy_device', amount: 500_000 })).status).toBe(400)
    expect((await create('staff', { kind: 'buy_other', amount: 500_000 })).status).toBe(400) // hr_check
    expect((await create('staff', { kind: 'buy_material', amount: 500_000 })).status).toBe(201) // paid by the keeper of the fund
  })

  it('validates hr_pay bill, paid_amount, and optimistic version conflict', async () => {
    const r = await create('leader', { kind: 'buy_material', amount: 500_000 })
    const v = r.json.version
    expect((await decide('keeper_m', r.json.uuid, 'approve', '', { paid_amount: 500_000 })).status).toBe(400) // missing bill
    expect((await decide('keeper_m', r.json.uuid, 'approve', '', {}, [png()])).status).toBe(400) // missing paid_amount
    expect((await decide('keeper_m', r.json.uuid, 'approve', '', { paid_amount: 500_001 }, [png()])).status).toBe(400) // another amount, no reason
    expect((await decide('keeper_m', r.json.uuid, 'approve', '', { paid_amount: 500_000, expected_version: v }, [png()])).status).toBe(200)
    expect((await decide('keeper_m', r.json.uuid, 'approve', '', { paid_amount: 500_000, expected_version: v }, [png()])).status).toBe(409)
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
    expect((await decide('keeper_m', r.json.uuid, 'refuse', 'Không chi')).status).toBe(400)
    await decide('keeper_m', r.json.uuid, 'reject', 'Sai STK')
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
    await decide('hr_buyer', other.json.uuid, 'approve', '', { fund_uuid: otherFund })
    expect((await told(other.json.uuid)).map(x => x.code)).toEqual(['KT01', 'SEP01'])
    // Created by Sếp duyệt: only Kế toán BackOffice. Approved by Sếp duyệt: nobody.
    expect((await told((await create('boss', { kind: 'buy_device', amount: 9_000_000, fund_uuid: otherFund }, [])).json.uuid)).map(x => x.code)).toEqual(['KT01'])
    const big = await create('leader', { kind: 'buy_material', amount: 2_000_000 }, [])
    await decide('boss', big.json.uuid, 'approve')
    expect(await told(big.json.uuid)).toEqual([])

    for (const [who, status] of [['nolead_staff', 404], ['other', 404], ['boss', 200], ['acc_bo', 200]] as const) {
      await as_(who)
      for (const uuid of [r.json.uuid, other.json.uuid]) expect((await t.client.get(`${BASE}/requests/${uuid}/`)).status, who).toBe(status)
    }
  })

  // ---------------------------------------------------------------- ADR 20261225-yeu-cau-ceo-va-truong-nhom
  const skipped = (item: any) => item.decisions.filter((d: any) => d.action === 'skip').map((d: any) => d.note)
  const told_info = async (uuid: string) => (await t.db.query<{ code: string }>(
    `SELECT e.employee_code AS code FROM dashboard_domain_notification n JOIN people_domain_employee e ON e.uuid = n.recipient_id
      WHERE n.target_uuid = $1 AND n.title LIKE 'Thông tin %' ORDER BY 1`, [uuid])).rows.map(x => x.code)

  it('says "CEO tự tạo." on a purchase of the CEO, tells Sếp duyệt too, and gives the CEO nothing else', async () => {
    const r = await create('ceo', { kind: 'buy_other', amount: 50 * M, fund_uuid: otherFund }, [])
    expect(skipped(r.json)).toEqual(['CEO tự tạo.', 'CEO tự tạo.', 'CEO tự tạo.'])
    expect(await told_info(r.json.uuid)).toEqual(['KT01', 'SEP01'])
    expect((await decide('ceo', r.json.uuid, 'approve', '', { paid_amount: 50 * M }, [png()])).status, 'does not pay').toBe(403)
    const staff = await create('staff', { kind: 'buy_material', amount: H + 1 }, []); await decide('leader', staff.json.uuid, 'approve')
    expect((await decide('ceo', staff.json.uuid, 'approve')).status, 'does not take the boss step').toBe(403)

    // The CEO who also is Sếp duyệt: as before, only Kế toán is told.
    await t.db.query("UPDATE approval_domain_approvalposition SET employee_id = $1 WHERE position = 'director'", [emp.ceo])
    const both = await create('ceo', { kind: 'buy_admin', amount: M, fund_uuid: hrFund }, [])
    expect(skipped(both.json)).toEqual(['Sếp duyệt tự tạo.']); expect(await told_info(both.json.uuid)).toEqual(['KT01'])
  })

  it('leaves a Thiết bị the CEO sent under the old rule to the HCNS buyer', async () => {
    const r = await create('staff', { kind: 'buy_device', amount: 100_000 }, [])
    await t.db.query('UPDATE approval_domain_officialrequest SET requester_id = $2, requester_team_id = NULL WHERE uuid = $1', [r.json.uuid, emp.ceo])
    const at_pay = (await decide('hr_buyer', r.json.uuid, 'approve')).json
    expect(at_pay.step_key).toBe('hr_pay'); expect(at_pay.actors.map((a: any) => a.uuid)).toEqual([emp.hr_buyer])
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 100_000 }, [png()])).json.status).toBe('approved')
  })

  it('a Trưởng nhóm has the limit of staff for their own purchase and still takes the Leader step of the Team', async () => {
    await t.db.query("UPDATE people_domain_employee SET rank = 'captain', team_id = $2 WHERE uuid = $1", [emp.other, noLead])
    await as_('other'); const options = (await t.client.get(`${BASE}/form-options/`)).json
    expect(options.limits).toMatchObject({ buy_material: H, buy_device: H, buy_other: H }); expect(options.creatable).not.toContain('buy_admin')
    const at = async (who: string, kind: string, amount: number) => { const r = await create(who, { kind, amount }, []); expect(r.status, r.text).toBe(201); return r.json }
    expect(await at('other', 'buy_material', H)).toMatchObject({ step_key: 'hr_pay' })
    expect(await at('other', 'buy_material', H + 1)).toMatchObject({ step_key: 'boss' })
    for (const kind of ['buy_device', 'buy_other']) for (const [amount, next] of [[H, 'hr_pay'], [H + 1, 'boss']] as const) {
      const r = await at('other', kind, amount); expect(r.step_key, kind).toBe('hr_check')
      expect((await decide('hr_buyer', r.uuid, 'approve', '', kind === 'buy_other' ? { fund_uuid: otherFund } : {})).json.step_key, `${kind} ${amount}`).toBe(next)
    }
    // Staff of that Team: the Trưởng nhóm approves, and the limit is that of staff.
    for (const [amount, next] of [[H, 'hr_pay'], [H + 1, 'boss']] as const) {
      const r = await at('nolead_staff', 'buy_material', amount); expect(r.step_key).toBe('leader')
      expect((await decide('other', r.uuid, 'approve')).json.step_key, String(amount)).toBe(next)
    }
    // A real Leader keeps 1.000.000, also with the rank of Trưởng nhóm.
    await t.db.query("UPDATE people_domain_employee SET rank = 'captain' WHERE uuid = $1", [emp.leader])
    expect(await at('leader', 'buy_material', M)).toMatchObject({ step_key: 'hr_pay' }); expect(await at('leader', 'buy_material', M + 1)).toMatchObject({ step_key: 'boss' })
    // HCNS comes first.
    await t.db.query("UPDATE people_domain_employee SET job_title = 'HCNS' WHERE uuid = $1", [emp.other])
    expect(await at('other', 'buy_material', 1)).toMatchObject({ step_key: 'boss' }); expect(await at('other', 'buy_admin', H)).toMatchObject({ step_key: 'hr_pay' })
  }, 60_000)

  // ---------------------------------------------------------------- ADR-0203: one fund per kind, paid by its keeper
  const bal = async (id: string) => Number((await t.db.query('SELECT amount FROM rewards_domain_fund WHERE uuid = $1', [id])).rows[0].amount)
  const entries = async (id: string) => (await t.db.query<{ kind: string; delta: string; note: string }>(
    'SELECT kind, delta, note FROM rewards_domain_fundentry WHERE fund_id = $1 ORDER BY id DESC', [id])).rows
  const fundOf = async (uuid: string) => (await t.db.query('SELECT fund_id FROM approval_domain_officialrequest WHERE uuid = $1', [uuid])).rows[0].fund_id
  const get = async (who: string, uuid: string) => { await as_(who); return t.client.get(`${BASE}/requests/${uuid}/`) }
  const setFund = (id: string, sql: string) => t.db.query(`UPDATE rewards_domain_fund SET ${sql} WHERE uuid = $1`, [id])
  const pay = (who: string, uuid: string, paid_amount: number, extra: Record<string, unknown> = {}) => decide(who, uuid, 'approve', '', { paid_amount, ...extra }, [png()])

  it('takes each purchase from its own fund and lets only that payer pay', async () => {
    const all = { material: matFund, admin: hrFund, root: bossFund, other: otherFund }
    // Creator, kind, fund sent at creation, fund_id right after creation, fund paid from, payer.
    const rows: [string, string, string | null, string | null, string, string][] = [
      ['staff', 'buy_material', null, matFund, matFund, 'keeper_m'],
      ['leader', 'buy_material', null, matFund, matFund, 'keeper_m'],
      ['hr_title', 'buy_material', null, matFund, matFund, 'keeper_m'],
      ['hr_title', 'buy_admin', null, hrFund, hrFund, 'hr_buyer'],
      ['staff', 'buy_device', null, bossFund, bossFund, 'hr_buyer'],
      ['hr_title', 'buy_device', null, bossFund, bossFund, 'hr_buyer'],
      ['staff', 'buy_other', null, null, otherFund, 'keeper_o'],
      ['leader', 'buy_other', null, null, otherFund, 'keeper_o'],
      ['hr_title', 'buy_other', otherFund, otherFund, otherFund, 'keeper_o'],
      ['boss', 'buy_material', otherFund, otherFund, otherFund, 'keeper_o'],
      ['boss', 'buy_admin', matFund, matFund, matFund, 'keeper_m'],
      ['boss', 'buy_device', matFund, matFund, matFund, 'keeper_m'],
      ['boss', 'buy_other', bossFund, bossFund, bossFund, 'boss'],
      ['ceo', 'buy_material', otherFund, otherFund, otherFund, 'keeper_o'],
      ['ceo', 'buy_admin', matFund, matFund, matFund, 'keeper_m'],
      ['ceo', 'buy_device', matFund, matFund, matFund, 'keeper_m'],
      ['ceo', 'buy_other', bossFund, bossFund, bossFund, 'boss'],
    ]
    for (const [who, kind, sent, atCreate, paidFrom, payer] of rows) {
      const label = `${who} ${kind}`
      const made = await create(who, { kind, amount: 100_000, ...(sent ? { fund_uuid: sent } : {}) }, [])
      expect(made.status, `${label}: ${made.text}`).toBe(201)
      expect(await fundOf(made.json.uuid), label).toBe(atCreate)
      let item = made.json
      while (item.step_key !== 'hr_pay') {
        const step = await decide(DECIDER[item.step_key], item.uuid, 'approve', '', item.kind === 'buy_other' && item.step_key === 'hr_check' ? { fund_uuid: otherFund } : {})
        expect(step.status, `${label} ${item.step_key}: ${step.text}`).toBe(200); item = step.json
      }
      expect(item.actors.map((a: any) => a.uuid), label).toEqual([emp[payer]])
      for (const not of ['keeper_m', 'keeper_o', 'hr_buyer', 'boss', 'other', 'ceo'].filter(x => x !== payer)) {
        expect([403, 404], `${label} by ${not}`).toContain((await pay(not, item.uuid, 100_000)).status)
      }
      const before = Object.fromEntries(await Promise.all(Object.values(all).map(async f => [f, await bal(f)])))
      const done = await pay(payer, item.uuid, 100_000)
      expect(done.json.status, `${label}: ${done.text}`).toBe('approved')
      for (const f of Object.values(all)) expect(await bal(f) - before[f], `${label} ${f === paidFrom}`).toBe(f === paidFrom ? -100_000 : 0)
    }
  }, 60_000)

  it('refuses to create a purchase whose fund is not ready, and only that kind', async () => {
    const TEXT = { material: 'Chưa có quỹ nguyên liệu dùng được. Báo Sếp duyệt.', admin: 'Chưa có quỹ hành chính dùng được. Báo Sếp duyệt.', root: 'Chưa có quỹ gốc dùng được. Báo Sếp duyệt.' }
    const KINDS = { buy_material: ['material', matFund], buy_admin: ['admin', hrFund], buy_device: ['root', bossFund] } as const
    const check = async (broken: string, why: string) => {
      await as_('hr_title')
      const opts = (await t.client.get(`${BASE}/form-options/`)).json
      for (const [kind, [role]] of Object.entries(KINDS)) {
        const r = await create('hr_title', { kind, amount: 100_000 }, [])
        const bad = kind === broken
        expect(r.status, `${why}: ${kind} ${r.text}`).toBe(bad ? 400 : 201)
        if (bad) expect(r.json.errors.route, why).toEqual([TEXT[role]])
        expect(opts.missing_by_kind[kind], `${why}: ${kind}`).toEqual(bad ? [TEXT[role]] : [])
      }
      expect(opts.missing_by_kind.buy_other).toEqual([])
      expect((await create('staff', { kind: 'buy_other', amount: 100_000 }, [])).status, why).toBe(201)
    }
    for (const [kind, [role, fund]] of Object.entries(KINDS)) {
      await setFund(fund, "role = ''"); await check(kind, 'no fund with the role'); await setFund(fund, `role = '${role}'`)
      await setFund(fund, "status = 'paused'"); await check(kind, 'paused'); await setFund(fund, "status = 'active'")
    }
    const keeper = async (fund: string, who: string | null) => t.db.query('UPDATE rewards_domain_fund SET keeper_id = $2 WHERE uuid = $1', [fund, who && emp[who]])
    await keeper(matFund, null); await check('buy_material', 'no keeper'); await keeper(matFund, 'keeper_m')
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [uid.keeper_m]); await check('buy_material', 'keeper locked')
    await t.db.query('UPDATE auth_user SET is_active = true WHERE id = $1', [uid.keeper_m])
    await keeper(bossFund, null); await check('', 'the root fund needs no keeper')

    // Nobody is Sếp duyệt: the text must not send people to them, and it is said once.
    await t.db.query("DELETE FROM approval_domain_approvalposition WHERE position = 'director'")
    for (const [kind, [role, fund]] of Object.entries(KINDS)) {
      await setFund(fund, "role = ''")
      const r = await create('hr_title', { kind, amount: 100_000 }, [])
      expect(r.status, kind).toBe(400)
      expect(r.json.errors.route, kind).toEqual(['Chưa chọn Sếp duyệt trong Cài đặt.'])
      expect((await t.client.get(`${BASE}/form-options/`)).json.missing_by_kind[kind], kind).toEqual(['Chưa chọn Sếp duyệt trong Cài đặt.'])
      await setFund(fund, `role = '${role}'`)
    }
  }, 60_000)

  it('lets only the right people choose a fund, from the right funds, without telling them the money left', async () => {
    const names = (list: any[]) => list.map(f => f.name).sort()
    const options = async (who: string) => { await as_(who); return (await t.client.get(`${BASE}/form-options/`)).json.create_fund_choices }
    for (const who of ['staff', 'leader']) expect(await options(who), who).toEqual({})
    const hr = await options('hr_title')
    expect(Object.keys(hr)).toEqual(['buy_other'])
    expect(names(hr.buy_other)).toEqual(['Quỹ HCNS', 'Quỹ khác', 'Quỹ nguyên liệu', 'Quỹ nhân viên'])
    expect(hr.buy_other.find((f: any) => f.uuid === otherFund)).toEqual({ uuid: otherFund, name: 'Quỹ khác', amount: 100_000_000 }) // HCNS of BackOffice sees funds
    const boss = await options('boss')
    expect(Object.keys(boss).sort()).toEqual(['buy_admin', 'buy_device', 'buy_material', 'buy_other'])
    expect(names(boss.buy_device)).toContain('Quỹ Sếp')
    const ceo = await options('ceo')
    expect(Object.keys(ceo).sort()).toEqual(Object.keys(boss).sort()); expect(names(ceo.buy_other)).toEqual(names(boss.buy_other))

    // At creation: not where the fund is fixed or chosen later; required and checked where the creator chooses.
    const made = (who: string, kind: string, fund_uuid?: string) => create(who, { kind, amount: 100_000, ...(fund_uuid ? { fund_uuid } : {}) }, []).then(r => r.status)
    for (const [who, kind] of [['staff', 'buy_material'], ['staff', 'buy_other'], ['leader', 'buy_device'], ['hr_title', 'buy_admin']]) expect(await made(who, kind, otherFund), `${who} ${kind}`).toBe(400)
    for (const [who, kind] of [['hr_title', 'buy_other'], ['boss', 'buy_material'], ['boss', 'buy_device'], ['ceo', 'buy_material'], ['ceo', 'buy_device']]) expect(await made(who, kind), `${who} ${kind}`).toBe(400)
    expect(await made('hr_title', 'buy_other', bossFund), 'HCNS and the root fund').toBe(400)
    expect(await made('boss', 'buy_other', bossFund), 'Sếp duyệt and the root fund').toBe(201)

    // At hr_check. The HCNS buyer here is outside the people who see funds: only the money of the fund they keep.
    await t.db.query("UPDATE people_domain_employee SET job_title = '' WHERE uuid = $1", [emp.hr_buyer])
    const r = await create('staff', { kind: 'buy_other', amount: 600_000 }, [])
    expect((await decide('leader', r.json.uuid, 'approve', '', { fund_uuid: otherFund })).status, 'not the Leader').toBe(400)
    await decide('leader', r.json.uuid, 'approve')
    expect((await get('staff', r.json.uuid)).json.fund_choices).toBeUndefined()
    const choices = (await get('hr_buyer', r.json.uuid)).json.fund_choices
    expect(names(choices)).toEqual(['Quỹ HCNS', 'Quỹ khác', 'Quỹ nguyên liệu', 'Quỹ nhân viên'])
    for (const f of choices) expect(f.amount, f.name).toBe(f.uuid === hrFund ? 100_000_000 : null)
    await setFund(staffFund, "status = 'closed'")
    for (const fund_uuid of [undefined, bossFund, staffFund, '00000000-0000-4000-8000-000000000000']) {
      expect((await decide('hr_buyer', r.json.uuid, 'approve', '', fund_uuid ? { fund_uuid } : {})).status, String(fund_uuid)).toBe(400)
    }
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { fund_uuid: matFund })).json).toMatchObject({ step_key: 'boss', fund: { uuid: matFund } })
  })

  it('chooses the fund of Khoản khác again when hr_check decides again', async () => {
    const r = await create('staff', { kind: 'buy_other', amount: 100_000 }, [])
    await decide('leader', r.json.uuid, 'approve')
    await decide('hr_buyer', r.json.uuid, 'reject', 'Thiếu ảnh')
    expect(await fundOf(r.json.uuid)).toBeNull()
    await t.db.query('UPDATE approval_domain_officialrequest SET fund_id = $2 WHERE uuid = $1', [r.json.uuid, matFund]) // an earlier choice
    await as_('staff')
    expect((await t.client.post(`${BASE}/requests/${r.json.uuid}/resubmit/`, ...multipart({ note: 'Đã bổ sung' }))).json.step_key).toBe('hr_check')
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { fund_uuid: otherFund })).json.fund.uuid).toBe(otherFund)
  })

  it('pays only from the fund of the request: never another, never below 0, once', async () => {
    const r = await create('leader', { kind: 'buy_material', amount: 450_000, content: 'Mua domain' })
    const id = r.json.uuid
    expect((await get('keeper_m', id)).json.fund_choices).toBeUndefined()
    expect((await pay('keeper_m', id, 450_000, { fund_uuid: matFund })).status, 'fund_uuid is not taken here').toBe(400)
    await setFund(matFund, "status = 'paused'")
    expect((await pay('keeper_m', id, 450_000)).status, 'paused').toBe(400)
    await setFund(matFund, "status = 'active', amount = 449999")
    const short = await pay('keeper_m', id, 450_000)
    expect(short.status).toBe(400); expect(short.json.detail).toBe('Quỹ không đủ số dư.')
    expect(await bal(matFund)).toBe(449_999); expect(await entries(matFund)).toHaveLength(0)
    expect((await get('keeper_m', id)).json).toMatchObject({ status: 'in_review', step_key: 'hr_pay', files: [expect.anything()] })

    await setFund(matFund, "amount = 1200000, role = ''") // the role moves on; the request keeps its fund
    const v = r.json.version
    const paid = await pay('keeper_m', id, 450_000, { expected_version: v })
    expect(paid.status, paid.text).toBe(200); expect(paid.json.fund).toEqual({ uuid: matFund, name: 'Quỹ nguyên liệu', amount: 750_000, root: false })
    // The balance is told only to those who see the fund in the Quỹ tab.
    for (const who of ['ceo', 'boss']) expect((await get(who, id)).json.fund?.amount, who).toBe(750_000)
    expect((await get('leader', id)).json.fund).toEqual({ uuid: matFund, name: 'Quỹ nguyên liệu', amount: null, root: false })
    expect(await bal(matFund)).toBe(750_000)
    expect(await entries(matFund)).toEqual([{ kind: 'request_out', delta: -450_000, note: expect.stringContaining('Mua domain') }])
    expect((await pay('keeper_m', id, 450_000, { expected_version: v })).status).toBe(409)
    expect(await entries(matFund)).toHaveLength(1)

    // A purchase from before ADR-0203 has no fund.
    const old = await create('hr_buyer', { kind: 'buy_device', amount: 100_000 }, [])
    await decide('boss', old.json.uuid, 'approve')
    await t.db.query('UPDATE approval_domain_officialrequest SET fund_id = NULL WHERE uuid = $1', [old.json.uuid])
    const none = await pay('hr_buyer', old.json.uuid, 100_000)
    expect(none.status).toBe(400); expect(none.json.detail).toBe('Đơn chưa có quỹ chi.')
  })

  it('shows a keeper without any position what waits for them, and nobody else\'s', async () => {
    const list = async (who: string, scope = '') => { await as_(who); return (await t.client.get(`${BASE}/requests/${scope}`)).json.results.map((x: any) => x.uuid) }
    const r = await create('staff', { kind: 'buy_material', amount: 100_000 })
    const id = r.json.uuid, file = r.json.files[0].download_url
    expect((await get('keeper_m', id)).status, 'not reached yet').toBe(404)
    await decide('leader', id, 'approve')
    expect(await list('keeper_m', '?scope=todo')).toEqual([id]); expect(await list('keeper_m')).toEqual([id])
    expect((await t.client.get(`${BASE}/form-options/`)).json).toMatchObject({ todo_count: 1, sees_others: true })
    expect((await get('keeper_m', id)).json).toMatchObject({ can_decide: true, step_label: 'Người giữ quỹ chuyển khoản, up bill' })
    expect((await t.client.get(file)).status).toBe(200)
    const told = (await t.db.query('SELECT title FROM dashboard_domain_notification WHERE target_uuid = $1 AND recipient_id = $2', [id, emp.keeper_m])).rows.map((n: any) => n.title)
    expect(told.some((x: string) => x.includes('chờ bạn: Người giữ quỹ chuyển khoản'))).toBe(true)

    for (const who of ['keeper_o', 'hr_buyer']) { // keepers of other funds
      expect(await list(who, '?scope=todo'), who).toEqual([]); expect(await list(who), who).toEqual([])
      expect((await get(who, id)).status, who).toBe(404); expect((await t.client.get(file)).status, who).toBe(404)
    }
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [uid.keeper_m])
    expect([401, 403]).toContain((await pay('keeper_m', id, 100_000)).status)
    await t.db.query('UPDATE auth_user SET is_active = true WHERE id = $1', [uid.keeper_m])
    expect((await pay('keeper_m', id, 100_000)).json.status).toBe('approved')
    expect((await get('keeper_m', id)).status, 'after paying').toBe(200); expect((await t.client.get(file)).status).toBe(200)

    // Another keeper takes over while a request waits.
    const next = await create('leader', { kind: 'buy_material', amount: 100_000 })
    await t.db.query('UPDATE rewards_domain_fund SET keeper_id = $2 WHERE uuid = $1', [matFund, emp.keeper_o])
    expect((await pay('keeper_m', next.json.uuid, 100_000)).status).toBe(404)
    expect((await pay('keeper_o', next.json.uuid, 100_000)).json.status).toBe('approved')
  })

  it('takes a tạm ứng from any fund of Yêu cầu in use but the receiving one', async () => {
    await setFund(hrFund, 'amount = 1999999')
    const adv = await create('staff', { kind: 'advance', amount: 2_000_000, fund_uuid: staffFund, content: 'Tạm ứng tuần 1' }, [])
    expect(adv.status, adv.text).toBe(201)
    const id = adv.json.uuid
    const choices = (await get('boss', id)).json.fund_choices
    expect(choices.map((f: any) => f.uuid).sort()).toEqual([matFund, hrFund, bossFund, otherFund].sort())
    expect(choices.every((f: any) => typeof f.amount === 'number')).toBe(true)
    expect((await decide('boss', id, 'approve')).status).toBe(400)
    expect((await decide('boss', id, 'approve', '', { fund_uuid: staffFund })).status, 'same fund').toBe(400)
    const short = await decide('boss', id, 'approve', '', { fund_uuid: hrFund })
    expect(short.status).toBe(400); expect(short.json.detail).toBe('Quỹ không đủ số dư.')
    expect([await bal(hrFund), await bal(staffFund)]).toEqual([1_999_999, 300_000])
    await setFund(otherFund, "status = 'paused'")
    expect((await decide('boss', id, 'approve', '', { fund_uuid: otherFund })).status, 'paused').toBe(400)
    await t.db.query('UPDATE rewards_domain_fund SET keeper_id = $2 WHERE uuid = $1', [staffFund, emp.leader])
    expect((await decide('boss', id, 'approve', '', { fund_uuid: matFund })).status, 'the receiver lost the fund').toBe(400)
    await t.db.query('UPDATE rewards_domain_fund SET keeper_id = $2 WHERE uuid = $1', [staffFund, emp.staff])

    const done = await decide('boss', id, 'approve', '', { fund_uuid: matFund }) // kept by somebody else
    expect(done.status, done.text).toBe(200)
    expect(done.json.fund).toEqual({ uuid: staffFund, name: 'Quỹ nhân viên', amount: 2_300_000, root: false }); expect(done.json.source_fund).toEqual({ uuid: matFund, name: 'Quỹ nguyên liệu' })
    expect([await bal(matFund), await bal(staffFund)]).toEqual([98_000_000, 2_300_000])
    expect((await entries(matFund))[0]).toMatchObject({ kind: 'advance_out', delta: -2_000_000 })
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

  // ---------------------------------------------------------------- ADR-0208: a paid amount that differs, and a bill used twice
  const PENDING = 'Đơn đang chờ Sếp duyệt xử bill lệch.'
  const LABEL = 'Chờ Sếp duyệt xử bill lệch'
  const post = async (who: string, uuid: string, path: string, fields: Record<string, unknown> = {}, files: ReturnType<typeof png>[] = []) => {
    await as_(who); return t.client.post(`${BASE}/requests/${uuid}/${path}/`, ...multipart(fields, files))
  }
  const titles = async (who: string, uuid: string) => (await t.db.query(
    'SELECT title, body FROM dashboard_domain_notification WHERE target_uuid = $1 AND recipient_id = $2 ORDER BY created_at', [uuid, emp[who]])).rows as any[]
  const todo = async (who: string) => { await as_(who); return (await t.client.get(`${BASE}/requests/?scope=todo`)).json.results.map((x: any) => x.uuid) }
  const audits = async (uuid: string, action: string) => (await t.db.query(
    'SELECT changes FROM people_domain_auditevent WHERE action = $1 AND target_uuid = $2', [`approval.request.${action}`, uuid])).rows.map((x: any) => x.changes)
  const waiting = async (amount = 500_000, who = 'leader') => (await create(who, { kind: 'buy_material', amount, ...chosenFund(who, 'buy_material') }, [])).json

  it.each([[520_000, 20_000], [450_000, -50_000]])('a paid amount of %i instead of 500000 waits for Sếp duyệt, who accepts it', async (paid, difference) => {
    const { uuid: id, version } = await waiting(), before = await bal(matFund)
    const bare = await pay('keeper_m', id, paid)
    expect(bare.status).toBe(400); expect(bare.json.errors).toEqual({ mismatch_reason: ['Ghi lý do lệch số.'] })
    expect((await decide('keeper_m', id, 'approve', '', { paid_amount: paid, mismatch_reason: 'Giá đổi' })).status, 'the bill').toBe(400)
    expect((await pay('keeper_m', id, paid, { mismatch_reason: 'x'.repeat(501) })).status).toBe(400)
    expect((await pay('keeper_m', id, 500_000, { mismatch_reason: 'Giá đổi' })).json.errors, 'not when equal').toHaveProperty('mismatch_reason')

    const sent = await pay('keeper_m', id, paid, { mismatch_reason: ' Giá đổi ' })
    expect(sent.status, sent.text).toBe(200)
    expect(sent.json).toMatchObject({
      status: 'in_review', step_key: 'hr_pay', step_label: LABEL, version: version + 1, paid_amount: paid, can_decide: false, my_decision: null,
      mismatch: { pending: true, reason: 'Giá đổi', difference, by: { uuid: emp.keeper_m } }, blocked_by_other_step: false,
    })
    expect(sent.json.step_labels.at(-1)).toBe(LABEL)
    expect(sent.json.actors.map((a: any) => a.uuid)).toEqual([emp.boss])
    expect(await audits(id, 'mismatch')).toEqual([expect.objectContaining({ amount: 500_000, paid_amount: paid, reason: 'Giá đổi' })])
    expect([await bal(matFund), await entries(matFund)]).toEqual([before, []])

    // Only Sếp duyệt has it to do. The payer still sees it, and pays nothing twice.
    expect([await todo('boss'), await todo('keeper_m')]).toEqual([[id], []])
    expect((await titles('boss', id)).at(-1).title).toContain('chờ bạn xử bill lệch')
    expect((await get('keeper_m', id)).json).toMatchObject({ can_decide: false, can_return: false })
    const twice = await pay('keeper_m', id, 500_000); expect(twice.status).toBe(409); expect(twice.json.detail).toBe(PENDING)
    for (const [who, status] of [['leader', 403], ['ceo', 403], ['hr_buyer', 404], ['other', 404]] as const) expect((await decide(who, id, 'approve')).status, who).toBe(status)
    // The creator cannot cancel it now.
    expect((await get('leader', id)).json.can_cancel).toBe(false)
    const cancel = await post('leader', id, 'cancel'); expect(cancel.status).toBe(409); expect(cancel.json.detail).toBe(PENDING)

    const seen = (await get('boss', id)).json
    expect(seen).toMatchObject({ can_decide: true, can_return: true, can_refuse: false, my_decision: null })
    expect((await decide('boss', id, 'refuse', 'Không')).status).toBe(400)
    expect((await decide('boss', id, 'approve', '', { paid_amount: 500_000 })).status).toBe(400)
    expect((await decide('boss', id, 'approve', '', {}, [png()])).status).toBe(400)
    const done = await decide('boss', id, 'approve')
    expect(done.status, done.text).toBe(200)
    expect(done.json).toMatchObject({ status: 'approved', paid_amount: paid, step_label: 'Người giữ quỹ chuyển khoản, up bill', mismatch: { pending: false, reason: 'Giá đổi', difference, by: { uuid: emp.keeper_m } } })
    expect(done.json.decisions.at(-1)).toMatchObject({ action: 'approve', actor: { uuid: emp.boss } })
    expect(await bal(matFund)).toBe(before - paid)
    expect((await t.db.query('SELECT delta::int AS delta, actor_id FROM rewards_domain_fundentry WHERE request_id = $1', [id])).rows).toEqual([{ delta: -paid, actor_id: emp.keeper_m }])
    expect((await decide('boss', id, 'approve')).status).toBe(409)
    expect(await entries(matFund)).toHaveLength(1)
    expect((await get('keeper_m', id)).status, 'what they paid').toBe(200)
  })

  it('Sếp duyệt sends a differing amount back to the payer, more than once', async () => {
    const { uuid: id } = await waiting(), bill = png()
    for (const paid of [600_000, 550_000]) {
      const sent = await decide('keeper_m', id, 'approve', '', { paid_amount: paid, mismatch_reason: `Chi ${paid}` }, [bill]) // the same bill again on the same request
      expect(sent.status, sent.text).toBe(200)
      expect((await decide('boss', id, 'reject')).status, 'a note').toBe(400)
      const back = await decide('boss', id, 'reject', 'Sai số')
      expect(back.json, back.text).toMatchObject({ status: 'in_review', step_key: 'hr_pay', round: 1, paid_amount: null, mismatch: null, step_label: 'Người giữ quỹ chuyển khoản, up bill', can_decide: false })
      expect(back.json.actors.map((a: any) => a.uuid)).toEqual([emp.keeper_m])
      expect(await todo('keeper_m')).toEqual([id])
    }
    expect((await get('keeper_m', id)).json.mismatch_return_note).toBe('Sai số')
    expect((await titles('keeper_m', id)).filter(n => n.title.includes('bị trả lại bill lệch') && n.body.includes('Sai số'))).toHaveLength(2)
    expect(await audits(id, 'mismatch_returned')).toHaveLength(2)
    expect(await titles('leader', id), 'not the creator').toEqual([])
    expect(await entries(matFund)).toEqual([])
    expect((await pay('keeper_m', id, 510_000, { mismatch_reason: 'Phí chuyển' })).json.mismatch_return_note, 'sent again').toBeNull()
    expect((await decide('boss', id, 'approve')).json).toMatchObject({ status: 'approved', paid_amount: 510_000 })
    expect((await entries(matFund)).map(e => Number(e.delta))).toEqual([-510_000])

    // After a return the right amount goes through at once.
    const { uuid: next } = await waiting()
    await pay('keeper_m', next, 510_000, { mismatch_reason: 'Nhầm' }); await decide('boss', next, 'reject', 'Sai số')
    expect((await pay('keeper_m', next, 500_000)).json).toMatchObject({ status: 'approved', mismatch: null, mismatch_return_note: null })

    // The payer sends the request back to its creator: the old note does not come back with it.
    const { uuid: third } = await waiting()
    await pay('keeper_m', third, 510_000, { mismatch_reason: 'Nhầm' }); expect((await decide('boss', third, 'reject', 'Sai số')).json.mismatch_return_note).toBe('Sai số')
    expect((await decide('keeper_m', third, 'reject', 'Thiếu STK')).json).toMatchObject({ status: 'rejected', mismatch_return_note: null })
    expect((await post('leader', third, 'resubmit', { note: 'Đã thêm' })).json).toMatchObject({ step_key: 'hr_pay', mismatch_return_note: null })
  })

  it('a differing amount when Sếp duyệt created it, paid it, or is not set', async () => {
    const own = await waiting(500_000, 'boss')
    expect((await pay('keeper_o', own.uuid, 510_000, { mismatch_reason: 'Phí' })).json.mismatch.pending).toBe(true)
    expect(await todo('boss')).toEqual([own.uuid])
    expect((await decide('boss', own.uuid, 'approve')).json.status).toBe('approved')

    // Sếp duyệt keeps the fund: the reason is still asked, then it is done.
    await t.db.query('UPDATE rewards_domain_fund SET keeper_id = $2 WHERE uuid = $1', [matFund, emp.boss])
    const { uuid: kept } = await waiting()
    expect((await pay('boss', kept, 510_000)).json.errors).toHaveProperty('mismatch_reason')
    expect((await pay('boss', kept, 510_000, { mismatch_reason: 'Phí' })).json).toMatchObject({ status: 'approved', mismatch: { pending: false, difference: 10_000, by: { uuid: emp.boss } } })
    expect((await audits(kept, 'approved_step')).at(-1)).toMatchObject({ mismatch: true, paid_amount: 510_000 })

    await t.db.query('UPDATE rewards_domain_fund SET keeper_id = $2 WHERE uuid = $1', [matFund, emp.keeper_m])
    await t.db.query("DELETE FROM approval_domain_approvalposition WHERE position = 'director'")
    const { uuid: nobody } = await waiting()
    const refused = await pay('keeper_m', nobody, 510_000, { mismatch_reason: 'Phí' })
    expect(refused.status).toBe(400); expect(refused.json.detail).toBe('Chưa chọn Sếp duyệt trong Cài đặt.')
    expect((await pay('keeper_m', nobody, 500_000)).json.status).toBe('approved')
  })

  it('reminds Sếp duyệt of every differing amount that waits, under its own label', async () => {
    const { uuid: id } = await waiting()
    const remind = async () => {
      await t.db.query("UPDATE approval_domain_officialrequest SET step_started_at = now() - interval '14 days' WHERE uuid = $1", [id])
      await t.run(() => emit_reminders_now())
      return (await titles('boss', id)).filter(n => n.title.startsWith('Nhắc duyệt') && n.body.includes(LABEL)).length
    }
    await pay('keeper_m', id, 510_000, { mismatch_reason: 'Phí' })
    expect(await remind()).toBe(1); expect(await remind(), 'same stretch').toBe(1)
    await decide('boss', id, 'reject', 'Sai số'); await pay('keeper_m', id, 520_000, { mismatch_reason: 'Phí' })
    expect(await remind()).toBe(2)
  })

  it('refuses a bill already used on another request, at creation, at resubmit and at hr_pay', async () => {
    const files = async () => Number((await t.db.query('SELECT count(*)::int AS n FROM approval_domain_requestfile')).rows[0].n)
    const onDisk = () => readdirSync(media, { recursive: true, withFileTypes: true }).filter(x => x.isFile()).length
    const paid = (who: string, bill: ReturnType<typeof png>) => create(who, { kind: 'buy_material', amount: 100_000, already_paid: 'true', due_date: day(0) }, [bill])
    const bill = png(), first = (await paid('staff', bill)).json
    const TEXT = `Ảnh bill này đã dùng ở yêu cầu ${first.code}.`
    const target = await waiting(100_000), mine = (await paid('staff', png())).json
    await decide('leader', mine.uuid, 'reject', 'Thiếu bill')
    const before = [await files(), onDisk()]
    const blocked = async () => {
      for (const [where, r] of [
        ['create', await paid('leader', { ...bill, name: 'khac.png' })],
        ['hr_pay', await decide('keeper_m', target.uuid, 'approve', '', { paid_amount: 100_000 }, [png(), bill])],
        ['hr_pay, differing', await decide('keeper_m', target.uuid, 'approve', '', { paid_amount: 90_000, mismatch_reason: 'Giảm giá' }, [bill])],
        ['resubmit', await post('staff', mine.uuid, 'resubmit', { note: 'Bổ sung' }, [bill])],
      ] as const) {
        expect(r.status, `${where}: ${r.text}`).toBe(400); expect(r.json.errors, where).toEqual({ files: [TEXT] })
      }
      expect([await files(), onDisk()], 'nothing left behind').toEqual(before)
    }
    await blocked()
    // Sent back: still held, and its own request may send it again, as a bill.
    await decide('leader', first.uuid, 'reject', 'Mờ'); await blocked()
    const again = await post('staff', first.uuid, 'resubmit', { note: 'Gửi lại' }, [bill])
    expect(again.json.files.map((f: any) => f.is_bill), again.text).toEqual([true, true])
    // A file that is no bill is not compared.
    expect((await create('staff', { kind: 'proposal', signer: 'ceo' }, [bill])).status).toBe(201)

    // Cancelled or refused: the bill is free again, and then held by the next one.
    expect((await post('staff', first.uuid, 'cancel')).json.status).toBe('cancelled')
    const second = await paid('staff', bill); expect(second.status, second.text).toBe(201)
    expect((await decide('leader', second.json.uuid, 'refuse', 'Không')).json.status).toBe('refused')
    expect((await decide('keeper_m', target.uuid, 'approve', '', { paid_amount: 100_000 }, [bill])).json.status).toBe('approved')
    expect((await paid('staff', bill)).json.errors).toEqual({ files: [`Ảnh bill này đã dùng ở yêu cầu ${target.code}.`] })
  })

  it('erp-request-mismatch.sql runs again without a change (ADR-0208)', async () => {
    const { uuid: id } = await waiting()
    await pay('keeper_m', id, 510_000, { mismatch_reason: 'Phí' })
    const sql = readFileSync(join(process.cwd(), 'schema/erp-request-mismatch.sql'), 'utf8')
    for (const stmt of sql.split(/;\s*(?:\r?\n|$)/).map(x => x.trim()).filter(Boolean)) await t.db.query(stmt)
    expect((await get('boss', id)).json.mismatch).toMatchObject({ pending: true, reason: 'Phí' })
  })
})
