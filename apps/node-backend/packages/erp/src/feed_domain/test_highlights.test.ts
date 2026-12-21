// Port of feed_domain/test_highlights.py (FeedHighlightsTests, FeedFilterTests).
// User 03/12/2026 (ADR-0131): Bảng tin shows this month's birthdays and the last 30 days' newcomers, and filters posts
// by "Thông báo chính thức" / "Team của tôi". Birthdays never expose the year.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { register } from './urls.js'

seedDeps.make_password = () => 'pbkdf2_sha256$1000$testsalt$fast-test-hash'

const TODAY = '2026-12-03'
const day = (offset: number) => { const d = new Date(`${TODAY}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10) }

function multipart(fields: Record<string, unknown>) {
  const boundary = 'BoUnDaRyerpfeedhighlights'
  const parts = Object.entries(fields).map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${String(v)}\r\n`)
  return { body: Buffer.from(parts.join('') + `--${boundary}--\r\n`), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

async function setup(media: string) {
  const t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
  await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
  return t
}

const helpers = (t: TestApp) => {
  const uid = async (username: string) => (await t.db.query<{ id: number }>('SELECT id FROM auth_user WHERE username = $1', [username])).rows[0].id
  const employee = async (username: string) => (await t.db.query<{ uuid: string; team_id: string | null }>(
    'SELECT e.uuid, e.team_id FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id WHERE u.username = $1', [username])).rows[0]
  const login_as = async (username: string) => { const id = await uid(username); await t.client.login(id); return id }
  const set_fields = async (username: string, fields: Record<string, unknown>) => {
    const e = await employee(username)
    const keys = Object.keys(fields)
    await t.db.query(`UPDATE people_domain_employee SET ${keys.map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE uuid = $${keys.length + 1}`, [...keys.map(k => fields[k]), e.uuid])
    return e
  }
  return { uid, employee, login_as, set_fields }
}

describe('FeedHighlightsTests', () => {
  let t: TestApp
  let media: string
  let h: ReturnType<typeof helpers>
  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'feed-media-'))
    t = await setup(media)
    // mock.patch("feed_domain.highlights.timezone.localdate", return_value=TODAY)
    t.rt.now = () => new Date(`${TODAY}T05:00:00Z`)
    h = helpers(t)
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  it('test_birthdays_this_month_without_year', async () => {
    await h.set_fields('staff.demo', { date_of_birth: '1998-12-03', joined_on: day(-2) })
    await h.set_fields('other.demo', { date_of_birth: '1995-12-27', joined_on: day(-31) })
    await h.set_fields('leader.demo', { date_of_birth: '1990-11-30', joined_on: day(5) })
    await h.login_as('other.demo')
    const response = await t.client.get('/api/v1/feed/highlights/')
    expect(response.status).toBe(200)
    const birthdays = response.json.birthdays
    expect(birthdays.map((item: any) => item.employee_uuid)).toEqual([(await h.employee('staff.demo')).uuid, (await h.employee('other.demo')).uuid])
    expect(birthdays[0].day).toBe(3)
    expect(birthdays[0].month).toBe(12)
    expect(birthdays[0].is_today).toBe(true)
    expect(birthdays[1].is_today).toBe(false)
    const body = JSON.stringify(response.json)
    expect(body).not.toContain('1998')
    expect(body).not.toContain('date_of_birth')
  })

  it('test_two_highest_mre_codes_are_the_newcomers_never_an_admin', async () => {
    // User 16/12/2026: "người mới luôn là 2 nhân sự mới nhất (mã số MRE00 càng cao)", however long ago they joined.
    await h.set_fields('staff.demo', { employee_code: 'MRE098', joined_on: day(-400) })
    await h.set_fields('other.demo', { employee_code: 'MRE105', joined_on: day(-90) })
    await h.set_fields('leader.demo', { employee_code: 'MRE1000', joined_on: day(-1) })
    await h.login_as('staff.demo')
    const ids = async () => (await t.client.get('/api/v1/feed/highlights/')).json.newcomers.map((item: any) => item.employee_uuid)
    expect(await ids()).toEqual([(await h.employee('leader.demo')).uuid, (await h.employee('other.demo')).uuid])
    const admin = await h.uid('leader.demo')
    await t.db.query('UPDATE auth_user SET is_superuser = true WHERE id = $1', [admin])
    expect(await ids()).toEqual([(await h.employee('other.demo')).uuid, (await h.employee('staff.demo')).uuid])
    await t.db.query('UPDATE auth_user SET is_superuser = false, is_staff = true WHERE id = $1', [admin])
    expect(await ids()).toEqual([(await h.employee('other.demo')).uuid, (await h.employee('staff.demo')).uuid])
    await h.set_fields('other.demo', { employment_status: 'terminated' })
    expect(await ids()).toEqual([(await h.employee('staff.demo')).uuid])
    // Prod 16/12/2026: the newest codes may have no join date yet; they are still listed, with joined_on null.
    await h.set_fields('staff.demo', { joined_on: null })
    const listed = (await t.client.get('/api/v1/feed/highlights/')).json.newcomers
    expect(listed.map((item: any) => [item.employee_uuid, item.joined_on])).toEqual([[(await h.employee('staff.demo')).uuid, null]])
  })

  it('test_people_who_left_are_not_listed', async () => {
    await h.set_fields('staff.demo', { date_of_birth: '1998-12-10', joined_on: TODAY, employment_status: 'terminated' })
    await h.login_as('other.demo')
    const response = await t.client.get('/api/v1/feed/highlights/')
    const ids = new Set([...response.json.birthdays, ...response.json.newcomers].map((item: any) => item.employee_uuid))
    expect(ids.has((await h.employee('staff.demo')).uuid)).toBe(false)
  })

  it('test_inactive_employment_and_missing_capability_are_denied', async () => {
    const user = await h.login_as('staff.demo')
    await h.set_fields('staff.demo', { employment_status: 'paused' })
    expect((await t.client.get('/api/v1/feed/highlights/')).status).toBe(403)
    await h.set_fields('staff.demo', { employment_status: 'official' })
    await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [user])
    expect((await t.client.get('/api/v1/feed/highlights/')).status).toBe(403)
    t.client.logout()
    expect([401, 403]).toContain((await t.client.get('/api/v1/feed/highlights/')).status)
  })
})

describe('FeedFilterTests', () => {
  let t: TestApp
  let media: string
  let h: ReturnType<typeof helpers>
  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'feed-media-'))
    t = await setup(media)
    h = helpers(t)
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  const post = async (overrides: Record<string, unknown> = {}) => {
    const m = multipart({ content: 'Tin', company_scope: 'true', employee_uuids: '[]', team_uuids: '[]', is_official: 'false', ...overrides })
    const response = await t.client.post('/api/v1/feed/posts/', m.body, m.headers)
    expect(response.status, JSON.stringify(response.json)).toBe(201)
    return response.json.uuid as string
  }

  it('test_official_and_my_team_filters_stay_inside_visible_posts', async () => {
    await h.login_as('hr.demo')
    const official = await post({ content: 'Chính thức', is_official: 'true' })
    await h.login_as('staff.demo')
    const team = (await h.employee('staff.demo')).team_id
    const normal = await post({ content: 'Công ty' })
    const team_post = await post({ content: 'Team', company_scope: 'false', team_uuids: JSON.stringify([team]) })

    const listed = async (query: string) => (await t.client.get(`/api/v1/feed/posts/${query}`)).json.results.map((item: any) => item.uuid)
    expect(new Set(await listed(''))).toEqual(new Set([official, normal, team_post]))
    expect(await listed('?filter=official')).toEqual([official])
    expect(await listed('?filter=team')).toEqual([team_post])
    expect((await t.client.get('/api/v1/feed/posts/?filter=bogus')).status).toBe(400)

    // Someone outside the Team still gets nothing from the Team filter.
    await h.login_as('other.demo')
    expect(await listed('?filter=team')).not.toContain(team_post)
    expect(await listed('')).not.toContain(team_post)
  })
})
