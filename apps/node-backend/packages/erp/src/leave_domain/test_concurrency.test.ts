// Port of leave_domain/test_concurrency.py (AttendanceAndLeaveConcurrencyTests). Each case races two requests on
// separate PostgreSQL connections (row locks), so it needs a real server: TEST_PG_URL (platform/testing_pg.ts), else
// skipped like Django's skipUnlessDBFeature('has_select_for_update') on a database without row locks.
import { afterEach, describe, expect, it } from 'vitest'
import { TEST_PG_URL, type RealPgDb, realPgDb } from '../platform/testing_pg.js'
import { BASE, PNG, type Seeded, postMultipart, seeded } from './test_support_b.js'

describe.skipIf(!TEST_PG_URL)('AttendanceAndLeaveConcurrencyTests', () => {
  let db: RealPgDb | null = null
  afterEach(async () => { await db?.drop(); db = null })

  async function setUp(): Promise<Seeded> {
    db = await realPgDb()
    return seeded({ db })
  }

  /** Two requests at once (Barrier(2) + two threads), each on its own pooled connection; sorted status codes. */
  async function race(s: Seeded, user: number, urls: string[], payload: Record<string, unknown> = {}) {
    await s.as(user)
    const codes = await Promise.all(urls.map(url => s.t.client.post(url, payload).then(r => r.status)))
    return codes.sort((a, b) => a - b)
  }

  async function draft(s: Seeded, replaces?: string): Promise<string> {
    await s.as(s.users.hr)
    const r = await postMultipart(s.t, BASE + 'upload-preview/', {
      team_uuid: s.alpha, month: '2026-10', period: 'week-1', title: 'Bảng công giả kiểm thử',
      file: { filename: 'qa.png', content: PNG, type: 'image/png' }, replaces_uuid: replaces,
    })
    expect(r.status, r.text).toBe(201)
    return r.json.uuid
  }

  const one = async (s: Seeded, sql: string, p: unknown[] = []) => (await s.t.db.query<any>(sql, p)).rows

  it('test_two_initial_publications_only_one_becomes_current', async () => {
    const s = await setUp()
    const drafts = [await draft(s), await draft(s)]
    expect(await race(s, s.users.hr, drafts.map(u => BASE + u + '/publish/'))).toEqual([200, 409])
    const [published] = await one(s, `SELECT p.version, b.version AS board_version FROM leave_domain_teamattendancepublication p
      JOIN leave_domain_teamattendanceboard b ON b.uuid = p.board_id WHERE p.published_at IS NOT NULL`)
    expect(published).toEqual({ version: 1, board_version: 1 })
    expect((await one(s, "SELECT count(*)::int AS n FROM people_domain_auditevent WHERE action = 'attendance.board.published'"))[0].n).toBe(1)
    expect((await one(s, 'SELECT count(*)::int AS n FROM leave_domain_attendancerecord'))[0].n).toBe(0)
  })

  it('test_two_replacements_preserve_old_image_and_one_new_version', async () => {
    const s = await setUp()
    const first = await draft(s)
    await s.as(s.users.hr)
    expect((await s.t.client.post(BASE + first + '/publish/')).status).toBe(200)
    const drafts = [await draft(s, first), await draft(s, first)]
    expect(await race(s, s.users.hr, drafts.map(u => BASE + u + '/publish/'))).toEqual([200, 409])
    const versions = (await one(s, 'SELECT version FROM leave_domain_teamattendancepublication WHERE published_at IS NOT NULL ORDER BY version')).map(r => r.version)
    expect(versions).toEqual([1, 2])
    expect((await one(s, `SELECT b.version FROM leave_domain_teamattendancepublication p
      JOIN leave_domain_teamattendanceboard b ON b.uuid = p.board_id WHERE p.uuid = $1`, [first]))[0].version).toBe(2)
    const [winner] = await one(s, 'SELECT uuid FROM leave_domain_teamattendancepublication WHERE version = 2')
    // Retrying the winner is idempotent and does not create version 3.
    await s.as(s.users.hr)
    expect((await s.t.client.post(BASE + winner.uuid + '/publish/')).status).toBe(200)
    expect((await one(s, "SELECT count(*)::int AS n FROM people_domain_auditevent WHERE action = 'attendance.board.published'"))[0].n).toBe(2)
  })

  it('test_two_approvals_only_one_review_and_notification', async () => {
    const s = await setUp()
    await s.as(s.users.staff)
    const created = await s.t.client.post('/api/v1/leave/requests/', { start_date: '2026-10-08', end_date: '2026-10-08', reason: 'Kiểm thử' })
    expect(created.status, created.text).toBe(201)
    const url = '/api/v1/leave/requests/' + created.json.uuid + '/review/'
    expect(await race(s, s.users.leader, [url, url], { decision: 'approved' })).toEqual([200, 400])
    const [item] = await one(s, 'SELECT status, version FROM leave_domain_leaverequest WHERE uuid = $1', [created.json.uuid])
    expect([item.status, item.version]).toEqual(['approved', 2])
    expect((await one(s, "SELECT count(*)::int AS n FROM people_domain_auditevent WHERE action = 'leave.request.reviewed'"))[0].n).toBe(1)
    expect((await one(s, "SELECT count(*)::int AS n FROM dashboard_domain_notification WHERE deduplication_key LIKE 'leave-reviewed:%'"))[0].n).toBe(1)
  })
})
