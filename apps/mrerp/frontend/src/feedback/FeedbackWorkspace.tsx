import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { Modal, ModalHeader, initials, useConfirm, useDebounced } from '../taskboard/shared'
import type { Session } from '../types'
import { Avatar, Badge, Button, EmptyState, Notice, SearchField, Segmented, Select, Skeleton, control, surface, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { type Action, type Attachment, type Comment, type IssueDetail, type IssueSummary, type Kind, type ListResult, type Status, feedbackApi } from './api'
import { AttachmentGrid, ImageLightbox, ImagePicker, useImageAttachments } from './Attachments'
import { CommentBox } from './CommentBox'

const KIND_LABEL: Record<Kind, string> = { bug: 'Lỗi', improvement: 'Cải thiện' }
const KIND_TONE: Record<Kind, string> = { bug: 'terminated', improvement: 'primary' }

const STATUS_META: Record<Status, { label: string; tone: string; cls?: string; dotCls?: string }> = {
  pending: { label: 'Chờ duyệt', tone: 'probation' },
  approved: { label: 'Đã duyệt', tone: 'paused' },
  in_progress: { label: 'Đang làm', tone: 'neutral', cls: 'bg-purple-transparent text-purple ring-0', dotCls: 'bg-purple' },
  done: { label: 'Đã xong', tone: 'official' },
  rejected: { label: 'Từ chối', tone: 'terminated' },
}

const ACTION_TEXT: Record<Action, string> = {
  approve: 'đã duyệt',
  reject: 'đã từ chối',
  start: 'bắt đầu làm',
  done: 'báo đã làm xong',
  close: 'đã đóng',
  reopen: 'đã mở lại',
}

const ACTION_BTN: Record<Action, { label: string; variant: 'primary' | 'secondary' | 'danger-soft' }> = {
  approve: { label: 'Duyệt', variant: 'primary' },
  reject: { label: 'Từ chối', variant: 'danger-soft' },
  start: { label: 'Bắt đầu làm', variant: 'primary' },
  done: { label: 'Báo xong', variant: 'primary' },
  close: { label: 'Đóng', variant: 'secondary' },
  reopen: { label: 'Mở lại', variant: 'secondary' },
}

function fmtDate(iso: string) {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function StatusBadge({ status, closed }: { status: Status; closed: boolean }) {
  if (status === 'done' && !closed) return <Badge tone="probation">Chờ nghiệm thu</Badge>
  const m = STATUS_META[status]
  if (m.cls) {
    return <Badge tone="neutral" dot={false} className={m.cls}><span className={cx('size-1.5 rounded-full', m.dotCls)} aria-hidden="true"/>{m.label}</Badge>
  }
  return <Badge tone={m.tone}>{m.label}</Badge>
}

export function FeedbackWorkspace({ session, target, onTargetUsed }: { session: Session; target?: { uuid: string; revision: number } | null; onTargetUsed?: () => void }) {
  const [state, setState] = useState<'open' | 'closed'>('open')
  const [kind, setKind] = useState<'' | Kind>('')
  const [view, setView] = useState<'new' | 'votes' | 'mine'>('new')
  const mine = view === 'mine'
  const sort = view === 'votes' ? 'votes' : 'new'
  const [q, setQ] = useState('')
  const debouncedQ = useDebounced(q, 300)
  const [page, setPage] = useState(1)

  const [listData, setListData] = useState<ListResult | null>(null)
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [votingId, setVotingId] = useState<string | null>(null)
  const reqIdRef = useRef(0)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selectedIdRef = useRef<string | null>(null)
  const [detail, setDetail] = useState<IssueDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const detailReqIdRef = useRef(0)

  const [createOpen, setCreateOpen] = useState(false)
  const [confirm, confirmDialog] = useConfirm()

  const loadList = useCallback(async () => {
    const id = ++reqIdRef.current
    let redirected = false
    setListLoading(true)
    setListError('')
    try {
      const res = await feedbackApi.list({ state, kind, mine, sort, q: debouncedQ, page })
      if (id !== reqIdRef.current) return
      if (res.results.length === 0 && res.count > 0 && page > 1) {
        redirected = true
        setPage(Math.ceil(res.count / res.page_size))
        return
      }
      setListData(res)
    } catch (err) {
      if (id !== reqIdRef.current) return
      setListError(err instanceof Error ? err.message : 'Không tải được danh sách góp ý.')
    } finally {
      if (id === reqIdRef.current && !redirected) setListLoading(false)
    }
  }, [state, kind, mine, sort, debouncedQ, page])

  useEffect(() => {
    if (selectedId === null) void loadList()
  }, [selectedId, loadList])

  const loadDetail = useCallback(async (uuid: string) => {
    const id = ++detailReqIdRef.current
    setDetailLoading(true)
    setDetailError('')
    try {
      const res = await feedbackApi.detail(uuid)
      if (id !== detailReqIdRef.current) return
      setDetail(res)
    } catch (err) {
      if (id !== detailReqIdRef.current) return
      setDetailError(err instanceof Error ? err.message : 'Không tải được chi tiết góp ý.')
    } finally {
      if (id === detailReqIdRef.current) setDetailLoading(false)
    }
  }, [])

  const openDetail = useCallback((uuid: string, preloaded?: IssueDetail) => {
    selectedIdRef.current = uuid
    setSelectedId(uuid)
    setDetailError('')
    if (preloaded) {
      detailReqIdRef.current++
      setDetail(preloaded)
      setDetailLoading(false)
    } else {
      setDetail(null)
      void loadDetail(uuid)
    }
  }, [loadDetail])

  useEffect(() => {
    if (target?.uuid) {
      openDetail(target.uuid)
      onTargetUsed?.()
    }
  }, [target?.uuid, target?.revision, openDetail, onTargetUsed])

  const changeState = (next: 'open' | 'closed') => { setState(next); setPage(1) }
  const changeKind = (next: '' | Kind) => { setKind(next); setPage(1) }
  const changeView = (next: 'new' | 'votes' | 'mine') => { setView(next); setPage(1) }
  const changeQ = (next: string) => { setQ(next); setPage(1) }

  const toggleListVote = async (item: IssueSummary) => {
    if (votingId || item.closed || item.author.uuid === session.employee_uuid) return
    setVotingId(item.uuid)
    try {
      const res = await feedbackApi.vote(item.uuid, !item.voted)
      setListData((cur) => cur ? { ...cur, results: cur.results.map(x => x.uuid === item.uuid ? { ...x, ...res } : x) } : cur)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Không thể bình chọn.', 'danger')
    } finally {
      setVotingId(null)
    }
  }

  if (selectedId !== null) {
    return (
      <div className="tw grid gap-4">
        <FeedbackDetailView
          key={selectedId}
          employeeUuid={session.employee_uuid}
          detail={detail}
          loading={detailLoading}
          error={detailError}
          onBack={() => { detailReqIdRef.current++; selectedIdRef.current = null; setSelectedId(null); setDetail(null); setDetailLoading(false); setDetailError('') }}
          onRetry={(uuid) => { const target = uuid ?? selectedIdRef.current; if (target && target === selectedIdRef.current) void loadDetail(target) }}
          onUpdated={(next) => { if (next.uuid === selectedIdRef.current) setDetail(next) }}
          onVoted={(uuid, res) => {
            if (uuid === selectedIdRef.current) {
              setDetail((cur) => (cur && cur.uuid === uuid ? { ...cur, ...res } : cur))
            }
          }}
        />
        {confirmDialog}
      </div>
    )
  }

  const isFiltered = state !== 'open' || !!kind || mine || !!debouncedQ.trim()
  const totalPages = listData ? Math.max(1, Math.ceil(listData.count / listData.page_size)) : 1

  return (
    <div className="tw grid gap-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <Segmented
          label="Trạng thái góp ý"
          value={state}
          onChange={changeState}
          options={[
            ['open', `Đang mở (${listData?.open_count ?? 0})`],
            ['closed', `Đã đóng (${listData?.closed_count ?? 0})`],
          ]}
        />
        <SearchField
          value={q}
          onChange={(e) => changeQ(e.target.value)}
          placeholder="Tìm tiêu đề, mô tả…"
          wrapperClassName="w-full sm:w-56"
        />
        <Select
          aria-label="Loại góp ý"
          value={kind}
          onChange={(e) => changeKind(e.target.value as '' | Kind)}
          className="w-auto min-w-[120px]"
        >
          <option value="">Tất cả</option>
          <option value="bug">Lỗi</option>
          <option value="improvement">Cải thiện</option>
        </Select>
        <Select
          aria-label="Sắp xếp và lọc"
          value={view}
          onChange={(e) => changeView(e.target.value as 'new' | 'votes' | 'mine')}
          className="w-auto min-w-[140px]"
        >
          <option value="new">Mới nhất</option>
          <option value="votes">Nhiều người gặp</option>
          <option value="mine">Của tôi</option>
        </Select>
        <Button variant="primary" icon="plus" className="ml-auto" onClick={() => setCreateOpen(true)}>
          Gửi góp ý
        </Button>
      </div>

      {listError ? (
        <Notice tone="danger">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{listError}</span>
            <Button size="xs" variant="secondary" onClick={() => void loadList()}>Thử lại</Button>
          </div>
        </Notice>
      ) : listLoading && !listData ? (
        <div className={cx(surface, 'grid gap-3 p-4')}>
          {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-14 w-full"/>)}
        </div>
      ) : !listData?.results.length ? (
        <div className={surface}>
          <EmptyState
            icon="comment"
            title={isFiltered ? 'Không tìm thấy góp ý phù hợp' : 'Chưa có góp ý nào'}
            action={!isFiltered ? <Button variant="primary" icon="plus" onClick={() => setCreateOpen(true)}>Gửi góp ý</Button> : undefined}
          />
        </div>
      ) : (
        <>
          <div className={cx(surface, 'divide-y divide-line overflow-hidden', listLoading && 'opacity-60 transition-opacity')}>
            {listData.results.map((item) => {
              const isOwn = item.author.uuid === session.employee_uuid
              return (
                <div key={item.uuid} className="flex items-stretch gap-2.5 px-3 py-2.5 transition-colors hover:bg-surface-2 sm:px-4">
                  <button
                    type="button"
                    aria-pressed={item.voted}
                    disabled={isOwn || item.closed || votingId === item.uuid}
                    onClick={() => void toggleListVote(item)}
                    className={cx(
                      'inline-flex min-w-[54px] shrink-0 cursor-pointer items-center justify-center gap-1 self-center rounded-ctl border px-2 py-1.5 text-xs font-semibold tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                      item.voted
                        ? 'border-primary bg-primary-transparent text-primary'
                        : 'border-line-2 bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink',
                    )}
                  >
                    ▲ {item.vote_count}
                  </button>
                  <button
                    type="button"
                    onClick={() => openDetail(item.uuid)}
                    className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1.5 py-0.5 text-left sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-ink break-words">{item.title}</span>
                        <span className="text-xs text-ink-3 tabular-nums">#{item.number}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
                        <Badge tone={KIND_TONE[item.kind]} dot={false}>{KIND_LABEL[item.kind]}</Badge>
                        <StatusBadge status={item.status} closed={item.closed}/>
                        {item.closed && item.status !== 'rejected' && item.status !== 'done' && <Badge tone="neutral">Đã đóng</Badge>}
                        <span className="text-ink-2">{item.author.name}</span>
                        <span>•</span>
                        <span>{fmtDate(item.created_at)}</span>
                      </div>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-ink-3 tabular-nums">
                      <AppIcon name="comment" size={14}/>
                      {item.comment_count}
                    </span>
                  </button>
                </div>
              )
            })}
          </div>

          {listData.count > listData.page_size && (
            <div className="flex items-center justify-between text-xs text-ink-3 tabular-nums">
              <span>Trang {page} / {totalPages} ({listData.count} góp ý)</span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" disabled={page <= 1 || listLoading} onClick={() => setPage(p => Math.max(1, p - 1))}>Trước</Button>
                <Button size="sm" variant="secondary" disabled={page >= totalPages || listLoading} onClick={() => setPage(p => p + 1)}>Sau</Button>
              </div>
            </div>
          )}
        </>
      )}

      {createOpen && (
        <CreateFeedbackModal
          author={{ uuid: session.employee_uuid ?? '', name: session.display_name ?? '' }}
          confirm={confirm}
          onClose={() => setCreateOpen(false)}
          onCreated={(created) => {
            setCreateOpen(false)
            toast('Đã gửi góp ý')
            openDetail(created.uuid, created)
          }}
        />
      )}
      {confirmDialog}
    </div>
  )
}

function CreateFeedbackModal({
  author,
  confirm,
  onClose,
  onCreated,
}: {
  author: { uuid: string; name: string }
  confirm: (message: string, options?: { confirmLabel?: string; danger?: boolean }) => Promise<boolean>
  onClose: () => void
  onCreated: (issue: IssueDetail) => void
}) {
  const [kind, setKind] = useState<Kind>('bug')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const images = useImageAttachments()

  useLayoutEffect(() => {
    const el = bodyRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [body])

  const handleClose = async () => {
    if (submitting) return
    if (title.trim() || body.trim() || images.items.length > 0) {
      const ok = await confirm('Bạn có nội dung chưa gửi. Bỏ góp ý này?', { confirmLabel: 'Bỏ nội dung', danger: true })
      if (!ok) return
    }
    images.clear()
    onClose()
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedTitle = title.trim()
    const trimmedBody = body.trim()
    if (!trimmedTitle || !trimmedBody || submitting) return
    setSubmitting(true)
    setError('')
    try {
      const created = await feedbackApi.create({ kind, title: trimmedTitle, body: trimmedBody }, images.files)
      images.clear()
      onCreated(created)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không gửi được góp ý.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal onClose={() => void handleClose()} className="max-w-lg">
      <ModalHeader title="Gửi góp ý & báo lỗi" onClose={() => void handleClose()}/>
      <form onSubmit={submit} className="grid min-h-0 gap-4 overflow-y-auto p-5">
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={initials(author.name)} seed={author.uuid} size={40}/>
          <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">{author.name}</span>
          <div className="shrink-0">
            <Segmented
              label="Loại góp ý"
              value={kind}
              onChange={setKind}
              options={[['bug', 'Lỗi'], ['improvement', 'Cải thiện']] as const}
            />
          </div>
        </div>
        <div className="grid gap-2">
          <input
            type="text"
            aria-label="Tiêu đề"
            placeholder="Tiêu đề"
            maxLength={200}
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onPaste={images.onPaste}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              e.preventDefault()
              bodyRef.current?.focus()
            }}
            disabled={submitting}
            className="w-full rounded-none! border-0! bg-transparent! p-0 text-lg! font-semibold! text-ink outline-none! placeholder:text-ink-3"
          />
          <textarea
            ref={bodyRef}
            aria-label="Mô tả"
            rows={1}
            className="block w-full min-h-[120px] max-h-[40dvh] resize-none rounded-none! border-0! bg-transparent! p-0 text-sm text-ink outline-none! placeholder:text-ink-3"
            maxLength={5000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onPaste={images.onPaste}
            placeholder="Bạn đang gặp vấn đề gì, mong muốn thế nào?"
            disabled={submitting}
          />
        </div>
        <ImagePicker
          items={images.items}
          onAdd={images.addFiles}
          onRemove={images.remove}
          disabled={submitting}
          action={<span className="text-xs text-ink-3">Tối đa 5 ảnh</span>}
        />
        <div className="grid gap-2 pt-1">
          <span className="text-xs text-ink-3">Góp ý chỉ hiện với mọi người sau khi được duyệt.</span>
          <Button type="submit" variant="primary" className="w-full" busy={submitting} disabled={!title.trim() || !body.trim() || submitting}>Gửi góp ý</Button>
        </div>
      </form>
    </Modal>
  )
}

function FeedbackDetailView({
  employeeUuid,
  detail,
  loading,
  error,
  onBack,
  onRetry,
  onUpdated,
  onVoted,
}: {
  employeeUuid: string | null | undefined
  detail: IssueDetail | null
  loading: boolean
  error: string
  onBack: () => void
  onRetry: (uuid?: string) => void
  onUpdated: (next: IssueDetail) => void
  onVoted: (uuid: string, res: { vote_count: number; voted: boolean }) => void
}) {
  const [acting, setActing] = useState(false)
  const [voting, setVoting] = useState(false)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [preview, setPreview] = useState<Attachment | null>(null)
  const [replyTargets, setReplyTargets] = useState<Record<string, { uuid: string; name: string }>>({})
  const commentRef = useRef<HTMLTextAreaElement>(null)
  const replyRefs = useRef<Record<string, HTMLTextAreaElement | null>>({})

  const roots: Comment[] = []
  const repliesByRoot = new Map<string, Comment[]>()
  const history: (Comment & { action: Action })[] = []
  let commentCount = 0
  if (detail) {
    for (const c of detail.comments) {
      if (c.action === '') {
        commentCount++
        if (c.parent === null) roots.push(c)
        else {
          const list = repliesByRoot.get(c.parent) ?? []
          list.push(c)
          repliesByRoot.set(c.parent, list)
        }
      } else {
        history.push(c as Comment & { action: Action })
      }
    }
    roots.reverse()
    history.reverse()
  }
  const twoColumns = !!detail && (detail.actions.length > 0 || history.length > 0)

  const toggleVote = async () => {
    if (!detail || voting || detail.closed || detail.author.uuid === employeeUuid) return
    const targetUuid = detail.uuid
    setVoting(true)
    try {
      const res = await feedbackApi.vote(targetUuid, !detail.voted)
      onVoted(targetUuid, res)
    } catch (err) {
      const status = (err as { status?: number })?.status
      toast(err instanceof Error ? err.message : 'Không thể bình chọn.', 'danger')
      if (status === 409) onRetry(targetUuid)
    } finally {
      setVoting(false)
    }
  }

  const runAction = async (action: Action, reason?: string) => {
    if (!detail || acting) return
    setActing(true)
    try {
      const next = await feedbackApi.action(detail.uuid, action, reason)
      onUpdated(next)
      if (action === 'reject') {
        setRejectOpen(false)
        setRejectReason('')
      }
    } catch (err) {
      const status = (err as { status?: number })?.status
      toast(err instanceof Error ? err.message : 'Không thực hiện được hành động.', 'danger')
      if (status === 409) onRetry(detail.uuid)
    } finally {
      setActing(false)
    }
  }

  const sendComment = async (body: string, files: File[], parent?: string): Promise<boolean> => {
    if (!detail || (!body && files.length === 0)) return false
    try {
      const created = await feedbackApi.comment(detail.uuid, body, files, parent)
      onUpdated({
        ...detail,
        comment_count: detail.comment_count + 1,
        comments: [...detail.comments, created],
      })
      if (parent) {
        const rootId = created.parent ?? parent
        setReplyTargets((prev) => {
          const next = { ...prev }
          delete next[rootId]
          return next
        })
      }
      return true
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Không gửi được bình luận.', 'danger')
      return false
    }
  }

  const openReply = (rootId: string, target: Comment) => {
    setReplyTargets((prev) => ({ ...prev, [rootId]: { uuid: target.uuid, name: target.author.name } }))
    requestAnimationFrame(() => replyRefs.current[rootId]?.focus())
  }

  return (
    <div className="grid gap-4">
      {error ? (
        <div className="mx-auto grid w-full max-w-3xl gap-4">
          <div><Button size="sm" variant="secondary" icon="chevronLeft" onClick={onBack}>Quay lại</Button></div>
          <Notice tone="danger">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{error}</span>
              <Button size="xs" variant="secondary" onClick={() => onRetry()}>Thử lại</Button>
            </div>
          </Notice>
        </div>
      ) : loading || !detail ? (
        <div className="mx-auto grid w-full max-w-3xl gap-4">
          <div><Button size="sm" variant="secondary" icon="chevronLeft" onClick={onBack}>Quay lại</Button></div>
          <div className={cx(surface, 'grid gap-3 p-5')}>
            <Skeleton className="h-7 w-2/3"/>
            <Skeleton className="h-24 w-full"/>
          </div>
        </div>
      ) : (
        <div className={cx('mx-auto flex w-full flex-col gap-3 lg:flex-row lg:items-start', twoColumns ? 'max-w-[calc(64rem+3rem)]' : 'max-w-[calc(48rem+3rem)]')}>
          <Button size="sm" variant="secondary" square icon="chevronLeft" aria-label="Quay lại" title="Quay lại" className="shrink-0 self-start rounded-full!" onClick={onBack}/>
          <div className={cx('grid min-w-0 w-full flex-1 gap-4', twoColumns && 'lg:grid-cols-[minmax(0,1fr)_240px] lg:items-start')}>
            <div className="contents lg:col-start-1 lg:flex lg:min-w-0 lg:flex-col lg:gap-4">
              {/* 1. Post block */}
              <article className={cx(surface, 'order-1 grid min-w-0 gap-3 p-4 sm:p-5')}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={initials(detail.author.name)} seed={detail.author.uuid} size={40}/>
                    <div className="grid min-w-0">
                      <span className="truncate text-[15px] font-semibold text-ink">{detail.author.name}</span>
                      <span className="text-xs text-ink-3 whitespace-nowrap">{fmtDate(detail.created_at)}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge status={detail.status} closed={detail.closed}/>
                  <Badge tone={KIND_TONE[detail.kind]} dot={false}>{KIND_LABEL[detail.kind]}</Badge>
                  {detail.closed && detail.status !== 'rejected' && detail.status !== 'done' && <Badge tone="neutral">Đã đóng</Badge>}
                </div>
              </div>

              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="m-0 text-lg font-semibold text-ink break-words sm:text-xl">{detail.title}</h2>
                <span className="text-sm text-ink-3 tabular-nums">#{detail.number}</span>
              </div>

              {detail.body.trim() !== detail.title && (
                <p className="m-0 text-sm text-ink whitespace-pre-wrap break-words">{detail.body}</p>
              )}

              <AttachmentGrid attachments={detail.attachments} onOpen={setPreview} large/>

              {detail.status === 'rejected' && <p className="m-0 text-xs text-ink-3">Góp ý bị từ chối sẽ tự xóa sau 7 ngày.</p>}

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  aria-pressed={detail.voted}
                  disabled={detail.author.uuid === employeeUuid || detail.closed || voting}
                  onClick={() => void toggleVote()}
                  className={cx(
                    'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-semibold tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                    detail.voted ? 'border-primary bg-primary-transparent text-primary' : 'border-line-2 bg-surface-2 text-ink-2 hover:text-ink',
                  )}
                >
                  ▲ Tôi cũng bị · {detail.vote_count}
                </button>
                <button
                  type="button"
                  data-comment-trigger="root"
                  onClick={() => commentRef.current?.focus()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-line-2 bg-surface-2 px-3 text-xs font-medium text-ink-2 tabular-nums transition-colors hover:text-ink"
                >
                  <AppIcon name="comment" size={14}/>
                  {commentCount} bình luận
                </button>
              </div>
            </article>

            {/* 3. Comment form & list */}
            <div className="order-3 grid min-w-0 gap-4">
              <CommentBox
                ref={commentRef}
                triggerId="root"
                placeholder="Viết bình luận…"
                onSubmit={(body, files) => sendComment(body, files)}
              />

              {/* Comment list */}
              {roots.length > 0 && (
                <div className="divide-y divide-line">
                  {roots.map((root) => {
                    const replies = repliesByRoot.get(root.uuid) ?? []
                    const replyTarget = replyTargets[root.uuid]
                    return (
                      <div key={root.uuid} className="grid gap-2 py-3">
                        <div className="flex items-start gap-2.5">
                          <Avatar name={initials(root.author.name)} seed={root.author.uuid} size={26}/>
                          <div className="grid min-w-0 flex-1 gap-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                              <span className="font-semibold text-ink">{root.author.name}</span>
                              <span>•</span>
                              <span>{fmtDate(root.created_at)}</span>
                            </div>
                            {root.body && <p className="m-0 text-sm text-ink whitespace-pre-wrap break-words">{root.body}</p>}
                            <AttachmentGrid attachments={root.attachments} onOpen={setPreview}/>
                            <button
                              type="button"
                              data-comment-trigger={root.uuid}
                              onClick={() => openReply(root.uuid, root)}
                              className="w-fit cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-ink-3 hover:text-ink"
                            >
                              Trả lời
                            </button>
                          </div>
                        </div>
                        {replies.map((r) => (
                          <div key={r.uuid} className="ml-9 flex items-start gap-2.5 pt-1">
                            <Avatar name={initials(r.author.name)} seed={r.author.uuid} size={22}/>
                            <div className="grid min-w-0 flex-1 gap-1">
                              <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                                <span className="font-semibold text-ink">{r.author.name}</span>
                                <span>•</span>
                                <span>{fmtDate(r.created_at)}</span>
                              </div>
                              {r.body && <p className="m-0 text-sm text-ink whitespace-pre-wrap break-words">{r.body}</p>}
                              <AttachmentGrid attachments={r.attachments} onOpen={setPreview}/>
                              <button
                                type="button"
                                data-comment-trigger={root.uuid}
                                onClick={() => openReply(root.uuid, r)}
                                className="w-fit cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-ink-3 hover:text-ink"
                              >
                                Trả lời
                              </button>
                            </div>
                          </div>
                        ))}
                        {replyTarget && (
                          <div className="ml-9 pt-1">
                            <CommentBox
                              key={root.uuid}
                              ref={(el) => { replyRefs.current[root.uuid] = el }}
                              triggerId={root.uuid}
                              autoFocus
                              placeholder={`Trả lời ${replyTarget.name}…`}
                              onSubmit={(body, files) => sendComment(body, files, replyTarget.uuid)}
                              onDismiss={() => setReplyTargets((prev) => {
                                const next = { ...prev }
                                delete next[root.uuid]
                                return next
                              })}
                            />
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          {twoColumns && (
            <div className="contents lg:col-start-2 lg:row-start-1 lg:flex lg:flex-col lg:gap-4">
              {detail.actions.length > 0 && (
                <aside className={cx(surface, 'order-2 grid gap-2 p-4')}>
                  {detail.actions.map((act) => {
                    const cfg = ACTION_BTN[act]
                    const isReviewDone = detail.status === 'done'
                    const label = act === 'reopen' && isReviewDone && !detail.closed
                      ? 'Làm lại'
                      : act === 'close' && isReviewDone
                        ? 'Duyệt hoàn thành'
                        : cfg.label
                    return (
                      <Button
                        key={act}
                        size="sm"
                        variant={act === 'close' && isReviewDone ? 'primary' : cfg.variant}
                        disabled={acting}
                        onClick={() => (act === 'reject' ? setRejectOpen(true) : void runAction(act))}
                      >
                        {label}
                      </Button>
                    )
                  })}
                </aside>
              )}
              {history.length > 0 && (
                <section className={cx(surface, 'order-4 grid gap-3 p-4')}>
                  <h3 className="m-0 text-[13px] font-semibold text-ink">Lịch sử xử lý</h3>
                  <div className="divide-y divide-line">
                    {history.map((c, idx) => {
                      const prevAction = history[idx + 1]?.action
                      const text = c.action === 'close' && prevAction === 'done'
                        ? 'đã duyệt hoàn thành'
                        : c.action === 'reopen' && prevAction === 'done'
                          ? 'yêu cầu làm lại'
                          : ACTION_TEXT[c.action]
                      return (
                      <div key={c.uuid} className="grid gap-1 py-2 first:pt-0 last:pb-0 text-xs text-ink-3">
                        <div>
                          <span className="font-medium text-ink-2">{c.author.name}</span>{' '}
                          <span>{text}</span>
                          <div>{fmtDate(c.created_at)}</div>
                        </div>
                        {c.action === 'reject' && c.body && (
                          <div className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink whitespace-pre-wrap break-words">
                            Lý do: {c.body}
                          </div>
                        )}
                      </div>
                      )
                    })}
                  </div>
                </section>
              )}
            </div>
          )}
          </div>
        </div>
      )}

      {rejectOpen && (
        <Modal onClose={() => { if (!acting) { setRejectOpen(false); setRejectReason('') } }} className="max-w-md">
          <ModalHeader title="Từ chối góp ý" onClose={() => { if (!acting) { setRejectOpen(false); setRejectReason('') } }}/>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (rejectReason.trim()) void runAction('reject', rejectReason.trim())
            }}
            className="grid min-h-0 gap-4 overflow-y-auto p-5"
          >
            <label className="grid gap-1.5 text-xs font-medium text-ink-2">
              <span>Lý do từ chối</span>
              <textarea
                className={cx(control, 'h-auto max-h-[40dvh] min-h-[110px] resize-y py-2')}
                maxLength={5000}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Nhập lý do từ chối…"
                disabled={acting}
                autoFocus
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" disabled={acting} onClick={() => { setRejectOpen(false); setRejectReason('') }}>Hủy</Button>
              <Button type="submit" variant="danger" busy={acting} disabled={!rejectReason.trim() || acting}>Xác nhận từ chối</Button>
            </div>
          </form>
        </Modal>
      )}
      <ImageLightbox attachment={preview} onClose={() => setPreview(null)}/>
    </div>
  )
}
