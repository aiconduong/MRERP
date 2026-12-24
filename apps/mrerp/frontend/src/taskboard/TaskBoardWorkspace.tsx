// Quản lý Task (ADR-0145): copy of work.mrecom.vn Tasks.jsx + the group panel of TaskGroups.jsx.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '../types'
import { AppIcon } from '../components/AppIcon'
import { Button, EmptyState, SearchField, Select, Spinner, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText, tb } from './api'
import { KanbanBoard } from './board'
import { GroupFormModal, MembersModal, TypesModal } from './groupForms'
import {
  AssigneeStack, EmojiIcon, INP, Modal, ModalHeader, PRIORITIES, PRIORITY_ICONS, Pagination, STATUSES, Svg, formatDue,
  parseDate, priorityInfo, statusInfo, useConfirm, vnIncludes,
} from './shared'
import { TaskDetail, taskBody } from './TaskDetail'
import { TaskModal, type PickedAssignee, type TaskForm } from './TaskModal'
import { StepProgress } from './steps'
import type { TbGroup, TbPerson, TbStatus, TbTask, TbTaskDetail } from './types'

const urlTask = () => new URLSearchParams(window.location.search).get('task')
const dropUrl = () => {
  const url = new URL(window.location.href)
  if (!url.searchParams.has('task')) return
  url.searchParams.delete('task')
  window.history.replaceState(null, '', url)
}
type Layout = 'kanban' | 'list'
type Scope = 'all' | 'mine' | 'assigned'
type GroupModal = 'edit' | 'members' | 'types' | null

const ICON_BUTTON = 'relative grid size-9 shrink-0 cursor-pointer place-items-center rounded-ctl border border-line bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink'
/** An icon button with a small panel under it: closed by a click outside or Esc. */
function Panel({ label, icon, on = false, className, children }: { label: string; icon: ReactNode; on?: boolean; className?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', esc) }
  }, [open])
  return <div ref={box} className="relative">
    <button type="button" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)} className={cx(ICON_BUTTON, open && 'bg-surface-2 text-ink')}>
      {icon}{on && <span className="absolute -top-1 -right-1 size-2.5 rounded-full bg-primary ring-2 ring-surface"/>}
    </button>
    {open && <div role="group" aria-label={label} className={cx('absolute top-11 right-0 z-20 rounded-lg border border-line bg-surface p-3 shadow-card', className)}>{children(() => setOpen(false))}</div>}
  </div>
}
const FilterIcon = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>

export function TaskBoardWorkspace({ session }: { session: Session }) {
  const me = session.employee_uuid ?? ''
  const admin = session.rank === 'ceo'
  const [tasks, setTasks] = useState<TbTask[]>([])
  const [groupTasks, setGroupTasks] = useState<TbTask[]>([])
  const [groups, setGroups] = useState<TbGroup[]>([])
  const [people, setPeople] = useState<TbPerson[]>([])
  const [loading, setLoading] = useState(true)
  const [layout, setLayout] = useState<Layout>(() => window.innerWidth >= 768 ? 'kanban' : 'list')
  const [scope, setScope] = useState<Scope>('all')
  const [groupId, setGroupId] = useState<string | null>(null)
  const [group, setGroup] = useState<TbGroup | null>(null)
  const [typeFilter, setTypeFilter] = useState('')
  const [status, setStatus] = useState('')
  const [priority, setPriority] = useState('')
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [creator, setCreator] = useState('')
  const [sort, setSort] = useState('newest')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(20)
  const [creating, setCreating] = useState(false)
  const [newGroup, setNewGroup] = useState<'personal' | 'work' | null>(null)
  const [groupModal, setGroupModal] = useState<GroupModal>(null)
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [detailId, setDetailId] = useState<string | null>(urlTask)
  const [confirm, confirmDialog] = useConfirm()

  const fail = (reason: unknown, fallback?: string) => toast(errorText(reason, fallback), 'danger')
  const loadTasks = useCallback(() => tb.tasks().then(setTasks).catch((e) => fail(e, 'Lỗi tải tasks')).finally(() => setLoading(false)), [])
  const loadGroups = useCallback(() => { tb.groups().then(setGroups).catch((e) => fail(e)) }, [])
  const loadGroup = useCallback(async (id: string) => {
    try {
      const [detail, list] = await Promise.all([tb.group(id), tb.groupTasks(id, {})])
      setGroup(detail); setGroupTasks(list)
    } catch (e) { fail(e, 'Không thể tải dữ liệu nhóm') }
  }, [])

  useEffect(() => { void loadTasks(); loadGroups(); tb.people().then(setPeople).catch(() => {}) }, [loadTasks, loadGroups])
  useEffect(() => {
    setGroup(null); setGroupTasks([]); setTypeFilter('')
    if (groupId) void loadGroup(groupId)
  }, [groupId, loadGroup])
  // Notification link (?task=<uuid>) opens that task, also while the page is already open.
  useEffect(() => {
    const sync = () => { const id = urlTask(); if (id) setDetailId(id) }
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])
  useEffect(() => setPage(1), [scope, status, priority, search, groupId, typeFilter, creator, from, to, sort])

  const inGroup = !!groupId
  const source = inGroup ? groupTasks : tasks
  const scoped = source.filter((t) => inGroup
    ? !typeFilter || t.type_id === typeFilter
    : scope === 'mine' ? t.created_by === me : scope === 'assigned' ? !!t.is_assignee && t.created_by !== me : true)
  const filtered = scoped
    .filter((t) => (!status || t.status === status) && (!priority || t.priority === priority) && (!search || vnIncludes(t.title, search)) && (!creator || t.created_by === creator)
      && (!from || parseDate(t.created_at) >= new Date(`${from}T00:00:00`)) && (!to || parseDate(t.created_at) <= new Date(`${to}T23:59:59`)))
    .sort((a, b) => (sort === 'newest' ? -1 : 1) * (parseDate(a.created_at).getTime() - parseDate(b.created_at).getTime()))
  const paged = filtered.slice((page - 1) * perPage, page * perPage)
  const creators = [...new Map(source.map((t) => [t.created_by, t.creator_name || t.creator_username || '—'])).entries()]
  const role = group?.my_role ?? null
  const canManage = admin || role === 'owner'
  const canApprove = admin || role === 'owner' || role === 'admin'
  const extraFilter = !!(status || priority || from || to || creator || sort !== 'newest')

  const patch = (updated: Partial<TbTask> & { id: string }) => {
    const merge = (list: TbTask[]) => list.map((t) => t.id === updated.id ? { ...t, ...updated } : t)
    setTasks(merge); setGroupTasks(merge)
  }
  const refresh = () => { void loadTasks(); loadGroups(); if (groupId) void loadGroup(groupId) }

  const createTask = async (form: TaskForm, assignees: PickedAssignee[]) => {
    await tb.createTask({
      title: form.title, description: form.description || null, priority: form.priority, due_date: form.due_date || null,
      group_id: form.group_id || null, type_id: form.type_id || null, custom_fields: form.custom_fields,
      assignee_ids: assignees.map((a) => a.user_id).filter((id) => id !== me), steps: form.steps,
    })
    toast('Đã tạo task!')
    refresh()
  }
  const move = async (task: TbTask, next: TbStatus) => {
    patch({ id: task.id, status: next })
    try {
      const updated = await tb.updateTask(task.id, taskBody(task, { status: next }))
      patch(updated)
      if (updated.status === 'review' && next !== 'review') toast('Task chuyển sang Chờ duyệt — Owner nhóm sẽ xác nhận', 'info')
    } catch (e) { patch({ id: task.id, status: task.status }); fail(e, 'Không thể đổi trạng thái') }
  }
  const approve = async (id: string) => {
    try { patch(await tb.approve(id)); toast('✅ Đã duyệt hoàn thành') } catch (e) { fail(e) }
  }
  const reject = async () => {
    if (!rejecting) return
    try { patch(await tb.reject(rejecting, note)); toast('↩ Đã từ chối, task chuyển về Đang làm'); setRejecting(null) } catch (e) { fail(e) }
  }
  const deleteGroup = async () => {
    if (!group || !(await confirm(`Xóa nhóm "${group.name}"? Tất cả task trong nhóm sẽ không còn thuộc nhóm.`, { danger: true, confirmLabel: 'Xóa' }))) return
    try { await tb.deleteGroup(group.id); toast('Đã xóa nhóm'); setGroupId(null); refresh() } catch (e) { fail(e) }
  }

  const selectScope = (next: Scope) => { setScope(next); setGroupId(null) }
  const navItems: [Scope, React.ReactNode, string, number][] = [
    ['all', Svg.clipboard, 'Tất cả', tasks.length],
    ['mine', Svg.user, 'Của tôi', tasks.filter((t) => t.created_by === me).length],
    ['assigned', Svg.pushpin, 'Được giao', tasks.filter((t) => !!t.is_assignee && t.created_by !== me).length],
  ]
  const title = inGroup ? group?.name ?? '' : navItems.find(([key]) => key === scope)?.[2] ?? ''

  const NAV = 'flex w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13.5px] whitespace-nowrap max-md:w-auto max-md:py-1.5'
  const nav = (active: boolean) => cx(NAV, active ? 'bg-surface-2 font-semibold text-ink' : 'font-medium text-ink-2 hover:bg-surface-2 hover:text-ink')
  const count = (n: number | undefined) => !!n && <span className="text-xs font-normal text-ink-3 tabular-nums">{n}</span>

  return <div className="tw flex min-h-[calc(100vh-140px)] overflow-hidden rounded-card border border-line bg-surface shadow-card max-md:flex-col">
    <aside aria-label="Nhóm tác vụ" className="flex w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line p-3 max-md:w-full max-md:flex-row max-md:items-center max-md:overflow-x-auto max-md:border-r-0 max-md:border-b max-md:py-2">
      {navItems.map(([key, icon, label, n]) => <button key={key} type="button" aria-pressed={!inGroup && scope === key} onClick={() => selectScope(key)} className={nav(!inGroup && scope === key)}>
        {icon}<span className="flex-1">{label}</span>{count(n)}
      </button>)}
      <div className="mt-3 flex shrink-0 items-center justify-between py-1 pr-1 pl-2.5 max-md:order-last max-md:mt-0 max-md:p-0">
        <span className="text-xs font-medium text-ink-3 max-md:hidden">Nhóm</span>
        <button type="button" aria-label="Tạo nhóm" title="Tạo nhóm" onClick={() => setNewGroup('work')} className="grid size-7 cursor-pointer place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink"><AppIcon name="plus" size={15}/></button>
      </div>
      {groups.map((g) => <button key={g.id} type="button" aria-pressed={groupId === g.id} onClick={() => setGroupId(g.id)} className={nav(groupId === g.id)}>
        <EmojiIcon value={g.icon} size={16}/><span className="min-w-0 flex-1 truncate">{g.name}</span>{count(g.task_count)}
      </button>)}
    </aside>

    {inGroup && !!group?.types?.length && <div className="hidden w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line bg-surface-2/60 p-2 md:flex">
      <span className="px-1 py-1.5 text-[11px] font-semibold tracking-wider text-ink-3 uppercase">Phân loại</span>
      {[{ id: '', name: 'Tất cả', icon: '☰', color: '#64748b' }, ...group.types].map((t) => <button key={t.id || 'all'} type="button" aria-pressed={typeFilter === t.id}
        onClick={() => setTypeFilter(typeFilter === t.id ? '' : t.id)} className={cx('flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium', typeFilter === t.id ? 'bg-surface text-ink shadow-xs' : 'text-ink-3 hover:bg-surface')}>
        <span className="grid size-5 shrink-0 place-items-center rounded-md" style={{ backgroundColor: `${t.color}20` }}><EmojiIcon value={t.icon} size={13} fallback="📌"/></span>
        <span className="min-w-0 flex-1 truncate">{t.name}</span>
      </button>)}
    </div>}

    <section aria-label={title} className="flex min-w-0 flex-1 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-3.5 lg:px-5">
        <h2 className="mr-auto min-w-0 truncate text-lg font-semibold text-ink">{title} <span className="ml-1 text-sm font-normal text-ink-3 tabular-nums">{filtered.length}</span></h2>
        <SearchField aria-label="Tìm task" placeholder="Tìm" value={search} onChange={(e) => setSearch(e.target.value)} wrapperClassName="w-44 max-sm:order-last max-sm:w-full"/>
        <Panel label="Bộ lọc" icon={FilterIcon} on={extraFilter} className="grid w-64 gap-2">{() => <>
          <Select aria-label="Trạng thái" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Mọi trạng thái</option>{STATUSES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>
          <Select aria-label="Ưu tiên" value={priority} onChange={(e) => setPriority(e.target.value)}><option value="">Mọi mức ưu tiên</option>{PRIORITIES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>
          <Select aria-label="Người tạo" value={creator} onChange={(e) => setCreator(e.target.value)}><option value="">Mọi người tạo</option>{creators.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select>
          <Select aria-label="Sắp xếp" value={sort} onChange={(e) => setSort(e.target.value)}><option value="newest">Mới nhất</option><option value="oldest">Cũ nhất</option></Select>
          <label className="flex items-center gap-2 text-xs text-ink-3"><span className="w-7">Từ</span><input type="date" className={cx(INP, 'min-w-0 flex-1 py-1')} value={from} onChange={(e) => setFrom(e.target.value)}/></label>
          <label className="flex items-center gap-2 text-xs text-ink-3"><span className="w-7">Đến</span><input type="date" className={cx(INP, 'min-w-0 flex-1 py-1')} value={to} onChange={(e) => setTo(e.target.value)}/></label>
          {extraFilter && <Button size="sm" onClick={() => { setStatus(''); setPriority(''); setFrom(''); setTo(''); setCreator(''); setSort('newest') }}>Xóa lọc</Button>}
        </>}</Panel>
        <button type="button" aria-label={layout === 'kanban' ? 'Xem danh sách' : 'Xem bảng'} title={layout === 'kanban' ? 'Xem danh sách' : 'Xem bảng'} onClick={() => setLayout(layout === 'kanban' ? 'list' : 'kanban')} className={ICON_BUTTON}><AppIcon name={layout === 'kanban' ? 'menu' : 'kanban'} size={16}/></button>
        {inGroup && group && <Panel label="Nhóm này" icon={<AppIcon name="more" size={16}/>} className="grid w-44 p-1.5!">{(close) => ([
          ['Thành viên', () => setGroupModal('members')], ['Phân loại', () => setGroupModal('types')],
          ...(canManage ? [['Sửa nhóm', () => setGroupModal('edit')], ['Xóa nhóm', deleteGroup]] as const : []),
        ] as const).map(([label, go]) => <button key={label} type="button" onClick={() => { close(); void go() }} className={cx('cursor-pointer rounded-md px-2.5 py-2 text-left text-sm hover:bg-surface-2', label === 'Xóa nhóm' ? 'text-danger' : 'text-ink')}>{label}</button>)}</Panel>}
        <Button variant="primary" onClick={() => setCreating(true)}>+ Task</Button>
      </header>

      <div className="min-h-0 flex-1 overflow-auto p-4 lg:p-5">
        {loading || (inGroup && !group) ? <div className="grid h-40 place-items-center"><Spinner size={28}/></div>
          : filtered.length === 0 ? <EmptyState icon="tasks" title={source.length === 0 ? 'Chưa có task' : 'Không thấy task'}/>
          : layout === 'kanban' ? <KanbanBoard tasks={filtered} onOpen={(t) => setDetailId(t.id)} onMove={move}/>
          : <>
            <ul className="grid gap-2">
              {paged.map((t) => {
                const due = formatDue(t.due_date, t.status, t.completed_at)
                const state = statusInfo(t.status)
                return <li key={t.id} className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface px-4 py-2.5 hover:border-primary">
                  <button type="button" onClick={() => setDetailId(t.id)} className="min-w-[160px] flex-1 cursor-pointer text-left">
                    <span className="block truncate text-sm font-semibold text-ink">{t.type_name && <span className="mr-1.5 rounded px-1.5 text-xs" style={{ backgroundColor: `${t.type_color}20`, color: t.type_color ?? undefined }}>{t.type_name}</span>}{t.priority !== 'normal' && <span className={cx('mr-1.5', priorityInfo(t.priority).color)} title={priorityInfo(t.priority).label}>{PRIORITY_ICONS[t.priority]}</span>}{t.title}</span>
                  </button>
                  <StepProgress steps={t.steps} compact className="w-44 max-sm:order-last max-sm:w-full"/>
                  <AssigneeStack assignees={t.assignees} max={3}/>
                  {inGroup
                    ? <Select aria-label={`Trạng thái ${t.title}`} value={t.status} onChange={(e) => move(t, e.target.value as TbStatus)} className="w-auto">{STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select>
                    : <span className={cx('rounded-full px-2 py-0.5 text-xs font-medium', state.badge)}>{state.label}</span>}
                  {due && <span className={cx('text-xs max-sm:hidden', due.color)}>{due.label}</span>}
                  {(t.comment_count ?? 0) > 0 && <span className="inline-flex items-center gap-0.5 text-xs text-ink-3 max-sm:hidden"><AppIcon name="comment" size={12}/>{t.comment_count}</span>}
                  {inGroup && t.status === 'review' && canApprove && <span className="flex gap-1">
                    <Button size="sm" variant="primary" onClick={() => approve(t.id)}>Duyệt</Button>
                    <Button size="sm" onClick={() => { setNote(''); setRejecting(t.id) }}>Từ chối</Button>
                  </span>}
                </li>
              })}
            </ul>
            <Pagination page={page} perPage={perPage} total={filtered.length} onPage={setPage} onPerPage={(v) => { setPerPage(v); setPage(1) }}/>
          </>}
      </div>
    </section>

    {creating && <TaskModal task={groupId ? { group_id: groupId } : undefined} people={people} currentUserId={me} onSave={createTask} onClose={() => setCreating(false)}/>}
    {detailId && <TaskDetail taskId={detailId} people={people} currentUserId={me} currentUserName={session.display_name ?? ''} isAdmin={admin}
      onClose={() => { setDetailId(null); dropUrl() }}
      onUpdate={(updated: TbTaskDetail) => patch(updated)}
      onDelete={(id) => { setTasks((l) => l.filter((t) => t.id !== id)); setGroupTasks((l) => l.filter((t) => t.id !== id)); loadGroups() }}/>}
    {newGroup && <GroupFormModal defaultCategory={newGroup} onClose={() => setNewGroup(null)} onSave={(g) => { setNewGroup(null); loadGroups(); setGroupId(g.id) }}/>}
    {group && groupModal === 'edit' && <GroupFormModal initial={group} onClose={() => setGroupModal(null)} onSave={() => { setGroupModal(null); refresh() }}/>}
    {group && groupModal === 'members' && <MembersModal group={group} people={people} canManage={canManage} onClose={() => setGroupModal(null)} onUpdated={refresh}/>}
    {group && groupModal === 'types' && <TypesModal group={group} canManage={canManage} onClose={() => setGroupModal(null)} onUpdated={refresh}/>}
    {rejecting && <Modal onClose={() => setRejecting(null)} className="max-w-md">
      <ModalHeader title="↩ Từ chối task" subtitle="Task sẽ chuyển về trạng thái Đang làm" onClose={() => setRejecting(null)}/>
      <div className="grid gap-3 p-5">
        <textarea className={INP} rows={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)} aria-label="Lý do từ chối (tuỳ chọn)" placeholder="VD: Cần bổ sung thêm thông tin, chưa đạt yêu cầu..."/>
        <div className="flex gap-2"><Button className="flex-1" onClick={() => setRejecting(null)}>Hủy</Button><Button className="flex-1" variant="danger" onClick={reject}>Xác nhận từ chối</Button></div>
      </div>
    </Modal>}
    {confirmDialog}
  </div>
}
