import { request } from '../api'

// REST paths of the notes contract (ADR-0146, prefix /api/v1/notes/, copy of work.mrecom.vn routes/notes.js).
const B = '/api/v1/notes'
const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const list = <T,>(value: T[] | { results?: T[] } | null | undefined): T[] => Array.isArray(value) ? value : value?.results ?? []

export type Permission = 'view' | 'edit'
export type NoteShare = { id: string; shared_with: string; permission: Permission; full_name: string | null; username: string; avatar: string | null }
export type NoteFolder = {
  id: string; name: string; icon: string; color: string; category: 'personal' | 'work'; user_id: string
  is_owner: number; my_permission?: Permission; shares?: NoteShare[]; created_at: string; updated_at: string
}
export type Note = {
  id: string; title: string; content: string; color: string; is_pinned: number; is_archived: number; folder_id: string | null
  user_id: string; is_owner: number; my_permission?: Permission; shares?: NoteShare[]; created_at: string; updated_at: string
}
export type NotePerson = { id: string; user_id: string; full_name: string; username: string; position: string | null; avatar: string | null }
export type FolderForm = { name: string; icon: string; color: string; category: 'personal' | 'work' }
export type NotePatch = Partial<{ title: string; content: string; color: string; is_pinned: number; is_archived: number; folder_id: string | null }>
type Shares = { ok: boolean; shares: NoteShare[] }

export const notesApi = {
  people: async () => list(await request<NotePerson[]>(`${B}/people/`)),
  folders: async () => list(await request<NoteFolder[]>(`${B}/folders/`)),
  createFolder: (body: FolderForm) => request<NoteFolder>(`${B}/folders/`, json('POST', body)),
  updateFolder: (id: string, body: FolderForm) => request<NoteFolder>(`${B}/folders/${id}/`, json('PUT', body)),
  deleteFolder: (id: string) => request<unknown>(`${B}/folders/${id}/`, json('DELETE')),
  shareFolder: (id: string, userId: string, permission: Permission) => request<Shares>(`${B}/folders/${id}/share/`, json('POST', { user_id: userId, permission })),
  unshareFolder: (id: string, userId: string) => request<Shares>(`${B}/folders/${id}/share/${userId}/`, json('DELETE')),

  notes: async (params: Record<string, string>) => list(await request<Note[]>(`${B}/?${new URLSearchParams(params)}`)),
  note: (id: string) => request<Note>(`${B}/${id}/`),
  createNote: (body: NotePatch) => request<Note>(`${B}/`, json('POST', body)),
  updateNote: (id: string, body: NotePatch) => request<Note>(`${B}/${id}/`, json('PUT', body)),
  deleteNote: (id: string) => request<unknown>(`${B}/${id}/`, json('DELETE')),
  shareNote: (id: string, userId: string, permission: Permission) => request<Shares>(`${B}/${id}/share/`, json('POST', { user_id: userId, permission })),
  unshareNote: (id: string, userId: string) => request<Shares>(`${B}/${id}/share/${userId}/`, json('DELETE')),
}
