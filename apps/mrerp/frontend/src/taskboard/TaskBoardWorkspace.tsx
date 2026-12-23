// Quản lý Task (ADR-0145): copy of work.mrecom.vn Tasks.jsx + the group panel of TaskGroups.jsx.
import { useCallback, useEffect, useState } from 'react'
import type { Session } from '../types'
import { Button, EmptyState, SearchField, Segmented, Select, Spinner, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText, tb } from './api'
import { KanbanBoard } from './board'
import { GroupFormModal, MembersModal, TypesModal } from './groupForms'
import {
  AssigneeStack, EmojiIcon, INP, Modal, ModalHeader, PRIORITIES, PRIORITY_ICONS, Pagination, STATUSES, Svg, formatDue, formatStamp,
  parseDate, priorityInfo, statusInfo, useConfirm, vnIncludes,
} from './shared'
import { TaskDetail, taskBody } from './TaskDetail'
import { TodoView } from './TodoView'
import { TaskModal, type PickedAssignee, type TaskForm } from './TaskModal'
import { StepProgress } from './steps'
import type { TbGroup, TbPerson, TbStatus, TbTask, TbTaskDetail } from './types'

const urlTask = () => new URLSearchParams(window.location.search).get('task')
const urlTodo = () => new URLSearchParams(window.location.search).get('todo')
const dropUrl = (name: 'task' | 'todo') => {
  const url = new URL(window.location.href)
  if (!url.searchParams.has(name)) return
  url.searchParams.delete(name)
  window.history.replaceState(null, '', url)
}
type View = 'kanban' | 'list' | 'todo'
const VIEW_KEY = 'mre-task-view'
/** Whoever works from the To do finds it open again. */
const defaultView = (): View => { if (urlTodo()) return 'todo'; try { if (window.localStorage.getItem(VIEW_KEY) === 'todo' && !urlTask()) return 'todo' } catch { /* this page only */ } return window.innerWidth >= 768 ? 'kanban' : 'list' }
type Scope = 'all' | 'mine' | 'assigned'
type GroupModal = 'edit' | 'members' | 'types' | null

export function TaskBoardWorkspace({ session }: { session: Session }) {
  const me = session.employee_uuid ?? ''
  const admin = session.rank === 'ceo'
  const [tasks, setTasks] = useState<TbTask[]>([])
  const [groupTasks, setGroupTasks] = useState<TbTask[]>([])
  const [groups, setGroups] = useState<TbGroup[]>([])
  const [people, setPeople] = useState<TbPerson[]>([])
  const [loading, setLoading] = useState(true)
  const [view, setView] = useState<View>(defaultView)
  /** How the Task tab is laid out, kept while the To do is open. */
  const [layout, setLayout] = useState<'kanban' | 'list'>(() => window.innerWidth >= 768 ? 'kanban' : 'list')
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
  /** Work given in the To do: its notification (?todo=) opens it in the reader's own list. */
  const [todoLink, setTodoLink] = useState(() => ({ id: urlTodo(), n: 0 }))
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
    const sync = () => {
      const id = urlTask(); if (id) setDetailId(id)
      const todo = urlTodo()
      if (todo) { setDetailId(null); setView('todo'); setTodoLink((l) => ({ id: todo, n: l.n + 1 })); dropUrl('todo') }
    }
    dropUrl('todo')
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])
  useEffect(() => setPage(1), [scope, status, priority, search, groupId, typeFilter, creator, from, to, sort])

  const inGroup = !!groupId
  const source = inGroup ? groupTasks : tasks
  const scoped = source.filter((t) => inGroup
    ? (!typeFilter || t.type_id === typeFilter) && (!priority || t.priority === priority)
    : scope === 'mine' ? t.created_by === me : scope === 'assigned' ? !!t.is_assignee && t.created_by !== me : true)
  const filtered = scoped
    .filter((t) => (!status || t.status === status) && (!search || vnIncludes(t.title, search)) && (!creator || t.created_by === creator)
      && (!from || parseDate(t.created_at) >= new Date(`${from}T00:00:00`)) && (!to || parseDate(t.created_at) <= new Date(`${to}T23:59:59`)))
    .sort((a, b) => (sort === 'newest' ? -1 : 1) * (parseDate(a.created_at).getTime() - parseDate(b.created_at).getTime()))
  const paged = filtered.slice((page - 1) * perPage, page * perPage)
  const creators = [...new Map(source.map((t) => [t.created_by, t.creator_name || t.creator_username || '—'])).entries()]
  const role = group?.my_role ?? null
  const canManage = admin || role === 'owner'
  const canApprove = admin || role === 'owner' || role === 'admin'
  const extraFilter = !!(from || to || creator || sort !== 'newest')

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

  const selectScope = (next: Scope) => { setScope(next); setGroupId(null); setStatus('') }
  const navItems: [Scope, React.ReactNode, string, number][] = [
    ['all', Svg.clipboard, 'Tất cả', tasks.length],
    ['mine', Svg.user, 'Cá nhân', tasks.filter((t) => t.created_by === me).length],
    ['assigned', Svg.pushpin, 'Được chỉ định', tasks.filter((t) => !!t.is_assignee && t.created_by !== me).length],
  ]
  const owned = groups.filter((g) => g.my_role === 'owner')
  const sections: [string, 'personal' | 'work' | null, TbGroup[]][] = [
    ['Cá nhân', 'personal', owned.filter((g) => g.category !== 'work')],
    ['Công việc', 'work', owned.filter((g) => g.category === 'work')],
    ['Được chia sẻ', null, groups.filter((g) => g.my_role !== 'owner')],
  ]
  const title = inGroup ? group?.name ?? '' : scope === 'mine' ? 'Cá nhân' : scope === 'assigned' ? 'Được chỉ định' : 'Tất cả Task'

  const groupButton = (g: TbGroup) => <button key={g.id} type="button" aria-pressed={groupId === g.id} onClick={() => { setGroupId(g.id); setStatus('') }}
    className={cx('flex w-full cursor-pointer items-center gap-2.5 rounded-md border px-2.5 py-1.5 text-left', groupId === g.id ? 'border-line bg-surface-2' : 'border-transparent hover:bg-surface-2')}>
    <span className="grid size-7 shrink-0 place-items-center rounded-md" style={{ backgroundColor: `${g.color}20` }}><EmojiIcon value={g.icon} size={16}/></span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-medium text-ink">{g.name}</span>
      <span className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-3">{Svg.users} {g.member_count || 0}{(g.task_count || 0) > 0 && <span>· {g.task_count} task</span>}</span>
    </span>
  </button>

  const changeView = (next: View) => { setView(next); try { window.localStorage.setItem(VIEW_KEY, next) } catch { /* this page only */ } }
  const onTodo = view === 'todo' && !detailId
  // Two kinds of work are two tabs; Trello and Danh sách are two layouts of the same Task, so they sit inside that tab.
  const tabs = <div role="tablist" aria-label="Loại việc" className="flex shrink-0 gap-1 border-b border-line px-2 lg:px-3">
    {([['todo', 'To do', onTodo], [layout, 'Task', !onTodo]] as const).map(([key, label, on]) => <button key={label} role="tab" type="button" aria-selected={on} onClick={() => changeView(key)}
      className={cx('-mb-px inline-flex h-11 cursor-pointer items-center border-b-2 px-3 text-sm whitespace-nowrap transition-colors', on ? 'border-primary font-semibold text-ink' : 'border-transparent font-medium text-ink-2 hover:text-ink')}>{label}</button>)}
  </div>
  if (onTodo) return <TodoView key={todoLink.n} openItem={todoLink.id} session={session} tabs={tabs}/>

  return <div className="tw flex min-h-[calc(100vh-140px)] flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card">{tabs}<div className="flex min-h-0 flex-1 max-md:flex-col">
    <aside aria-label="Nhóm tác vụ" className="flex w-56 shrink-0 flex-col overflow-y-auto border-r border-line py-3 max-md:max-h-56 max-md:w-full max-md:border-r-0 max-md:border-b">
      <div className="grid gap-0.5 px-3">
        {navItems.map(([key, icon, label, count]) => {
          const active = !inGroup && scope === key
          return <button key={key} type="button" aria-pressed={active} onClick={() => selectScope(key)}
            className={cx('flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13.5px] font-medium', active ? 'bg-ink text-white' : 'text-ink hover:bg-surface-2')}>
            {icon}<span className="flex-1">{label}</span><span className={cx('text-xs tabular-nums', active ? 'text-white/70' : 'text-ink-3')}>{count}</span>
          </button>
        })}
      </div>
      {sections.map(([label, category, list]) => (category || list.length > 0) && <div key={label} className="mt-4">
        <div className="mb-1 flex items-center justify-between px-4">
          <span className="text-[11px] font-semibold tracking-wider text-ink-3 uppercase">{label}</span>
          {category && <button type="button" aria-label={`Tạo nhóm ${label}`} title="Tạo nhóm mới" onClick={() => setNewGroup(category)} className="grid size-5 cursor-pointer place-items-center rounded-md bg-ink text-xs text-white hover:bg-primary">+</button>}
        </div>
        <div className="grid gap-0.5 px-3">{list.length === 0 ? <p className="px-3 py-1.5 text-xs text-ink-3">Chưa có nhóm nào</p> : list.map(groupButton)}</div>
      </div>)}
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
      <header className="shrink-0 border-b border-line px-4 py-3.5 lg:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-ink">{inGroup && group && <EmojiIcon value={group.icon} size={18}/>} {title}</h2>
            <p className="text-xs text-ink-3">{filtered.length} task · {filtered.filter((t) => t.status !== 'done').length} đang mở{inGroup && group ? ` · ${group.member_count ?? group.members?.length ?? 0} thành viên` : ''}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {inGroup && group && <>
              <Button size="sm" onClick={() => setGroupModal('members')}>Thành viên</Button>
              <Button size="sm" onClick={() => setGroupModal('types')}>Phân loại</Button>
              {canManage && <><Button size="sm" onClick={() => setGroupModal('edit')}>Cài đặt nhóm</Button><Button size="sm" variant="danger" onClick={deleteGroup}>Xóa nhóm</Button></>}
            </>}
            <span className="max-sm:hidden"><Segmented label="Cách xem" value={layout} options={[['kanban', 'Trello', 'kanban'], ['list', 'Danh sách', 'menu']]} onChange={(v) => { setLayout(v); changeView(v) }}/></span>
            <Button size="sm" variant="primary" onClick={() => setCreating(true)}>+ Tạo task</Button>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2 overflow-x-auto">
          {STATUSES.map((s) => <button key={s.key} type="button" aria-pressed={status === s.key} onClick={() => setStatus(status === s.key ? '' : s.key)}
            className={cx('flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap', status === s.key ? 'border-ink bg-ink text-white' : 'border-line bg-surface text-ink hover:bg-surface-2')}>
            <span className={cx('size-1.5 rounded-full', s.dot)}/>{s.label} <span className="font-semibold opacity-70">{scoped.filter((t) => t.status === s.key).length}</span>
          </button>)}
          <SearchField aria-label="Tìm task" placeholder="Tìm task..." value={search} onChange={(e) => setSearch(e.target.value)} wrapperClassName="ml-auto min-w-[160px] max-w-xs flex-1"/>
        </div>
        <div className="mt-2 flex items-center gap-2 overflow-x-auto text-xs text-ink-3">
          {inGroup && <Select aria-label="Ưu tiên" value={priority} onChange={(e) => setPriority(e.target.value)} className="w-auto shrink-0">
            <option value="">Tất cả ưu tiên</option>{PRIORITIES.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </Select>}
          <label className="flex shrink-0 items-center gap-1.5">Từ <input type="date" className={cx(INP, 'w-auto py-1')} value={from} onChange={(e) => setFrom(e.target.value)}/></label>
          <label className="flex shrink-0 items-center gap-1.5">Đến <input type="date" className={cx(INP, 'w-auto py-1')} value={to} onChange={(e) => setTo(e.target.value)}/></label>
          <Select aria-label="Người tạo" value={creator} onChange={(e) => setCreator(e.target.value)} className="w-auto shrink-0">
            <option value="">👤 Tất cả người tạo</option>{creators.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
          <Select aria-label="Sắp xếp" value={sort} onChange={(e) => setSort(e.target.value)} className="w-auto shrink-0">
            <option value="newest">↓ Mới nhất</option><option value="oldest">↑ Cũ nhất</option>
          </Select>
          {extraFilter && <Button size="sm" onClick={() => { setFrom(''); setTo(''); setCreator(''); setSort('newest') }}>✕ Xóa bộ lọc</Button>}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-auto p-4 lg:p-5">
        {loading || (inGroup && !group) ? <div className="grid h-40 place-items-center"><Spinner size={28}/></div>
          : filtered.length === 0 ? <EmptyState icon="tasks" title={source.length === 0 ? 'Chưa có task nào' : 'Không có task phù hợp'}
            description={source.length === 0 ? undefined : 'Thử điều chỉnh bộ lọc'}
            action={source.length === 0 ? <Button variant="primary" onClick={() => setCreating(true)}>+ Tạo task</Button> : undefined}/>
          : layout === 'kanban' ? <KanbanBoard tasks={filtered} onOpen={(t) => setDetailId(t.id)} onMove={move}/>
          : <>
            <ul className="grid gap-2">
              {paged.map((t) => {
                const due = formatDue(t.due_date, t.status, t.completed_at)
                const state = statusInfo(t.status)
                return <li key={t.id} className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface px-4 py-2.5 hover:border-primary">
                  <span className={cx('w-6 shrink-0 text-center text-sm font-bold', priorityInfo(t.priority).color)} title={priorityInfo(t.priority).label}>{PRIORITY_ICONS[t.priority]}</span>
                  <button type="button" onClick={() => setDetailId(t.id)} className="min-w-[160px] flex-1 cursor-pointer text-left">
                    <span className="block truncate text-sm font-semibold text-ink">{t.type_name && <span className="mr-1.5 rounded px-1.5 text-xs" style={{ backgroundColor: `${t.type_color}20`, color: t.type_color ?? undefined }}>{t.type_name}</span>}{t.title}</span>
                    {t.description && <span className="block truncate text-xs text-ink-3">{t.description}</span>}
                  </button>
                  <StepProgress steps={t.steps} compact className="w-44 max-sm:order-last max-sm:w-full"/>
                  <AssigneeStack assignees={t.assignees} max={3}/>
                  <span className="hidden text-right text-[10px] leading-tight text-ink-3 md:block">🗓 {formatStamp(t.created_at)}{t.completed_at && <><br/><span className="text-success">✅ {formatStamp(t.completed_at)}</span></>}</span>
                  {inGroup
                    ? <Select aria-label={`Trạng thái ${t.title}`} value={t.status} onChange={(e) => move(t, e.target.value as TbStatus)} className="w-auto">{STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select>
                    : <span className={cx('rounded-full px-2 py-0.5 text-xs font-medium', state.badge)}>{state.label}</span>}
                  {due && <span className={cx('text-xs max-sm:hidden', due.color)}>{due.label}</span>}
                  {(t.comment_count ?? 0) > 0 && <span className="text-xs text-ink-3">💬 {t.comment_count}</span>}
                  {inGroup && t.status === 'review' && canApprove && <span className="flex gap-1">
                    <Button size="sm" variant="primary" onClick={() => approve(t.id)}>✅ Duyệt</Button>
                    <Button size="sm" onClick={() => { setNote(''); setRejecting(t.id) }}>↩ Từ chối</Button>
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
      onClose={() => { setDetailId(null); dropUrl('task') }}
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
  </div></div>
}
