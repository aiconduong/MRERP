// ADR-0192 (24/12/2026): the To do screen is gone and its work shows on the board. These routes stay for pages opened before that; remove them in a later release.
// ADR-0173: To do of "Quản lý Task". A to-do is a task with todo_for set: one worker, a title, a day and a tick, and inside it steps, a reminder, files and a note. It is kept off
// the board, counts in Báo cáo, and is read by whoever the worker's reports go to.
import { randomUUID } from 'node:crypto'
import { type Ctx, type ViewDef, apiError, atomic, currentDb, defineView, drfDateTime, localDate, notFound, now, permissionDenied } from '@mrerp/core'
import { addDaysStr } from '../calendar_domain/recurrence.js'
import { notify } from '../dashboard_domain/services.js'
import type { Employee } from '../people_domain/models.js'
import { led_by } from '../report_domain/duty.js'
import { leave_next } from './repeat.js'
import { type TaskRow, UUID_RE, actor_of, attachment_url, parse_due } from './views.js'

/** How far back finished work is listed. */
const DONE_DAYS = 30
const MAX_TITLE = 300, MAX_STEPS = 50, MAX_NOTE = 5000
const bad = (message: string) => apiError(400, message, 'validation_error')
const denied = () => permissionDenied('Không có quyền')

export interface TodoStep { id: string; title: string; done: boolean }
interface TodoFile { id: string; original_name: string; file_size: number; url: string }
type Row = TaskRow & { creator_name: string }
const SELECT = `SELECT t.*, COALESCE(NULLIF(c.display_name, ''), c.employee_code) AS creator_name FROM taskboard_domain_task t JOIN people_domain_employee c ON c.uuid = t.created_by_id`
const todo_json = (t: Row, files: Map<string, TodoFile[]>) => ({
  id: t.uuid, title: t.title, done: t.status === 'done', done_at: drfDateTime(t.completed_at), due_date: t.due_date?.slice(0, 10) ?? null,
  created_by: t.created_by_id, creator_name: t.creator_name, created_at: drfDateTime(t.created_at), repeat: t.repeat ?? null,
  important: t.priority === 'high' || t.priority === 'urgent', remind_at: drfDateTime(t.remind_at ?? null), note: t.description ?? '', steps: t.steps ?? [], files: files.get(t.uuid) ?? [],
})
async function files_of(ids: string[]): Promise<Map<string, TodoFile[]>> {
  const map = new Map<string, TodoFile[]>()
  for (const f of (await currentDb().query<any>("SELECT uuid, task_id, original_name, file_size FROM taskboard_domain_attachment WHERE task_id = ANY($1::uuid[]) AND kind = 'file' ORDER BY uploaded_at, uuid", [ids])).rows) {
    map.set(f.task_id, [...(map.get(f.task_id) ?? []), { id: f.uuid, original_name: f.original_name, file_size: Number(f.file_size), url: attachment_url(f.uuid) }])
  }
  return map
}
async function one_json(id: string) {
  return todo_json((await todo_row(id))!, await files_of([id]))
}
async function people_json(ids: string[]) {
  const rows = (await currentDb().query<any>(`SELECT uuid, COALESCE(NULLIF(display_name, ''), employee_code) AS name, employee_code, job_title FROM people_domain_employee WHERE uuid = ANY($1::uuid[])`, [ids])).rows
  return new Map<string, object>(rows.map(e => [e.uuid, { id: e.uuid, full_name: e.name, username: e.employee_code, position: e.job_title }]))
}

function title_of(v: unknown, what = 'Tên việc'): string {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s) throw bad(`${what} không được để trống`)
  if (s.length > MAX_TITLE) throw bad(`${what} quá dài (tối đa ${MAX_TITLE} ký tự)`)
  return s
}
function day_of(v: unknown): string | null {
  const due = parse_due(v)
  if (due && due.length !== 10) throw bad('Hạn không hợp lệ')
  return due
}

export const reads_todo = async (me: string, worker: string) => worker === me || (await led_by(me)).some(p => p.uuid === worker)
/** The person whose list is asked for: the reader, or someone whose reports come to them. */
async function person_of(me: string, v: unknown): Promise<string> {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw bad('Người làm không hợp lệ')
  const id = v.toLowerCase()
  if (!(await reads_todo(me, id))) throw denied()
  return id
}

async function todo_list(ctx: Ctx) {
  const me = (await actor_of(ctx)).emp.uuid, id = await person_of(me, ctx.query.person), db = currentDb()
  const open = (await db.query<Row>(`${SELECT} WHERE t.todo_for = $1 AND t.status <> 'done' ORDER BY t.due_date NULLS LAST, t.created_at, t.uuid`, [id])).rows
  const since = `${addDaysStr(localDate(now()), -DONE_DAYS)}T00:00:00+07:00`
  const done = (await db.query<Row>(`${SELECT} WHERE t.todo_for = $1 AND t.status = 'done' AND t.completed_at >= $2 ORDER BY t.completed_at DESC, t.uuid`, [id, since])).rows
  const files = await files_of([...open, ...done].map(t => t.uuid)), json = (t: Row) => todo_json(t, files)
  return { person: (await people_json([id])).get(id), open: open.map(json), done: done.map(json) }
}

/** Everyone this person leads, themselves first; empty for who leads nobody. Counts are of today. */
async function todo_team(ctx: Ctx) {
  const me = (await actor_of(ctx)).emp.uuid, led = await led_by(me)
  if (!led.length) return []
  const ids = [me, ...led.map(p => p.uuid)], today = localDate(now())
  const counts = new Map((await currentDb().query<{ id: string; done: number; open: number; late: number }>(`SELECT todo_for AS id,
      count(*) FILTER (WHERE status = 'done')::int AS done, count(*) FILTER (WHERE status <> 'done')::int AS open, count(*) FILTER (WHERE status <> 'done' AND left(due_date, 10) < $2)::int AS late
    FROM taskboard_domain_task WHERE todo_for = ANY($1::uuid[]) AND (CASE WHEN status = 'done' THEN completed_at >= $3 ELSE due_date IS NULL OR left(due_date, 10) <= $2 END)
    GROUP BY todo_for`, [ids, today, `${today}T00:00:00+07:00`])).rows.map(r => [r.id, r]))
  const people = await people_json(ids)
  return ids.map(id => { const n = counts.get(id); return { person: people.get(id), done: n?.done ?? 0, total: (n?.done ?? 0) + (n?.open ?? 0), late: n?.late ?? 0 } })
}

const todo_row = async (id: string) => (await currentDb().query<Row>(`${SELECT} WHERE t.uuid = $1 AND t.todo_for IS NOT NULL`, [id])).rows[0]

async function todo_create(ctx: Ctx) {
  const { emp, name } = await actor_of(ctx), me = emp.uuid, d = ctx.data ?? {}
  const who = await person_of(me, d.person), title = title_of(d.title), due = day_of(d.due_date), id = randomUUID(), at = now()
  await atomic(async () => {
    const db = currentDb()
    await db.query(`INSERT INTO taskboard_domain_task (uuid, title, status, priority, due_date, created_by_id, custom_fields, todo_for, created_at, updated_at) VALUES ($1, $2, 'todo', 'normal', $3, $4, '{}', $5, $6, $6)`, [id, title, due, me, who, at])
    await db.query('INSERT INTO taskboard_domain_assignee (uuid, task_id, employee_id, assigned_by_id, assigned_at) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), id, who, me, at])
    if (who !== me) await notify({ recipient: { uuid: who } as Employee, kind: 'task', title: `${name} giao việc cho bạn`.slice(0, 180), body: title, target_type: 'taskboard_todo', target_uuid: id })
  })
  return one_json(id)
}

/** One step changed at a time (added, renamed, ticked, taken out), so the people on it never undo each other. `worker`: may tick. */
export function with_step(steps: TodoStep[], v: unknown, worker: boolean): TodoStep[] {
  const d = v as Record<string, unknown> | null
  if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !UUID_RE.test(d.id)) throw bad('Bước không hợp lệ')
  const id = d.id.toLowerCase(), old = steps.find(s => s.id === id)
  if (d.done !== undefined && typeof d.done !== 'boolean') throw bad('Trạng thái không hợp lệ')
  if (d.done !== undefined && !worker) throw denied()
  if (d.remove) return steps.filter(s => s.id !== id)
  const title = d.title === undefined ? old?.title : title_of(d.title, 'Tên bước')
  if (title === undefined) throw bad('Bước này đã bị xóa')
  if (!old && steps.length >= MAX_STEPS) throw bad(`Tối đa ${MAX_STEPS} bước`)
  const next = { id, title, done: d.done as boolean | undefined ?? old?.done ?? false }
  return old ? steps.map(s => s.id === id ? next : s) : [...steps, next]
}
/** The steps a new task starts with: their names, in order. */
export function steps_of(v: unknown): TodoStep[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) throw bad('Danh sách bước không hợp lệ')
  return v.reduce<TodoStep[]>((steps, title) => with_step(steps, { id: randomUUID(), title }, true), [])
}
function moment_of(v: unknown, at: Date): Date | null {
  if (v === null) return null
  const d = typeof v === 'string' && /^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) ? new Date(v) : null
  if (!d || Number.isNaN(d.getTime())) throw bad('Giờ nhắc không hợp lệ')
  if (d <= at) throw bad('Giờ nhắc đã qua')
  return d
}
function note_of(v: unknown): string | null {
  if (typeof v !== 'string') throw bad('Ghi chú không hợp lệ')
  if (v.length > MAX_NOTE) throw bad(`Ghi chú quá dài (tối đa ${MAX_NOTE} ký tự)`)
  return v.trim() || null
}

export interface TodoChange { title?: unknown; due_date?: unknown; done?: unknown; important?: unknown; remind_at?: unknown; note?: unknown; step?: unknown }
/**
 * The one way a to-do changes, from this screen or from Báo cáo. Its worker ticks it, stars it and is reminded; who wrote it
 * rewrites it while it is open; both keep its steps and note. Nobody is notified.
 */
export async function save_todo(id: string, me: string, d: TodoChange): Promise<void> {
  await atomic(async () => {
    const db = currentDb(), at = now()
    const task = (await db.query<TaskRow>('SELECT * FROM taskboard_domain_task WHERE uuid = $1 AND todo_for IS NOT NULL FOR UPDATE', [id])).rows[0]
    if (!task) throw notFound('Không tìm thấy việc')
    const worker = task.todo_for === me, writer = task.created_by_id === me, was = task.status === 'done', set: Record<string, unknown> = {}
    const title = d.title === undefined ? task.title : title_of(d.title), due_date = d.due_date === undefined ? task.due_date : day_of(d.due_date)
    if (d.done !== undefined && typeof d.done !== 'boolean') throw bad('Trạng thái không hợp lệ')
    if (d.important !== undefined && typeof d.important !== 'boolean') throw bad('Đánh dấu không hợp lệ')
    const done = d.done === undefined ? was : d.done as boolean, rewritten = title !== task.title || due_date !== task.due_date
    if (!worker && (done !== was || d.important !== undefined || d.remind_at !== undefined)) throw denied()
    if (!writer && rewritten) throw denied()
    if (!worker && !writer && (d.note !== undefined || d.step !== undefined)) throw denied()
    if (rewritten && was) throw bad('Việc đã hoàn thành, bỏ tích trước khi sửa')
    if (rewritten) Object.assign(set, { title, due_date })
    if (d.important !== undefined) set.priority = d.important ? 'high' : 'normal'
    if (d.note !== undefined) set.description = note_of(d.note)
    if (d.step !== undefined) set.steps = JSON.stringify(with_step(task.steps ?? [], d.step, worker))
    if (d.remind_at !== undefined) Object.assign(set, { remind_at: moment_of(d.remind_at, at), reminded_at: null })
    if (done !== was) {
      Object.assign(set, { status: done ? 'done' : 'todo', completed_at: done ? at : null })
      // Reopened after its moment: too late to be reminded of.
      if (!done && d.remind_at === undefined && task.remind_at && new Date(task.remind_at) <= at) set.reminded_at = task.reminded_at ?? at
    }
    const cols = Object.keys(set)
    if (!cols.length) return
    await db.query(`UPDATE taskboard_domain_task SET ${cols.map((c, i) => `${c} = $${i + 3}`).join(', ')}, updated_at = $2 WHERE uuid = $1`, [id, at, ...Object.values(set)])
    if (done && !was) await leave_next({ ...task, due_date })
  })
}

/** One pass a minute: work whose moment has come, told to its worker once. Over a day late (the server was off) it is dropped. */
export async function runTodoReminders(when: Date = now()): Promise<number> {
  return atomic(async () => {
    const due = (await currentDb().query<{ uuid: string; title: string; todo_for: string }>(`UPDATE taskboard_domain_task t SET reminded_at = $1 FROM people_domain_employee e
      WHERE e.uuid = t.todo_for AND e.employment_status IN ('probation', 'official') AND t.status NOT IN ('done', 'cancelled') AND t.reminded_at IS NULL AND t.remind_at <= $1 AND t.remind_at > $2
      RETURNING t.uuid, t.title, t.todo_for`, [when, new Date(when.getTime() - 86400_000)])).rows
    for (const t of due) await notify({ recipient: { uuid: t.todo_for } as Employee, kind: 'task', title: 'Nhắc việc', body: t.title, target_type: 'taskboard_todo', target_uuid: t.uuid })
    return due.length
  })
}

async function todo_update(ctx: Ctx) {
  const me = (await actor_of(ctx)).emp.uuid, task = await todo_row(ctx.params.id)
  if (!task) throw notFound('Không tìm thấy việc')
  if (task.created_by_id !== me && task.todo_for !== me) throw denied()
  await save_todo(task.uuid, me, ctx.data ?? {})
  return one_json(task.uuid)
}

export const todo_views: [string, ViewDef][] = [
  ['todos/', defineView({ get: todo_list, post: todo_create })],
  ['todos/team/', defineView({ get: todo_team })],
  ['todos/<uuid:id>/', defineView({ put: todo_update })],
]
