// ADR-0147 (09/12/2026): Sơ đồ tổ chức — logo Team (HR/CEO or the Team's Leader), Nhóm and cách chia khối (HR/CEO),
// and the khối of one person (HR/CEO or the Team's Leader).
import { makePassword } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)
const silent = { write() { return true } }
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('logo')])

function multipart(field: string, filename: string, content: Buffer, type: string) {
  const boundary = '----mrerpboundary'
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`),
    content, Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return { body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('ADR-0147 org chart: logo, Nhóm, khối', () => {
  let t: TestApp
  let ids: Record<string, number>
  const emp = async (key: string) => (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [ids[key]])).rows[0]
  const team = async (code: string) => (await t.db.query('SELECT * FROM people_domain_team WHERE code = $1', [code])).rows[0]
  const login = (key: string) => t.client.login(ids[key])
  const upload = (uuid: string, name = 'logo.png', data = PNG, type = 'image/png') => {
    const { body, headers } = multipart('logo', name, data, type)
    return t.client.post(`/api/v1/people/teams/${uuid}/logo/`, body, headers)
  }

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'Test-Only-1234!', stdout: silent }))
    const rows = (await t.db.query<{ username: string; id: number }>(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows
    ids = Object.fromEntries(rows.map(r => [r.username.replace('.demo', ''), r.id]))
  })

  it('HR/CEO sets Nhóm and cách chia khối; bad values are refused; the change is audited', async () => {
    const alpha = await team('ALPHA')
    await login('leader')
    const ok = await t.client.patch(`/api/v1/people/teams/${alpha.uuid}/`, { group_name: ' Trend ', block_split: 'google_facebook' })
    expect(ok.status).toBe(200)
    expect(ok.json.group_name).toBe('Trend')
    expect(ok.json.block_split).toBe('google_facebook')
    const bad = await t.client.patch(`/api/v1/people/teams/${alpha.uuid}/`, { block_split: 'tiktok' })
    expect(bad.status).toBe(400)
    const keep = await t.client.patch(`/api/v1/people/teams/${alpha.uuid}/`, { name: 'Alpha 2' })
    expect(keep.json.group_name).toBe('Trend')
    const event = (await t.db.query(`SELECT changes FROM people_domain_auditevent WHERE action = 'people.team.updated' AND target_uuid = $1 ORDER BY created_at LIMIT 1`, [alpha.uuid])).rows[0]
    expect(event.changes.group_name).toEqual({ from: '', to: 'Trend' })
  })

  // Security review 18/12/2026: manage organization let a Leader change the logo and khối of any Team.
  it('a Leader cannot change the logo or khối of a Team they do not lead', async () => {
    const beta = await team('BETA')
    await login('leader')
    expect((await upload(beta.uuid)).status).toBe(403)
    expect((await t.client.put(`/api/v1/people/teams/${beta.uuid}/blocks/`, { employee_uuid: (await emp('other')).uuid, block: 'ads' })).status).toBe(403)
    await login('hr')
    expect((await upload(beta.uuid)).status).toBe(200)
  })

  it('Staff cannot change Nhóm, logo or khối', async () => {
    const alpha = await team('ALPHA')
    await login('staff')
    expect((await t.client.patch(`/api/v1/people/teams/${alpha.uuid}/`, { group_name: 'X' })).status).toBe(403)
    expect((await upload(alpha.uuid)).status).toBe(403)
    expect((await t.client.put(`/api/v1/people/teams/${alpha.uuid}/blocks/`, { employee_uuid: (await emp('staff')).uuid, block: 'ads' })).status).toBe(403)
  })

  it('a Leader of the Team (without manage organization) changes the logo; anyone signed in loads it', async () => {
    const alpha = await team('ALPHA')
    const staff = await emp('staff')
    // Make the Staff a Leader of ALPHA through the link only: no organization capability is added.
    await t.db.query(`INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id) VALUES (now(), now(), gen_random_uuid(), $1, $2)`, [staff.uuid, alpha.uuid])
    await login('staff')
    const r = await upload(alpha.uuid)
    expect(r.status).toBe(200)
    expect(r.json.logo_url).toMatch(new RegExp(`^/api/v1/people/teams/${alpha.uuid}/logo/\\?v=\\d+$`))
    const got = await t.client.get(`/api/v1/people/teams/${alpha.uuid}/logo/`)
    expect(got.status).toBe(200)
    expect(got.headers['content-type']).toContain('image/png')
    expect(got.headers['x-content-type-options']).toBe('nosniff')
    expect((await t.client.delete(`/api/v1/people/teams/${alpha.uuid}/logo/`)).status).toBe(204)
    expect((await t.client.get(`/api/v1/people/teams/${alpha.uuid}/logo/`)).status).toBe(404)
    // Leading ALPHA does not open BETA.
    expect((await upload((await team('BETA')).uuid)).status).toBe(403)
  })

  it('a logo must be a JPG, PNG or WebP image', async () => {
    const alpha = await team('ALPHA')
    await login('leader')
    const pdf = await upload(alpha.uuid, 'logo.pdf', Buffer.from('%PDF-1.4 test'), 'application/pdf')
    expect(pdf.status).toBe(400)
    expect(pdf.json.errors.logo).toBeTruthy()
    const svg = await upload(alpha.uuid, 'logo.png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/png')
    expect(svg.status).toBe(400)
    expect((await team('ALPHA')).logo_storage_key).toBe('')
  })

  it('khối of one person: only blocks of the Team split, only active members of that Team', async () => {
    const alpha = await team('ALPHA')
    const staff = await emp('staff')
    await login('leader')
    expect((await t.client.put(`/api/v1/people/teams/${alpha.uuid}/blocks/`, { employee_uuid: staff.uuid, block: 'google' })).status).toBe(400)
    await t.client.patch(`/api/v1/people/teams/${alpha.uuid}/`, { block_split: 'google_facebook' })
    const ok = await t.client.put(`/api/v1/people/teams/${alpha.uuid}/blocks/`, { employee_uuid: staff.uuid, block: 'google' })
    expect(ok.status).toBe(200)
    expect((await emp('staff')).org_block).toBe('google')
    const listed = await t.client.get(`/api/v1/people/employees/${staff.uuid}/`)
    expect(listed.json.org_block).toBe('google')
    const outside = await emp('other')
    expect((await t.client.put(`/api/v1/people/teams/${alpha.uuid}/blocks/`, { employee_uuid: outside.uuid, block: 'google' })).status).toBe(404)
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1`, [staff.uuid])
    expect((await t.client.put(`/api/v1/people/teams/${alpha.uuid}/blocks/`, { employee_uuid: staff.uuid, block: '' })).status).toBe(404)
  })
})
