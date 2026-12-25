// ADR-0169 / ADR-0186 / ADR-0202: funds of Đổi thưởng. BackOffice HR, Leader and accountants plus the CEO see them, a keeper
// sees their own, and only the "Sếp duyệt" (director) changes them.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { atomic, makePassword } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { register as approvalRegister } from '../approval_domain/urls.js'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { type TestApp, erpTestApp, makeEmployee, makeUser } from '../platform/testing.js'
import { type FundEntryKind, post_fund_entry } from './fund_ledger.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

const REWARDS = '/api/v1/rewards/funds/', REQUESTS = '/api/v1/approvals/funds/'
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d0b6a80000000049454e44ae426082', 'hex')
type File = { name: string; data: Buffer; type: string }
function form(fields: Record<string, string>, file?: File) {
  const b = 'BoUnDaRyfunds', parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  if (file) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`), file.data, Buffer.from('\r\n'))
  parts.push(Buffer.from(`--${b}--\r\n`))
  return [Buffer.concat(parts), { 'content-type': `multipart/form-data; boundary=${b}` }] as const
}
const PNG_FILE: File = { name: 'anh.png', data: PNG, type: 'image/png' }
const NEW = { name: 'Quỹ sinh nhật', note: 'Bánh kem', photo: 'gift' }

describe('Funds (ADR-0169)', () => {
  let t: TestApp, media: string
  /** The side under test: Đổi thưởng, unless the case is about a role, which only a fund of Yêu cầu has. */
  let F = REWARDS
  const uid: Record<string, number> = {}
  const set = (code: string, sql: string, ...args: unknown[]) => t.db.query(`UPDATE people_domain_employee SET ${sql} WHERE employee_code = '${code}'`, args)
  const login = (name: string) => t.client.login(uid[`${name}.demo`])
  const list = async () => (await t.client.get(F)).json as any[]
  let keeper: string
  const post = (fields: Record<string, string> = {}, file?: File) => t.client.post(F, ...form({ ...NEW, keeper_uuid: keeper, ...fields }, file))
  const patch = (row: any, fields: Record<string, string>, file?: File) => t.client.patch(`${F}${row.uuid}/`, ...form({ ...NEW, updated_at: row.updated_at, ...fields }, file))
  const uuidOf = async (code: string) => (await t.db.query('SELECT uuid FROM people_domain_employee WHERE employee_code = $1', [code])).rows[0].uuid as string
  const get = async (uuid: string) => (await list()).find(f => f.uuid === uuid)
  const entries = async (uuid: string) => (await t.client.get(`${F}${uuid}/entries/`)).json.entries as any[]
  const transfer = (from_uuid: string, to_uuid: string, amount: number) => t.client.post(`${F}transfer/`, { from_uuid, to_uuid, amount, note: 'Phân bổ' })
  const adjust = (uuid: string, delta: number, note = 'Kiểm quỹ', file = PNG_FILE) => t.client.post(`${F}${uuid}/adjust/`, ...form({ delta: String(delta), note }, file))
  /** A new fund holding `amount`, put in by Điều chỉnh. Needs the director signed in. */
  const funded = async (amount: number, fields: Record<string, string> = {}) => {
    const r = await adjust((await post(fields)).json.uuid, amount); expect(r.status, r.text).toBe(200); return r.json
  }
  const request = async (number: number, status: string, fund: string | null) => (await t.db.query<{ uuid: string }>(
    `INSERT INTO approval_domain_officialrequest (created_at, updated_at, uuid, number, kind, "group", content, amount, status, current_step, furthest_step, round, version, paused_minutes, voucher_no, sent_at, step_started_at, requester_id, fund_id)
     VALUES (now(), now(), gen_random_uuid(), $1, 'payment_approval', 'office', 'Chi test', 1000, $2, 0, 0, 1, 0, 0, '', now(), now(), $3, $4) RETURNING uuid`, [number, status, keeper, fund])).rows[0].uuid
  const files = (dir = 'funds') => { try { return readdirSync(join(media, dir)) } catch { return [] } }

  beforeEach(async () => {
    F = REWARDS
    media = mkdtempSync(join(tmpdir(), 'fund-media-'))
    t = await erpTestApp([register, approvalRegister], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
    for (const u of (await t.db.query<{ id: number; username: string }>('SELECT id, username FROM auth_user')).rows) uid[u.username] = u.id
    const team = (await t.db.query(`INSERT INTO people_domain_team (created_at, updated_at, uuid, code, name, is_active, department_id, ads_unit_split)
      VALUES (now(), now(), gen_random_uuid(), 'BACKOFFICE', 'BackOffice', true, NULL, false) RETURNING uuid`)).rows[0].uuid
    keeper = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'HRA01'")).rows[0].uuid
    await set('HRA01', "team_id = $1, job_title = 'HCNS'", team)
    await set('STF01', "team_id = $1, job_title = 'Kế toán'", team)
    uid['boss.demo'] = await makeUser(t.db, { username: 'boss.demo', groups: ['People Staff'] })
    const boss = await makeEmployee(t.db, { code: 'BOSS01', userId: uid['boss.demo'], name: 'Sếp mẫu' })
    await t.db.query(`INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id)
      VALUES (now(), now(), gen_random_uuid(), 'director', $1)`, [boss])
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))
  const backoffice = async () => (await t.db.query("SELECT uuid FROM people_domain_team WHERE code = 'BACKOFFICE'")).rows[0].uuid

  it('starts with the milk tea fund at 0đ', async () => {
    await login('hr')
    expect(await list()).toMatchObject([{ name: 'Quỹ trà sữa', amount: 0, photo: 'milk-tea', photo_url: null, updated_by_name: '' }])
  })

  it('lets HR, accountants and the Leader of BackOffice and the CEO in, and tells the screen so', async () => {
    const leader = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'LDR01'")).rows[0].uuid
    for (const who of ['hr', 'staff', 'ceo']) {
      await login(who)
      expect((await t.client.get(F)).status, who).toBe(200)
      expect((await t.client.get('/api/v1/rewards/wallet/')).json.sees_funds, who).toBe(true)
    }
    await login('leader')
    expect((await t.client.get(F)).status, 'Leader of another Team').toBe(403)
    await t.db.query('UPDATE people_domain_teamleadership SET team_id = $1 WHERE leader_id = $2', [await backoffice(), leader])
    expect((await t.client.get(F)).status, 'Leader of BackOffice').toBe(200)
  })

  it('refuses everyone else on every action', async () => {
    await login('hr'); const [fund] = await list()
    const refused = async (label: string) => {
      expect((await t.client.get('/api/v1/rewards/wallet/')).json?.sees_funds ?? false, label).toBe(false)
      expect((await t.client.get(F)).status, label).toBe(403)
      expect((await post()).status, label).toBe(403)
      expect((await patch(fund, {})).status, label).toBe(403)
      expect((await t.client.delete(`${F}${fund.uuid}/`)).status, label).toBe(403)
      expect((await t.client.get(`${F}${fund.uuid}/photo/`)).status, label).toBe(403)
      expect((await t.client.get(`${F}options/`)).status, label).toBe(403)
    }
    await login('other'); await refused('another Team')
    for (const title of ['Mua hàng', 'Vận hành', 'Sale']) { await set('OTH01', 'team_id = $1, job_title = $2', await backoffice(), title); await refused(`BackOffice ${title}`) }
    const beta = (await t.db.query("SELECT uuid FROM people_domain_team WHERE code <> 'BACKOFFICE' LIMIT 1")).rows[0].uuid
    await set('OTH01', "team_id = $1, job_title = 'Kế toán'", beta); await refused('an accountant outside BackOffice')
    await set('OTH01', "team_id = $1, job_title = 'Kế toán', employment_status = 'terminated'", await backoffice())
    expect((await t.client.get(F)).status).not.toBe(200)
    t.client.logout(); expect((await t.client.get(F)).status).not.toBe(200)
    await login('hr'); expect(await list()).toEqual([fund])
  })

  it('adds, edits and deletes a fund with an audit line each time', async () => {
    await login('boss')
    const made = await post(); expect(made.status, made.text + JSON.stringify(made.json)).toBe(201)
    expect(made.json).toMatchObject({ name: 'Quỹ sinh nhật', amount: 0, note: 'Bánh kem', photo: 'gift', photo_url: null })
    expect(made.json.updated_by_name).not.toBe('')
    const edited = await patch(made.json, { name: 'Quỹ tiệc', note: '' })
    expect(edited.status, edited.text).toBe(200)
    expect(edited.json).toMatchObject({ name: 'Quỹ tiệc', amount: 0, note: '' })
    expect((await patch(made.json, { name: 'Ghi đè' })).status, 'stale copy').toBe(400)
    expect((await t.client.delete(`${F}${made.json.uuid}/`)).status).toBe(204)
    expect((await list()).map(f => f.name)).toEqual(['Quỹ trà sữa'])
    expect((await t.client.delete(`${F}${made.json.uuid}/`)).status).toBe(404)
    expect((await patch(edited.json, {})).status).toBe(404)
    const log = (await t.db.query("SELECT action, changes FROM people_domain_auditevent WHERE action LIKE 'rewards.fund.%' ORDER BY created_at")).rows
    expect(log.map((r: any) => r.action)).toEqual(['rewards.fund.created', 'rewards.fund.updated', 'rewards.fund.deleted'])
    expect((log[1] as any).changes.name).toEqual({ from: 'Quỹ sinh nhật', to: 'Quỹ tiệc' })
  })

  it('checks the fields', async () => {
    await login('boss')
    for (const bad of [{ name: ' ' }, { name: 'x'.repeat(121) }, { amount: '1.5' }, { amount: 'abc' }, { photo: '../../etc/passwd' }, { photo: '' }, { note: 'x'.repeat(1001) }] as Record<string, string>[]) {
      expect((await post({ ...NEW, ...bad })).status, JSON.stringify(bad).slice(0, 60)).toBe(400)
    }
    expect(await list()).toHaveLength(1)
  })

  it('keeps the details of a fund: keeper, budget, period, source, Teams, spending limit and status', async () => {
    await login('boss')
    const opts = (await t.client.get(`${F}options/`)).json
    expect(opts.people.map((p: any) => p.employee_code)).toEqual(expect.arrayContaining(['HRA01', 'STF01']))
    const back = opts.teams.find((x: any) => x.name === 'BackOffice'), other = opts.teams.find((x: any) => x.name !== 'BackOffice')
    const full = { budget: '2000000', max_spend: '500000', period: 'month', source: 'both', status: 'paused', team_uuids: JSON.stringify([back.uuid, other.uuid]) }
    const made = await post(full); expect(made.status, JSON.stringify(made.json)).toBe(201)
    expect(made.json).toMatchObject({ budget: 2000000, max_spend: 500000, period: 'month', source: 'both', status: 'paused', keeper: { uuid: keeper, employee_code: 'HRA01' } })
    expect(made.json.teams.map((x: any) => x.name).sort()).toEqual([back.name, other.name].sort())
    // A page opened before this change sends none of the new fields: nothing may be wiped.
    const old = (await patch(made.json, { name: 'Đổi tên' })).json
    expect(old).toMatchObject({ name: 'Đổi tên', budget: 2000000, status: 'paused', keeper: { uuid: keeper } }); expect(old.teams).toHaveLength(2)
    const cleared = (await patch(old, { budget: '0', max_spend: '0', status: 'active', team_uuids: '[]' })).json
    expect(cleared).toMatchObject({ budget: 0, max_spend: 0, status: 'active', teams: [], period: 'month' })
    const log = (await t.db.query("SELECT changes FROM people_domain_auditevent WHERE action = 'rewards.fund.updated' ORDER BY created_at DESC LIMIT 1")).rows[0] as any
    expect(log.changes.budget).toEqual({ from: 2000000, to: 0 }); expect(log.changes.status).toEqual({ from: 'paused', to: 'active' })
  })

  it('needs a real working keeper and valid choices', async () => {
    await login('boss')
    const none = '00000000-0000-4000-8000-000000000000'
    for (const bad of [{ keeper_uuid: '' }, { keeper_uuid: none }, { keeper_uuid: 'abc' }, { budget: '-1' }, { max_spend: '1000000000000' }, { period: 'week' }, { source: 'x' }, { status: 'x' }, { team_uuids: 'abc' }, { team_uuids: '["abc"]' }, { team_uuids: `["${none}"]` }, { team_uuids: '{}' }] as Record<string, string>[]) {
      expect((await post(bad)).status, JSON.stringify(bad)).toBe(400)
    }
    const [seeded] = await list(); expect(seeded).toMatchObject({ keeper: null, budget: 0, period: '', source: '', status: 'active', teams: [] })
    expect((await patch(seeded, { keeper_uuid: '' })).status).toBe(400)
    const staff = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'OTH01'")).rows[0].uuid
    const mine = (await post({ keeper_uuid: staff })).json
    await set('OTH01', "employment_status = 'terminated'")
    expect((await post({ keeper_uuid: staff })).status, 'left the company').toBe(400)
    expect((await t.client.get(`${F}options/`)).json.people.map((p: any) => p.uuid)).not.toContain(staff)
    expect((await patch(mine, { keeper_uuid: staff })).status, 'the keeper who left stays until someone picks another').toBe(200)
  })

  it('keeps an uploaded photo private, replaces it cleanly and refuses other files', async () => {
    await login('boss')
    const png = { name: 'anh.png', data: PNG, type: 'image/png' }
    const made = (await post({ ...NEW, photo: '' }, png)).json
    expect(made.photo).toBe(''); expect(made.photo_url).toContain(`${F}${made.uuid}/photo/`)
    const got = await t.client.get(made.photo_url); expect(got.status).toBe(200); expect(got.headers['content-type']).toContain('image/png')
    expect(files()).toHaveLength(1)
    const kept = (await patch(made, { photo: '', name: 'Giữ ảnh' })).json
    expect(kept.photo_url).toBe(made.photo_url)
    const swapped = (await patch(kept, { photo: '' }, png)).json
    expect(swapped.photo_url).not.toBe(made.photo_url); expect(files()).toHaveLength(1)
    expect((await patch(swapped, { photo: '' }, { name: 'a.pdf', data: Buffer.from('%PDF-1.4 x'), type: 'application/pdf' })).status).toBe(400)
    expect((await patch(swapped, { photo: '', name: ' ' }, png)).status).toBe(400); expect(files()).toHaveLength(1)
    const back = (await patch(swapped, { photo: 'coffee' })).json
    expect(back).toMatchObject({ photo: 'coffee', photo_url: null }); expect(files()).toHaveLength(0)
    expect((await t.client.get(`${F}${made.uuid}/photo/`)).status).toBe(404)
  })

  it('writes one ledger row per change, keeps a request idempotent, and only the root fund goes below 0 (ADR-0202)', async () => {
    F = REQUESTS
    await login('boss')
    const made = await funded(1_000_000)
    const spend = (delta: number, kind: FundEntryKind = 'request_out', request_id: string | null = null) =>
      t.run(() => atomic(() => post_fund_entry({ fund_uuid: made.uuid, delta, kind, request_id, actor_id: keeper })))
    const reqId = await request(12, 'approved', null)

    await expect(spend(-1_000_001)).rejects.toMatchObject({ status: 400, data: ['Quỹ không đủ số dư.'] })
    expect((await get(made.uuid)).amount).toBe(1_000_000); expect(await entries(made.uuid)).toHaveLength(1)
    expect(await spend(-1_000_000, 'request_out', reqId)).toEqual({ balance_after: 0 })
    expect(await spend(-1_000_000, 'request_out', reqId), 'same request again').toBeNull()
    expect((await entries(made.uuid))[0]).toMatchObject({ delta: -1_000_000, balance_after: 0, kind: 'request_out', request_code: 'YC-0012', evidence_url: null })

    // A late-fine correction is still written, and a fund already below 0 takes money in but gives none out.
    expect(await spend(-80_000, 'late_fines')).toEqual({ balance_after: -80_000 })
    await expect(spend(-1)).rejects.toMatchObject({ status: 400 })
    expect(await spend(30_000)).toEqual({ balance_after: -50_000 })

    expect((await patch(await get(made.uuid), { role: 'root' })).status).toBe(200)
    expect(await spend(-1_000_000)).toEqual({ balance_after: -1_050_000 })
    for (const role of ['', 'material']) {
      const r = await patch(await get(made.uuid), { role }); expect(r.status, role).toBe(400)
      expect(r.json.detail).toBe('Quỹ đang âm nên chưa bỏ được vai trò quỹ gốc.')
    }
    expect((await patch(await get(made.uuid), { name: 'Quỹ gốc', role: 'root' })).status, 'other edits still work').toBe(200)
    expect((await adjust(made.uuid, 1_050_000)).json.amount).toBe(0)
    expect((await patch(await get(made.uuid), { role: '' })).json.role).toBe('')
  })

  it('only the director changes funds; the people who see them are refused every write (ADR-0202)', async () => {
    await login('boss')
    const [tea] = await list(), fund = await funded(500_000, { keeper_uuid: await uuidOf('OTH01') })
    expect(fund).toMatchObject({ role: '', can_edit: true }); expect(tea.can_edit).toBe(true)
    expect((await t.client.get(`${F}options/`)).json.can_edit).toBe(true)
    const evidence = (await entries(fund.uuid))[0].evidence_url
    await t.db.query('UPDATE people_domain_teamleadership SET team_id = $1 WHERE leader_id = $2', [await backoffice(), await uuidOf('LDR01')])
    const writes = () => [
      ['create', post()], ['edit', patch(fund, { name: 'Hack' })], ['delete', t.client.delete(`${F}${tea.uuid}/`)],
      ['transfer', transfer(fund.uuid, tea.uuid, 1)], ['adjust', adjust(fund.uuid, 1)],
    ] as const
    for (const who of ['ceo', 'hr', 'staff', 'leader', 'other']) {
      await login(who)
      const seen = await list()
      expect(seen.map(f => f.uuid), who).toEqual(who === 'other' ? [fund.uuid] : [tea.uuid, fund.uuid])
      expect(seen.every(f => f.can_edit === false), who).toBe(true)
      const options = await t.client.get(`${F}options/`) // a keeper has no use for it
      expect(who === 'other' ? options.status : options.json.can_edit, who).toBe(who === 'other' ? 403 : false)
      expect((await t.client.get(evidence)).status, who).toBe(200)
      for (const [name, sent] of writes()) {
        const r = await sent
        expect(r.status, `${who} ${name}`).toBe(403); expect(r.json.detail, `${who} ${name}`).toBe('Chỉ Sếp duyệt được thay đổi quỹ.')
      }
    }
    // The keeper of one fund, then nobody, then a locked account.
    expect((await t.client.get(`${F}${tea.uuid}/entries/`)).status).toBe(403)
    await login('boss'); expect((await patch(fund, { keeper_uuid: keeper })).status).toBe(200)
    await login('other')
    expect((await t.client.get(evidence)).status).toBe(403)
    for (const [name, sent] of writes()) expect((await sent).status, `outsider ${name}`).toBe(403)
    await set('BOSS01', "employment_status = 'terminated'")
    await login('boss')
    expect((await t.client.get(F)).status, 'locked').toBe(403)
    for (const [name, sent] of writes()) expect((await sent).status, `locked ${name}`).toBe(403)
    await login('ceo')
    expect((await list()).map(f => [f.name, f.amount])).toEqual([['Quỹ trà sữa', 0], [fund.name, 500_000]])
    expect(files('fund-evidence')).toHaveLength(1)
  })

  it('never changes the money left through create or edit', async () => {
    await login('boss')
    for (const amount of ['1', '1500000', '-1']) {
      const r = await post({ amount }); expect(r.status, amount).toBe(400)
      expect(r.json.detail).toBe('Quỹ mới bắt đầu bằng 0. Dùng Chuyển hoặc Điều chỉnh.')
    }
    const made = await post({ amount: '0' }); expect(made.status).toBe(201); expect(made.json.amount).toBe(0)
    expect(await entries(made.json.uuid)).toHaveLength(0)
    const fund = await funded(500_000)
    for (const amount of ['0', '499999', '500001']) {
      const r = await patch(fund, { amount }); expect(r.status, amount).toBe(400)
      expect(r.json.detail).toBe('Số dư chỉ đổi bằng Chuyển hoặc Điều chỉnh.')
    }
    const same = await patch(fund, { amount: '500000', name: 'Tên mới' })
    expect(same.status).toBe(200); expect(same.json).toMatchObject({ amount: 500_000, name: 'Tên mới' })
    expect(await entries(fund.uuid)).toHaveLength(1)
  })

  it('transfers between two funds in one go, or changes nothing', async () => {
    F = REQUESTS
    await login('boss')
    const a = await funded(1_000_000, { name: 'Quỹ A' }), b = (await post({ name: 'Quỹ B' })).json, root = (await post({ name: 'Quỹ gốc', role: 'root' })).json
    const money = async () => [(await get(a.uuid)).amount, (await get(b.uuid)).amount, (await get(root.uuid)).amount]

    const short = await transfer(a.uuid, b.uuid, 1_000_001)
    expect(short.status).toBe(400); expect(short.json.detail).toBe('Quỹ không đủ số dư.')
    const none = '00000000-0000-4000-8000-000000000000'
    for (const [bad, status] of [[{ amount: 0 }, 400], [{ amount: -5 }, 400], [{ amount: 1.5 }, 400], [{ note: ' ' }, 400], [{ note: undefined }, 400], [{ note: 'x'.repeat(301) }, 400],
      [{ to_uuid: a.uuid }, 400], [{ to_uuid: a.uuid.toUpperCase() }, 400], [{ to_uuid: 'abc' }, 400], [{ from_uuid: undefined }, 400], [{ to_uuid: none }, 404]] as [Record<string, unknown>, number][]) {
      expect((await t.client.post(`${F}transfer/`, { from_uuid: a.uuid, to_uuid: b.uuid, amount: 10, note: 'x', ...bad })).status, JSON.stringify(bad).slice(0, 60)).toBe(status)
    }
    const paused = (await patch(b, { name: 'Quỹ B', status: 'paused' })).json
    expect((await transfer(a.uuid, b.uuid, 10)).status, 'to a paused fund').toBe(400)
    expect((await transfer(b.uuid, a.uuid, 10)).status, 'from a paused fund').toBe(400)
    expect((await patch(paused, { name: 'Quỹ B', status: 'active' })).status).toBe(200)
    expect(await money()).toEqual([1_000_000, 0, 0]); expect(await entries(a.uuid)).toHaveLength(1); expect(await entries(b.uuid)).toHaveLength(0)

    const ok = await transfer(a.uuid, b.uuid, 1_000_000)
    expect(ok.status, ok.text).toBe(200); expect(ok.json).toMatchObject({ from: { uuid: a.uuid, amount: 0 }, to: { uuid: b.uuid, amount: 1_000_000 } })
    expect((await entries(a.uuid))[0]).toMatchObject({ delta: -1_000_000, balance_after: 0, kind: 'transfer_out', kind_label: 'Chuyển đi', note: 'Phân bổ', actor_name: 'Sếp mẫu' })
    expect((await entries(b.uuid))[0]).toMatchObject({ delta: 1_000_000, balance_after: 1_000_000, kind: 'transfer_in', kind_label: 'Nhận chuyển', note: 'Phân bổ' })
    expect((await transfer(root.uuid, a.uuid, 3_000_000)).status, 'the root fund may overdraw').toBe(200)
    expect(await money()).toEqual([3_000_000, 1_000_000, -3_000_000])
    const log = (await t.db.query("SELECT changes FROM people_domain_auditevent WHERE action = 'rewards.fund.transferred' ORDER BY created_at")).rows as any[]
    expect(log).toHaveLength(2); expect(log[0].changes).toMatchObject({ from: 'Quỹ A', to: 'Quỹ B', to_uuid: b.uuid, amount: 1_000_000, note: 'Phân bổ' })
  })

  it('adjusts only with a note and a readable file, and keeps the file', async () => {
    await login('boss')
    const fund = (await post()).json, url = `${F}${fund.uuid}/adjust/`
    const pdf = { name: 'phieu.pdf', data: Buffer.from('%PDF-1.4 x'), type: 'application/pdf' }
    for (const [fields, file] of [
      [{ delta: '5', note: '' }, PNG_FILE], [{ delta: '5' }, PNG_FILE], [{ delta: '0', note: 'x' }, PNG_FILE], [{ delta: 'abc', note: 'x' }, PNG_FILE], [{ note: 'x' }, PNG_FILE],
      [{ delta: '5', note: 'x' }, undefined], [{ delta: '-1', note: 'x' }, PNG_FILE],
      [{ delta: '5', note: 'x' }, { name: 'a.txt', data: Buffer.from('chữ'), type: 'text/plain' }],
      [{ delta: '5', note: 'x' }, { name: 'a.png', data: Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]), type: 'image/png' }],
    ] as [Record<string, string>, File | undefined][]) {
      expect((await t.client.post(url, ...form(fields, file))).status, `${JSON.stringify(fields)} ${file?.name}`).toBe(400)
    }
    expect((await get(fund.uuid)).amount).toBe(0); expect(await entries(fund.uuid)).toHaveLength(0); expect(files('fund-evidence')).toHaveLength(0)

    const up = await adjust(fund.uuid, 700_000, 'Nộp tiền mặt', pdf); expect(up.status, up.text).toBe(200); expect(up.json.amount).toBe(700_000)
    expect((await adjust(fund.uuid, -200_000, 'Đếm lại')).json.amount).toBe(500_000)
    const [down, first] = await entries(fund.uuid)
    expect(down).toMatchObject({ delta: -200_000, balance_after: 500_000, kind: 'adjust', kind_label: 'Điều chỉnh', note: 'Đếm lại' })
    const got = await t.client.get(first.evidence_url)
    expect(got.status).toBe(200); expect(got.headers['content-type']).toContain('application/pdf'); expect(got.text).toBe('%PDF-1.4 x')
    const [tea] = await list()
    expect((await t.client.get(`${F}${tea.uuid}/entries/${first.id}/evidence/`)).status, 'through another fund').toBe(404)
    expect((await t.client.get(`${F}${fund.uuid}/entries/99999999999999999999/evidence/`)).status).toBe(404)
    const log = (await t.db.query("SELECT changes FROM people_domain_auditevent WHERE action = 'rewards.fund.adjusted' ORDER BY created_at")).rows as any[]
    expect(log.map(r => r.changes.amount)).toEqual([{ from: 0, to: 700_000 }, { from: 700_000, to: 500_000 }])
  })

  it('gives each role to one fund and refuses to delete a fund in use', async () => {
    F = REQUESTS
    await login('boss')
    const root = (await post({ role: 'root' })).json, other = (await post({ name: 'Quỹ khác' })).json
    expect(root.role).toBe('root'); expect((await patch(root, { name: 'Quỹ gốc' })).json.role, 'left out: kept').toBe('root')
    expect((await post({ role: 'boss' })).status).toBe(400)
    for (const r of [await post({ role: 'root' }), await patch(other, { role: 'root' })]) { expect(r.status).toBe(400); expect(r.json.detail).toBe('Đã có quỹ giữ vai trò này.') }
    expect((await patch(other, { role: 'material' })).status).toBe(200)

    const refused = async (uuid: string, why: string) => {
      const r = await t.client.delete(`${F}${uuid}/`); expect(r.status, why).toBe(400); expect(r.json.detail).toContain(why)
    }
    await refused(root.uuid, 'vai trò')
    expect((await patch(await get(root.uuid), { role: '' })).status).toBe(200)
    expect((await patch(await get(other.uuid), { role: 'root' })).json.role, 'free again').toBe('root')
    expect((await adjust(root.uuid, 5)).status).toBe(200)
    await refused(root.uuid, 'số dư khác 0')
    expect((await adjust(root.uuid, -5)).status).toBe(200)
    const reqId = await request(13, 'in_review', root.uuid)
    await refused(root.uuid, 'yêu cầu đang duyệt')
    await t.db.query("UPDATE approval_domain_officialrequest SET status = 'rejected' WHERE uuid = $1", [reqId]) // may be sent again
    await refused(root.uuid, 'chờ trình lại')
    await t.db.query("UPDATE approval_domain_officialrequest SET status = 'approved' WHERE uuid = $1", [reqId])
    expect((await t.client.delete(`${F}${root.uuid}/`)).status).toBe(204)
  })

  it('runs erp-fund-roles.sql twice without error and keeps the data', async () => {
    F = REQUESTS
    await login('boss'); const root = (await post({ role: 'root' })).json; await adjust(root.uuid, 5)
    const stmts = readFileSync(join(process.cwd(), 'schema/erp-fund-roles.sql'), 'utf8').split(/;\s*(?:\r?\n|$)/).map(s => s.trim()).filter(Boolean)
    for (let i = 0; i < 2; i++) for (const s of stmts) await t.db.query(s)
    expect(await get(root.uuid)).toMatchObject({ role: 'root', amount: 5 }); expect((await entries(root.uuid))[0].evidence_url).toBeTruthy()
  })

  it('runs erp-fund-ledger.sql twice without error and seeds one opening row for existing non-zero funds (AC 1)', async () => {
    const sql = readFileSync(join(process.cwd(), 'schema/erp-fund-ledger.sql'), 'utf8')
    const legacyId = (await t.db.query<{ uuid: string }>(
      `INSERT INTO rewards_domain_fund (uuid, created_at, updated_at, name, amount, note, photo)
       VALUES (gen_random_uuid(), now(), now(), 'Quỹ cũ', 250000, '', 'coffee') RETURNING uuid`)).rows[0].uuid
    const stmts = sql.split(/;\s*(?:\r?\n|$)/).map(s => s.trim()).filter(Boolean)
    for (const s of stmts) await t.db.query(s)
    for (const s of stmts) await t.db.query(s)
    const rows = (await t.db.query<{ kind: string; delta: string; balance_after: string }>(
      'SELECT kind, delta, balance_after FROM rewards_domain_fundentry WHERE fund_id = $1', [legacyId])).rows
    expect(rows).toHaveLength(1)
    expect(Number(rows[0].delta)).toBe(250_000)
    expect(Number(rows[0].balance_after)).toBe(250_000)
    expect(rows[0].kind).toBe('opening')
  })

  it('lets a fund keeper view only their own fund and ledger, and revokes on keeper change (AC 6-8)', async () => {
    await login('boss')
    const oth = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'OTH01'")).rows[0].uuid
    const ldr = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'LDR01'")).rows[0].uuid
    const png = { name: 'anh.png', data: PNG, type: 'image/png' }
    const f1 = (await post({ name: 'Quỹ của OTH', keeper_uuid: oth, photo: '' }, png)).json
    const f2 = (await post({ name: 'Quỹ của HR', keeper_uuid: keeper })).json

    await login('other')
    const w = (await t.client.get('/api/v1/rewards/wallet/')).json
    expect(w.sees_funds).toBe(true)
    expect(w.manages_funds).toBe(false)

    const myFunds = await list()
    expect(myFunds.map(f => f.uuid)).toEqual([f1.uuid])
    expect((await t.client.get(`${F}${f1.uuid}/entries/`)).status).toBe(200)
    expect((await t.client.get(f1.photo_url)).status).toBe(200)

    // Forbidden on other fund and write/admin endpoints
    expect((await t.client.get(`${F}${f2.uuid}/entries/`)).status).toBe(403)
    expect((await post()).status).toBe(403)
    expect((await patch(f1, { name: 'Hack' })).status).toBe(403)
    expect((await t.client.delete(`${F}${f1.uuid}/`)).status).toBe(403)
    expect((await t.client.get(`${F}options/`)).status).toBe(403)
    expect((await t.client.get(`${F}late-fines/`)).status).toBe(403)

    // Non-keeper cannot view entries either
    await login('leader')
    expect((await t.client.get(`${F}${f1.uuid}/entries/`)).status).toBe(403)

    // Change keeper from OTH01 to LDR01 -> OTH01 loses access immediately, LDR01 gains it
    await login('boss')
    const refreshed = (await list()).find(f => f.uuid === f1.uuid)
    expect((await patch(refreshed, { name: 'Quỹ của OTH', keeper_uuid: ldr, amount: String(refreshed.amount), photo: '' })).status).toBe(200)

    await login('other')
    expect((await t.client.get('/api/v1/rewards/wallet/')).json.sees_funds).toBe(false)
    expect((await t.client.get(F)).status).toBe(403)
    expect((await t.client.get(`${F}${f1.uuid}/entries/`)).status).toBe(403)

    await login('leader')
    expect((await t.client.get('/api/v1/rewards/wallet/')).json.sees_funds).toBe(true)
    expect((await list()).map(f => f.uuid)).toEqual([f1.uuid])
    expect((await t.client.get(`${F}${f1.uuid}/entries/`)).status).toBe(200)
  })

  // ---------------------------------------------------------------- ADR 20261225-quy-rieng-cho-yeu-cau
  const at = async <T>(side: string, work: () => Promise<T>): Promise<T> => { const before = F; F = side; try { return await work() } finally { F = before } }
  const run_sql = async (name: string) => {
    for (const s of readFileSync(join(process.cwd(), 'schema', name), 'utf8').split(/;\s*(?:\r?\n|$)/).map(s => s.trim()).filter(Boolean)) await t.db.query(s)
  }

  it('keeps the funds of Đổi thưởng and of Yêu cầu apart: a fund of the other side is a 404 everywhere', async () => {
    await login('boss')
    const png = { name: 'anh.png', data: PNG, type: 'image/png' }
    const gift = await at(REWARDS, () => funded(500_000, { name: 'Quỹ sự kiện' })), buy = await at(REQUESTS, () => funded(700_000, { name: 'Quỹ mua hàng' }))
    const gift2 = await at(REWARDS, async () => (await post({ name: 'Quỹ ảnh', photo: '' }, png)).json), buy2 = await at(REQUESTS, async () => (await post({ name: 'Quỹ ảnh', photo: '' }, png)).json)
    expect(gift2.photo_url).toContain(REWARDS); expect(buy2.photo_url).toContain(REQUESTS)
    expect((await t.client.get(buy2.photo_url)).status).toBe(200)
    for (const [side, own, other, photo] of [[REWARDS, gift, buy, buy2], [REQUESTS, buy, gift, gift2]] as const) {
      F = side
      const mine = await list(); expect(mine.map(f => f.uuid)).toContain(own.uuid); expect(mine.map(f => f.uuid)).not.toContain(other.uuid)
      const [entry] = await entries(own.uuid); expect(entry.evidence_url).toBe(`${side}${own.uuid}/entries/${entry.id}/evidence/`)
      expect((await t.client.get(entry.evidence_url)).status).toBe(200)
      const theirs = await at(side === REWARDS ? REQUESTS : REWARDS, () => entries(other.uuid))
      for (const [what, sent] of [
        ['edit', patch(other, { name: 'Chéo' })], ['delete', t.client.delete(`${F}${other.uuid}/`)], ['adjust', adjust(other.uuid, 1)], ['ledger', t.client.get(`${F}${other.uuid}/entries/`)],
        ['evidence', t.client.get(`${F}${other.uuid}/entries/${theirs[0].id}/evidence/`)], ['photo', t.client.get(`${F}${photo.uuid}/photo/`)],
        ['transfer out', transfer(other.uuid, own.uuid, 1)], ['transfer in', transfer(own.uuid, other.uuid, 1)],
      ] as const) expect((await sent).status, `${side} ${what}`).toBe(404)
      expect(await get(own.uuid)).toMatchObject({ name: own.name, amount: own.amount }); expect(await entries(own.uuid)).toHaveLength(1)
    }
    // The client cannot name the side, and a fund of Đổi thưởng takes no role.
    F = REWARDS
    const made = await post({ name: 'Quỹ thử', scope: 'requests' }); expect(made.status).toBe(201); expect((await get(made.json.uuid)).name).toBe('Quỹ thử')
    for (const r of [await post({ role: 'material' }), await patch(made.json, { role: 'material' })]) expect(r.status).toBe(400)
    expect(files('fund-evidence')).toHaveLength(2)
  })

  it('needs no photo for a fund of Yêu cầu, and an edit without one keeps what it had', async () => {
    F = REQUESTS; await login('boss')
    const bare = (fields: Record<string, string>) => form({ name: 'Quỹ gốc', note: '', keeper_uuid: keeper, ...fields })
    const root = await t.client.post(F, ...bare({ role: 'root' })); expect(root.status, root.text).toBe(201)
    expect(root.json).toMatchObject({ role: 'root', photo: '', photo_url: null })
    const kept = (await post({ name: 'Quỹ cũ' })).json
    const saved = await t.client.patch(`${F}${kept.uuid}/`, ...bare({ name: 'Tên mới', updated_at: kept.updated_at })); expect(saved.status, saved.text).toBe(200)
    expect(saved.json).toMatchObject({ name: 'Tên mới', photo: 'gift' })
    F = REWARDS; expect((await t.client.post(F, ...bare({}))).status).toBe(400)
  })

  it('lets a keeper into the funds of Yêu cầu without VIEW_REWARDS, to their own fund only', async () => {
    F = REQUESTS; await login('boss')
    const oth = await uuidOf('OTH01'), own = await funded(900_000, { keeper_uuid: oth }), other = await funded(5_000_000, { name: 'Quỹ khác' })
    const options = async () => { const { can_view_funds, sees_all_funds } = (await t.client.get('/api/v1/approvals/form-options/')).json; return [can_view_funds, sees_all_funds] }
    expect(await options()).toEqual([true, true])
    await login('leader'); expect(await options()).toEqual([false, false]); expect((await t.client.get(F)).status).toBe(403)
    // Keeping a fund of Yêu cầu opens nothing in Đổi thưởng.
    await login('other')
    expect((await t.client.get('/api/v1/rewards/wallet/')).json.sees_funds).toBe(false); expect((await t.client.get(REWARDS)).status).toBe(403)
    await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [uid['other.demo']])
    expect((await t.client.get('/api/v1/rewards/wallet/')).status, 'no VIEW_REWARDS').toBe(403)
    expect(await options()).toEqual([true, false])
    expect((await list()).map(f => [f.uuid, f.amount, f.can_edit])).toEqual([[own.uuid, 900_000, false]])
    const [entry] = await entries(own.uuid); expect((await t.client.get(entry.evidence_url)).status).toBe(200)
    expect((await t.client.get(`${F}${other.uuid}/entries/`)).status).toBe(403); expect((await t.client.get(`${F}options/`)).status).toBe(403)
    for (const sent of [post(), patch(own, { name: 'Hack' }), t.client.delete(`${F}${own.uuid}/`), transfer(own.uuid, other.uuid, 1), adjust(own.uuid, 1)]) expect((await sent).status).toBe(403)
    // The other way round: a keeper in Đổi thưởng sees no fund of Yêu cầu.
    await login('boss'); await patch(own, { keeper_uuid: keeper }); await at(REWARDS, () => post({ keeper_uuid: oth }))
    await login('other'); expect(await options()).toEqual([false, false]); expect((await t.client.get(F)).status).toBe(403)
  })

  it('erp-fund-scope.sql sorts the old funds, keeps every amount and ledger, and changes nothing the second time', async () => {
    F = REQUESTS; await login('boss')
    const role = await funded(1_000, { name: 'Có vai trò', role: 'material' }), used = await funded(2_000, { name: 'Đơn đang dùng' }), spent = await funded(3_000, { name: 'Đã chi' }), plain = await funded(4_000, { name: 'Không dùng' })
    const done = await request(21, 'approved', null); await request(22, 'in_review', used.uuid)
    await t.run(() => atomic(() => post_fund_entry({ fund_uuid: spent.uuid, delta: -500, kind: 'request_out', request_id: done, actor_id: keeper })))
    // As before the change: no column, and the milk tea fund holds a role and was used by a request.
    const tea = '7ea00000-0000-4000-8000-000000000001'; await request(23, 'approved', tea)
    await t.db.query("UPDATE rewards_domain_fund SET role = 'admin' WHERE uuid = $1", [tea])
    await t.db.query('ALTER TABLE rewards_domain_fund DROP COLUMN scope')
    const money = async () => [(await t.db.query('SELECT uuid, amount FROM rewards_domain_fund ORDER BY uuid')).rows, (await t.db.query('SELECT * FROM rewards_domain_fundentry ORDER BY id')).rows]
    const scopes = async () => Object.fromEntries((await t.db.query('SELECT uuid, scope, role FROM rewards_domain_fund')).rows.map((r: any) => [r.uuid, [r.scope, r.role]]))
    const before = await money()
    for (let i = 0; i < 2; i++) {
      await run_sql('erp-fund-scope.sql')
      expect(await scopes()).toEqual({ [role.uuid]: ['requests', 'material'], [used.uuid]: ['requests', ''], [spent.uuid]: ['requests', ''], [plain.uuid]: ['rewards', ''], [tea]: ['rewards', ''] })
      expect(await money()).toEqual(before)
    }
  })

  it('lets CEO assign director in approval settings to change all funds (AC 10)', async () => {
    const oth = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'OTH01'")).rows[0].uuid
    const ldr = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'LDR01'")).rows[0].uuid
    const ktt = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'STF01'")).rows[0].uuid

    // Non-CEO/Admin cannot change approval positions
    await login('other')
    expect((await t.client.put('/api/v1/approvals/settings/positions/', {
      treasurers: [], payment_accountant: ktt, chief_accountant: ktt, assistants: [], director: oth,
    })).status).toBe(403)

    // CEO sets OTH01 as director while preserving other positions
    await login('ceo')
    const put1 = await t.client.put('/api/v1/approvals/settings/positions/', {
      treasurers: [], payment_accountant: ktt, chief_accountant: ktt, assistants: [], general_accountant: null, purchase_head: ldr, director: oth,
    })
    expect(put1.status, put1.text).toBe(200)
    expect(put1.json.director?.uuid).toBe(oth)
    expect(put1.json.purchase_head?.uuid).toBe(ldr)

    await login('other')
    const w = (await t.client.get('/api/v1/rewards/wallet/')).json
    expect(w.sees_funds).toBe(true)
    expect(w.manages_funds).toBe(true)
    const created = await post({ name: 'Quỹ Sếp tạo' })
    expect(created.status).toBe(201)
    expect((await patch(created.json, { name: 'Quỹ Sếp sửa' })).status).toBe(200)
    expect((await t.client.delete(`${F}${created.json.uuid}/`)).status).toBe(204)

    // Change director to LDR01 -> OTH01 loses access immediately
    await login('ceo')
    const put2 = await t.client.put('/api/v1/approvals/settings/positions/', {
      treasurers: [], payment_accountant: ktt, chief_accountant: ktt, assistants: [], general_accountant: null, purchase_head: ldr, director: ldr,
    })
    expect(put2.status).toBe(200)

    await login('other')
    expect((await t.client.get(F)).status).toBe(403)
    await login('leader')
    expect((await t.client.get(F)).status).toBe(200)
  })
})
