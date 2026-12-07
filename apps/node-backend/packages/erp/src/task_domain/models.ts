// Port of task_domain/models.py: row shapes of the task_domain_* tables, TextChoices as {value: label} and the
// small relation/display helpers the Python code reaches through attribute access.
import { currentDb } from '@mrerp/core'
import type { TimeStampedModel } from '../people_domain/models.js'

// ---------------------------------------------------------------- Goal
export const Goal_Scope = { team: 'Team', company: 'Công ty' } as const
export const Goal_Period = { day: 'Ngày', week: 'Tuần', month: 'Tháng', quarter: 'Quý' } as const

/** task_domain_goal (Meta.ordering = ["-starts_on", "title"]) */
export interface Goal extends TimeStampedModel {
  uuid: string
  title: string
  description: string
  scope: keyof typeof Goal_Scope
  team_id: string | null
  period: keyof typeof Goal_Period
  starts_on: string
  ends_on: string
  created_by_id: string
  is_active: boolean
}
export const GOAL_ORDERING = 'starts_on DESC, title'

// ---------------------------------------------------------------- Recurrence
export const Recurrence_Frequency = { daily: 'Hằng ngày', weekly: 'Hằng tuần', monthly: 'Hằng tháng' } as const
export const Recurrence_Status = { active: 'Đang chạy', paused: 'Tạm dừng', stopped: 'Đã dừng' } as const

/** task_domain_recurrence (Meta.ordering = ["-created_at"]) */
export interface Recurrence extends TimeStampedModel {
  uuid: string
  title: string
  description: string
  creator_id: string
  assignee_id: string
  team_id: string
  goal_id: string | null
  frequency: keyof typeof Recurrence_Frequency
  interval: number
  start_at: string
  next_occurrence_at: string
  anchor_day: number | null
  deadline_offset_minutes: number
  end_date: string | null
  status: keyof typeof Recurrence_Status
}
export const RECURRENCE_ORDERING = 'created_at DESC'

// ---------------------------------------------------------------- Task
export const Task_Status = {
  in_progress: 'Đang thực hiện',
  pending_review: 'Chờ xác nhận',
  completed: 'Đã hoàn thành',
  rework: 'Yêu cầu làm lại',
} as const

/** task_domain_task (Meta.ordering = ["status", "due_at"]) */
export interface Task extends TimeStampedModel {
  uuid: string
  title: string
  description: string
  creator_id: string
  assignee_id: string
  team_id: string
  goal_id: string | null
  due_at: string
  progress: number
  status: keyof typeof Task_Status
  review_note: string
  accepted_by_id: string | null
  accepted_at: string | null
  recurrence_id: string | null
  scheduled_for: string | null
  version: number
}
export const TASK_ORDERING = 'status, due_at'

// ---------------------------------------------------------------- TaskAttachment
export const TaskAttachment_Kind = { brief: 'Yêu cầu', evidence: 'Kết quả' } as const

/** task_domain_taskattachment (Meta.ordering = ["created_at"]) */
export interface TaskAttachment extends TimeStampedModel {
  uuid: string
  task_id: string
  uploaded_by_id: string
  kind: keyof typeof TaskAttachment_Kind
  original_name: string
  storage_key: string
  content_type: string
  size: number
  deleted_at: string | null
}

export const GOAL_SCOPE_CHOICES: [string, string][] = Object.entries(Goal_Scope)
export const TASK_ATTACHMENT_KIND_CHOICES: [string, string][] = Object.entries(TaskAttachment_Kind)

// ---------------------------------------------------------------- display + relation helpers
export const Task_get_status_display = (t: Pick<Task, 'status'>): string => Task_Status[t.status] ?? t.status
export const Recurrence_get_frequency_display = (r: Pick<Recurrence, 'frequency'>): string => Recurrence_Frequency[r.frequency] ?? r.frequency
export const Recurrence_get_status_display = (r: Pick<Recurrence, 'status'>): string => Recurrence_Status[r.status] ?? r.status

/** str(goal): Goal has no __str__, so Django's "Goal object (<pk>)". */
export const Goal_str = (g: Pick<Goal, 'uuid'> | null): string => (g ? `Goal object (${g.uuid})` : 'None')

export async function get_goal(pk: string | null | undefined): Promise<Goal | null> {
  if (!pk) return null
  return (await currentDb().query<Goal>('SELECT * FROM task_domain_goal WHERE uuid = $1', [pk])).rows[0] ?? null
}

export async function get_task(pk: string): Promise<Task | null> {
  return (await currentDb().query<Task>('SELECT * FROM task_domain_task WHERE uuid = $1', [pk])).rows[0] ?? null
}

export async function get_recurrence(pk: string): Promise<Recurrence | null> {
  return (await currentDb().query<Recurrence>('SELECT * FROM task_domain_recurrence WHERE uuid = $1', [pk])).rows[0] ?? null
}
