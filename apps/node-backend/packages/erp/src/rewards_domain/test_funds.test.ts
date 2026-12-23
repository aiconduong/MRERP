// ADR-0169: funds of Đổi thưởng. BackOffice HR, Leader and accountants plus the CEO manage them; everyone else is refused.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { atomic, makePassword } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { register as approvalRegister } from '../approval_domain/urls.js'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { post_fund_entry } from './fund_ledger.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

const F = '/api/v1/rewards/funds/'
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d0b6a80000000049454e44ae426082', 'hex')
type File = { name: string; data: Buffer; type: string }
function form(fields: Record<string, string>, file?: File) {
  const b = 'BoUnDaRyfunds', parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  if (file) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`), file.data, Buffer.from('\r\n'))
  parts.push(Buffer.from(`--${b}--\r\n`))
  return [Buffer.concat(parts), { 'content-type': `multipart/form-data; boundary=${b}` }] as const
}
const NEW = { name: 'Quỹ sinh nhật', amount: '1500000', note: 'Bánh kem', photo: 'gift' }

describe('Funds (ADR-0169)', () => {
  let t: TestApp, media: string
  const uid: Record<string, number> = {}
  const set = (code: string, sql: string, ...args: unknown[]) => t.db.query(`UPDATE people_domain_employee SET ${sql} WHERE employee_code = '${code}'`, args)
  const login = (name: string) => t.client.login(uid[`${name}.demo`])
  const list = async () => (await t.client.get(F)).json as any[]
  let keeper: string
  const post = (fields: Record<string, string> = {}, file?: File) => t.client.post(F, ...form({ ...NEW, keeper_uuid: keeper, ...fields }, file))
  const patch = (row: any, fields: Record<string, string>, file?: File) => t.client.patch(`${F}${row.uuid}/`, ...form({ ...NEW, updated_at: row.updated_at, ...fields }, file))
  const files = () => { try { return readdirSync(join(media, 'funds')) } catch { return [] } }

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'fund-media-'))
    t = await erpTestApp([register, approvalRegister], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
    for (const u of (await t.db.query<{ id: number; username: string }>('SELECT id, username FROM auth_user')).rows) uid[u.username] = u.id
    const team = (await t.db.query(`INSERT INTO people_domain_team (created_at, updated_at, uuid, code, name, is_active, department_id, ads_unit_split)
      VALUES (now(), now(), gen_random_uuid(), 'BACKOFFICE', 'BackOffice', true, NULL, false) RETURNING uuid`)).rows[0].uuid
    keeper = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'HRA01'")).rows[0].uuid
    await set('HRA01', "team_id = $1, job_title = 'HCNS'", team)
    await set('STF01', "team_id = $1, job_title = 'Kế toán'", team)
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
    await login('staff')
    const made = await post(); expect(made.status, made.text + JSON.stringify(made.json)).toBe(201)
    expect(made.json).toMatchObject({ name: 'Quỹ sinh nhật', amount: 1500000, note: 'Bánh kem', photo: 'gift', photo_url: null })
    expect(made.json.updated_by_name).not.toBe('')
    const edited = await patch(made.json, { name: 'Quỹ tiệc', amount: '999999999999', note: '' })
    expect(edited.status, edited.text).toBe(200)
    expect(edited.json).toMatchObject({ name: 'Quỹ tiệc', amount: 999999999999, note: '' })
    expect((await patch(made.json, { name: 'Ghi đè' })).status, 'stale copy').toBe(400)
    expect((await t.client.delete(`${F}${made.json.uuid}/`)).status).toBe(204)
    expect((await list()).map(f => f.name)).toEqual(['Quỹ trà sữa'])
    expect((await t.client.delete(`${F}${made.json.uuid}/`)).status).toBe(404)
    expect((await patch(edited.json, {})).status).toBe(404)
    const log = (await t.db.query("SELECT action, changes FROM people_domain_auditevent WHERE action LIKE 'rewards.fund.%' ORDER BY created_at")).rows
    expect(log.map((r: any) => r.action)).toEqual(['rewards.fund.created', 'rewards.fund.updated', 'rewards.fund.deleted'])
    expect(JSON.stringify(log[1].changes)).toContain('1500000')
  })

  it('checks the fields', async () => {
    await login('hr')
    for (const bad of [{ name: ' ' }, { name: 'x'.repeat(121) }, { amount: '-1' }, { amount: '1000000000000' }, { amount: '1.5' }, { amount: 'abc' }, { photo: '../../etc/passwd' }, { photo: '' }, { note: 'x'.repeat(1001) }] as Record<string, string>[]) {
      expect((await post({ ...NEW, ...bad })).status, JSON.stringify(bad).slice(0, 60)).toBe(400)
    }
    expect(await list()).toHaveLength(1)
  })

  it('keeps the details of a fund: keeper, budget, period, source, Teams, spending limit and status', async () => {
    await login('hr')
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
    await login('hr')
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
    expect((await patch(mine, { keeper_uuid: staff, amount: '5' })).status, 'the keeper who left stays until someone picks another').toBe(200)
  })

  it('keeps an uploaded photo private, replaces it cleanly and refuses other files', async () => {
    await login('hr')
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

  it('writes ledger entries on create, edit, post_fund_entry, allows negative balances and keeps request_id idempotent (AC 2-5)', async () => {
    await login('hr')
    const made = (await post()).json
    expect(made.amount).toBe(1_500_000)

    const entries1 = (await t.client.get(`${F}${made.uuid}/entries/`)).json
    expect(entries1.entries).toHaveLength(1)
    expect(entries1.entries[0]).toMatchObject({ delta: 1_500_000, balance_after: 1_500_000, kind: 'manual', kind_label: 'Sửa tay', note: 'Số tiền khi tạo quỹ' })

    const edited = (await patch(made, { amount: '1000000' })).json
    expect(edited.amount).toBe(1_000_000)
    const entries2 = (await t.client.get(`${F}${made.uuid}/entries/`)).json
    expect(entries2.entries).toHaveLength(2)
    expect(entries2.entries[0]).toMatchObject({ delta: -500_000, balance_after: 1_000_000, kind: 'manual', note: 'Sửa số còn lại' })

    // Overdraw via post_fund_entry -> negative balance
    const reqId = (await t.db.query<{ uuid: string }>(
      `INSERT INTO approval_domain_officialrequest (created_at, updated_at, uuid, number, kind, "group", content, amount, status, current_step, furthest_step, round, version, paused_minutes, voucher_no, sent_at, step_started_at, requester_id)
       VALUES (now(), now(), gen_random_uuid(), 12, 'payment_approval', 'office', 'Chi test', 1450000, 'approved', 0, 0, 1, 0, 0, '', now(), now(), $1) RETURNING uuid`, [keeper])).rows[0].uuid
    const res1 = await t.run(() => atomic(() => post_fund_entry({ fund_uuid: made.uuid, delta: -1_450_000, kind: 'request_out', request_id: reqId, actor_id: keeper })))
    expect(res1).toEqual({ balance_after: -450_000 })

    // Duplicate (request_id, fund, kind) does not write or change balance
    const res2 = await t.run(() => atomic(() => post_fund_entry({ fund_uuid: made.uuid, delta: -1_450_000, kind: 'request_out', request_id: reqId, actor_id: keeper })))
    expect(res2).toBeNull()

    // Edit name of negative fund without changing amount -> keeps negative balance, no new entry
    const current = (await list()).find(f => f.uuid === made.uuid)
    expect(current.amount).toBe(-450_000)
    const renamed = await patch(current, { name: 'Quỹ âm tên mới', amount: '-450000' })
    expect(renamed.status, renamed.text).toBe(200)
    expect(renamed.json.amount).toBe(-450_000)

    const entries3 = (await t.client.get(`${F}${made.uuid}/entries/`)).json
    expect(entries3.entries).toHaveLength(3)
    expect(entries3.entries[0]).toMatchObject({ delta: -1_450_000, balance_after: -450_000, kind: 'request_out', request_code: 'YC-0012' })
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
    await login('hr')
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
    await login('hr')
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

  it('lets CEO assign director in approval settings to manage all funds (AC 10)', async () => {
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
