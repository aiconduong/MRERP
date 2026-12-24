import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { Goal, Recurrence, Session, TaskOptions, WorkTask as Task } from '../types'
import { cx } from '../ui/tw'
import { Badge, Button, EmptyState, Notice, SearchField, Select, Skeleton, StatCard, surface } from '../ui/kit'
import { TaskDetail } from './TaskDetail'
import { TaskForm, type CreationMode } from './TaskForm'
import { formatDateTime, isOverdue } from './task-utils'
import { ProgressBar, taskTone } from './ui'

type View = 'mine' | 'sent' | 'review' | 'team' | 'goals' | 'recurrences'
const PAGE_SIZE = 15
const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')

const recurrenceTone: Record<string, string> = { active: 'official', paused: 'probation', stopped: 'neutral' }
const label = 'grid gap-1.5 text-[13px] font-medium text-ink'
const menuItem = 'flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg! px-2.5 text-left text-[13px] font-medium text-ink-2 hover:enabled:bg-surface-2 hover:enabled:text-ink disabled:cursor-not-allowed disabled:opacity-50'

function GoalCard({ goal }: { goal: Goal }) {
  return <article className={cx('goal-card', surface, 'bg-surface! grid content-start gap-3 p-5')}>
    <div className="flex items-center justify-between gap-2"><Badge tone="primary" dot={false}>{goal.scope === 'company' ? 'Công ty' : goal.team_name}</Badge><Badge tone={goal.is_active ? 'official' : 'neutral'}>{goal.is_active ? 'Đang theo dõi' : 'Đã dừng'}</Badge></div>
    <h3 className="text-[15px] leading-snug font-semibold [overflow-wrap:anywhere] text-ink">{goal.title}</h3>
    <p className="line-clamp-3 text-[13px] text-ink-2 [overflow-wrap:anywhere]">{goal.description || 'Chưa có mô tả.'}</p>
    <p className="inline-flex items-center gap-1.5 text-xs text-ink-3 tabular-nums"><AppIcon name="calendar" size={13}/>{new Date(goal.starts_on + 'T00:00:00').toLocaleDateString('vi-VN')} – {new Date(goal.ends_on + 'T00:00:00').toLocaleDateString('vi-VN')}</p>
    <div className="mt-1 grid gap-2 border-t border-line pt-3"><span className="flex items-baseline justify-between gap-2"><b className="text-[22px] leading-none font-semibold tracking-tight text-ink tabular-nums">{goal.progress}%</b><small className="text-xs text-ink-3 tabular-nums">{goal.task_count} việc liên kết</small></span><ProgressBar value={goal.progress}/></div>
  </article>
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
  return <article className="recurrence-row grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] items-center gap-x-6 gap-y-3 border-b border-line bg-surface! px-5 py-4 last:border-b-0 max-lg:grid-cols-2 max-sm:grid-cols-1">
    <div className="grid min-w-0 gap-1"><Badge tone={recurrenceTone[item.status] ?? 'neutral'}>{item.status_label}</Badge><h3 className="text-sm font-semibold [overflow-wrap:anywhere] text-ink">{item.title}</h3><p className="text-xs text-ink-3">{item.assignee_name} · {item.team_name}</p></div>
    <div className="grid min-w-0 gap-1"><strong className="text-[13px] font-medium text-ink">{item.frequency_label} · mỗi {item.interval} {item.frequency === 'daily' ? 'ngày' : item.frequency === 'weekly' ? 'tuần' : 'tháng'}</strong><p className="text-xs text-ink-3 tabular-nums">{item.status === 'active' ? 'Kỳ tiếp: ' + formatDateTime(item.next_occurrence_at) : item.status === 'paused' ? 'Chưa tạo thêm việc trong thời gian tạm dừng.' : 'Không tạo thêm việc từ lịch này.'}</p></div>
    {item.can_manage && item.status !== 'stopped' ? <div className="flex flex-wrap items-center gap-2 max-lg:col-span-full">{item.status === 'active' ? <Button size="sm" disabled={busy} onClick={() => void command('pause')}>Tạm dừng</Button> : <Button size="sm" disabled={busy} onClick={() => void command('resume')}>Tiếp tục</Button>}<Button size="sm" variant="danger-soft" disabled={busy} onClick={() => setConfirmStop(true)}>Dừng lịch</Button></div> : <span className="max-lg:hidden"/>}
    {confirmStop && <div className="col-span-full flex animate-pop-in flex-wrap items-center gap-2 rounded-ctl border border-danger/20 bg-danger-transparent px-3.5 py-2.5"><p className="min-w-0 flex-1 basis-60 text-[13px] text-danger">Dừng tạo việc mới? Những việc đã giao vẫn được giữ. Lịch đã dừng không thể chạy lại.</p><Button size="sm" disabled={busy} onClick={() => setConfirmStop(false)}>Giữ lịch</Button><Button size="sm" variant="danger" disabled={busy} onClick={() => void command('stop')}>Xác nhận dừng</Button></div>}
    {error && <div className="col-span-full"><Notice>{error}</Notice></div>}
  </article>
}

export function TaskWorkspace({ session }: { session: Session }) {
  const canTeam = Boolean(session.capabilities?.some(value => value === 'task_domain.view_team_tasks' || value === 'task_domain.view_company_tasks'))
  const canCreate = Boolean(session.capabilities?.includes('task_domain.add_task'))
  const canGoals = Boolean(session.capabilities?.some(value => value === 'task_domain.manage_goals' || value === 'task_domain.manage_company_goals'))
  const canRecurrence = Boolean(session.capabilities?.includes('task_domain.manage_recurrences'))
  const canReview = Boolean(session.capabilities?.includes('task_domain.accept_task'))
  const companyScope = Boolean(session.capabilities?.includes('task_domain.view_company_tasks'))
  const [tasks, setTasks] = useState<Task[]>([])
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
      const priority = (item: Task) => item.can_review ? 0 : isOverdue(item, now) ? 1 : item.status === 'rework' ? 2 : item.status === 'in_progress' ? 3 : item.status === 'pending_review' ? 4 : 5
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
  const filtering = Boolean(search || status !== 'all' || person || team)
  function moreView(next: View) { if (more.current) more.current.open = false; changeView(next) }
  // KPI chips count the current scope (before search/filters) and double as status filters.
  const kpi = {
    active: scopedTasks.filter(item => item.status === 'in_progress' || item.status === 'rework').length,
    waiting: scopedTasks.filter(item => item.status === 'pending_review').length,
    late: scopedTasks.filter(item => isOverdue(item, now)).length,
    done: scopedTasks.filter(item => item.status === 'completed').length,
  }
  const share = (value: number) => scopedTasks.length ? value / scopedTasks.length : 0
  const pick = (value: string) => { setStatus(current => current === value ? 'all' : value); setPage(1) }
  const late = filtered.filter(item => isOverdue(item, now)).length
  const compact = Boolean(selected)

  if (loading) return <div className="tw grid gap-5 pb-12" role="status" aria-label="Đang tải việc và tiến độ">
    <p className="sr-only">Đang tải việc và tiến độ…</p>
    <div className="flex items-center justify-between gap-3"><Skeleton className="h-9 w-64 rounded-ctl"/><Skeleton className="h-9 w-40 rounded-ctl"/></div>
    <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:gap-2.5">{[0, 1, 2, 3].map(item => <Skeleton key={item} className="h-[104px] rounded-card"/>)}</div>
    <div className={cx(surface, 'grid gap-0 overflow-hidden')}>{Array.from({ length: 6 }, (_, index) => <div key={index} className="flex items-center gap-4 border-b border-line px-5 py-4 last:border-b-0"><span className="grid flex-1 gap-2"><Skeleton className="h-3 w-2/5"/><Skeleton className="h-2.5 w-1/5"/></span><Skeleton className="h-3 w-24 max-sm:hidden"/><Skeleton className="h-5 w-24 rounded-full"/></div>)}</div>
  </div>

  return <div className="tw grid min-w-0 gap-5 pb-12">
    <section className="flex flex-wrap items-center justify-between gap-3 max-sm:items-stretch" aria-label="Điều khiển Giao việc">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {library ? <Button icon="chevronLeft" onClick={() => changeView(canTeam ? 'team' : 'mine')}>Danh sách việc</Button>
          : <label className="task-scope flex items-center gap-2 text-[13px] font-medium text-ink-2 max-sm:w-full max-sm:[&>span]:flex-1 max-sm:[&_select]:w-full">Xem việc<Select value={view} onChange={event => changeView(event.target.value as View)} className="min-w-56 font-medium">{scopes.map(scope => <option key={scope.id} value={scope.id}>{scope.label} ({scope.count})</option>)}</Select></label>}
      </div>
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
        {canCreate && <Button variant="primary" icon="plus" className="max-sm:flex-1" onClick={event => create('task', event.currentTarget)}>{canTeam ? 'Giao việc mới' : 'Thêm việc của tôi'}</Button>}
        {!library && <Button aria-expanded={filtersOpen} aria-controls="task-extra-filters" onClick={() => setFiltersOpen(!filtersOpen)} className={cx(filterCount > 0 && 'border-primary! text-primary')}>Bộ lọc{filterCount > 0 ? ` (${filterCount})` : ''}</Button>}
        <details className="task-more group relative" ref={more} onKeyDown={event => { if (event.key === 'Escape' && more.current) { more.current.open = false; more.current.querySelector('summary')?.focus() } }}>
          <summary className="inline-flex h-9 cursor-pointer list-none items-center gap-1.5 rounded-ctl border border-line-2 bg-surface px-3.5 text-sm font-medium text-ink shadow-xs select-none hover:bg-surface-2 focus-visible:shadow-ring focus-visible:outline-none group-open:bg-surface-2 [&::-webkit-details-marker]:hidden">Thêm<AppIcon name="more" size={16}/></summary>
          <div className="absolute top-[calc(100%+6px)] right-0 z-20 grid w-48 animate-pop-in gap-0.5 rounded-xl border border-line bg-surface p-1 shadow-pop">
            <button type="button" className={menuItem} onClick={() => moreView('goals')}><AppIcon name="goal" size={16}/>Mục tiêu</button>
            {canRecurrence && <button type="button" className={menuItem} onClick={() => moreView('recurrences')}><AppIcon name="progress" size={16}/>Lịch lặp</button>}
            <button type="button" className={menuItem} disabled={refreshing} onClick={() => { if (more.current) more.current.open = false; void load() }}><AppIcon name="returned" size={16}/>{refreshing ? 'Đang tải…' : 'Làm mới'}</button>
          </div>
        </details>
      </div>
    </section>

    {error && <Notice><span className="flex flex-wrap items-center justify-between gap-3"><span className="min-w-0 [overflow-wrap:anywhere]">{error}</span><Button size="sm" disabled={refreshing} onClick={() => void load()}>Thử lại</Button></span></Notice>}
    {message && <Notice tone="success" onClose={() => setMessage('')}>{message}</Notice>}
    {creating && <TaskForm key={creating} mode={creating} session={session} options={options} goals={goals} onClose={closePanel} onCreated={async () => { await load(); setMessage(creating === 'task' ? 'Đã giao việc.' : creating === 'goal' ? 'Đã tạo mục tiêu.' : 'Đã tạo lịch lặp.') }}/>}

    {!library && <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:gap-2.5" role="group" aria-label="Tóm tắt việc trong danh sách">
      <StatCard icon="progress" label="Đang làm" srLabel="việc đang làm" tone="info" value={kpi.active} share={share(kpi.active)} active={status === 'in_progress'} onClick={() => pick('in_progress')} hint="Đang thực hiện hoặc làm lại"/>
      <StatCard icon="bell" label="Chờ xác nhận" srLabel="việc chờ xác nhận" tone="warning" value={kpi.waiting} share={share(kpi.waiting)} active={status === 'pending_review'} onClick={() => pick('pending_review')} hint={canReview && review.length ? `${review.length} việc chờ bạn duyệt` : 'Đã gửi kết quả'}/>
      <StatCard icon="calendar" label="Quá hạn" srLabel="việc quá hạn" tone="danger" value={kpi.late} share={share(kpi.late)} active={status === 'overdue'} onClick={() => pick('overdue')} hint={kpi.late ? 'Cần xử lý trước' : 'Không có việc trễ hạn'}/>
      <StatCard icon="check" label="Hoàn thành" srLabel="việc hoàn thành" tone="success" value={kpi.done} share={share(kpi.done)} active={status === 'completed'} onClick={() => pick('completed')} hint={`${Math.round(share(kpi.done) * 100)}% danh sách`}/>
    </div>}

    <section aria-label={library ? (view === 'goals' ? 'Mục tiêu' : 'Lịch lặp') : 'Danh sách việc'} className="min-w-0">
      {view === 'goals' ? <div className="grid gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3"><div className="grid gap-1"><h2 className="text-lg font-semibold text-ink">Mục tiêu</h2><p className="text-[13px] text-ink-3">Tiến độ tính từ các việc liên kết, không nhập tay.</p></div>{canGoals && <Button icon="plus" onClick={event => create('goal', event.currentTarget)}>Thiết lập mục tiêu</Button>}</div>
        {goals.length ? <div className="grid grid-cols-3 gap-4 max-xl:grid-cols-2 max-md:grid-cols-1">{goals.map(goal => <GoalCard key={goal.uuid} goal={goal}/>)}</div> : <div className={surface}><EmptyState icon="goal" title="Chưa có mục tiêu" description={canGoals ? 'Thiết lập mục tiêu rồi liên kết các việc khi giao.' : 'Mục tiêu của công ty và Team sẽ xuất hiện tại đây.'}/></div>}
      </div> : view === 'recurrences' ? <div className="grid gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3"><div className="grid gap-1"><h2 className="text-lg font-semibold text-ink">Lịch lặp</h2><p className="text-[13px] text-ink-3">Quản lý việc định kỳ theo ngày, tuần hoặc tháng.</p></div><Button icon="plus" onClick={event => create('recurrence', event.currentTarget)}>Tạo lịch lặp</Button></div>
        <div className={cx(surface, 'overflow-hidden')}>{recurrences.length ? recurrences.map(item => <RecurrenceRow key={item.uuid} item={item} onRefresh={load}/>) : <EmptyState icon="progress" title="Chưa có lịch lặp" description="Tạo một lịch cho các việc cần thực hiện định kỳ."/>}</div>
      </div> : <div className={cx('grid min-w-0 items-start gap-4', compact && 'xl:grid-cols-[minmax(0,1fr)_minmax(380px,460px)]')}>
        <div className={cx(surface, 'min-w-0 overflow-hidden')}>
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
            <SearchField wrapperClassName="min-w-0 flex-1 basis-64" aria-label="Tìm việc" value={search} placeholder="Tìm tên việc, người thực hiện…" onChange={event => { setSearch(event.target.value); setPage(1) }}/>
            {canReview && review.length > 0 && <Button aria-pressed={view === 'review'} className={cx(view === 'review' && 'border-primary! bg-primary-transparent! text-primary')} onClick={() => changeView(view === 'review' ? (canTeam ? 'team' : 'mine') : 'review')}>Chờ xác nhận ({review.length})</Button>}
          </div>
          {filtersOpen && <div id="task-extra-filters" className="flex animate-pop-in flex-wrap items-end gap-3 border-b border-line bg-surface-2 px-4 py-3 max-sm:grid max-sm:grid-cols-1">
            <label className={label}>Trạng thái<Select value={status} onChange={event => { setStatus(event.target.value); setPage(1) }} className="w-48 max-sm:w-full"><option value="all">Tất cả trạng thái</option><option value="overdue">Quá hạn</option>{Object.entries(statuses).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</Select></label>
            {canTeam && view !== 'mine' && <label className={label}>Người thực hiện<Select value={person} onChange={event => { setPerson(event.target.value); setPage(1) }} className="w-48 max-sm:w-full"><option value="">Tất cả nhân sự</option>{personOptions.map(([uuid, name]) => <option key={uuid} value={uuid}>{name}</option>)}</Select></label>}
            {teamOptions.length > 1 && <label className={label}>Team<Select value={team} onChange={event => { setTeam(event.target.value); setPage(1) }} className="w-44 max-sm:w-full"><option value="">Tất cả Team</option>{teamOptions.map(([uuid, name]) => <option key={uuid} value={uuid}>{name}</option>)}</Select></label>}
            <label className={label}>Sắp xếp<Select value={sort} onChange={event => { setSort(event.target.value); setPage(1) }} className="w-44 max-sm:w-full"><option value="priority">Cần xử lý trước</option><option value="deadline">Hạn gần nhất</option><option value="newest">Mới giao</option></Select></label>
            {filterCount > 0 && <Button variant="ghost" size="sm" icon="close" className="mb-0.5" onClick={() => { resetFilters(); setSort('priority') }}>Xóa bộ lọc</Button>}
          </div>}
          <div className="flex items-center gap-3 border-b border-line px-5 py-2 text-xs text-ink-3 tabular-nums"><p className="flex items-center gap-3"><strong className="font-semibold text-ink-2">{filtered.length} việc</strong>{late > 0 && <span className="inline-flex items-center gap-1.5 font-medium text-danger"><span className="size-1.5 rounded-full bg-danger"/>{late} quá hạn</span>}</p></div>

          {!compact && visibleTasks.length > 0 && <div aria-hidden="true" className="grid grid-cols-[minmax(0,1.8fr)_150px_150px_120px] items-center gap-4 border-b border-line bg-surface-2 px-5 py-2 text-xs font-medium text-ink-2 max-lg:grid-cols-[minmax(0,1fr)_130px_130px] max-md:hidden"><span>Việc / Người thực hiện</span><span>Hạn hoàn thành</span><span>Trạng thái</span><span className="max-lg:hidden">Tiến độ</span></div>}
          <div className="min-w-0">
            {visibleTasks.length ? visibleTasks.map(task => {
              const overdue = isOverdue(task, now)
              const picked = selectedId === task.uuid
              return <button key={task.uuid} type="button" className={cx('work-task group relative grid w-full cursor-pointer items-center gap-x-4 gap-y-1.5 border-0 border-b border-line bg-surface! px-5 py-3 text-left text-ink! transition-colors duration-100 last:border-b-0 hover:bg-surface-2! focus-visible:shadow-[inset_0_0_0_2px_var(--color-primary)] focus-visible:outline-none',
                compact ? 'grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-[minmax(0,1.8fr)_150px_150px_120px] max-lg:grid-cols-[minmax(0,1fr)_130px_130px] max-md:grid-cols-[minmax(0,1fr)_auto]',
                picked && 'bg-primary-transparent! hover:bg-primary-transparent! before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-primary')}
                aria-label={'Xem việc ' + task.title} aria-expanded={picked} aria-controls={picked ? 'task-detail-panel' : undefined}
                onClick={event => { returnFocus.current = event.currentTarget; setCreating(null); setSelectedId(task.uuid) }}>
                <span className={cx('grid min-w-0 gap-0.5', (compact) && 'col-span-full', 'max-md:col-span-full')}>
                  <strong className="text-sm leading-snug font-semibold [overflow-wrap:anywhere] text-ink">{task.title}</strong>
                  <small className="flex min-w-0 items-center gap-1.5 text-xs text-ink-3"><span className="truncate">{task.assignee_name} · {task.team_name}</span>{task.recurrence && <span className="shrink-0 rounded bg-surface-2 px-1.5 text-[10px] font-semibold tracking-wide text-ink-2 uppercase ring-1 ring-line ring-inset">Lặp</span>}</small>
                </span>
                <span className={cx('grid gap-0.5 text-[13px] tabular-nums', overdue ? 'font-medium text-danger' : 'text-ink-2')}>{formatDateTime(task.due_at)}{overdue && <small className="text-[11px] font-semibold tracking-wide uppercase">Quá hạn</small>}</span>
                <span className={cx(compact ? 'col-start-1' : 'max-md:col-start-1')}><Badge tone={taskTone[task.status] ?? 'neutral'}>{task.status_label}</Badge></span>
                <span className={cx('grid gap-1 text-xs text-ink-2 tabular-nums', compact ? 'col-start-2 row-start-2 row-span-2 w-20 self-center' : 'max-lg:hidden max-md:col-start-2 max-md:row-span-2 max-md:row-start-2 max-md:grid max-md:w-16 max-md:self-center')}><strong className="font-semibold text-ink">{task.progress}%</strong><ProgressBar value={task.progress}/></span>
              </button>
            }) : <EmptyState icon="tasks" title={filtering ? 'Không có việc phù hợp' : view === 'review' ? 'Không có việc chờ bạn xác nhận' : 'Chưa có việc trong danh sách này'}
              description={filtering ? 'Đổi bộ lọc để xem lại danh sách.' : view === 'review' ? 'Kết quả được gửi lên sẽ xuất hiện tại đây.' : 'Những việc được giao sẽ xuất hiện tại đây.'}
              action={filtering ? <Button size="sm" onClick={resetFilters}>Xóa bộ lọc</Button> : undefined}/>}
          </div>
          {totalPages > 1 && <nav className="task-pagination flex items-center justify-end gap-2 border-t border-line px-5 py-2.5 text-xs tabular-nums" aria-label="Trang danh sách việc"><span className="mr-auto text-ink-3">Trang <b className="font-semibold text-ink-2">{currentPage}</b>/{totalPages}</span><Button size="sm" icon="chevronLeft" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Trước</Button><Button size="sm" trailing="chevronRight" disabled={currentPage === totalPages} onClick={() => setPage(currentPage + 1)}>Sau</Button></nav>}
        </div>
        {selected && <div id="task-detail-panel" className="min-w-0 max-xl:order-first xl:sticky xl:top-4"><TaskDetail key={selected.uuid} task={selected} goals={goals} onClose={closePanel} onRefresh={load}/></div>}
      </div>}
    </section>
  </div>
}
