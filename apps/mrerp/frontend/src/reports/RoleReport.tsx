// Báo cáo Ads / Báo cáo Test: the daily report of an Ads or Test person, in the form the Team already posts in its chat
// group: screenshots, then a few lines. Under the form the day reads as that group does, one report per person.
// Owed every working day by the end of the shift; a day on approved leave owes nothing.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import { errorText, tb } from '../taskboard/api'
import { Avatar, INP } from '../taskboard/shared'
import type { TbPerson } from '../taskboard/types'
import { useKept } from '../ui/kept'
import { Button, EmptyState, Skeleton, surface, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { roleApi, type DeskState, type RoleDesk, type RoleKind, type RolePicture, type RoleRecipient, type RoleRow, type RoleSent, type RoleTeam } from './deskApi'
import { clock } from './deskParts'
import { PeriodStrip, Recipients, StatusLine, Step, type IconName } from './formParts'
import { isStart, periodLabel, today } from './period'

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
  // Only the people named at "Gửi cho" read the report. The Leader is there to begin with and can be taken out like anyone else.
  const lead = desk?.leader.id, to: (RoleRecipient & { label?: string })[] = (desk?.recipients ?? []).map((x) => x.id === lead ? { ...x, label: x.position } : x)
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
  const setTo = async (ids: string[]) => {
    try { const d = await roleApi.also(kind, ids.filter((x) => x !== lead), ids.includes(lead ?? '')); setDesk((x) => x && { ...x, also: d.also, recipients: d.recipients }) } catch (e) { toast(errorText(e, 'Chưa lưu được người nhận'), 'danger') }
  }

  const states = new Map((desk?.history ?? []).map((h) => [h.date, h.state] as const))
  if (ready) states.set(date, ready.state)
  const strip = <PeriodStrip kind="day" start={date} states={states} onMove={setDate}/>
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
        : head ? <StatusLine icon={head[0]} text={head[1]} state={head[2]}>{sent && !editing && date === now && <Button size="sm" icon="edit" onClick={edit}>Sửa</Button>}</StatusLine>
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
          <Recipients to={to} me={me} people={people} picking={picking} setPicking={setPicking} full={to.length >= 11}
            onAdd={(id) => void setTo([...to.map((y) => y.id), id])} onDrop={(id) => void setTo(to.filter((y) => y.id !== id).map((y) => y.id))}/>
        </Step>
      </div>
      <footer className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2.5 border-t border-line bg-surface-2 px-4 py-3 sm:px-5">
        {editing && <Button variant="ghost" onClick={() => void load()}>Hủy</Button>}
        <Button variant="primary" icon="send" type="submit" busy={busy} disabled={adding || !can || !to.length} title="Ctrl + Enter" className="max-sm:flex-1">{!to.length ? 'Chưa chọn người nhận' : `${editing ? 'Gửi lại' : date < now ? 'Gửi bù' : 'Gửi'} cho ${to.length} người`}</Button>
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
