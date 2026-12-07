// Port of task_domain/services.py: Task/Goal/Recurrence writes, attachments and recurring occurrences.
// Datetimes are PyDateTime (core/extra) so isoformat()/str() in audit and dedup keys match Python: values parsed
// by DRF are +07:00, values loaded from the database are UTC.
import { randomUUID } from 'node:crypto'
import {
  type AuthUser, type RequestUser, type UploadedFile, atomic, authUser, currentDb, now, permissionDenied, userById, validationError,
} from '@mrerp/core'
import { PyDateTime, monthDays } from '../../../core/src/extra/erp-task-documents-pydatetime.js'
import { MAX_FILES_PER_PARENT, delete_stored_file, save_upload } from '../config/file_storage.js'
import { type Employee, type Team, require_employee_profile } from '../people_domain/models.js'
import { py_strip } from '../people_domain/employee_codes.js'
import { audit, isIntegrityError } from '../people_domain/services.js'
import { manages_team } from './access.js'
import { type Goal, type Recurrence, type Task, type TaskAttachment, Goal_str, Task_get_status_display, get_goal } from './models.js'

type User = RequestUser

// ---------------------------------------------------------------- dashboard_domain.services (loaded lazily)
export interface NotifyArgs {
  recipient: Employee; kind: string; title: string; body: string; target_type: string; target_uuid?: string | null; deduplication_key?: string | null
}
export interface NotifyManyArgs {
  recipients: Employee[]; kind: string; title: string; body: string; target_type: string; target_uuid?: string | null; key_prefix?: string | null
}
/** Test seam: dashboard_domain.services.notify / notify_many. */
export const _deps: { notify: ((o: NotifyArgs) => Promise<unknown>) | null; notify_many: ((o: NotifyManyArgs) => Promise<unknown>) | null } = {
  notify: null, notify_many: null,
}

export async function notify(o: NotifyArgs): Promise<unknown> {
  if (_deps.notify) return _deps.notify(o)
  const mod: any = await import('../dashboard_domain/services.js')
  return mod.notify(o)
}

export async function notify_many(o: NotifyManyArgs): Promise<unknown> {
  if (_deps.notify_many) return _deps.notify_many(o)
  const mod: any = await import('../dashboard_domain/services.js')
  return mod.notify_many(o)
}

// ---------------------------------------------------------------- helpers
const db = () => currentDb()
const nowDt = () => PyDateTime.fromDate(now())

async function employee_by_pk(pk: string): Promise<Employee> {
  const e = (await db().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [pk])).rows[0]
  if (!e) throw new Error('Employee matching query does not exist.')
  return e
}

/** employee.identity_user as a request-style user (has_perm works), or null. */
export async function identity_user_of(employee: Pick<Employee, 'identity_user_id'>): Promise<AuthUser | null> {
  if (employee.identity_user_id == null) return null
  const u = await userById(db(), employee.identity_user_id)
  return u ? authUser(db(), u) : null
}

/** Employee.objects.all() / .filter(team=team), excluding one pk (Meta.ordering employee_code). */
async function recipients_for(team_id: string | null, all: boolean, exclude: string): Promise<Employee[]> {
  if (all) return (await db().query<Employee>('SELECT * FROM people_domain_employee WHERE NOT (uuid = $1) ORDER BY employee_code', [exclude])).rows
  return (await db().query<Employee>('SELECT * FROM people_domain_employee WHERE team_id = $1 AND NOT (uuid = $2) ORDER BY employee_code', [team_id, exclude])).rows
}

// ---------------------------------------------------------------- validation
export function validate_goal_task(goal: Goal | null | undefined, o: { team_id: string | null; due_at: PyDateTime | string }): void {
  if (goal == null) return
  if (!goal.is_active) throw validationError({ goal_uuid: 'Mục tiêu không còn hoạt động.' })
  if (goal.scope === 'team' && goal.team_id !== o.team_id) throw validationError({ goal_uuid: 'Task phải cùng Team với mục tiêu.' })
  const due_date = PyDateTime.from(o.due_at as any).localdate()
  const starts = String(goal.starts_on).slice(0, 10), ends = String(goal.ends_on).slice(0, 10)
  if (due_date < starts || due_date > ends) throw validationError({ goal_uuid: 'Deadline Task phải nằm trong timebox của mục tiêu.' })
}

export async function validate_assignment(actor: User, assignee: Employee): Promise<void> {
  const actor_employee = await require_employee_profile(actor)
  if (actor.hasPerm('task_domain.view_company_tasks')) {
    if (assignee.uuid === actor_employee.uuid) throw validationError({ assignee_uuid: 'CEO không tạo self-task.' })
    return
  }
  const led = assignee.team_id
    ? (await db().query('SELECT 1 FROM people_domain_teamleadership WHERE leader_id = $1 AND team_id = $2 LIMIT 1', [actor_employee.uuid, assignee.team_id])).rows.length > 0
    : false
  if (led) return
  if (assignee.uuid !== actor_employee.uuid) throw permissionDenied('Bạn chỉ được tự giao hoặc giao cho thành viên Team mình lãnh đạo.')
}

// ---------------------------------------------------------------- tasks
export async function create_task(o: {
  actor: User; title: string; description: string; assignee: Employee; due_at: PyDateTime; goal?: Goal | null
  recurrence?: Recurrence | null; scheduled_for?: PyDateTime | null
}): Promise<Task> {
  if (o.description === undefined) throw new TypeError("create_task() missing 1 required keyword-only argument: 'description'")
  const { actor, assignee, due_at } = o
  const goal = o.goal ?? null, recurrence = o.recurrence ?? null, scheduled_for = o.scheduled_for ?? null
  await validate_assignment(actor, assignee)
  if (!assignee.team_id) throw validationError({ assignee_uuid: 'Người nhận Task phải thuộc một Team.' })
  validate_goal_task(goal, { team_id: assignee.team_id, due_at })
  const actor_employee = await require_employee_profile(actor)
  const task = await atomic(async () => {
    const at = now()
    const created = (await db().query<Task>(
      `INSERT INTO task_domain_task (created_at, updated_at, uuid, title, description, due_at, progress, status, review_note, accepted_at,
         scheduled_for, version, accepted_by_id, assignee_id, creator_id, goal_id, recurrence_id, team_id)
       VALUES ($1, $1, $2, $3, $4, $5, 0, 'in_progress', '', NULL, $6, 1, NULL, $7, $8, $9, $10, $11) RETURNING *`,
      [at, randomUUID(), py_strip(o.title), py_strip(o.description), due_at.isoformat(), scheduled_for ? scheduled_for.isoformat() : null,
        assignee.uuid, actor_employee.uuid, goal?.uuid ?? null, recurrence?.uuid ?? null, assignee.team_id])).rows[0]
    await audit({
      actor, action: 'task.created', target: created, target_type: 'Task',
      changes: { assignee: String(assignee.uuid), team: String(assignee.team_id), due_at: due_at.isoformat(), recurring: !!recurrence },
    })
    return created
  })
  if (assignee.uuid !== actor_employee.uuid) {
    await notify({
      recipient: assignee, kind: 'task', title: 'Bạn có công việc mới', body: task.title, target_type: 'task', target_uuid: task.uuid,
      deduplication_key: `task-assigned:${task.uuid}:${assignee.uuid}`,
    })
  }
  return task
}

async function lock_task(pk: string): Promise<Task> {
  const t = (await db().query<Task>('SELECT * FROM task_domain_task WHERE uuid = $1 FOR UPDATE', [pk])).rows[0]
  if (!t) throw new Error('Task matching query does not exist.')
  return t
}

/** validated_data keys: title, description, due_at (PyDateTime), progress, goal (Goal | null). */
export async function update_task(o: { actor: User; task: Task; validated_data: Record<string, any> }): Promise<Task> {
  const { actor, validated_data } = o
  const actor_employee = await require_employee_profile(actor)
  return atomic(async () => {
    const locked = await lock_task(o.task.uuid)
    const changed: Record<string, { from: string; to: string }> = {}
    const keys = Object.keys(validated_data)
    if ('progress' in validated_data && locked.assignee_id !== actor_employee.uuid) throw permissionDenied('Chỉ người được giao cập nhật tiến độ.')
    if (keys.length === 1 && keys[0] === 'progress') {
      if (locked.assignee_id !== actor_employee.uuid || !['in_progress', 'rework'].includes(locked.status)) {
        throw permissionDenied('Chỉ người được giao cập nhật tiến độ khi Task đang thực hiện.')
      }
    } else {
      if (locked.creator_id !== actor_employee.uuid && !(await manages_team(actor, locked.team_id))) throw permissionDenied('Bạn không có scope sửa nội dung Task.')
      if (locked.status === 'completed') throw validationError({ status: 'Không sửa Task đã hoàn thành.' })
    }
    // In-memory state of the locked row (Python model attributes).
    let goal: Goal | null = locked.goal_id ? await get_goal(locked.goal_id) : null
    let due_at = PyDateTime.fromDb(locked.due_at)
    const values: Record<string, unknown> = {}
    for (const [field, value] of Object.entries(validated_data)) {
      if (field === 'goal') {
        const next = (value ?? null) as Goal | null
        if ((goal?.uuid ?? null) !== (next?.uuid ?? null)) changed.goal = { from: Goal_str(goal), to: Goal_str(next) }
        goal = next
        values.goal_id = next?.uuid ?? null
      } else if (field === 'due_at') {
        const next = value as PyDateTime
        if (!due_at.equals(next)) changed.due_at = { from: String(due_at), to: String(next) }
        due_at = next
        values.due_at = next.isoformat()
      } else {
        const old = (locked as any)[field]
        if (old !== value) changed[field] = { from: String(old), to: String(value) }
        values[field] = value
      }
    }
    if ('due_at' in validated_data || 'goal' in validated_data) validate_goal_task(goal, { team_id: locked.team_id, due_at })
    if (Object.keys(changed).length) {
      const cols = Object.keys(values)
      const sets = cols.map((c, i) => `${c} = $${i + 1}`)
      const params = [...cols.map(c => values[c]), locked.version + 1, now(), locked.uuid]
      const updated = (await db().query<Task>(
        `UPDATE task_domain_task SET ${[...sets, `version = $${cols.length + 1}`, `updated_at = $${cols.length + 2}`].join(', ')} WHERE uuid = $${cols.length + 3} RETURNING *`,
        params)).rows[0]
      await audit({ actor, action: 'task.updated', target: updated, target_type: 'Task', changes: changed })
      return updated
    }
    return locked
  })
}

export async function transition_task(o: { actor: User; task: Task; action: string; note: string }): Promise<Task> {
  if (o.note === undefined) throw new TypeError("transition_task() missing 1 required keyword-only argument: 'note'")
  const { actor, action, note } = o
  const actor_employee = await require_employee_profile(actor)
  const locked = await atomic(async () => {
    const row = await lock_task(o.task.uuid)
    const previous = row.status
    let { status, progress, review_note, accepted_by_id, accepted_at } = row
    if (action === 'submit') {
      if (row.assignee_id !== actor_employee.uuid || !['in_progress', 'rework'].includes(row.status)) throw permissionDenied('Chỉ người được giao mới có thể gửi xác nhận.')
      status = 'pending_review'
    } else if (action === 'accept' || action === 'rework') {
      if (!actor.hasPerm('task_domain.accept_task') || !(await manages_team(actor, row.team_id))) throw permissionDenied('Bạn không có capability xác nhận Task trong scope này.')
      if (row.assignee_id === actor_employee.uuid) throw permissionDenied('Không được tự xác nhận Task của chính mình.')
      if (row.status !== 'pending_review') throw validationError({ status: 'Task chưa ở trạng thái Chờ xác nhận.' })
      if (action === 'rework' && !py_strip(note)) throw validationError({ note: 'Cần ghi rõ lý do làm lại.' })
      status = action === 'accept' ? 'completed' : 'rework'
      progress = action === 'accept' ? 100 : row.progress
      review_note = py_strip(note)
      accepted_by_id = action === 'accept' ? actor_employee.uuid : null
      accepted_at = action === 'accept' ? (now() as any) : null
    } else {
      throw validationError({ action: 'Transition không hợp lệ.' })
    }
    const saved = (await db().query<Task>(
      `UPDATE task_domain_task SET status = $1, progress = $2, review_note = $3, accepted_by_id = $4, accepted_at = $5, version = $6, updated_at = $7
       WHERE uuid = $8 RETURNING *`,
      [status, progress, review_note, accepted_by_id, accepted_at, row.version + 1, now(), row.uuid])).rows[0]
    await audit({
      actor, action: `task.transition.${action}`, target: saved, target_type: 'Task',
      changes: { from: previous, to: saved.status, note: note ? 'provided' : 'empty' },
    })
    return saved
  })
  if (locked.assignee_id !== actor_employee.uuid) {
    await notify({
      recipient: await employee_by_pk(locked.assignee_id), kind: 'task', title: 'Trạng thái công việc đã thay đổi',
      body: `${locked.title} · ${Task_get_status_display(locked)}`, target_type: 'task', target_uuid: locked.uuid,
    })
  }
  if (action === 'submit' && locked.creator_id !== actor_employee.uuid) {
    await notify({
      recipient: await employee_by_pk(locked.creator_id), kind: 'task', title: 'Công việc chờ xác nhận', body: locked.title,
      target_type: 'task', target_uuid: locked.uuid, deduplication_key: `task-review:${locked.uuid}:${locked.version}`,
    })
  }
  return locked
}

// ---------------------------------------------------------------- goals
export async function create_goal(o: {
  actor: User; title: string; description: string; scope: string; team: Team | null; period: string; starts_on: string; ends_on: string
}): Promise<Goal> {
  if (o.description === undefined) throw new TypeError("create_goal() missing 1 required keyword-only argument: 'description'")
  const { actor, scope, period } = o
  let team = o.team
  if (scope === 'company') {
    if (!actor.hasPerm('task_domain.manage_company_goals')) throw permissionDenied('Chỉ CEO quản lý mục tiêu công ty.')
    team = null
  } else {
    if (team == null) throw validationError({ team_uuid: 'Mục tiêu Team cần chọn Team.' })
    if (!actor.hasPerm('task_domain.manage_goals') || !(await manages_team(actor, team.uuid))) throw permissionDenied('Bạn không quản lý mục tiêu của Team này.')
  }
  const actor_employee = await require_employee_profile(actor)
  const at = now()
  const goal = (await db().query<Goal>(
    `INSERT INTO task_domain_goal (created_at, updated_at, uuid, title, description, scope, period, starts_on, ends_on, is_active, created_by_id, team_id)
     VALUES ($1, $1, $2, $3, $4, $5, $6, $7, $8, true, $9, $10) RETURNING *`,
    [at, randomUUID(), py_strip(o.title), py_strip(o.description), scope, period, o.starts_on, o.ends_on, actor_employee.uuid, team?.uuid ?? null])).rows[0]
  await audit({ actor, action: 'goal.created', target: goal, target_type: 'Goal', changes: { scope, team: team ? String(team.uuid) : null, period } })
  await notify_many({
    recipients: await recipients_for(team?.uuid ?? null, scope === 'company', actor_employee.uuid), kind: 'goal', title: 'Có mục tiêu mới',
    body: goal.title, target_type: 'goal', target_uuid: goal.uuid, key_prefix: `goal-created:${goal.uuid}`,
  })
  return goal
}

/** Recipients of a goal change (used by GoalViewSet.partial_update). */
export const goal_recipients = (goal: Goal, exclude: string) => recipients_for(goal.team_id, goal.scope === 'company', exclude)

// ---------------------------------------------------------------- attachments
export async function add_task_attachment(o: { actor: User; task: Task; kind: string; uploads: UploadedFile[] }): Promise<TaskAttachment[]> {
  const { actor, task, kind, uploads } = o
  const active_count = Number((await db().query<{ n: number }>(
    'SELECT count(*)::int AS n FROM task_domain_taskattachment WHERE task_id = $1 AND deleted_at IS NULL', [task.uuid])).rows[0].n)
  if (active_count + uploads.length > MAX_FILES_PER_PARENT) throw validationError({ attachments: 'Mỗi Task tối đa 5 file.' })
  const actor_employee = await require_employee_profile(actor)
  if (kind === 'evidence') {
    if (task.assignee_id !== actor_employee.uuid) throw permissionDenied('Chỉ người được giao thêm file kết quả.')
  } else if (task.creator_id !== actor_employee.uuid && !(await manages_team(actor, task.team_id))) {
    throw permissionDenied('Chỉ người tạo hoặc quản lý scope thêm file yêu cầu.')
  }
  const stored: string[] = []
  const created: TaskAttachment[] = []
  try {
    await atomic(async () => {
      for (const upload of uploads) {
        const metadata = await save_upload(upload, 'tasks')
        stored.push(metadata.storage_key)
        const at = now()
        created.push((await db().query<TaskAttachment>(
          `INSERT INTO task_domain_taskattachment (created_at, updated_at, uuid, kind, original_name, storage_key, content_type, size, deleted_at, task_id, uploaded_by_id)
           VALUES ($1, $1, $2, $3, $4, $5, $6, $7, NULL, $8, $9) RETURNING *`,
          [at, randomUUID(), kind, metadata.original_name, metadata.storage_key, metadata.content_type, metadata.size, task.uuid, actor_employee.uuid])).rows[0])
      }
      await audit({ actor, action: 'task.attachments.added', target: task, target_type: 'Task', changes: { kind, count: created.length } })
    })
    return created
  } catch (e) {
    for (const key of stored) await delete_stored_file(key)
    throw e
  }
}

export async function soft_delete_task_attachment(o: { actor: User; attachment: TaskAttachment }): Promise<void> {
  const { actor, attachment } = o
  const actor_employee = await require_employee_profile(actor)
  const task = (await db().query<Task>('SELECT * FROM task_domain_task WHERE uuid = $1', [attachment.task_id])).rows[0]
  let allowed: boolean
  if (attachment.kind === 'evidence') allowed = attachment.uploaded_by_id === actor_employee.uuid && task.assignee_id === actor_employee.uuid
  else allowed = attachment.uploaded_by_id === actor_employee.uuid || await manages_team(actor, task.team_id)
  if (!allowed) throw permissionDenied('Bạn không được xóa file này.')
  const at = now()
  await db().query('UPDATE task_domain_taskattachment SET deleted_at = $1, updated_at = $1 WHERE uuid = $2', [at, attachment.uuid])
  await audit({ actor, action: 'task.attachment.deleted', target: task, target_type: 'Task', changes: { attachment: String(attachment.uuid), kind: attachment.kind } })
}

// ---------------------------------------------------------------- recurrences
export function next_schedule(series: Pick<Recurrence, 'frequency' | 'interval' | 'anchor_day'>, current: PyDateTime): PyDateTime {
  if (series.frequency === 'daily') return current.addDays(series.interval)
  if (series.frequency === 'weekly') return current.addDays(7 * series.interval)
  const month_index = current.year * 12 + current.month - 1 + series.interval
  const year = Math.floor(month_index / 12), month = (month_index % 12) + 1
  const day = Math.min(series.anchor_day || current.day, monthDays(year, month))
  return current.replace({ year, month, day })
}

export async function generate_due_occurrences(series: Pick<Recurrence, 'uuid'>, now_at: PyDateTime | Date | null = null): Promise<number> {
  const at = now_at == null ? nowDt() : PyDateTime.from(now_at)
  let generated = 0
  await atomic(async () => {
    const locked = (await db().query<Recurrence>('SELECT * FROM task_domain_recurrence WHERE uuid = $1 FOR UPDATE', [series.uuid])).rows[0]
    if (!locked) throw new Error('Recurrence matching query does not exist.')
    const creator = await employee_by_pk(locked.creator_id)
    const assignee = await employee_by_pk(locked.assignee_id)
    let status = locked.status
    let next = PyDateTime.fromDb(locked.next_occurrence_at)
    const end_date = locked.end_date ? String(locked.end_date).slice(0, 10) : null
    const goal = locked.goal_id ? await get_goal(locked.goal_id) : null
    while (status === 'active' && next.compare(at) <= 0) {
      const scheduled = next
      if (end_date && scheduled.localdate() > end_date) { status = 'stopped'; break }
      const due_at = scheduled.addMinutes(locked.deadline_offset_minutes)
      if (locked.goal_id && due_at.localdate() > String(goal!.ends_on).slice(0, 10)) { status = 'stopped'; break }
      try {
        const actor = await identity_user_of(creator)
        if (!actor) throw new TypeError("'NoneType' object has no attribute 'employee_profile'")
        await create_task({ actor, title: locked.title, description: locked.description, assignee, due_at, goal, recurrence: locked, scheduled_for: scheduled })
        generated += 1
      } catch (e) {
        if (!isIntegrityError(e)) throw e
      }
      next = next_schedule(locked, scheduled)
    }
    await db().query('UPDATE task_domain_recurrence SET next_occurrence_at = $1, status = $2, updated_at = $3 WHERE uuid = $4',
      [next.isoformat(), status, now(), locked.uuid])
  })
  return generated
}
