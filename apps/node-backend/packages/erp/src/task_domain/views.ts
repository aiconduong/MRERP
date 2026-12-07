// Port of task_domain/views.py (TaskViewSet, GoalViewSet, RecurrenceViewSet, attachment views). Same paths (see
// urls.ts), JSON, status codes and messages as Django. Querysets are SQL conditions from access.ts.
import { randomUUID } from 'node:crypto'
import { type Ctx, type RequestUser, type ViewDef, currentDb, defineView, noContent, notFound, now, pageWindow, permissionDenied, rawResponse, respond, validationError } from '@mrerp/core'
import { PyDateTime } from '../../../core/src/extra/erp-task-documents-pydatetime.js'
import { FileNotFoundError, protected_file_response } from '../config/file_storage.js'
import { get_actor_employee } from '../people_domain/access.js'
import { type Employee, type Team, require_employee_profile } from '../people_domain/models.js'
import { audit } from '../people_domain/services.js'
import { require_capability } from '../people_domain/views.js'
import { type Query, led_team_ids, visible_goals, visible_recurrences, visible_tasks } from './access.js'
import { CREATE_TASK, MANAGE_RECURRENCES, VIEW_TASK } from './capabilities.js'
import type { Goal, Recurrence, Task, TaskAttachment } from './models.js'
import {
  AttachmentUploadSerializer, type AssigneeOption, GoalCreateSerializer, GoalSerializer, GoalUpdateSerializer, RecurrenceCreateSerializer,
  RecurrenceSerializer, type SerializerContext, TaskAttachmentSerializerMany, TaskCreateSerializer, TaskOptionsSerializer, TaskSerializer,
  TaskUpdateSerializer, TransitionSerializer,
} from './serializers.js'
import {
  add_task_attachment, create_goal, create_task, generate_due_occurrences, goal_recipients, notify_many, soft_delete_task_attachment,
  transition_task, update_task, validate_assignment, validate_goal_task,
} from './services.js'

type User = RequestUser
const db = () => currentDb()
const user_of = (ctx: Ctx): User => ctx.user
const context = (ctx: Ctx): SerializerContext => ({ request: { user: ctx.user } })
const pageRequest = (ctx: Ctx) => ({ absoluteUrl: ctx.absoluteUrl(), query: ctx.query })

const DJANGO_404 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>Not Found</title>\n</head>\n<body>\n  <h1>Not Found</h1><p>The requested resource was not found on this server.</p>\n</body>\n</html>\n'
const html404 = () => rawResponse(404, DJANGO_404, 'text/html; charset=utf-8')
/** DefaultRouter lookup regex [^/.]+: a pk with a dot does not resolve (Django HTML 404). */
const withPk = (fn: (ctx: Ctx) => Promise<unknown>) => async (ctx: Ctx) => (ctx.params.pk === undefined || ctx.params.pk.includes('.') ? html404() : fn(ctx))

const UUID_RE = /^(?:urn:uuid:)?\{?([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})\}?$/i
/** uuid.UUID(value) as text, or null (Django raises ValidationError -> DRF get_object_or_404 -> Http404). */
function pyUuid(value: string): string | null {
  const m = UUID_RE.exec(value.trim())
  return m ? m.slice(1).join('-').toLowerCase() : null
}

const shift = (where: string, by: number) => (by ? where.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + by}`) : where)

/** queryset.get(pk=pk) through generics.get_object_or_404 (invalid UUID -> bare Http404). */
async function object_in<T>(table: string, alias: string, q: Query, pk: string, model: string): Promise<T> {
  const value = pyUuid(pk)
  if (value === null) throw notFound()
  const r = await db().query<T>(`SELECT ${alias}.* FROM ${table} ${alias} WHERE (${q.where}) AND ${alias}.uuid = $${q.params.length + 1}`, [...q.params, value])
  if (!r.rows[0]) throw notFound(`No ${model} matches the given query.`)
  return r.rows[0]
}

/** django.shortcuts.get_object_or_404 for an already validated UUID. */
async function get_or_404<T>(table: string, alias: string, q: Query, pk: string, model: string): Promise<T> {
  const r = await db().query<T>(`SELECT ${alias}.* FROM ${table} ${alias} WHERE (${q.where}) AND ${alias}.uuid = $${q.params.length + 1}`, [...q.params, pk])
  if (!r.rows[0]) throw notFound(`No ${model} matches the given query.`)
  return r.rows[0]
}

async function paginated<T>(ctx: Ctx, table: string, alias: string, q: Query, order: string, serialize: (row: T) => Promise<unknown>) {
  const count = Number((await db().query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} ${alias} WHERE ${q.where}`, q.params)).rows[0].n)
  const page = pageWindow(pageRequest(ctx), count)
  const rows = (await db().query<T>(`SELECT ${alias}.* FROM ${table} ${alias} WHERE ${q.where} ORDER BY ${order} LIMIT ${page.limit} OFFSET ${page.offset}`, q.params)).rows
  const results = []
  for (const row of rows) results.push(await serialize(row))
  return page.body(results)
}

const reload_task = async (pk: string) => (await db().query<Task>('SELECT * FROM task_domain_task WHERE uuid = $1', [pk])).rows[0]

// ---------------------------------------------------------------- TaskViewSet
const TASKS = 'task_domain_task'

/** get_queryset(): visible_tasks(user).order_by("-created_at") */
async function task_object(ctx: Ctx): Promise<Task> {
  return object_in<Task>(TASKS, 't', await visible_tasks(user_of(ctx)), ctx.params.pk, 'Task')
}

async function task_assignment_options(ctx: Ctx) {
  const user = user_of(ctx)
  const actor = await get_actor_employee(user)
  await require_capability(user, VIEW_TASK)
  await require_capability(user, CREATE_TASK)
  const where = ["e.employment_status IN ('probation', 'official')", 'e.team_id IS NOT NULL']
  const params: unknown[] = []
  let teams_where = 't.is_active'
  const team_params: unknown[] = []
  if (user.hasPerm('task_domain.view_company_tasks')) {
    params.push(actor.uuid)
    where.push(`NOT (e.uuid = $${params.length})`)
  } else if (user.hasPerm('task_domain.view_team_tasks')) {
    const led = await led_team_ids(actor)
    params.push(actor.uuid, led)
    where.push(`(e.uuid = $${params.length - 1} OR e.team_id = ANY($${params.length}::uuid[]))`)
    team_params.push(led)
    teams_where += ' AND t.uuid = ANY($1::uuid[])'
  } else {
    params.push(actor.uuid)
    where.push(`e.uuid = $${params.length}`)
    teams_where = 'FALSE'
  }
  const assignees = (await db().query<AssigneeOption>(
    `SELECT e.uuid, e.display_name, e.employee_code, e.team_id, tm.name AS team_name FROM people_domain_employee e
     JOIN people_domain_team tm ON tm.uuid = e.team_id WHERE ${where.join(' AND ')} ORDER BY e.display_name, e.employee_code`, params)).rows
  const teams = teams_where === 'FALSE' ? [] : (await db().query<{ uuid: string; name: string }>(
    `SELECT t.uuid, t.name FROM people_domain_team t WHERE ${teams_where} ORDER BY t.name`, team_params)).rows
  return TaskOptionsSerializer({ assignees, teams })
}

async function task_list(ctx: Ctx) {
  const q = await visible_tasks(user_of(ctx))
  return paginated<Task>(ctx, TASKS, 't', q, 't.created_at DESC', row => TaskSerializer(row, context(ctx)))
}

async function task_create(ctx: Ctx) {
  const user = user_of(ctx)
  await require_capability(user, CREATE_TASK)
  const data: Record<string, any> = { ...TaskCreateSerializer.validate(ctx.data) }
  const assignee_uuid = data.assignee_uuid
  delete data.assignee_uuid
  const assignee = (await db().query<Employee>(
    "SELECT * FROM people_domain_employee WHERE uuid = $1 AND employment_status IN ('probation', 'official')", [assignee_uuid])).rows[0]
  if (!assignee) throw notFound('No Employee matches the given query.')
  const goal_uuid = data.goal_uuid ?? null
  delete data.goal_uuid
  const goal = goal_uuid ? await get_or_404<Goal>('task_domain_goal', 'g', await visible_goals(user), goal_uuid, 'Goal') : null
  const task = await create_task({ actor: user, assignee, goal, title: data.title, description: data.description, due_at: data.due_at })
  return respond(201, await TaskSerializer(await reload_task(task.uuid), context(ctx)))
}

async function task_retrieve(ctx: Ctx) {
  return TaskSerializer(await task_object(ctx), context(ctx))
}

async function task_partial_update(ctx: Ctx) {
  const user = user_of(ctx)
  const task = await task_object(ctx)
  const data: Record<string, any> = { ...TaskUpdateSerializer.validate(ctx.data) }
  if ('goal_uuid' in data) {
    const goal_uuid = data.goal_uuid
    delete data.goal_uuid
    data.goal = goal_uuid ? await get_or_404<Goal>('task_domain_goal', 'g', await visible_goals(user), goal_uuid, 'Goal') : null
  }
  const updated = await update_task({ actor: user, task, validated_data: data })
  return TaskSerializer(await reload_task(updated.uuid), context(ctx))
}

async function task_transition(ctx: Ctx) {
  const task = await task_object(ctx)
  const v = TransitionSerializer.validate(ctx.data)
  const updated = await transition_task({ actor: user_of(ctx), task, action: v.action, note: v.note as string })
  return TaskSerializer(await reload_task(updated.uuid), context(ctx))
}

async function task_attachments(ctx: Ctx) {
  const task = await task_object(ctx)
  const v = AttachmentUploadSerializer.validate(ctx.data)
  const uploads = ctx.files.filter(f => f.field === 'attachments')
  if (!uploads.length) throw validationError({ attachments: 'Hãy chọn ít nhất một file.' })
  const created = await add_task_attachment({ actor: user_of(ctx), task, uploads, kind: v.kind })
  return respond(201, await TaskAttachmentSerializerMany(created))
}

export const TaskViewSet = {
  list: defineView({ get: task_list, post: task_create }),
  assignment_options: defineView({ get: task_assignment_options }),
  detail: defineView({ get: withPk(task_retrieve), patch: withPk(task_partial_update) }),
  attachments: defineView({ post: withPk(task_attachments) }),
  transition: defineView({ post: withPk(task_transition) }),
} satisfies Record<string, ViewDef>

// ---------------------------------------------------------------- GoalViewSet
const GOALS = 'task_domain_goal'

async function goal_queryset(ctx: Ctx): Promise<Query> {
  await get_actor_employee(user_of(ctx))
  return visible_goals(user_of(ctx))
}

async function goal_list(ctx: Ctx) {
  return paginated<Goal>(ctx, GOALS, 'g', await goal_queryset(ctx), 'g.created_at DESC', row => GoalSerializer(row))
}

async function goal_create(ctx: Ctx) {
  const v: Record<string, any> = { ...GoalCreateSerializer.validate(ctx.data) }
  const team_uuid = v.team_uuid ?? null
  const team = team_uuid
    ? (await db().query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1 AND is_active', [team_uuid])).rows[0] ?? null
    : null
  if (team_uuid && !team) throw notFound('No Team matches the given query.')
  const goal = await create_goal({
    actor: user_of(ctx), team, title: v.title, description: v.description, scope: v.scope, period: v.period, starts_on: v.starts_on, ends_on: v.ends_on,
  })
  return respond(201, await GoalSerializer(goal))
}

async function goal_retrieve(ctx: Ctx) {
  return GoalSerializer(await object_in<Goal>(GOALS, 'g', await goal_queryset(ctx), ctx.params.pk, 'Goal'))
}

async function goal_partial_update(ctx: Ctx) {
  const user = user_of(ctx)
  const goal = await object_in<Goal>(GOALS, 'g', await goal_queryset(ctx), ctx.params.pk, 'Goal')
  if (goal.scope === 'company') {
    if (!user.hasPerm('task_domain.manage_company_goals')) throw permissionDenied('Chỉ CEO sửa mục tiêu công ty.')
  } else if (!user.hasPerm('task_domain.manage_goals')) {
    throw permissionDenied('Bạn không có capability sửa mục tiêu Team.')
  }
  const v = GoalUpdateSerializer.validate(ctx.data)
  const allowed = new Set(['title', 'description', 'period', 'starts_on', 'ends_on'])
  const candidate_start = v.starts_on ?? String(goal.starts_on).slice(0, 10)
  const candidate_end = v.ends_on ?? String(goal.ends_on).slice(0, 10)
  if (candidate_end < candidate_start) throw validationError({ ends_on: 'Ngày kết thúc phải sau ngày bắt đầu.' })
  const next: Record<string, any> = { ...goal }
  for (const [field, value] of Object.entries(v)) if (allowed.has(field)) next[field] = value
  const at = now()
  const saved = (await db().query<Goal>(
    `UPDATE task_domain_goal SET title = $1, description = $2, scope = $3, period = $4, starts_on = $5, ends_on = $6, is_active = $7,
       created_by_id = $8, team_id = $9, updated_at = $10 WHERE uuid = $11 RETURNING *`,
    [next.title, next.description, next.scope, next.period, String(next.starts_on).slice(0, 10), String(next.ends_on).slice(0, 10), next.is_active,
      next.created_by_id, next.team_id, at, goal.uuid])).rows[0]
  await audit({ actor: user, action: 'goal.updated', target: saved, target_type: 'Goal', changes: { fields: Object.keys(v).filter(k => allowed.has(k)).sort() } })
  const actor_employee = await require_employee_profile(user)
  await notify_many({
    recipients: await goal_recipients(saved, actor_employee.uuid), kind: 'goal', title: 'Mục tiêu đã thay đổi', body: saved.title,
    target_type: 'goal', target_uuid: saved.uuid, key_prefix: `goal-updated:${saved.uuid}:${PyDateTime.fromDate(at).isoformat()}`,
  })
  return GoalSerializer(saved)
}

export const GoalViewSet = {
  list: defineView({ get: goal_list, post: goal_create }),
  detail: defineView({ get: withPk(goal_retrieve), patch: withPk(goal_partial_update) }),
} satisfies Record<string, ViewDef>

// ---------------------------------------------------------------- RecurrenceViewSet
const RECURRENCES = 'task_domain_recurrence'

async function recurrence_queryset(ctx: Ctx): Promise<Query> {
  await get_actor_employee(user_of(ctx))
  return visible_recurrences(user_of(ctx))
}
const recurrence_object = async (ctx: Ctx) => object_in<Recurrence>(RECURRENCES, 'r', await recurrence_queryset(ctx), ctx.params.pk, 'Recurrence')

async function recurrence_list(ctx: Ctx) {
  return paginated<Recurrence>(ctx, RECURRENCES, 'r', await recurrence_queryset(ctx), 'r.created_at DESC', row => RecurrenceSerializer(row, context(ctx)))
}

async function recurrence_create(ctx: Ctx) {
  const user = user_of(ctx)
  await require_capability(user, MANAGE_RECURRENCES)
  const data: Record<string, any> = { ...RecurrenceCreateSerializer.validate(ctx.data) }
  const assignee_uuid = data.assignee_uuid
  delete data.assignee_uuid
  const assignee = (await db().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [assignee_uuid])).rows[0]
  if (!assignee) throw notFound('No Employee matches the given query.')
  await validate_assignment(user, assignee)
  if (!assignee.team_id) throw validationError({ assignee_uuid: 'Người nhận phải thuộc Team.' })
  const goal_uuid = data.goal_uuid ?? null
  delete data.goal_uuid
  const goal = goal_uuid ? await get_or_404<Goal>('task_domain_goal', 'g', await visible_goals(user), goal_uuid, 'Goal') : null
  const start_at = data.start_at as PyDateTime
  validate_goal_task(goal, { team_id: assignee.team_id, due_at: start_at.addMinutes(data.deadline_offset_minutes) })
  if (goal && (!data.end_date || data.end_date > String(goal.ends_on).slice(0, 10))) {
    throw validationError({ end_date: 'Lịch gắn Goal phải có ngày dừng trong timebox của Goal.' })
  }
  const actor_employee = await require_employee_profile(user)
  const at = now()
  const recurrence = (await db().query<Recurrence>(
    `INSERT INTO task_domain_recurrence (created_at, updated_at, uuid, title, description, frequency, "interval", start_at, next_occurrence_at,
       anchor_day, deadline_offset_minutes, end_date, status, assignee_id, creator_id, goal_id, team_id)
     VALUES ($1, $1, $2, $3, $4, $5, $6, $7, $7, $8, $9, $10, 'active', $11, $12, $13, $14) RETURNING *`,
    [at, randomUUID(), data.title, data.description ?? '', data.frequency, data.interval, start_at.isoformat(),
      data.frequency === 'monthly' ? start_at.day : null, data.deadline_offset_minutes, data.end_date ?? null,
      assignee.uuid, actor_employee.uuid, goal?.uuid ?? null, assignee.team_id])).rows[0]
  await audit({
    actor: user, action: 'task.recurrence.created', target: recurrence, target_type: 'Recurrence',
    changes: { frequency: recurrence.frequency, interval: recurrence.interval, assignee: String(assignee.uuid) },
  })
  await generate_due_occurrences(recurrence)
  const fresh = (await db().query<Recurrence>('SELECT * FROM task_domain_recurrence WHERE uuid = $1', [recurrence.uuid])).rows[0]
  return respond(201, await RecurrenceSerializer(fresh, context(ctx)))
}

async function recurrence_retrieve(ctx: Ctx) {
  return RecurrenceSerializer(await recurrence_object(ctx), context(ctx))
}

async function _set_status(ctx: Ctx, recurrence: Recurrence, value: Recurrence['status']) {
  const user = user_of(ctx)
  await require_capability(user, MANAGE_RECURRENCES)
  if (recurrence.creator_id !== (await require_employee_profile(user)).uuid && !user.hasPerm('task_domain.view_company_tasks')) {
    throw permissionDenied('Chỉ người tạo hoặc CEO quản lý lịch lặp này.')
  }
  const at = now()
  await db().query('UPDATE task_domain_recurrence SET status = $1, updated_at = $2 WHERE uuid = $3', [value, at, recurrence.uuid])
  // The in-memory instance (not refreshed after generate_due_occurrences), as Python serializes it.
  const current: Recurrence = { ...recurrence, status: value }
  await audit({ actor: user, action: `task.recurrence.${value}`, target: current, target_type: 'Recurrence', changes: { status: value } })
  if (value === 'active') await generate_due_occurrences(current)
  return RecurrenceSerializer(current, context(ctx))
}

export const RecurrenceViewSet = {
  list: defineView({ get: recurrence_list, post: recurrence_create }),
  detail: defineView({ get: withPk(recurrence_retrieve) }),
  pause: defineView({ post: withPk(async ctx => _set_status(ctx, await recurrence_object(ctx), 'paused')) }),
  resume: defineView({
    post: withPk(async ctx => {
      const recurrence = await recurrence_object(ctx)
      if (recurrence.status === 'stopped') throw validationError({ status: 'Lịch đã dừng không thể chạy lại.' })
      return _set_status(ctx, recurrence, 'active')
    }),
  }),
  stop: defineView({ post: withPk(async ctx => _set_status(ctx, await recurrence_object(ctx), 'stopped')) }),
} satisfies Record<string, ViewDef>

// ---------------------------------------------------------------- attachments
async function visible_attachment(ctx: Ctx): Promise<TaskAttachment> {
  const q = await visible_tasks(user_of(ctx))
  const attachment = (await db().query<TaskAttachment>(
    `SELECT a.* FROM task_domain_taskattachment a WHERE a.uuid = $${q.params.length + 1} AND a.deleted_at IS NULL
     AND a.task_id IN (SELECT t.uuid FROM task_domain_task t WHERE ${shift(q.where, 0)}) ORDER BY a.created_at LIMIT 1`,
    [...q.params, ctx.params.attachment_uuid])).rows[0]
  if (!attachment) throw notFound()
  return attachment
}

export const TaskAttachmentDetailView = defineView({
  async delete(ctx) {
    const attachment = await visible_attachment(ctx)
    await soft_delete_task_attachment({ actor: user_of(ctx), attachment })
    return noContent()
  },
})

export const TaskAttachmentDownloadView = defineView({
  async get(ctx) {
    const attachment = await visible_attachment(ctx)
    try {
      return await protected_file_response(attachment.storage_key, attachment.original_name, attachment.content_type)
    } catch (e) {
      if (e instanceof FileNotFoundError) throw notFound()
      throw e
    }
  },
})

/** DefaultRouter API root of this urlconf. */
export const TasksRoot = defineView({
  get(ctx) {
    const base = `${ctx.secure ? 'https' : 'http'}://${ctx.host}/api/v1/tasks/`
    return { tasks: `${base}tasks/`, goals: `${base}goals/`, recurrences: `${base}recurrences/` }
  },
})
