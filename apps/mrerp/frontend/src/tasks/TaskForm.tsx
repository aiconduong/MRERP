import { useRef, useState, useEffect } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { Goal, Session, TaskOptions } from '../types'
import { localInputDate, matchesGoal } from './task-utils'

export type CreationMode = 'task' | 'goal' | 'recurrence'

export function TaskForm({ mode, session, options, goals, onClose, onCreated }: {
  mode: CreationMode; session: Session; options: TaskOptions; goals: Goal[]; onClose: () => void; onCreated: () => Promise<void>
}) {
  const titleRef = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [assignee, setAssignee] = useState(options.assignees.find(person => person.uuid !== session.employee_uuid)?.uuid ?? options.assignees[0]?.uuid ?? '')
  const [goal, setGoal] = useState('')
  const [dueAt, setDueAt] = useState(() => localInputDate(new Date(Date.now() + 86400000)))
  const [scope, setScope] = useState<'team' | 'company'>(options.teams.length ? 'team' : 'company')
  const [team, setTeam] = useState(options.teams[0]?.uuid ?? '')
  const [period, setPeriod] = useState<'day' | 'week' | 'month' | 'quarter'>('week')
  const [startsOn, setStartsOn] = useState(() => localInputDate(new Date()).slice(0, 10))
  const [endsOn, setEndsOn] = useState(() => localInputDate(new Date(Date.now() + 7 * 86400000)).slice(0, 10))
  const [frequency, setFrequency] = useState<'daily' | 'weekly' | 'monthly'>('weekly')
  const [interval, setInterval] = useState(1)
  const [deadlineHours, setDeadlineHours] = useState(24)
  const [endDate, setEndDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const heading = mode === 'task' ? 'Giao việc mới' : mode === 'goal' ? 'Thiết lập mục tiêu' : 'Tạo lịch lặp'
  const assigneeTeam = options.assignees.find(person => person.uuid === assignee)?.team ?? null
  const recurrenceDeadline = new Date(new Date(dueAt).getTime() + deadlineHours * 3600000)
  const linkedDate = mode === 'recurrence' && !Number.isNaN(recurrenceDeadline.getTime()) ? localInputDate(recurrenceDeadline) : dueAt
  const allowedGoals = goals.filter(item => matchesGoal(item, assigneeTeam, linkedDate))
  useEffect(() => { titleRef.current?.focus() }, [])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    setError('')
    if (goal && !allowedGoals.some(item => item.uuid === goal)) { setError('Mục tiêu không phù hợp với người nhận hoặc hạn hoàn thành. Hãy chọn lại.'); return }
    if (mode === 'recurrence' && goal && (!endDate || endDate > (goals.find(item => item.uuid === goal)?.ends_on ?? ''))) { setError('Lịch có mục tiêu cần ngày dừng trong thời gian của mục tiêu.'); return }
    setBusy(true)
    try {
      if (mode === 'task') await api.createTask({ title: title.trim(), description, assignee_uuid: assignee, due_at: new Date(dueAt).toISOString(), goal_uuid: goal || null })
      if (mode === 'goal') await api.createGoal({ title: title.trim(), description, scope, team_uuid: scope === 'team' ? team : null, period, starts_on: startsOn, ends_on: endsOn })
      if (mode === 'recurrence') await api.createRecurrence({ title: title.trim(), description, assignee_uuid: assignee, goal_uuid: goal || null, frequency, interval, start_at: new Date(dueAt).toISOString(), deadline_offset_minutes: Math.round(deadlineHours * 60), end_date: endDate || null })
      await onCreated()
      onClose()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Chưa lưu được. Hãy thử lại.') }
    finally { setBusy(false) }
  }
  return <form className="creation-panel" onSubmit={submit} onKeyDown={event => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); onClose() } }} aria-labelledby="task-form-title" aria-busy={busy}>
    <header><div><h2 id="task-form-title">{heading}</h2><p>{mode === 'task' ? 'Nêu rõ việc cần làm, người nhận và hạn hoàn thành.' : mode === 'goal' ? 'Tiến độ được tổng hợp từ các việc liên kết.' : 'Tự tạo việc theo lịch. Dừng lịch không xóa những việc đã giao.'}</p></div><button type="button" className="task-close" aria-label="Đóng biểu mẫu" disabled={busy} onClick={onClose}><AppIcon name="close"/></button></header>
    <fieldset disabled={busy} className="creation-grid">
      <label className="span-2">Tiêu đề<input ref={titleRef} required maxLength={180} value={title} onChange={event => setTitle(event.target.value)} placeholder={mode === 'goal' ? 'Ví dụ: Hoàn tất chiến dịch tháng 10' : 'Ví dụ: Chuẩn bị nội dung cho chiến dịch mới'}/></label>
      {mode !== 'goal' && <><label>Người thực hiện<select required value={assignee} onChange={event => { setAssignee(event.target.value); setGoal('') }}>{options.assignees.map(person => <option key={person.uuid} value={person.uuid}>{person.display_name || person.employee_code} · {person.team_name}</option>)}</select>{!options.assignees.length && <small>Chưa có nhân sự phù hợp để nhận việc.</small>}</label><label>{mode === 'task' ? 'Hạn hoàn thành' : 'Kỳ đầu tiên'}<input required type="datetime-local" value={dueAt} onChange={event => { setDueAt(event.target.value); setGoal('') }}/></label></>}
      <label className="span-2">{mode === 'goal' ? 'Mô tả' : 'Yêu cầu & kết quả cần đạt'}<textarea maxLength={12000} value={description} onChange={event => setDescription(event.target.value)} placeholder="Thông tin để người thực hiện biết thế nào là hoàn thành."/></label>
      {mode !== 'goal' && <label className="span-2">Mục tiêu liên kết <small>Không bắt buộc</small><select value={goal} onChange={event => setGoal(event.target.value)}><option value="">Không liên kết</option>{allowedGoals.map(item => <option key={item.uuid} value={item.uuid}>{item.title}</option>)}</select><small>Chỉ hiện mục tiêu đúng Team và thời gian.</small></label>}
      {mode === 'goal' && <><label>Phạm vi<select value={scope} onChange={event => setScope(event.target.value as typeof scope)}>{options.teams.length > 0 && <option value="team">Team</option>}{session.capabilities?.includes('task_domain.manage_company_goals') && <option value="company">Công ty</option>}</select></label>{scope === 'team' && <label>Team<select required value={team} onChange={event => setTeam(event.target.value)}>{options.teams.map(item => <option key={item.uuid} value={item.uuid}>{item.name}</option>)}</select></label>}<label>Chu kỳ<select value={period} onChange={event => setPeriod(event.target.value as typeof period)}><option value="day">Ngày</option><option value="week">Tuần</option><option value="month">Tháng</option><option value="quarter">Quý</option></select></label><label>Bắt đầu<input required type="date" value={startsOn} onChange={event => setStartsOn(event.target.value)}/></label><label>Kết thúc<input required type="date" min={startsOn} value={endsOn} onChange={event => setEndsOn(event.target.value)}/></label></>}
      {mode === 'recurrence' && <><label>Tần suất<select value={frequency} onChange={event => setFrequency(event.target.value as typeof frequency)}><option value="daily">Hằng ngày</option><option value="weekly">Hằng tuần</option><option value="monthly">Hằng tháng</option></select></label><label>Lặp mỗi ({frequency === 'daily' ? 'ngày' : frequency === 'weekly' ? 'tuần' : 'tháng'})<input required type="number" min={1} max={365} step={1} value={interval} onChange={event => setInterval(Number(event.target.value))}/></label><label>Hạn sau mỗi kỳ (giờ)<input required type="number" min={1 / 60} max={8760} step="any" value={deadlineHours} onChange={event => { setDeadlineHours(Number(event.target.value)); setGoal('') }}/></label><label>Ngày dừng {goal ? '(bắt buộc)' : '(tùy chọn)'}<input required={Boolean(goal)} type="date" min={dueAt.slice(0, 10)} max={goals.find(item => item.uuid === goal)?.ends_on} value={endDate} onChange={event => setEndDate(event.target.value)}/></label></>}
    </fieldset>
    {error && <div className="alert alert--error" role="alert">{error}</div>}
    <footer><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Hủy</button><button type="submit" className="primary-button" disabled={busy || !title.trim() || (mode !== 'goal' && !assignee)}>{busy ? 'Đang lưu…' : heading}</button></footer>
  </form>
}
