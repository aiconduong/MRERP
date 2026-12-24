import { request } from '../api'
import type { StagedAttachment } from '../calendar/types'
import type { StepChange } from './steps'
import type { TbAttachment, TbComment, TbField, TbGroup, TbPerson, TbTask, TbTaskDetail, TbType } from './types'

// REST paths of the taskboard contract (prefix /api/v1/taskboard/, Django-style trailing slash). The shared request helper
// adds the CSRF header and leaves the multipart boundary to the browser for FormData bodies.
const B = '/api/v1/taskboard'
const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const list = <T,>(value: T[] | { results?: T[] } | null | undefined): T[] => Array.isArray(value) ? value : value?.results ?? []

export type TaskPayload = {
  title: string
  description: string | null
  priority: string
  due_date: string | null
  status?: string
  group_id: string | null
  type_id: string | null
  custom_fields?: Record<string, unknown>
  assignee_ids?: string[]
  steps?: string[]
  attachments_add?: StagedAttachment[]
}

export type GroupPayload = { name: string; description: string; icon: string; color: string; category: string }
export type TypePayload = { name: string; color: string; icon: string; description: string; create_permission: string; require_approval: boolean; fields_schema: TbField[] }

export const tb = {
  people: async () => list(await request<TbPerson[]>(`${B}/people/`)),
  tasks: async () => list(await request<TbTask[]>(`${B}/tasks/`)),
  task: (id: string) => request<TbTaskDetail>(`${B}/tasks/${id}/`),
  createTask: (body: TaskPayload) => request<TbTaskDetail>(`${B}/tasks/`, json('POST', body)),
  updateTask: (id: string, body: Partial<TaskPayload>) => request<TbTaskDetail>(`${B}/tasks/${id}/`, json('PUT', body)),
  saveStep: (id: string, step: StepChange) => request<TbTaskDetail>(`${B}/tasks/${id}/steps/`, json('PUT', step)),
  deleteTask: (id: string) => request<unknown>(`${B}/tasks/${id}/`, json('DELETE')),
  addAssignee: (id: string, userId: string) => request<TbTaskDetail>(`${B}/tasks/${id}/assignees/`, json('POST', { user_id: userId })),
  removeAssignee: (id: string, userId: string) => request<TbTaskDetail | undefined>(`${B}/tasks/${id}/assignees/${userId}/`, json('DELETE')),
  upload: (id: string, file: File) => { const form = new FormData(); form.append('file', file); return request<TbAttachment>(`${B}/tasks/${id}/attachments/`, { method: 'POST', body: form }) },
  deleteAttachment: (id: string, attachmentId: string) => request<unknown>(`${B}/tasks/${id}/attachments/${attachmentId}/`, json('DELETE')),
  comment: (id: string, content: string) => request<TbComment>(`${B}/tasks/${id}/comments/`, json('POST', { content })),
  approve: (id: string) => request<TbTaskDetail>(`${B}/tasks/${id}/approve/`, json('POST')),
  reject: (id: string, note: string) => request<TbTaskDetail>(`${B}/tasks/${id}/reject/`, json('POST', { note })),
  subscribe: (id: string) => request<unknown>(`${B}/tasks/${id}/subscribe/`, json('POST')),
  unsubscribe: (id: string) => request<unknown>(`${B}/tasks/${id}/subscribe/`, json('DELETE')),

  groups: async () => list(await request<TbGroup[]>(`${B}/groups/`)),
  group: (id: string) => request<TbGroup>(`${B}/groups/${id}/`),
  createGroup: (body: GroupPayload) => request<TbGroup>(`${B}/groups/`, json('POST', body)),
  updateGroup: (id: string, body: GroupPayload) => request<TbGroup>(`${B}/groups/${id}/`, json('PUT', body)),
  deleteGroup: (id: string) => request<unknown>(`${B}/groups/${id}/`, json('DELETE')),
  addMember: (id: string, userId: string, role = 'member') => request<unknown>(`${B}/groups/${id}/members/`, json('POST', { user_id: userId, role })),
  setMemberRole: (id: string, userId: string, role: string) => request<unknown>(`${B}/groups/${id}/members/${userId}/`, json('PUT', { role })),
  removeMember: (id: string, userId: string) => request<unknown>(`${B}/groups/${id}/members/${userId}/`, json('DELETE')),
  createType: (id: string, body: TypePayload) => request<TbType>(`${B}/groups/${id}/types/`, json('POST', body)),
  updateType: (id: string, typeId: string, body: TypePayload) => request<TbType>(`${B}/groups/${id}/types/${typeId}/`, json('PUT', body)),
  deleteType: (id: string, typeId: string) => request<unknown>(`${B}/groups/${id}/types/${typeId}/`, json('DELETE')),
  groupTasks: async (id: string, filters: { status?: string; type_id?: string; priority?: string; search?: string }) => {
    const params = new URLSearchParams()
    Object.entries(filters).forEach(([key, value]) => { if (value) params.set(key, value) })
    const query = params.toString()
    return list(await request<TbTask[]>(`${B}/groups/${id}/tasks/${query ? `?${query}` : ''}`))
  },
}

/** Files go one by one after the task is saved; a file that fails is named and the task stays. */
export async function uploadAll(id: string, files: File[]) {
  const failed: string[] = []
  for (const file of files) await tb.upload(id, file).catch(() => { failed.push(file.name) })
  return failed
}

export const errorText = (reason: unknown, fallback = 'Có lỗi xảy ra.') => reason instanceof Error && reason.message ? reason.message : fallback
