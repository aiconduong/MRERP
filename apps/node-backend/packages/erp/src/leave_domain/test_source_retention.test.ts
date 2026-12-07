// Port of leave_domain/test_source_retention.py. RetentionCalendarTests as is; the cleanup tests of
// RetentionAndReplacementTests are ported at the service level with publication rows built directly (their upload /
// publish / download halves drive team_attendance and are ported with it).
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeTeam, makeUser } from '../platform/testing.js'
import { expires_at, purge_expired_sources, source_available, source_path } from './source_retention.js'

/** timezone.make_aware(datetime.fromisoformat(...)) in Asia/Bangkok */
const aware = (s: string) => new Date(s + '+07:00')

describe('RetentionCalendarTests', () => {
  it('test_three_calendar_months_and_exact_boundary', () => {
    for (const [start, end] of [['2026-01-31', '2026-04-30'], ['2026-11-30', '2027-02-28'], ['2027-11-30', '2028-02-29'], ['2026-07-06', '2026-10-06']]) {
      const posted = aware(start + 'T09:30:00'), expiry = aware(end + 'T09:30:00')
      const item = { published_at: posted, created_at: posted, file_deleted_at: null }
      expect(expires_at(item).getTime(), start).toBe(expiry.getTime())
      expect(source_available(item, expiry)).toBe(false)
    }
  })

  it('test_namespace_rejects_other_modules_and_traversal', () => {
    for (const key of ['documents/' + 'a'.repeat(32) + '.xlsx', 'attendance-team/../docs.xlsx', '/attendance-team/' + 'a'.repeat(32) + '.png', 'attendance-team/source.png']) {
      expect(() => source_path(key)).toThrow()
    }
  })
})

describe('RetentionAndReplacementTests (cleanup service)', () => {
  let t: TestApp, hr: number, alpha: string, beta: string, media: string
  const older = aware('2026-01-31T09:30:00'), now = aware('2026-04-30T09:30:00')

  beforeEach(async () => {
    t = await erpTestApp([])
    media = mkdtempSync(path.join(tmpdir(), 'erp-leave-media-'))
    mkdirSync(path.join(media, 'attendance-team'))
    t.rt.config = { ...t.rt.config, extra: { MRERP_MEDIA_ROOT: media } }
    hr = await makeUser(t.db, { username: 'hr.demo' })
    alpha = await makeTeam(t.db, { code: 'ALPHA' }); beta = await makeTeam(t.db, { code: 'BETA' })
  })

  async function board(team: string) {
    const uuid = randomUUID()
    await t.db.query(`INSERT INTO leave_domain_teamattendanceboard (created_at, updated_at, uuid, month, version, team_id, period)
      VALUES (now(), now(), $1, '2026-10-01', 1, $2, 'month')`, [uuid, team])
    return uuid
  }
  async function publication(o: { board: string; key?: string; published?: Date | null; created?: Date; preview?: object; version?: number; bytes?: string }) {
    const uuid = randomUUID()
    const key = o.key ?? `attendance-team/${randomUUID().replace(/-/g, '')}.png`
    if (!o.key) writeFileSync(path.join(media, key), o.bytes ?? 'PNGDATA')
    await t.db.query(`INSERT INTO leave_domain_teamattendancepublication (created_at, updated_at, uuid, title, note, filename, storage_key,
        content_type, size, preview, published_at, baseline_version, version, board_id, created_by_id, attendance_import_id, file_deleted_at)
      VALUES ($1, $1, $2, 'Bảng kiểm thử', '', 'test.png', $3, 'image/png', 7, $4, $5, 0, $6, $7, $8, NULL, NULL)`,
      [o.created ?? older, uuid, key, JSON.stringify(o.preview ?? {}), o.published === undefined ? older : o.published, o.version ?? 1, o.board, hr])
    return { uuid, key }
  }
  const row = async (uuid: string) => (await t.db.query<any>('SELECT * FROM leave_domain_teamattendancepublication WHERE uuid = $1', [uuid])).rows[0]

  it('test_dry_run_and_cleanup_preserve_workdays_import_and_version_history', async () => {
    const grid = { rows: [['00001', '0.5']] }
    const item = await publication({ board: await board(alpha), preview: { monthly_grid: grid, sheets: [{ name: 'S' }], attendance_notice: 'n' } })
    const file = await t.run(() => source_path(item.key))
    expect(existsSync(file)).toBe(true)
    let report = await t.run(() => purge_expired_sources({ dry_run: true, now }))
    expect(report.expired).toBe(1)
    expect(report.purged).toBe(0)
    expect(existsSync(file)).toBe(true)
    report = await t.run(() => purge_expired_sources({ now }))
    expect(report.purged).toBe(1)
    expect(report.bytes_removed).toBeGreaterThan(0)
    expect(existsSync(file)).toBe(false)
    const after = await row(item.uuid)
    expect(after.preview).toEqual({ monthly_grid: grid, attendance_notice: 'n' })
    expect(after.version).toBe(1)
    expect(after.file_deleted_at).toBeTruthy()
    expect((await t.run(() => purge_expired_sources({ now }))).purged).toBe(0)
    const audits = (await t.db.query<any>("SELECT * FROM people_domain_auditevent WHERE action = 'attendance.source.expired'")).rows
    expect(audits.length).toBe(1)
    expect(audits[0].changes).toEqual({ retention_months: 3, file_bytes: 7 })
    expect(audits[0].target_type).toBe('TeamAttendancePublication')
  })

  it('test_old_draft_cannot_publish_and_cleanup_does_not_touch_new_drafts (cleanup half)', async () => {
    const b = await board(alpha)
    const old = await publication({ board: b, published: null, version: 0 })
    const fresh = await publication({ board: b, published: null, version: 0, created: aware('2026-04-29T09:30:00') })
    expect((await t.run(() => purge_expired_sources({ now }))).purged).toBe(1)
    expect((await row(old.uuid)).published_at).toBeNull()
    expect(existsSync(await t.run(() => source_path(fresh.key)))).toBe(true)
  })

  it('test_source_with_live_reference_is_not_deleted', async () => {
    const old = await publication({ board: await board(alpha) })
    const live = await publication({ board: await board(beta), key: old.key, published: now, version: 1 })
    const report = await t.run(() => purge_expired_sources({ now }))
    expect(report.deferred_shared).toBe(1)
    expect(report.purged).toBe(0)
    expect(existsSync(await t.run(() => source_path(live.key)))).toBe(true)
  })
})
