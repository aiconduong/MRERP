// Port of leave_domain/test_source_retention.py, RetentionAndReplacementTests over HTTP (upload / publish / download
// halves; the cleanup-service halves are also in test_source_retention.test.ts). patch('...timezone.now') becomes a
// temporary t.rt.now.
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { purge_expired_sources, source_path } from './source_retention.js'
import { BASE, PNG, type Seeded, XLSX, count, fixture_bytes, postMultipart, rawGet, rows, seeded } from './test_support_b.js'

/** timezone.make_aware(datetime(...)) in Asia/Bangkok */
const aware = (local: string) => new Date(`${local}+07:00`)

describe('RetentionAndReplacementTests', () => {
  let s: Seeded
  beforeEach(async () => { s = await seeded() })

  const upload = async (o: { period?: string; replacement?: string; team?: string; sheet?: boolean; user?: number } = {}) => {
    await s.as(o.user ?? s.users.hr)
    return postMultipart(s.t, BASE + 'upload-preview/', {
      team_uuid: o.team ?? s.alpha, month: o.sheet ? '2026-09' : '2026-10', title: 'Bảng kiểm thử', read_attendance: !!o.sheet,
      file: o.sheet ? { filename: 'test.xlsx', content: await fixture_bytes(), type: XLSX } : { filename: 'test.png', content: PNG, type: 'image/png' },
      period: o.period, replaces_uuid: o.replacement,
    })
  }
  const publish = async (draft: any, o: { sheet?: boolean } = {}) => {
    await s.as(s.users.hr)
    return s.t.client.post(BASE + draft.uuid + '/publish/', o.sheet ? { mappings: { '00001': s.employees.staff } } : {})
  }
  const age = async (uuid: string, o: { draft?: boolean } = {}) => {
    const older = aware('2026-01-31T09:30:00')
    if (o.draft) await s.t.db.query('UPDATE leave_domain_teamattendancepublication SET created_at = $2 WHERE uuid = $1', [uuid, older])
    else await s.t.db.query('UPDATE leave_domain_teamattendancepublication SET created_at = $2, published_at = $2 WHERE uuid = $1', [uuid, older])
    return aware('2026-04-30T09:30:00')
  }
  const patched = async <T>(at: Date, fn: () => Promise<T>): Promise<T> => {
    const before = s.t.rt.now
    s.t.rt.now = () => at
    try { return await fn() } finally { s.t.rt.now = before }
  }

  it('test_hr_can_replace_legacy_month_image_without_opening_new_month_image_uploads', async () => {
    const original = (await upload()).json
    expect((await publish(original)).status).toBe(200)
    expect((await upload({ period: 'month' })).status).toBe(400)
    const replacement = await upload({ period: 'month', replacement: original.uuid })
    expect(replacement.status).toBe(201)
    const published = await publish(replacement.json)
    expect(published.json.version).toBe(2)
    expect(published.json.period).toBe('month')
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(0)
    const response = await rawGet(s.t, original.download_url)
    expect(response.body.equals(PNG)).toBe(true)
    expect((await upload({ period: 'month', replacement: original.uuid })).status).toBe(409)
  })

  it('test_replacement_scope_privacy_permissions_and_stale_publish', async () => {
    const original = (await upload()).json
    expect((await upload({ period: 'month', replacement: original.uuid })).status).toBe(404)
    await publish(original)
    expect((await upload({ period: 'month', replacement: original.uuid, team: s.beta })).status).toBe(400)
    expect((await upload({ period: 'week-1', replacement: original.uuid })).status).toBe(400)
    for (const user of [s.users.staff, s.users.leader, s.users.ceo]) {
      expect((await upload({ period: 'month', replacement: original.uuid, user })).status).toBe(403)
    }
    const perm = `(SELECT p.id FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id
      WHERE ct.app_label = 'leave_domain' AND p.codename = 'publish_team_attendance_board')`
    const group = (await rows(s.t, 'SELECT group_id FROM auth_user_groups WHERE user_id = $1 ORDER BY group_id LIMIT 1', [s.users.hr]))[0].group_id
    await s.t.db.query(`DELETE FROM auth_group_permissions WHERE group_id = $1 AND permission_id = ${perm}`, [group])
    expect((await upload({ period: 'month', replacement: original.uuid })).status).toBe(403)
    await s.t.db.query(`INSERT INTO auth_group_permissions (group_id, permission_id) SELECT $1, ${perm}`, [group])
    await s.t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users.hr])
    expect((await upload({ period: 'month', replacement: original.uuid })).status).toBe(403)
    await s.t.db.query('UPDATE auth_user SET is_active = true WHERE id = $1', [s.users.hr])
    await s.t.db.query("UPDATE people_domain_employee SET employment_status = 'ended' WHERE uuid = $1", [s.employees.hr])
    expect((await upload({ period: 'month', replacement: original.uuid })).status).toBe(403)
    await s.t.db.query("UPDATE people_domain_employee SET employment_status = 'official' WHERE uuid = $1", [s.employees.hr])
    const first = (await upload({ period: 'month', replacement: original.uuid })).json
    const second = (await upload({ period: 'month', replacement: original.uuid })).json
    expect((await publish(first)).status).toBe(200)
    expect((await publish(second)).status).toBe(409)
  })

  it('test_expired_source_access_is_scoped_and_redacts_cache_before_cleanup', async () => {
    const original = (await upload()).json
    await publish(original)
    const now = await age(original.uuid)
    await patched(now, async () => {
      await s.as(s.users.staff)
      const detail = await s.t.client.get(BASE + original.uuid + '/')
      expect(detail.json.file_available).toBe(false)
      expect(detail.json).not.toHaveProperty('storage_key')
      expect((await s.t.client.get(original.download_url)).status).toBe(410)
      expect((await s.t.client.get(original.preview_url)).status).toBe(410)
      await s.as(s.users.other)
      expect((await s.t.client.get(original.download_url)).status).toBe(404)
      expect((await s.t.client.get(BASE + original.uuid + '/')).status).toBe(404)
      await s.t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users.staff])
      await s.as(s.users.staff)
      expect((await s.t.client.get(original.download_url)).status).toBe(403)
    })
  })

  it('test_dry_run_and_cleanup_preserve_workdays_import_and_version_history', async () => {
    const draft = (await upload({ period: 'month', sheet: true })).json
    expect((await publish(draft, { sheet: true })).status).toBe(200)
    const now = await age(draft.uuid)
    const load = async () => (await rows(s.t, 'SELECT * FROM leave_domain_teamattendancepublication WHERE uuid = $1', [draft.uuid]))[0]
    let item = await load()
    const records = await rows(s.t, 'SELECT uuid, data, version, batch_id FROM leave_domain_attendancerecord ORDER BY uuid')
    const grid = item.preview.monthly_grid
    const file = await s.t.run(() => source_path(item.storage_key))
    expect(existsSync(file)).toBe(true)
    expect(item.preview.sheets.length).toBeTruthy()
    let report = await s.t.run(() => purge_expired_sources({ dry_run: true, now }))
    expect(report.expired).toBe(1)
    expect(report.purged).toBe(0)
    expect(existsSync(file)).toBe(true)
    await patched(now, async () => {
      const detail = (await s.t.client.get(BASE + item.uuid + '/')).json
      expect(detail.preview).not.toHaveProperty('sheets')
      expect(detail.preview.monthly_grid).toEqual(grid)
    })
    report = await s.t.run(() => purge_expired_sources({ now }))
    expect(report.purged).toBe(1)
    expect(report.bytes_removed).toBeGreaterThan(0)
    expect(existsSync(file)).toBe(false)
    item = await load()
    expect(item.preview.monthly_grid).toEqual(grid)
    expect(item.preview).not.toHaveProperty('sheets')
    expect(item.version).toBe(1)
    expect(item.file_deleted_at).toBeTruthy()
    expect(await rows(s.t, 'SELECT uuid, data, version, batch_id FROM leave_domain_attendancerecord ORDER BY uuid')).toEqual(records)
    const batch = (await rows(s.t, 'SELECT source FROM leave_domain_attendanceimport WHERE uuid = $1', [item.attendance_import_id]))[0]
    expect(batch.source.employees.length).toBeTruthy()
    expect((await s.t.run(() => purge_expired_sources({ now }))).purged).toBe(0)
    expect(await count(s.t, 'people_domain_auditevent', "action = 'attendance.source.expired'")).toBe(1)
  })

  it('test_old_draft_cannot_publish_and_cleanup_does_not_touch_new_drafts', async () => {
    const old = (await upload()).json
    const now = await age(old.uuid, { draft: true })
    const fresh = (await upload({ period: 'week-1' })).json
    await patched(now, async () => {
      expect((await publish(old)).status).toBe(410)
      expect((await publish(fresh)).status).toBe(200)
    })
    expect((await s.t.run(() => purge_expired_sources({ now }))).purged).toBe(1)
    expect((await rows(s.t, 'SELECT published_at FROM leave_domain_teamattendancepublication WHERE uuid = $1', [old.uuid]))[0].published_at).toBeNull()
    const key = (await rows(s.t, 'SELECT storage_key FROM leave_domain_teamattendancepublication WHERE uuid = $1', [fresh.uuid]))[0].storage_key
    expect(existsSync(await s.t.run(() => source_path(key)))).toBe(true)
  })

  it('test_source_with_live_reference_is_not_deleted', async () => {
    const original = (await upload()).json
    await publish(original)
    const now = await age(original.uuid)
    const old = (await rows(s.t, `SELECT p.*, b.month FROM leave_domain_teamattendancepublication p
      JOIN leave_domain_teamattendanceboard b ON b.uuid = p.board_id WHERE p.uuid = $1`, [original.uuid]))[0]
    const board = randomUUID()
    await s.t.db.query(`INSERT INTO leave_domain_teamattendanceboard (created_at, updated_at, uuid, month, version, team_id, period)
      VALUES (now(), now(), $1, $2, 1, $3, 'month')`, [board, old.month, s.beta])
    await s.t.db.query(`INSERT INTO leave_domain_teamattendancepublication (created_at, updated_at, uuid, title, note, filename, storage_key,
        content_type, size, preview, published_at, baseline_version, version, board_id, created_by_id, attendance_import_id, file_deleted_at)
      VALUES (now(), now(), $1, 'Nguồn dùng chung', '', $2, $3, $4, $5, '{}', $6, 0, 1, $7, $8, NULL, NULL)`,
      [randomUUID(), old.filename, old.storage_key, old.content_type, old.size, now, board, s.users.hr])
    const report = await s.t.run(() => purge_expired_sources({ now }))
    expect(report.deferred_shared).toBe(1)
    expect(report.purged).toBe(0)
    expect(existsSync(await s.t.run(() => source_path(old.storage_key)))).toBe(true)
  })
})
