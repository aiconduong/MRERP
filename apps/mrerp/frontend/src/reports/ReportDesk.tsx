// Báo cáo: what each person owes their Leader every day, week and month. The checklist is their own work in Quản lý Task.
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { errorText, tb } from '../taskboard/api'
import { Avatar, INP, fileIcon, formatFileSize } from '../taskboard/shared'
import { TaskDetail, taskBody } from '../taskboard/TaskDetail'
import type { TbPerson } from '../taskboard/types'
import type { Session } from '../types'
import { oneOf, useKept } from '../ui/kept'
import { Button, EmptyState, Segmented, Skeleton, surface, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import type { ReportKind } from './api'
import { MyCheckin, TeamCheckin } from './Checkin'
import type { ReportGoal } from './checkinGoal'
import { deskApi, type Desk, type DeskMode, type DeskRole, type DeskTask, type Part, type RoleKind } from './deskApi'
import { AddRow, clock, dueText, taskDone } from './deskParts'
import { PeriodStrip, Recipients, StatusLine, Step, type IconName } from './formParts'
import { KIND, isStart, periodLabel, startOf, today } from './period'
import { RepeatPick, Tick, repeatLabel } from './TaskList'
import { ReportSettings } from './ReportSettings'
import { ROLE, RoleReport } from './RoleReport'
import { ReportBody, TeamReports } from './TeamReports'

const KINDS: ReportKind[] = ['day', 'week', 'month']
const FREE: Record<ReportKind, string> = { day: 'Hôm nay bạn đã làm gì?', week: 'Tuần này bạn đã làm gì?', month: 'Tháng này bạn đã làm gì?' }
type Moves = { kind: ReportKind; start: string; onMove: (k: ReportKind, s: string) => void }

type Props = { session: Session; role: DeskRole; target: (ReportGoal & { revision: number }) | null; onSent: () => void; onBoard: () => void }
type Place = 'reports' | 'checkin' | 'settings'

/** Three separate places of the menu: reports, Check-in, and what the Leader asks of whom. */
export function ReportDesk(props: Props) {
  const { session, role, target, onSent } = props, me = session.employee_uuid ?? ''
  const [picked, setPlace] = useKept<Place>(me, 'reports.place', () => 'reports', oneOf('reports', 'checkin', 'settings'))
  useEffect(() => { if (target) setPlace(target.place ?? 'reports') }, [target, setPlace])
  const places: [Place, string][] = [['reports', 'Báo cáo'], ['checkin', 'Check-in'], ...(role.settings ? [['settings', 'Cài đặt'] as [Place, string]] : [])]
  const place = places.some(([k]) => k === picked) ? picked : 'reports'
  // Check-in is there for everyone, so nobody wonders where it is; who was not asked reads so.
  // Somebody who both leads and answers to a Leader checks in too.
  const [own, setOwn] = useState(false)
  return <div className="tw grid gap-4">
    <nav aria-label="Mục trong Báo cáo" className="flex gap-1 border-b border-line">{places.map(([k, label]) => <button key={k} type="button" aria-current={place === k ? 'page' : undefined} onClick={() => setPlace(k)}
      className={cx('-mb-px inline-flex h-11 cursor-pointer items-center gap-2 border-b-2 px-4 text-sm font-semibold', place === k ? 'border-primary text-primary' : 'border-transparent text-ink-2 hover:text-ink')}>{label}
      {k === 'checkin' && role.checkin?.due && <span className="size-2 rounded-full bg-danger" role="img" aria-label="Chưa gửi hôm nay"/>}</button>)}</nav>
    {place === 'settings' ? <ReportSettings onSaved={onSent}/>
      : place === 'checkin' ? <>
        {role.settings && role.checkin?.writes && <div className="mx-auto flex w-full max-w-[880px] justify-end"><Segmented label="Xem" value={own ? 'mine' : 'team'} options={[['team', 'Team tôi'], ['mine', 'Của tôi']]} onChange={(v) => setOwn(v === 'mine')}/></div>}
        {role.settings && !(own && role.checkin?.writes) ? <TeamCheckin me={me} onSetup={() => setPlace('settings')}/>
          : !role.checkin ? <Skeleton className="h-64 rounded-xl"/> : !role.checkin.writes ? <div className={surface}><EmptyState icon="feed" title="Leader chưa yêu cầu bạn Check-in"/></div> : <MyCheckin me={me} onSent={onSent}/>}</>
      : <Reports {...props}/>}
  </div>
}

function Reports({ session, role, target, onSent, onBoard }: Props) {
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
  const team = <TeamReports {...moves} me={me} kinds={role.leads ? teamKinds : []} openId={person} onOpen={setPerson} tabs={role.leads && swap}/>, asked = role.duties ?? KINDS, mine = !asked.length ? <div className={surface}><EmptyState icon="feed" title="Leader chưa yêu cầu bạn gửi báo cáo"/></div> : <Mine {...moves} kind={asked.includes(kind) ? kind : asked[0]} start={asked.includes(kind) ? start : startOf(asked[0], today())} kinds={asked} session={session} onSent={onSent} onBoard={onBoard}/>
  // A Leader reads everyone in one list; the tabs are for those who write Ads / Test reports.
  if (role.leads) return <div className="tw grid gap-4">{view === 'team' ? team : <>{swap && <div className="flex justify-end">{swap}</div>}{mine}</>}</div>
  const tabs = kinds.length > 0 && <Segmented label="Nhóm báo cáo" value={at} options={[...kinds.map((k) => [k, ROLE[k].title] as const), ['other', 'Báo cáo khác'] as const]} onChange={setTab}/>
  return <div className="tw grid gap-4">
    {at === 'other' && (tabs || swap) && <div className={cx('flex w-full flex-wrap items-center justify-between gap-2', view === 'mine' && 'mx-auto max-w-[880px]')}>
      {tabs}
      {swap}
    </div>}
    {at !== 'other' ? <RoleReport key={at} kind={at} me={me} writes={mineKinds.includes(at)} leads={teamKinds.includes(at)} onSent={onSent} tabs={tabs}/>
      : !reads && !role.owes ? <div className={surface}><EmptyState icon="feed" title="Bạn không phải gửi báo cáo"/></div>
      : view === 'team' ? team : mine}
  </div>
}

function Mine({ session, kind, start, kinds, onMove, onSent, onBoard }: Moves & { kinds: ReportKind[]; session: Session; onSent: () => void; onBoard: () => void }) {
  const me = session.employee_uuid ?? ''
  const [desk, setDesk] = useState<Desk | null>(null)
  const [failed, setFailed] = useState('')
  const [people, setPeople] = useState<TbPerson[]>([])
  const [issues, setIssues] = useState('')
  const [text, setText] = useState('')
  const [parts, setParts] = useState<Part[] | undefined>()
  const [openTask, setOpenTask] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [editing, setEditing] = useState(false) // a report already sent is read until "Sửa"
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
  useEffect(() => { setEditing(false); setPicking(false) }, [kind, start])
  useEffect(() => { setDesk((d) => d && { ...d, work: [], next: [], report: null, files: [] }); void load().then((d) => { if (d) { setIssues(d.issues); setText(d.text); setParts(d.parts) } }) }, [load])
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
      await deskApi.save(kind, start, parts ? { parts } : { issues, text })
      const d = await deskApi.send(kind, start)
      setDesk(d); setEditing(false)
      toast(`Đã gửi cho ${(d.leader && d.to_leader !== false ? 1 : 0) + d.also.length} người`)
      onSent()
    } catch (reason) { fail(reason, 'Chưa gửi được') }
    setBusy(false)
  }

  if (failed) return <div className={surface}><EmptyState icon="feed" title={failed} action={<Button onClick={() => void load()}>Tải lại</Button>}/></div>
  const ready = desk && desk.period.kind === kind && desk.period.start === start ? desk : null
  const r = ready?.report
  const free = ready?.mode === 'text' || !!parts
  // Written freely, the report is the text; work given by someone else still has to be ticked.
  const work = parts ? [] : (ready?.work ?? []).filter((t) => !free || t.created_by !== me), next = free ? [] : ready?.next ?? []
  // A period that is over keeps the report as it was sent.
  const closed = !!r && start < now
  const done = closed ? ready.period.done : work.filter(taskDone).length, total = closed ? ready.period.total : work.length
  // The Leader holds the list as it was sent: anything changed since has to be sent again.
  const same = !!r && !!ready && JSON.stringify(r.parts?.map((x) => x.text)) === JSON.stringify(parts?.map((x) => x.text.trim())) && r.mode === ready.mode && (!free || r.text === text.trim()) && r.issues === issues.trim() && r.files.length === ready.files.length && r.tasks.length === total
    && work.every((t) => r.tasks.some((x) => x.id === t.id && x.title === t.title && (x.done || !!x.review) === taskDone(t) && x.times?.done === t.times?.done))
    && r.next.join('\n') === next.map((t) => t.title).join('\n')

  const boss = ready?.leader ?? null
  const to = ready ? [...(boss && ready.to_leader !== false ? [{ ...boss, label: boss.position }] : []), ...ready.also] : []
  const sendTo = (ids: string[]) => void run(deskApi.save(kind, start, { also: ids.filter((x) => x !== boss?.id), to_leader: ids.includes(boss?.id ?? '') }), 'Chưa lưu được người nhận')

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

  // One sentence says where the period stands. What the Leader did not ask for is never called missing.
  const optional = !(ready?.must ?? KINDS).includes(kind)
  const on = start === now ? KIND[kind].now.toLowerCase() : `${kind === 'month' ? '' : KIND[kind].tab.toLowerCase() + ' '}${periodLabel(kind, start).replace(/^Tháng/, 'tháng')}`
  const changed = !!r && !closed && !same, writing = !!ready && !closed && (!r || changed || editing)
  const state = !ready ? 'none' : r ? changed ? 'due' : ready.period.state === 'late' && !optional ? 'late' : 'sent' : optional && ready.period.state !== 'off' ? 'none' : ready.period.state
  const head: [IconName, string] = !r ? [state === 'missing' ? 'bell' : 'edit', `Bạn chưa gửi báo cáo ${on}`] : changed ? ['edit', `Báo cáo ${on} có thay đổi chưa gửi lại`] : ['check', `Đã gửi báo cáo ${on}`]
  const states = new Map([...(ready?.history ?? []), ...(ready ? [ready.current[kind], ready.period] : [])].map((p) => [p.start, p.sent_at && optional ? 'sent' : p.state] as const))
  const box = 'divide-y divide-line rounded-lg border border-line'

  const attach = ready && <div className="mt-2.5 flex flex-wrap items-center gap-2">
    <Button size="sm" icon="paperclip" disabled={ready.files.length >= 5} onClick={() => input.current?.click()}>Đính kèm</Button>
    <input ref={input} type="file" multiple className="hidden" aria-label="Chọn tệp đính kèm" onChange={(e) => { const files = [...(e.target.files ?? [])]; if (files.length) void run(deskApi.attach(kind, start, files), 'Chưa tải tệp lên được'); e.target.value = '' }}/>
    {ready.files.map((x) => <span key={x.uuid} className="inline-flex max-w-full items-center gap-2 rounded-lg border border-line bg-surface-2 py-1 pr-1 pl-2.5 text-[13px] text-ink">
      <span aria-hidden="true">{fileIcon(x.content_type)}</span><span className="truncate">{x.original_name}</span><span className="shrink-0 text-xs text-ink-3">{formatFileSize(x.size)}</span>
      <button type="button" aria-label={`Bỏ tệp ${x.original_name}`} onClick={() => void run(deskApi.detach(kind, start, x.uuid), 'Chưa bỏ được tệp')} className="grid size-6 cursor-pointer place-items-center rounded text-ink-3 hover:text-danger"><AppIcon name="close" size={13}/></button></span>)}
  </div>

  return <div className="mx-auto grid w-full max-w-[880px] gap-4">
    <section className={cx(surface, 'grid gap-3 p-4')} aria-label="Tình hình báo cáo">
      {!ready ? <div className="flex items-center gap-3" role="status" aria-label="Đang tải"><Skeleton className="size-11 rounded-full"/><Skeleton className="h-5 w-64 max-w-full"/></div>
        : <StatusLine icon={head[0]} text={head[1]} state={state}>{r && !closed && !writing && <Button size="sm" icon="edit" onClick={() => setEditing(true)}>Sửa</Button>}</StatusLine>}
      <div className="grid gap-3 border-t border-line pt-3">
        {kinds.length > 1 && <div className="justify-self-start"><Segmented label="Loại báo cáo" value={kind} options={kinds.map((k) => [k, KIND[k].tab] as const)} onChange={(k: ReportKind) => onMove(k, startOf(k, today()))}/></div>}
        <PeriodStrip kind={kind} start={start} states={states} onMove={(d) => onMove(kind, d)}/>
      </div>
    </section>

    {writing && <form className={cx(surface, 'min-w-0')} aria-label="Viết báo cáo" onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <div className="grid gap-5 p-4 sm:p-5">
        {parts ? <>{parts.map((x, i) => <Step key={x.title} n={i + 1} title={x.title}>
          <textarea rows={3} maxLength={5000} aria-label={x.title} value={x.text} onChange={(e) => setParts(parts.map((v, j) => j === i ? { ...v, text: e.target.value } : v))} onBlur={() => void deskApi.save(kind, start, { parts }).catch(() => {})} className={cx(INP, '[field-sizing:content] min-h-20 resize-y leading-6')}/>
          {i === parts.length - 1 && attach}</Step>)}</>
        : <><Step n={1} title="Việc đã làm" hint={total > 0 ? `${done}/${total} xong` : undefined}>
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <Segmented label="Cách báo cáo" value={ready.mode} options={[['text', 'Viết tự do'], ['list', 'Danh sách việc']]} onChange={(mode: DeskMode) => void run(deskApi.save(kind, start, { mode, text, issues }), 'Chưa đổi được')}/>
            {(!free || work.length > 0) && <button type="button" onClick={onBoard} className="cursor-pointer text-[13px] font-medium text-primary hover:underline">Mở Quản lý Task</button>}
          </div>
          {free ? <>
            <textarea rows={6} maxLength={10000} aria-label={FREE[kind]} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => void deskApi.save(kind, start, { text }).catch(() => {})} className={cx(INP, '[field-sizing:content] min-h-36 resize-y leading-6')}/>
            {work.length > 0 && <><h4 className="mt-3 mb-1.5 text-[13px] font-medium text-ink-2">Việc được giao</h4><ul className={box}>{work.map((t) => row(t, ready.due_date))}</ul></>}
          </> : <div className={box}><ul className="divide-y divide-line">{work.map((t) => row(t, ready.due_date))}</ul><AddRow label="Thêm việc của mình" onAdd={(v) => add(v, ready.due_date)} ring/></div>}
          {attach}
        </Step>
        {!free && <Step n={2} title={KIND[kind].plan}>
          <div className={box}>{next.length > 0 && <ul className="divide-y divide-line">{next.map((t) => row(t, ready.next_date, true))}</ul>}<AddRow label="Thêm kế hoạch" onAdd={(v) => add(v, ready.next_date)}/></div>
        </Step>}
        <Step n={free ? 2 : 3} title="Vấn đề cần hỗ trợ (nếu có)">
          <textarea aria-label="Vấn đề cần Leader hỗ trợ" rows={2} value={issues} onChange={(e) => setIssues(e.target.value)} onBlur={() => void deskApi.save(kind, start, { issues }).catch(() => {})} className={cx(INP, '[field-sizing:content] min-h-16 resize-y leading-6')}/>
        </Step></>}
        <Step n={parts ? parts.length + 1 : free ? 3 : 4} title="Gửi cho ai" hint="Chỉ những người này đọc được">
          <Recipients to={to} me={me} people={people} picking={picking} setPicking={setPicking}
            onAdd={(id) => sendTo([...to.map((x) => x.id), id])} onDrop={(id) => sendTo(to.filter((x) => x.id !== id).map((x) => x.id))}/>
        </Step>
      </div>
      <footer className="z-10 flex sm:sticky sm:bottom-0 flex-wrap items-center justify-end gap-x-3 gap-y-2.5 rounded-b-card border-t border-line bg-surface-2 px-4 py-3 sm:px-5">
        {editing && !changed && <Button variant="ghost" onClick={() => setEditing(false)}>Đóng</Button>}
        <Button variant="primary" icon="send" type="submit" busy={busy} disabled={(parts ? !parts.some((x) => x.text.trim()) : free ? !text.trim() : !total) || !to.length || (!!r && same)} className="max-sm:flex-1">{!to.length ? 'Chưa chọn người nhận' : `${r ? 'Gửi lại' : start < now ? 'Gửi bù' : 'Gửi'} cho ${to.length} người`}</Button>
      </footer>
    </form>}

    {ready && r && !writing && <section className={cx(surface, 'overflow-hidden')} aria-label="Báo cáo của bạn">
      <h3 className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 border-b border-line px-4 py-2.5 text-sm font-semibold text-ink sm:px-5">Báo cáo của bạn<span className="text-xs font-normal text-ink-3 tabular-nums">Gửi {clock(r.sent_at)}</span></h3>
      <ReportBody r={r} kind={kind}/>
      <footer className="border-t border-line bg-surface-2 px-4 py-3 sm:px-5">
        <h4 className="mb-2 text-xs font-medium text-ink-3">Người nhận</h4>
        <ul className="flex flex-wrap gap-x-6 gap-y-2" aria-label="Người nhận">{to.map((x) => <li key={x.id} className="flex items-center gap-2.5"><Avatar name={x.full_name} seed={x.username} size={28}/><span className="grid"><span className="text-[13px] font-medium text-ink">{x.full_name}</span><span className="text-xs text-ink-3">{x.position}</span></span></li>)}</ul>
      </footer>
    </section>}

    {openTask && <TaskDetail taskId={openTask} people={people} currentUserId={me} currentUserName={session.display_name ?? ''} isAdmin={session.rank === 'ceo'} onClose={() => { setOpenTask(null); void load() }} onUpdate={() => {}} onDelete={() => void load()}/>}
  </div>
}
