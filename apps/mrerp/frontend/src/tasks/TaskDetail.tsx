import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { Goal, WorkTask as Task } from '../types'
import { formatDateTime, localInputDate, matchesGoal } from './task-utils'
import { cx } from '../ui/tw'
import { Badge, Button, buttonClass, control, Notice, surface } from '../ui/kit'
import { ProgressBar, taskTone } from './ui'

const FILE_TYPES = '.pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.csv,.zip,.docx,.xlsx,.pptx'

export function TaskDetail({ task, goals, onClose, onRefresh }: { task: Task; goals: Goal[]; onClose: () => void; onRefresh: () => Promise<void> }) {
  const panelRef = useRef<HTMLElement>(null)
  const [progress, setProgress] = useState(task.progress)
  const [note, setNote] = useState('')
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(task.title)
  const [description, setDescription] = useState(task.description)
  const [dueAt, setDueAt] = useState(localInputDate(new Date(task.due_at)))
  const [goal, setGoal] = useState(task.goal ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [deleting, setDeleting] = useState<string | null>(null)
  const allowedGoals = goals.filter(item => matchesGoal(item, task.team, dueAt))
  useEffect(() => { panelRef.current?.focus(); panelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' }) }, [])
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || busy) return
      if (editing) setEditing(false)
      else if (deleting) setDeleting(null)
      else onClose()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [busy, editing, deleting, onClose])

  async function run(action: () => Promise<unknown>, success: string) {
    if (busy) return false
    setBusy(true); setError(''); setMessage('')
    try { await action(); await onRefresh(); setMessage(success); return true }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Chưa thực hiện được. Hãy thử lại.'); return false }
    finally { setBusy(false) }
  }
  async function upload(files: FileList | null, kind: 'brief' | 'evidence') {
    if (!files?.length) return
    if (files.length + task.attachments.length > 5) { setError('Mỗi việc tối đa 5 file. Hãy bớt file trước khi tải lên.'); return }
    if (Array.from(files).some(file => file.size === 0 || file.size > 10 * 1024 * 1024)) { setError('Mỗi file cần có nội dung và không quá 10 MB.'); return }
    await run(() => api.uploadTaskAttachments(task.uuid, kind, Array.from(files)), 'Đã thêm file đính kèm.')
  }
  async function saveDefinition(event: React.FormEvent) {
    event.preventDefault()
    if (goal && goal !== task.goal && !allowedGoals.some(item => item.uuid === goal)) { setError('Mục tiêu không phù hợp với hạn hoàn thành. Hãy chọn lại.'); return }
    if (await run(() => api.updateTask(task.uuid, { title: title.trim(), description, due_at: new Date(dueAt).toISOString(), goal_uuid: goal || null }), 'Đã lưu thay đổi.')) setEditing(false)
  }
  const L = 'grid gap-1.5 text-[13px] font-medium text-ink'
  const sectionTitle = 'text-[13px] font-semibold text-ink'
  const fileInput = 'relative inline-flex h-8 cursor-pointer items-center gap-1.5 overflow-hidden rounded-ctl border border-line-2 bg-surface px-2.5 text-[13px] font-medium text-ink shadow-xs hover:bg-surface-2 focus-within:shadow-ring has-[input:disabled]:cursor-not-allowed has-[input:disabled]:opacity-50 [&>input]:absolute [&>input]:inset-0 [&>input]:size-full [&>input]:cursor-pointer [&>input]:opacity-0'
  return <section ref={panelRef} tabIndex={-1} className={cx('task-detail', surface, 'grid min-w-0 animate-slide-in overflow-hidden outline-none focus-visible:shadow-ring')} aria-labelledby="task-detail-title" aria-busy={busy} onKeyDown={event => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); if (editing) setEditing(false); else if (deleting) setDeleting(null); else onClose() } }}>
    <header className="flex items-start justify-between gap-3 border-b border-line bg-surface-2 px-5 py-4">
      <div className="grid min-w-0 gap-2"><Badge tone={taskTone[task.status] ?? 'neutral'}>{task.status_label}</Badge><h2 id="task-detail-title" className="text-[17px] leading-snug font-semibold [overflow-wrap:anywhere] text-ink">{task.title}</h2><p className="text-xs text-ink-3">{task.assignee_name} · {task.team_name}{task.recurrence && ' · Việc lặp'}</p></div>
      <button type="button" className={buttonClass('ghost', 'sm', true)} aria-label="Đóng chi tiết" disabled={busy} onClick={onClose}><AppIcon name="close" size={16}/></button>
    </header>
    <div className="grid min-w-0 gap-5 px-5 py-5">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-ctl border border-line bg-line max-sm:grid-cols-1">
        <div className="grid gap-0.5 bg-surface px-3 py-2.5"><dt className="text-[11px] font-medium text-ink-3">Người giao</dt><dd className="m-0 text-[13px] font-medium [overflow-wrap:anywhere] text-ink">{task.creator_name}</dd></div>
        <div className="grid gap-0.5 bg-surface px-3 py-2.5"><dt className="text-[11px] font-medium text-ink-3">Hạn hoàn thành</dt><dd className="m-0 text-[13px] font-medium text-ink tabular-nums">{formatDateTime(task.due_at)}</dd></div>
        {task.goal_title && <div className="col-span-full grid gap-0.5 bg-surface px-3 py-2.5"><dt className="text-[11px] font-medium text-ink-3">Mục tiêu</dt><dd className="m-0 text-[13px] font-medium [overflow-wrap:anywhere] text-ink">{task.goal_title}</dd></div>}
      </dl>
      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-3"><h3 className={sectionTitle}>Yêu cầu & kết quả cần đạt</h3>{task.can_edit && !editing && <Button size="xs" variant="ghost" icon="edit" onClick={() => { setTitle(task.title); setDescription(task.description); setDueAt(localInputDate(new Date(task.due_at))); setGoal(task.goal ?? ''); setEditing(true) }}>Sửa nội dung</Button>}</div>
        {editing ? <form className="grid animate-pop-in gap-3 rounded-ctl border border-line bg-surface-2 p-3.5" onSubmit={saveDefinition}><fieldset disabled={busy} className="grid gap-3"><label className={L}>Tiêu đề<input className={control} autoFocus required maxLength={180} value={title} onChange={event => setTitle(event.target.value)}/></label><label className={L}>Yêu cầu<textarea className={cx(control, 'h-auto min-h-24 resize-y py-2 leading-relaxed')} maxLength={12000} value={description} onChange={event => setDescription(event.target.value)}/></label><label className={L}>Hạn hoàn thành<input className={cx(control, 'tabular-nums')} required type="datetime-local" value={dueAt} onChange={event => { setDueAt(event.target.value); setGoal('') }}/></label><label className={L}>Mục tiêu liên kết<select className={cx(control, 'cursor-pointer')} value={goal} onChange={event => setGoal(event.target.value)}><option value="">Không liên kết</option>{goals.filter(item => allowedGoals.includes(item) || item.uuid === task.goal).map(item => <option key={item.uuid} value={item.uuid}>{item.title}</option>)}</select></label></fieldset><div className="flex flex-wrap justify-end gap-2"><Button size="sm" disabled={busy} onClick={() => setEditing(false)}>Bỏ thay đổi</Button><Button size="sm" type="submit" variant="primary" disabled={busy || !title.trim()}>Lưu thay đổi</Button></div></form>
          : <p className="text-[13px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-ink-2">{task.description || 'Chưa có yêu cầu bổ sung.'}</p>}
      </div>
      {task.review_note && <div className={cx('task-review-note grid gap-1 rounded-ctl border px-3.5 py-2.5 text-[13px]', task.status === 'rework' ? 'border-danger/20 bg-danger-transparent text-danger' : 'border-line bg-surface-2 text-ink')}><strong className="font-semibold">{task.status === 'rework' ? 'Yêu cầu làm lại' : 'Nhận xét của người duyệt'}</strong><p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-ink-2">{task.review_note}</p></div>}
      <section className="grid gap-2 rounded-ctl border border-line px-3.5 py-3">
        <div className="flex items-center justify-between gap-3"><h3 className={sectionTitle}>Tiến độ</h3><output className="text-lg leading-none font-semibold text-ink tabular-nums">{task.can_submit ? progress : task.progress}%</output></div>
        {task.can_submit ? <><input className="h-6 w-full cursor-pointer accent-primary" aria-label={`Tiến độ ${task.title}`} type="range" min={0} max={100} step={1} value={progress} disabled={busy} onChange={event => setProgress(Number(event.target.value))}/><div className="flex flex-wrap items-center justify-between gap-2"><small className="text-xs text-ink-3">Đạt 100% vẫn cần gửi để Leader xác nhận.</small>{progress !== task.progress && <Button size="sm" disabled={busy} onClick={() => void run(() => api.updateTask(task.uuid, { progress }), 'Đã lưu tiến độ.')}>Lưu tiến độ</Button>}</div></>
          : <><ProgressBar value={task.progress} className="h-2"/><small className="text-xs text-ink-3">{task.status === 'pending_review' ? 'Đã gửi, đang chờ xác nhận.' : task.status === 'completed' ? 'Kết quả đã được xác nhận.' : 'Người thực hiện cập nhật tiến độ.'}</small></>}
      </section>
      <section className="grid gap-2">
        <h3 className={cx(sectionTitle, 'flex items-center gap-2')}>File đính kèm <small className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-2 tabular-nums ring-1 ring-line ring-inset">{task.attachments.length}/5</small></h3>
        {task.attachments.length ? <div className="task-files grid overflow-hidden rounded-ctl border border-line">{task.attachments.map(file => <div key={file.uuid} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-line px-3 py-2 last:border-b-0">
          <a href={file.download_url} className="flex min-w-0 items-center gap-2.5 text-ink no-underline hover:[&_strong]:underline"><span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-ink-3 ring-1 ring-line ring-inset"><AppIcon name="paperclip" size={15}/></span><span className="grid min-w-0 gap-0.5"><strong className="truncate text-[13px] font-medium">{file.original_name}</strong><small className="truncate text-[11px] text-ink-3">{file.kind === 'brief' ? 'Yêu cầu' : 'Kết quả'} · {file.uploaded_by_name}</small></span></a>
          {file.can_delete && <button type="button" className={cx(buttonClass('ghost', 'xs', true), 'hover:enabled:text-danger')} aria-label={`Xóa file ${file.original_name}`} disabled={busy} onClick={() => setDeleting(file.uuid)}><AppIcon name="trash" size={15}/></button>}
          {deleting === file.uuid && <div className="col-span-full flex animate-pop-in flex-wrap items-center gap-2 rounded-ctl bg-danger-transparent px-3 py-2"><p className="min-w-0 flex-1 basis-40 text-[13px] text-danger">Xóa file này khỏi việc đang xem?</p><Button size="xs" disabled={busy} onClick={() => setDeleting(null)}>Giữ lại</Button><Button size="xs" variant="danger" disabled={busy} onClick={async () => { if (await run(() => api.deleteTaskAttachment(file.uuid), 'Đã xóa file.')) setDeleting(null) }}>Xóa file</Button></div>}
        </div>)}</div> : <p className="rounded-ctl border border-dashed border-line-2 px-3 py-3 text-center text-[13px] text-ink-3">Chưa có file đính kèm.</p>}
        {(task.can_add_brief || task.can_add_evidence) && <div className="flex flex-wrap items-center gap-2">{task.can_add_brief && <label className={fileInput}><AppIcon name="upload" size={15}/>Thêm file yêu cầu<input type="file" multiple accept={FILE_TYPES} disabled={busy || task.attachments.length >= 5} onChange={event => { void upload(event.target.files, 'brief'); event.target.value = '' }}/></label>}{task.can_add_evidence && <label className={fileInput}><AppIcon name="upload" size={15}/>Thêm file kết quả<input type="file" multiple accept={FILE_TYPES} disabled={busy || task.attachments.length >= 5} onChange={event => { void upload(event.target.files, 'evidence'); event.target.value = '' }}/></label>}<small className="text-xs text-ink-3">Tối đa 5 file, mỗi file 10 MB.</small></div>}
      </section>
      {task.can_review && <label className={L}>Nhận xét<textarea className={cx(control, 'h-auto min-h-24 resize-y py-2 leading-relaxed')} aria-label="Nhận xét" aria-describedby="task-review-help" maxLength={4000} value={note} disabled={busy} onChange={event => setNote(event.target.value)} placeholder="Nêu rõ điều cần sửa nếu yêu cầu làm lại."/><small id="task-review-help" className="text-xs font-normal text-ink-3">Bắt buộc khi yêu cầu làm lại.</small></label>}
      {error && <Notice>{error}</Notice>}<p className="task-feedback rounded-ctl border border-success/20 bg-success-transparent px-3.5 py-2.5 text-[13px] text-success empty:hidden" role="status">{message}</p>
    </div>
    {(task.can_submit || task.can_review) && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-2 px-5 py-3 max-sm:grid max-sm:grid-cols-1">{task.can_submit && <><small className="min-w-0 flex-1 basis-40 text-xs text-ink-3">Lưu tiến độ, đính kèm kết quả rồi gửi xác nhận.</small><Button variant="primary" icon="check" disabled={busy || editing} onClick={() => void run(async () => { if (progress !== task.progress) await api.updateTask(task.uuid, { progress }); await api.transitionTask(task.uuid, 'submit') }, 'Đã gửi xác nhận.')}>{busy ? 'Đang lưu…' : 'Gửi xác nhận'}</Button></>}{task.can_review && <><Button variant="danger-soft" disabled={busy || editing || !note.trim()} onClick={() => void run(() => api.transitionTask(task.uuid, 'rework', note), 'Đã yêu cầu làm lại.')}>Yêu cầu làm lại</Button><Button variant="primary" icon="check" disabled={busy || editing} onClick={() => void run(() => api.transitionTask(task.uuid, 'accept', note), 'Đã xác nhận hoàn thành.')}>Xác nhận hoàn thành</Button></>}</footer>}
  </section>
}
