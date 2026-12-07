// Port of task_domain/test_ui_options.py (TaskUIOptionsTests).
import { beforeEach, describe, expect, it } from 'vitest'
import { seedDemo } from '../config/testing.js'
import { type TestApp, erpTestApp, makeLeader } from '../platform/testing.js'
import { register } from './urls.js'

const PASSWORD = 'Test-only-1234!'

describe('TaskUIOptionsTests', () => {
  let t: TestApp
  let seed: Awaited<ReturnType<typeof seedDemo>>

  beforeEach(async () => {
    t = await erpTestApp([register])
    seed = await seedDemo(t.db, PASSWORD)
  })

  const actor = async (username: string) => {
    await t.client.login(seed.users[username])
    return seed.users[username]
  }
  const options = () => t.client.get('/api/v1/tasks/tasks/assignment-options/')
  const team_of = async (employee: string) => (await t.db.query<{ team_id: string | null }>('SELECT team_id FROM people_domain_employee WHERE uuid = $1', [employee])).rows[0].team_id

  async function make_task(o: { title: string; creator: string; assignee: string; due_at: Date }) {
    return (await t.db.query<{ uuid: string }>(
      `INSERT INTO task_domain_task (created_at, updated_at, uuid, title, description, due_at, progress, status, review_note, accepted_at, scheduled_for,
         version, accepted_by_id, assignee_id, creator_id, goal_id, recurrence_id, team_id)
       VALUES (now(), now(), gen_random_uuid(), $1, '', $2, 0, 'in_progress', '', NULL, NULL, 1, NULL, $3, $4, NULL, NULL, $5) RETURNING uuid`,
      [o.title, o.due_at, o.assignee, o.creator, await team_of(o.assignee)])).rows[0]
  }

  it('test_options_are_minimal_and_scoped_to_led_teams', async () => {
    await actor('leader.demo')
    const response = await options()
    expect(response.status).toBe(200)
    const team_id = await team_of(seed.employees['leader.demo'])
    expect(new Set(response.json.teams.map((item: any) => item.uuid))).toEqual(new Set([team_id]))
    expect(response.json.assignees.length).toBeGreaterThan(0)
    for (const person of response.json.assignees) {
      expect(person.team).toBe(team_id)
      expect(new Set(Object.keys(person))).toEqual(new Set(['uuid', 'display_name', 'employee_code', 'team', 'team_name']))
    }
    const other = seed.employees['other.demo']
    expect(response.json.assignees.map((item: any) => item.uuid)).not.toContain(other)
    await makeLeader(t.db, (await team_of(other))!, seed.employees['leader.demo'])
    const expanded = (await options()).json
    expect(expanded.assignees.map((item: any) => item.uuid)).toContain(other)
  })

  it('test_personal_options_and_ceo_no_self_assignment', async () => {
    for (const username of ['staff.demo', 'hr.demo']) {
      await actor(username)
      const data = (await options()).json
      const employee = seed.employees[username]
      const expected = (await team_of(employee)) ? [employee] : []
      expect(data.assignees.map((item: any) => item.uuid)).toEqual(expected)
      expect(data.teams).toEqual([])
    }
    await actor('ceo.demo')
    const ids = (await options()).json.assignees.map((item: any) => item.uuid)
    expect(ids).not.toContain(seed.employees['ceo.demo'])
    expect(ids).toContain(seed.employees['other.demo'])
  })

  it('test_paused_employee_is_not_an_assignment_option', async () => {
    const staff = seed.employees['staff.demo']
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'paused' WHERE uuid = $1", [staff])
    await actor('leader.demo')
    expect((await options()).json.assignees.map((item: any) => item.uuid)).not.toContain(staff)
  })

  it('test_options_reject_missing_capability_and_invalid_account_employment', async () => {
    const user = await actor('staff.demo')
    await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [user])
    expect((await options()).status).toBe(403)
    const leader = await actor('leader.demo')
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [leader])
    expect((await options()).status).toBe(403)
    await actor('hr.demo')
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [seed.employees['hr.demo']])
    expect((await options()).status).toBe(403)
  })

  it('test_task_action_flags_follow_existing_rules_and_completed_lock', async () => {
    await actor('leader.demo')
    const task = await make_task({ title: 'Chuẩn bị báo cáo', creator: seed.employees['leader.demo'], assignee: seed.employees['staff.demo'], due_at: new Date(Date.now() + 86400_000) })
    const path = `/api/v1/tasks/tasks/${task.uuid}/`
    let data = (await t.client.get(path)).json
    expect(data.can_edit).toBe(true)
    expect(data.can_add_brief).toBe(true)
    expect(data.can_add_evidence).toBe(false)
    expect(data.can_submit).toBe(false)
    await actor('staff.demo')
    data = (await t.client.get(path)).json
    expect(data.can_edit).toBe(false)
    expect(data.can_add_brief).toBe(false)
    expect(data.can_add_evidence).toBe(true)
    expect(data.can_submit).toBe(true)
    expect((await t.client.patch(path, { title: 'Không được sửa' })).status).toBe(403)
    await actor('other.demo')
    expect((await t.client.get(path)).status).toBe(404)
    await t.db.query("UPDATE task_domain_task SET status = 'completed' WHERE uuid = $1", [task.uuid])
    await actor('leader.demo')
    data = (await t.client.get(path)).json
    expect(data.can_edit).toBe(false)
    expect(data.can_review).toBe(false)
    expect(data.can_submit).toBe(false)
    // TaskSerializer.Meta.fields order.
    expect(Object.keys(data)).toEqual([
      'uuid', 'title', 'description', 'creator', 'creator_name', 'assignee', 'assignee_name', 'assignee_code', 'team', 'team_name', 'goal',
      'goal_title', 'due_at', 'progress', 'status', 'status_label', 'review_note', 'recurrence', 'scheduled_for', 'version', 'attachments',
      'can_submit', 'can_review', 'can_edit', 'can_add_brief', 'can_add_evidence', 'created_at', 'updated_at',
    ])
  })

  it('test_recurrence_commands_are_hidden_from_non_creator', async () => {
    await actor('leader.demo')
    const staff = seed.employees['staff.demo']
    const recurrence = (await t.db.query<{ uuid: string }>(
      `INSERT INTO task_domain_recurrence (created_at, updated_at, uuid, title, description, frequency, "interval", start_at, next_occurrence_at,
         anchor_day, deadline_offset_minutes, end_date, status, assignee_id, creator_id, goal_id, team_id)
       VALUES (now(), now(), gen_random_uuid(), 'Báo cáo tuần', '', 'weekly', 1, now(), now(), NULL, 60, NULL, 'active', $1, $2, NULL, $3) RETURNING uuid`,
      [staff, seed.employees['leader.demo'], await team_of(staff)])).rows[0]
    const path = `/api/v1/tasks/recurrences/${recurrence.uuid}/`
    expect((await t.client.get(path)).json.can_manage).toBe(true)
    await actor('staff.demo')
    expect((await t.client.get(path)).json.can_manage).toBe(false)
    expect((await t.client.post(path + 'pause/')).status).toBe(403)
  })
})
