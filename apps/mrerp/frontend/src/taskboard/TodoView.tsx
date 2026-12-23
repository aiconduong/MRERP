// To do of Quản lý Task (user 19/12/2026): very simple work, ticked when finished. A Leader picks a person and reads what is left and what was done.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import { AddRow } from '../reports/deskParts'
import { today } from '../reports/period'
import { Tick, repeatLabel } from '../reports/TaskList'
import type { Session } from '../types'
import { Button, EmptyState, Segmented, Skeleton, toast, type IconName } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText } from './api'
import { Avatar, useConfirm } from './shared'
import { Star, TodoDetail } from './TodoDetail'
import { progressOf } from './steps'
import { changed, dayName, daysLate, hm, localDay, todoApi, type Todo, type TodoList, type TodoPatch, type TodoRow } from './todoApi'

type Filter = 'all' | 'open' | 'late'

export function TodoView({ session, tabs, openItem = null }: { session: Session; tabs: ReactNode; openItem?: string | null }) {
  const me = session.employee_uuid ?? ''
  const [team, setTeam] = useState<TodoRow[] | null>(null)
  const [openId, setOpenId] = useState<string | null>(openItem ? me : null)
  const [filter, setFilter] = useState<Filter>('all')
  const [failed, setFailed] = useState('')
  const loadTeam = useCallback(() => { setFailed(''); todoApi.team().then(setTeam).catch((e) => setFailed(errorText(e, 'Chưa tải được To do'))) }, [])
  useEffect(loadTeam, [loadTeam])

  const frame = (body: ReactNode) => <div className="tw flex min-h-[calc(100vh-140px)] flex-col rounded-card border border-line bg-surface shadow-card">{tabs}{body}</div>
  if (failed) return frame(<EmptyState icon="tasks" title={failed} action={<Button onClick={loadTeam}>Tải lại</Button>}/>)
  if (!team) return frame(<Waiting/>)
  if (!team.length) return frame(<PersonTodo id={me} me={me} openItem={openItem}/>)

  const mine = team.find((r) => r.person.id === me), staff = team.filter((r) => r.person.id !== me)
  // Who is behind comes first, who has nothing to do comes last.
  const rank = (r: TodoRow) => r.late ? 0 : r.done < r.total ? 1 : r.total ? 2 : 3
  const left = staff.filter((r) => r.done < r.total), late = staff.filter((r) => r.late)
  const shown = [...(filter === 'open' ? left : filter === 'late' ? late : staff)].sort((a, b) => rank(a) - rank(b))
  const sum = (k: 'done' | 'total') => staff.reduce((a, r) => a + r[k], 0)
  const row = (r: TodoRow, name = r.person.full_name) => <li key={r.person.id}><button type="button" aria-current={openId === r.person.id || undefined} onClick={() => setOpenId(r.person.id)}
    className={cx('flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left', openId === r.person.id ? 'bg-primary-transparent' : 'hover:bg-surface-2')}>
    <Avatar name={r.person.full_name} seed={r.person.username} size={34}/>
    <b className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{name}</b>
    {r.late > 0 && <span className="shrink-0 rounded-full bg-danger-transparent px-2 py-0.5 text-[11px] font-semibold text-danger">Trễ {r.late}</span>}
    {r.total > 0 ? <span className={cx('inline-flex shrink-0 items-center gap-1 text-[13px] font-medium tabular-nums', r.done === r.total ? 'text-success' : 'text-ink-2')}>{r.done === r.total && <AppIcon name="check" size={14}/>}{r.done}/{r.total}</span>
      : <span className="shrink-0 text-xs text-ink-3">Chưa có việc</span>}
  </button></li>

  return frame(<div className="grid flex-1 lg:grid-cols-[minmax(300px,360px)_minmax(0,1fr)]">
    <section aria-label="To do của Team" className={cx('min-w-0 border-line lg:border-r', openId && 'max-lg:hidden')}>
      {mine && <ul className="border-b border-line">{row(mine, 'Việc của tôi')}</ul>}
      <div className="grid gap-3 border-b border-line p-4">
        <p className="text-sm text-ink-2"><b className="text-xl font-semibold text-ink tabular-nums">{sum('done')}/{sum('total')}</b> việc xong hôm nay</p>
        <div className="justify-self-start"><Segmented label="Lọc" value={filter} options={[['all', 'Tất cả'], ['open', `Chưa xong ${left.length}`], ['late', `Trễ ${late.length}`]]} onChange={setFilter}/></div>
      </div>
      {shown.length ? <ul className="divide-y divide-line">{shown.map((r) => row(r))}</ul> : <EmptyState icon="check" title={filter === 'late' ? 'Không ai trễ việc' : 'Mọi người đã xong hết'}/>}
    </section>
    <div className={cx('min-w-0', !openId && 'max-lg:hidden')}>
      {openId ? <PersonTodo key={openId} id={openId} me={me} onBack={() => setOpenId(null)} onChange={loadTeam} openItem={openId === me ? openItem : null}/> : <EmptyState icon="tasks" title="Chọn một người để xem việc"/>}
    </div>
  </div>)
}

const Waiting = () => <div className="grid gap-5 p-5" role="status" aria-label="Đang tải">{[0, 1, 2, 3].map((i) => <div key={i} className="flex items-center gap-3"><Skeleton className="size-5 rounded-full"/><Skeleton className="h-3.5 w-1/2"/></div>)}</div>

/** One person's list. Only they tick it; their Leader adds work to it and reads it. Clicking one opens it beside the list. */
function PersonTodo({ id, me, onBack, onChange, openItem = null }: { id: string; me: string; onBack?: () => void; onChange?: () => void; openItem?: string | null }) {
  const mine = id === me
  const [list, setList] = useState<TodoList | null>(null)
  const [failed, setFailed] = useState('')
  const [openId, setOpenId] = useState<string | null>(openItem)
  const [showDone, setShowDone] = useState(true)
  const [confirm, confirmDialog] = useConfirm()
  const close = useCallback(() => setOpenId(null), [])
  // One change at a time, in order; the list is read again after the last one, and an answer that a newer change has overtaken is dropped.
  const queue = useRef<Promise<void>>(Promise.resolve()), waiting = useRef(0)
  const load = useCallback(() => todoApi.list(id).then((l) => { if (!waiting.current) setList(l); setFailed('') }).catch((e) => setFailed(errorText(e, 'Chưa tải được To do'))), [id])
  useEffect(() => { void load() }, [load])
  const run = (work: () => Promise<unknown>, text = 'Chưa lưu được') => {
    waiting.current++
    queue.current = queue.current.then(async () => {
      try { await work() } catch (e) { toast(errorText(e, text), 'danger') }
      if (--waiting.current === 0) { await load(); onChange?.() }
    })
    return queue.current
  }
  const show = (t: Todo, body: TodoPatch) => setList((l) => {
    if (!l) return l
    if (body.done === undefined) { const put = (x: Todo) => x.id === t.id ? changed(x, body) : x; return { ...l, open: l.open.map(put), done: l.done.map(put) } }
    const next = changed([...l.open, ...l.done].find((x) => x.id === t.id) ?? t, body)
    const open = l.open.filter((x) => x.id !== t.id), done = l.done.filter((x) => x.id !== t.id)
    return body.done ? { ...l, open, done: [next, ...done] } : { ...l, open: [...open, next], done }
  })
  const save = (t: Todo, body: TodoPatch) => { show(t, body); void run(() => todoApi.save(t.id, body)) }

  if (failed) return <EmptyState icon="tasks" title={failed} action={<Button onClick={() => void load()}>Tải lại</Button>}/>
  if (!list) return <Waiting/>
  const now = today(), open = [...list.open].sort((a, b) => Number(b.important) - Number(a.important) || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'))
  const due = open.filter((t) => !t.due_date || t.due_date.slice(0, 10) <= now), later = open.filter((t) => !due.includes(t))
  const days = [...new Set(list.done.map((t) => localDay(t.done_at!)))]
  const shown = [...list.open, ...list.done].find((t) => t.id === openId)
  const line = (t: Todo) => <TodoLine key={t.id} t={t} me={me} owner={id} on={t.id === openId} onOpen={() => setOpenId(t.id === openId ? null : t.id)} onSave={mine ? (body) => save(t, body) : undefined}/>
  const H = 'flex items-center gap-2 px-4 pt-4 pb-1 text-[13px] font-semibold text-ink'

  return <section className="flex h-full flex-1 flex-col" aria-label={mine ? 'Việc của tôi' : `To do của ${list.person.full_name}`}>
    {onBack && <div className={cx('flex items-center gap-3 border-b border-line px-4 py-3', mine && 'lg:hidden')}>
      <button type="button" aria-label="Quay lại danh sách" onClick={onBack} className="-ml-1.5 grid size-8 cursor-pointer place-items-center rounded-lg text-ink-2 hover:bg-surface-2 lg:hidden"><AppIcon name="chevronLeft" size={18}/></button>
      <Avatar name={list.person.full_name} seed={list.person.username} size={34}/>
      <div className="min-w-0"><h3 className="truncate text-[15px] font-semibold text-ink">{mine ? 'Việc của tôi' : list.person.full_name}</h3><p className="truncate text-xs text-ink-3">{list.person.position}</p></div>
    </div>}
    <div className={cx('grid flex-1', shown && 'xl:grid-cols-[minmax(0,1fr)_minmax(320px,380px)]')}>
      <div className="min-w-0 pb-4">
        <section aria-label="Cần làm">
          <h3 className={H}>Cần làm <span className="font-normal text-ink-3 tabular-nums">{due.length}</span></h3>
          <ul className="divide-y divide-line">{due.map(line)}</ul>
          <AddRow label={mine ? 'Thêm việc' : `Giao việc cho ${list.person.full_name}`} ring onAdd={(text) => run(() => todoApi.add(id, text, now), 'Chưa thêm được việc')}/>
        </section>
        {later.length > 0 && <section aria-label="Sắp tới" className="border-t border-line"><h3 className={H}>Sắp tới <span className="font-normal text-ink-3 tabular-nums">{later.length}</span></h3><ul className="divide-y divide-line">{later.map(line)}</ul></section>}
        <section aria-label="Đã hoàn thành" className="border-t border-line">
          <h3><button type="button" aria-expanded={showDone} onClick={() => setShowDone(!showDone)} className={cx(H, 'w-full cursor-pointer text-[13px]! font-semibold!')}>Đã hoàn thành <span className="font-normal text-ink-3 tabular-nums">{list.done.length}</span>
            <span className={cx('text-ink-3 transition-transform', showDone && 'rotate-90')}><AppIcon name="chevronRight" size={14}/></span></button></h3>
          {showDone && days.map((d) => { const of = list.done.filter((t) => localDay(t.done_at!) === d)
            return <div key={d}><h4 className="px-4 pt-2.5 pb-0.5 text-xs font-medium text-ink-3 tabular-nums">{dayName(d)} · {of.length} việc</h4><ul className="divide-y divide-line">{of.map(line)}</ul></div> })}
        </section>
      </div>
      {shown && <div className="min-w-0 xl:border-l xl:border-line"><TodoDetail key={shown.id} t={shown} me={me} owner={id} onClose={close} onSave={(body) => save(shown, body)} onRepeat={(repeat) => void run(() => todoApi.repeat(shown.id, repeat))}
        onFiles={(files) => { for (const f of files) void run(() => todoApi.upload(shown.id, f), `Chưa tải được ${f.name}`) }} onRemoveFile={(f) => void run(() => todoApi.removeFile(shown.id, f), 'Chưa xóa được tệp')}
        onRemove={async () => { if (await confirm(`Xóa "${shown.title}"?`, { danger: true, confirmLabel: 'Xóa' })) { close(); void run(() => todoApi.remove(shown.id), 'Chưa xóa được') } }}/></div>}
    </div>
    {confirmDialog}
  </section>
}

function TodoLine({ t, me, owner, on, onOpen, onSave }: { t: Todo; me: string; owner: string; on: boolean; onOpen: () => void; onSave?: (body: TodoPatch) => void }) {
  const late = t.done ? 0 : daysLate(t), due = t.due_date?.slice(0, 10) ?? null, progress = progressOf(t.steps)
  const bit = (icon: IconName | null, text: ReactNode, label?: string) => <span title={label} className="inline-flex items-center gap-1 tabular-nums">{icon && <AppIcon name={icon} size={12}/>}{text}</span>
  return <li className={cx('flex items-start gap-3 py-1 pr-2 pl-4', on ? 'bg-primary-transparent' : 'hover:bg-surface-2')}>
    <span className="pt-1.5"><Tick done={t.done} text={t.title} onClick={onSave && (() => onSave({ done: !t.done }))}/></span>
    <button type="button" aria-label={`Mở ${t.title}`} aria-expanded={on} onClick={onOpen} className="grid min-w-0 flex-1 cursor-pointer gap-0.5 py-1.5 text-left">
      <span className={cx('text-sm leading-5 break-words', t.done ? 'text-ink-3 line-through' : 'text-ink')}>{t.title}</span>
      <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-ink-3 empty:hidden">
        {t.created_by !== owner && <span>{t.created_by === me ? 'Bạn' : t.creator_name} giao</span>}
        {progress && bit(null, `${progress.percent}% · ${progress.done}/${progress.total} bước`)}
        {late > 0 ? <span className="font-medium text-danger">Trễ {late} ngày</span> : !t.done && due && due !== today() && bit('calendar', dayName(due))}
        {!t.done && t.repeat && bit('repeat', repeatLabel(t.repeat))}
        {!t.done && t.remind_at && new Date(t.remind_at) > new Date() && bit('bell', localDay(t.remind_at) === today() ? hm(t.remind_at) : `${hm(t.remind_at)}, ${dayName(localDay(t.remind_at))}`, 'Nhắc')}
        {t.files.length > 0 && bit('paperclip', t.files.length, `${t.files.length} tệp`)}
        {t.note && bit('note', null, 'Có ghi chú')}
      </span>
    </button>
    {t.done && <time className="pt-2 text-xs text-ink-3 tabular-nums">{hm(t.done_at!)}</time>}
    <Star on={t.important} text={t.title} onClick={onSave && (() => onSave({ important: !t.important }))}/>
  </li>
}
