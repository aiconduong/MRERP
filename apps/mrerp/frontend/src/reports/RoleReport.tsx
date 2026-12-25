// Báo cáo Ads / Báo cáo Test: the daily report of an Ads or Test person, in the form the Team already posts in its chat
// group: screenshots, then a few lines. Under the form the day reads as that group does, one report per person.
// Owed every working day by the end of the shift; a day on approved leave owes nothing.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import type { DocPerson } from '../docs/api'
import { PersonSearch } from '../docs/sharing'
import { errorText, tb } from '../taskboard/api'
import { Avatar, INP } from '../taskboard/shared'
import type { TbPerson } from '../taskboard/types'
import { useKept } from '../ui/kept'
import { Button, EmptyState, Skeleton, surface, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { roleApi, type DeskState, type RoleDesk, type RoleKind, type RolePicture, type RoleRecipient, type RoleRow, type RoleSent, type RoleTeam } from './deskApi'
import { DOT, clock, stateText } from './deskParts'
import { isStart, periodLabel, step, today } from './period'

export const ROLE: Record<RoleKind, { title: string }> = { ads: { title: 'Báo cáo Ads' }, test: { title: 'Báo cáo Test' } }
const MAX_SIDE = 1600, MAX_PICTURES = 6

/** A pasted screenshot is scaled down before it is uploaded, so a report stays light to open. */
async function shrink(file: File, n: number): Promise<File> {
  const bitmap = await createImageBitmap(file), scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale)
  const g = canvas.getContext('2d')!
  g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); g.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85))
  if (!blob) throw new Error('no picture')
  return new File([blob], `anh-${n}.jpg`, { type: 'image/jpeg' })
}
const images = (list?: FileList | null) => [...(list ?? [])].filter((f) => f.type.startsWith('image/'))

const HEAD = 'flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2.5'

/** One screenshot reads large; several sit side by side at one height, so a report keeps its shape. */
function Pictures({ report, who, onZoom }: { report: RoleSent; who: string; onZoom: (url: string) => void }) {
  const many = report.pictures.length > 1
  if (!report.pictures.length) return null
  return <div className={cx('grid gap-2', many && 'grid-cols-2')}>
    {report.pictures.map((p, i) => <button key={p.uuid} type="button" aria-label={`Xem ảnh ${i + 1} của ${who}`} onClick={() => onZoom(p.url)} className={cx('cursor-zoom-in overflow-hidden rounded-lg border border-line bg-surface-2 transition-[border-color] hover:border-line-2', !many && 'w-fit max-w-full')}>
      <img src={p.url} alt="" loading="lazy" className={cx('block', many ? 'h-44 w-full object-cover object-top' : 'max-h-96 max-w-full')}/></button>)}
  </div>
}
export function Body({ report, who, onZoom }: { report: RoleSent; who: string; onZoom: (url: string) => void }) {
  return <div className="grid gap-3">
    <Pictures report={report} who={who} onZoom={onZoom}/>
    {report.text && <p className="max-w-[72ch] text-sm leading-6 break-words whitespace-pre-wrap text-ink">{report.text}</p>}
  </div>
}

export function Zoom({ url, onClose }: { url: string; onClose: () => void }) {
  useEffect(() => {
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [onClose])
  return <div role="dialog" aria-modal="true" aria-label="Ảnh báo cáo" onClick={() => onClose()} className="fixed inset-0 z-[1000] grid cursor-zoom-out place-items-center bg-black/80 p-4">
      <img src={url} alt="" className="max-h-full max-w-full rounded-lg bg-white"/>
      <button type="button" aria-label="Đóng ảnh" className="absolute top-4 right-4 grid size-10 cursor-pointer place-items-center rounded-full bg-white/15 text-white hover:bg-white/25"><AppIcon name="close" size={18}/></button></div>
}

type IconName = Parameters<typeof AppIcon>[0]['name']
const WEEKDAY = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
const dayOf = (d: string) => new Date(`${d}T00:00:00Z`)
/** Monday to Sunday of the week holding `date`. */
function weekOf(date: string) {
  const d = dayOf(date), back = (d.getUTCDay() + 6) % 7
  return Array.from({ length: 7 }, (_, i) => new Date(d.getTime() + (i - back) * 86400000).toISOString().slice(0, 10))
}
const TONE: Record<DeskState, string> = { due: 'bg-warning-transparent text-warning', missing: 'bg-danger-transparent text-danger', sent: 'bg-success-transparent text-success', late: 'bg-warning-transparent text-warning', off: 'bg-surface-2 text-ink-3', none: 'bg-surface-2 text-ink-3' }

/** The week at a glance: one dot per day, the day being read is ringed. Replaces the day arrows and the list of earlier days. */
function WeekStrip({ date, states, onMove }: { date: string; states: Map<string, DeskState>; onMove: (d: string) => void }) {
  const now = today(), days = weekOf(date), go = 'grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-ink-2 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-35'
  return <nav aria-label="Chọn ngày" className="flex items-center gap-1">
    <button type="button" aria-label="Tuần trước" className={go} onClick={() => onMove(step('day', days[0], -1))}><AppIcon name="chevronLeft" size={16}/></button>
    <ul className="flex flex-1 items-stretch justify-between gap-1 sm:gap-1.5">
      {days.map((d) => { const state = d === now && !states.has(d) ? undefined : states.get(d), on = d === date, later = d > now
        return <li key={d} className="flex-1"><button type="button" disabled={later} aria-current={on ? 'date' : undefined} aria-label={`${periodLabel('day', d)}${state ? `, ${stateText(state)}` : ''}`} onClick={() => onMove(d)}
          className={cx('grid w-full cursor-pointer justify-items-center gap-0.5 rounded-lg border px-1 py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40', on ? 'border-primary bg-primary-transparent' : 'border-transparent hover:bg-surface-2')}>
          <span className={cx('text-[11px] font-medium', on ? 'text-primary' : 'text-ink-3')}>{d === now ? 'Nay' : WEEKDAY[dayOf(d).getUTCDay()]}</span>
          <span className="text-sm font-semibold text-ink tabular-nums">{+d.slice(8)}</span>
          <span aria-hidden="true" className={cx('size-1.5 rounded-full', state ? DOT[state] : 'bg-transparent')}/></button></li> })}
    </ul>
    <button type="button" aria-label="Tuần sau" className={go} disabled={days[6] >= now} onClick={() => onMove(step('day', days[6], 1) > now ? now : step('day', days[6], 1))}><AppIcon name="chevronRight" size={16}/></button>
  </nav>
}

const Step = ({ n, title, hint, children }: { n: number; title: string; hint?: ReactNode; children: ReactNode }) => <section className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3 gap-y-2">
  <span aria-hidden="true" className="grid size-7 place-items-center rounded-full bg-primary-transparent text-[13px] font-semibold text-primary tabular-nums">{n}</span>
  <h3 className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 text-sm font-semibold text-ink">{title}{hint && <span className="text-xs font-normal text-ink-3 tabular-nums">{hint}</span>}</h3>
  <div className="col-start-2 min-w-0">{children}</div>
</section>

/** `writes`: this person owes the report. `leads`: reads the Team's and may remind. `tabs`: the report switcher of the page. */
export function RoleReport({ kind, me, writes, leads, onSent, tabs }: { kind: RoleKind; me: string; writes: boolean; leads: boolean; onSent: () => void; tabs?: ReactNode }) {
  const [date, setDate] = useKept(me, `reports.${kind}.date`, today, (v) => isStart('day', v))
  const [team, setTeam] = useState<RoleTeam | null>(null)
  const [desk, setDesk] = useState<RoleDesk | null>(null)
  const [failed, setFailed] = useState('')
  const [pics, setPics] = useState<RolePicture[]>([])
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [over, setOver] = useState(false)
  const [zoom, setZoom] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [people, setPeople] = useState<TbPerson[]>([])
  const file = useRef<HTMLInputElement>(null), timer = useRef(0), seq = useRef(0)
  const load = useCallback(async () => {
    const mine = ++seq.current
    setFailed('')
    try {
      const [t, d] = await Promise.all([roleApi.team(kind, date), writes ? roleApi.mine(kind, date) : null])
      if (mine !== seq.current) return
      setTeam(t); setDesk(d); setEditing(false)
      setText(d && !d.report ? d.text : ''); setPics(d && !d.report ? d.pictures : [])
    } catch (reason) { if (mine === seq.current) setFailed(errorText(reason, 'Chưa tải được báo cáo')) }
  }, [kind, date, writes])
  useEffect(() => { setTeam(null); setDesk(null); void load() }, [load])

  const now = today(), ready = desk && desk.date === date ? desk : null
  const sent = !!ready?.report, composing = !!ready && ready.state !== 'off' && (!sent || (editing && date === now))
  const room = MAX_PICTURES - pics.length, can = !!text.trim() || pics.length > 0
  const add = async (files: File[]) => {
    if (!ready || !files.length || adding || room <= 0) return
    setAdding(true)
    try {
      const known = new Set([...ready.pictures, ...pics].map((p) => p.uuid))
      const d = await roleApi.attach(kind, date, await Promise.all(files.slice(0, room).map((f, i) => shrink(f, pics.length + i + 1))))
      setDesk(d); setPics((old) => [...old, ...d.pictures.filter((p) => !known.has(p.uuid))])
      if (files.length > room) toast(`Mỗi báo cáo tối đa ${MAX_PICTURES} ảnh`, 'info')
    } catch (reason) { toast(errorText(reason, 'Chưa chèn được ảnh'), 'danger') }
    setAdding(false)
  }
  const drop = (p: RolePicture) => { setPics((old) => old.filter((x) => x.uuid !== p.uuid)); void roleApi.detach(p.uuid).catch(() => {}) }
  // The text of a report not sent yet is kept as it is typed, so a closed tab loses nothing.
  useEffect(() => {
    if (!ready || sent || text === ready.text) return
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => { void roleApi.save(kind, date, text).then((d) => setDesk((x) => x && x.date === d.date ? { ...x, text: d.text } : x)).catch(() => {}) }, 800)
    return () => window.clearTimeout(timer.current)
  }, [text, ready, sent, kind, date])
  // Only the people named at "Gửi cho" read the report (user 25/12/2026); the Leader is always one of them.
  const to: RoleRecipient[] = desk ? desk.recipients ?? [{ ...desk.leader, fixed: true, seen_at: null }, ...desk.also.map((x) => ({ ...x, fixed: false, seen_at: null }))] : []
  const chosen = to.filter((x) => !x.fixed)
  const submit = async () => {
    if (!can || busy || adding) return
    setBusy(true)
    window.clearTimeout(timer.current)
    try {
      await roleApi.send(kind, date, text, pics.map((p) => p.uuid))
      toast(`Đã gửi cho ${to.length} người`)
      onSent()
      await load()
    } catch (reason) { toast(errorText(reason, 'Chưa gửi được'), 'danger') }
    setBusy(false)
  }
  const edit = () => { setEditing(true); setText(ready?.report?.text ?? ''); setPics(ready?.report?.pictures ?? []) }
  const remind = async (rows: RoleRow[]) => {
    try { setTeam(await roleApi.remind(kind, date, rows.map((r) => r.person.id))); toast(`Đã nhắc ${rows.length} người`) } catch (e) { toast(errorText(e, 'Chưa nhắc được'), 'danger') }
  }
  useEffect(() => { if (picking && !people.length) tb.people().then(setPeople).catch(() => {}) }, [picking, people.length])
  const setAlso = async (ids: string[]) => {
    try { const d = await roleApi.also(kind, ids); setDesk((x) => x && { ...x, also: d.also, recipients: d.recipients }) } catch (e) { toast(errorText(e, 'Chưa lưu được người nhận'), 'danger') }
  }

  const states = new Map((desk?.history ?? []).map((h) => [h.date, h.state] as const))
  if (ready) states.set(date, ready.state)
  const strip = <WeekStrip date={date} states={states} onMove={setDate}/>
  const bar = tabs && <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{tabs}</div>
  if (failed) return <div className="grid gap-4">{bar}<div className={surface}><EmptyState icon="feed" title={failed} action={<Button onClick={() => void load()}>Tải lại</Button>}/></div></div>

  const rows = team?.rows ?? []
  // What others sent to me this day. My own report sits in its own card above.
  const inbox = rows.filter((r) => r.report && r.person.id !== me).sort((a, b) => a.sent_at!.localeCompare(b.sent_at!))
  const waiting = rows.filter((r) => (r.state === 'due' || r.state === 'missing') && r.person.id !== me)
  const name = ROLE[kind].title, on = date === now ? 'hôm nay' : `ngày ${periodLabel('day', date)}`
  // One sentence says where the day stands and what to do next.
  const head: [IconName, string, DeskState] | null = !writes ? null : !ready ? null
    : ready.state === 'off' && !sent ? ['leave', `${date === now ? 'Hôm nay' : 'Ngày này'} bạn nghỉ, không phải gửi báo cáo`, 'off']
    : sent ? ['check', `Đã gửi ${name} ${on}`, ready.state === 'late' ? 'late' : 'sent']
    : ready.state === 'missing' ? ['bell', `Bạn chưa gửi ${name} ${on}`, 'missing']
    : ['edit', `Bạn chưa gửi ${name} ${on}`, 'due']

  return <div className="mx-auto grid w-full max-w-[880px] gap-4">
    {bar}
    <section className={cx(surface, 'grid gap-3 p-4')} aria-label="Tình hình báo cáo">
      {writes && !ready ? <div className="flex items-center gap-3" role="status" aria-label="Đang tải"><Skeleton className="size-11 rounded-full"/><div className="grid flex-1 gap-2"><Skeleton className="h-5 w-64 max-w-full"/><Skeleton className="h-4 w-40"/></div></div>
        : head ? <div className="flex items-center gap-3">
          <span aria-hidden="true" className={cx('grid size-11 shrink-0 place-items-center rounded-full', TONE[head[2]])}><AppIcon name={head[0]} size={20}/></span>
          <div className="grid min-w-0 flex-1 gap-0.5"><h2 className="text-[17px] leading-6 font-semibold text-balance text-ink">{head[1]}</h2></div>
          {sent && !editing && date === now && <Button size="sm" icon="edit" onClick={edit}>Sửa</Button>}
        </div>
        : <div className="flex items-center gap-3"><span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-primary-transparent text-primary"><AppIcon name="feed" size={20}/></span>
          <div className="grid min-w-0 gap-0.5"><h2 className="text-[17px] leading-6 font-semibold text-ink">{name} gửi cho bạn</h2><p className="text-[13px] text-ink-2 tabular-nums">{team ? `${inbox.length} báo cáo ${on}` : 'Đang tải…'}</p></div></div>}
      <div className="border-t border-line pt-3">{strip}</div>
    </section>

    {composing && <form className={cx(surface, 'role-report overflow-hidden')} aria-label="Viết báo cáo" onSubmit={(e) => { e.preventDefault(); void submit() }}
      onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit() } }}
      onPaste={(e) => { const files = images(e.clipboardData.files); if (files.length) { e.preventDefault(); void add(files) } }}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void add(images(e.dataTransfer.files)) }}>
      <div className="grid gap-5 p-4 sm:p-5">
        <Step n={1} title="Dán ảnh chụp màn hình" hint={`${pics.length}/${MAX_PICTURES}`}>
          <ul className="flex flex-wrap gap-2" aria-label="Ảnh chụp màn hình">
            {pics.map((p, i) => <li key={p.uuid} className="relative h-24 overflow-hidden rounded-lg border border-line bg-surface-2">
              <button type="button" aria-label={`Xem ảnh ${i + 1}`} onClick={() => setZoom(p.url)} className="block h-full cursor-zoom-in"><img src={p.url} alt="" className="h-full max-w-56 object-cover object-top"/></button>
              <button type="button" aria-label={`Bỏ ảnh ${i + 1}`} onClick={() => drop(p)} className="absolute top-1 right-1 grid size-6 cursor-pointer place-items-center rounded-full bg-ink/70 text-white hover:bg-danger"><AppIcon name="close" size={12}/></button></li>)}
            {room > 0 && <li className={pics.length ? '' : 'w-full'}>
              <button type="button" disabled={adding} onClick={() => file.current?.click()} className={cx('flex h-24 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed text-[13px] font-medium transition-colors disabled:cursor-progress disabled:opacity-60',
                over ? 'border-primary bg-primary-transparent text-primary' : 'border-line-2 text-ink-2 hover:border-primary hover:text-primary', pics.length ? 'w-28 flex-col gap-1' : 'w-full')}>
                {!adding && <AppIcon name={pics.length ? 'plus' : 'image'} size={18}/>}{adding ? 'Đang tải…' : pics.length ? 'Thêm ảnh' : <span>Dán ảnh <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-sans text-[11px] text-ink-2">Ctrl V</kbd>, kéo thả, hoặc bấm để chọn</span>}</button></li>}
          </ul>
          <input ref={file} type="file" accept="image/*" multiple className="hidden" aria-label="Chọn ảnh" onChange={(e) => { void add(images(e.target.files)); e.target.value = '' }}/>
        </Step>
        <Step n={2} title="Viết vài dòng" hint={text.length > 3500 ? `${text.length}/4000` : undefined}>
          <textarea id="role-text" aria-label="Nội dung" rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} className={cx(INP, '[field-sizing:content] min-h-24 resize-y leading-6')}/>
        </Step>
        <Step n={3} title="Gửi cho ai" hint="Chỉ những người này đọc được">
          <ul className="flex flex-wrap items-center gap-2" aria-label="Người nhận">
            {to.map((x) => <li key={x.id} className="inline-flex h-9 max-w-full items-center gap-2 rounded-full border border-line bg-surface-2 py-1 pr-1.5 pl-1">
              <Avatar name={x.full_name} seed={x.username} size={26}/><span className="min-w-0 truncate text-[13px] font-medium text-ink">{x.full_name}</span>
              {x.fixed ? <span className="mr-1.5 inline-flex items-center gap-1 text-xs text-ink-3"><AppIcon name="lock" size={12}/>Leader</span>
                : <button type="button" aria-label={`Bỏ ${x.full_name}`} onClick={() => void setAlso(chosen.filter((y) => y.id !== x.id).map((y) => y.id))} className="grid size-6 cursor-pointer place-items-center rounded-full text-ink-3 hover:bg-line hover:text-danger"><AppIcon name="close" size={13}/></button>}</li>)}
            {chosen.length < 10 && !picking && <li><button type="button" onClick={() => setPicking(true)} className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-line-2 px-3 text-[13px] font-medium text-ink-2 hover:border-primary hover:text-primary"><AppIcon name="plus" size={14}/>Thêm người</button></li>}
          </ul>
          {picking && <div className="mt-2 flex items-start gap-2"><div className="min-w-0 flex-1"><PersonSearch id="role-also" people={people as unknown as DocPerson[]} taken={[me, ...to.map((x) => x.id)]} onPick={(x) => { setPicking(false); void setAlso([...chosen.map((y) => y.id), x.id]) }}/></div><Button variant="ghost" onClick={() => setPicking(false)}>Xong</Button></div>}
        </Step>
      </div>
      <footer className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2.5 border-t border-line bg-surface-2 px-4 py-3 sm:px-5">
        {editing && <Button variant="ghost" onClick={() => void load()}>Hủy</Button>}
        <Button variant="primary" icon="send" type="submit" busy={busy} disabled={adding || !can} title="Ctrl + Enter" className="max-sm:flex-1">{editing ? 'Gửi lại' : date < now ? 'Gửi bù' : 'Gửi'} cho {to.length} người</Button>
      </footer>
    </form>}

    {ready && sent && !editing && <section className={cx(surface, 'overflow-hidden')} aria-label="Báo cáo của bạn">
      <h3 className={cx(HEAD, 'text-sm font-semibold text-ink')}>Báo cáo của bạn</h3>
      <div className="p-4 sm:p-5"><Body report={ready.report!} who="bạn" onZoom={setZoom}/></div>
      <footer className="border-t border-line bg-surface-2 px-4 py-3 sm:px-5">
        <h4 className="mb-2 text-xs font-medium text-ink-3">Người nhận</h4>
        <ul className="grid gap-x-8 gap-y-2 sm:grid-cols-2" aria-label="Người nhận">
          {to.map((x) => <li key={x.id} className="flex items-center gap-2.5"><Avatar name={x.full_name} seed={x.username} size={28}/>
            <span className="grid min-w-0 flex-1"><span className="truncate text-[13px] font-medium text-ink">{x.full_name}</span><span className="truncate text-xs text-ink-3">{x.position}</span></span>
            {x.seen_at ? <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-success tabular-nums"><AppIcon name="eye" size={13}/>Đã xem {clock(x.seen_at)}</span> : <span className="shrink-0 text-xs text-ink-3">Chưa xem</span>}</li>)}
        </ul>
      </footer>
    </section>}

    {(!writes || inbox.length > 0 || leads) && <section className={cx(surface, 'overflow-hidden')} aria-label="Gửi cho bạn">
      <header className={HEAD}>
        <h3 className="text-sm font-semibold text-ink">Gửi cho bạn</h3>
        {team && <span className="text-[13px] text-ink-3 tabular-nums">{inbox.length}</span>}
        {leads && waiting.length > 0 && <Button size="sm" icon="bell" className="ml-auto" onClick={() => void remind(waiting)}>Nhắc {waiting.length} người chưa gửi</Button>}
      </header>
      <div className="divide-y divide-line" role="log" aria-label="Báo cáo gửi cho bạn">
        {!team ? <div className="grid gap-3 p-4">{[0, 1].map((i) => <Skeleton key={i} className="h-24 rounded-lg"/>)}</div>
          : !inbox.length ? <EmptyState icon="feed" title={`Chưa ai gửi báo cáo cho bạn ${on}`}/>
          : inbox.map((r) => <article key={r.person.id} className="grid gap-3 p-4 sm:p-5">
            <header className="flex items-center gap-2.5"><Avatar name={r.person.full_name} seed={r.person.username} size={32}/>
              <span className="grid min-w-0 flex-1"><b className="truncate text-sm font-semibold text-ink">{r.person.full_name}</b><span className="truncate text-xs text-ink-3">{r.person.position}</span></span>
              <span className={cx('shrink-0 text-xs tabular-nums', r.state === 'late' ? 'font-medium text-warning' : 'text-ink-3')}>{r.state === 'late' && 'Gửi muộn · '}{clock(r.sent_at!)}</span></header>
            <Body report={r.report!} who={r.person.full_name} onZoom={setZoom}/>
          </article>)}
      </div>
    </section>}

    {zoom && <Zoom url={zoom} onClose={() => setZoom(null)}/>}
  </div>
}
