import { request } from '../api'
import type { TaskRepeat } from '../reports/api'
import { step, today } from '../reports/period'
import { tb } from './api'
import { parseDate } from './shared'

// To do: the small work of one person, kept off the Trello board. A title and a tick; opened, it has what Microsoft To Do has.
export type TodoPerson = { id: string; full_name: string; username: string; position: string }
export type TodoStep = { id: string; title: string; done: boolean }
/** One step at a time (added, renamed, ticked, taken out): two people on the same list never undo each other. */
export type StepChange = { id: string; title?: string; done?: boolean; remove?: true }
export type TodoFile = { id: string; original_name: string; file_size: number; url: string }
export type Todo = {
  id: string; title: string; done: boolean; done_at: string | null; due_date: string | null; created_by: string; creator_name: string; created_at: string; repeat: TaskRepeat | null
  important: boolean; remind_at: string | null; note: string; steps: TodoStep[]; files: TodoFile[]
}
export type TodoPatch = Partial<Pick<Todo, 'title' | 'due_date' | 'done' | 'important' | 'remind_at' | 'note'>> & { step?: StepChange }
/** `done`: newest first, the last 30 days. */
export type TodoList = { person: TodoPerson; open: Todo[]; done: Todo[] }
/** Of today: what was due by now or was finished today. */
export type TodoRow = { person: TodoPerson; done: number; total: number; late: number }

const B = '/api/v1/taskboard/todos'
const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
export const todoApi = {
  list: (person: string) => request<TodoList>(`${B}/?person=${person}`),
  /** Empty for who leads nobody. */
  team: () => request<TodoRow[]>(`${B}/team/`),
  add: (person: string, title: string, due_date: string | null) => request<Todo>(`${B}/`, json('POST', { person, title, due_date })),
  save: (id: string, body: TodoPatch) => request<Todo>(`${B}/${id}/`, json('PUT', body)),
  upload: (id: string, file: File) => tb.upload(id, file),
  removeFile: (id: string, file: string) => tb.deleteAttachment(id, file),
  remove: (id: string) => tb.deleteTask(id),
  repeat: (id: string, repeat: TaskRepeat | null) => request<unknown>(`/api/v1/taskboard/tasks/${id}/repeat/`, json('PUT', { repeat })),
}

/** The to-do as it will be once the change is saved. */
export function changed(t: Todo, { step: s, ...rest }: TodoPatch): Todo {
  const next: Todo = { ...t, ...rest, ...(rest.done === undefined ? {} : { done_at: rest.done ? new Date().toISOString() : null }) }
  if (!s) return next
  if (s.remove) return { ...next, steps: t.steps.filter((x) => x.id !== s.id) }
  const { remove: _remove, ...with_ } = s
  return { ...next, steps: t.steps.some((x) => x.id === s.id) ? t.steps.map((x) => x.id === s.id ? { ...x, ...with_ } : x) : [...t.steps, { title: '', done: false, ...with_ }] }
}

const two = (n: number) => String(n).padStart(2, '0')
const DAYS = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy']
export const localDay = (at: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(at))
export const hm = (at: string) => { const d = parseDate(at); return `${two(d.getHours())}:${two(d.getMinutes())}` }
export function dayName(date: string) {
  const now = today()
  if (date === now) return 'Hôm nay'
  if (date === step('day', now, -1)) return 'Hôm qua'
  if (date === step('day', now, 1)) return 'Ngày mai'
  return `${DAYS[parseDate(date).getDay()]}, ${date.slice(8)}/${date.slice(5, 7)}`
}
export const daysLate = (t: Todo) => t.due_date ? Math.round((parseDate(today()).getTime() - parseDate(t.due_date.slice(0, 10)).getTime()) / 86400000) : 0
