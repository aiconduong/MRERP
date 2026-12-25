// What a Leader opens (ADR-0175): one list of everyone they lead, whatever report each of them writes (Ads, Test, or the day
// report of any other position), split into who has not sent and who has. Reports others chose to send to the reader come
// last and are not counted; somebody who leads nobody sees only those.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import { errorText, tb } from '../taskboard/api'
import { Avatar } from '../taskboard/shared'
import { TaskModal } from '../taskboard/TaskModal'
import type { TbPerson } from '../taskboard/types'
import { oneOf, useKept } from '../ui/kept'
import { Button, EmptyState, Segmented, Skeleton, surface, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import type { ReportKind } from './api'
import { deskApi, roleApi, type DeskPerson, type DeskState, type RoleKind, type RoleRow, type SentReport, type SentTask, type TeamRow } from './deskApi'
import { FileChips, clock } from './deskParts'
import { KIND, periodLabel, startOf, step, today } from './period'
import { Body, ROLE, Zoom } from './RoleReport'
import { Tick } from './TaskList'

type Which = RoleKind | 'desk'
/** One report somebody writes. `asked`: they are at work, so it can be asked for. `owed`: it has a deadline too. */
type Piece = { which: Which; asked: boolean; owed: boolean; state: DeskState; sent_at: string | null; reminded_at: string | null; role?: RoleRow; desk?: SentReport; withheld?: boolean }
type Row = { person: DeskPerson; group: RoleKind[] | null; pieces: Piece[]; extra: Piece | null; place: 'todo' | 'sent' | 'off' | 'guest' }
type Team = { due_at: string; rows: Row[] }
type Filter = 'all' | RoleKind | 'other'
const NAME: Record<RoleKind, string> = { ads: 'Ads', test: 'Test' }
const open = (p: Piece) => !p.sent_at && p.asked
const ofDesk = (r: TeamRow): Piece => ({ which: 'desk', asked: r.asked, owed: !!r.owed, state: !r.owed && r.state === 'late' ? 'sent' : r.state, sent_at: r.sent_at ?? r.report?.sent_at ?? null, withheld: r.withheld, reminded_at: r.reminded_at, desk: r.report ?? undefined })
const ofRole = (which: RoleKind, r: RoleRow): Piece => ({ which, asked: r.asked, owed: r.state !== 'none', state: r.state, sent_at: r.sent_at, reminded_at: r.reminded_at, role: r, withheld: r.withheld })

async function readTeam(kind: ReportKind, start: string, kinds: RoleKind[]): Promise<Team> {
  const role = kind === 'day' ? kinds : []
  const [desk, ...teams] = await Promise.all([deskApi.team(kind, start), ...role.map((k) => roleApi.team(k, start))])
  const day = new Map(desk.rows.map((r) => [r.person.id, r])), written = new Map<string, Piece[]>(), rows: Row[] = []
  const people = new Map(desk.rows.map((r) => [r.person.id, r.person]))
  role.forEach((k, i) => teams[i].rows.forEach((r) => { people.set(r.person.id, r.person); written.set(r.person.id, [...(written.get(r.person.id) ?? []), ofRole(k, r)]) }))
  for (const [id, person] of people) {
    const d = day.get(id), mine = (written.get(id) ?? []).filter((p) => p.asked || p.sent_at || p.state === 'off'), own = mine.length ? mine : undefined, other = d && ofDesk(d)
    if (!d || d.guest) { // not led by the reader: only what was sent to them
      const pieces = [...(own ?? []), ...(other ? [other] : [])].filter((p) => p.sent_at)
      if (pieces.length) rows.push({ person, group: null, pieces, extra: null, place: 'guest' })
      continue
    }
    const pieces = own ? other!.owed ? [...own, other!] : own : [other!], place = pieces.some(open) ? 'todo' : pieces.some((p) => p.sent_at) ? 'sent' : pieces.every((p) => p.state === 'off') ? 'off' : null
    const extra = own && !other!.owed && other!.sent_at ? other! : null
    if (place || extra) rows.push({ person, group: own ? role.filter((k) => own.some((p) => p.which === k)) : null, pieces, extra, place: place ?? 'sent' }) // else not there yet
  }
  return { due_at: teams[0]?.due_at ?? desk.due_at, rows }
}
const issues = (r: Row) => !![...r.pieces, r.extra].find((p) => p?.desk?.issues)
const sentAt = (r: Row) => [...r.pieces, ...(r.extra ? [r.extra] : [])].map((p) => p.sent_at ?? '').sort().at(-1)!
const title = (p: Piece, kind: ReportKind) => p.which === 'desk' ? KIND[kind].title : ROLE[p.which].title

/** `kinds`: the Ads / Test reports the reader's people write. */
export function TeamReports({ kind, start, onMove, me, kinds, openId, onOpen, tabs }: { kind: ReportKind; start: string; onMove: (k: ReportKind, s: string) => void; me: string; kinds: RoleKind[]; openId: string | null; onOpen: (id: string | null) => void; tabs?: ReactNode }) {
  const [team, setTeam] = useState<Team | null>(null)
  const [failed, setFailed] = useState('')
  const [filter, setFilter] = useKept<Filter>(me, 'reports.filter', () => 'all', oneOf('ads', 'test', 'other'))
  const [people, setPeople] = useState<TbPerson[]>([])
  const [giving, setGiving] = useState<DeskPerson | null>(null)
  const [zoom, setZoom] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const all = kinds.join()
  const load = useCallback(() => readTeam(kind, start, all.split(',').filter(Boolean) as RoleKind[]).then((t) => { setTeam(t); setFailed('') }).catch((e) => setFailed(errorText(e, 'Chưa tải được báo cáo'))), [kind, start, all])
  useEffect(() => { setTeam(null); setFailed(''); void load() }, [load])
  useEffect(() => { tb.people().then(setPeople).catch(() => {}) }, [])

  const now = startOf(kind, today()), rows = team?.rows ?? [], led = rows.filter((r) => r.place !== 'guest')
  const groups = kind === 'day' ? ([...kinds, 'other'] as const).map((g) => [g, led.filter((r) => g === 'other' ? !r.group : r.group?.includes(g))] as const).filter(([, l]) => l.length) : []
  const at: Filter = groups.length > 1 && groups.some(([g]) => g === filter) ? filter : 'all'
  const shown = at === 'all' ? rows : groups.find(([g]) => g === at)![1]
  const part = (place: Row['place']) => shown.filter((r) => r.place === place)
  const todo = part('todo').sort((a, b) => Number(b.pieces.some((p) => p.owed)) - Number(a.pieces.some((p) => p.owed)) || a.person.full_name.localeCompare(b.person.full_name, 'vi'))
  const sent = part('sent').sort((a, b) => Number(issues(b)) - Number(issues(a)) || sentAt(b).localeCompare(sentAt(a))), off = part('off'), guests = part('guest')
  const picked = rows.find((r) => r.person.id === openId) ?? null
  const posts = shown.flatMap((r) => [...r.pieces, ...(r.extra ? [r.extra] : [])].filter((p) => p.sent_at && !p.withheld).map((p) => ({ r, p }))).sort((a, b) => a.p.sent_at!.localeCompare(b.p.sent_at!))

  const remind = async (list: Row[]) => {
    setBusy(true)
    try {
      for (const which of ['ads', 'test', 'desk'] as const) {
        const ids = list.filter((r) => r.pieces.some((p) => p.which === which && open(p))).map((r) => r.person.id)
        if (ids.length) await (which === 'desk' ? deskApi.remind(kind, start, ids) : roleApi.remind(which, start, ids))
      }
      await load()
      toast(list.length === 1 ? `Đã nhắc ${list[0].person.full_name}` : `Đã nhắc ${list.length} người`)
    } catch (e) { toast(errorText(e, 'Chưa nhắc được'), 'danger') }
    setBusy(false)
  }
  const block = (label: string, list: Row[]) => list.length > 0 && <section aria-label={label}>
    <h3 className="flex items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 text-[13px] font-semibold text-ink-2">{label}<span className="font-normal text-ink-3 tabular-nums">{list.length}</span></h3>
    <ul className="divide-y divide-line border-b border-line last:border-b-0">{list.map((r) => <PersonRow key={r.person.id} r={r} day={start} on={openId === r.person.id} onClick={() => onOpen(openId === r.person.id ? null : r.person.id)}/>)}</ul>
  </section>

  return <>
    <div className={cx('flex flex-wrap items-center gap-2', picked && 'max-lg:hidden')}>
      <Segmented label="Loại báo cáo" value={kind} options={[['day', 'Ngày'], ['week', 'Tuần'], ['month', 'Tháng']]} onChange={(k) => onMove(k, startOf(k, today()))}/>
      <div className="inline-flex h-9 items-center rounded-ctl border border-line-2 bg-surface shadow-xs">
        <button type="button" aria-label="Kỳ trước" onClick={() => onMove(kind, step(kind, start, -1))} className="grid h-full w-8 cursor-pointer place-items-center text-ink-2"><AppIcon name="chevronLeft" size={16}/></button>
        <span className="min-w-[150px] px-1 text-center text-[13px] font-medium text-ink tabular-nums">{periodLabel(kind, start)}</span>
        <button type="button" aria-label="Kỳ sau" disabled={start >= now} onClick={() => onMove(kind, step(kind, start, 1))} className="grid h-full w-8 cursor-pointer place-items-center text-ink-2 disabled:cursor-not-allowed disabled:opacity-35"><AppIcon name="chevronRight" size={16}/></button>
      </div>
      {tabs && <span className="sm:ml-auto">{tabs}</span>}
    </div>

    {failed ? <div className={surface}><EmptyState icon="feed" title={failed} action={<Button onClick={() => void load()}>Tải lại</Button>}/></div> : <div className="grid items-start gap-4 lg:grid-cols-[minmax(320px,400px)_minmax(0,1fr)]">
      <section className={cx(surface, 'min-w-0 overflow-hidden', picked && 'max-lg:hidden')} aria-label="Báo cáo của Team">
        {(!team || led.length > 0) && <div className="grid gap-3 border-b border-line p-4">
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 text-sm text-ink-2"><b className="text-xl font-semibold text-ink tabular-nums">{sent.length}/{sent.length + todo.length}</b> người đã gửi
              {team && led.some((r) => r.pieces.some((p) => p.owed)) && <span className="block text-xs text-ink-3 tabular-nums">Hạn {clock(team.due_at)}</span>}</p>
            {todo.length > 0 && <Button size="sm" icon="bell" busy={busy} onClick={() => void remind(todo)}>Nhắc {todo.length} người</Button>}
          </div>
          {groups.length > 1 && <div className="justify-self-start"><Segmented label="Vị trí" value={at} options={[['all', 'Tất cả'], ...groups.map(([g, l]) => [g, `${g === 'other' ? 'Khác' : NAME[g]} ${l.length}`] as const)]} onChange={(v) => { setFilter(v); onOpen(null) }}/></div>}
        </div>}
        {!team ? <div className="grid gap-4 p-4" role="status" aria-label="Đang tải">{[0, 1, 2, 3].map((i) => <div key={i} className="flex items-center gap-3"><Skeleton className="size-9 rounded-full"/><Skeleton className="h-3.5 w-1/2"/></div>)}</div>
          : !rows.length ? <EmptyState icon="feed" title="Chưa có báo cáo nào"/>
          : <>{block('Chưa gửi', todo)}{block('Đã gửi', sent)}{block('Nghỉ', off)}{block('Gửi cho bạn', guests)}</>}
      </section>

      <div className="grid min-w-0 gap-4">
        {picked ? <Person r={picked} kind={kind} start={start} onBack={() => onOpen(null)} onRemind={() => void remind([picked])} onGive={() => setGiving(picked.person)} onZoom={setZoom}/>
          : team && <section className={cx(surface, 'overflow-hidden')} aria-label="Tất cả báo cáo">
            <header className="flex min-h-12 items-center gap-2 border-b border-line px-4 py-2.5"><h2 className="text-[15px] font-semibold text-ink">Tất cả báo cáo</h2><span className="text-[13px] text-ink-3 tabular-nums">{posts.length}</span></header>
            {!posts.length ? <EmptyState icon="feed" title="Chưa ai gửi báo cáo"/> : <div className="divide-y divide-line">{posts.map(({ r, p }) => <article key={r.person.id + p.which}>
              <header className="flex items-center gap-2.5 px-4 pt-4 sm:px-5"><Avatar name={r.person.full_name} seed={r.person.username} size={32}/>
                <span className="grid min-w-0 flex-1"><b className="truncate text-sm font-semibold text-ink">{r.person.full_name}</b><span className="truncate text-xs text-ink-3">{title(p, kind)}</span></span><Sent p={p}/></header>
              <Content p={p} kind={kind} who={r.person.full_name} onZoom={setZoom}/>
            </article>)}</div>}
          </section>}
      </div>
    </div>}

    {zoom && <Zoom url={zoom} onClose={() => setZoom(null)}/>}
    {giving && <TaskModal people={people} currentUserId={me} task={{ due_date: step('day', today(), 1), assignees: [{ user_id: giving.id, full_name: giving.full_name, username: giving.username }] }} onClose={() => setGiving(null)}
      onSave={async (form, assignees) => {
        await tb.createTask({ title: form.title, description: form.description || null, priority: form.priority, due_date: form.due_date || null, group_id: form.group_id || null, type_id: form.type_id || null, custom_fields: form.custom_fields,
          assignee_ids: assignees.map((a) => a.user_id).filter((x) => x !== me) })
        toast(`Đã giao việc cho ${giving.full_name}`)
      }}/>}
  </>
}

const Sent = ({ p }: { p: Piece }) => <span className={cx('shrink-0 text-xs tabular-nums', p.state === 'late' ? 'font-medium text-warning' : 'text-ink-3')}>{p.state === 'late' && 'Gửi muộn · '}{clock(p.sent_at!)}</span>
const Content = ({ p, kind, who, onZoom }: { p: Piece; kind: ReportKind; who: string; onZoom: (url: string) => void }) => p.withheld ? <p className="p-4 text-sm text-ink-2 sm:px-5">Báo cáo này không gửi cho bạn</p> : p.desk ? <ReportBody r={p.desk} kind={kind}/> : <div className="p-4 sm:px-5"><Body report={p.role!.report!} who={who} onZoom={onZoom}/></div>

const PILL = 'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap tabular-nums'
function PersonRow({ r, day, on, onClick }: { r: Row; day: string; on: boolean; onClick: () => void }) {
  const left = r.pieces.filter(open), owed = left.some((p) => p.owed), told = left.map((p) => p.reminded_at).filter(Boolean).sort().at(-1), late = r.pieces.some((p) => p.state === 'late')
  const pill = r.place === 'off' ? ['Nghỉ', 'bg-surface-2 text-ink-3'] : r.place !== 'todo' ? [`${late ? 'Gửi muộn' : 'Đã gửi'} ${sentAt(r).slice(0, 10) === day ? clock(sentAt(r)).slice(0, 5) : clock(sentAt(r))}`, late ? 'bg-warning-transparent text-warning' : 'bg-success-transparent text-success']
    : [left.length < r.pieces.length ? `Còn thiếu ${left[0].which === 'desk' ? 'báo cáo ngày' : NAME[left[0].which]}` : 'Chưa gửi', !owed ? 'bg-surface-2 text-ink-2' : left.some((p) => p.state === 'missing') ? 'bg-danger-transparent text-danger' : 'bg-warning-transparent text-warning']
  return <li><button type="button" aria-current={on || undefined} onClick={onClick} className={cx('flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left', on ? 'bg-primary-transparent' : 'hover:bg-surface-2')}>
    <Avatar name={r.person.full_name} seed={r.person.username} size={34}/>
    <span className="grid min-w-0 flex-1 gap-0.5">
      <b className="truncate text-sm font-semibold text-ink">{r.person.full_name}</b>
      <span className="flex min-w-0 items-center gap-2 text-xs text-ink-3"><span className="truncate">{r.person.position}</span>
        {issues(r) && <span className="shrink-0 font-medium text-danger">Có vấn đề</span>}{told && <span className="shrink-0 tabular-nums">Đã nhắc {clock(told)}</span>}</span>
    </span>
    <span className={cx(PILL, pill[1])}>{pill[0]}</span>
  </button></li>
}

function Person({ r, kind, start, onBack, onRemind, onGive, onZoom }: { r: Row; kind: ReportKind; start: string; onBack: () => void; onRemind: () => void; onGive: () => void; onZoom: (url: string) => void }) {
  const left = r.pieces.filter(open), pieces = [...r.pieces.filter((p) => p.sent_at), ...(r.extra ? [r.extra] : [])], many = r.pieces.length + (r.extra ? 1 : 0) > 1
  return <article className={cx(surface, 'min-w-0 overflow-hidden')} aria-label={`Báo cáo của ${r.person.full_name}`}>
    <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 sm:px-5">
      <button type="button" aria-label="Quay lại danh sách" onClick={onBack} className="-ml-1.5 grid size-8 cursor-pointer place-items-center rounded-lg text-ink-2 hover:bg-surface-2 lg:hidden"><AppIcon name="chevronLeft" size={18}/></button>
      <Avatar name={r.person.full_name} seed={r.person.username} size={38}/>
      <div className="min-w-0 flex-1"><h2 className="truncate text-[15px] font-semibold text-ink">{r.person.full_name}</h2><p className="truncate text-xs text-ink-3 tabular-nums">{periodLabel(kind, start)}</p></div>
      <Button size="sm" icon="plus" onClick={onGive}>Giao việc</Button>
      <button type="button" onClick={onBack} aria-label="Đóng, xem tất cả báo cáo" title="Xem tất cả báo cáo" className="grid size-8 cursor-pointer place-items-center rounded-lg text-ink-3 hover:bg-surface-2 hover:text-ink max-lg:hidden"><AppIcon name="close" size={16}/></button>
    </header>
    {left.length > 0 && (pieces.length > 0 ? <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5"><span className="text-sm font-medium text-ink">Chưa gửi {left.map((p) => title(p, kind)).join(', ')}</span><Button size="sm" icon="bell" onClick={onRemind}>Nhắc</Button></div>
      : <EmptyState icon="feed" title={`Chưa gửi ${left.map((p) => title(p, kind)).join(' và ')}`} action={<Button icon="bell" onClick={onRemind}>Nhắc gửi báo cáo</Button>}/>)}
    {r.place === 'off' && <EmptyState icon="feed" title="Nghỉ, không phải gửi báo cáo"/>}
    <div className="divide-y divide-line">{pieces.map((p) => <section key={p.which} aria-label={title(p, kind)}>
      <div className={cx('flex items-center justify-between gap-2 px-4 sm:px-5', many ? 'pt-4' : 'pt-3')}><h3 className="text-[13px] font-semibold text-ink">{title(p, kind)}</h3><Sent p={p}/></div>
      <Content p={p} kind={kind} who={r.person.full_name} onZoom={onZoom}/>
    </section>)}</div>
  </article>
}

/** A report as it was sent. */
export function ReportBody({ r, kind }: { r: SentReport; kind: ReportKind }) {
  const done = r.tasks.filter((t) => t.done || t.review), left = r.tasks.filter((t) => !t.done && !t.review)
  const list = (title: string, tasks: SentTask[], ticked: boolean) => tasks.length > 0 && <section>
    <h3 className="mb-1 text-[13px] font-semibold text-ink-2">{title} <span className="font-normal text-ink-3 tabular-nums">{tasks.length}</span></h3>
    <ul className="divide-y divide-line">{tasks.map((t) => <li key={t.id} className="flex items-start gap-3 py-2">
      <Tick done={ticked} text={t.title}/>
      <span className="grid gap-0.5 text-sm leading-5 text-ink">{t.title}<span className="flex gap-2.5 text-xs text-ink-3 empty:hidden">{t.from && <span>{t.from} giao</span>}{t.times && <span className="tabular-nums">{t.times.done}/{t.times.total} ngày</span>}{t.review && <span className="font-medium text-warning">Chờ duyệt</span>}{t.late && !ticked && <span className="font-medium text-danger">Trễ hạn</span>}</span></span>
    </li>)}</ul>
  </section>
  return <div className="space-y-5 p-4 sm:p-5">
      {r.issues && <section className="rounded-xl bg-danger-transparent px-4 py-3"><h3 className="text-[13px] font-semibold text-danger">Cần hỗ trợ</h3><p className="mt-0.5 text-sm leading-6 whitespace-pre-line text-ink">{r.issues}</p></section>}
      {r.parts?.filter((x) => x.text).map((x) => <section key={x.title}><h3 className="mb-1 text-[13px] font-semibold text-ink-2">{x.title}</h3><p className="max-w-[72ch] text-sm leading-6 break-words whitespace-pre-line text-ink">{x.text}</p></section>)}
      {r.mode === 'text' && !r.parts && <p className="max-w-[72ch] text-sm leading-6 break-words whitespace-pre-line text-ink">{r.text}</p>}
      {list('Chưa xong', left, false)}
      {list('Đã xong', done, true)}
      {r.next.length > 0 && <section><h3 className="mb-1.5 text-[13px] font-semibold text-ink-2">{KIND[kind].plan}</h3>
        <ul className="grid gap-1.5 text-sm leading-5 text-ink">{r.next.map((x) => <li key={x} className="flex gap-3"><span className="mx-1.5 mt-1.5 size-2 shrink-0 rounded-full bg-ink-3" aria-hidden="true"/>{x}</li>)}</ul></section>}
      {r.files.length > 0 && <FileChips files={r.files}/>}
  </div>
}
