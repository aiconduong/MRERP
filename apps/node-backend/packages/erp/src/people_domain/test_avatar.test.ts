// ADR-0179: ảnh đại diện — one size for everyone, seen by working employees, taken down by HR/CEO with a reason.
import { makePassword } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { AVATAR_MAX, jpegSize } from './avatars.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)
const silent = { write() { return true } }
const P = '/api/v1/people/'
const MINE = `${P}employees/me/avatar/`

/** SOI, an APP0 segment, then a frame header with the wanted size. */
function jpeg(width: number, height: number, pad = 0) {
  const sof = Buffer.from([0xff, 0xc0, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0])
  sof.writeUInt16BE(height, 5); sof.writeUInt16BE(width, 7)
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2]), sof, Buffer.alloc(pad), Buffer.from([0xff, 0xd9])])
}

describe('Ảnh đại diện', () => {
  let t: TestApp
  let ids: Record<string, number>
  const emp = async (key: string) => (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [ids[key]])).rows[0]
  const login = (key: string) => t.client.login(ids[key])
  const upload = (data = jpeg(400, 400), name = 'avatar.jpg', type = 'image/jpeg') => {
    const boundary = '----mrerpboundary'
    const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), data, Buffer.from(`\r\n--${boundary}--\r\n`)])
    return t.client.post(MINE, body, { 'content-type': `multipart/form-data; boundary=${boundary}` })
  }
  const photos = async () => (await t.client.get(`${P}avatars/`)).json

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'Test-Only-1234!', stdout: silent }))
    const rows = (await t.db.query<{ username: string; id: number }>(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows
    ids = Object.fromEntries(rows.map(r => [r.username.replace('.demo', ''), r.id]))
  })

  it('reads the JPEG size from its header', () => {
    expect(jpegSize(jpeg(400, 300))).toEqual({ width: 400, height: 300 })
    expect(jpegSize(Buffer.from('not a jpeg'))).toBeNull()
    expect(jpegSize(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull()
  })

  it('takes only a 400 × 400 JPEG', async () => {
    await login('staff')
    for (const [data, name, type] of [
      [jpeg(399, 400), 'a.jpg', 'image/jpeg'], [jpeg(800, 800), 'a.jpg', 'image/jpeg'], [Buffer.from('<html>x</html>'), 'a.jpg', 'image/jpeg'],
      [jpeg(400, 400), 'a.png', 'image/png'], [jpeg(400, 400, AVATAR_MAX), 'a.jpg', 'image/jpeg'],
    ] as const) expect((await upload(data, name, type)).status).toBe(400)
    expect((await photos()).photos).toEqual([])
    expect((await upload()).status).toBe(200)
  })

  it('everyone working sees it; a new photo gets a new link and the old one is gone; own removal', async () => {
    const staff = await emp('staff')
    await login('staff')
    const first = (await upload()).json.url
    const second = (await upload()).json.url
    expect(second).not.toBe(first)
    await login('other')
    expect((await photos()).photos).toEqual([{ uuid: staff.uuid, code: staff.employee_code, url: second }])
    const file = await t.client.get(second)
    expect(file.status).toBe(200)
    expect(file.headers['content-type']).toBe('image/jpeg')
    expect(file.headers['cache-control']).toContain('private')
    await login('staff')
    expect((await t.client.delete(MINE)).status).toBe(204)
    expect((await t.client.get(second)).status).toBe(404)
    expect((await photos()).photos).toEqual([])
  })

  it('HR and CEO take a photo down with a reason; Leader and Staff cannot; the person is told', async () => {
    const staff = await emp('staff')
    const url = `${P}employees/${staff.uuid}/avatar/take-down/`
    await login('staff')
    await upload()
    for (const key of ['leader', 'other', 'staff']) { await login(key); expect((await t.client.post(url, { reason: 'Không rõ mặt' })).status).toBe(403) }
    await login('hr')
    expect((await t.client.post(url, {})).status).toBe(400)
    expect((await t.client.post(url, { reason: 'Không rõ mặt' })).status).toBe(204)
    expect((await t.client.post(url, { reason: 'Không rõ mặt' })).status).toBe(404)
    expect((await photos()).removed_reason).toBe('')
    const event = (await t.db.query(`SELECT changes FROM people_domain_auditevent WHERE action = 'people.employee.avatar_removed' AND target_uuid = $1`, [staff.uuid])).rows[0]
    expect(event.changes.reason).toBe('Không rõ mặt')
    expect((await t.db.query('SELECT body FROM dashboard_domain_notification WHERE recipient_id = $1', [staff.uuid])).rows.map((r: any) => r.body)).toContain('Lý do: Không rõ mặt')
    await login('staff')
    expect(await photos()).toEqual({ photos: [], removed_reason: 'Không rõ mặt' })
    await upload()
    expect((await photos()).removed_reason).toBe('')
    await login('ceo')
    expect((await t.client.post(url, { reason: 'Ảnh người khác' })).status).toBe(204)
  })

  it('signed out or no longer working: nothing is shown or changed', async () => {
    const staff = await emp('staff')
    await login('staff')
    const url = (await upload()).json.url
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1`, [staff.uuid])
    expect((await t.client.get(url)).status).toBe(403)
    expect((await upload()).status).toBe(403)
    t.client.logout()
    for (const r of [await t.client.get(url), await t.client.get(`${P}avatars/`), await upload()]) expect([401, 403]).toContain(r.status)
  })
})
