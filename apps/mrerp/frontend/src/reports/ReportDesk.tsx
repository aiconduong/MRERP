// Báo cáo: what each person owes their Leader every day, week and month. The checklist is their own work in Quản lý Task.
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import type { DocPerson } from '../docs/api'
import { PersonSearch } from '../docs/sharing'
import { errorText, tb } from '../taskboard/api'
import { Avatar, INP, Modal, ModalHeader, fileIcon, formatFileSize } from '../taskboard/shared'
import { TaskDetail, taskBody } from '../taskboard/TaskDetail'
import type { TbPerson } from '../taskboard/types'
import type { Session } from '../types'
import { oneOf, useKept } from '../ui/kept'
import { Button, EmptyState, Segmented, Skeleton, surface, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import type { ReportKind } from './api'
import type { ReportGoal } from './CheckinPanel'
import { deskApi, notOwed, type Desk, type DeskMode, type DeskPeriod, type DeskRole, type DeskTask, type RoleKind } from './deskApi'
import { AddRow, Chip, clock, dueText, optional, taskDone } from './deskParts'
import { KIND, isStart, periodLabel, startOf, step, today } from './period'
import { RepeatPick, Tick, repeatLabel } from './TaskList'
import { ROLE, RoleReport } from './RoleReport'
import { ReportBody, TeamReports } from './TeamReports'

const KINDS: ReportKind[] = ['day', 'week', 'month']
const FREE: Record<ReportKind, string> = { day: 'Hôm nay bạn đã làm gì?', week: 'Tuần này bạn đã làm gì?', month: 'Tháng này bạn đã làm gì?' }
type Moves = { kind: ReportKind; start: string; onMove: (k: ReportKind, s: string) => void }

export function ReportDesk({ session, role, target, onSent, onBoard }: { session: Session; role: DeskRole; target: (ReportGoal & { revision: number }) | null; onSent: () => void; onBoard: () => void }) {
  // ADR-0213: F5 keeps the tab and the period; the current period is not kept, so F5 after midnight opens the new day.
  const me = session.employee_uuid ?? ''
  const [picked, setView] = useKept<'team' | 'mine' | null>(me, 'reports.view', () => null, oneOf('team', 'mine'))
  const [person, setPerson] = useState<string | null>(null)
  const [kind, setKind] = useKept<ReportKind>(me, 'reports.kind', () => 'day', oneOf(...KINDS))
  const [start, setStart] = useKept(me, 'reports.start', () => startOf(kind, today()), (v) => isStart(kind, v))
  // Ads and Test people open on their own daily report; day / week / month sit behind "Báo cáo khác".
  const [tab, setTab] = useKept<RoleKind | 'other' | null>(me, 'reports.tab', () => null, oneOf('ads', 'test', 'other'))
  const mineKinds = role.kinds ?? [], teamKinds = role.team_kinds ?? []
  const kinds = (['ads', 'test'] as const).filter((k) => mineKinds.includes(k) || teamKinds.includes(k)), at = tab === 'other' || (tab && kinds.includes(tab)) ? tab : kinds[0] ?? 'other'
  optional.on = !!role.optional
  const reads = role.leads || role.reads, view = (target || (reads && role.owes) ? picked : null) ?? (role.leads || !role.owes ? 'team' : 'mine')
  const move = (k: ReportKind, s: string) => { setKind(k); setStart(s, startOf(k, today())) }
  const moves: Moves = { kind, start, onMove: (k, s) => { move(k, s); setPerson(null) } }
  // From a notification or a check-in of Lịch.
  useEffect(() => {
    if (!target) return
    const go = (k: ReportKind, s: string, who: string | null) => { setTab('other'); move(k, s); setPerson(who); setView(who ? 'team' : 'mine') }
    if (target.write) go(target.write.kind, target.write.start, null)
    else if (target.uuid) deskApi.open(target.uuid).then((r) => go(r.kind, r.start, r.mine ? null : r.person_id)).catch((e) => toast(errorText(e, 'Không mở được báo cáo'), 'danger'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target])
  const swap = reads && role.owes && <Segmented label="Xem" value={view} options={[['team', role.leads ? 'Team tôi' : 'Gửi cho tôi'], ['mine', 'Báo cáo của tôi']]} onChange={setView}/>
  const team = <TeamReports {...moves} me={me} kinds={role.leads ? teamKinds : []} openId={person} onOpen={setPerson} tabs={role.leads && swap}/>, mine = <Mine {...moves} session={session} onSent={onSent} onBoard={onBoard}/>
  // A Leader reads everyone in one list; the tabs are for those who write Ads / Test reports.
  if (role.leads) return <div className="tw grid gap-4">{view === 'team' ? team : <>{swap && <div className="flex justify-end">{swap}</div>}{mine}</>}</div>
  const tabs = kinds.length > 0 && <Segmented label="Nhóm báo cáo" value={at} options={[...kinds.map((k) => [k, ROLE[k].title] as const), ['other', 'Báo cáo khác'] as const]} onChange={setTab}/>
  return <div className="tw grid gap-4">
    {at === 'other' && (tabs || swap) && <div className="flex flex-wrap items-center justify-between gap-2">
      {tabs}
      {swap}
    </div>}
    {at !== 'other' ? <RoleReport key={at} kind={at} me={me} writes={mineKinds.includes(at)} leads={teamKinds.includes(at)} onSent={onSent} tabs={tabs}/>
      : !reads && !role.owes ? <div className={surface}><EmptyState icon="feed" title="Bạn không phải gửi báo cáo"/></div>
      : view === 'team' ? team : mine}
  </div>
}

function Mine({ session, kind, start, onMove, onSent, onBoard }: Moves & { session: Session; onSent: () => void; onBoard: () => void }) {
  const me = session.employee_uuid ?? ''
  const [desk, setDesk] = useState<Desk | null>(null)
  const [failed, setFailed] = useState('')
  const [people, setPeople] = useState<TbPerson[]>([])
  const [issues, setIssues] = useState('')
  const [text, setText] = useState('')
  const [openTask, setOpenTask] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)
  const input = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    const mine = ++seq.current
    setFailed('')
    try {
      const d = await deskApi.mine(kind, start)
      if (mine !== seq.current) return
      setDesk(d)
      return d
    } catch (reason) { if (mine === seq.current) setFailed(errorText(reason, 'Chưa tải được báo cáo')) }
  }, [kind, start])
  useEffect(() => { setDesk((d) => d && { ...d, work: [], next: [], report: null, files: [] }); void load().then((d) => { if (d) { setIssues(d.issues); setText(d.text) } }) }, [load])
  useEffect(() => { tb.people().then(setPeople).catch(() => {}) }, [])

  const now = startOf(kind, today())
  const fail = (reason: unknown, text: string) => { toast(errorText(reason, text), 'danger'); void load() }
  const run = async (job: Promise<Desk>, text: string) => { try { setDesk(await job) } catch (reason) { fail(reason, text) } }
  const tick = async (t: DeskTask) => {
    const status = taskDone(t) ? 'in_progress' as const : 'done' as const
    setDesk((d) => d && { ...d, work: d.work.map((x) => x.id === t.id ? { ...x, status } : x) })
    try {
      const r = await tb.updateTask(t.id, taskBody(t, { status }))
      if (r.status === 'review') toast('Đã báo xong, chờ duyệt', 'info')
      void load()
    } catch (reason) { fail(reason, 'Chưa lưu được') }
  }
  const add = async (title: string, due_date: string) => {
    try { await tb.createTask({ title, description: null, priority: 'normal', due_date, group_id: null, type_id: null }); await load() } catch (reason) { fail(reason, 'Chưa thêm được việc') }
  }
  const submit = async () => {
    setBusy(true)
    try {
      await deskApi.save(kind, start, { issues, text })
      const d = await deskApi.send(kind, start)
      setDesk(d)
      toast(`Đã gửi báo cáo cho ${d.leader?.full_name}`)
      onSent()
    } catch (reason) { fail(reason, 'Chưa gửi được') }
    setBusy(false)
  }

  if (failed) return <div className={surface}><EmptyState icon="feed" title={failed} action={<Button onClick={() => void load()}>Tải lại</Button>}/></div>
  const ready = desk && desk.period.kind === kind && desk.period.start === start ? desk : null
  const r = ready?.report
  const free = ready?.mode === 'text'
  // Written freely, the report is the text; work given by someone else still has to be ticked.
  const work = (ready?.work ?? []).filter((t) => !free || t.created_by !== me), next = free ? [] : ready?.next ?? []
  // A period that is over keeps the report as it was sent.
  const closed = !!r && start < now
  const done = closed ? ready.period.done : work.filter(taskDone).length, total = closed ? ready.period.total : work.length
  // The Leader holds the list as it was sent: anything changed since has to be sent again.
  const same = !!r && !!ready && r.mode === ready.mode && (!free || r.text === text.trim()) && r.issues === issues.trim() && r.files.length === ready.files.length && r.tasks.length === total
    && work.every((t) => r.tasks.some((x) => x.id === t.id && x.title === t.title && (x.done || !!x.review) === taskDone(t) && x.times?.done === t.times?.done))
    && r.next.join('\n') === next.map((t) => t.title).join('\n')

  const added = (ready?.also ?? []).filter((x) => !x.fixed).map((x) => x.id)

  const row = (t: DeskTask, end: string, plan = false) => {
    const ticked = !plan && taskDone(t), due = plan ? null : dueText(t, end)
    return <li key={t.id} className="flex items-start gap-3 px-4 py-1 hover:bg-surface-2">
      <span className="pt-1.5">{plan ? <span className="mx-1.5 mt-2 block size-2 rounded-full bg-ink-3" aria-hidden="true"/> : <Tick done={ticked} text={t.title} onClick={() => void tick(t)}/>}</span>
      <button type="button" onClick={() => setOpenTask(t.id)} className="grid min-w-0 flex-1 cursor-pointer gap-0.5 py-1.5 text-left">
        <span className={cx('text-sm leading-5 break-words', ticked ? 'text-ink-3 line-through' : 'text-ink')}>{t.title}</span>
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-ink-3 empty:hidden">
          {t.created_by !== me && <span>{t.creator_name} giao</span>}
          {t.status === 'review' && <span className="font-medium text-warning">Chờ duyệt</span>}
          {!ticked && due && <span className={due.late ? 'font-medium text-danger' : ''}>{due.text}</span>}
          {!ticked && t.priority === 'urgent' && <span className="font-medium text-danger">Khẩn</span>}
          {t.times ? <span className="tabular-nums">{t.times.done}/{t.times.total} ngày</span> : t.repeat && <span>{repeatLabel(t.repeat)}</span>}
        </span>
      </button>
      {!plan && t.created_by === me && <span className="pt-0.5"><RepeatPick start={(t.repeat?.since ?? t.due_date ?? today()).slice(0, 10)} value={t.repeat ?? null} onChange={(v) => void deskApi.repeat(t.id, v).then(load).catch((e) => fail(e, 'Chưa lưu được'))}/></span>}
    </li>
  }

  return <>
    {!optional.on && <div className="grid grid-cols-3 gap-2 sm:gap-3" role="tablist" aria-label="Loại báo cáo">
      {KINDS.map((k) => { const p = desk?.current[k], on = k === kind
        return <button key={k} type="button" role="tab" aria-selected={on} onClick={() => onMove(k, startOf(k, today()))} className={cx('grid min-w-0 cursor-pointer content-start gap-1 rounded-card border bg-surface px-3 py-2.5 text-left shadow-card transition-colors sm:px-4 sm:py-3', on ? 'border-primary ring-1 ring-primary' : 'border-line hover:border-line-2')}>
          <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1"><b className="text-sm font-semibold text-ink"><span className="max-sm:hidden">Báo cáo </span><span className="max-sm:capitalize">{KIND[k].tab.toLowerCase()}</span></b>{p && <Chip state={p.state} due={p.due_at}/>}</span>
          <span className="truncate text-xs text-ink-3 tabular-nums max-sm:hidden">{p ? p.sent_at ? `Gửi ${clock(p.sent_at)}` : p.state === 'none' && optional.on ? ' ' : `Hạn ${clock(p.due_at)}` : ' '}</span>
        </button> })}
    </div>}

    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <section className={cx(surface, 'min-w-0')} aria-label={KIND[kind].title}>
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3">
          {optional.on && <Segmented label="Loại báo cáo" value={kind} options={KINDS.map((k) => [k, KIND[k].tab] as const)} onChange={(k: ReportKind) => onMove(k, startOf(k, today()))}/>}
          <div className="inline-flex items-center">
            <button type="button" aria-label="Kỳ trước" onClick={() => onMove(kind, step(kind, start, -1))} className="-ml-1.5 grid size-8 cursor-pointer place-items-center rounded-lg text-ink-2 hover:bg-surface-2"><AppIcon name="chevronLeft" size={16}/></button>
            <h2 className="text-[15px] font-semibold text-ink tabular-nums">{periodLabel(kind, start)}</h2>
            <button type="button" aria-label="Kỳ sau" disabled={start >= now} onClick={() => onMove(kind, step(kind, start, 1))} className="grid size-8 cursor-pointer place-items-center rounded-lg text-ink-2 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-35"><AppIcon name="chevronRight" size={16}/></button>
          </div>
          {start !== now && <Button size="sm" variant="ghost" onClick={() => onMove(kind, now)}>{KIND[kind].now}</Button>}
          {ready && total > 0 && <span className="ml-auto flex items-center gap-2 text-[13px] text-ink-2">
            <span className="block h-1.5 w-28 overflow-hidden rounded-full bg-surface-2 max-sm:hidden" aria-hidden="true"><span className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${total ? done / total * 100 : 0}%` }}/></span>
            <span className="tabular-nums"><b className="font-semibold text-ink">{done}/{total}</b> xong</span></span>}
        </header>

        {!ready ? <div className="grid gap-5 p-5" role="status" aria-label="Đang tải">{[0, 1, 2, 3].map((i) => <div key={i} className="flex items-center gap-3"><Skeleton className="size-5 rounded-full"/><Skeleton className="h-3.5 w-2/3"/></div>)}</div> : r && closed ? <ReportBody r={r} kind={kind}/> : <>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 pt-4 pb-2">
            <Segmented label="Cách báo cáo" value={ready.mode} options={[['list', 'Danh sách việc'], ['text', 'Viết tự do']]} onChange={(mode: DeskMode) => void run(deskApi.save(kind, start, { mode, text, issues }), 'Chưa đổi được')}/>
            <button type="button" onClick={onBoard} className="cursor-pointer text-[13px] font-medium text-primary hover:underline">Mở Quản lý Task</button>
          </div>
          {free ? <>
            <div className="px-4 pt-1 pb-4"><textarea rows={8} maxLength={10000} aria-label={FREE[kind]} placeholder={FREE[kind]} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => void deskApi.save(kind, start, { text }).catch(() => {})} className={cx(INP, '[field-sizing:content] min-h-44 resize-y leading-6')}/></div>
            {work.length > 0 && <><h3 className="border-t border-line px-4 pt-4 pb-1 text-[13px] font-semibold text-ink">Việc được giao</h3><ul className="divide-y divide-line">{work.map((t) => row(t, ready.due_date))}</ul></>}
          </> : <>
          <ul className="divide-y divide-line">{work.map((t) => row(t, ready.due_date))}</ul>
          <AddRow label="Thêm việc của mình" onAdd={(v) => add(v, ready.due_date)} ring/>

          <h3 className="border-t border-line px-4 pt-4 pb-1 text-[13px] font-semibold text-ink">{KIND[kind].plan}</h3>
          {next.length > 0 && <ul className="divide-y divide-line">{next.map((t) => row(t, ready.next_date, true))}</ul>}
          <AddRow label="Thêm kế hoạch" onAdd={(v) => add(v, ready.next_date)}/>
          </>}

          <div className="grid gap-3 border-t border-line p-4">
            <div>
              <label className="mb-1.5 block text-[13px] font-semibold text-ink" htmlFor="desk-issues">Vấn đề cần Leader hỗ trợ</label>
              <textarea id="desk-issues" rows={2} value={issues} onChange={(e) => setIssues(e.target.value)} onBlur={() => void deskApi.save(kind, start, { issues }).catch(() => {})} className={cx(INP, 'resize-y leading-6')}/>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" icon="paperclip" disabled={ready.files.length >= 5} onClick={() => input.current?.click()}>Đính kèm</Button>
              <input ref={input} type="file" multiple className="hidden" aria-label="Chọn tệp đính kèm" onChange={(e) => { const files = [...(e.target.files ?? [])]; if (files.length) void run(deskApi.attach(kind, start, files), 'Chưa tải tệp lên được'); e.target.value = '' }}/>
              {ready.files.map((x) => <span key={x.uuid} className="inline-flex max-w-full items-center gap-2 rounded-lg border border-line bg-surface-2 py-1 pr-1 pl-2.5 text-[13px] text-ink">
                <span aria-hidden="true">{fileIcon(x.content_type)}</span><span className="truncate">{x.original_name}</span><span className="shrink-0 text-xs text-ink-3">{formatFileSize(x.size)}</span>
                <button type="button" aria-label={`Bỏ tệp ${x.original_name}`} onClick={() => void run(deskApi.detach(kind, start, x.uuid), 'Chưa bỏ được tệp')} className="grid size-6 cursor-pointer place-items-center rounded text-ink-3 hover:text-danger"><AppIcon name="close" size={13}/></button></span>)}
            </div>
          </div>

          <footer className="sticky bottom-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-b-card border-t border-line bg-surface-2 px-4 py-3">
            {ready.leader && <span className="flex min-w-0 items-center gap-2 text-[13px] text-ink-2">Gửi cho
              <Avatar name={ready.leader.full_name} seed={ready.leader.username} size={26}/><b className="truncate font-semibold text-ink">{ready.leader.full_name}</b><span className="shrink-0 text-ink-3 max-sm:hidden">{ready.leader.position}</span></span>}
            <button type="button" aria-label="Thêm người nhận" onClick={() => setAdding(true)} className="cursor-pointer text-[13px] font-medium text-primary hover:underline">{ready.also.length ? `và ${ready.also.length} người khác` : 'Thêm'}</button>
            <span className="flex-1 max-sm:hidden"/>
            {r && same ? <span className="flex h-9 items-center gap-1.5 text-[13px] font-semibold text-success"><AppIcon name="check" size={16}/>Đã gửi {clock(r.sent_at)}</span>
              : <Button variant="primary" busy={busy} disabled={free ? !text.trim() : !total} onClick={() => void submit()} className="max-sm:w-full">{r ? 'Gửi lại bản mới' : start < now ? 'Gửi bù' : 'Gửi báo cáo'}</Button>}
          </footer>
        </>}
      </section>

      <aside className={cx(surface, 'overflow-hidden')} aria-label="Các kỳ trước">
        <h3 className="border-b border-line px-4 py-3 text-[13px] font-semibold text-ink">Các kỳ trước</h3>
        <ul className="divide-y divide-line">{ready?.history.map((p) => <HistoryRow key={p.start} p={p} on={p.start === start} onClick={() => onMove(kind, p.start)}/>)}</ul>
        {ready && !ready.history.length && <p className="px-4 py-3 text-[13px] text-ink-3">Chưa có</p>}
      </aside>
    </div>

    {openTask && <TaskDetail taskId={openTask} people={people} currentUserId={me} currentUserName={session.display_name ?? ''} isAdmin={session.rank === 'ceo'} onClose={() => { setOpenTask(null); void load() }} onUpdate={() => {}} onDelete={() => void load()}/>}
    {adding && ready && <Modal onClose={() => setAdding(false)} className="max-w-md">
      <ModalHeader title="Người nhận báo cáo" onClose={() => setAdding(false)}/>
      <div className="grid min-h-72 content-start gap-3 p-5">
        {ready.leader && <p className="flex items-center gap-2.5 rounded-lg bg-surface-2 px-3 py-2 text-sm"><Avatar name={ready.leader.full_name} seed={ready.leader.username} size={28}/><b className="flex-1 font-medium text-ink">{ready.leader.full_name}</b><span className="text-xs text-ink-3">Luôn nhận</span></p>}
        {ready.also.map((x) => <p key={x.id} className="flex items-center gap-2.5 px-3 text-sm"><Avatar name={x.full_name} seed={x.username} size={28}/><span className="flex-1 text-ink">{x.full_name}</span>
          {x.fixed ? <span className="text-xs text-ink-3">Check-in</span> : <button type="button" aria-label={`Bỏ ${x.full_name}`} onClick={() => void run(deskApi.save(kind, start, { also: added.filter((id) => id !== x.id) }), 'Chưa lưu được')} className="grid size-7 cursor-pointer place-items-center text-ink-3 hover:text-danger"><AppIcon name="close" size={14}/></button>}</p>)}
        <PersonSearch id="desk-also" people={people as unknown as DocPerson[]} taken={[me, ready.leader?.id ?? '', ...ready.also.map((x) => x.id)]} onPick={(x) => void run(deskApi.save(kind, start, { also: [...added, x.id] }), 'Chưa lưu được')}/>
      </div>
    </Modal>}
  </>
}

function HistoryRow({ p, on, onClick }: { p: DeskPeriod; on: boolean; onClick: () => void }) {
  return <li><button type="button" aria-current={on || undefined} disabled={notOwed(p.state)} onClick={onClick} className={cx('flex w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] enabled:cursor-pointer', on ? 'bg-primary-transparent' : 'enabled:hover:bg-surface-2')}>
    <span className="grid min-w-0 flex-1"><span className="truncate text-ink tabular-nums">{periodLabel(p.kind, p.start).replace(p.kind === 'month' ? /$^/ : /\/\d{4}$/, '')}</span>{p.sent_at && p.total > 0 && <span className="text-xs text-ink-3 tabular-nums">{p.done}/{p.total} việc</span>}</span>
    <Chip state={p.state}/></button></li>
}
