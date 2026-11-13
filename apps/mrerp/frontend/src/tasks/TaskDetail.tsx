import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { Goal, WorkTask } from '../types'
import { formatDateTime, localInputDate, matchesGoal } from './task-utils'

const FILE_TYPES = '.pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.csv,.zip,.docx,.xlsx,.pptx'

export function TaskDetail({ task, goals, onClose, onRefresh }: { task: WorkTask; goals: Goal[]; onClose: () => void; onRefresh: () => Promise<void> }) {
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
  return <section ref={panelRef} tabIndex={-1} className="task-detail" aria-labelledby="task-detail-title" aria-busy={busy} onKeyDown={event => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); if (editing) setEditing(false); else if (deleting) setDeleting(null); else onClose() } }}>
    <header><div><span className={`task-status task-status--${task.status}`}>{task.status_label}</span><h2 id="task-detail-title">{task.title}</h2><p>{task.assignee_name} · {task.team_name}{task.recurrence && ' · Việc lặp'}</p></div><button className="task-close" aria-label="Đóng chi tiết" disabled={busy} onClick={onClose}><AppIcon name="close"/></button></header>
    <div className="task-detail__body">
      <dl className="task-facts"><div><dt>Người giao</dt><dd>{task.creator_name}</dd></div><div><dt>Hạn hoàn thành</dt><dd>{formatDateTime(task.due_at)}</dd></div>{task.goal_title && <div><dt>Mục tiêu</dt><dd>{task.goal_title}</dd></div>}</dl>
      <div className="task-section-heading"><h3>Yêu cầu & kết quả cần đạt</h3>{task.can_edit && !editing && <button className="text-button" onClick={() => { setTitle(task.title); setDescription(task.description); setDueAt(localInputDate(new Date(task.due_at))); setGoal(task.goal ?? ''); setEditing(true) }}>Sửa nội dung</button>}</div>
      {editing ? <form className="task-edit" onSubmit={saveDefinition}><fieldset disabled={busy}><label>Tiêu đề<input autoFocus required maxLength={180} value={title} onChange={event => setTitle(event.target.value)}/></label><label>Yêu cầu<textarea maxLength={12000} value={description} onChange={event => setDescription(event.target.value)}/></label><label>Hạn hoàn thành<input required type="datetime-local" value={dueAt} onChange={event => { setDueAt(event.target.value); setGoal('') }}/></label><label>Mục tiêu liên kết<select value={goal} onChange={event => setGoal(event.target.value)}><option value="">Không liên kết</option>{goals.filter(item => allowedGoals.includes(item) || item.uuid === task.goal).map(item => <option key={item.uuid} value={item.uuid}>{item.title}</option>)}</select></label></fieldset><div className="task-actions"><button type="button" className="secondary-button" disabled={busy} onClick={() => setEditing(false)}>Bỏ thay đổi</button><button className="primary-button" disabled={busy || !title.trim()}>Lưu thay đổi</button></div></form> : <p className="task-description">{task.description || 'Chưa có yêu cầu bổ sung.'}</p>}
      {task.review_note && <div className="task-review-note"><strong>{task.status === 'rework' ? 'Yêu cầu làm lại' : 'Nhận xét của người duyệt'}</strong><p>{task.review_note}</p></div>}
      <section className="task-progress-control"><div><h3>Tiến độ</h3><output>{task.can_submit ? progress : task.progress}%</output></div>{task.can_submit ? <><input aria-label={`Tiến độ ${task.title}`} type="range" min={0} max={100} step={1} value={progress} disabled={busy} onChange={event => setProgress(Number(event.target.value))}/><div className="task-progress-actions"><small>Đạt 100% vẫn cần gửi để Leader xác nhận.</small>{progress !== task.progress && <button className="secondary-button" disabled={busy} onClick={() => void run(() => api.updateTask(task.uuid, { progress }), 'Đã lưu tiến độ.')}>Lưu tiến độ</button>}</div></> : <><div className="task-progress-track"><i style={{ width: `${task.progress}%` }}/></div><small>{task.status === 'pending_review' ? 'Đã gửi, đang chờ xác nhận.' : task.status === 'completed' ? 'Kết quả đã được xác nhận.' : 'Người thực hiện cập nhật tiến độ.'}</small></>}</section>
      <section className="task-attachments"><h3>File đính kèm <small>{task.attachments.length}/5</small></h3>{task.attachments.length ? <div className="task-files">{task.attachments.map(file => <div key={file.uuid} className="task-file"><a href={file.download_url}><AppIcon name="paperclip"/><span><strong>{file.original_name}</strong><small>{file.kind === 'brief' ? 'Yêu cầu' : 'Kết quả'} · {file.uploaded_by_name}</small></span></a>{file.can_delete && <button className="task-close" aria-label={`Xóa file ${file.original_name}`} disabled={busy} onClick={() => setDeleting(file.uuid)}><AppIcon name="trash" size={16}/></button>}{deleting === file.uuid && <div className="task-file-confirm"><p>Xóa file này khỏi việc đang xem?</p><button className="secondary-button" disabled={busy} onClick={() => setDeleting(null)}>Giữ lại</button><button className="secondary-button task-danger" disabled={busy} onClick={async () => { if (await run(() => api.deleteTaskAttachment(file.uuid), 'Đã xóa file.')) setDeleting(null) }}>Xóa file</button></div>}</div>)}</div> : <p className="task-hint">Chưa có file đính kèm.</p>}
        <div className="task-upload-actions">{task.can_add_brief && <label className="task-file-input"><AppIcon name="paperclip"/>Thêm file yêu cầu<input type="file" multiple accept={FILE_TYPES} disabled={busy || task.attachments.length >= 5} onChange={event => { void upload(event.target.files, 'brief'); event.target.value = '' }}/></label>}{task.can_add_evidence && <label className="task-file-input"><AppIcon name="paperclip"/>Thêm file kết quả<input type="file" multiple accept={FILE_TYPES} disabled={busy || task.attachments.length >= 5} onChange={event => { void upload(event.target.files, 'evidence'); event.target.value = '' }}/></label>}</div>{(task.can_add_brief || task.can_add_evidence) && <small>Tối đa 5 file, mỗi file 10 MB.</small>}
      </section>
      {task.can_review && <label className="task-review-field">Nhận xét<textarea aria-label="Nhận xét" aria-describedby="task-review-help" maxLength={4000} value={note} disabled={busy} onChange={event => setNote(event.target.value)} placeholder="Nêu rõ điều cần sửa nếu yêu cầu làm lại."/><small id="task-review-help">Bắt buộc khi yêu cầu làm lại.</small></label>}
      {error && <div className="alert alert--error" role="alert">{error}</div>}<p className="task-feedback" role="status">{message}</p>
    </div>
    {(task.can_submit || task.can_review) && <footer className="task-detail__footer">{task.can_submit && <><small>Lưu tiến độ, đính kèm kết quả rồi gửi xác nhận.</small><button className="primary-button" disabled={busy || editing} onClick={() => void run(async () => { if (progress !== task.progress) await api.updateTask(task.uuid, { progress }); await api.transitionTask(task.uuid, 'submit') }, 'Đã gửi xác nhận.')}>{busy ? 'Đang lưu…' : 'Gửi xác nhận'}</button></>}{task.can_review && <><button className="secondary-button" disabled={busy || editing || !note.trim()} onClick={() => void run(() => api.transitionTask(task.uuid, 'rework', note), 'Đã yêu cầu làm lại.')}>Yêu cầu làm lại</button><button className="primary-button" disabled={busy || editing} onClick={() => void run(() => api.transitionTask(task.uuid, 'accept', note), 'Đã xác nhận hoàn thành.')}>Xác nhận hoàn thành</button></>}</footer>}
  </section>
}
