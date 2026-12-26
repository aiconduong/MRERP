// User 26/12/2026 ("Sao và đổi thưởng"): the name a giver shows, the gift stream, gifts the company makes, the wish gift.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makePassword } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

const R = '/api/v1/rewards'
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d0b6a80000000049454e44ae426082', 'hex')

function form(fields: Record<string, string>, file?: { name: string; data: Buffer; type: string }) {
  const boundary = 'BoUnDaRystarshow', parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  if (file) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="picture"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`), file.data, Buffer.from('\r\n'))
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('Sao và đổi thưởng (26/12/2026)', () => {
  let t: TestApp, media: string, gift: string
  const uid: Record<string, number> = {}
  const emp: Record<string, { uuid: string; display_name: string; employee_code: string }> = {}

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'star-show-media-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
    for (const u of (await t.db.query<{ id: number; username: string }>('SELECT id, username FROM auth_user')).rows) uid[u.username] = u.id
    for (const [name, code] of [['staff', 'STF01'], ['other', 'OTH01'], ['leader', 'LDR01'], ['hr', 'HRA01']]) {
      emp[name] = (await t.db.query('SELECT uuid, display_name, employee_code FROM people_domain_employee WHERE employee_code = $1', [code])).rows[0]
    }
    gift = (await t.db.query(`INSERT INTO rewards_domain_rewardgift (created_at, updated_at, uuid, title, description, category, cost, stock, active)
      VALUES (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'Sách', '', 'Học tập', 40, 5, true) RETURNING uuid`)).rows[0].uuid
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  const login = (name: string) => t.client.login(uid[name])
  const give = (to: string, amount: number, more: Record<string, unknown> = {}) => t.client.post(`${R}/give/`, { recipient_uuid: emp[to].uuid, amount, request_key: randomUUID(), message: 'Cảm ơn', ...more })
  const received = async () => (await t.client.get(`${R}/wallet/`)).json.received[0]
  const before = () => new Date(Date.now() - 5000).toISOString()

  it('a gift shows the real name unless the giver chooses a nickname or no name', async () => {
    await login('staff.demo')
    expect((await give('other', 2, { reason: 'Cứu deadline' })).status).toBe(201)
    await login('other.demo')
    const first = await received()
    expect(first).toMatchObject({ from_name: emp.staff.display_name, reason: 'Cứu deadline' })
    for (const key of ['sender', 'sender_name', 'show_as', 'nickname']) expect(first).not.toHaveProperty(key)
    expect((await t.client.get(`${R}/waiting-gifts/`)).json[0]).toMatchObject({ amount: 2, from_name: emp.staff.display_name, reason: 'Cứu deadline' })

    await login('staff.demo')
    expect((await give('other', 1, { show_as: 'nick', nickname: '  Fan cứng số 1 ' })).status).toBe(201)
    await login('other.demo')
    expect((await received()).from_name).toBe('Fan cứng số 1')

    await login('staff.demo')
    // A nickname sent with "ẩn danh" is dropped, not kept for later.
    expect((await give('other', 1, { show_as: 'anon', nickname: 'Không dùng' })).status).toBe(201)
    await login('other.demo')
    expect((await received()).from_name).toBe('')
    expect(JSON.stringify((await t.client.get(`${R}/wallet/`)).json.received)).not.toContain('Không dùng')
    // "Lịch sử sao" of the receiver carries the chosen name too, never the real one of a hidden giver.
    const reasons = (await t.db.query<{ reason: string }>(`SELECT reason FROM rewards_domain_starledgerentry WHERE employee_id = $1 AND entry_type = 'gift' ORDER BY created_at`, [emp.other.uuid])).rows.map(r => r.reason)
    expect(reasons).toEqual([`${emp.staff.display_name} tặng: Cảm ơn`, 'Fan cứng số 1 tặng: Cảm ơn', 'Ẩn danh tặng: Cảm ơn'])
    // The real giver stays in the table for the audit.
    expect((await t.db.query(`SELECT 1 FROM rewards_domain_stargift WHERE sender_id = $1`, [emp.staff.uuid])).rows).toHaveLength(3)
  })

  it('refuses a nickname choice without a nickname and an unknown choice', async () => {
    await login('staff.demo')
    expect((await give('other', 1, { show_as: 'nick', nickname: '   ' })).status).toBe(400)
    expect((await give('other', 1, { show_as: 'boss' })).status).toBe(400)
    expect((await give('other', 1, { show_as: 'nick', nickname: 'x'.repeat(31) })).status).toBe(400)
    expect((await t.db.query('SELECT 1 FROM rewards_domain_stargift')).rows).toHaveLength(0)
  })

  it('the stream tells everyone who gave what under the chosen name, and who redeemed', async () => {
    const after = encodeURIComponent(before())
    await login('staff.demo')
    await give('other', 5, { show_as: 'anon', reason: 'Ý tưởng hay' })
    await give('other', 20, { show_as: 'nick', nickname: 'Sếp giấu tên' })
    await t.client.post(`${R}/redemptions/`, { gift_uuid: gift, expected_cost: 40, request_key: randomUUID() })
    const mine = (await t.client.get(`${R}/stream/?after=${after}`)).json
    expect(mine.map((x: any) => x.mine)).toEqual([true, true, true])

    await login('leader.demo')
    const seen = (await t.client.get(`${R}/stream/?after=${after}`)).json
    expect(seen).toHaveLength(3)
    // The note goes out only with a big gift (20 stars and more).
    expect(seen[0]).toMatchObject({ kind: 'gift', from_name: 'Ẩn danh', to_name: emp.other.display_name, to_code: 'OTH01', amount: 5, reason: 'Ý tưởng hay', note: '', mine: false })
    expect(seen[1]).toMatchObject({ kind: 'gift', from_name: 'Sếp giấu tên', amount: 20, note: 'Cảm ơn', mine: false })
    expect(seen[2]).toMatchObject({ kind: 'redeem', to_name: emp.staff.display_name, title: 'Sách', amount: 40, mine: false })
    expect(JSON.stringify(seen)).not.toContain(emp.staff.uuid)
    for (const x of seen.slice(0, 2)) expect(JSON.stringify(x)).not.toContain(emp.staff.display_name)
    // Nothing older than two minutes, whatever is asked; nothing after "now".
    await t.db.query(`UPDATE rewards_domain_stargift SET created_at = now() - interval '10 minutes'`)
    expect((await t.client.get(`${R}/stream/?after=2020-01-01T00:00:00Z`)).json.map((x: any) => x.kind)).toEqual(['redeem'])
    expect((await t.client.get(`${R}/stream/?after=${encodeURIComponent(new Date(Date.now() + 5000).toISOString())}`)).json).toEqual([])
    expect((await t.client.get(`${R}/stream/?after=rubbish`)).json).toEqual([])
  })

  it('only gift managers make and delete star gifts; everyone sees them', async () => {
    const make = (fields: Record<string, string>, file: { name: string; data: Buffer; type: string } | null = { name: 'cup.png', data: PNG, type: 'image/png' }) => {
      const f = form(fields, file ?? undefined)
      return t.client.post(`${R}/gift-kinds/`, f.body, f.headers)
    }
    await login('staff.demo')
    expect((await make({ name: 'Cúp vàng', stars: '100', kind: 'crown' })).status).toBe(403)
    expect((await t.client.get(`${R}/gift-kinds/`)).json).toEqual([])

    await login('hr.demo')
    expect((await make({ name: 'Cúp vàng', stars: '100', kind: 'crown' }, null)).status).toBe(400)
    expect((await make({ name: 'Cúp vàng', stars: '100', kind: 'dance' })).status).toBe(400)
    expect((await make({ name: 'Cúp vàng', stars: '0', kind: 'crown' })).status).toBe(400)
    expect((await make({ name: 'Cúp vàng', stars: '100', kind: 'crown' }, { name: 'cup.txt', data: Buffer.from('hello'), type: 'text/plain' })).status).toBe(400)
    const made = await make({ name: ' Cúp vàng ', stars: '100', kind: 'crown' })
    expect(made.status).toBe(201)
    expect(made.json).toMatchObject({ name: 'Cúp vàng', stars: 100, kind: 'crown' })
    // One gift for each number of stars.
    expect((await make({ name: 'Cúp bạc', stars: '100', kind: 'box' })).status).toBe(400)

    await login('staff.demo')
    const list = (await t.client.get(`${R}/gift-kinds/`)).json
    expect(list).toHaveLength(1)
    expect((await t.client.get(list[0].picture_url)).status).toBe(200)
    expect((await t.client.delete(`${R}/gift-kinds/${list[0].uuid}/`)).status).toBe(403)

    await login('hr.demo')
    expect((await t.client.delete(`${R}/gift-kinds/${list[0].uuid}/`)).status).toBe(204)
    expect((await t.client.get(`${R}/gift-kinds/`)).json).toEqual([])
    expect((await t.client.delete(`${R}/gift-kinds/${list[0].uuid}/`)).status).toBe(404)
  })

  it('a person saves stars for one open gift', async () => {
    await login('staff.demo')
    expect((await t.client.get(`${R}/wallet/`)).json.wish).toBeNull()
    expect((await t.client.post(`${R}/wish/`, { gift_uuid: gift })).json).toEqual({ wish: gift })
    expect((await t.client.get(`${R}/wallet/`)).json.wish).toBe(gift)
    await login('other.demo')
    expect((await t.client.get(`${R}/wallet/`)).json.wish).toBeNull()
    await login('staff.demo')
    // A closed gift is no longer a goal, and cannot become one.
    await t.db.query('UPDATE rewards_domain_rewardgift SET active = false WHERE uuid = $1', [gift])
    expect((await t.client.get(`${R}/wallet/`)).json.wish).toBeNull()
    expect((await t.client.post(`${R}/wish/`, { gift_uuid: gift })).status).toBe(400)
    expect((await t.client.post(`${R}/wish/`, { gift_uuid: 'nope' })).status).toBe(400)
    await t.db.query('UPDATE rewards_domain_rewardgift SET active = true WHERE uuid = $1', [gift])
    expect((await t.client.post(`${R}/wish/`, { gift_uuid: null })).json).toEqual({ wish: null })
    expect((await t.client.get(`${R}/wallet/`)).json.wish).toBeNull()
  })
})
