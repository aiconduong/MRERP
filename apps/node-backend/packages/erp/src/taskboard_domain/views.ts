// ADR-0145: "Quản lý Task" copied from work.mrecom.vn (routes/tasks.js + routes/task-groups.js), same behaviour and
// permissions. Users are ERP employees (uuid). Deliberate differences (contract): comments/attachments/subscribe need
// view permission, files only through an authenticated download route, no finance/topup/special_type.
import { randomUUID } from 'node:crypto'
import { type Ctx, type ViewDef, apiError, atomic, currentDb, defineView, drfDateTime, notFound, now, permissionDenied, respond } from '@mrerp/core'
import { reachable_document } from '../docs_domain/views.js'
import { FileNotFoundError, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { notify } from '../dashboard_domain/services.js'
import { get_actor_employee, not_admin_sql } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { type TaskRepeat, is_finished, leave_next, parse_repeat, set_repeat } from './repeat.js'
import { type TodoStep, reads_todo, steps_of, with_step } from './todos.js'

export const PREFIX = '/api/v1/taskboard/'
export const STATUSES = ['todo', 'in_progress', 'review', 'done', 'on_hold', 'cancelled'] as const
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const
export const STATUS_LABELS: Record<string, string> = {
  todo: 'Cần làm', in_progress: 'Đang làm', review: 'Chờ duyệt', done: 'Hoàn thành', on_hold: 'Tạm ngừng', cancelled: 'Đã hủy',
}
export const MAX_ATTACHMENT_SIZE = 20 * 1024 * 1024
/** Links and documents taken in one save. */
const MAX_EXTRA = 30
const NOTIFY_TASK = 'taskboard_task'
const NOTIFY_GROUP = 'taskboard_group'

const db = () => currentDb()
const bad = (message: string) => apiError(400, message, 'validation_error')
const denied = (message = 'Không có quyền') => permissionDenied(message)
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)

// ---------------------------------------------------------------- actor
export interface Actor { emp: Employee; admin: boolean; name: string; superuser: boolean }

/** Active employee or 403. Task-admin = CEO rank or superuser (HR is a normal employee here, as in work.mrecom). */
export async function actor_of(ctx: Ctx): Promise<Actor> {
  const emp = await get_actor_employee(ctx.user)
  const superuser = !!(ctx.user as { is_superuser?: boolean }).is_superuser
  return { emp, superuser, admin: emp.rank === 'ceo' || superuser, name: emp.display_name || emp.employee_code }
}

/** Employees that can be assigned / added / notified: active and not the system admin account. */
const ACTIVE_SQL = (a = 'e') => `${a}.employment_status IN ('probation', 'official') AND ${not_admin_sql(a)}`

async function active_employees(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const r = await db().query<{ uuid: string }>(`SELECT e.uuid FROM people_domain_employee e WHERE e.uuid = ANY($1::uuid[]) AND ${ACTIVE_SQL()}`, [ids])
  return new Set(r.rows.map(x => x.uuid))
}

async function notify_each(recipients: Iterable<string>, actor_uuid: string | null, o: { title: string; body: string; target_type: string; target_uuid: string }) {
  const ids = [...new Set(recipients)].filter(id => id !== actor_uuid)
  for (const id of await active_employees(ids)) {
    await notify({ recipient: { uuid: id } as Employee, kind: 'task', title: o.title.slice(0, 180), body: o.body, target_type: o.target_type, target_uuid: o.target_uuid })
  }
}

// ---------------------------------------------------------------- input helpers
function str(v: unknown, max: number, label: string, o: { required?: boolean } = {}): string | null {
  if (v === undefined || v === null || v === '') {
    if (o.required) throw bad(`${label} không được để trống`)
    return null
  }
  if (typeof v !== 'string') throw bad(`${label} không hợp lệ`)
  const s = v.trim()
  if (o.required && !s) throw bad(`${label} không được để trống`)
  if (s.length > max) throw bad(`${label} quá dài (tối đa ${max} ký tự)`)
  return s || null
}

function choice<T extends string>(v: unknown, choices: readonly T[], label: string): T {
  if (typeof v !== 'string' || !(choices as readonly string[]).includes(v)) throw bad(`${label} không hợp lệ`)
  return v as T
}

const DUE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/
/** Vietnam-local due date: "YYYY-MM-DD" (end of that day) or "YYYY-MM-DDTHH:mm". */
export function parse_due(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null
  const m = typeof v === 'string' ? DUE_RE.exec(v.trim()) : null
  if (!m) throw bad('Hạn không hợp lệ')
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) throw bad('Hạn không hợp lệ')
  if (m[4] === undefined) return `${m[1]}-${m[2]}-${m[3]}`
  if (Number(m[4]) > 23 || Number(m[5]) > 59) throw bad('Hạn không hợp lệ')
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`
}

/** new Date(due).toLocaleDateString('vi-VN') → "d/m/yyyy". */
const vi_date = (due: string) => `${Number(due.slice(8, 10))}/${Number(due.slice(5, 7))}/${due.slice(0, 4)}`

function json_object(v: unknown, label: string): Record<string, unknown> {
  if (v === undefined || v === null) return {}
  if (typeof v !== 'object' || Array.isArray(v)) throw bad(`${label} không hợp lệ`)
  return v as Record<string, unknown>
}

function uuid_or_null(v: unknown, label: string): string | null {
  if (v === undefined || v === null || v === '') return null
  if (!isUuid(v)) throw bad(`${label} không hợp lệ`)
  return v.toLowerCase()
}

const like = (s: string) => `%${s.replace(/[\\%_]/g, m => '\\' + m)}%`

// ---------------------------------------------------------------- rows
export interface TaskRow {
  uuid: string; title: string; description: string | null; status: string; priority: string; due_date: string | null
  created_by_id: string; group_id: string | null; type_id: string | null; custom_fields: Record<string, unknown>
  completed_at: string | null; deadline_notified_at: string | null; created_at: string; updated_at: string
  /** ADR-0172: turns of a repeating task share series_id. */
  repeat?: TaskRepeat | null; series_id?: string | null
  /** ADR-0173/0192: whose old To do it came from; on the board it is a task like any other. */
  todo_for?: string | null
  steps?: TodoStep[]; remind_at?: string | null; reminded_at?: string | null
}
interface GroupRow { uuid: string; name: string; description: string | null; icon: string; color: string; category: string; created_by_id: string; created_at: string; updated_at: string }
interface TypeRow {
  uuid: string; group_id: string; name: string; color: string; icon: string; description: string | null; fields_schema: unknown
  create_permission: string; require_approval: boolean; created_by_id: string | null; created_at: string
}

export const task_base = (r: TaskRow) => ({
  id: r.uuid, title: r.title, description: r.description, status: r.status, priority: r.priority, due_date: r.due_date,
  created_by: r.created_by_id, group_id: r.group_id, type_id: r.type_id, custom_fields: r.custom_fields ?? {}, repeat: r.repeat ?? null, steps: r.steps ?? [],
  completed_at: drfDateTime(r.completed_at), deadline_notified_at: drfDateTime(r.deadline_notified_at),
  created_at: drfDateTime(r.created_at), updated_at: drfDateTime(r.updated_at),
})
const group_base = (g: GroupRow) => ({
  id: g.uuid, name: g.name, description: g.description, icon: g.icon, color: g.color, category: g.category,
  created_by: g.created_by_id, created_at: drfDateTime(g.created_at), updated_at: drfDateTime(g.updated_at),
})
const type_base = (t: TypeRow) => ({
  id: t.uuid, group_id: t.group_id, name: t.name, color: t.color, icon: t.icon, description: t.description,
  fields_schema: Array.isArray(t.fields_schema) ? t.fields_schema : [], create_permission: t.create_permission,
  require_approval: t.require_approval ? 1 : 0, created_by: t.created_by_id, created_at: drfDateTime(t.created_at),
})

async function task_row(uuid: string): Promise<TaskRow | undefined> {
  return (await db().query<TaskRow>('SELECT * FROM taskboard_domain_task WHERE uuid = $1', [uuid])).rows[0]
}
async function load_task(ctx: Ctx): Promise<TaskRow> {
  const t = await task_row(ctx.params.id)
  if (!t) throw notFound('Không tìm thấy task')
  return t
}
async function group_row(uuid: string): Promise<GroupRow | undefined> {
  return (await db().query<GroupRow>('SELECT * FROM taskboard_domain_group WHERE uuid = $1', [uuid])).rows[0]
}
export async function membership(group_id: string, employee_id: string): Promise<{ role: string } | undefined> {
  return (await db().query<{ role: string }>('SELECT role FROM taskboard_domain_groupmember WHERE group_id = $1 AND employee_id = $2', [group_id, employee_id])).rows[0]
}
async function is_assignee(task_id: string, employee_id: string): Promise<boolean> {
  return !!(await db().query('SELECT 1 FROM taskboard_domain_assignee WHERE task_id = $1 AND employee_id = $2', [task_id, employee_id])).rows[0]
}
async function is_owner(actor: Actor, group_id: string | null): Promise<boolean> {
  return !!group_id && (await membership(group_id, actor.emp.uuid))?.role === 'owner'
}

/** View = creator, assignee, task-admin, or member of the task's group (members see the group's tasks); a to-do also by who leads its worker. */
export async function can_view(actor: Actor, task: TaskRow): Promise<boolean> {
  if (actor.admin || task.created_by_id === actor.emp.uuid) return true
  if (await is_assignee(task.uuid, actor.emp.uuid)) return true
  if (task.todo_for) return reads_todo(actor.emp.uuid, task.todo_for)
  return !!task.group_id && !!(await membership(task.group_id, actor.emp.uuid))
}
async function require_view(actor: Actor, task: TaskRow) {
  if (!(await can_view(actor, task))) throw denied()
}
/** Files of an old to-do are put there and taken out only by who works on it and who wrote it (its Leader only reads); of a task, by whoever sees it. */
async function require_files(actor: Actor, task: TaskRow) {
  if (task.todo_for && task.created_by_id !== actor.emp.uuid && !(await is_assignee(task.uuid, actor.emp.uuid))) throw denied()
  await require_view(actor, task)
}
const require_creator_or_admin = (actor: Actor, task: TaskRow, message = 'Không có quyền') => {
  if (task.created_by_id !== actor.emp.uuid && !actor.admin) throw denied(message)
}

// ---------------------------------------------------------------- task JSON (getTask)
export const attachment_url = (uuid: string) => `${PREFIX}attachments/${uuid}/download/`

async function attachments_of(task_id: string, only?: string) {
  const r = await db().query<any>(
    `SELECT a.*, ue.employee_code AS uploader_username, ue.display_name AS uploader_name FROM taskboard_domain_attachment a
     LEFT JOIN people_domain_employee ue ON ue.uuid = a.uploaded_by_id
     WHERE a.task_id = $1 ${only ? 'AND a.uuid = $2' : ''} ORDER BY a.uploaded_at DESC, a.uuid`, only ? [task_id, only] : [task_id])
  return r.rows.map(a => ({
    id: a.uuid, task_id: a.task_id, original_name: a.original_name, file_size: Number(a.file_size), mime_type: a.mime_type,
    kind: a.kind, document_id: a.document_id ?? null, url: a.kind === 'file' ? attachment_url(a.uuid) : a.url, uploaded_by: a.uploaded_by_id, uploaded_at: drfDateTime(a.uploaded_at),
    uploader_username: a.uploader_username ?? null, uploader_name: a.uploader_name ?? null,
  }))
}

interface ExtraAttachment { kind: 'doc' | 'link'; title: string; url: string; document_id: string | null }
/** `attachments_add`: links and documents of Tài liệu (ADR-0192), all checked before anything is saved. Only a document the actor can open. */
async function extra_attachments(actor: Actor, v: unknown): Promise<ExtraAttachment[]> {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v) || v.length > MAX_EXTRA) throw bad('Danh sách tài liệu, link không hợp lệ')
  const out: ExtraAttachment[] = []
  for (const a of v) {
    if (a?.kind === 'link') {
      const url = typeof a.url === 'string' ? a.url.trim() : ''
      let host = ''
      try { const u = new URL(url); if (u.protocol === 'http:' || u.protocol === 'https:') host = u.hostname } catch { /* not a link */ }
      if (!host || url.length > 2000) throw bad('Link không hợp lệ')
      out.push({ kind: 'link', title: (typeof a.title === 'string' && a.title.trim() || url).slice(0, 200), url, document_id: null })
    } else if (a?.kind === 'doc') {
      const doc = typeof a.document_id === 'string' ? await reachable_document(actor.emp, a.document_id) : undefined
      if (!doc) throw bad('Không mở được tài liệu này')
      out.push({ kind: 'doc', title: (doc.title || 'Tài liệu').slice(0, 200), url: `/?workspace=documents&doc=${doc.uuid}`, document_id: doc.uuid })
    } else throw bad('Danh sách tài liệu, link không hợp lệ')
  }
  return out
}
async function add_extra_attachments(task_id: string, me: string, list: ExtraAttachment[]) {
  for (const a of list) {
    const id = randomUUID()
    // file_path names no file: deleting it does nothing and downloading it is a 404, in this version and the one before.
    await db().query(
      `INSERT INTO taskboard_domain_attachment (uuid, task_id, original_name, file_path, file_size, uploaded_by_id, uploaded_at, kind, url, document_id)
       VALUES ($1, $2, $3, $4, 0, $5, clock_timestamp(), $6, $7, $8)`, [id, task_id, a.title, `taskboard/${a.kind}-${id}`, me, a.kind, a.url, a.document_id])
  }
}

async function comments_of(task_id: string, only?: string) {
  const r = await db().query<any>(
    `SELECT c.*, e.employee_code AS username, e.display_name AS full_name FROM taskboard_domain_comment c
     JOIN people_domain_employee e ON e.uuid = c.employee_id
     WHERE c.task_id = $1 ${only ? 'AND c.uuid = $2' : ''} ORDER BY c.created_at ASC, c.uuid`, only ? [task_id, only] : [task_id])
  return r.rows.map(c => ({
    id: c.uuid, task_id: c.task_id, user_id: c.employee_id, content: c.content, created_at: drfDateTime(c.created_at),
    username: c.username, full_name: c.full_name, avatar: null,
  }))
}

export async function get_task(task_id: string, me: string) {
  const r = (await db().query<any>(
    `SELECT t.*, ce.employee_code AS creator_username, ce.display_name AS creator_name,
       tt.name AS type_name, tt.color AS type_color, tt.icon AS type_icon, tt.fields_schema AS type_fields_schema,
       tt.require_approval AS type_require_approval, tg.name AS group_name, tg.icon AS group_icon, tg.color AS group_color,
       tgm.role AS group_my_role,
       EXISTS (SELECT 1 FROM taskboard_domain_subscription s WHERE s.task_id = t.uuid AND s.employee_id = $1) AS is_subscribed
     FROM taskboard_domain_task t
     JOIN people_domain_employee ce ON ce.uuid = t.created_by_id
     LEFT JOIN taskboard_domain_type tt ON tt.uuid = t.type_id
     LEFT JOIN taskboard_domain_group tg ON tg.uuid = t.group_id
     LEFT JOIN taskboard_domain_groupmember tgm ON tgm.group_id = t.group_id AND tgm.employee_id = $1
     WHERE t.uuid = $2`, [me, task_id])).rows[0]
  if (!r) return null
  const assignees = (await db().query<any>(
    `SELECT a.employee_id, a.assigned_at, e.employee_code, e.display_name, e.job_title FROM taskboard_domain_assignee a
     JOIN people_domain_employee e ON e.uuid = a.employee_id WHERE a.task_id = $1 AND ${not_admin_sql()} ORDER BY a.assigned_at, a.uuid`, [task_id])).rows
    .map(a => ({ user_id: a.employee_id, assigned_at: drfDateTime(a.assigned_at), username: a.employee_code, full_name: a.display_name, avatar: null, position: a.job_title }))
  const comments = await comments_of(task_id)
  return {
    ...task_base(r),
    creator_username: r.creator_username, creator_name: r.creator_name, creator_avatar: null,
    type_name: r.type_name ?? null, type_color: r.type_color ?? null, type_icon: r.type_icon ?? null,
    type_fields_schema: Array.isArray(r.type_fields_schema) ? r.type_fields_schema : [],
    type_require_approval: r.type_require_approval === null || r.type_require_approval === undefined ? null : (r.type_require_approval ? 1 : 0),
    group_name: r.group_name ?? null, group_icon: r.group_icon ?? null, group_color: r.group_color ?? null,
    group_my_role: r.group_my_role ?? null, is_subscribed: !!r.is_subscribed,
    assignees, attachments: await attachments_of(task_id), comments, comment_count: comments.length,
    is_creator: r.created_by_id === me, is_assignee: assignees.some(a => a.user_id === me),
  }
}

async function assignees_for(task_ids: string[]) {
  const map = new Map<string, any[]>()
  if (!task_ids.length) return map
  const rows = (await db().query<any>(
    `SELECT a.task_id, a.employee_id, e.employee_code, e.display_name FROM taskboard_domain_assignee a
     JOIN people_domain_employee e ON e.uuid = a.employee_id WHERE a.task_id = ANY($1::uuid[]) AND ${not_admin_sql()}
     ORDER BY a.assigned_at, a.uuid`, [task_ids])).rows
  for (const a of rows) {
    if (!map.has(a.task_id)) map.set(a.task_id, [])
    map.get(a.task_id)!.push({ task_id: a.task_id, user_id: a.employee_id, username: a.employee_code, full_name: a.display_name, avatar: null })
  }
  return map
}

// SQLite sorts NULL first in ASC; keep that for due_date.
const TASK_ORDER = `CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`

// ---------------------------------------------------------------- people
async function people(ctx: Ctx) {
  await actor_of(ctx)
  const params: unknown[] = []
  let where = ACTIVE_SQL()
  const q = typeof ctx.query.q === 'string' ? ctx.query.q.trim() : ''
  if (q) {
    params.push(like(q))
    where += ` AND (e.display_name ILIKE $1 OR e.employee_code ILIKE $1)`
  }
  const r = await db().query<any>(
    `SELECT e.uuid, e.display_name, e.employee_code, e.job_title, tm.name AS team_name FROM people_domain_employee e
     LEFT JOIN people_domain_team tm ON tm.uuid = e.team_id WHERE ${where} ORDER BY e.display_name, e.employee_code`, params)
  return r.rows.map(e => ({ id: e.uuid, full_name: e.display_name, username: e.employee_code, position: e.job_title, department_name: e.team_name ?? null, avatar: null }))
}

// ---------------------------------------------------------------- tasks
const OWNS_GROUP = `EXISTS (SELECT 1 FROM taskboard_domain_groupmember o WHERE o.group_id = t.group_id AND o.employee_id = $1 AND o.role = 'owner')`
async function task_list(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const me = actor.emp.uuid
  const params: unknown[] = [me]
  // ADR-0192: also what waits for this person to approve in a group they own, even when they do not work on it.
  let where = `(t.created_by_id = $1 OR EXISTS (SELECT 1 FROM taskboard_domain_assignee x WHERE x.task_id = t.uuid AND x.employee_id = $1) OR (t.status = 'review' AND ${OWNS_GROUP}))`
  const { status, priority, search } = ctx.query
  if (status) { params.push(status); where += ` AND t.status = $${params.length}` }
  if (priority) { params.push(priority); where += ` AND t.priority = $${params.length}` }
  if (search) { params.push(like(search)); where += ` AND t.title ILIKE $${params.length}` }
  const rows = (await db().query<any>(
    `SELECT t.*, ce.employee_code AS creator_username, ce.display_name AS creator_name,
       (SELECT count(*)::int FROM taskboard_domain_comment c WHERE c.task_id = t.uuid) AS comment_count,
       (SELECT count(*)::int FROM taskboard_domain_attachment a WHERE a.task_id = t.uuid) AS attachment_count, ${OWNS_GROUP} AS owns_group
     FROM taskboard_domain_task t JOIN people_domain_employee ce ON ce.uuid = t.created_by_id
     WHERE ${where} ORDER BY ${TASK_ORDER}, t.due_date ASC NULLS FIRST, t.created_at DESC`, params)).rows
  const assignees = await assignees_for(rows.map(r => r.uuid))
  return rows.map(r => {
    const list = assignees.get(r.uuid) ?? []
    return {
      ...task_base(r), creator_username: r.creator_username, creator_name: r.creator_name, creator_avatar: null,
      comment_count: r.comment_count, attachment_count: r.attachment_count, assignees: list,
      is_creator: r.created_by_id === me, is_assignee: list.some(a => a.user_id === me),
      // Waiting for this person: they own its group, or gave it to someone outside any group.
      awaits_me: r.status === 'review' && (r.owns_group || (!r.group_id && r.created_by_id === me && list.some(a => a.user_id !== me))),
    }
  })
}

/** Group/type the actor may put a task in: member (or task-admin) of the group; the type must belong to it. */
async function check_group_and_type(actor: Actor, group_id: string | null, type_id: string | null): Promise<TypeRow | null> {
  if (group_id) {
    if (!(await group_row(group_id))) throw bad('Nhóm không tồn tại')
    if (!actor.admin && !(await membership(group_id, actor.emp.uuid))) throw denied('Bạn không là thành viên nhóm này')
  }
  if (!type_id) return null
  const type = (await db().query<TypeRow>('SELECT * FROM taskboard_domain_type WHERE uuid = $1', [type_id])).rows[0]
  if (!type || type.group_id !== group_id) throw bad('Phân loại không thuộc nhóm này')
  return type
}

async function add_assignee_row(task_id: string, employee_id: string, by: string): Promise<boolean> {
  const r = await db().query(
    `INSERT INTO taskboard_domain_assignee (uuid, task_id, employee_id, assigned_by_id, assigned_at)
     VALUES ($1, $2, $3, $4, clock_timestamp()) ON CONFLICT (task_id, employee_id) DO NOTHING RETURNING uuid`,
    [randomUUID(), task_id, employee_id, by])
  return r.rows.length > 0
}

async function task_create(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const me = actor.emp.uuid
  const d = ctx.data ?? {}
  const title = str(d.title, 300, 'Tiêu đề', { required: true })!
  const description = d.description === undefined || d.description === null ? null : (typeof d.description === 'string' ? d.description : (() => { throw bad('Mô tả không hợp lệ') })())
  const priority = d.priority === undefined || d.priority === null || d.priority === '' ? 'normal' : choice(d.priority, PRIORITIES, 'Độ ưu tiên')
  const due_date = parse_due(d.due_date)
  const group_id = uuid_or_null(d.group_id, 'Nhóm')
  const type_id = uuid_or_null(d.type_id, 'Phân loại')
  const custom_fields = json_object(d.custom_fields, 'Trường tùy chỉnh')
  const steps = steps_of(d.steps)
  const extra = await extra_attachments(actor, d.attachments_add)
  let raw_ids: unknown = d.assignee_ids ?? []
  if (typeof raw_ids === 'string') { try { raw_ids = JSON.parse(raw_ids || '[]') } catch { throw bad('Người được giao không hợp lệ') } }
  if (!Array.isArray(raw_ids) || !raw_ids.every(isUuid)) throw bad('Người được giao không hợp lệ')
  const others = [...new Set((raw_ids as string[]).map(x => x.toLowerCase()))].filter(x => x !== me)
  const valid = await active_employees(others)
  if (others.some(x => !valid.has(x))) throw bad('Người được giao không hợp lệ')

  const type = await check_group_and_type(actor, group_id, type_id)
  // create_permission per type (owner_only: group owner or task-admin)
  if (type?.create_permission === 'owner_only' && !actor.admin && !(await is_owner(actor, group_id))) {
    throw denied('Loại task này chỉ Owner nhóm mới được tạo')
  }

  const at = now()
  const task_id = await atomic(async () => {
    const id = randomUUID()
    await db().query(
      `INSERT INTO taskboard_domain_task (uuid, title, description, status, priority, due_date, created_by_id, group_id, type_id, custom_fields, steps, created_at, updated_at)
       VALUES ($1, $2, $3, 'todo', $4, $5, $6, $7, $8, $9, $11, $10, $10)`,
      [id, title, description, priority, due_date, me, group_id, type_id, JSON.stringify(custom_fields), at, JSON.stringify(steps)])
    // Creator becomes an assignee automatically (never the system admin account).
    if (!actor.superuser) await add_assignee_row(id, me, me)
    for (const uid of others) await add_assignee_row(id, uid, me)
    await add_extra_attachments(id, me, extra)
    return id
  })
  await notify_each(others, me, {
    title: '📋 Bạn được thêm vào task mới',
    body: `${actor.name}: "${title}"${due_date ? ` – Hạn: ${vi_date(due_date)}` : ''}`,
    target_type: NOTIFY_TASK, target_uuid: task_id,
  })
  return get_task(task_id, me)
}

async function task_retrieve(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const task = await load_task(ctx)
  await require_view(actor, task)
  return get_task(task.uuid, actor.emp.uuid)
}

/** Creator, assignee and subscribers, minus the actor (notifyTaskMembers). */
async function notify_task_members(task: TaskRow, actor_uuid: string, o: { title: string; body: string }) {
  const ids = (await db().query<{ id: string }>(
    `SELECT employee_id AS id FROM taskboard_domain_assignee WHERE task_id = $1
     UNION SELECT employee_id FROM taskboard_domain_subscription WHERE task_id = $1`, [task.uuid])).rows.map(r => r.id)
  await notify_each([task.created_by_id, ...ids], actor_uuid, { ...o, target_type: NOTIFY_TASK, target_uuid: task.uuid })
}

async function task_update(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const task = await load_task(ctx)
  const me = actor.emp.uuid
  if (task.created_by_id !== me && !actor.admin && !(await is_assignee(task.uuid, me))) throw denied()
  const d = ctx.data ?? {}
  const extra = await extra_attachments(actor, d.attachments_add)
  const title = d.title === undefined || d.title === null ? task.title : str(d.title, 300, 'Tiêu đề', { required: true })!
  const description = d.description === undefined ? task.description
    : d.description === null ? null : typeof d.description === 'string' ? d.description : (() => { throw bad('Mô tả không hợp lệ') })()
  const status = d.status === undefined || d.status === null || d.status === '' ? undefined : choice(d.status, STATUSES, 'Trạng thái')
  const priority = d.priority === undefined || d.priority === null || d.priority === '' ? task.priority : choice(d.priority, PRIORITIES, 'Độ ưu tiên')
  const due_date = d.due_date === undefined ? task.due_date : parse_due(d.due_date)
  const custom_fields = d.custom_fields === undefined ? task.custom_fields : json_object(d.custom_fields, 'Trường tùy chỉnh')
  let group_id = task.group_id
  let type_id = task.type_id
  if (d.group_id !== undefined) group_id = uuid_or_null(d.group_id, 'Nhóm')
  if (d.type_id !== undefined) type_id = uuid_or_null(d.type_id, 'Phân loại')
  // Security review 18/12/2026: only the group owner or an admin takes a task out of an approval type (by changing the
  // type or the group); otherwise an assignee drops the type first and then sets done with no review.
  if ((group_id !== task.group_id || type_id !== task.type_id) && task.type_id && !actor.admin) {
    const old = (await db().query<{ require_approval: boolean }>('SELECT require_approval FROM taskboard_domain_type WHERE uuid = $1', [task.type_id])).rows[0]
    if (old?.require_approval && !(await is_owner(actor, task.group_id))) throw denied()
  }
  if (group_id !== task.group_id || type_id !== task.type_id) {
    // A moved task drops a type that belongs to the old group, unless a type was sent explicitly.
    if (group_id !== task.group_id && d.type_id === undefined && type_id) {
      const t = (await db().query<{ group_id: string }>('SELECT group_id FROM taskboard_domain_type WHERE uuid = $1', [type_id])).rows[0]
      if (!t || t.group_id !== group_id) type_id = null
    }
    if (group_id !== task.group_id) await check_group_and_type(actor, group_id, null)
    if (type_id && type_id !== task.type_id) await check_group_and_type({ ...actor, admin: true }, group_id, type_id)
  }

  let new_status = status ?? task.status
  const status_changed = !!status && status !== task.status

  // require_approval: a non-owner/non-admin cannot set 'done' directly; it goes to 'review'.
  let owners_to_notify: string[] = []
  if (status === 'done' && task.type_id && task.group_id) {
    const type = (await db().query<{ require_approval: boolean }>('SELECT require_approval FROM taskboard_domain_type WHERE uuid = $1', [task.type_id])).rows[0]
    if (type?.require_approval && !actor.admin && !(await is_owner(actor, task.group_id))) {
      new_status = 'review'
      owners_to_notify = (await db().query<{ employee_id: string }>(
        "SELECT employee_id FROM taskboard_domain_groupmember WHERE group_id = $1 AND role = 'owner' AND employee_id <> $2", [task.group_id, me])).rows.map(r => r.employee_id)
    }
  }

  const at = now()
  const reset_notify = status_changed || due_date !== task.due_date
  const completed_at = status_changed ? (new_status === 'done' ? at : null) : task.completed_at
  await db().query(
    `UPDATE taskboard_domain_task SET title = $1, description = $2, status = $3, priority = $4, due_date = $5, group_id = $6, type_id = $7,
       custom_fields = $8, completed_at = $9, deadline_notified_at = ${reset_notify ? 'NULL' : 'deadline_notified_at'}, updated_at = $10 WHERE uuid = $11`,
    [title, description, new_status, priority, due_date, group_id, type_id, JSON.stringify(custom_fields ?? {}), completed_at, at, task.uuid])

  await add_extra_attachments(task.uuid, me, extra)
  if (is_finished(new_status) && !is_finished(task.status)) await leave_next({ ...task, due_date })
  if (owners_to_notify.length) {
    await notify_each(owners_to_notify, me, {
      title: '🔔 Task chờ duyệt hoàn thành', body: `${actor.name} yêu cầu duyệt: "${task.title}"`, target_type: NOTIFY_TASK, target_uuid: task.uuid,
    })
  }
  if (status_changed) {
    await notify_task_members(task, me, {
      title: `📋 Task đổi trạng thái: "${STATUS_LABELS[new_status]}"`,
      body: `${actor.name} đã chuyển "${task.title}" sang ${STATUS_LABELS[new_status]}`,
    })
  }
  return get_task(task.uuid, me)
}

/** ADR-0185: one step of a task ({id, title?, done?, remove?}). Whoever works on it (creator, assignee, task-admin) adds, renames, takes out and
 *  ticks; the rest of the group reads. The progress is counted from the ticks, the status stays theirs to set. Nobody is notified. */
async function task_step(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const task = await load_task(ctx)
  const me = actor.emp.uuid
  if (task.created_by_id !== me && !actor.admin && !(await is_assignee(task.uuid, me))) throw denied()
  await atomic(async () => {
    const row = (await db().query<{ steps: TodoStep[] | null }>('SELECT steps FROM taskboard_domain_task WHERE uuid = $1 FOR UPDATE', [task.uuid])).rows[0]
    if (!row) throw notFound('Không tìm thấy task')
    await db().query('UPDATE taskboard_domain_task SET steps = $2, updated_at = $3 WHERE uuid = $1', [task.uuid, JSON.stringify(with_step(row.steps ?? [], ctx.data, true)), now()])
  })
  return get_task(task.uuid, me)
}

/** ADR-0172: {repeat: {freq, days?, since} | null}. Only who created the task decides how it comes back. */
async function task_repeat(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const task = await load_task(ctx)
  require_creator_or_admin(actor, task)
  await set_repeat(task, parse_repeat(ctx.data?.repeat))
  return get_task(task.uuid, actor.emp.uuid)
}

async function task_delete(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const task = await load_task(ctx)
  require_creator_or_admin(actor, task, 'Không có quyền xóa')
  const files = (await db().query<{ file_path: string }>('SELECT file_path FROM taskboard_domain_attachment WHERE task_id = $1', [task.uuid])).rows
  await db().query('DELETE FROM taskboard_domain_task WHERE uuid = $1', [task.uuid])
  for (const f of files) await delete_stored_file(f.file_path)
  return { ok: true }
}

async function assignee_add(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const task = await load_task(ctx)
  require_creator_or_admin(actor, task)
  const user_id = ctx.data?.user_id
  if (!user_id) throw bad('Thiếu user_id')
  if (!isUuid(user_id) || !(await active_employees([user_id.toLowerCase()])).size) throw bad('Người được giao không hợp lệ')
  const uid = user_id.toLowerCase()
  const added = await add_assignee_row(task.uuid, uid, actor.emp.uuid)
  if (added && uid !== actor.emp.uuid) {
    await notify_each([uid], actor.emp.uuid, {
      title: '📋 Bạn được thêm vào task', body: `${actor.name}: "${task.title}"`, target_type: NOTIFY_TASK, target_uuid: task.uuid,
    })
  }
  return get_task(task.uuid, actor.emp.uuid)
}

async function assignee_remove(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const task = await load_task(ctx)
  require_creator_or_admin(actor, task)
  await db().query('DELETE FROM taskboard_domain_assignee WHERE task_id = $1 AND employee_id = $2', [task.uuid, ctx.params.user_id])
  return get_task(task.uuid, actor.emp.uuid)
}

async function attachment_upload(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const task = await load_task(ctx)
  await require_files(actor, task)
  const file = ctx.files.find(f => f.field === 'file')
  if (!file) throw bad('Không có file')
  const stored = await save_upload(file, 'taskboard', { max_file_size: MAX_ATTACHMENT_SIZE, any_type: true })
  const id = randomUUID()
  try {
    await db().query(
      `INSERT INTO taskboard_domain_attachment (uuid, task_id, original_name, file_path, file_size, mime_type, uploaded_by_id, uploaded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, task.uuid, stored.original_name, stored.storage_key, stored.size, stored.content_type, actor.emp.uuid, now()])
  } catch (e) {
    await delete_stored_file(stored.storage_key)
    throw e
  }
  return (await attachments_of(task.uuid, id))[0]
}

async function attachment_delete(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const task = await load_task(ctx)
  await require_files(actor, task)
  const att = (await db().query<{ file_path: string }>('SELECT file_path FROM taskboard_domain_attachment WHERE uuid = $1 AND task_id = $2', [ctx.params.attachment_id, task.uuid])).rows[0]
  if (!att) throw notFound('Không tìm thấy')
  await db().query('DELETE FROM taskboard_domain_attachment WHERE uuid = $1', [ctx.params.attachment_id])
  await delete_stored_file(att.file_path)
  return { ok: true }
}

async function attachment_download(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const att = (await db().query<{ task_id: string; file_path: string; original_name: string; mime_type: string | null }>(
    'SELECT task_id, file_path, original_name, mime_type FROM taskboard_domain_attachment WHERE uuid = $1', [ctx.params.attachment_id])).rows[0]
  if (!att) throw notFound('Không tìm thấy')
  const task = (await task_row(att.task_id))!
  await require_view(actor, task)
  try {
    return await protected_file_response(att.file_path, att.original_name, att.mime_type || 'application/octet-stream')
  } catch (e) {
    if (e instanceof FileNotFoundError) throw notFound('Không tìm thấy')
    throw e
  }
}

async function comment_list(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const task = await load_task(ctx)
  await require_view(actor, task)
  return comments_of(task.uuid)
}

/** "@MRE12" (employee code) or "@NguyenVanA" / "@nguyen-van-a" (full name without spaces), Unicode letters allowed. */
export const mention_tokens = (content: string): string[] =>
  [...new Set((content.match(/@([\p{L}\p{N}_\-.]+)/gu) ?? []).map(m => m.slice(1)))]

async function comment_create(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const task = await load_task(ctx)
  await require_view(actor, task)
  const content = typeof ctx.data?.content === 'string' ? ctx.data.content.trim() : ''
  if (!content) throw bad('Nội dung không được để trống')
  const id = randomUUID()
  await db().query('INSERT INTO taskboard_domain_comment (uuid, task_id, employee_id, content, created_at) VALUES ($1, $2, $3, $4, $5)',
    [id, task.uuid, actor.emp.uuid, content, now()])
  const comment = (await comments_of(task.uuid, id))[0]
  const commenter = comment.full_name || comment.username
  await notify_task_members(task, actor.emp.uuid, {
    title: '💬 Bình luận mới trong task', body: `${commenter}: "${content.slice(0, 80)}" — [${task.title}]`,
  })
  // @mentions notify even people outside the task.
  for (const token of mention_tokens(content)) {
    const target = (await db().query<{ uuid: string }>(
      `SELECT e.uuid FROM people_domain_employee e WHERE ${ACTIVE_SQL()} AND (e.employee_code = $1
         OR lower(replace(e.display_name, ' ', '')) = lower($1) OR lower(replace(e.display_name, ' ', '-')) = lower($1))
       ORDER BY e.employee_code LIMIT 1`, [token])).rows[0]
    if (target && target.uuid !== actor.emp.uuid) {
      await notify_each([target.uuid], actor.emp.uuid, {
        title: `🔔 ${commenter} đã nhắc đến bạn`, body: `Trong task "${task.title}": "${content.slice(0, 100)}"`,
        target_type: NOTIFY_TASK, target_uuid: task.uuid,
      })
    }
  }
  return comment
}

async function review_decision(ctx: Ctx, approve: boolean) {
  const actor = await actor_of(ctx)
  const task = await load_task(ctx)
  if (task.status !== 'review') throw bad('Task không ở trạng thái chờ duyệt')
  if (!actor.admin && !(await is_owner(actor, task.group_id))) throw denied(approve ? 'Chỉ Owner nhóm mới duyệt được' : 'Chỉ Owner nhóm mới từ chối được')
  const at = now()
  if (approve) {
    await db().query(`UPDATE taskboard_domain_task SET status = 'done', completed_at = $1, updated_at = $1 WHERE uuid = $2`, [at, task.uuid])
    await notify_task_members(task, actor.emp.uuid, { title: '✅ Task đã được duyệt hoàn thành', body: `${actor.name} đã duyệt: "${task.title}"` })
  } else {
    const note = typeof ctx.data?.note === 'string' ? ctx.data.note.trim() : ''
    await db().query(`UPDATE taskboard_domain_task SET status = 'in_progress', completed_at = NULL, updated_at = $1 WHERE uuid = $2`, [at, task.uuid])
    if (note) {
      await db().query('INSERT INTO taskboard_domain_comment (uuid, task_id, employee_id, content, created_at) VALUES ($1, $2, $3, $4, $5)',
        [randomUUID(), task.uuid, actor.emp.uuid, `❌ Từ chối: ${note}`, at])
    }
    await notify_task_members(task, actor.emp.uuid, { title: '↩ Task bị từ chối, cần làm lại', body: `${actor.name}: "${task.title}"${note ? ' — ' + note : ''}` })
  }
  return get_task(task.uuid, actor.emp.uuid)
}

async function subscribe(ctx: Ctx, on: boolean) {
  const actor = await actor_of(ctx)
  const task = await load_task(ctx)
  await require_view(actor, task)
  if (on) {
    await db().query(`INSERT INTO taskboard_domain_subscription (uuid, task_id, employee_id, created_at) VALUES ($1, $2, $3, $4)
      ON CONFLICT (task_id, employee_id) DO NOTHING`, [randomUUID(), task.uuid, actor.emp.uuid, now()])
  } else {
    await db().query('DELETE FROM taskboard_domain_subscription WHERE task_id = $1 AND employee_id = $2', [task.uuid, actor.emp.uuid])
  }
  return { subscribed: on }
}

// ---------------------------------------------------------------- groups
async function load_group(ctx: Ctx): Promise<GroupRow> {
  const g = await group_row(ctx.params.id)
  if (!g) throw notFound('Không tìm thấy nhóm')
  return g
}
async function require_group_manager(actor: Actor, group_id: string, message = 'Không có quyền') {
  if (!actor.admin && (await membership(group_id, actor.emp.uuid))?.role !== 'owner') throw denied(message)
}

async function full_group(group: GroupRow, me: string) {
  const members = (await db().query<any>(
    `SELECT m.*, e.employee_code, e.display_name, tm.name AS team_name FROM taskboard_domain_groupmember m
     JOIN people_domain_employee e ON e.uuid = m.employee_id LEFT JOIN people_domain_team tm ON tm.uuid = e.team_id
     WHERE m.group_id = $1 AND ${not_admin_sql()} ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, m.joined_at, m.uuid`, [group.uuid])).rows
    .map(m => ({
      id: m.uuid, group_id: m.group_id, user_id: m.employee_id, role: m.role, joined_at: drfDateTime(m.joined_at),
      username: m.employee_code, full_name: m.display_name, avatar: null, employee_code: m.employee_code, department_name: m.team_name ?? null,
    }))
  const types = (await db().query<TypeRow & { task_count: number }>(
    `SELECT tt.*, (SELECT count(*)::int FROM taskboard_domain_task t WHERE t.type_id = tt.uuid) AS task_count
     FROM taskboard_domain_type tt WHERE tt.group_id = $1 ORDER BY tt.created_at, tt.uuid`, [group.uuid])).rows
    .map(t => ({ ...type_base(t), task_count: t.task_count }))
  const task_count = (await db().query<{ n: number }>('SELECT count(*)::int AS n FROM taskboard_domain_task WHERE group_id = $1', [group.uuid])).rows[0].n
  return { ...group_base(group), members, member_count: members.length, types, task_count, my_role: (await membership(group.uuid, me))?.role ?? null }
}

async function group_list(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const rows = (await db().query<any>(
    `SELECT tg.*,
       (SELECT count(*)::int FROM taskboard_domain_groupmember WHERE group_id = tg.uuid) AS member_count,
       (SELECT count(*)::int FROM taskboard_domain_type WHERE group_id = tg.uuid) AS type_count,
       (SELECT count(*)::int FROM taskboard_domain_task WHERE group_id = tg.uuid) AS task_count,
       e.display_name AS creator_name, m.role AS my_role
     FROM taskboard_domain_group tg
     LEFT JOIN people_domain_employee e ON e.uuid = tg.created_by_id
     ${actor.admin ? 'LEFT' : ''} JOIN taskboard_domain_groupmember m ON m.group_id = tg.uuid AND m.employee_id = $1
     ORDER BY tg.created_at DESC, tg.uuid`, [actor.emp.uuid])).rows
  return rows.map(g => ({
    ...group_base(g), member_count: g.member_count, type_count: g.type_count, task_count: g.task_count,
    creator_name: g.creator_name ?? null, my_role: g.my_role ?? null,
  }))
}

function group_fields(d: any, current?: GroupRow) {
  const name = d.name === undefined || d.name === null ? (current ? current.name : str(d.name, 120, 'Tên nhóm', { required: true })!) : str(d.name, 120, 'Tên nhóm', { required: true })!
  const description = d.description === undefined ? (current?.description ?? null) : (d.description === null ? null : str(d.description, 100_000, 'Mô tả'))
  const icon = d.icon === undefined || d.icon === null || d.icon === '' ? (current?.icon ?? '📋') : str(d.icon, 16, 'Icon')!
  const color = d.color === undefined || d.color === null || d.color === '' ? (current?.color ?? '#6366f1') : str(d.color, 7, 'Màu')!
  const category = d.category === undefined || d.category === null || d.category === '' ? (current?.category ?? 'personal') : choice(d.category, ['personal', 'work'] as const, 'Danh mục')
  return { name, description, icon, color, category }
}

async function group_create(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const d = ctx.data ?? {}
  if (typeof d.name !== 'string' || !d.name.trim()) throw bad('Tên nhóm là bắt buộc')
  const f = group_fields(d)
  const id = randomUUID()
  const at = now()
  await atomic(async () => {
    await db().query(
      `INSERT INTO taskboard_domain_group (uuid, name, description, icon, color, category, created_by_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`, [id, f.name, f.description, f.icon, f.color, f.category, actor.emp.uuid, at])
    // Creator becomes owner (never the system admin account, which already manages every group).
    if (!actor.superuser) {
      await db().query(`INSERT INTO taskboard_domain_groupmember (uuid, group_id, employee_id, role, joined_at) VALUES ($1, $2, $3, 'owner', $4)`,
        [randomUUID(), id, actor.emp.uuid, at])
    }
  })
  return respond(201, group_base((await group_row(id))!))
}

async function group_retrieve(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const group = await load_group(ctx)
  const m = await membership(group.uuid, actor.emp.uuid)
  if (!m && !actor.admin) throw denied('Bạn không là thành viên nhóm này')
  const full = await full_group(group, actor.emp.uuid)
  full.my_role = m?.role ?? (actor.admin ? 'admin' : null)
  return full
}

async function group_update(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const group = await load_group(ctx)
  await require_group_manager(actor, group.uuid, 'Chỉ owner mới chỉnh sửa được')
  const f = group_fields(ctx.data ?? {}, group)
  await db().query('UPDATE taskboard_domain_group SET name = $1, description = $2, icon = $3, color = $4, category = $5, updated_at = $6 WHERE uuid = $7',
    [f.name, f.description, f.icon, f.color, f.category, now(), group.uuid])
  return group_base((await group_row(group.uuid))!)
}

async function group_delete(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const group = await load_group(ctx)
  await require_group_manager(actor, group.uuid, 'Chỉ owner mới xóa được')
  await db().query('DELETE FROM taskboard_domain_group WHERE uuid = $1', [group.uuid])
  return { message: 'Đã xóa nhóm' }
}

async function member_add(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const group = await load_group(ctx)
  await require_group_manager(actor, group.uuid, 'Chỉ owner mới thêm thành viên')
  const { user_id } = ctx.data ?? {}
  const role = ctx.data?.role === undefined || ctx.data?.role === null || ctx.data?.role === '' ? 'member' : ctx.data.role
  if (!user_id) throw bad('user_id là bắt buộc')
  if (!['owner', 'member'].includes(role)) throw bad('Role không hợp lệ')
  if (!isUuid(user_id) || !(await active_employees([user_id.toLowerCase()])).size) throw bad('Người dùng không hợp lệ')
  const uid = user_id.toLowerCase()
  const r = await db().query(
    `INSERT INTO taskboard_domain_groupmember (uuid, group_id, employee_id, role, joined_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (group_id, employee_id) DO NOTHING RETURNING uuid`, [randomUUID(), group.uuid, uid, role, now()])
  if (!r.rows.length) throw apiError(409, 'Người dùng đã là thành viên')
  await notify_each([uid], actor.emp.uuid, {
    title: `👥 Bạn được thêm vào nhóm "${group.name}"`, body: 'Nhấn để xem chi tiết nhóm tác vụ', target_type: NOTIFY_GROUP, target_uuid: group.uuid,
  })
  return respond(201, { message: 'Đã thêm thành viên' })
}

async function member_update(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const group = await load_group(ctx)
  await require_group_manager(actor, group.uuid)
  const role = ctx.data?.role
  if (!['owner', 'member'].includes(role)) throw bad('Role không hợp lệ')
  const r = await db().query('UPDATE taskboard_domain_groupmember SET role = $1 WHERE group_id = $2 AND employee_id = $3 RETURNING uuid', [role, group.uuid, ctx.params.user_id])
  if (!r.rows.length) throw notFound('Không tìm thấy thành viên')
  return { message: 'Đã cập nhật' }
}

async function member_remove(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const group = await load_group(ctx)
  const self = ctx.params.user_id === actor.emp.uuid
  if (!self) await require_group_manager(actor, group.uuid)
  await db().query('DELETE FROM taskboard_domain_groupmember WHERE group_id = $1 AND employee_id = $2', [group.uuid, ctx.params.user_id])
  return { message: 'Đã xóa thành viên' }
}

function type_fields(d: any, current?: TypeRow) {
  const name = d.name === undefined || d.name === null ? (current?.name ?? '') : str(d.name, 120, 'Tên phân loại', { required: true })!
  const color = d.color === undefined || d.color === null || d.color === '' ? (current?.color ?? '#6366f1') : str(d.color, 7, 'Màu')!
  const icon = d.icon === undefined || d.icon === null || d.icon === '' ? (current?.icon ?? '📌') : str(d.icon, 16, 'Icon')!
  const description = d.description === undefined ? (current?.description ?? null) : (d.description === null ? null : str(d.description, 100_000, 'Mô tả'))
  const fields_schema = d.fields_schema === undefined ? (current ? current.fields_schema : []) : (Array.isArray(d.fields_schema) ? d.fields_schema : [])
  const create_permission = d.create_permission === undefined || d.create_permission === null || d.create_permission === ''
    ? (current?.create_permission ?? 'all') : choice(d.create_permission, ['all', 'owner_only'] as const, 'Quyền tạo')
  const require_approval = d.require_approval === undefined ? (current?.require_approval ?? false) : !!d.require_approval
  return { name, color, icon, description, fields_schema, create_permission, require_approval }
}

async function type_create(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const group = await load_group(ctx)
  await require_group_manager(actor, group.uuid, 'Chỉ owner mới tạo phân loại')
  const d = ctx.data ?? {}
  if (typeof d.name !== 'string' || !d.name.trim()) throw bad('Tên phân loại là bắt buộc')
  const f = type_fields(d)
  const id = randomUUID()
  await db().query(
    `INSERT INTO taskboard_domain_type (uuid, group_id, name, color, icon, description, fields_schema, create_permission, require_approval, created_by_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [id, group.uuid, f.name, f.color, f.icon, f.description, JSON.stringify(f.fields_schema), f.create_permission, f.require_approval, actor.emp.uuid, now()])
  return respond(201, type_base((await db().query<TypeRow>('SELECT * FROM taskboard_domain_type WHERE uuid = $1', [id])).rows[0]))
}

async function type_of_group(ctx: Ctx, group: GroupRow): Promise<TypeRow> {
  const t = (await db().query<TypeRow>('SELECT * FROM taskboard_domain_type WHERE uuid = $1 AND group_id = $2', [ctx.params.type_id, group.uuid])).rows[0]
  if (!t) throw notFound('Không tìm thấy phân loại')
  return t
}

async function type_update(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const group = await load_group(ctx)
  await require_group_manager(actor, group.uuid)
  const type = await type_of_group(ctx, group)
  const f = type_fields(ctx.data ?? {}, type)
  const r = await db().query<TypeRow>(
    `UPDATE taskboard_domain_type SET name = $1, color = $2, icon = $3, description = $4, fields_schema = $5, create_permission = $6, require_approval = $7
     WHERE uuid = $8 RETURNING *`,
    [f.name, f.color, f.icon, f.description, JSON.stringify(f.fields_schema ?? []), f.create_permission, f.require_approval, type.uuid])
  return type_base(r.rows[0])
}

async function type_delete(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const group = await load_group(ctx)
  await require_group_manager(actor, group.uuid)
  const type = await type_of_group(ctx, group)
  await db().query('DELETE FROM taskboard_domain_type WHERE uuid = $1', [type.uuid]) // tasks.type_id ON DELETE SET NULL
  return { message: 'Đã xóa loại task' }
}

async function group_tasks(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const group = await load_group(ctx)
  if (!(await membership(group.uuid, actor.emp.uuid)) && !actor.admin) throw denied()
  const params: unknown[] = [group.uuid]
  let where = 't.group_id = $1'
  const { status, type_id, priority, search } = ctx.query
  if (status) { params.push(status); where += ` AND t.status = $${params.length}` }
  if (type_id) {
    if (!isUuid(type_id)) return []
    params.push(type_id); where += ` AND t.type_id = $${params.length}`
  }
  if (priority) { params.push(priority); where += ` AND t.priority = $${params.length}` }
  if (search) { params.push(like(search)); where += ` AND t.title ILIKE $${params.length}` }
  const rows = (await db().query<any>(
    `SELECT t.*, ce.display_name AS creator_name, ce.employee_code AS creator_username,
       tt.name AS type_name, tt.color AS type_color, tt.icon AS type_icon, tt.fields_schema AS type_fields_schema,
       tt.require_approval AS type_require_approval, tt.create_permission AS type_create_permission,
       (SELECT count(*)::int FROM taskboard_domain_comment c WHERE c.task_id = t.uuid) AS comment_count
     FROM taskboard_domain_task t
     LEFT JOIN people_domain_employee ce ON ce.uuid = t.created_by_id
     LEFT JOIN taskboard_domain_type tt ON tt.uuid = t.type_id
     WHERE ${where}
     ORDER BY ${TASK_ORDER}, CASE t.status WHEN 'done' THEN 1 ELSE 0 END, t.due_date ASC NULLS FIRST, t.created_at DESC`, params)).rows
  const assignees = await assignees_for(rows.map(r => r.uuid))
  return rows.map(r => ({
    ...task_base(r), creator_name: r.creator_name ?? null, creator_username: r.creator_username ?? null,
    type_name: r.type_name ?? null, type_color: r.type_color ?? null, type_icon: r.type_icon ?? null,
    type_fields_schema: Array.isArray(r.type_fields_schema) ? r.type_fields_schema : [],
    type_require_approval: r.type_require_approval === null || r.type_require_approval === undefined ? null : (r.type_require_approval ? 1 : 0),
    type_create_permission: r.type_create_permission ?? null, comment_count: r.comment_count,
    assignees: (assignees.get(r.uuid) ?? []).map(({ task_id: _t, ...a }) => a),
  }))
}

// ---------------------------------------------------------------- deadline reminder
const VN_OFFSET_MS = 7 * 3600_000
const pad = (n: number) => String(n).padStart(2, '0')
/** Vietnam local "YYYY-MM-DDTHH:mm" of an instant. */
export function vn_local(at: Date): string {
  const d = new Date(at.getTime() + VN_OFFSET_MS)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}
/** Due moment as local "YYYY-MM-DDTHH:mm": a date-only due is the end of that day (23:59). */
const DUE_LOCAL_SQL = `CASE WHEN length(t.due_date) = 10 THEN t.due_date || 'T23:59' ELSE left(t.due_date, 16) END`

/**
 * One pass of the due-soon reminder (work.mrecom server.js): tasks due in about 55–65 minutes, not done/cancelled,
 * not yet notified → mark deadline_notified_at and notify every assignee. Returns the number of tasks reminded.
 * An advisory transaction lock makes concurrent passes a no-op.
 */
export async function runTaskDeadlineReminders(at?: Date): Promise<number> {
  const when = at ?? now()
  return atomic(async () => {
    const locked = (await db().query<{ locked: boolean }>("SELECT pg_try_advisory_xact_lock(hashtext('taskboard_domain.deadline_reminders')) AS locked")).rows[0].locked
    if (!locked) return 0
    const lo = vn_local(new Date(when.getTime() + 55 * 60_000))
    const hi = vn_local(new Date(when.getTime() + 65 * 60_000))
    const due = (await db().query<{ uuid: string; title: string; due_local: string }>(
      `SELECT t.uuid, t.title, ${DUE_LOCAL_SQL} AS due_local FROM taskboard_domain_task t
       WHERE t.status NOT IN ('done', 'cancelled') AND t.deadline_notified_at IS NULL AND t.due_date IS NOT NULL
         AND ${DUE_LOCAL_SQL} BETWEEN $1 AND $2 ORDER BY t.uuid FOR UPDATE`, [lo, hi])).rows
    for (const t of due) {
      await db().query('UPDATE taskboard_domain_task SET deadline_notified_at = $1 WHERE uuid = $2', [when, t.uuid])
      const ids = (await db().query<{ employee_id: string }>('SELECT employee_id FROM taskboard_domain_assignee WHERE task_id = $1', [t.uuid])).rows.map(r => r.employee_id)
      const hhmm = `${t.due_local.slice(11, 16)} ${t.due_local.slice(8, 10)}/${t.due_local.slice(5, 7)}`
      await notify_each(ids, null, {
        title: '⏰ Sắp đến hạn task!', body: `"${t.title}" đến hạn lúc ${hhmm} — còn khoảng 1 tiếng!`, target_type: NOTIFY_TASK, target_uuid: t.uuid,
      })
    }
    return due.length
  })
}

// ---------------------------------------------------------------- views
export const PeopleView = defineView({ get: people })
export const TaskListView = defineView({ get: task_list, post: task_create })
export const TaskDetailView = defineView({ get: task_retrieve, put: task_update, delete: task_delete })
export const TaskRepeatView = defineView({ put: task_repeat })
export const TaskAssigneesView = defineView({ post: assignee_add })
export const TaskAssigneeDetailView = defineView({ delete: assignee_remove })
export const TaskStepsView = defineView({ put: task_step })
export const TaskAttachmentsView = defineView({ post: attachment_upload })
export const TaskAttachmentDetailView = defineView({ delete: attachment_delete })
export const AttachmentDownloadView = defineView({ get: attachment_download })
export const TaskCommentsView = defineView({ get: comment_list, post: comment_create })
export const TaskApproveView = defineView({ post: ctx => review_decision(ctx, true) })
export const TaskRejectView = defineView({ post: ctx => review_decision(ctx, false) })
export const TaskSubscribeView = defineView({ post: ctx => subscribe(ctx, true), delete: ctx => subscribe(ctx, false) })
export const GroupListView = defineView({ get: group_list, post: group_create })
export const GroupDetailView = defineView({ get: group_retrieve, put: group_update, delete: group_delete })
export const GroupMembersView = defineView({ post: member_add })
export const GroupMemberDetailView = defineView({ put: member_update, delete: member_remove })
export const GroupTypesView = defineView({ post: type_create })
export const GroupTypeDetailView = defineView({ put: type_update, delete: type_delete })
export const GroupTasksView = defineView({ get: group_tasks })

export const views: [string, ViewDef][] = [
  ['people/', PeopleView],
  ['tasks/', TaskListView],
  ['tasks/<uuid:id>/', TaskDetailView],
  ['tasks/<uuid:id>/repeat/', TaskRepeatView],
  ['tasks/<uuid:id>/steps/', TaskStepsView],
  ['tasks/<uuid:id>/assignees/', TaskAssigneesView],
  ['tasks/<uuid:id>/assignees/<uuid:user_id>/', TaskAssigneeDetailView],
  ['tasks/<uuid:id>/attachments/', TaskAttachmentsView],
  ['tasks/<uuid:id>/attachments/<uuid:attachment_id>/', TaskAttachmentDetailView],
  ['attachments/<uuid:attachment_id>/download/', AttachmentDownloadView],
  ['tasks/<uuid:id>/comments/', TaskCommentsView],
  ['tasks/<uuid:id>/approve/', TaskApproveView],
  ['tasks/<uuid:id>/reject/', TaskRejectView],
  ['tasks/<uuid:id>/subscribe/', TaskSubscribeView],
  ['groups/', GroupListView],
  ['groups/<uuid:id>/', GroupDetailView],
  ['groups/<uuid:id>/members/', GroupMembersView],
  ['groups/<uuid:id>/members/<uuid:user_id>/', GroupMemberDetailView],
  ['groups/<uuid:id>/types/', GroupTypesView],
  ['groups/<uuid:id>/types/<uuid:type_id>/', GroupTypeDetailView],
  ['groups/<uuid:id>/tasks/', GroupTasksView],
]
