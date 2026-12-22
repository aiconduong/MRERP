// ADR-0177: Góp ý & Báo lỗi (backend API, phase 1).
import { randomUUID } from 'node:crypto'
import { type Ctx, type ViewDef, apiError, atomic, currentDb, defineView, drfDateTime, notFound, now, permissionDenied } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import { HANDLE_FEEDBACK, REVIEW_FEEDBACK } from '../people_domain/capabilities.js'

export const PREFIX = '/api/v1/feedback/'
const PAGE_SIZE = 20
const KINDS = new Set(['bug', 'improvement'])
const STATES = new Set(['open', 'closed'])
const ACTIONS = ['approve', 'reject', 'start', 'done', 'close', 'reopen'] as const
type Action = (typeof ACTIONS)[number]

const db = () => currentDb()
const bad = (message: string) => apiError(400, message, 'validation_error')
const conflict = (message: string) => apiError(409, message, 'conflict')

interface IssueRow {
  uuid: string
  number: number
  kind: 'bug' | 'improvement'
  title: string
  body: string
  status: 'pending' | 'approved' | 'in_progress' | 'done' | 'rejected'
  author_id: string
  author_name: string
  closed_at: string | null
  created_at: string
  updated_at: string
  comment_count: number
}

interface CommentRow {
  uuid: string
  author_id: string
  author_name: string
  action: string
  body: string
  created_at: string
}

function trimmed(v: unknown, max: number, label: string): string {
  if (typeof v !== 'string') throw bad(`${label} không hợp lệ`)
  const s = v.trim()
  if (!s) throw bad(`${label} không được để trống`)
  if (s.length > max) throw bad(`${label} tối đa ${max} ký tự`)
  return s
}

function checkKind(v: unknown): 'bug' | 'improvement' {
  if (typeof v !== 'string' || !KINDS.has(v)) throw bad('Loại góp ý không hợp lệ')
  return v as 'bug' | 'improvement'
}

const issueSummary = (r: IssueRow) => ({
  uuid: r.uuid,
  number: r.number,
  kind: r.kind,
  title: r.title,
  status: r.status,
  closed: r.closed_at !== null,
  author: { uuid: r.author_id, name: r.author_name },
  comment_count: Number(r.comment_count),
  created_at: drfDateTime(r.created_at),
  updated_at: drfDateTime(r.updated_at),
})

const ISSUE_SELECT = `
  SELECT i.uuid, i.number, i.kind, i.title, i.body, i.status, i.author_id,
    COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS author_name,
    i.closed_at, i.created_at, i.updated_at,
    (SELECT COUNT(*)::int FROM feedback_domain_comment c WHERE c.issue_id = i.uuid AND c.action = '') AS comment_count
  FROM feedback_domain_issue i
  JOIN people_domain_employee e ON e.uuid = i.author_id
`

function canPerform(action: Action, issue: { status: string; author_id: string }, actorId: string, canReview: boolean, canHandle: boolean): boolean {
  if (action === 'approve' || action === 'reject') return canReview
  if (action === 'start' || action === 'done') return canHandle
  if (action === 'close') return issue.author_id === actorId || canHandle
  return issue.status === 'rejected' ? canReview : (issue.author_id === actorId || canHandle)
}

function stateAllows(action: Action, issue: { status: string; closed_at: string | null }): boolean {
  const closed = issue.closed_at !== null
  if (action === 'approve' || action === 'reject') return issue.status === 'pending' && !closed
  if (action === 'start') return issue.status === 'approved' && !closed
  if (action === 'done') return (issue.status === 'approved' || issue.status === 'in_progress') && !closed
  if (action === 'close') return !closed
  return closed
}

function allowedActions(issue: { status: string; author_id: string; closed_at: string | null }, actorId: string, canReview: boolean, canHandle: boolean): Action[] {
  return ACTIONS.filter(a => canPerform(a, issue, actorId, canReview, canHandle) && stateAllows(a, issue))
}

async function loadDetail(uuid: string, actorId: string, canReview: boolean, canHandle: boolean) {
  const issue = (await db().query<IssueRow>(`${ISSUE_SELECT} WHERE i.uuid = $1`, [uuid])).rows[0]
  if (!issue) return null
  const comments = (await db().query<CommentRow>(
    `SELECT c.uuid, c.author_id, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS author_name,
       c.action, c.body, c.created_at
     FROM feedback_domain_comment c
     JOIN people_domain_employee e ON e.uuid = c.author_id
     WHERE c.issue_id = $1
     ORDER BY c.created_at ASC, c.uuid ASC`,
    [uuid],
  )).rows
  return {
    ...issueSummary(issue),
    body: issue.body,
    actions: allowedActions(issue, actorId, canReview, canHandle),
    comments: comments.map(c => ({
      uuid: c.uuid,
      author: { uuid: c.author_id, name: c.author_name },
      action: c.action,
      body: c.body,
      created_at: drfDateTime(c.created_at),
    })),
  }
}

async function issue_list(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  const q = ctx.query ?? {}
  const state = q.state === undefined || q.state === '' ? 'open' : String(q.state)
  if (!STATES.has(state)) throw bad('Trạng thái lọc không hợp lệ')

  const where: string[] = ['TRUE']
  const params: unknown[] = []
  if (q.kind !== undefined && q.kind !== '') {
    where.push(`i.kind = $${params.push(checkKind(q.kind))}`)
  }
  if (q.mine === '1') {
    where.push(`i.author_id = $${params.push(actor.uuid)}`)
  }
  const search = typeof q.q === 'string' ? q.q.trim() : ''
  if (search) {
    const esc = search.replace(/[\\%_]/g, '\\$&')
    const p = params.push(`%${esc}%`)
    where.push(`(i.title ILIKE $${p} ESCAPE '\\' OR i.body ILIKE $${p} ESCAPE '\\')`)
  }

  let page = 1
  if (q.page !== undefined && q.page !== '') {
    const n = Number(q.page)
    if (!Number.isInteger(n) || n < 1 || n > 10000) throw bad('Trang không hợp lệ')
    page = n
  }

  const baseWhere = where.join(' AND ')
  const counts = (await db().query<{ open_count: number; closed_count: number }>(
    `SELECT COUNT(*) FILTER (WHERE i.closed_at IS NULL)::int AS open_count,
       COUNT(*) FILTER (WHERE i.closed_at IS NOT NULL)::int AS closed_count
     FROM feedback_domain_issue i WHERE ${baseWhere}`,
    params,
  )).rows[0]

  const stateSql = state === 'open' ? 'i.closed_at IS NULL' : 'i.closed_at IS NOT NULL'
  const limitP = params.length + 1
  const offsetP = params.length + 2
  const rows = (await db().query<IssueRow>(
    `${ISSUE_SELECT} WHERE ${baseWhere} AND ${stateSql} ORDER BY i.created_at DESC, i.number DESC LIMIT $${limitP} OFFSET $${offsetP}`,
    [...params, PAGE_SIZE, (page - 1) * PAGE_SIZE],
  )).rows

  return {
    count: state === 'open' ? counts.open_count : counts.closed_count,
    page,
    page_size: PAGE_SIZE,
    open_count: counts.open_count,
    closed_count: counts.closed_count,
    results: rows.map(issueSummary),
  }
}

async function issue_create(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  const d = ctx.data ?? {}
  const kind = checkKind(d.kind)
  const title = trimmed(d.title, 200, 'Tiêu đề')
  const body = trimmed(d.body, 5000, 'Nội dung')
  const uuid = randomUUID()
  const t = now()
  await db().query(
    `INSERT INTO feedback_domain_issue (uuid, kind, title, body, status, author_id, closed_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'pending', $5, NULL, $6, $6)`,
    [uuid, kind, title, body, actor.uuid, t],
  )
  return (await loadDetail(uuid, actor.uuid, ctx.user.hasPerm(REVIEW_FEEDBACK), ctx.user.hasPerm(HANDLE_FEEDBACK)))!
}

async function issue_detail(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  const detail = await loadDetail(ctx.params.issue_uuid, actor.uuid, ctx.user.hasPerm(REVIEW_FEEDBACK), ctx.user.hasPerm(HANDLE_FEEDBACK))
  if (!detail) throw notFound('Không tìm thấy góp ý')
  return detail
}

async function issue_comment_create(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  const body = trimmed(ctx.data?.body, 5000, 'Bình luận')
  const uuid = randomUUID()
  const t = now()
  await atomic(async () => {
    const issue = (await db().query<{ uuid: string }>('SELECT uuid FROM feedback_domain_issue WHERE uuid = $1 FOR UPDATE', [ctx.params.issue_uuid])).rows[0]
    if (!issue) throw notFound('Không tìm thấy góp ý')
    await db().query(
      `INSERT INTO feedback_domain_comment (uuid, issue_id, author_id, action, body, created_at)
       VALUES ($1, $2, $3, '', $4, $5)`,
      [uuid, issue.uuid, actor.uuid, body, t],
    )
    await db().query('UPDATE feedback_domain_issue SET updated_at = $1 WHERE uuid = $2', [t, issue.uuid])
  })
  return {
    uuid,
    author: { uuid: actor.uuid, name: actor.display_name || actor.employee_code },
    action: '',
    body,
    created_at: drfDateTime(t.toISOString()),
  }
}

async function issue_action(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  const d = ctx.data ?? {}
  const action = d.action as Action
  if (typeof action !== 'string' || !ACTIONS.includes(action)) throw bad('Hành động không hợp lệ')
  const reason = action === 'reject' ? trimmed(d.reason, 5000, 'Lý do từ chối') : ''

  const canReview = ctx.user.hasPerm(REVIEW_FEEDBACK)
  const canHandle = ctx.user.hasPerm(HANDLE_FEEDBACK)

  await atomic(async () => {
    const issue = (await db().query<{ uuid: string; status: string; author_id: string; closed_at: string | null }>(
      'SELECT uuid, status, author_id, closed_at FROM feedback_domain_issue WHERE uuid = $1 FOR UPDATE',
      [ctx.params.issue_uuid],
    )).rows[0]
    if (!issue) throw notFound('Không tìm thấy góp ý')
    if (!canPerform(action, issue, actor.uuid, canReview, canHandle)) throw permissionDenied('Không có quyền thực hiện hành động này')
    if (!stateAllows(action, issue)) throw conflict('Trạng thái góp ý không hợp lệ cho hành động này')

    const t = now()
    let nextStatus = issue.status
    let nextClosed: Date | null = issue.closed_at ? new Date(issue.closed_at) : null

    if (action === 'approve') nextStatus = 'approved'
    else if (action === 'reject') { nextStatus = 'rejected'; nextClosed = t }
    else if (action === 'start') nextStatus = 'in_progress'
    else if (action === 'done') { nextStatus = 'done'; nextClosed = t }
    else if (action === 'close') { nextClosed = t }
    else if (action === 'reopen') {
      nextClosed = null
      if (issue.status === 'done') nextStatus = 'approved'
      else if (issue.status === 'rejected') nextStatus = 'pending'
    }

    await db().query(
      'UPDATE feedback_domain_issue SET status = $1, closed_at = $2, updated_at = $3 WHERE uuid = $4',
      [nextStatus, nextClosed, t, issue.uuid],
    )
    await db().query(
      `INSERT INTO feedback_domain_comment (uuid, issue_id, author_id, action, body, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), issue.uuid, actor.uuid, action, reason, t],
    )
  })

  return (await loadDetail(ctx.params.issue_uuid, actor.uuid, canReview, canHandle))!
}

export const IssueListView = defineView({ get: issue_list, post: issue_create })
export const IssueDetailView = defineView({ get: issue_detail })
export const IssueCommentView = defineView({ post: issue_comment_create })
export const IssueActionView = defineView({ post: issue_action })

export const views: [string, ViewDef][] = [
  ['', IssueListView],
  ['<uuid:issue_uuid>/', IssueDetailView],
  ['<uuid:issue_uuid>/comments/', IssueCommentView],
  ['<uuid:issue_uuid>/actions/', IssueActionView],
]
