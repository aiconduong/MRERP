import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { Goal, Recurrence, Session, TaskOptions, WorkTask } from '../types'
import { TaskDetail } from './TaskDetail'
import { TaskForm, type CreationMode } from './TaskForm'
import { formatDateTime, isOverdue } from './task-utils'
import './tasks.css'

type View = 'mine' | 'sent' | 'review' | 'team' | 'goals' | 'recurrences'
const PAGE_SIZE = 15
const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')

function GoalCard({ goal }: { goal: Goal }) {
  return <article className="goal-card"><div><span>{goal.scope === 'company' ? 'Công ty' : goal.team_name}</span><span>{goal.is_active ? 'Đang theo dõi' : 'Đã dừng'}</span></div><h3>{goal.title}</h3><p>{goal.description || 'Chưa có mô tả.'}</p><p>{new Date(goal.starts_on + 'T00:00:00').toLocaleDateString('vi-VN')} – {new Date(goal.ends_on + 'T00:00:00').toLocaleDateString('vi-VN')}</p><div className="goal-progress"><span><b>{goal.progress}%</b><small>{goal.task_count} việc liên kết</small></span><div><i style={{ width: goal.progress + '%' }}/></div></div></article>
}

function RecurrenceRow({ item, onRefresh }: { item: Recurrence; onRefresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [confirmStop, setConfirmStop] = useState(false)
  const [error, setError] = useState('')
  async function command(value: 'pause' | 'resume' | 'stop') {
    setBusy(true); setError('')
    try { await api.recurrenceCommand(item.uuid, value); setConfirmStop(false); await onRefresh() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Chưa đổi được lịch. Hãy thử lại.') }
    finally { setBusy(false) }
  }
  return <article className="recurrence-row"><div><span className={'recurrence-state recurrence-state--' + item.status}>{item.status_label}</span><h3>{item.title}</h3><p>{item.assignee_name} · {item.team_name}</p></div><div><strong>{item.frequency_label} · mỗi {item.interval} {item.frequency === 'daily' ? 'ngày' : item.frequency === 'weekly' ? 'tuần' : 'tháng'}</strong><p>{item.status === 'active' ? 'Kỳ tiếp: ' + formatDateTime(item.next_occurrence_at) : item.status === 'paused' ? 'Chưa tạo thêm việc trong thời gian tạm dừng.' : 'Không tạo thêm việc từ lịch này.'}</p></div>{item.can_manage && item.status !== 'stopped' && <div className="task-actions">{item.status === 'active' ? <button className="secondary-button" disabled={busy} onClick={() => void command('pause')}>Tạm dừng</button> : <button className="secondary-button" disabled={busy} onClick={() => void command('resume')}>Tiếp tục</button>}<button className="text-button task-danger" disabled={busy} onClick={() => setConfirmStop(true)}>Dừng lịch</button></div>}{confirmStop && <div className="recurrence-confirm"><p>Dừng tạo việc mới? Những việc đã giao vẫn được giữ. Lịch đã dừng không thể chạy lại.</p><button className="secondary-button" disabled={busy} onClick={() => setConfirmStop(false)}>Giữ lịch</button><button className="secondary-button task-danger" disabled={busy} onClick={() => void command('stop')}>Xác nhận dừng</button></div>}{error && <div className="alert alert--error" role="alert">{error}</div>}</article>
}

export function TaskWorkspace({ session }: { session: Session }) {
  const canTeam = Boolean(session.capabilities?.some(value => value === 'task_domain.view_team_tasks' || value === 'task_domain.view_company_tasks'))
  const canCreate = Boolean(session.capabilities?.includes('task_domain.add_task'))
  const canGoals = Boolean(session.capabilities?.some(value => value === 'task_domain.manage_goals' || value === 'task_domain.manage_company_goals'))
  const canRecurrence = Boolean(session.capabilities?.includes('task_domain.manage_recurrences'))
  const canReview = Boolean(session.capabilities?.includes('task_domain.accept_task'))
  const companyScope = Boolean(session.capabilities?.includes('task_domain.view_company_tasks'))
  const [tasks, setTasks] = useState<WorkTask[]>([])
  const [goals, setGoals] = useState<Goal[]>([])
  const [recurrences, setRecurrences] = useState<Recurrence[]>([])
  const [options, setOptions] = useState<TaskOptions>({ assignees: [], teams: [] })
  const [view, setView] = useState<View>(canTeam ? 'team' : 'mine')
  const [creating, setCreating] = useState<CreationMode | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [person, setPerson] = useState('')
  const [team, setTeam] = useState('')
  const [sort, setSort] = useState('priority')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const more = useRef<HTMLDetailsElement | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const returnFocus = useRef<HTMLElement | null>(null)
  useEffect(() => {
    function dismiss(event: PointerEvent) { if (more.current && !more.current.contains(event.target as Node)) more.current.open = false }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [])

  async function load() {
    setRefreshing(true); setError('')
    try {
      const [allTasks, allGoals, allRecurrences, assignmentOptions] = await Promise.all([
        api.allTasks(), api.allGoals(), api.allRecurrences(), canCreate ? api.taskOptions() : Promise.resolve({ assignees: [], teams: [] }),
      ])
      setTasks(allTasks); setGoals(allGoals); setRecurrences(allRecurrences); setOptions(assignmentOptions); setNow(Date.now())
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Chưa tải được danh sách. Hãy thử lại.') }
    finally { setLoading(false); setRefreshing(false) }
  }
  useEffect(() => {
    let active = true
    Promise.all([api.allTasks(), api.allGoals(), api.allRecurrences(), canCreate ? api.taskOptions() : Promise.resolve({ assignees: [], teams: [] })])
      .then(([allTasks, allGoals, allRecurrences, assignmentOptions]) => { if (active) { setTasks(allTasks); setGoals(allGoals); setRecurrences(allRecurrences); setOptions(assignmentOptions) } })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Chưa tải được danh sách. Hãy thử lại.') })
      .finally(() => { if (active) setLoading(false) })
    const timer = window.setInterval(() => setNow(Date.now()), 60000)
    return () => { active = false; window.clearInterval(timer) }
  }, [canCreate])

  function closePanel() { setCreating(null); setSelectedId(null); window.requestAnimationFrame(() => returnFocus.current?.focus()) }
  function create(mode: CreationMode, trigger: HTMLElement) { returnFocus.current = trigger; setSelectedId(null); setCreating(mode); setMessage('') }
  function changeView(next: View) { setView(next); setPage(1); setSearch(''); setStatus('all'); setPerson(''); setTeam(''); setSelectedId(null); setCreating(null) }
  function resetFilters() { setSearch(''); setStatus('all'); setPerson(''); setTeam(''); setPage(1) }
  const mine = tasks.filter(item => item.assignee === session.employee_uuid)
  const sent = tasks.filter(item => item.creator === session.employee_uuid && item.assignee !== session.employee_uuid)
  const review = tasks.filter(item => item.can_review)
  const scopedTasks = view === 'mine' ? mine : view === 'sent' ? sent : view === 'review' ? review : tasks
  const statuses = { in_progress: 'Đang thực hiện', pending_review: 'Chờ xác nhận', rework: 'Yêu cầu làm lại', completed: 'Đã hoàn thành' }
  const filtered = scopedTasks.filter(item => (!search || normalize(item.title + ' ' + item.assignee_name + ' ' + item.assignee_code + ' ' + item.creator_name).includes(normalize(search))) && (!person || item.assignee === person) && (!team || item.team === team) && (status === 'all' || (status === 'overdue' ? isOverdue(item, now) : item.status === status)))
    .sort((a, b) => {
      if (sort === 'newest') return b.created_at.localeCompare(a.created_at)
      if (sort === 'deadline') return a.due_at.localeCompare(b.due_at)
      const priority = (item: WorkTask) => item.can_review ? 0 : isOverdue(item, now) ? 1 : item.status === 'rework' ? 2 : item.status === 'in_progress' ? 3 : item.status === 'pending_review' ? 4 : 5
      return priority(a) - priority(b) || a.due_at.localeCompare(b.due_at)
    })
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const visibleTasks = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const selected = tasks.find(item => item.uuid === selectedId)
  const teamOptions = [...new Map(scopedTasks.map(item => [item.team, item.team_name])).entries()]
  const personOptions = [...new Map(scopedTasks.map(item => [item.assignee, item.assignee_name])).entries()]
  const scopes: Array<{ id: View; label: string; count?: number }> = [
    { id: 'mine', label: 'Việc của tôi', count: mine.length },
    ...(canTeam ? [{ id: 'sent' as View, label: 'Đã giao', count: sent.length }, { id: 'team' as View, label: companyScope ? 'Toàn công ty' : 'Việc Team', count: tasks.length }] : []),
    ...(canReview ? [{ id: 'review' as View, label: 'Chờ tôi xác nhận', count: review.length }] : []),
  ]
  const library = view === 'goals' || view === 'recurrences'
  const filterCount = Number(status !== 'all') + Number(Boolean(person)) + Number(Boolean(team)) + Number(sort !== 'priority')
  function moreView(next: View) { if (more.current) more.current.open = false; changeView(next) }

  if (loading) return <div className="task-loading" role="status"><p>Đang tải việc và tiến độ…</p><span/><span/><span/></div>
  return <div className="task-workspace">
    <section className="task-command task-command--compact">
      {library ? <button className="secondary-button" onClick={() => changeView(canTeam ? 'team' : 'mine')}>Danh sách việc</button> : <label className="task-scope">Xem việc<select value={view} onChange={event => changeView(event.target.value as View)}>{scopes.map(scope => <option key={scope.id} value={scope.id}>{scope.label} ({scope.count})</option>)}</select></label>}
      <div className="work-overview__actions">
        {canCreate && <button className="primary-button" onClick={event => create('task', event.currentTarget)}><AppIcon name="plus"/>{canTeam ? 'Giao việc mới' : 'Thêm việc của tôi'}</button>}
        {!library && <button className="secondary-button" aria-expanded={filtersOpen} aria-controls="task-extra-filters" onClick={() => setFiltersOpen(!filtersOpen)}>Bộ lọc{filterCount > 0 ? ` (${filterCount})` : ''}</button>}
        <details className="task-more" ref={more} onKeyDown={event => { if (event.key === 'Escape' && more.current) { more.current.open = false; more.current.querySelector('summary')?.focus() } }}><summary>Thêm</summary><div className="task-more-actions">
          <button onClick={() => moreView('goals')}>Mục tiêu</button>
          {canRecurrence && <button onClick={() => moreView('recurrences')}>Lịch lặp</button>}
          <button disabled={refreshing} onClick={() => { if (more.current) more.current.open = false; void load() }}>{refreshing ? 'Đang tải…' : 'Làm mới'}</button>
        </div></details>
      </div>
    </section>
    {error && <div className="task-load-error" role="alert"><p>{error}</p><button className="secondary-button" disabled={refreshing} onClick={() => void load()}>Thử lại</button></div>}{message && <p className="task-feedback" role="status">{message}</p>}
    {creating && <TaskForm key={creating} mode={creating} session={session} options={options} goals={goals} onClose={closePanel} onCreated={async () => { await load(); setMessage(creating === 'task' ? 'Đã giao việc.' : creating === 'goal' ? 'Đã tạo mục tiêu.' : 'Đã tạo lịch lặp.') }}/>}
    <section aria-label={library ? (view === 'goals' ? 'Mục tiêu' : 'Lịch lặp') : 'Danh sách việc'}>
      {view === 'goals' ? <><div className="task-library-heading"><div><h2>Mục tiêu</h2><p>Tiến độ tính từ các việc liên kết, không nhập tay.</p></div>{canGoals && <button className="secondary-button" onClick={event => create('goal', event.currentTarget)}><AppIcon name="plus"/>Thiết lập mục tiêu</button>}</div>{goals.length ? <div className="goal-library">{goals.map(goal => <GoalCard key={goal.uuid} goal={goal}/>)}</div> : <div className="task-empty"><h3>Chưa có mục tiêu</h3><p>{canGoals ? 'Thiết lập mục tiêu rồi liên kết các việc khi giao.' : 'Mục tiêu của công ty và Team sẽ xuất hiện tại đây.'}</p></div>}</> : view === 'recurrences' ? <><div className="task-library-heading"><div><h2>Lịch lặp</h2><p>Quản lý việc định kỳ theo ngày, tuần hoặc tháng.</p></div><button className="secondary-button" onClick={event => create('recurrence', event.currentTarget)}><AppIcon name="plus"/>Tạo lịch lặp</button></div><div className="recurrence-list">{recurrences.length ? recurrences.map(item => <RecurrenceRow key={item.uuid} item={item} onRefresh={load}/>) : <div className="task-empty"><h3>Chưa có lịch lặp</h3><p>Tạo một lịch cho các việc cần thực hiện định kỳ.</p></div>}</div></> : <>
        <div className="task-quick-find"><input aria-label="Tìm việc" type="search" value={search} placeholder="Tìm tên việc, người thực hiện…" onChange={event => { setSearch(event.target.value); setPage(1) }}/>{canReview && review.length > 0 && <button className="secondary-button" aria-pressed={view === 'review'} onClick={() => changeView(view === 'review' ? (canTeam ? 'team' : 'mine') : 'review')}>Chờ xác nhận ({review.length})</button>}</div>
        {filtersOpen && <div id="task-extra-filters" className="task-filters task-filters--extra"><label>Trạng thái<select value={status} onChange={event => { setStatus(event.target.value); setPage(1) }}><option value="all">Tất cả trạng thái</option><option value="overdue">Quá hạn</option>{Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>{canTeam && view !== 'mine' && <label>Người thực hiện<select value={person} onChange={event => { setPerson(event.target.value); setPage(1) }}><option value="">Tất cả nhân sự</option>{personOptions.map(([uuid, name]) => <option key={uuid} value={uuid}>{name}</option>)}</select></label>}{teamOptions.length > 1 && <label>Team<select value={team} onChange={event => { setTeam(event.target.value); setPage(1) }}><option value="">Tất cả Team</option>{teamOptions.map(([uuid, name]) => <option key={uuid} value={uuid}>{name}</option>)}</select></label>}<label>Sắp xếp<select value={sort} onChange={event => { setSort(event.target.value); setPage(1) }}><option value="priority">Cần xử lý trước</option><option value="deadline">Hạn gần nhất</option><option value="newest">Mới giao</option></select></label>{filterCount > 0 && <button className="text-button" onClick={() => { resetFilters(); setSort('priority') }}>Xóa bộ lọc</button>}</div>}
        <div className="task-list-caption"><p><strong>{filtered.length} việc</strong>{filtered.some(item => isOverdue(item, now)) && <span>{filtered.filter(item => isOverdue(item, now)).length} quá hạn</span>}</p></div>
        <div className={'task-split' + (selected ? ' task-split--open' : '')}>
          <div className="task-ledger"><div className="task-ledger-head" aria-hidden="true"><span>Việc / Người thực hiện</span><span>Hạn hoàn thành</span><span>Trạng thái</span><span>Tiến độ</span></div>{visibleTasks.length ? visibleTasks.map(task => <button key={task.uuid} className={'work-task' + (selectedId === task.uuid ? ' work-task--selected' : '')} aria-label={'Xem việc ' + task.title} aria-expanded={selectedId === task.uuid} aria-controls={selectedId === task.uuid ? 'task-detail-panel' : undefined} onClick={event => { returnFocus.current = event.currentTarget; setCreating(null); setSelectedId(task.uuid) }}><span className="task-row-identity"><strong>{task.title}</strong><small>{task.assignee_name} · {task.team_name}{task.recurrence && ' · Lặp'}</small></span><span className={'task-row-due' + (isOverdue(task, now) ? ' task-row-due--late' : '')}>{formatDateTime(task.due_at)}{isOverdue(task, now) && <small>Quá hạn</small>}</span><span className={'task-status task-status--' + task.status}>{task.status_label}</span><span className="task-row-progress"><strong>{task.progress}%</strong><span><i style={{ width: task.progress + '%' }}/></span></span></button>) : <div className="task-empty"><AppIcon name="tasks" size={28}/><h3>{search || status !== 'all' || person || team ? 'Không có việc phù hợp' : view === 'review' ? 'Không có việc chờ bạn xác nhận' : 'Chưa có việc trong danh sách này'}</h3><p>{search || status !== 'all' || person || team ? 'Đổi bộ lọc để xem lại danh sách.' : view === 'review' ? 'Kết quả được gửi lên sẽ xuất hiện tại đây.' : 'Những việc được giao sẽ xuất hiện tại đây.'}</p>{(search || status !== 'all' || person || team) && <button className="secondary-button" onClick={resetFilters}>Xóa bộ lọc</button>}</div>}
            {totalPages > 1 && <nav className="task-pagination" aria-label="Trang danh sách việc"><span>Trang {currentPage}/{totalPages}</span><button className="secondary-button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Trước</button><button className="secondary-button" disabled={currentPage === totalPages} onClick={() => setPage(currentPage + 1)}>Sau</button></nav>}
          </div>
          {selected && <div id="task-detail-panel"><TaskDetail key={selected.uuid} task={selected} goals={goals} onClose={closePanel} onRefresh={load}/></div>}
        </div>
      </>}
    </section>
  </div>
}
