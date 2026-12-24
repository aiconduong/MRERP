import { useRef, useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { Goal, Session, TaskOptions } from '../types'
import { localInputDate, matchesGoal } from './task-utils'
import { cx } from '../ui/tw'
import { Button, buttonClass, control, Notice, Select } from '../ui/kit'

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
  const L = 'grid min-w-0 gap-1.5 text-[13px] font-medium text-ink'
  const I = cx(control, 'min-w-0')
  const hint = 'text-xs font-normal text-ink-3'
  return createPortal(<div className="tw fixed inset-0 z-[90] grid place-items-center overflow-y-auto bg-ink/40 p-4 backdrop-blur-[2px] max-sm:place-items-end max-sm:p-0">
  <form className="creation-panel grid max-h-[calc(100dvh-32px)] w-full max-w-2xl animate-pop-in grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-2xl border border-line bg-surface! shadow-pop max-sm:max-h-[92dvh] max-sm:rounded-b-none" onSubmit={submit} onKeyDown={event => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); onClose() } }} aria-labelledby="task-form-title" aria-busy={busy}>
    <header className="flex items-start justify-between gap-4 border-b border-line px-6 py-4 max-sm:px-4">
      <div className="flex min-w-0 gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-transparent text-primary"><AppIcon name={mode === 'task' ? 'tasks' : mode === 'goal' ? 'goal' : 'progress'} size={18}/></span><div className="grid min-w-0 gap-0.5"><h2 id="task-form-title" className="text-base font-semibold text-ink">{heading}</h2><p className="text-[13px] text-ink-3">{mode === 'task' ? 'Nêu rõ việc cần làm, người nhận và hạn hoàn thành.' : mode === 'goal' ? 'Tiến độ được tổng hợp từ các việc liên kết.' : 'Tự tạo việc theo lịch. Dừng lịch không xóa những việc đã giao.'}</p></div></div>
      <button type="button" className={buttonClass('ghost', 'sm', true)} aria-label="Đóng biểu mẫu" disabled={busy} onClick={onClose}><AppIcon name="close" size={16}/></button>
    </header>
    <div className="min-h-0 overflow-y-auto px-6 py-5 max-sm:px-4">
    <fieldset disabled={busy} className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
      <label className={cx(L, 'col-span-full')}>Tiêu đề<input className={I} ref={titleRef} required maxLength={180} value={title} onChange={event => setTitle(event.target.value)} placeholder={mode === 'goal' ? 'Ví dụ: Hoàn tất chiến dịch tháng 10' : 'Ví dụ: Chuẩn bị nội dung cho chiến dịch mới'}/></label>
      {mode !== 'goal' && <><label className={L}>Người thực hiện<Select wrapperClassName="w-full" className={I} required value={assignee} onChange={event => { setAssignee(event.target.value); setGoal('') }}>{options.assignees.map(person => <option key={person.uuid} value={person.uuid}>{person.display_name || person.employee_code} · {person.team_name}</option>)}</Select>{!options.assignees.length && <small className={hint}>Chưa có nhân sự phù hợp để nhận việc.</small>}</label><label className={L}>{mode === 'task' ? 'Hạn hoàn thành' : 'Kỳ đầu tiên'}<input className={cx(I, 'tabular-nums')} required type="datetime-local" value={dueAt} onChange={event => { setDueAt(event.target.value); setGoal('') }}/></label></>}
      <label className={cx(L, 'col-span-full')}>{mode === 'goal' ? 'Mô tả' : 'Yêu cầu & kết quả cần đạt'}<textarea className={cx(I, 'h-auto min-h-28 resize-y py-2 leading-relaxed')} maxLength={12000} value={description} onChange={event => setDescription(event.target.value)} placeholder="Thông tin để người thực hiện biết thế nào là hoàn thành."/></label>
      {mode !== 'goal' && <label className={cx(L, 'col-span-full')}><span className="flex items-center gap-2">Mục tiêu liên kết <small className="rounded bg-surface-2 px-1.5 text-[11px] font-medium text-ink-3 ring-1 ring-line ring-inset">Không bắt buộc</small></span><Select wrapperClassName="w-full" className={I} value={goal} onChange={event => setGoal(event.target.value)}><option value="">Không liên kết</option>{allowedGoals.map(item => <option key={item.uuid} value={item.uuid}>{item.title}</option>)}</Select><small className={hint}>Chỉ hiện mục tiêu đúng Team và thời gian.</small></label>}
      {mode === 'goal' && <><label className={L}>Phạm vi<Select wrapperClassName="w-full" className={I} value={scope} onChange={event => setScope(event.target.value as typeof scope)}>{options.teams.length > 0 && <option value="team">Team</option>}{session.capabilities?.includes('task_domain.manage_company_goals') && <option value="company">Công ty</option>}</Select></label>{scope === 'team' && <label className={L}>Team<Select wrapperClassName="w-full" className={I} required value={team} onChange={event => setTeam(event.target.value)}>{options.teams.map(item => <option key={item.uuid} value={item.uuid}>{item.name}</option>)}</Select></label>}<label className={L}>Chu kỳ<Select wrapperClassName="w-full" className={I} value={period} onChange={event => setPeriod(event.target.value as typeof period)}><option value="day">Ngày</option><option value="week">Tuần</option><option value="month">Tháng</option><option value="quarter">Quý</option></Select></label><label className={L}>Bắt đầu<input className={cx(I, 'tabular-nums')} required type="date" value={startsOn} onChange={event => setStartsOn(event.target.value)}/></label><label className={L}>Kết thúc<input className={cx(I, 'tabular-nums')} required type="date" min={startsOn} value={endsOn} onChange={event => setEndsOn(event.target.value)}/></label></>}
      {mode === 'recurrence' && <><label className={L}>Tần suất<Select wrapperClassName="w-full" className={I} value={frequency} onChange={event => setFrequency(event.target.value as typeof frequency)}><option value="daily">Hằng ngày</option><option value="weekly">Hằng tuần</option><option value="monthly">Hằng tháng</option></Select></label><label className={L}>Lặp mỗi ({frequency === 'daily' ? 'ngày' : frequency === 'weekly' ? 'tuần' : 'tháng'})<input className={cx(I, 'tabular-nums')} required type="number" min={1} max={365} step={1} value={interval} onChange={event => setInterval(Number(event.target.value))}/></label><label className={L}>Hạn sau mỗi kỳ (giờ)<input className={cx(I, 'tabular-nums')} required type="number" min={1 / 60} max={8760} step="any" value={deadlineHours} onChange={event => { setDeadlineHours(Number(event.target.value)); setGoal('') }}/></label><label className={L}>Ngày dừng {goal ? '(bắt buộc)' : '(tùy chọn)'}<input className={cx(I, 'tabular-nums')} required={Boolean(goal)} type="date" min={dueAt.slice(0, 10)} max={goals.find(item => item.uuid === goal)?.ends_on} value={endDate} onChange={event => setEndDate(event.target.value)}/></label></>}
    </fieldset>
    {error && <div className="mt-4"><Notice>{error}</Notice></div>}
    </div>
    <footer className="flex items-center justify-end gap-2 border-t border-line bg-surface-2 px-6 py-3.5 max-sm:px-4 max-sm:[&>button]:flex-1"><Button disabled={busy} onClick={onClose}>Hủy</Button><Button type="submit" variant="primary" busy={busy} disabled={busy || !title.trim() || (mode !== 'goal' && !assignee)}>{busy ? 'Đang lưu…' : heading}</Button></footer>
  </form>
  </div>, document.body)
}
