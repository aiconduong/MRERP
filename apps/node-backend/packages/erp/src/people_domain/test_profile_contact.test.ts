// 18/12/2026 (người dùng duyệt mockup ho-so-cong): hồ sơ có số điện thoại, email, ngân hàng, số tài khoản, ảnh mã QR
// ngân hàng; mỗi người xác nhận hồ sơ đúng một lần. HR/CEO và chính người đó thấy các ô này, Leader thì không.
import { authUser, makePassword, userById } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { actor_payload } from '../mock_identity/views.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)
const silent = { write() { return true } }
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('qr')])
const ME = '/api/v1/people/employees/me/'
const CONTACT = ['phone', 'email', 'bank_name', 'bank_account', 'bank_qr_url', 'profile_confirmed_at']

function multipart(field: string, filename: string, content: Buffer, type: string) {
  const boundary = '----mrerpboundary'
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`),
    content, Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return { body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('Hồ sơ: liên hệ, ngân hàng, QR, xác nhận một lần', () => {
  let t: TestApp
  let ids: Record<string, number>
  const emp = async (key: string) => (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [ids[key]])).rows[0]
  const login = (key: string) => t.client.login(ids[key])
  const upload = (name = 'qr.png', data = PNG, type = 'image/png') => {
    const { body, headers } = multipart('file', name, data, type)
    return t.client.post(`${ME}bank-qr/`, body, headers)
  }
  const session = async (key: string) => t.run(async () => actor_payload(await authUser(t.db, (await userById(t.db, ids[key]))!)))

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'Test-Only-1234!', stdout: silent }))
    const rows = (await t.db.query<{ username: string; id: number }>(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows
    ids = Object.fromEntries(rows.map(r => [r.username.replace('.demo', ''), r.id]))
  })

  it('the person fills in phone, email, bank and account; values are cleaned; audit keeps no values', async () => {
    const me = await emp('staff')
    await login('staff')
    const r = await t.client.patch(ME, { phone: ' 0912 345 678 ', email: 'a@example.com', bank_name: 'Vietcombank', bank_account: '0123 456-789', expected_version: me.version })
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ phone: '0912 345 678', email: 'a@example.com', bank_name: 'Vietcombank', bank_account: '0123456789', bank_qr_url: null, profile_confirmed_at: null })
    const event = (await t.db.query(`SELECT changes FROM people_domain_auditevent WHERE action = 'people.employee.updated' AND target_uuid = $1`, [me.uuid])).rows[0]
    expect(event.changes.bank_account).toEqual({ changed: true })
    expect(JSON.stringify(event.changes)).not.toContain('0123456789')
    expect(JSON.stringify(event.changes)).not.toContain('0912')
  })

  it('bad phone, email or account are refused', async () => {
    const me = await emp('staff')
    await login('staff')
    for (const body of [{ phone: '12ab' }, { phone: '123' }, { email: 'khong-phai-email' }, { bank_account: '12a45' }, { bank_account: '12' }]) {
      expect((await t.client.patch(ME, { ...body, expected_version: me.version })).status).toBe(400)
    }
    // blank is allowed: the person may not have one yet
    expect((await t.client.patch(ME, { phone: '', email: '', bank_account: '', expected_version: me.version })).status).toBe(200)
  })

  it('HR and CEO see and edit the fields; Leader and Staff never see them on others', async () => {
    const staff = await emp('staff')
    await t.db.query(`UPDATE people_domain_employee SET phone = '0900000001', bank_account = '99887766' WHERE uuid = $1`, [staff.uuid])
    await login('hr')
    const hr = await t.client.get(`/api/v1/people/employees/${staff.uuid}/`)
    expect(hr.json).toMatchObject({ phone: '0900000001', bank_account: '99887766' })
    const edit = await t.client.patch(`/api/v1/people/employees/${staff.uuid}/`, { bank_name: 'ACB', expected_version: staff.version })
    expect(edit.status).toBe(200)
    expect(edit.json.bank_name).toBe('ACB')
    await login('ceo')
    expect((await t.client.get(`/api/v1/people/employees/${staff.uuid}/`)).json.phone).toBe('0900000001')
    for (const key of ['leader', 'staff']) {
      await login(key)
      const list = await t.client.get('/api/v1/people/employees/')
      const row = list.json.results.find((x: any) => x.uuid === staff.uuid)
      expect(row).toBeTruthy()
      for (const f of CONTACT) expect(row).not.toHaveProperty(f)
    }
    // A Leader cannot write them either
    await login('leader')
    const fresh = await emp('staff')
    expect((await t.client.patch(`/api/v1/people/employees/${staff.uuid}/`, { phone: '0911111111', expected_version: fresh.version })).status).toBe(403)
  })

  it('confirms once: session flag turns true, a second confirm keeps the first time', async () => {
    const me = await emp('staff')
    expect((await session('staff')).profile_confirmed).toBe(false)
    await login('staff')
    expect((await t.client.post(`${ME}confirm/`, {})).status).toBe(400)
    // 26/12/2026: only a complete profile can be confirmed
    await t.db.query(`UPDATE people_domain_employee SET date_of_birth = '1998-05-20', address = 'Hà Nội', email = 'a@example.com', bank_name = 'ACB', bank_account = '12345678', bank_qr_storage_key = 'bank-qr/x.png' WHERE uuid = $1`, [me.uuid])
    expect((await t.client.post(`${ME}confirm/`, { expected_version: me.version })).status).toBe(400)
    expect((await t.client.post(`${ME}confirm/`, { phone: '0912345678', expected_version: me.version + 5 })).status).toBe(400)
    const r = await t.client.post(`${ME}confirm/`, { phone: '0912345678', expected_version: me.version })
    expect(r.status).toBe(200)
    expect(r.json.phone).toBe('0912345678')
    expect(r.json.profile_confirmed_at).toBeTruthy()
    expect((await session('staff')).profile_confirmed).toBe(true)
    const again = await t.client.post(`${ME}confirm/`, { expected_version: r.json.version })
    expect(again.json.profile_confirmed_at).toBe(r.json.profile_confirmed_at)
    expect((await t.db.query(`SELECT 1 FROM people_domain_auditevent WHERE action = 'people.employee.profile_confirmed' AND target_uuid = $1`, [me.uuid])).rows).toHaveLength(1)
  })

  it('bank QR: PNG/JPG only, seen by the person and HR/CEO, not by a Leader; removable', async () => {
    const staff = await emp('staff')
    await login('staff')
    expect((await upload('qr.gif', Buffer.from('GIF89a....'), 'image/gif')).status).toBe(400)
    expect((await upload('qr.png', Buffer.from('<html>x</html>'), 'image/png')).status).toBe(400)
    expect((await upload('big.png', Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]))).status).toBe(400)
    const ok = await upload()
    expect(ok.status).toBe(200)
    expect(ok.json.bank_qr_url).toMatch(new RegExp(`/api/v1/people/employees/${staff.uuid}/bank-qr/`))
    const path = ok.json.bank_qr_url.split('?')[0]
    expect((await t.client.get(path)).status).toBe(200)
    await login('hr')
    expect((await t.client.get(path)).status).toBe(200)
    await login('leader')
    expect((await t.client.get(path)).status).toBe(404)
    await login('other')
    expect((await t.client.get(path)).status).toBe(404)
    await login('staff')
    const gone = await t.client.delete(`${ME}bank-qr/`)
    expect(gone.json.bank_qr_url).toBeNull()
    expect((await t.client.get(path)).status).toBe(404)
  })

  it('a person without an employee profile cannot confirm or upload', async () => {
    t.client.logout()
    expect([401, 403]).toContain((await t.client.post(`${ME}confirm/`, { expected_version: 1 })).status)
    expect([401, 403]).toContain((await upload()).status)
  })
})
