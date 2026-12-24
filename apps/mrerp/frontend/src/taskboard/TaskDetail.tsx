import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import { toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText, tb, uploadAll } from './api'
import { CalIcon } from '../calendar/icons'
import { Avatar, EmojiIcon, ImageViewer, INP, PRIORITY_ICONS, STATUSES, SECTION, Svg, fileIcon, formatDue, formatFileSize, parseDate, parseSchema, priorityInfo, statusInfo, timeAgo, useConfirm, useEscapeLayer, vnIncludes } from './shared'
import { StepProgress, Steps, withStep, type StepChange } from './steps'
import { TaskModal, type PickedAssignee, type TaskForm } from './TaskModal'
import type { TbPerson, TbTask, TbTaskDetail } from './types'

const nullable = (value: string) => value ? value : null

/** Payload for PUT tasks/<id>/: only the editable fields (work.mrecom sent the whole row). */
export function taskBody(task: TbTask, patch: Partial<TaskForm> = {}) {
  return {
    title: patch.title ?? task.title,
    description: patch.description !== undefined ? nullable(patch.description) : task.description ?? null,
    priority: patch.priority ?? task.priority,
    due_date: patch.due_date !== undefined ? nullable(patch.due_date) : task.due_date ?? null,
    status: patch.status ?? task.status,
    group_id: patch.group_id !== undefined ? nullable(patch.group_id) : task.group_id ?? null,
    type_id: patch.type_id !== undefined ? nullable(patch.type_id) : task.type_id ?? null,
    custom_fields: patch.custom_fields ?? (task.custom_fields as Record<string, unknown>) ?? {},
  }
}

function Section({ title, action, children, className }: { title: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={cx('border-b border-line px-5 py-3', className)}>
    <div className="mb-2 flex items-center justify-between gap-2"><h3 className={SECTION}>{title}</h3>{action}</div>
    {children}
  </section>
}

/** Side panel with the full task (work.mrecom TaskDetail): status, approval, assignees, files, comments with @mention. */
export function TaskDetail({ taskId, people, currentUserId, currentUserName, isAdmin, onClose, onUpdate, onDelete }: {
  taskId: string
  people: TbPerson[]
  currentUserId: string
  currentUserName: string
  isAdmin: boolean
  onClose: () => void
  onUpdate: (task: TbTaskDetail) => void
  onDelete: (id: string) => void
}) {
  const [task, setTask] = useState<TbTaskDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [imgPopup, setImgPopup] = useState<string | null>(null)
  const [comment, setComment] = useState('')
  const [commenting, setCommenting] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [editMode, setEditMode] = useState(false)
  const [assigneeSearch, setAssigneeSearch] = useState('')
  const [rejectNote, setRejectNote] = useState('')
  const [showReject, setShowReject] = useState(false)
  const [approving, setApproving] = useState(false)
  const [mentionQuery, setMentionQuery] = useState<string | null>(null)
  const [mentionAnchor, setMentionAnchor] = useState(0)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const commentRef = useRef<HTMLTextAreaElement | null>(null)
  const submitting = useRef(false)
  // Steps are saved one after another; the answer shown is the last one's, so quick ticks never flicker back.
  const stepQueue = useRef(Promise.resolve())
  const stepsWaiting = useRef(0)
  const [confirm, confirmDialog] = useConfirm()

  const load = useCallback(async () => {
    try { setTask(await tb.task(taskId)) } catch (reason) { toast(errorText(reason, 'Không thể tải task'), 'danger') }
    setLoading(false)
  }, [taskId])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])
  useEscapeLayer(onClose)

  const apply = (next: TbTaskDetail | undefined) => { if (next) { setTask(next); onUpdate(next) } else void load() }

  function saveStep(change: StepChange) {
    if (!task) return
    setTask({ ...task, steps: withStep(task.steps ?? [], change) })
    stepsWaiting.current++
    stepQueue.current = stepQueue.current.then(async () => {
      try {
        const next = await tb.saveStep(task.id, change)
        if (--stepsWaiting.current === 0) apply(next)
      } catch (reason) { stepsWaiting.current--; toast(errorText(reason, 'Chưa lưu được bước'), 'danger'); await load() }
    })
  }
  async function updateStatus(status: string) {
    if (!task || status === task.status) return
    if (!await confirm(`Đổi trạng thái sang "${statusInfo(status).label}"?`)) return
    try {
      const next = await tb.updateTask(task.id, taskBody(task, { status }))
      apply(next)
      if (next?.status === 'review' && status === 'done') toast('Task chuyển sang Chờ duyệt — Owner nhóm sẽ xác nhận', 'info')
    } catch (reason) { toast(errorText(reason), 'danger') }
  }
  async function approve() {
    if (!task) return
    setApproving(true)
    try { apply(await tb.approve(task.id)); toast('Đã duyệt hoàn thành') } catch (reason) { toast(errorText(reason, 'Lỗi'), 'danger') }
    finally { setApproving(false) }
  }
  async function reject() {
    if (!task) return
    setApproving(true)
    try { apply(await tb.reject(task.id, rejectNote)); setShowReject(false); setRejectNote(''); toast('Đã từ chối, task chuyển về Đang làm') }
    catch (reason) { toast(errorText(reason, 'Lỗi'), 'danger') }
    finally { setApproving(false) }
  }
  async function toggleSubscribe() {
    if (!task) return
    try {
      if (task.is_subscribed) { await tb.unsubscribe(task.id); setTask({ ...task, is_subscribed: false }); toast('Đã bỏ theo dõi task', 'info') }
      else { await tb.subscribe(task.id); setTask({ ...task, is_subscribed: true }); toast('Đang theo dõi task') }
    } catch (reason) { toast(errorText(reason), 'danger') }
  }
  async function submitComment() {
    if (!task || !comment.trim() || submitting.current) return
    submitting.current = true; setCommenting(true); setMentionQuery(null)
    try {
      const created = await tb.comment(task.id, comment.trim())
      setTask((t) => t && ({ ...t, comments: [...(t.comments || []), created], comment_count: (t.comment_count || 0) + 1 }))
      setComment('')
    } catch (reason) { toast(errorText(reason), 'danger') }
    setCommenting(false); submitting.current = false
  }
  function onCommentChange(value: string, cursor: number) {
    setComment(value)
    const match = value.slice(0, cursor).match(/@([^\s@]*)$/)
    if (match) { setMentionQuery(match[1]); setMentionAnchor(match.index ?? 0) } else setMentionQuery(null)
  }
  function selectMention(person: TbPerson) {
    const token = person.username ? person.username : (person.full_name || '').replace(/\s+/g, '')
    const before = comment.slice(0, mentionAnchor)
    const after = comment.slice(mentionAnchor + 1 + (mentionQuery?.length ?? 0))
    setComment(`${before}@${token} ${after}`)
    setMentionQuery(null)
    window.setTimeout(() => { const pos = before.length + token.length + 2; commentRef.current?.focus(); commentRef.current?.setSelectionRange(pos, pos) }, 0)
  }
  const mentions = mentionQuery !== null ? people.filter((p) => !mentionQuery || vnIncludes(p.full_name, mentionQuery) || vnIncludes(p.username, mentionQuery)).slice(0, 7) : []
  const renderMentions = (content: string) => content.split(/(@\S+)/g).map((part, i) => /^@\S+$/.test(part) ? <span key={i} className="rounded bg-primary-transparent px-0.5 font-medium text-primary">{part}</span> : part)

  async function upload(file: File | undefined) {
    if (!task || !file) return
    setUploading(true)
    try {
      const created = await tb.upload(task.id, file)
      setTask((t) => t && ({ ...t, attachments: [created, ...(t.attachments || [])], attachment_count: (t.attachment_count || 0) + 1 }))
      toast('Đã đính kèm file')
    } catch (reason) { toast(errorText(reason, 'Lỗi upload'), 'danger') }
    setUploading(false)
  }
  async function deleteAttachment(id: string) {
    if (!task || !await confirm('Xóa tệp đính kèm này?', { danger: true, confirmLabel: 'Xóa' })) return
    try { await tb.deleteAttachment(task.id, id); setTask((t) => t && ({ ...t, attachments: (t.attachments || []).filter((a) => a.id !== id), attachment_count: Math.max(0, (t.attachment_count || 1) - 1) })) }
    catch (reason) { toast(errorText(reason), 'danger') }
  }
  async function addAssignee(person: TbPerson) {
    if (!task) return
    try { apply(await tb.addAssignee(task.id, person.id)); setAssigneeSearch('') } catch (reason) { toast(errorText(reason, 'Lỗi thêm thành viên'), 'danger') }
  }
  async function removeAssignee(userId: string) {
    if (!task || !await confirm('Gỡ thành viên này?', { danger: true, confirmLabel: 'Gỡ' })) return
    try { apply(await tb.removeAssignee(task.id, userId)) } catch (reason) { toast(errorText(reason), 'danger') }
  }
  async function remove() {
    if (!task || !await confirm('Xóa task này?', { danger: true, confirmLabel: 'Xóa' })) return
    try { await tb.deleteTask(task.id); onDelete(task.id); onClose() } catch (reason) { toast(errorText(reason, 'Lỗi xóa'), 'danger') }
  }
  async function saveEdit(form: TaskForm, assignees: PickedAssignee[], id?: string) {
    if (!task || !id) return
    const next = await tb.updateTask(id, { ...taskBody(task, form), attachments_add: form.attachments_add })
    const failed = await uploadAll(id, form.files ?? [])
    if (failed.length) toast(`Chưa tải được: ${failed.join(', ')}`, 'danger')
    const current = (task.assignees || []).map((a) => a.user_id)
    const desired = assignees.map((a) => a.user_id)
    for (const uid of desired.filter((u) => !current.includes(u))) await tb.addAssignee(id, uid)
    for (const uid of current.filter((u) => !desired.includes(u) && u !== task.created_by)) await tb.removeAssignee(id, uid)
    await load()
    if (next) onUpdate(next)
  }

  const shell = (body: ReactNode) => <div className="tw fixed inset-0 z-[70] flex items-stretch justify-end bg-black/40" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <aside aria-label="Chi tiết task" className="flex h-dvh w-full max-w-lg animate-pop-in flex-col overflow-hidden bg-surface shadow-pop">{body}</aside>
    {confirmDialog}
  </div>

  if (loading) return shell(<div className="grid flex-1 place-items-center"><span className="size-8 animate-spin rounded-full border-4 border-primary border-t-transparent"/></div>)
  if (!task) return shell(<div className="grid flex-1 place-items-center gap-3 p-8 text-center text-sm text-ink-3"><p>Không thể tải task</p><button type="button" className="cursor-pointer text-primary" onClick={onClose}>Đóng</button></div>)

  const isCreator = task.created_by === currentUserId
  const canManage = isCreator || isAdmin
  const works = canManage || !!task.assignees?.some((a) => a.user_id === currentUserId)
  const steps = task.steps ?? []
  const canApprove = task.status === 'review' && (isAdmin || task.group_my_role === 'owner')
  const pri = priorityInfo(task.priority)
  const st = statusInfo(task.status)
  const due = formatDue(task.due_date, task.status, task.completed_at)
  const schema = parseSchema(task.type_fields_schema)
  const custom = (task.custom_fields || {}) as Record<string, unknown>
  const shownFields = schema.filter((field) => { const v = custom[field.key]; return v !== undefined && v !== null && v !== '' && !(field.type === 'checkbox' && !v) })
  const matches = people.filter((p) => assigneeSearch && (vnIncludes(p.full_name, assigneeSearch) || vnIncludes(p.username, assigneeSearch))).filter((p) => !task.assignees?.some((a) => a.user_id === p.id)).slice(0, 7)
  const iconBtn = 'grid size-8 cursor-pointer place-items-center rounded-lg text-ink-3 transition'

  return <>
    {shell(<>
      <header className="flex shrink-0 items-start gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-center gap-2">
            <span className={cx('text-xs font-bold', pri.color)}>{PRIORITY_ICONS[task.priority]} {pri.label}</span>
            <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', st.badge)}><span className={cx('mr-1 inline-block size-1.5 rounded-full', st.dot)}/>{st.label}</span>
          </div>
          <h2 className="text-base leading-snug font-semibold [overflow-wrap:anywhere] text-ink">{task.title}</h2>
          <p className="mt-1 text-xs text-ink-3">Tạo bởi {task.creator_name || task.creator_username} · {timeAgo(task.created_at)}</p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button type="button" onClick={toggleSubscribe} aria-pressed={!!task.is_subscribed} title={task.is_subscribed ? 'Đang theo dõi – nhấn để bỏ' : 'Theo dõi task'} aria-label={task.is_subscribed ? 'Bỏ theo dõi' : 'Theo dõi'}
            className={cx(iconBtn, task.is_subscribed ? 'bg-warning-transparent text-warning' : 'hover:bg-warning-transparent hover:text-warning')}>{Svg.bell(!!task.is_subscribed)}</button>
          {canManage && <>
            <button type="button" title="Chỉnh sửa" aria-label="Chỉnh sửa" onClick={() => setEditMode(true)} className={cx(iconBtn, 'hover:bg-primary-transparent hover:text-primary')}><AppIcon name="edit" size={16}/></button>
            <button type="button" title="Xóa" aria-label="Xóa task" onClick={remove} className={cx(iconBtn, 'hover:bg-danger-transparent hover:text-danger')}><AppIcon name="trash" size={16}/></button>
          </>}
          <button type="button" aria-label="Đóng" onClick={onClose} className={cx(iconBtn, 'hover:bg-surface-2 hover:text-ink')}><AppIcon name="close" size={18}/></button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <Section title="Trạng thái">
          <div className="flex flex-wrap gap-2">{STATUSES.map((s) => <button key={s.key} type="button" aria-pressed={task.status === s.key} onClick={() => void updateStatus(s.key)}
            className={cx('inline-flex cursor-pointer items-center rounded-lg border px-3 py-1.5 text-xs font-medium transition', task.status === s.key ? cx(s.badge, s.ring, 'border-2') : 'border-transparent bg-surface-2 text-ink-3 hover:text-ink-2')}>
            <span className={cx('mr-1.5 inline-block size-1.5 rounded-full', s.dot)}/>{s.label}</button>)}</div>
        </Section>

        {canApprove && <section className="border-b border-warning/20 bg-warning-transparent px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-warning/15 text-lg">🔔</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-warning">Task đang chờ duyệt hoàn thành</p>
              <p className="mt-0.5 text-xs text-warning/90">{task.group_name && <span className="font-medium"><EmojiIcon value={task.group_icon} size={13}/> {task.group_name} · </span>}Với tư cách Owner, bạn cần xem xét và duyệt hoặc từ chối.</p>
              {!showReject ? <div className="mt-3 flex gap-2">
                <button type="button" onClick={approve} disabled={approving} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-success px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-success-hover disabled:opacity-60">{approving ? <span className="size-3 animate-spin rounded-full border-2 border-white border-t-transparent"/> : '✅'} Duyệt hoàn thành</button>
                <button type="button" onClick={() => setShowReject(true)} disabled={approving} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-warning/40 bg-surface px-4 py-2 text-xs font-semibold text-warning hover:bg-warning-transparent">↩ Từ chối</button>
              </div> : <div className="mt-3 grid gap-2">
                <textarea rows={2} autoFocus value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} placeholder="Lý do từ chối (tuỳ chọn)..." className={cx(INP, 'resize-none text-xs')}/>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setShowReject(false)} className="flex-1 cursor-pointer rounded-lg border border-line-2 bg-surface py-1.5 text-xs text-ink-2 hover:bg-surface-2">Hủy</button>
                  <button type="button" onClick={reject} disabled={approving} className="flex-1 cursor-pointer rounded-lg bg-warning py-1.5 text-xs font-semibold text-white hover:bg-warning-hover disabled:opacity-60">{approving ? 'Đang xử lý...' : 'Xác nhận từ chối'}</button>
                </div>
              </div>}
            </div>
          </div>
        </section>}

        <div className="grid grid-cols-2 gap-3 border-b border-line px-5 py-3 text-sm">
          {task.due_date && <div><p className="mb-0.5 text-xs text-ink-3">Hạn chót</p><p className={cx('font-medium', due?.color || 'text-ink')}>📅 {parseDate(task.due_date).toLocaleDateString('vi-VN')}{due && <span className="ml-1 text-xs">({due.label})</span>}</p></div>}
          <div><p className="mb-0.5 text-xs text-ink-3">Cập nhật</p><p className="font-medium text-ink">{timeAgo(task.updated_at || task.created_at)}</p></div>
          {task.group_name && <div><p className="mb-0.5 text-xs text-ink-3">Nhóm tác vụ</p><p className="truncate font-medium text-ink"><EmojiIcon value={task.group_icon} size={14}/> {task.group_name}</p></div>}
          {task.type_name && <div><p className="mb-0.5 text-xs text-ink-3">Phân loại</p><p className="truncate font-medium" style={{ color: task.type_color || undefined }}><EmojiIcon value={task.type_icon} size={14} fallback="📌"/> {task.type_name}</p></div>}
        </div>

        {(works || steps.length > 0) && <Section title="Các bước">
          <StepProgress steps={steps} className="mb-1.5"/>
          <Steps steps={steps} edit={works} tick={works} onSave={saveStep} className=""/>
        </Section>}

        {task.description && <Section title="Mô tả"><p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-ink">{task.description}</p></Section>}

        {shownFields.length > 0 && <Section title={<>Thông tin bổ sung{task.type_name && <span className="ml-1 font-normal normal-case">· <EmojiIcon value={task.type_icon} size={12} fallback="📌"/> {task.type_name}</span>}</>}>
          <dl className="grid gap-2">{shownFields.map((field) => {
            const value = custom[field.key]
            const display = field.type === 'checkbox' ? 'Có' : field.type === 'date' ? parseDate(String(value)).toLocaleDateString('vi-VN') : String(value)
            return <div key={field.key} className="flex items-start gap-2 text-sm">
              <dt className="min-w-[100px] shrink-0 pt-0.5 text-xs text-ink-3">{field.label}</dt>
              <dd className="text-xs font-medium [overflow-wrap:anywhere] text-ink">{field.type === 'url' ? <a href={String(value)} target="_blank" rel="noreferrer" className="text-primary hover:underline">{String(value)}</a> : display}</dd>
            </div>
          })}</dl>
        </Section>}

        <Section title={`Người thực hiện (${task.assignees?.length || 0})`}>
          <div className="mb-3 grid gap-2">{task.assignees?.map((a) => <div key={a.user_id} className="group flex items-center gap-2.5">
            <Avatar name={a.full_name || a.username} seed={a.user_id} size={24}/>
            <div className="min-w-0 flex-1"><p className="text-sm font-medium text-ink">{a.full_name || a.username}</p>{a.position && <p className="text-xs text-ink-3">{a.position}</p>}</div>
            {canManage && a.user_id !== task.created_by && <button type="button" aria-label={`Gỡ ${a.full_name || a.username}`} onClick={() => removeAssignee(a.user_id)} className="cursor-pointer p-1 text-ink-3 opacity-0 transition group-hover:opacity-100 hover:text-danger focus-visible:opacity-100">✕</button>}
          </div>)}</div>
          {canManage && <div className="relative">
            <input aria-label="Thêm thành viên" placeholder="+ Thêm thành viên..." value={assigneeSearch} onChange={(e) => setAssigneeSearch(e.target.value)} className={cx(INP, 'border-dashed! py-1.5')}/>
            {matches.length > 0 && <div className="absolute top-full right-0 left-0 z-20 mt-1 max-h-40 overflow-y-auto rounded-lg border border-line bg-surface shadow-pop">
              {matches.map((p) => <button key={p.id} type="button" onClick={() => void addAssignee(p)} className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left hover:bg-surface-2">
                <Avatar name={p.full_name} seed={p.id} size={24}/><span><span className="block text-sm font-medium text-ink">{p.full_name}</span><span className="block text-xs text-ink-3">{p.position || p.department_name}</span></span>
              </button>)}
            </div>}
          </div>}
        </Section>

        <Section title={`Tài liệu đính kèm (${task.attachments?.length || 0})`} action={<button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary disabled:opacity-60">{uploading ? <span className="size-3 animate-spin rounded-full border-2 border-primary border-t-transparent"/> : '+'} Đính kèm</button>}>
          <input ref={fileRef} type="file" className="hidden" aria-label="Chọn tệp đính kèm" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = '' }}/>
          {(task.attachments?.length ?? 0) > 0 && <div className="grid gap-1.5">{task.attachments!.map((att) => {
            const image = String(att.mime_type || '').startsWith('image/')
            return <div key={att.id} className="group flex items-center gap-2.5 rounded-lg bg-surface-2 p-2">
              {image ? <img src={att.url} alt="" loading="lazy" onClick={() => setImgPopup(att.url)} className="size-9 shrink-0 cursor-zoom-in rounded-md border border-line object-cover"/> : <span className="grid w-6 shrink-0 place-items-center text-lg text-primary">{att.kind === 'link' ? <CalIcon name="link" size={18}/> : att.kind === 'doc' ? <CalIcon name="file" size={18}/> : fileIcon(att.mime_type)}</span>}
              <a href={att.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1" onClick={(e) => { if (image) { e.preventDefault(); setImgPopup(att.url) } }}>
                <p className="truncate text-xs font-medium text-ink">{att.original_name}</p><p className="text-xs text-ink-3">{formatFileSize(att.file_size)}</p>
              </a>
              {canManage && <button type="button" aria-label={`Xóa ${att.original_name}`} onClick={() => void deleteAttachment(att.id)} className="cursor-pointer p-1 text-ink-3 opacity-0 transition group-hover:opacity-100 hover:text-danger focus-visible:opacity-100">✕</button>}
            </div>
          })}</div>}
        </Section>

        <section className="px-5 py-3">
          <h3 className={cx(SECTION, 'mb-3')}>Bình luận ({task.comments?.length || 0})</h3>
          <div className="mb-4 grid gap-3">{task.comments?.map((c) => <div key={c.id} className="flex gap-2.5">
            <Avatar name={c.full_name || c.username} seed={c.user_id} size={24}/>
            <div className="min-w-0 flex-1">
              <div className="rounded-lg bg-surface-2 px-3 py-2"><p className="mb-0.5 text-xs font-semibold text-ink">{c.full_name || c.username}</p><p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-ink">{renderMentions(c.content)}</p></div>
              <p className="mt-1 ml-1 text-xs text-ink-3">{timeAgo(c.created_at)}</p>
            </div>
          </div>)}</div>
          <div className="flex items-end gap-2">
            <Avatar name={currentUserName} seed={currentUserId} size={24}/>
            <div className="relative flex-1">
              {mentions.length > 0 && <div className="absolute bottom-full left-0 z-50 mb-1.5 w-64 overflow-hidden rounded-lg border border-line bg-surface shadow-pop">
                <div className="border-b border-line px-3 py-1.5 text-[10px] font-semibold tracking-wide text-ink-3 uppercase">Tag người dùng</div>
                {mentions.map((p) => <button key={p.id} type="button" onMouseDown={(e) => { e.preventDefault(); selectMention(p) }} className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left hover:bg-primary-transparent">
                  <Avatar name={p.full_name} seed={p.id} size={22}/><span className="min-w-0"><span className="block truncate text-sm font-medium text-ink">{p.full_name}</span>{p.username && <span className="block text-xs text-ink-3">@{p.username}</span>}</span>
                </button>)}
              </div>}
              <div className="rounded-lg border border-line-2 bg-surface-2 px-3 py-2 focus-within:border-primary">
                <textarea ref={commentRef} rows={1} value={comment} aria-label="Viết bình luận" placeholder="Viết bình luận... dùng @ để tag người dùng" className="w-full resize-none border-0! bg-transparent text-sm text-ink outline-none! placeholder:text-ink-3"
                  onChange={(e) => onCommentChange(e.target.value, e.target.selectionStart)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') { if (mentionQuery !== null) { e.stopPropagation(); setMentionQuery(null) } return }
                    if (mentions.length > 0 && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); selectMention(mentions[0]); return }
                    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submitComment() }
                  }}/>
              </div>
            </div>
            <button type="button" aria-label="Gửi bình luận" onClick={() => void submitComment()} disabled={!comment.trim() || commenting} className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg bg-primary text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50">
              {commenting ? <span className="size-4 animate-spin rounded-full border-2 border-white border-t-transparent"/> : Svg.send}
            </button>
          </div>
        </section>
      </div>
    </>)}
    <ImageViewer src={imgPopup} onClose={() => setImgPopup(null)}/>
    {editMode && <TaskModal task={task} people={people} currentUserId={currentUserId} onSave={saveEdit} onClose={() => setEditMode(false)}/>}
  </>
}
