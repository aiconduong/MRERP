// ADR-0177: Góp ý & Báo lỗi (backend API, phase 1).
import { randomUUID } from 'node:crypto'
import { type Ctx, type UploadedFile, type ViewDef, apiError, atomic, currentDb, defineView, drfDateTime, notFound, now, permissionDenied, validationError } from '@mrerp/core'
import { FileNotFoundError, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { Kind } from '../dashboard_domain/models.js'
import { notify_many } from '../dashboard_domain/services.js'
import { employees_with_permission } from '../leave_domain/routing.js'
import { get_actor_employee } from '../people_domain/access.js'
import { HANDLE_FEEDBACK, REVIEW_FEEDBACK } from '../people_domain/capabilities.js'

export const PREFIX = '/api/v1/feedback/'
const PAGE_SIZE = 20
const MAX_IMAGES = 5
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
const KINDS = new Set(['bug', 'improvement'])
const STATES = new Set(['open', 'closed'])
const SORTS = new Set(['new', 'votes'])
const PUBLIC_STATUSES = ['approved', 'in_progress', 'done'] as const
const REJECT_RETENTION_MS = 7 * 86400_000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ACTIONS = ['approve', 'reject', 'start', 'done', 'close', 'reopen', 'ask_reopen', 'deny_reopen'] as const
type Action = (typeof ACTIONS)[number]
const REASON_LABEL: Partial<Record<Action, string>> = { reject: 'Lý do từ chối', ask_reopen: 'Lý do xin mở lại', deny_reopen: 'Lý do từ chối mở lại' }
/** ADR 20261225-gop-y-dong-va-xin-mo-lai: someone asked to reopen and nobody answered = the newest action of issue `i` is ask_reopen. */
const REOPEN_PENDING = `COALESCE((SELECT c.action = 'ask_reopen' FROM feedback_domain_comment c
      WHERE c.issue_id = i.uuid AND c.action <> '' ORDER BY c.created_at DESC, c.uuid DESC LIMIT 1), FALSE) AS reopen_pending`

const isPublicStatus = (status: string) => (PUBLIC_STATUSES as readonly string[]).includes(status)
const canSee = (issue: { status: string; author_id: string }, actorId: string, canReview: boolean) =>
  canReview || issue.author_id === actorId || isPublicStatus(issue.status)

async function purge_expired_rejected(): Promise<void> {
  const cutoff = new Date(now().getTime() - REJECT_RETENTION_MS)
  const keys = await atomic(async () => {
    const expired = (await db().query<{ uuid: string }>(
      "SELECT uuid FROM feedback_domain_issue WHERE status = 'rejected' AND closed_at IS NOT NULL AND closed_at < $1 FOR UPDATE",
      [cutoff],
    )).rows.map(r => r.uuid)
    if (!expired.length) return []
    const files = (await db().query<{ storage_key: string }>(
      'SELECT storage_key FROM feedback_domain_attachment WHERE issue_id = ANY($1::uuid[])',
      [expired],
    )).rows.map(r => r.storage_key)
    await db().query('DELETE FROM feedback_domain_issue WHERE uuid = ANY($1::uuid[])', [expired])
    return files
  })
  for (const key of keys) {
    try { await delete_stored_file(key) } catch (e) { console.error('purge feedback attachment failed', key, e) }
  }
}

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
  vote_count: number
  voted: boolean
  reopen_pending: boolean
}

interface CommentRow {
  uuid: string
  author_id: string
  author_name: string
  action: string
  body: string
  parent_id: string | null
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
  reopen_pending: r.reopen_pending,
  author: { uuid: r.author_id, name: r.author_name },
  comment_count: Number(r.comment_count),
  vote_count: Number(r.vote_count),
  voted: Boolean(r.voted),
  created_at: drfDateTime(r.created_at),
  updated_at: drfDateTime(r.updated_at),
})

const issueSelect = (actorParam: string) => `
  SELECT i.uuid, i.number, i.kind, i.title, i.body, i.status, i.author_id,
    COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS author_name,
    i.closed_at, i.created_at, i.updated_at,
    (SELECT COUNT(*)::int FROM feedback_domain_comment c WHERE c.issue_id = i.uuid AND c.action = '') AS comment_count,
    (SELECT COUNT(*)::int FROM feedback_domain_vote v WHERE v.issue_id = i.uuid) AS vote_count,
    EXISTS (SELECT 1 FROM feedback_domain_vote v WHERE v.issue_id = i.uuid AND v.employee_id = ${actorParam}) AS voted,
    ${REOPEN_PENDING}
  FROM feedback_domain_issue i
  JOIN people_domain_employee e ON e.uuid = i.author_id
`

async function sendFeedbackNotification(o: { recipientIds: string[]; actorId: string; title: string; body: string; issueUuid: string }) {
  const unique = [...new Set(o.recipientIds)].filter(id => id && id !== o.actorId)
  if (!unique.length) return
  try {
    await notify_many({
      recipients: unique.map(uuid => ({ uuid })),
      kind: Kind.FEEDBACK,
      title: o.title,
      body: o.body,
      target_type: 'feedback',
      target_uuid: o.issueUuid,
    })
  } catch (e) {
    console.error('feedback notification failed', e)
  }
}

function canPerform(action: Action, issue: { status: string; author_id: string }, actorId: string, canReview: boolean, canHandle: boolean): boolean {
  if (action === 'approve' || action === 'reject') return canReview
  if (action === 'start' || action === 'done') return canHandle
  if (action === 'ask_reopen') return !canReview
  if (action === 'deny_reopen') return canReview
  const authorPending = issue.author_id === actorId && issue.status === 'pending'
  if (action === 'close') return authorPending || (canReview && issue.status === 'done')
  return authorPending || canReview
}

function stateAllows(action: Action, issue: { status: string; closed_at: string | null; reopen_pending: boolean }): boolean {
  const closed = issue.closed_at !== null
  if (action === 'approve' || action === 'reject') return issue.status === 'pending' && !closed
  if (action === 'start') return issue.status === 'approved' && !closed
  if (action === 'done') return issue.status === 'in_progress' && !closed
  if (action === 'close') return !closed && (issue.status === 'pending' || issue.status === 'done')
  if (action === 'ask_reopen') return closed && issue.status === 'done' && !issue.reopen_pending
  if (action === 'deny_reopen') return closed && issue.status === 'done' && issue.reopen_pending
  return closed || issue.status === 'done'
}

function allowedActions(issue: { status: string; author_id: string; closed_at: string | null; reopen_pending: boolean }, actorId: string, canReview: boolean, canHandle: boolean): Action[] {
  return ACTIONS.filter(a => canPerform(a, issue, actorId, canReview, canHandle) && stateAllows(a, issue))
}

interface AttachmentRow {
  uuid: string
  comment_id: string | null
  original_name: string
  storage_key: string
  content_type: string
  size: number
}

const attachmentOut = (a: AttachmentRow) => ({
  uuid: a.uuid,
  name: a.original_name,
  size: Number(a.size),
  url: `${PREFIX}attachments/${a.uuid}/download/`,
})

function checkImageUploads(uploads: UploadedFile[]): void {
  if (uploads.length > MAX_IMAGES) throw validationError({ attachments: `Mỗi lần gửi tối đa ${MAX_IMAGES} ảnh.` })
  for (const f of uploads) {
    const dot = f.filename.lastIndexOf('.')
    const ext = dot > 0 ? f.filename.slice(dot).toLowerCase() : ''
    if (!IMAGE_EXTS.has(ext)) throw validationError({ attachments: 'Chỉ hỗ trợ ảnh PNG, JPG, JPEG, WebP, GIF.' })
  }
}

async function saveAttachments(uploads: UploadedFile[], issueId: string, commentId: string | null, stored: string[]) {
  const saved: ReturnType<typeof attachmentOut>[] = []
  for (const f of uploads) {
    const meta = await save_upload(f, 'feedback', { max_file_size: MAX_IMAGE_BYTES })
    stored.push(meta.storage_key)
    const uuid = randomUUID()
    await db().query(
      `INSERT INTO feedback_domain_attachment (uuid, issue_id, comment_id, original_name, storage_key, content_type, size, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [uuid, issueId, commentId, meta.original_name, meta.storage_key, meta.content_type, meta.size, now()],
    )
    saved.push({ uuid, name: meta.original_name, size: meta.size, url: `${PREFIX}attachments/${uuid}/download/` })
  }
  return saved
}

async function loadDetail(uuid: string, actorId: string, canReview: boolean, canHandle: boolean) {
  const issue = (await db().query<IssueRow>(`${issueSelect('$2')} WHERE i.uuid = $1`, [uuid, actorId])).rows[0]
  if (!issue || !canSee(issue, actorId, canReview)) return null
  const comments = (await db().query<CommentRow>(
    `SELECT c.uuid, c.author_id, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS author_name,
       c.action, c.body, c.parent_id, c.created_at
     FROM feedback_domain_comment c
     JOIN people_domain_employee e ON e.uuid = c.author_id
     WHERE c.issue_id = $1
     ORDER BY c.created_at ASC, c.uuid ASC`,
    [uuid],
  )).rows
  const atts = (await db().query<AttachmentRow>(
    `SELECT uuid, comment_id, original_name, storage_key, content_type, size
     FROM feedback_domain_attachment WHERE issue_id = $1 ORDER BY created_at ASC, uuid ASC`,
    [uuid],
  )).rows
  const issueAtts: ReturnType<typeof attachmentOut>[] = []
  const commentAtts = new Map<string, ReturnType<typeof attachmentOut>[]>()
  for (const a of atts) {
    const out = attachmentOut(a)
    if (!a.comment_id) issueAtts.push(out)
    else {
      const list = commentAtts.get(a.comment_id) ?? []
      list.push(out)
      commentAtts.set(a.comment_id, list)
    }
  }
  return {
    ...issueSummary(issue),
    body: issue.body,
    attachments: issueAtts,
    actions: allowedActions(issue, actorId, canReview, canHandle),
    comments: comments.map(c => ({
      uuid: c.uuid,
      author: { uuid: c.author_id, name: c.author_name },
      action: c.action,
      body: c.body,
      parent: c.parent_id,
      attachments: commentAtts.get(c.uuid) ?? [],
      created_at: drfDateTime(c.created_at),
    })),
  }
}

async function issue_list(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  await purge_expired_rejected()
  const q = ctx.query ?? {}
  const state = q.state === undefined || q.state === '' ? 'open' : String(q.state)
  if (!STATES.has(state)) throw bad('Trạng thái lọc không hợp lệ')
  const sort = q.sort === undefined || q.sort === '' ? 'new' : String(q.sort)
  if (!SORTS.has(sort)) throw bad('Kiểu sắp xếp không hợp lệ')

  const where: string[] = ['TRUE']
  const params: unknown[] = []
  if (!ctx.user.hasPerm(REVIEW_FEEDBACK)) {
    where.push(`(i.status = ANY($${params.push([...PUBLIC_STATUSES])}::text[]) OR i.author_id = $${params.push(actor.uuid)})`)
  }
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
  const orderSql = sort === 'votes' ? 'vote_count DESC, i.created_at DESC, i.number DESC' : 'i.created_at DESC, i.number DESC'
  const actorP = params.length + 1
  const limitP = params.length + 2
  const offsetP = params.length + 3
  const rows = (await db().query<IssueRow>(
    `${issueSelect(`$${actorP}`)} WHERE ${baseWhere} AND ${stateSql} ORDER BY ${orderSql} LIMIT $${limitP} OFFSET $${offsetP}`,
    [...params, actor.uuid, PAGE_SIZE, (page - 1) * PAGE_SIZE],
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
  const uploads = ctx.files.filter(f => f.field === 'attachments')
  checkImageUploads(uploads)
  const uuid = randomUUID()
  const t = now()
  const stored: string[] = []
  try {
    await atomic(async () => {
      await db().query(
        `INSERT INTO feedback_domain_issue (uuid, kind, title, body, status, author_id, closed_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'pending', $5, NULL, $6, $6)`,
        [uuid, kind, title, body, actor.uuid, t],
      )
      await saveAttachments(uploads, uuid, null, stored)
    })
  } catch (e) {
    for (const key of stored) await delete_stored_file(key)
    throw e
  }
  const detail = (await loadDetail(uuid, actor.uuid, ctx.user.hasPerm(REVIEW_FEEDBACK), ctx.user.hasPerm(HANDLE_FEEDBACK)))!
  await sendFeedbackNotification({
    recipientIds: await employees_with_permission(REVIEW_FEEDBACK),
    actorId: actor.uuid,
    title: `Góp ý #${detail.number} mới`,
    body: detail.title,
    issueUuid: uuid,
  })
  return detail
}

async function issue_detail(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  await purge_expired_rejected()
  const detail = await loadDetail(ctx.params.issue_uuid, actor.uuid, ctx.user.hasPerm(REVIEW_FEEDBACK), ctx.user.hasPerm(HANDLE_FEEDBACK))
  if (!detail) throw notFound('Không tìm thấy góp ý')
  return detail
}

async function issue_comment_create(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  await purge_expired_rejected()
  const uploads = ctx.files.filter(f => f.field === 'attachments')
  checkImageUploads(uploads)
  const rawBody = ctx.data?.body
  let body = ''
  if (uploads.length > 0) {
    if (rawBody !== undefined && rawBody !== null) {
      if (typeof rawBody !== 'string') throw bad('Bình luận không hợp lệ')
      body = rawBody.trim()
      if (body.length > 5000) throw bad('Bình luận tối đa 5000 ký tự')
    }
  } else {
    body = trimmed(rawBody, 5000, 'Bình luận')
  }
  const canReview = ctx.user.hasPerm(REVIEW_FEEDBACK)
  const rawParent = ctx.data?.parent
  const uuid = randomUUID()
  const t = now()
  const stored: string[] = []
  let attachments: ReturnType<typeof attachmentOut>[] = []
  let issueInfo!: { uuid: string; number: number; status: string; author_id: string }
  let involved: string[] = []
  let resolvedParentId: string | null = null
  let replyTargetAuthorId: string | null = null
  try {
    await atomic(async () => {
      const issue = (await db().query<{ uuid: string; number: number; status: string; author_id: string; closed_at: string | null }>(
        'SELECT uuid, number, status, author_id, closed_at FROM feedback_domain_issue WHERE uuid = $1 FOR UPDATE',
        [ctx.params.issue_uuid],
      )).rows[0]
      if (!issue || !canSee(issue, actor.uuid, canReview)) throw notFound('Không tìm thấy góp ý')
      if (issue.closed_at !== null) throw conflict('Góp ý đã đóng')
      if (rawParent !== undefined && rawParent !== null && rawParent !== '') {
        if (typeof rawParent !== 'string' || !UUID_RE.test(rawParent.trim())) {
          throw bad('Bình luận được trả lời không hợp lệ')
        }
        const target = (await db().query<{ uuid: string; parent_id: string | null; author_id: string; action: string }>(
          'SELECT uuid, parent_id, author_id, action FROM feedback_domain_comment WHERE uuid = $1 AND issue_id = $2',
          [rawParent.trim(), issue.uuid],
        )).rows[0]
        if (!target || target.action !== '') {
          throw bad('Bình luận được trả lời không hợp lệ')
        }
        resolvedParentId = target.parent_id ?? target.uuid
        replyTargetAuthorId = target.author_id
      }
      issueInfo = issue
      // ADR 20261225-gop-y-dong-va-xin-mo-lai: who commented before and who acted in "Lịch sử xử lý".
      involved = (await db().query<{ author_id: string }>(
        'SELECT DISTINCT author_id FROM feedback_domain_comment WHERE issue_id = $1',
        [issue.uuid],
      )).rows.map(r => r.author_id)
      await db().query(
        `INSERT INTO feedback_domain_comment (uuid, issue_id, author_id, action, body, parent_id, created_at)
         VALUES ($1, $2, $3, '', $4, $5, $6)`,
        [uuid, issue.uuid, actor.uuid, body, resolvedParentId, t],
      )
      attachments = await saveAttachments(uploads, issue.uuid, uuid, stored)
      await db().query('UPDATE feedback_domain_issue SET updated_at = $1 WHERE uuid = $2', [t, issue.uuid])
    })
  } catch (e) {
    for (const key of stored) await delete_stored_file(key)
    throw e
  }
  const reviewers = isPublicStatus(issueInfo.status) ? null : new Set(await employees_with_permission(REVIEW_FEEDBACK))
  const canReceive = (id: string) => !reviewers || id === issueInfo.author_id || reviewers.has(id)
  const commentRecipients = reviewers ? involved.filter(id => reviewers.has(id)) : [...involved, ...(await employees_with_permission(HANDLE_FEEDBACK))]
  const notifBody = body ? body.slice(0, 180) : 'Đã gửi ảnh'
  const notifiedReplyAuthor = replyTargetAuthorId && replyTargetAuthorId !== actor.uuid && canReceive(replyTargetAuthorId)
    ? replyTargetAuthorId
    : null
  if (notifiedReplyAuthor) {
    await sendFeedbackNotification({
      recipientIds: [notifiedReplyAuthor],
      actorId: actor.uuid,
      title: `Có người trả lời bình luận của bạn ở góp ý #${issueInfo.number}`,
      body: notifBody,
      issueUuid: issueInfo.uuid,
    })
  }
  await sendFeedbackNotification({
    recipientIds: [issueInfo.author_id, ...commentRecipients].filter(id => id !== notifiedReplyAuthor),
    actorId: actor.uuid,
    title: `Bình luận mới ở góp ý #${issueInfo.number}`,
    body: notifBody,
    issueUuid: issueInfo.uuid,
  })
  return {
    uuid,
    author: { uuid: actor.uuid, name: actor.display_name || actor.employee_code },
    action: '',
    body,
    parent: resolvedParentId,
    attachments,
    created_at: drfDateTime(t.toISOString()),
  }
}

async function issue_action(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  await purge_expired_rejected()
  const d = ctx.data ?? {}
  const action = d.action as Action
  if (typeof action !== 'string' || !ACTIONS.includes(action)) throw bad('Hành động không hợp lệ')
  const reasonLabel = REASON_LABEL[action]
  const reason = reasonLabel ? trimmed(d.reason, 5000, reasonLabel) : ''

  const canReview = ctx.user.hasPerm(REVIEW_FEEDBACK)
  const canHandle = ctx.user.hasPerm(HANDLE_FEEDBACK)
  type LockedIssue = Pick<IssueRow, 'uuid' | 'number' | 'title' | 'status' | 'author_id' | 'closed_at' | 'reopen_pending'>
  let issueInfo!: LockedIssue
  let askers: string[] = [] // who asked to reopen since it was last closed, newest first

  await atomic(async () => {
    // Lock first, then read: the pending request is read from another table, so one statement could see it as it was before the wait.
    await db().query('SELECT 1 FROM feedback_domain_issue WHERE uuid = $1 FOR UPDATE', [ctx.params.issue_uuid])
    const issue = (await db().query<LockedIssue>(
      `SELECT i.uuid, i.number, i.title, i.status, i.author_id, i.closed_at, ${REOPEN_PENDING} FROM feedback_domain_issue i WHERE i.uuid = $1`,
      [ctx.params.issue_uuid],
    )).rows[0]
    if (!issue || !canSee(issue, actor.uuid, canReview)) throw notFound('Không tìm thấy góp ý')
    if (!canPerform(action, issue, actor.uuid, canReview, canHandle)) throw permissionDenied('Không có quyền thực hiện hành động này')
    if (!stateAllows(action, issue)) throw conflict('Trạng thái góp ý không hợp lệ cho hành động này')
    issueInfo = issue
    if (action === 'reopen' || action === 'deny_reopen') {
      askers = (await db().query<{ author_id: string }>(
        `SELECT author_id FROM feedback_domain_comment WHERE issue_id = $1 AND action = 'ask_reopen'
           AND created_at >= COALESCE((SELECT MAX(created_at) FROM feedback_domain_comment WHERE issue_id = $1 AND action = 'close'), '-infinity')
         ORDER BY created_at DESC, uuid DESC`,
        [issue.uuid],
      )).rows.map(r => r.author_id)
    }

    const t = now()
    let nextStatus = issue.status
    let nextClosed: Date | null = issue.closed_at ? new Date(issue.closed_at) : null

    if (action === 'approve') nextStatus = 'approved'
    else if (action === 'reject') { nextStatus = 'rejected'; nextClosed = t }
    else if (action === 'start') nextStatus = 'in_progress'
    else if (action === 'done') { nextStatus = 'done' }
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

  const isDoneReopen = action === 'reopen' && issueInfo.status === 'done' && issueInfo.closed_at === null
  const actionTitle: Record<Action, string> = {
    approve: `Góp ý #${issueInfo.number} đã được duyệt`,
    reject: `Góp ý #${issueInfo.number} đã bị từ chối`,
    start: `Góp ý #${issueInfo.number} đang được xử lý`,
    done: `Góp ý #${issueInfo.number} chờ nghiệm thu`,
    close: issueInfo.status === 'done' ? `Góp ý #${issueInfo.number} đã hoàn thành` : `Góp ý #${issueInfo.number} đã đóng`,
    reopen: isDoneReopen ? `Góp ý #${issueInfo.number} cần làm lại` : `Góp ý #${issueInfo.number} đã được mở lại`,
    ask_reopen: `Góp ý #${issueInfo.number} đã đóng: có người xin mở lại`,
    deny_reopen: `Góp ý #${issueInfo.number} không được mở lại`,
  }
  const recipientIds = action === 'approve' || isDoneReopen
    ? [issueInfo.author_id, ...(await employees_with_permission(HANDLE_FEEDBACK))]
    : action === 'done'
      ? [issueInfo.author_id, ...(await employees_with_permission(REVIEW_FEEDBACK))]
      : action === 'ask_reopen'
        ? [...(await employees_with_permission(REVIEW_FEEDBACK)), ...(await employees_with_permission(HANDLE_FEEDBACK))]
        : action === 'deny_reopen'
          ? askers.slice(0, 1)
          : action === 'reopen' && issueInfo.status === 'done'
            ? [issueInfo.author_id, ...askers, ...(await employees_with_permission(HANDLE_FEEDBACK))]
            : [issueInfo.author_id]
  await sendFeedbackNotification({
    recipientIds,
    actorId: actor.uuid,
    title: actionTitle[action],
    body: action === 'reject' ? `${issueInfo.title} — Lý do: ${reason}` : reason || issueInfo.title,
    issueUuid: issueInfo.uuid,
  })

  return (await loadDetail(ctx.params.issue_uuid, actor.uuid, canReview, canHandle))!
}

async function issue_vote(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  const voted = ctx.data?.voted
  if (typeof voted !== 'boolean') throw bad('Giá trị voted không hợp lệ')
  const canReview = ctx.user.hasPerm(REVIEW_FEEDBACK)
  const vote_count = await atomic(async () => {
    const issue = (await db().query<{ uuid: string; status: string; author_id: string; closed_at: string | null }>(
      'SELECT uuid, status, author_id, closed_at FROM feedback_domain_issue WHERE uuid = $1 FOR UPDATE',
      [ctx.params.issue_uuid],
    )).rows[0]
    if (!issue || !canSee(issue, actor.uuid, canReview)) throw notFound('Không tìm thấy góp ý')
    if (issue.author_id === actor.uuid) throw permissionDenied('Không thể tự bình chọn góp ý của mình')
    if (issue.closed_at !== null) throw conflict('Góp ý đã đóng, không thể bình chọn')
    if (voted) {
      await db().query(
        'INSERT INTO feedback_domain_vote (issue_id, employee_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [issue.uuid, actor.uuid, now()],
      )
    } else {
      await db().query('DELETE FROM feedback_domain_vote WHERE issue_id = $1 AND employee_id = $2', [issue.uuid, actor.uuid])
    }
    return (await db().query<{ c: number }>('SELECT COUNT(*)::int AS c FROM feedback_domain_vote WHERE issue_id = $1', [issue.uuid])).rows[0].c
  })
  return { vote_count: Number(vote_count), voted }
}

async function attachment_download(ctx: Ctx) {
  const actor = await get_actor_employee(ctx.user)
  const att = (await db().query<AttachmentRow & { status: string; author_id: string }>(
    `SELECT a.uuid, a.comment_id, a.original_name, a.storage_key, a.content_type, a.size, i.status, i.author_id
     FROM feedback_domain_attachment a
     JOIN feedback_domain_issue i ON i.uuid = a.issue_id
     WHERE a.uuid = $1`,
    [ctx.params.attachment_uuid],
  )).rows[0]
  if (!att || !canSee(att, actor.uuid, ctx.user.hasPerm(REVIEW_FEEDBACK))) throw notFound('Không tìm thấy tệp đính kèm')
  try {
    return await protected_file_response(att.storage_key, att.original_name, att.content_type)
  } catch (e) {
    if (e instanceof FileNotFoundError) throw notFound('Không tìm thấy tệp đính kèm')
    throw e
  }
}

export const IssueListView = defineView({ get: issue_list, post: issue_create })
export const IssueDetailView = defineView({ get: issue_detail })
export const IssueCommentView = defineView({ post: issue_comment_create })
export const IssueActionView = defineView({ post: issue_action })
export const IssueVoteView = defineView({ post: issue_vote })
export const AttachmentDownloadView = defineView({ get: attachment_download })

export const views: [string, ViewDef][] = [
  ['', IssueListView],
  ['<uuid:issue_uuid>/', IssueDetailView],
  ['<uuid:issue_uuid>/comments/', IssueCommentView],
  ['<uuid:issue_uuid>/actions/', IssueActionView],
  ['<uuid:issue_uuid>/vote/', IssueVoteView],
  ['attachments/<uuid:attachment_uuid>/download/', AttachmentDownloadView],
]
