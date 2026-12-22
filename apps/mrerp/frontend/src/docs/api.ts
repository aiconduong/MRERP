import { request } from '../api'

// REST paths of Tài liệu (ADR-0152, prefix /api/v1/docs/, copy of work.mrecom.vn routes/documents.js + doc-folders.js).
const B = '/api/v1/docs'
const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const list = <T,>(value: T[] | { results?: T[] } | null | undefined): T[] => Array.isArray(value) ? value : value?.results ?? []

export type Permission = 'view' | 'edit'
export type Visibility = 'private' | 'shared' | 'public'
export type DocType = 'richtext' | 'gsheet'
export type PersonShare = { shared_with: string; permission: Permission; full_name: string | null; username: string }
export type TeamShare = { team_id: string; team_name: string }
export type DocPerson = { id: string; full_name: string; username: string; position: string | null; team_name: string | null }
export type DocTeam = { id: string; name: string }
export type DocCategory = {
  id: string; name: string; icon: string; color: string; created_by: string; doc_count?: number; is_restricted?: number
  is_owner: number; can_manage: number; shares?: PersonShare[]; team_shares?: TeamShare[]
}
export type DocFolder = {
  id: string; name: string; visibility: Visibility; created_by: string; author_name: string; is_owner: number
  share_permission: Permission | null; doc_count?: number; shares?: PersonShare[]; team_shares?: TeamShare[]
}
export type Doc = {
  id: string; title: string; doc_type: DocType; visibility: Visibility; is_archived: number
  category_id: string | null; category_name: string | null; category_icon: string | null; category_color: string | null
  folder_id: string | null; folder_name: string | null; created_by: string; author_name: string
  is_owner: number; share_permission: Permission | null; created_at: string; updated_at: string
  preview?: string; content?: string; shares?: PersonShare[]; team_shares?: TeamShare[]
}
export type DocPatch = Partial<{ title: string; content: string; doc_type: DocType; visibility: Visibility; is_archived: boolean; category_id: string | null; folder_id: string | null }>
export type BulkAction = 'archive' | 'unarchive' | 'delete' | 'share'

export const docsApi = {
  people: async () => list(await request<DocPerson[]>(`${B}/people/`)),
  teams: async () => list(await request<DocTeam[]>(`${B}/teams/`)),

  categories: async () => list(await request<DocCategory[]>(`${B}/categories/`)),
  category: (id: string) => request<DocCategory>(`${B}/categories/${id}/`),
  createCategory: (body: { name: string; icon: string; color: string }) => request<DocCategory>(`${B}/categories/`, json('POST', body)),
  updateCategory: (id: string, body: { name: string; icon: string; color: string }) => request<DocCategory>(`${B}/categories/${id}/`, json('PUT', body)),
  deleteCategory: (id: string) => request<unknown>(`${B}/categories/${id}/`, json('DELETE')),
  shareCategory: (id: string, userId: string) => request<DocCategory>(`${B}/categories/${id}/share/`, json('POST', { user_id: userId })),
  unshareCategory: (id: string, userId: string) => request<DocCategory>(`${B}/categories/${id}/share/${userId}/`, json('DELETE')),
  shareCategoryTeam: (id: string, teamId: string) => request<DocCategory>(`${B}/categories/${id}/share-team/`, json('POST', { team_id: teamId })),
  unshareCategoryTeam: (id: string, teamId: string) => request<DocCategory>(`${B}/categories/${id}/share-team/${teamId}/`, json('DELETE')),

  folders: async () => list(await request<DocFolder[]>(`${B}/folders/`)),
  folder: (id: string) => request<DocFolder>(`${B}/folders/${id}/`),
  createFolder: (name: string) => request<DocFolder>(`${B}/folders/`, json('POST', { name })),
  updateFolder: (id: string, body: { name?: string; visibility?: Visibility }) => request<DocFolder>(`${B}/folders/${id}/`, json('PUT', body)),
  deleteFolder: (id: string) => request<unknown>(`${B}/folders/${id}/`, json('DELETE')),
  shareFolder: (id: string, userId: string, permission: Permission) => request<DocFolder>(`${B}/folders/${id}/share/`, json('POST', { user_id: userId, permission })),
  unshareFolder: (id: string, userId: string) => request<DocFolder>(`${B}/folders/${id}/share/${userId}/`, json('DELETE')),
  shareFolderTeam: (id: string, teamId: string) => request<DocFolder>(`${B}/folders/${id}/share-team/`, json('POST', { team_id: teamId })),
  unshareFolderTeam: (id: string, teamId: string) => request<DocFolder>(`${B}/folders/${id}/share-team/${teamId}/`, json('DELETE')),

  docs: async (params: Record<string, string>) => list(await request<Doc[]>(`${B}/?${new URLSearchParams(params)}`)),
  doc: (id: string) => request<Doc>(`${B}/${id}/`),
  createDoc: (body: DocPatch) => request<Doc>(`${B}/`, json('POST', body)),
  updateDoc: (id: string, body: DocPatch) => request<Doc>(`${B}/${id}/`, json('PUT', body)),
  deleteDoc: (id: string) => request<unknown>(`${B}/${id}/`, json('DELETE')),
  shareDoc: (id: string, userId: string, permission: Permission) => request<Doc>(`${B}/${id}/share/`, json('POST', { user_id: userId, permission })),
  unshareDoc: (id: string, userId: string) => request<Doc>(`${B}/${id}/share/${userId}/`, json('DELETE')),
  shareDocTeam: (id: string, teamId: string) => request<Doc>(`${B}/${id}/share-team/`, json('POST', { team_id: teamId })),
  unshareDocTeam: (id: string, teamId: string) => request<Doc>(`${B}/${id}/share-team/${teamId}/`, json('DELETE')),
  bulk: (ids: string[], action: BulkAction, value?: { user_ids: string[]; team_ids: string[]; permission: Permission }) =>
    request<{ ok: number; failed: { id: string; title?: string; reason: string }[] }>(`${B}/bulk/`, json('POST', { ids, action, value })),
}
