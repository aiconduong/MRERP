// Quản lý Task (ADR-0145): copy of work.mrecom.vn Tasks.jsx + the group panel of TaskGroups.jsx.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '../types'
import { AppIcon } from '../components/AppIcon'
import { Combobox } from '../ui/combobox'
import { isText, oneOf, useKept } from '../ui/kept'
import { Button, EmptyState, SearchField, Select, Spinner, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText, tb, uploadAll } from './api'
import { KanbanBoard } from './board'
import { GroupFormModal, MembersModal, TypesModal } from './groupForms'
import {
  AssigneeStack, EmojiIcon, INP, Modal, ModalHeader, PRIORITIES, PRIORITY_ICONS, Pagination, STATUSES, formatDue,
  parseDate, priorityInfo, statusInfo, useConfirm, vnIncludes,
} from './shared'
import { TaskDetail, taskBody } from './TaskDetail'
import { TaskModal, type PickedAssignee, type TaskForm } from './TaskModal'
import { StepProgress } from './steps'
import type { TbGroup, TbPerson, TbStatus, TbTask, TbTaskDetail } from './types'

/** ?todo= is in notifications sent while there was a To do screen. */
const urlTask = () => { const q = new URLSearchParams(window.location.search); return q.get('task') || q.get('todo') }
const dropUrl = () => {
  const url = new URL(window.location.href)
  if (!url.searchParams.has('task') && !url.searchParams.has('todo')) return
  url.searchParams.delete('task'); url.searchParams.delete('todo')
  window.history.replaceState(null, '', url)
}
type Layout = 'kanban' | 'list'
type Scope = 'all' | 'mine' | 'given' | 'review'
/** Due filter: open tasks only, by calendar day. */
type Due = '' | 'late' | 'today' | 'week'
const DUES: [Exclude<Due, ''>, string][] = [['late', 'Quá hạn'], ['today', 'Hôm nay'], ['week', '7 ngày tới']]
const isOpen = (t: TbTask) => t.status !== 'done' && t.status !== 'cancelled'
const daysLeft = (t: TbTask) => { if (!t.due_date) return null; const d = parseDate(t.due_date), now = new Date(); return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000) }
const inDue = (t: TbTask, due: Due) => { if (!due) return true; const n = daysLeft(t); return isOpen(t) && n !== null && (due === 'late' ? n < 0 : due === 'today' ? n === 0 : n >= 0 && n <= 7) }
type GroupModal = 'edit' | 'members' | 'types' | null

const ICON_BUTTON = 'relative grid size-9 shrink-0 cursor-pointer place-items-center rounded-ctl border border-line bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink'
/** An icon button with a small panel under it: closed by a click outside or Esc. */
function Panel({ label, icon, on = false, className, children }: { label: string; icon: ReactNode; on?: boolean; className?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    // The lists of Combobox and Select are drawn outside the panel but belong to it.
    // While a Select is open the page takes no pointer, so a press on the panel arrives as one on <html>: its place decides.
    const outside = (e: PointerEvent) => {
      const target = e.target as Element, area = target === document.documentElement ? panel.current?.getBoundingClientRect() : undefined
      if (box.current?.contains(target) || target.closest?.('[data-combobox-popup], [data-select-popup]')) return
      if (area && e.clientX >= area.left && e.clientX <= area.right && e.clientY >= area.top && e.clientY <= area.bottom) return
      setOpen(false)
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', esc) }
  }, [open])
  return <div ref={box} className="relative max-md:static">
    <button type="button" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)} className={cx(ICON_BUTTON, open && 'bg-surface-2 text-ink')}>
      {icon}{on && <span className="absolute -top-1 -right-1 size-2.5 rounded-full bg-primary ring-2 ring-surface"/>}
    </button>
    {open && <div ref={panel} role="group" aria-label={label} className={cx('absolute top-11 right-0 z-20 rounded-lg border border-line bg-surface p-3 shadow-card', className)}>{children(() => setOpen(false))}</div>}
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
  // ADR-0213: F5 keeps the view and the filters (not the page number).
  const [layout, setLayout] = useKept<Layout>(me, 'task.layout', () => window.innerWidth >= 768 ? 'kanban' : 'list', oneOf('kanban', 'list'))
  const [scope, setScope] = useKept<Scope>(me, 'task.scope', () => 'all', oneOf('all', 'mine', 'given', 'review'))
  const [groupId, setGroupId] = useKept<string | null>(me, 'task.group', () => null, isText)
  const [group, setGroup] = useState<TbGroup | null>(null)
  const [typeFilter, setTypeFilter] = useKept(me, 'task.type', () => '', isText)
  const [status, setStatus] = useKept(me, 'task.status', () => '', oneOf(...STATUSES.map((x) => x.key)))
  const [priority, setPriority] = useKept(me, 'task.priority', () => '', oneOf(...PRIORITIES.map((x) => x.key)))
  const [search, setSearch] = useKept(me, 'task.search', () => '', isText)
  const [due, setDue] = useKept<Due>(me, 'task.due', () => '', oneOf(...DUES.map(([key]) => key)))
  const [worker, setWorker] = useKept(me, 'task.worker', () => '', isText)
  const [creator, setCreator] = useKept(me, 'task.creator', () => '', isText)
  const [sort, setSort] = useKept(me, 'task.sort', () => 'due', oneOf('due', 'newest'))
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useKept(me, 'task.perPage', () => 20, oneOf(10, 20, 50, 100))
  const shownGroup = useRef(groupId)
  // Values from before F5, until the data shows they still exist.
  const restoredGroup = useRef(groupId), restored = useRef(true)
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
      setGroup(detail); setGroupTasks(list); restoredGroup.current = null
    } catch (e) {
      // The group kept from before F5 is gone or closed to this person: back to all tasks.
      if (restoredGroup.current === id) { restoredGroup.current = null; if (shownGroup.current === id) setGroupId(null) } else fail(e, 'Không thể tải dữ liệu nhóm')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { void loadTasks(); loadGroups(); tb.people().then(setPeople).catch(() => {}) }, [loadTasks, loadGroups])
  useEffect(() => {
    setGroup(null); setGroupTasks([])
    if (shownGroup.current !== groupId) { shownGroup.current = groupId; setTypeFilter('') }
    if (groupId) void loadGroup(groupId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, loadGroup])
  // Notification link (?task=<uuid>) opens that task, also while the page is already open.
  useEffect(() => {
    const sync = () => { const id = urlTask(); if (id) setDetailId(id) }
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])
  useEffect(() => setPage(1), [scope, status, priority, search, groupId, typeFilter, creator, worker, due, sort])

  const inGroup = !!groupId
  const source = inGroup ? groupTasks : tasks
  // The creator is always an assignee too, so "Tôi giao" = mine to follow (someone else works on it) and "Tôi làm" = the rest.
  const given = (t: TbTask) => t.created_by === me && (t.assignees ?? []).some((a) => a.user_id !== me)
  const inScope = (t: TbTask, key: Scope) => key === 'given' ? given(t) : key === 'mine' ? !given(t) && (!!t.is_assignee || t.created_by === me) : key === 'review' ? !!t.awaits_me : true
  const scoped = source.filter((t) => inGroup ? !typeFilter || t.type_id === typeFilter : inScope(t, scope))
  const filtered = scoped
    .filter((t) => (layout === 'kanban' || !status || t.status === status) && (!priority || t.priority === priority) && (!search || vnIncludes(t.title, search))
      && (!creator || t.created_by === creator) && (!worker || (t.assignees ?? []).some((a) => a.user_id === worker)) && inDue(t, due))
    .sort((a, b) => {
      const newest = parseDate(b.created_at).getTime() - parseDate(a.created_at).getTime()
      if (sort !== 'due') return newest
      const rank = (t: TbTask) => isOpen(t) ? daysLeft(t) ?? 1e6 : 1e7
      return rank(a) - rank(b) || newest
    })
  const paged = filtered.slice((page - 1) * perPage, page * perPage)
  const workers = [...new Map(source.flatMap((t) => (t.assignees ?? []).map((a) => [a.user_id, a.full_name] as const))).entries()]
  const creators = [...new Map(source.map((t) => [t.created_by, t.creator_name || t.creator_username || '—'])).entries()]
  // Once after opening: a person or type kept from before F5 that no task has any more would leave an empty board.
  useEffect(() => {
    if (!restored.current || loading || (groupId && !group)) return
    restored.current = false
    if (worker && !workers.some(([id]) => id === worker)) setWorker('')
    if (creator && !creators.some(([id]) => id === creator)) setCreator('')
    if (typeFilter && !group?.types?.some((x) => x.id === typeFilter)) setTypeFilter('')
  })
  const role = group?.my_role ?? null
  const canManage = admin || role === 'owner'
  const canApprove = admin || role === 'owner' || role === 'admin'
  const extraFilter = !!((layout === 'list' && status) || priority || worker || creator)

  const patch = (updated: Partial<TbTask> & { id: string }) => {
    const merge = (list: TbTask[]) => list.map((t) => t.id === updated.id ? { ...t, ...updated } : t)
    setTasks(merge); setGroupTasks(merge)
  }
  const refresh = () => { void loadTasks(); loadGroups(); if (groupId) void loadGroup(groupId) }

  const createTask = async (form: TaskForm, assignees: PickedAssignee[]) => {
    const made = await tb.createTask({
      title: form.title, description: form.description || null, priority: form.priority, due_date: form.due_date || null,
      group_id: form.group_id || null, type_id: form.type_id || null, custom_fields: form.custom_fields,
      assignee_ids: assignees.map((a) => a.user_id).filter((id) => id !== me), steps: form.steps, attachments_add: form.attachments_add,
    })
    const failed = await uploadAll(made.id, form.files ?? [])
    if (failed.length) toast(`Chưa tải được: ${failed.join(', ')}`, 'danger'); else toast('Đã tạo task')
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
  const navItems: [Scope, ReactNode, string, number][] = ([
    ['all', 'documents', 'Tất cả'], ['mine', 'profile', 'Tôi làm'], ['given', 'send', 'Tôi giao'], ['review', 'check', 'Chờ duyệt'],
  ] as const).map(([key, icon, label]) => [key, <AppIcon name={icon} size={16}/>, label, tasks.filter((t) => isOpen(t) && inScope(t, key)).length])
  const title = inGroup ? group?.name ?? '' : navItems.find(([key]) => key === scope)?.[2] ?? ''

  const NAV = 'flex w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13.5px] whitespace-nowrap'
  const nav = (active: boolean) => cx(NAV, active ? 'bg-surface-2 font-semibold text-ink' : 'font-medium text-ink-2 hover:bg-surface-2 hover:text-ink')
  const count = (n: number | undefined) => !!n && <span className="text-xs font-normal text-ink-3 tabular-nums">{n}</span>

  return <div className="tw flex min-h-[calc(100vh-140px)] overflow-hidden rounded-card border border-line bg-surface shadow-card max-md:flex-col">
    {/* Phone: whose tasks as four equal tabs; the group is a list next to the search. */}
    <div role="group" aria-label="Lọc task" className="grid shrink-0 grid-cols-4 border-b border-line md:hidden">
      {navItems.map(([key, , label, n]) => <button key={key} type="button" aria-pressed={!inGroup && scope === key} onClick={() => selectScope(key)} className={cx('h-12 cursor-pointer border-b-2 px-0 text-center text-[13px] whitespace-nowrap', !inGroup && scope === key ? 'border-primary font-semibold text-ink' : 'border-transparent text-ink-2')}>{label} {count(n)}</button>)}
    </div>
    <aside aria-label="Nhóm tác vụ" className="hidden w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line p-3 md:flex">
      {navItems.map(([key, icon, label, n]) => <button key={key} type="button" aria-pressed={!inGroup && scope === key} onClick={() => selectScope(key)} className={nav(!inGroup && scope === key)}>
        {icon}<span className="flex-1">{label}</span>{count(n)}
      </button>)}
      <div className="mt-3 flex shrink-0 items-center justify-between py-1 pr-1 pl-2.5">
        <span className="text-xs font-medium text-ink-3">Nhóm</span>
        <button type="button" aria-label="Tạo nhóm" title="Tạo nhóm" onClick={() => setNewGroup('work')} className="grid size-7 cursor-pointer place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink"><AppIcon name="plus" size={15}/></button>
      </div>
      {groups.map((g) => <button key={g.id} type="button" aria-pressed={groupId === g.id} onClick={() => setGroupId(g.id)} className={nav(groupId === g.id)}>
        <span className="grid w-4 shrink-0 place-items-center"><EmojiIcon value={g.icon} size={15}/></span><span className="min-w-0 flex-1 truncate">{g.name}</span>{count(g.task_count)}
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
      <header className="relative flex shrink-0 flex-wrap items-center gap-2 px-4 pt-3.5 lg:px-5">
        <h2 className="mr-auto min-w-0 truncate text-lg font-semibold text-ink max-md:hidden">{title}</h2>
        <SearchField aria-label="Tìm task" placeholder="Tìm" value={search} onChange={(e) => setSearch(e.target.value)} wrapperClassName="w-44 max-md:w-auto max-md:min-w-0 max-md:flex-1"/>
        <Panel label="Bộ lọc" icon={FilterIcon} on={extraFilter} className="grid w-60 gap-2 max-md:inset-x-4 max-md:top-[56px] max-md:w-auto">{(close) => <>
          <div className="grid md:hidden">
            <Combobox
              aria-label="Nhóm"
              placeholder="Nhóm"
              value={groupId ?? 'all'}
              display={groupId ? (groups.find((g) => g.id === groupId)?.name ?? '') : ''}
              groups={[{
                label: 'Nhóm',
                options: [
                  { value: 'all', label: 'Tất cả' },
                  ...groups.map((g) => ({ value: g.id, label: g.name })),
                  { value: 'new', label: '+ Tạo nhóm' },
                ],
              }]}
              onValueChange={(val) => {
                if (val === 'new') { close(); setNewGroup('work') }
                else if (val && val !== 'all') setGroupId(val)
                else selectScope('all')
              }}
            />
          </div>
          <Combobox
            aria-label="Người làm"
            placeholder="Người làm"
            value={worker || 'all'}
            display={worker ? (workers.find(([id]) => id === worker)?.[1] ?? '') : ''}
            groups={[{
              label: 'Người làm',
              options: [
                { value: 'all', label: 'Tất cả' },
                ...workers.map(([id, name]) => ({ value: id, label: name || '—' })),
              ],
            }]}
            onValueChange={(val) => setWorker(val === 'all' ? '' : val)}
          />
          <Combobox
            aria-label="Người tạo"
            placeholder="Người tạo"
            value={creator || 'all'}
            display={creator ? (creators.find(([id]) => id === creator)?.[1] ?? '') : ''}
            groups={[{
              label: 'Người tạo',
              options: [
                { value: 'all', label: 'Tất cả' },
                ...creators.map(([id, name]) => ({ value: id, label: name })),
              ],
            }]}
            onValueChange={(val) => setCreator(val === 'all' ? '' : val)}
          />
          <Select aria-label="Ưu tiên" value={priority} onChange={(e) => setPriority(e.target.value)}><option value="">Ưu tiên</option>{PRIORITIES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>
          {layout === 'list' && <Select aria-label="Trạng thái" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Trạng thái</option>{STATUSES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>}
          <Select aria-label="Sắp xếp" value={sort} onChange={(e) => setSort(e.target.value)}><option value="due">Hạn gần nhất trước</option><option value="newest">Mới tạo trước</option></Select>
          {extraFilter && <Button size="sm" onClick={() => { setStatus(''); setPriority(''); setWorker(''); setCreator('') }}>Xóa lọc</Button>}
        </>}</Panel>
        <button type="button" aria-label={layout === 'kanban' ? 'Xem danh sách' : 'Xem bảng'} title={layout === 'kanban' ? 'Xem danh sách' : 'Xem bảng'} onClick={() => setLayout(layout === 'kanban' ? 'list' : 'kanban')} className={ICON_BUTTON}><AppIcon name={layout === 'kanban' ? 'menu' : 'kanban'} size={16}/></button>
        {inGroup && group && <Panel label="Nhóm này" icon={<AppIcon name="more" size={16}/>} className="grid w-44 p-1.5! max-md:top-[56px] max-md:right-4">{(close) => ([
          ['Thành viên', () => setGroupModal('members')], ['Phân loại', () => setGroupModal('types')],
          ...(canManage ? [['Sửa nhóm', () => setGroupModal('edit')], ['Xóa nhóm', deleteGroup]] as const : []),
        ] as const).map(([label, go]) => <button key={label} type="button" onClick={() => { close(); void go() }} className={cx('cursor-pointer rounded-md px-2.5 py-2 text-left text-sm hover:bg-surface-2', label === 'Xóa nhóm' ? 'text-danger' : 'text-ink')}>{label}</button>)}</Panel>}
        <Button variant="primary" onClick={() => setCreating(true)}>+ Task</Button>
        <div role="group" aria-label="Hạn" className="flex w-full items-center gap-1.5">
          {DUES.map(([key, label]) => { const n = scoped.filter((t) => inDue(t, key)).length; return <button key={key} type="button" aria-pressed={due === key} onClick={() => setDue(due === key ? '' : key)} className={cx('inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] whitespace-nowrap max-md:h-10', due === key ? 'border-ink bg-ink text-surface' : 'border-line bg-surface text-ink-2 hover:bg-surface-2')}>{label}{n > 0 && <b className={cx('font-semibold tabular-nums', key === 'late' && due !== key && 'text-danger')}>{n}</b>}</button> })}
        </div>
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
                return <li key={t.id} className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface px-4 py-2.5 max-sm:gap-y-2 hover:border-primary">
                  <button type="button" onClick={() => setDetailId(t.id)} className="min-w-[160px] flex-1 cursor-pointer text-left max-sm:basis-full">
                    <span className="block truncate text-sm font-semibold text-ink">{t.type_name && <span className="mr-1.5 rounded px-1.5 text-xs" style={{ backgroundColor: `${t.type_color}20`, color: t.type_color ?? undefined }}>{t.type_name}</span>}{t.priority !== 'normal' && <span className={cx('mr-1.5', priorityInfo(t.priority).color)} title={priorityInfo(t.priority).label}>{PRIORITY_ICONS[t.priority]}</span>}{t.title}</span>
                  </button>
                  <StepProgress steps={t.steps} compact className="w-44 max-sm:order-last max-sm:w-auto max-sm:min-w-0 max-sm:flex-1"/>
                  <AssigneeStack assignees={t.assignees} max={3}/>
                  {inGroup
                    ? <Select aria-label={`Trạng thái ${t.title}`} value={t.status} onChange={(e) => move(t, e.target.value as TbStatus)} className="w-auto">{STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select>
                    : <span className={cx('rounded-full px-2 py-0.5 text-xs font-medium', state.badge)}>{state.label}</span>}
                  {due && <span className={cx('text-xs whitespace-nowrap', due.color)}>{due.label}</span>}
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
