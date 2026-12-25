import { request } from '../api'

// ADR-0177: Góp ý & Báo lỗi (/api/v1/feedback/).
const B = '/api/v1/feedback'
const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })

export type Kind = 'bug' | 'improvement'
export type Status = 'pending' | 'approved' | 'in_progress' | 'done' | 'rejected'
export type Action = 'approve' | 'reject' | 'start' | 'done' | 'close' | 'reopen' | 'ask_reopen' | 'deny_reopen'

export type Author = { uuid: string; name: string }
export type Attachment = { uuid: string; name: string; size: number; url: string }
export type Comment = { uuid: string; author: Author; action: '' | Action; body: string; parent: string | null; attachments: Attachment[]; created_at: string }

export type IssueSummary = {
  uuid: string
  number: number
  kind: Kind
  title: string
  status: Status
  closed: boolean
  /** ADR 20261225-gop-y-dong-va-xin-mo-lai: closed, and someone's request to reopen it is waiting for a reviewer. */
  reopen_pending: boolean
  author: Author
  comment_count: number
  vote_count: number
  voted: boolean
  created_at: string
  updated_at: string
}

export type IssueDetail = IssueSummary & {
  body: string
  attachments: Attachment[]
  actions: Action[]
  comments: Comment[]
}

export type ListResult = {
  count: number
  page: number
  page_size: number
  open_count: number
  closed_count: number
  results: IssueSummary[]
}

export type ListParams = {
  state?: 'open' | 'closed'
  kind?: '' | Kind
  mine?: boolean
  q?: string
  sort?: 'new' | 'votes'
  page?: number
}

function withImages(fields: Record<string, string>, files: File[]): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.append(k, v)
  for (const f of files) fd.append('attachments', f)
  return fd
}

export const feedbackApi = {
  list: (params: ListParams) => {
    const qs = new URLSearchParams()
    if (params.state) qs.set('state', params.state)
    if (params.kind) qs.set('kind', params.kind)
    if (params.mine) qs.set('mine', '1')
    if (params.q?.trim()) qs.set('q', params.q.trim())
    if (params.sort && params.sort !== 'new') qs.set('sort', params.sort)
    if (params.page && params.page > 1) qs.set('page', String(params.page))
    const query = qs.toString()
    return request<ListResult>(`${B}/${query ? `?${query}` : ''}`)
  },
  create: (body: { kind: Kind; title: string; body: string }, files: File[] = []) =>
    request<IssueDetail>(`${B}/`, files.length ? { method: 'POST', body: withImages(body, files) } : json('POST', body)),
  detail: (uuid: string) => request<IssueDetail>(`${B}/${uuid}/`),
  comment: (uuid: string, body: string, files: File[] = [], parent?: string | null) => {
    const payload: Record<string, string> = parent ? { body, parent } : { body }
    return request<Comment>(`${B}/${uuid}/comments/`, files.length ? { method: 'POST', body: withImages(payload, files) } : json('POST', payload))
  },
  action: (uuid: string, action: Action, reason?: string) =>
    request<IssueDetail>(`${B}/${uuid}/actions/`, json('POST', reason === undefined ? { action } : { action, reason })),
  vote: (uuid: string, voted: boolean) =>
    request<{ vote_count: number; voted: boolean }>(`${B}/${uuid}/vote/`, json('POST', { voted })),
}
