// Port of task_domain/tests.py (TaskApiTests). seed_demo accounts come from config/testing.seedDemo; APIClient
// force_authenticate is a real session login (client.login).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localDate } from '@mrerp/core'
import { PyDateTime } from '../../../core/src/extra/erp-task-documents-pydatetime.js'
import { seedDemo } from '../config/testing.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import type { Recurrence } from './models.js'
import { generate_due_occurrences } from './services.js'
import { register } from './urls.js'

const PASSWORD = 'Test-only-1234!'

function multipart(fields: Record<string, string>, files: { field: string; name: string; data: Buffer; type: string }[] = []) {
  const boundary = 'BoUnDaRytaskdomaintests'
  const parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  for (const f of files) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`))
    parts.push(f.data, Buffer.from('\r\n'))
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

const addDays = (isoDate: string, days: number) => {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

describe('TaskApiTests', () => {
  let t: TestApp
  let media: string
  let seed: Awaited<ReturnType<typeof seedDemo>>

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'task-media-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    seed = await seedDemo(t.db, PASSWORD)
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  const login_as = async (username: string) => {
    await t.client.login(seed.users[username])
    return seed.users[username]
  }

  const task_payload = (assignee_username = 'staff.demo', overrides: Record<string, unknown> = {}) => ({
    title: 'Chốt báo cáo tuần', description: 'Đối chiếu số liệu', assignee_uuid: seed.employees[assignee_username],
    due_at: new Date(Date.now() + 2 * 86400_000).toISOString(), goal_uuid: null, ...overrides,
  })

  async function make_recurrence(o: Partial<Recurrence> & { start: PyDateTime }): Promise<Recurrence> {
    return (await t.db.query<Recurrence>(
      `INSERT INTO task_domain_recurrence (created_at, updated_at, uuid, title, description, frequency, "interval", start_at, next_occurrence_at,
         anchor_day, deadline_offset_minutes, end_date, status, assignee_id, creator_id, goal_id, team_id)
       VALUES (now(), now(), gen_random_uuid(), $1, '', $2, $3, $4, $4, $5, $6, NULL, $7, $8, $9, NULL, $10) RETURNING *`,
      [o.title, o.frequency, o.interval ?? 1, o.start.isoformat(), o.anchor_day ?? null, o.deadline_offset_minutes, o.status ?? 'active',
        seed.employees['staff.demo'], seed.employees['leader.demo'], seed.alpha])).rows[0]
  }

  it('test_staff_self_assign_only_and_team_scope_does_not_leak', async () => {
    await login_as('staff.demo')
    const created = await t.client.post('/api/v1/tasks/tasks/', task_payload())
    expect(created.status).toBe(201)
    const denied = await t.client.post('/api/v1/tasks/tasks/', task_payload('other.demo'))
    expect(denied.status).toBe(403)
    await login_as('other.demo')
    expect((await t.client.get('/api/v1/tasks/tasks/')).json.count).toBe(0)
  })

  it('test_leader_assigns_submits_accepts_and_goal_reaches_100', async () => {
    await login_as('leader.demo')
    const today = localDate(new Date())
    const goal_response = await t.client.post('/api/v1/tasks/goals/', {
      title: 'Vận hành tuần', description: '', scope: 'team', team_uuid: seed.alpha, period: 'week', starts_on: today, ends_on: addDays(today, 7),
    })
    expect(goal_response.status).toBe(201)
    const task_response = await t.client.post('/api/v1/tasks/tasks/', task_payload('staff.demo', { goal_uuid: goal_response.json.uuid }))
    expect(task_response.status).toBe(201)
    const task_id = task_response.json.uuid
    await login_as('staff.demo')
    expect((await t.client.patch(`/api/v1/tasks/tasks/${task_id}/`, { progress: 80 })).status).toBe(200)
    expect((await t.client.post(`/api/v1/tasks/tasks/${task_id}/transition/`, { action: 'submit', note: '' })).status).toBe(200)
    await login_as('leader.demo')
    const accepted = await t.client.post(`/api/v1/tasks/tasks/${task_id}/transition/`, { action: 'accept', note: 'Đạt' })
    expect(accepted.status).toBe(200)
    expect(accepted.json.progress).toBe(100)
    const goal = await t.client.get(`/api/v1/tasks/goals/${goal_response.json.uuid}/`)
    expect(goal.json.progress).toBe(100)
  })

  it('test_self_task_cannot_be_self_accepted', async () => {
    await login_as('leader.demo')
    const task = (await t.client.post('/api/v1/tasks/tasks/', task_payload('leader.demo'))).json
    await t.client.post(`/api/v1/tasks/tasks/${task.uuid}/transition/`, { action: 'submit', note: '' })
    const denied = await t.client.post(`/api/v1/tasks/tasks/${task.uuid}/transition/`, { action: 'accept', note: '' })
    expect(denied.status).toBe(403)
  })

  it('test_ceo_cannot_create_self_task', async () => {
    await login_as('ceo.demo')
    expect((await t.client.post('/api/v1/tasks/tasks/', task_payload('ceo.demo'))).status).toBe(400)
  })

  it('test_monthly_recurrence_backfills_idempotently_and_clamps_month_end', async () => {
    await login_as('leader.demo')
    const start = PyDateTime.of(2026, 1, 31, 9, 0)
    const series = await make_recurrence({ title: 'Đối soát tháng', frequency: 'monthly', interval: 1, start, anchor_day: 31, deadline_offset_minutes: 60 })
    const generated = await t.run(() => generate_due_occurrences(series, PyDateTime.of(2026, 3, 1, 0, 0)))
    expect(generated).toBe(2)
    const rows = (await t.db.query<{ scheduled_for: string }>('SELECT scheduled_for FROM task_domain_task WHERE recurrence_id = $1 ORDER BY scheduled_for', [series.uuid])).rows
    expect(rows.map(r => PyDateTime.fromDb(r.scheduled_for).localtime().day)).toEqual([31, 28])
    expect(await t.run(() => generate_due_occurrences(series, PyDateTime.of(2026, 3, 1, 0, 0)))).toBe(0)
  })

  it('test_paused_recurrence_does_not_generate', async () => {
    await login_as('leader.demo')
    const start = PyDateTime.fromDate(new Date(Date.now() - 2 * 86400_000))
    const series = await make_recurrence({ title: 'Daily', frequency: 'daily', interval: 1, start, deadline_offset_minutes: 60, status: 'paused' })
    expect(await t.run(() => generate_due_occurrences(series))).toBe(0)
    expect((await t.db.query('SELECT count(*)::int AS n FROM task_domain_task WHERE recurrence_id = $1', [series.uuid])).rows[0].n).toBe(0)
  })

  it('test_leader_cannot_assign_outside_led_team_or_change_assignee_progress', async () => {
    await login_as('leader.demo')
    expect((await t.client.post('/api/v1/tasks/tasks/', task_payload('other.demo'))).status).toBe(403)
    const task = (await t.client.post('/api/v1/tasks/tasks/', task_payload())).json
    expect((await t.client.patch(`/api/v1/tasks/tasks/${task.uuid}/`, { progress: 50 })).status).toBe(403)
  })

  it('test_goal_and_recurrence_require_task_capability', async () => {
    const user = await login_as('staff.demo')
    await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [user])
    expect((await t.client.get('/api/v1/tasks/goals/')).status).toBe(403)
    expect((await t.client.get('/api/v1/tasks/recurrences/')).status).toBe(403)
  })

  it('test_task_attachment_is_protected_outside_task_scope', async () => {
    await login_as('leader.demo')
    const task = (await t.client.post('/api/v1/tasks/tasks/', task_payload())).json
    const m = multipart({ kind: 'brief' }, [{ field: 'attachments', name: 'brief.txt', data: Buffer.from('internal brief'), type: 'text/plain' }])
    const response = await t.client.post(`/api/v1/tasks/tasks/${task.uuid}/attachments/`, m.body, m.headers)
    expect(response.status).toBe(201)
    const download_url = response.json[0].download_url
    await login_as('other.demo')
    expect((await t.client.get(download_url)).status).toBe(404)
  })
})
