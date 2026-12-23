// "Quản lý Task" (ADR-0145, copy of work.mrecom.vn): permissions, approval, groups, files, reminder.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pgliteDb } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeUser } from '../platform/testing.js'
import { register, runTaskDeadlineReminders } from './urls.js'

const B = '/api/v1/taskboard'
const SCHEMA = fileURLToPath(new URL('../../../../schema/', import.meta.url))
const sql = (f: string) => readFileSync(SCHEMA + f, 'utf8')
const testDb = () => pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), 'SET search_path = public; ' + sql('erp-work.sql'), sql('erp-todo.sql'), sql('erp-todo-detail.sql')])

function multipart(name: string, data: Buffer) {
  const boundary = 'BoUnDaRytaskboardtest'
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n`),
    data, Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return { body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('taskboard_domain', () => {
  let t: TestApp
  let media: string
  const uid: Record<string, number> = {}
  const emp: Record<string, string> = {}

  async function make(key: string, code: string, o: { rank?: string; groups?: string[]; status?: string; superuser?: boolean; name?: string } = {}) {
    uid[key] = await makeUser(t.db, { username: key, groups: o.groups ?? ['People Staff'], superuser: o.superuser })
    emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, status: o.status, name: o.name ?? key })
  }
  const as = async (key: string) => { await t.client.login(uid[key]) }
  const notes = async (key: string) => (await t.db.query<{ title: string }>(
    'SELECT title FROM dashboard_domain_notification WHERE recipient_id = $1 ORDER BY created_at', [emp[key]])).rows.map(r => r.title)
  const newTask = async (body: Record<string, unknown> = {}) => {
    const r = await t.client.post(`${B}/tasks/`, { title: 'Làm báo cáo', ...body })
    expect(r.status).toBe(200)
    return r.json
  }
  /** anna owns a group with binh as member and an approval type. */
  async function approvalGroup() {
    await as('anna')
    const g = (await t.client.post(`${B}/groups/`, { name: 'Marketing' })).json
    expect((await t.client.post(`${B}/groups/${g.id}/members/`, { user_id: emp.binh })).status).toBe(201)
    const type = (await t.client.post(`${B}/groups/${g.id}/types/`, { name: 'Cần duyệt', require_approval: true })).json
    return { g, type }
  }

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'taskboard-media-'))
    t = await erpTestApp([register], { db: await testDb(), config: { extra: { MRERP_MEDIA_ROOT: media } } })
    await make('ceo', 'CEO01', { rank: 'ceo', groups: ['People CEO'] })
    await make('hr', 'HR01', { groups: ['People HR'] })
    await make('anna', 'STF01', { name: 'Anna' })
    await make('binh', 'STF02', { name: 'Bình' })
    await make('chi', 'STF03', { name: 'Chi' })
    await make('left', 'STF04', { status: 'terminated' })
    await make('admin', 'MRE0', { superuser: true, name: 'Administrator' })
    uid.nobody = await makeUser(t.db, { username: 'nobody', groups: ['People Staff'] })
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  it('only active employees may use it; people list never has the Administrator or leavers', async () => {
    for (const key of ['left', 'nobody']) {
      await as(key)
      expect((await t.client.get(`${B}/tasks/`)).status).toBe(403)
      expect((await t.client.post(`${B}/tasks/`, { title: 'x' })).status).toBe(403)
    }
    await as('anna')
    const codes = (await t.client.get(`${B}/people/`)).json.map((p: any) => p.username)
    expect(codes).toContain('STF02')
    expect(codes).not.toContain('MRE0')
    expect(codes).not.toContain('STF04')
  })

  it('validates input', async () => {
    await as('anna')
    for (const body of [{}, { title: '  ' }, { title: 'a', priority: 'max' }, { title: 'a', due_date: '2026-02-30' },
      { title: 'a', assignee_ids: [emp.left] }, { title: 'a', assignee_ids: [emp.admin] }]) {
      expect((await t.client.post(`${B}/tasks/`, body)).status).toBe(400)
    }
  })

  it('anyone assigns anyone; assignees edit, only creator or CEO delete; outsiders and HR see nothing', async () => {
    await as('anna')
    const task = await newTask({ assignee_ids: [emp.binh, emp.ceo] })
    expect(task.assignees.map((a: any) => a.user_id).sort()).toEqual([emp.anna, emp.binh, emp.ceo].sort())
    expect(await notes('binh')).toEqual(['📋 Bạn được thêm vào task mới'])

    for (const key of ['chi', 'hr']) {
      await as(key)
      expect((await t.client.get(`${B}/tasks/`)).json).toEqual([])
      expect((await t.client.get(`${B}/tasks/${task.id}/`)).status).toBe(403)
      expect((await t.client.put(`${B}/tasks/${task.id}/`, { status: 'done' })).status).toBe(403)
      expect((await t.client.get(`${B}/tasks/${task.id}/comments/`)).status).toBe(403)
      expect((await t.client.post(`${B}/tasks/${task.id}/comments/`, { content: 'x' })).status).toBe(403)
      expect((await t.client.post(`${B}/tasks/${task.id}/subscribe/`, {})).status).toBe(403)
    }

    await as('binh')
    expect((await t.client.put(`${B}/tasks/${task.id}/`, { status: 'in_progress', title: 'Đổi tên' })).json.title).toBe('Đổi tên')
    expect((await t.client.delete(`${B}/tasks/${task.id}/`)).status).toBe(403)
    expect((await t.client.post(`${B}/tasks/${task.id}/assignees/`, { user_id: emp.chi })).status).toBe(403)
    await as('ceo')
    expect((await t.client.delete(`${B}/tasks/${task.id}/`)).status).toBe(200)
  })

  it('files are downloaded only by people who can view the task', async () => {
    await as('anna')
    const task = await newTask({ assignee_ids: [emp.binh] })
    const m = multipart('a.txt', Buffer.from('xin chao'))
    const up = await t.client.request('POST', `${B}/tasks/${task.id}/attachments/`, m.body, m.headers)
    expect(up.status).toBe(200)
    await as('binh')
    expect((await t.client.get(up.json.url)).status).toBe(200)
    await as('chi')
    expect((await t.client.get(up.json.url)).status).toBe(403)
    expect((await t.client.delete(`${B}/tasks/${task.id}/attachments/${up.json.id}/`)).status).toBe(403)
  })

  // Security review 18/12/2026: an assignee dropped the approval type (or the group) first, then set done with no review.
  it('an assignee cannot drop the approval type or the group to skip review', async () => {
    const { g, type } = await approvalGroup()
    const task = await newTask({ group_id: g.id, type_id: type.id, assignee_ids: [emp.binh] })
    await as('binh')
    expect((await t.client.put(`${B}/tasks/${task.id}/`, { type_id: null })).status).toBe(403)
    expect((await t.client.put(`${B}/tasks/${task.id}/`, { group_id: null })).status).toBe(403)
    expect((await t.client.put(`${B}/tasks/${task.id}/`, { type_id: null, status: 'done' })).status).toBe(403)
    expect((await t.client.put(`${B}/tasks/${task.id}/`, { status: 'done' })).json.status).toBe('review')
    await as('anna')
    expect((await t.client.put(`${B}/tasks/${task.id}/`, { type_id: null })).status).toBe(200)
  })

  it('approval type: assignee done goes to review, owner approves; members see group tasks', async () => {
    const { g, type } = await approvalGroup()
    const task = await newTask({ group_id: g.id, type_id: type.id, assignee_ids: [emp.binh] })
    await as('binh')
    expect((await t.client.put(`${B}/tasks/${task.id}/`, { status: 'done' })).json.status).toBe('review')
    expect(await notes('anna')).toContain('🔔 Task chờ duyệt hoàn thành')
    expect((await t.client.post(`${B}/tasks/${task.id}/approve/`, {})).status).toBe(403)
    expect((await t.client.get(`${B}/groups/${g.id}/tasks/`)).json.map((x: any) => x.id)).toEqual([task.id])
    await as('chi')
    expect((await t.client.get(`${B}/groups/${g.id}/`)).status).toBe(403)
    expect((await t.client.get(`${B}/groups/${g.id}/tasks/`)).status).toBe(403)
    expect((await t.client.post(`${B}/tasks/`, { title: 'x', group_id: g.id })).status).toBe(403)
    await as('anna')
    expect((await t.client.post(`${B}/tasks/${task.id}/approve/`, {})).json.status).toBe('done')
  })

  it('owner_only type and group management belong to the owner', async () => {
    const { g } = await approvalGroup()
    const type = (await t.client.post(`${B}/groups/${g.id}/types/`, { name: 'Chủ nhóm', create_permission: 'owner_only' })).json
    await as('binh')
    expect((await t.client.post(`${B}/tasks/`, { title: 'x', group_id: g.id, type_id: type.id })).status).toBe(403)
    expect((await t.client.put(`${B}/groups/${g.id}/`, { name: 'khác' })).status).toBe(403)
    expect((await t.client.post(`${B}/groups/${g.id}/members/`, { user_id: emp.chi })).status).toBe(403)
    await as('hr')
    expect((await t.client.delete(`${B}/groups/${g.id}/`)).status).toBe(403)
    await as('binh')
    expect((await t.client.delete(`${B}/groups/${g.id}/members/${emp.binh}/`)).status).toBe(200)
    expect((await t.client.get(`${B}/groups/`)).json).toEqual([])
  })

  describe('ADR-0185: steps', () => {
    const [S1, S2] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
    const step = (id: string, body: unknown) => t.client.put(`${B}/tasks/${id}/steps/`, body as object)

    it('a new task starts with its steps in order; the lists carry them', async () => {
      await as('anna')
      const task = await newTask({ steps: ['Lọc mẫu', ' Quay ', 'Dựng', 'Đăng'] })
      expect(task.steps.map((s: any) => [s.title, s.done])).toEqual([['Lọc mẫu', false], ['Quay', false], ['Dựng', false], ['Đăng', false]])
      const ticked = await step(task.id, { id: task.steps[0].id, done: true })
      expect(ticked.status, ticked.text).toBe(200)
      expect(ticked.json.steps.map((s: any) => s.done)).toEqual([true, false, false, false])
      expect(ticked.json.status, 'the status stays theirs to set').toBe('todo')
      expect((await t.client.get(`${B}/tasks/`)).json[0].steps).toEqual(ticked.json.steps)
      expect((await newTask()).steps).toEqual([])
      for (const steps of ['a', [''], [1], Array(51).fill('a')]) expect((await t.client.post(`${B}/tasks/`, { title: 'x', steps })).status).toBe(400)
    })

    it('creator and assignees change them one at a time; the rest of the group only reads', async () => {
      const { g } = await approvalGroup()
      expect((await t.client.post(`${B}/groups/${g.id}/members/`, { user_id: emp.chi })).status).toBe(201)
      const task = await newTask({ group_id: g.id, assignee_ids: [emp.binh] })
      expect((await step(task.id, { id: S1, title: 'A' })).status).toBe(200)
      await as('binh')
      const before = (await notes('anna')).length
      expect((await step(task.id, { id: S2, title: 'B' })).status).toBe(200)
      expect((await step(task.id, { id: S1, done: true })).json.steps).toEqual([{ id: S1, title: 'A', done: true }, { id: S2, title: 'B', done: false }])
      expect((await notes('anna')).length, 'nobody is notified').toBe(before)
      await as('chi')
      expect((await t.client.get(`${B}/groups/${g.id}/tasks/`)).json[0].steps).toHaveLength(2)
      for (const body of [{ id: S1, done: false }, { id: S1, remove: true }]) expect((await step(task.id, body)).status).toBe(403)
      await as('anna')
      expect((await step(task.id, { id: S1, remove: true })).json.steps).toEqual([{ id: S2, title: 'B', done: false }])
      for (const body of [{ id: 'x', title: 'a' }, { id: S2, title: ' ' }, { id: S2, done: 'yes' }, { id: S1, done: true }, {}]) expect((await step(task.id, body)).status).toBe(400)
      // Editing the task leaves its steps alone.
      expect((await t.client.put(`${B}/tasks/${task.id}/`, { title: 'Tên mới', steps: [] })).json.steps).toHaveLength(1)
    })
  })

  it('due-soon reminder is sent once', async () => {
    await as('anna')
    await newTask({ due_date: '2026-12-10T10:00', assignee_ids: [emp.binh] })
    const at = new Date('2026-12-10T02:00:00Z') // 09:00 in Vietnam
    expect(await t.run(() => runTaskDeadlineReminders(at))).toBe(1)
    expect(await t.run(() => runTaskDeadlineReminders(at))).toBe(0)
    expect((await notes('binh')).filter(x => x.startsWith('⏰'))).toHaveLength(1)
  })
})
