// Port of leave_domain/test_unified_attendance.py (UnifiedAttendanceTests): one HR confirmation imports attendance
// and publishes the Team board.
import { beforeEach, describe, expect, it } from 'vitest'
import { BASE, type Seeded, XLSX, count, fixture_bytes, postMultipart, rows, seeded } from './test_support_b.js'

describe('UnifiedAttendanceTests', () => {
  let s: Seeded
  beforeEach(async () => { s = await seeded() })

  const upload = async (content?: Buffer, month = '2026-09') => {
    await s.as(s.users.hr)
    return postMultipart(s.t, BASE + 'upload-preview/', {
      team_uuid: s.alpha, month, title: 'Bảng công tháng', read_attendance: true,
      file: { filename: 'sample.xlsx', content: content ?? await fixture_bytes(), type: XLSX },
    })
  }
  const publish = async (draft: any, mappings?: Record<string, string>, user?: number, replace = false) => {
    await s.as(user ?? s.users.hr)
    return s.t.client.post(BASE + draft.uuid + '/publish/', { mappings: mappings ?? { '00001': s.employees.staff }, replace_existing: replace })
  }
  const records = () => count(s.t, 'leave_domain_attendancerecord')

  it('test_one_confirmation_commits_and_publishes_minimal_snapshot', async () => {
    const draft = (await upload()).json
    expect(await records()).toBe(0)
    expect(draft.attendance_preview).toBeTruthy()
    const result = await publish(draft)
    expect(result.status).toBe(200)
    expect(await records()).toBe(2)
    expect(result.json.attendance_preview).toBeNull()
    expect(result.json.preview.monthly_grid[0].total).toBe('0.5')
    expect(JSON.stringify(result.json.preview.monthly_grid)).not.toContain('punches')
    expect((await publish(draft)).json.version).toBe(1)
    expect(await records()).toBe(2)
    await s.as(s.users.staff)
    const shared = (await s.t.client.get(BASE + draft.uuid + '/')).json
    expect(shared.attendance_preview).toBeNull()
    expect(JSON.stringify(shared)).not.toContain('employee_options')
    expect(JSON.stringify(shared)).not.toContain('existing_days')
    expect(JSON.stringify(shared)).not.toContain('attendance_import')
  })

  it('test_bad_mapping_rolls_back_import_and_publication', async () => {
    const draft = (await upload()).json
    const result = await publish(draft, { '00001': s.employees.other })
    expect(result.status).toBe(400)
    expect(await records()).toBe(0)
    expect((await rows(s.t, 'SELECT version FROM leave_domain_teamattendanceboard'))[0].version).toBe(0)
    expect((await rows(s.t, 'SELECT published_at FROM leave_domain_teamattendancepublication'))[0].published_at).toBeNull()
  })

  it('test_stale_board_does_not_write_attendance', async () => {
    const first = (await upload()).json, stale = (await upload()).json
    expect((await publish(first)).status).toBe(200)
    const before = (await rows(s.t, 'SELECT version FROM leave_domain_attendancerecord ORDER BY uuid')).map(r => r.version)
    expect((await publish(stale, undefined, undefined, true)).status).toBe(409)
    expect((await rows(s.t, 'SELECT version FROM leave_domain_attendancerecord ORDER BY uuid')).map(r => r.version)).toEqual(before)
    expect((await rows(s.t, 'SELECT published_at FROM leave_domain_teamattendancepublication WHERE uuid = $1', [stale.uuid]))[0].published_at).toBeNull()
  })

  it('test_replacement_failure_does_not_publish', async () => {
    const first = (await upload()).json; await publish(first)
    const second = (await upload()).json
    expect((await publish(second)).status).toBe(409)
    expect((await rows(s.t, 'SELECT version FROM leave_domain_teamattendanceboard'))[0].version).toBe(1)
    expect((await publish(second, undefined, undefined, true)).json.version).toBe(2)
  })

  it('test_month_errors_and_permissions_fail_closed', async () => {
    expect((await upload(undefined, '2026-10')).status).toBe(400)
    const draft = (await upload(await fixture_bytes({ formula: true }))).json
    expect((await publish(draft)).status).toBe(400)
    expect((await publish(draft, undefined, s.users.leader)).status).toBe(403)
    await s.t.db.query('DELETE FROM auth_user_user_permissions WHERE user_id = $1', [s.users.hr])
    await s.t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [s.users.hr])
    await s.t.db.query(`INSERT INTO auth_user_user_permissions (user_id, permission_id) SELECT $1, p.id FROM auth_permission p
      JOIN django_content_type ct ON ct.id = p.content_type_id WHERE ct.app_label = 'leave_domain' AND p.codename = 'publish_team_attendance_board'`, [s.users.hr])
    expect((await publish(draft)).status).toBe(403)
    expect(await records()).toBe(0)
  })

  it('test_roster_scope_and_invalid_actor', async () => {
    await s.as(s.users.leader)
    expect((await s.t.client.get(BASE + 'roster/?team_uuid=' + s.beta)).status).toBe(404)
    expect((await s.t.client.get(BASE + 'roster/?team_uuid=' + s.alpha)).json.length).toBeGreaterThan(1)
    await s.as(s.users.staff)
    let data = (await s.t.client.get(BASE + 'roster/?team_uuid=' + s.alpha)).json
    expect(data.map((r: any) => r.code)).toEqual(['STF01'])
    // A Team capability alone must not imply leadership of the current Team.
    await s.t.db.query(`INSERT INTO auth_user_user_permissions (user_id, permission_id) SELECT $1, p.id FROM auth_permission p
      JOIN django_content_type ct ON ct.id = p.content_type_id WHERE ct.app_label = 'leave_domain' AND p.codename = 'view_team_actual_attendance'`, [s.users.staff])
    data = (await s.t.client.get(BASE + 'roster/?team_uuid=' + s.alpha)).json
    expect(data.map((r: any) => r.code)).toEqual(['STF01'])
    await s.t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users.staff])
    expect((await s.t.client.get(BASE + 'roster/?team_uuid=' + s.alpha)).status).toBe(403)
  })
})
