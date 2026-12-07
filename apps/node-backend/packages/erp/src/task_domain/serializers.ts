// Port of task_domain/serializers.py.
// Output serializers are async functions returning the DRF representation (same keys, same order).
// Input serializers are objects with validate(data) -> validated_data (throws the DRF 400 like is_valid(raise_exception=True));
// keys appear in validated_data only when given, in field order, as DRF does.
import {
  type Errors, type RequestUser, charField, choiceField, currentDb, dateField, drfDateTime, intField, uuidField, validationError,
} from '@mrerp/core'
import { type PyDateTime, dateTimeField, py_round } from '../../../core/src/extra/erp-task-documents-pydatetime.js'
import { require_employee_profile } from '../people_domain/models.js'
import { manages_team } from './access.js'
import {
  type Goal, Goal_Period, Goal_Scope, type Recurrence, Recurrence_Frequency, Recurrence_get_frequency_display, Recurrence_get_status_display,
  type Task, type TaskAttachment, TaskAttachment_Kind, Task_get_status_display,
} from './models.js'

export interface SerializerContext { request?: { user: RequestUser } | null }

const db = () => currentDb()
const str = (v: unknown) => (v == null ? null : String(v))
const date = (v: unknown) => (v == null ? null : String(v).slice(0, 10))

async function employee_field(pk: string | null, col: 'display_name' | 'employee_code'): Promise<string | null> {
  if (!pk) return null
  return (await db().query<Record<string, string>>(`SELECT ${col} FROM people_domain_employee WHERE uuid = $1`, [pk])).rows[0]?.[col] ?? null
}
async function team_name(pk: string | null): Promise<string | null> {
  if (!pk) return null
  return (await db().query<{ name: string }>('SELECT name FROM people_domain_team WHERE uuid = $1', [pk])).rows[0]?.name ?? null
}
async function task_of(pk: string): Promise<Task> {
  return (await db().query<Task>('SELECT * FROM task_domain_task WHERE uuid = $1', [pk])).rows[0]
}

function fail(errors: Errors) {
  if (Object.keys(errors).length) throw validationError(errors)
}
function put<T>(out: Record<string, unknown>, key: string, value: T | undefined) {
  if (value !== undefined) out[key] = value
}

// ---------------------------------------------------------------- TaskAttachmentSerializer
export async function TaskAttachmentSerializer(attachment: TaskAttachment, context: SerializerContext = {}) {
  const get_can_delete = async (): Promise<boolean> => {
    const request = context.request
    if (!request) return false
    const actor = await require_employee_profile(request.user)
    const task = await task_of(attachment.task_id)
    if (attachment.kind === 'evidence') return attachment.uploaded_by_id === actor.uuid && task.assignee_id === actor.uuid
    if (attachment.uploaded_by_id === actor.uuid) return true

    return manages_team(request.user, task.team_id)
  }
  return {
    uuid: str(attachment.uuid),
    kind: attachment.kind,
    original_name: attachment.original_name,
    content_type: attachment.content_type,
    size: Number(attachment.size),
    uploaded_by_name: await employee_field(attachment.uploaded_by_id, 'display_name'),
    download_url: `/api/v1/tasks/attachments/${attachment.uuid}/download/`,
    can_delete: await get_can_delete(),
    created_at: drfDateTime(attachment.created_at),
  }
}

export async function TaskAttachmentSerializerMany(items: TaskAttachment[], context: SerializerContext = {}) {
  const out = []
  for (const item of items) out.push(await TaskAttachmentSerializer(item, context))
  return out
}

// ---------------------------------------------------------------- TaskSerializer
export async function TaskSerializer(task: Task, context: SerializerContext = {}) {
  const request = context.request ?? null
  const me = request ? await require_employee_profile(request.user) : null

  const get_can_add_brief = async () => (request ? task.creator_id === me!.uuid || await manages_team(request.user, task.team_id) : false)
  const get_can_add_evidence = () => !!(request && task.assignee_id === me!.uuid)
  const get_can_edit = async () => task.status !== 'completed' && await get_can_add_brief()
  const get_can_submit = () => !!(request && task.assignee_id === me!.uuid && ['in_progress', 'rework'].includes(task.status))
  const get_can_review = async () => {
    if (!request || task.status !== 'pending_review' || task.assignee_id === me!.uuid) return false
    return !!(request.user.hasPerm('task_domain.accept_task') && await manages_team(request.user, task.team_id))
  }
  const attachments = (await db().query<TaskAttachment>(
    'SELECT * FROM task_domain_taskattachment WHERE task_id = $1 AND deleted_at IS NULL ORDER BY created_at', [task.uuid])).rows
  const goal_title = task.goal_id
    ? (await db().query<{ title: string }>('SELECT title FROM task_domain_goal WHERE uuid = $1', [task.goal_id])).rows[0]?.title ?? null
    : null
  return {
    uuid: str(task.uuid),
    title: task.title,
    description: task.description,
    creator: str(task.creator_id),
    creator_name: await employee_field(task.creator_id, 'display_name'),
    assignee: str(task.assignee_id),
    assignee_name: await employee_field(task.assignee_id, 'display_name'),
    assignee_code: await employee_field(task.assignee_id, 'employee_code'),
    team: str(task.team_id),
    team_name: await team_name(task.team_id),
    goal: str(task.goal_id),
    goal_title,
    due_at: drfDateTime(task.due_at),
    progress: task.progress,
    status: task.status,
    status_label: Task_get_status_display(task),
    review_note: task.review_note,
    recurrence: str(task.recurrence_id),
    scheduled_for: drfDateTime(task.scheduled_for),
    version: task.version,
    attachments: await TaskAttachmentSerializerMany(attachments, context),
    can_submit: get_can_submit(),
    can_review: await get_can_review(),
    can_edit: await get_can_edit(),
    can_add_brief: await get_can_add_brief(),
    can_add_evidence: get_can_add_evidence(),
    created_at: drfDateTime(task.created_at),
    updated_at: drfDateTime(task.updated_at),
  }
}

// ---------------------------------------------------------------- options
export interface AssigneeOption { uuid: string; display_name: string; employee_code: string; team_id: string; team_name: string }

export function TaskAssigneeOptionSerializer(e: AssigneeOption) {
  return { uuid: str(e.uuid), display_name: e.display_name, employee_code: e.employee_code, team: str(e.team_id), team_name: e.team_name }
}

export function TaskTeamOptionSerializer(t: { uuid: string; name: string }) {
  return { uuid: str(t.uuid), name: t.name }
}

export function TaskOptionsSerializer(o: { assignees: AssigneeOption[]; teams: { uuid: string; name: string }[] }) {
  return { assignees: o.assignees.map(TaskAssigneeOptionSerializer), teams: o.teams.map(TaskTeamOptionSerializer) }
}

// ---------------------------------------------------------------- input serializers
export interface TaskCreateData { title: string; description?: string; assignee_uuid: string; due_at: PyDateTime; goal_uuid?: string | null }

export const TaskCreateSerializer = {
  validate(data: any): TaskCreateData {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'title', charField(data, 'title', errors, { minLength: 1, maxLength: 180 }))
    put(out, 'description', charField(data, 'description', errors, { required: false, allowBlank: true, maxLength: 12000 }))
    put(out, 'assignee_uuid', uuidField(data, 'assignee_uuid', errors))
    put(out, 'due_at', dateTimeField(data, 'due_at', errors))
    put(out, 'goal_uuid', uuidField(data, 'goal_uuid', errors, { required: false, allowNull: true }))
    fail(errors)
    return out as unknown as TaskCreateData
  },
}

export const TaskUpdateSerializer = {
  validate(data: any): Record<string, any> {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'title', charField(data, 'title', errors, { minLength: 1, maxLength: 180, required: false }))
    put(out, 'description', charField(data, 'description', errors, { maxLength: 12000, allowBlank: true, required: false }))
    put(out, 'due_at', dateTimeField(data, 'due_at', errors, { required: false }))
    put(out, 'progress', intField(data, 'progress', errors, { min: 0, max: 100, required: false }))
    put(out, 'goal_uuid', uuidField(data, 'goal_uuid', errors, { required: false, allowNull: true }))
    fail(errors)
    return out
  },
}

export const TransitionSerializer = {
  validate(data: any): { action: string; note?: string } {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'action', choiceField(data, 'action', errors, ['submit', 'accept', 'rework']))
    put(out, 'note', charField(data, 'note', errors, { required: false, allowBlank: true, maxLength: 4000 }))
    fail(errors)
    return out as { action: string; note?: string }
  },
}

// ---------------------------------------------------------------- GoalSerializer
export async function GoalSerializer(goal: Goal) {
  const agg = (await db().query<{ value: number | null; n: number }>(
    `SELECT AVG(CASE WHEN status = 'completed' THEN 100 ELSE progress END)::float8 AS value, count(*)::int AS n
     FROM task_domain_task WHERE goal_id = $1`, [goal.uuid])).rows[0]
  return {
    uuid: str(goal.uuid),
    title: goal.title,
    description: goal.description,
    scope: goal.scope,
    team: str(goal.team_id),
    team_name: await team_name(goal.team_id),
    period: goal.period,
    starts_on: date(goal.starts_on),
    ends_on: date(goal.ends_on),
    created_by_name: await employee_field(goal.created_by_id, 'display_name'),
    is_active: goal.is_active,
    progress: py_round(Number(agg.value ?? 0) || 0),
    task_count: Number(agg.n),
    created_at: drfDateTime(goal.created_at),
    updated_at: drfDateTime(goal.updated_at),
  }
}

export interface GoalCreateData { title: string; description?: string; scope: string; team_uuid?: string | null; period: string; starts_on: string; ends_on: string }

export const GoalCreateSerializer = {
  validate(data: any): GoalCreateData {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'title', charField(data, 'title', errors, { minLength: 1, maxLength: 180 }))
    put(out, 'description', charField(data, 'description', errors, { required: false, allowBlank: true, maxLength: 12000 }))
    put(out, 'scope', choiceField(data, 'scope', errors, Object.keys(Goal_Scope)))
    put(out, 'team_uuid', uuidField(data, 'team_uuid', errors, { required: false, allowNull: true }))
    put(out, 'period', choiceField(data, 'period', errors, Object.keys(Goal_Period)))
    put(out, 'starts_on', dateField(data, 'starts_on', errors))
    put(out, 'ends_on', dateField(data, 'ends_on', errors))
    fail(errors)
    if ((out.ends_on as string) < (out.starts_on as string)) throw validationError({ ends_on: 'Ngày kết thúc phải sau ngày bắt đầu.' })
    return out as unknown as GoalCreateData
  },
}

export const GoalUpdateSerializer = {
  validate(data: any): Record<string, any> {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'title', charField(data, 'title', errors, { minLength: 1, maxLength: 180, required: false }))
    put(out, 'description', charField(data, 'description', errors, { allowBlank: true, maxLength: 12000, required: false }))
    put(out, 'period', choiceField(data, 'period', errors, Object.keys(Goal_Period), { required: false }))
    put(out, 'starts_on', dateField(data, 'starts_on', errors, { required: false }))
    put(out, 'ends_on', dateField(data, 'ends_on', errors, { required: false }))
    fail(errors)
    return out
  },
}

// ---------------------------------------------------------------- RecurrenceSerializer
export async function RecurrenceSerializer(recurrence: Recurrence, context: SerializerContext = {}) {
  const request = context.request ?? null
  let can_manage = false
  if (request && request.user.hasPerm('task_domain.manage_recurrences')) {
    can_manage = recurrence.creator_id === (await require_employee_profile(request.user)).uuid || request.user.hasPerm('task_domain.view_company_tasks')
  }
  return {
    uuid: str(recurrence.uuid),
    title: recurrence.title,
    description: recurrence.description,
    creator_name: await employee_field(recurrence.creator_id, 'display_name'),
    assignee: str(recurrence.assignee_id),
    assignee_name: await employee_field(recurrence.assignee_id, 'display_name'),
    team: str(recurrence.team_id),
    team_name: await team_name(recurrence.team_id),
    goal: str(recurrence.goal_id),
    frequency: recurrence.frequency,
    frequency_label: Recurrence_get_frequency_display(recurrence),
    interval: recurrence.interval,
    start_at: drfDateTime(recurrence.start_at),
    next_occurrence_at: drfDateTime(recurrence.next_occurrence_at),
    deadline_offset_minutes: recurrence.deadline_offset_minutes,
    end_date: date(recurrence.end_date),
    status: recurrence.status,
    status_label: Recurrence_get_status_display(recurrence),
    can_manage: !!can_manage,
    created_at: drfDateTime(recurrence.created_at),
  }
}

export interface RecurrenceCreateData {
  title: string; description?: string; assignee_uuid: string; goal_uuid?: string | null; frequency: string; interval: number
  start_at: PyDateTime; deadline_offset_minutes: number; end_date?: string | null
}

export const RecurrenceCreateSerializer = {
  validate(data: any): RecurrenceCreateData {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'title', charField(data, 'title', errors, { minLength: 1, maxLength: 180 }))
    put(out, 'description', charField(data, 'description', errors, { required: false, allowBlank: true, maxLength: 12000 }))
    put(out, 'assignee_uuid', uuidField(data, 'assignee_uuid', errors))
    put(out, 'goal_uuid', uuidField(data, 'goal_uuid', errors, { required: false, allowNull: true }))
    put(out, 'frequency', choiceField(data, 'frequency', errors, Object.keys(Recurrence_Frequency)))
    put(out, 'interval', intField(data, 'interval', errors, { min: 1, max: 365 }))
    put(out, 'start_at', dateTimeField(data, 'start_at', errors))
    put(out, 'deadline_offset_minutes', intField(data, 'deadline_offset_minutes', errors, { min: 1, max: 525600 }))
    put(out, 'end_date', dateField(data, 'end_date', errors, { required: false, allowNull: true }))
    fail(errors)
    const end_date = out.end_date as string | null | undefined
    if (end_date && end_date < (out.start_at as PyDateTime).date()) throw validationError({ end_date: 'Ngày dừng không được trước kỳ đầu tiên.' })
    return out as unknown as RecurrenceCreateData
  },
}

export const AttachmentUploadSerializer = {
  validate(data: any): { kind: string } {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'kind', choiceField(data, 'kind', errors, Object.keys(TaskAttachment_Kind)))
    fail(errors)
    return out as { kind: string }
  },
}
