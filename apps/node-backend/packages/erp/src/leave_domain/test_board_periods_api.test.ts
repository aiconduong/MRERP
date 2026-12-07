// Port of leave_domain/test_board_periods.py, WeeklyBoardTests (the HTTP half; CalendarPeriodTests are in
// test_board_periods.test.ts).
import { beforeEach, describe, expect, it } from 'vitest'
import { board_periods } from './board_periods.js'
import { BASE, PNG, type Seeded, XLSX, count, fixture_bytes, postMultipart, seeded } from './test_support_b.js'

describe('WeeklyBoardTests', () => {
  let s: Seeded
  beforeEach(async () => { s = await seeded() })

  const upload = async (period = 'week-1', o: { user?: number; team?: string; sheet?: boolean; month?: string } = {}) => {
    await s.as(o.user ?? s.users.hr)
    return postMultipart(s.t, BASE + 'upload-preview/', {
      team_uuid: o.team ?? s.alpha, month: o.month ?? '2026-10', period, title: 'Bảng công kiểm thử', read_attendance: false,
      file: o.sheet ? { filename: 'sample.xlsx', content: await fixture_bytes(), type: XLSX } : { filename: 'sample.png', content: PNG, type: 'image/png' },
    })
  }
  const publish = async (draft: any) => {
    await s.as(s.users.hr)
    return s.t.client.post(BASE + draft.uuid + '/publish/')
  }
  const listing = async (period: string, user?: number) => {
    await s.as(user ?? s.users.staff)
    return s.t.client.get(`${BASE}?team_uuid=${s.alpha}&month=2026-10&period=${period}`)
  }

  it('test_period_lists_and_versions_are_independent_and_images_do_not_write_workdays', async () => {
    const first = (await upload()).json
    const stale = (await upload()).json
    const second = (await upload('week-2')).json
    const monthly = (await upload('month', { sheet: true })).json
    for (const item of [first, second, monthly]) expect((await publish(item)).json.version).toBe(1)
    expect((await publish(stale)).status).toBe(409)
    expect((await publish(second)).json.version).toBe(1)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(0)
    for (const key of ['week-1', 'week-2', 'month']) {
      const response = await listing(key)
      expect(response.json.length).toBe(1)
      expect(response.json[0].period).toBe(key)
    }
    expect((await listing('head')).json).toEqual([])
    const newer = (await upload()).json
    expect((await publish(newer)).json.version).toBe(2)
    expect((await listing('week-1')).json.map((r: any) => r.version)).toEqual([2, 1])
    expect((await listing('week-2')).json[0].version).toBe(1)
    expect((await listing('month')).json[0].version).toBe(1)
  })

  it('test_invalid_period_or_source_is_rejected_before_storing', async () => {
    expect((await upload('week-5')).status).toBe(400)
    expect((await upload('head', { month: '2026-06' })).status).toBe(400)
    expect((await upload('week-1', { sheet: true })).status).toBe(400)
    expect((await upload('month')).status).toBe(400)
    expect(await count(s.t, 'leave_domain_teamattendanceboard')).toBe(0)
    expect((await listing('week-99')).status).toBe(400)
  })

  it('test_weekly_permissions_draft_privacy_fields_and_file_scope', async () => {
    for (const user of [s.users.staff, s.users.leader, s.users.ceo]) expect((await upload('week-1', { user })).status).toBe(403)
    const draft = (await upload()).json
    expect((await listing('week-1')).json).toEqual([])
    expect((await s.t.client.get(draft.preview_url)).status).toBe(404)
    await publish(draft)
    for (const user of [s.users.staff, s.users.leader, s.users.hr, s.users.ceo]) {
      const row = (await listing('week-1', user)).json[0]
      expect(row).not.toHaveProperty('storage_key')
      expect(row).not.toHaveProperty('attendance_import')
      expect(row).not.toHaveProperty('preview')
    }
    expect((await listing('week-1', s.users.other)).status).toBe(404)
    expect((await s.t.client.get(draft.download_url)).status).toBe(404)
    await s.t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users.staff])
    expect((await listing('week-1')).status).toBe(403)
    await s.t.db.query('UPDATE auth_user SET is_active = true WHERE id = $1', [s.users.staff])
    await s.t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [s.employees.staff])
    expect((await listing('week-1')).status).toBe(403)
    await s.t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [s.users.staff])
    expect((await listing('week-1')).status).toBe(403)
  })

  it('test_options_are_authorized_and_calendar_keys_match_lists', async () => {
    await s.as(s.users.hr)
    const response = await s.t.client.get(BASE + 'options/?month=2026-10')
    expect(response.status).toBe(200)
    expect(response.json.periods).toEqual(board_periods('2026-10'))
    expect((await s.t.client.get(BASE + 'options/?month=bad')).status).toBe(400)
    await s.t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [s.users.staff])
    await s.as(s.users.staff)
    expect((await s.t.client.get(BASE + 'options/?month=2026-10')).status).toBe(403)
  })
})
