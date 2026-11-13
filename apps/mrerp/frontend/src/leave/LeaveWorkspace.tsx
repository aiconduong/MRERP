import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, request } from '../api'
import type { LeaveRequest, Session } from '../types'
import { ActualAttendance } from './ActualAttendance'
import { UnifiedAttendance } from './UnifiedAttendance'
import { AppIcon } from '../components/AppIcon'
import { LeaveTimeField } from './LeaveTimeField'
import type { LeaveTimeRange } from './LeaveTimeField'
import './staff-leave.css'
import { RewardDialog } from '../rewards/RewardDialog'

type LeaveView = 'mine' | 'review' | 'actual' | 'team-board'
function formatDate(value: string) {
  return new Intl.DateTimeFormat('vi-VN').format(new Date(`${value}T00:00:00`))
}

function statusClass(status: LeaveRequest['status']) {
  if (status === 'approved') return 'status status--official'
  if (status === 'rejected') return 'status leave-status--rejected'
  return 'status status--probation'
}

export function LeaveWorkspace({ session, target }: { session: Session; target?: {uuid:string;revision:number}|null }) {
  const capabilities = useMemo(() => new Set(session.capabilities ?? []), [session.capabilities])
  const canReview = capabilities.has('leave_domain.review_team_leave_request') || capabilities.has('leave_domain.review_leader_leave_request')
  const canViewAttendance = capabilities.has('leave_domain.view_company_attendance')
  const canAdjustAttendance = capabilities.has('leave_domain.adjust_company_attendance')
  const canActual = canViewAttendance || capabilities.has('leave_domain.view_own_actual_attendance') || capabilities.has('leave_domain.view_team_actual_attendance')
  const canBoard = capabilities.has('leave_domain.view_team_attendance_board')
  const simpleStaff = canBoard && !canReview && !canViewAttendance && !canAdjustAttendance && !capabilities.has('leave_domain.publish_team_attendance_board') && !capabilities.has('leave_domain.view_team_actual_attendance') && !capabilities.has('leave_domain.view_company_attendance_board')
  const [view, setView] = useState<LeaveView>(canBoard ? 'team-board' : 'mine')
  const [requests, setRequests] = useState<LeaveRequest[]>([])
  const [form, setForm] = useState<LeaveTimeRange & { reason: string }>({ start_date: '', end_date: '', start_period: 'am', end_period: 'pm', reason: '' })
  const [timeError, setTimeError] = useState('')
  const [reviewing, setReviewing] = useState<{uuid:string;decision:'approved'|'rejected'} | null>(null)
  const [reviewNote, setReviewNote] = useState('')
  const [editing, setEditing] = useState<LeaveRequest | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [approvers, setApprovers] = useState<Awaited<ReturnType<typeof api.leaveApprovers>> | null>(null)
  const [approverUuid, setApproverUuid] = useState('')
  const [approverError, setApproverError] = useState('')
  const [targetOpen, setTargetOpen] = useState(false)
  const [targetRequest, setTargetRequest] = useState<LeaveRequest|null>(null)
  const [targetError, setTargetError] = useState('')
  const [targetRevision, setTargetRevision] = useState(0)
  useEffect(() => {
    if (!target) return
    let active = true
    setTargetOpen(true); setTargetRequest(null); setTargetError('')
    request<LeaveRequest>(`/api/v1/leave/requests/${target.uuid}/`)
      .then(value => { if(active) setTargetRequest(value) })
      .catch(reason => { if(active) setTargetError(reason instanceof Error ? reason.message : 'Không mở được đơn nghỉ.') })
    return () => { active = false }
  }, [target, targetRevision])

  const loadApprovers = useCallback(async () => {
    setApproverError('')
    try {
      const options = await api.leaveApprovers()
      setApprovers(options)
      setApproverUuid(current => options.approvers.some(item => item.uuid === current) ? current : options.default_approver_uuid ?? '')
    } catch (reason) {
      setApprovers(null); setApproverUuid('')
      setApproverError(reason instanceof Error ? reason.message : 'Không tải được người duyệt.')
    }
  }, [])
  useEffect(() => { void loadApprovers() }, [loadApprovers])

  const loadRequests = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setRequests((await api.leaveRequests()).results)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không tải được đơn nghỉ.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    api.leaveRequests()
      .then((response) => setRequests(response.results))
      .catch((reason) => setError(reason instanceof Error ? reason.message : 'Không tải được đơn nghỉ.'))
      .finally(() => setLoading(false))
  }, [])

  const ownRequests = requests.filter((item) => item.requester_code === session.employee_code)
  const reviewQueue = requests.filter((item) => item.can_review && item.status === 'pending')

  async function submitLeave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!form.start_date || !form.end_date) {
      setTimeError('Chọn thời gian nghỉ trước khi gửi đơn.')
      event.currentTarget.querySelector<HTMLButtonElement>('[data-leave-time-trigger]')?.focus()
      return
    }
    setBusy(true)
    setError('')
    try {
      if (editing) await api.updateLeave(editing.uuid, { ...form, approver_uuid: approverUuid, expected_version: editing.version })
      else await api.submitLeave({ ...form, approver_uuid: approverUuid })
      setForm({ start_date: '', end_date: '', start_period: 'am', end_period: 'pm', reason: '' })
      setEditing(null)
      await loadRequests()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không gửi được đơn nghỉ.')
    } finally {
      setBusy(false)
    }
  }

  function startEditing(item: LeaveRequest) {
    setTimeError('')
    setEditing(item)
    setApproverUuid(approvers?.approvers.some(person => person.uuid === item.approver_uuid) ? item.approver_uuid! : approvers?.default_approver_uuid ?? '')
    setForm({ start_date: item.start_date, end_date: item.end_date, start_period: item.start_period, end_period: item.end_period, reason: item.reason })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function cancelEditing() {
    setTimeError('')
    setEditing(null)
    setForm({ start_date: '', end_date: '', start_period: 'am', end_period: 'pm', reason: '' })
  }

  async function review(uuid: string, decision: 'approved' | 'rejected') {
    setBusy(true)
    setError('')
    try {
      await api.reviewLeave(uuid, decision, reviewNote)
      setReviewing(null); setReviewNote('')
      if (target?.uuid === uuid) setTargetRevision(value => value + 1)
      window.dispatchEvent(new Event('mrerp:notifications-changed'))
      await loadRequests()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không xử lý được ticket.')
    } finally {
      setBusy(false)
    }
  }

  function beginReview(uuid:string, decision:'approved'|'rejected') {setReviewing({uuid,decision});setReviewNote('')}
  const visibleRequests = view === 'review' ? reviewQueue : ownRequests

  return <section className={`leave-workspace ${simpleStaff ? 'staff-leave' : ''}`}>
    {targetOpen&&<RewardDialog title="Đơn xin nghỉ" busy={busy} onClose={()=>{setTargetOpen(false);setReviewing(null)}}>
      {targetError?<p role="alert">{targetError}<button onClick={()=>setTargetRevision(value=>value+1)}>Thử lại</button></p>:!targetRequest?<p role="status">Đang tải đơn nghỉ…</p>:<>
        <LeaveList title={targetRequest.requester_name||targetRequest.requester_code} requests={[targetRequest]} loading={false} busy={busy} onReview={beginReview} reviewMode />
        {reviewing&&<form onSubmit={event=>{event.preventDefault();void review(reviewing.uuid,reviewing.decision)}}><label>Ghi chú xử lý<textarea value={reviewNote} onChange={event=>setReviewNote(event.target.value)} maxLength={2000}/></label><button className="primary-button" disabled={busy}>Xác nhận {reviewing.decision==='approved'?'duyệt':'từ chối'}</button></form>}
        {error&&<p role="alert">{error}</p>}
      </>}
    </RewardDialog>}
    {!simpleStaff && view !== 'actual' && view !== 'team-board' && <div className="leave-hero">
      <div><p className="eyebrow">LEAVE & ATTENDANCE</p><h2>Xin nghỉ, duyệt,<br />cập nhật ngày công.</h2><p>Đơn gửi đến người duyệt đã chọn.</p></div>
      <div className="leave-hero__metric"><span>Đang chờ xử lý</span><strong>{canReview ? reviewQueue.length : ownRequests.filter((item) => item.status === 'pending').length}</strong><small>{canReview ? 'Đơn chờ bạn duyệt' : 'Đơn của bạn'}</small></div>
    </div>}

    {simpleStaff ? <nav className="staff-leave-gateway" aria-label="Nghỉ và công của tôi">
      <button aria-pressed={view==='mine'} className={view==='mine'?'selected':''} onClick={()=>setView('mine')}><AppIcon name="calendar"/>Đơn của tôi</button>
      <button aria-pressed={view==='team-board'} className={view==='team-board'?'selected':''} onClick={()=>setView('team-board')}><AppIcon name="documents"/>Bảng công</button>
    </nav> : <div className="leave-tabs-row">
      <div className="segmented-tabs" role="group" aria-label="Chế độ Nghỉ và Công">
        <button aria-pressed={view === 'mine'} className={view === 'mine' ? 'active' : ''} onClick={() => setView('mine')}>Đơn của tôi</button>
        {canReview && <button aria-pressed={view === 'review'} className={view === 'review' ? 'active' : ''} onClick={() => setView('review')}>Cần duyệt <b>{reviewQueue.length}</b></button>}
        {(canBoard||canActual)&&<button aria-pressed={view==='team-board'||view==='actual'} className={['team-board','actual'].includes(view)?'active':''} onClick={()=>setView(canBoard?'team-board':'actual')}>Bảng công</button>}
      </div>
      {view !== 'actual' && view !== 'team-board' && <span className="privacy-note">⌾ Quyền và Team được kiểm tra tại server</span>}
    </div>}

    {error && <div className="alert alert--error" role="alert">{error}</div>}
    {view === 'actual' && <ActualAttendance session={session} onOpenSource={()=>setView('team-board')} />}
    {view === 'team-board' && <UnifiedAttendance session={session}/>}

    {view === 'mine' && <div className="leave-layout">
      <form className="panel leave-form" onSubmit={submitLeave}>
        <div className="panel-head"><h3>{editing ? 'Sửa đơn đang chờ' : 'Xin nghỉ'}</h3></div>
        <div className="leave-form__body">
          <LeaveTimeField key={editing?.uuid ?? 'new-request'} value={{ start_date: form.start_date, end_date: form.end_date, start_period: form.start_period, end_period: form.end_period }} disabled={busy} error={timeError} onChange={time => { setForm(current => ({ ...current, ...time })); setTimeError('') }} />
          <label>Lý do<textarea aria-label="Lý do nghỉ" required maxLength={2000} placeholder="Mô tả ngắn gọn lý do xin nghỉ…" value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></label>
          <label>Người duyệt<select required value={approverUuid} disabled={busy || !approvers?.approvers.length} onChange={event => setApproverUuid(event.target.value)}>
            {!approverUuid && <option value="">{approvers ? 'Chưa có người duyệt' : approverError ? 'Không tải được người duyệt' : 'Đang tải…'}</option>}
            {approvers?.approvers.map(person => <option key={person.uuid} value={person.uuid}>{person.display_name || person.employee_code} · {approvers.route === 'ceo' ? 'CEO' : 'Leader'}</option>)}
          </select></label>
          {approverError && <p className="form-note" role="alert">{approverError} <button type="button" className="secondary-button compact" onClick={() => void loadApprovers()}>Thử lại</button></p>}
          {approvers && !approvers.approvers.length && <p className="form-note">Liên hệ HR để cấu hình người duyệt.</p>}
          <div className="leave-form__actions">{editing && <button type="button" className="secondary-button" disabled={busy} onClick={cancelEditing}>Hủy sửa</button>}<button className="primary-button" disabled={busy || !approverUuid}>{busy ? 'Đang lưu…' : editing ? 'Lưu thay đổi' : 'Gửi đơn xin nghỉ'}</button></div>
        </div>
      </form>
      <LeaveList title="Lịch sử đơn của tôi" requests={visibleRequests} loading={loading} busy={busy} onReview={beginReview} onEdit={startEditing} />
    </div>}

    {view === 'review' && <LeaveList title="Ticket cần bạn xử lý" requests={visibleRequests} loading={loading} busy={busy} onReview={beginReview} reviewMode />}

    {reviewing && <form className="panel attendance-adjustment" onSubmit={e=>{e.preventDefault();void review(reviewing.uuid,reviewing.decision)}}><strong>{reviewing.decision==='approved'?'Duyệt đơn nghỉ':'Từ chối đơn nghỉ'}</strong><label className="adjustment-reason">Ghi chú {reviewing.decision==='rejected'?'(bắt buộc)':'(tùy chọn)'}<textarea aria-label="Ghi chú duyệt nghỉ" required={reviewing.decision==='rejected'} maxLength={2000} value={reviewNote} onChange={e=>setReviewNote(e.target.value)}/></label><button type="button" className="secondary-button" onClick={()=>setReviewing(null)}>Hủy</button><button className="primary-button" disabled={busy}>Xác nhận xử lý</button></form>}
  </section>
}

function LeaveList({ title, requests, loading, busy, onReview, onEdit, reviewMode = false }: { title: string; requests: LeaveRequest[]; loading: boolean; busy: boolean; onReview: (uuid: string, decision: 'approved' | 'rejected') => void; onEdit?: (item: LeaveRequest) => void; reviewMode?: boolean }) {
  return <section className="panel leave-list-panel">
    <div className="panel-head"><div><p className="eyebrow">{reviewMode ? 'APPROVAL QUEUE' : 'REQUEST HISTORY'}</p><h3>{title}</h3></div><span className="count-pill">{requests.length}</span></div>
    {loading ? <div className="empty-state">Đang tải đơn nghỉ…</div> : requests.length === 0 ? <div className="empty-state"><strong>Chưa có đơn nghỉ</strong><p>{reviewMode ? 'Không có đơn nào đang chờ bạn xử lý.' : 'Đơn mới sẽ xuất hiện tại đây.'}</p></div> : <div className="leave-ticket-list">{requests.map((item) => <article className="leave-ticket" key={item.uuid}>
      <div className="leave-ticket__date"><small>{item.start_period==='am'?'Sáng':'Chiều'} → {item.end_period==='am'?'Sáng':'Chiều'}</small><strong>{formatDate(item.start_date)}</strong>{item.start_date !== item.end_date && <span>→ {formatDate(item.end_date)}</span>}</div>
      <div className="leave-ticket__body"><div><strong>{reviewMode ? item.requester_name || item.requester_code : item.reason}</strong><span className={statusClass(item.status)}>{item.status_label}</span></div>{reviewMode && <p>{item.reason}</p>}<small>{item.review_note && `Ghi chú xử lý: ${item.review_note} · `}{item.team_name ?? 'Chưa vào Team'} · Gửi {formatDate(item.created_at.slice(0, 10))}</small></div>
      <div className="leave-ticket__actions">{!reviewMode && item.can_edit && onEdit && <button className="secondary-button compact" disabled={busy} onClick={() => onEdit(item)}>Sửa đơn</button>}{reviewMode && item.can_review && <><button className="secondary-button compact" disabled={busy} onClick={() => onReview(item.uuid, 'rejected')}>Từ chối</button><button className="primary-button compact" disabled={busy} onClick={() => onReview(item.uuid, 'approved')}>Duyệt</button></>}</div>
    </article>)}</div>}
  </section>
}
