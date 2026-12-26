// 26/12/2026: the app opens for a person only after a complete, ticked profile was approved once by HCNS.
import { authUser, makePassword, userById } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { register as chat } from '../chat_domain/urls.js'
import { actor_payload } from '../mock_identity/views.js'
import { register as auth } from '../mock_identity/urls.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)
const P = '/api/v1/people/', ME = `${P}employees/me/`, LIST = `${P}profile-approvals/`
const FULL = { display_name: 'Demo Một', date_of_birth: '1998-05-20', phone: '0900000001', email: 'a@example.com', address: 'Hà Nội', bank_name: 'ACB', bank_account: '12345678' }

describe('Duyệt hồ sơ trước khi dùng app', () => {
  let t: TestApp
  let ids: Record<string, number>
  const emp = async (key: string) => (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [ids[key]])).rows[0]
  const seen = () => ({ native_started: Date.now() / 1000, native_seen: Date.now() / 1000 })
  const as = (key: string) => t.client.login(ids[key], seen())
  const status = async (path: string) => (await t.client.get(path)).status
  const qr = (key: string) => t.db.query(`UPDATE people_domain_employee SET bank_qr_storage_key = 'bank-qr/x.png' WHERE identity_user_id = $1`, [ids[key]])
  const send = async (key: string) => { await qr(key); await as(key); return t.client.post(`${ME}confirm/`, { ...FULL, expected_version: (await emp(key)).version }) }
  const state = async (key: string) => { const uuid = (await emp(key)).uuid; await as('hr'); return (await t.client.get(LIST)).json.find((row: any) => row.uuid === uuid)?.state }
  const session = (key: string) => t.run(async () => actor_payload(await authUser(t.db, (await userById(t.db, ids[key]))!)))

  beforeEach(async () => {
    t = await erpTestApp([register, chat, app => auth(app)], { config: { identityMode: 'native' } })
    await t.run(() => seed_demo({ password: 'Test-Only-1234!', stdout: { write() { return true } } }))
    const rows = (await t.db.query<{ username: string; id: number }>(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows
    ids = Object.fromEntries(rows.map(r => [r.username.replace('.demo', ''), r.id]))
    await t.db.query('UPDATE people_domain_employeeaccountstate SET must_change_password = false')
  })

  it('before approval only the own profile and sign-out answer; every other call is refused by the server', async () => {
    await as('staff')
    expect(await status(ME)).toBe(200)
    expect(await status('/api/v1/auth/session/')).toBe(200)
    for (const path of [`${P}employees/`, '/api/v1/chat/conversations/', `${P}avatars/`, LIST, `${P}employees/${(await emp('other')).uuid}/bank-qr/`]) {
      const r = await t.client.get(path)
      expect([path, r.status, r.json.code]).toEqual([path, 403, 'profile_approval_required'])
    }
    expect(await session('staff')).toMatchObject({ profile_ready: false, approves_profiles: false })
  })

  it('CEO and the approving HCNS are never locked out; a Leader is', async () => {
    for (const key of ['ceo', 'hr']) { await as(key); expect(await status(`${P}employees/`)).toBe(200); expect((await session(key)).profile_ready).toBe(true) }
    expect((await session('hr')).approves_profiles).toBe(true)
    expect((await session('ceo')).approves_profiles).toBe(false)
    await as('leader')
    expect(await status(`${P}employees/`)).toBe(403)
  })

  it('every field is required, the QR picture too; nothing is saved by a refused send', async () => {
    await as('staff')
    const version = (await emp('staff')).version
    for (const key of Object.keys(FULL)) {
      await qr('staff')
      const r = await t.client.post(`${ME}confirm/`, { ...FULL, [key]: key === 'date_of_birth' ? null : '', expected_version: version })
      expect([key, r.status]).toEqual([key, 400])
    }
    await t.db.query(`UPDATE people_domain_employee SET bank_qr_storage_key = '' WHERE identity_user_id = $1`, [ids.staff])
    const r = await t.client.post(`${ME}confirm/`, { ...FULL, expected_version: version })
    expect(r.status).toBe(400)
    expect(JSON.stringify(r.json)).toContain('mã QR ngân hàng')
    expect(await emp('staff')).toMatchObject({ version, profile_confirmed_at: null })
  })

  it('send, one HCNS approves, the app opens for good', async () => {
    expect(await state('staff')).toBe('filling')
    const sent = await send('staff')
    expect(sent.status).toBe(200)
    expect(sent.json.profile_approvers).toEqual([(await emp('hr')).display_name])
    expect(await status(`${P}employees/`)).toBe(403)
    expect(await state('staff')).toBe('waiting')
    const uuid = (await emp('staff')).uuid
    const done = await t.client.post(LIST, { uuids: [uuid] })
    expect(done.status).toBe(200)
    expect(done.json.find((row: any) => row.uuid === uuid)).toMatchObject({ state: 'approved', approved_by: (await emp('hr')).display_name })
    const first = (await emp('staff')).profile_approved_at
    expect((await t.client.post(LIST, { uuids: [uuid] })).status).toBe(200) // pressed twice: the first approval stays
    expect((await emp('staff')).profile_approved_at).toEqual(first)
    expect((await t.db.query(`SELECT 1 FROM people_domain_auditevent WHERE action = 'people.employee.profile_approved' AND target_uuid = $1`, [uuid])).rows).toHaveLength(1)
    await as('staff')
    expect(await status(`${P}employees/`)).toBe(200)
    // later edits, even an emptied field, never lock the person out again
    expect((await t.client.patch(ME, { phone: '', expected_version: (await emp('staff')).version })).status).toBe(200)
    expect((await session('staff')).profile_ready).toBe(true)
  })

  it('sent back with a reason: the person sees it, sends again and it clears', async () => {
    await send('staff')
    const uuid = (await emp('staff')).uuid
    await as('hr')
    expect((await t.client.post(`${LIST}${uuid}/return/`, { note: ' ' })).status).toBe(400)
    expect((await t.client.post(`${LIST}${uuid}/return/`, { note: 'Ảnh QR bị mờ' })).status).toBe(200)
    expect(await state('staff')).toBe('filling')
    await as('staff')
    expect((await t.client.get(ME)).json).toMatchObject({ profile_return_note: 'Ảnh QR bị mờ', profile_confirmed_at: null })
    expect((await send('staff')).json.profile_return_note).toBe('')
    expect(await state('staff')).toBe('waiting')
  })

  it('only HCNS decide, and never on a profile that was not sent or is incomplete', async () => {
    await send('staff')
    const staff = (await emp('staff')).uuid, other = (await emp('other')).uuid
    await as('ceo')
    expect(await status(LIST)).toBe(403)
    expect((await t.client.post(LIST, { uuids: [staff] })).status).toBe(403)
    expect((await t.client.post(`${LIST}${staff}/return/`, { note: 'Sai rồi' })).status).toBe(403)
    await as('hr')
    expect((await t.client.post(LIST, { uuids: [staff, other] })).status).toBe(400) // all or nothing
    expect((await emp('staff')).profile_approved_at).toBeNull()
    // ticked long ago, before every field was required: still has to fill the rest
    await t.db.query('UPDATE people_domain_employee SET profile_confirmed_at = now() WHERE uuid = $1', [other])
    expect(await state('other')).toBe('filling')
    for (const uuids of [[], 'x', ['khong-co']]) expect((await t.client.post(LIST, { uuids })).status).toBe(400)
  })
})
