import type { Goal, WorkTask } from '../types'

export function localInputDate(value: Date) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}

export function isOverdue(task: WorkTask, now: number) {
  return new Date(task.due_at).getTime() < now && (task.status === 'in_progress' || task.status === 'rework')
}

export function matchesGoal(goal: Goal, team: string | null, dueAt: string) {
  const date = dueAt.slice(0, 10)
  return goal.is_active && (goal.scope === 'company' || goal.team === team) && date >= goal.starts_on && date <= goal.ends_on
}
