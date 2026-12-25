// Báo cáo Ads / Báo cáo Test: the daily report of an Ads or Test person, in the form the Team already posts in its chat
// group: screenshots, then a few lines. Under the form the day reads as that group does, one report per person.
// Owed every working day by the end of the shift; a day on approved leave owes nothing.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import type { DocPerson } from '../docs/api'
import { PersonSearch } from '../docs/sharing'
import { errorText, tb } from '../taskboard/api'
import { Avatar, INP, Modal, ModalHeader } from '../taskboard/shared'
import type { TbPerson } from '../taskboard/types'
import { useKept } from '../ui/kept'
import { Button, EmptyState, Skeleton, surface, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { notOwed, roleApi, type RoleDesk, type RoleKind, type RolePicture, type RoleRow, type RoleSent, type RoleTeam } from './deskApi'
import { Chip, clock } from './deskParts'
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

function DayNav({ date, onMove }: { date: string; onMove: (d: string) => void }) {
  const now = today(), go = 'grid size-8 cursor-pointer place-items-center rounded-lg text-ink-2 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-35'
  return <>
    <div className="inline-flex items-center">
      <button type="button" aria-label="Ngày trước" onClick={() => onMove(step('day', date, -1))} className={cx(go, '-ml-1.5')}><AppIcon name="chevronLeft" size={16}/></button>
      <h2 className="text-[15px] font-semibold text-ink tabular-nums">{periodLabel('day', date)}</h2>
      <button type="button" aria-label="Ngày sau" disabled={date >= now} onClick={() => onMove(step('day', date, 1))} className={go}><AppIcon name="chevronRight" size={16}/></button>
    </div>
    {date !== now && <Button size="sm" variant="ghost" onClick={() => onMove(now)}>Hôm nay</Button>}
  </>
}

const unsent = (r: RoleRow) => r.state === 'due' || r.state === 'missing'
const LABEL = 'mb-1.5 flex items-baseline justify-between text-[13px] font-semibold text-ink'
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
  const submit = async () => {
    if (!can || busy || adding) return
    setBusy(true)
    window.clearTimeout(timer.current)
    try {
      await roleApi.send(kind, date, text, pics.map((p) => p.uuid))
      toast(`Đã gửi ${ROLE[kind].title}`)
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
  const also = desk?.also ?? []
  const setAlso = async (ids: string[]) => {
    try { const d = await roleApi.also(kind, ids); setDesk((x) => x && { ...x, also: d.also }) } catch (e) { toast(errorText(e, 'Chưa lưu được người nhận'), 'danger') }
  }
  const sendTo = desk && <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">Gửi cho
    <span className="flex min-w-0 items-center gap-2"><Avatar name={desk.leader.full_name} seed={desk.leader.username} size={24}/><b className="truncate font-semibold text-ink">{desk.leader.full_name}</b></span>
    {also.length > 0 && <span className="flex items-center -space-x-1.5" aria-hidden="true">{also.slice(0, 4).map((x) => <span key={x.id} className="rounded-full ring-2 ring-surface-2"><Avatar name={x.full_name} seed={x.username} size={24}/></span>)}</span>}
    <button type="button" aria-label="Chọn người nhận" onClick={() => setPicking(true)} className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-line-2 bg-surface px-2.5 text-xs font-medium text-ink hover:border-primary hover:text-primary">
      {also.length ? `và ${also.length} người khác` : <><AppIcon name="plus" size={13}/>Thêm người</>}</button>
  </span>
  const jump = (id: string) => document.getElementById(`role-post-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })

  const bar = <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
    {tabs}
    <div className={cx(surface, 'flex h-10 items-center gap-1 px-2 shadow-none!', !tabs && 'ml-auto')}><DayNav date={date} onMove={setDate}/></div>
  </div>
  if (failed) return <div className="grid gap-4">{bar}<div className={surface}><EmptyState icon="feed" title={failed} action={<Button onClick={() => void load()}>Tải lại</Button>}/></div></div>

  const rows = team?.rows ?? []
  // The writer's own report sits in its own card above; the feed is everyone else's.
  const posts = rows.filter((r) => r.report && r.person.id !== me).sort((a, b) => a.sent_at!.localeCompare(b.sent_at!))
  const owed = rows.filter((r) => !notOwed(r.state)), waiting = rows.filter(unsent), nudge = waiting.filter((r) => r.person.id !== me)
  const order = (r: RoleRow) => unsent(r) ? 0 : r.report ? 1 : 2
  const listed = [...rows].sort((a, b) => order(a) - order(b) || a.person.full_name.localeCompare(b.person.full_name, 'vi'))

  return <div className="grid gap-4">
    {bar}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="grid min-w-0 gap-4">
        {writes && !ready && <div className={cx(surface, 'grid gap-3 p-4')} role="status" aria-label="Đang tải"><Skeleton className="h-4 w-40"/><Skeleton className="h-24 rounded-lg"/><Skeleton className="h-20 rounded-lg"/></div>}

        {ready?.state === 'off' && !sent && <div className={cx(surface, 'px-4 py-3 text-[13px] text-ink-2')}>Ngày nghỉ, bạn không phải gửi báo cáo.</div>}

        {composing && <form className={cx(surface, 'role-report overflow-hidden')} aria-label="Viết báo cáo" onSubmit={(e) => { e.preventDefault(); void submit() }}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit() } }}
          onPaste={(e) => { const files = images(e.clipboardData.files); if (files.length) { e.preventDefault(); void add(files) } }}
          onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void add(images(e.dataTransfer.files)) }}>
          <header className={HEAD}>
            <h2 className="text-[15px] font-semibold text-ink">{editing ? 'Sửa báo cáo' : `${ROLE[kind].title} của bạn`}</h2>
            <span className="ml-auto flex items-center gap-2 text-[13px] text-ink-2 tabular-nums">{!sent && <>Hạn {clock(ready.due_at)}<Chip state={ready.state} due={ready.due_at}/></>}</span>
          </header>
          <div className="grid gap-4 p-4">
            <div>
              <div className={LABEL}><span id="role-pics">Ảnh chụp màn hình</span><span className="text-xs font-normal text-ink-3 tabular-nums">{pics.length}/{MAX_PICTURES}</span></div>
              <ul className="flex flex-wrap gap-2" aria-labelledby="role-pics">
                {pics.map((p, i) => <li key={p.uuid} className="group relative h-24 overflow-hidden rounded-lg border border-line bg-surface-2">
                  <button type="button" aria-label={`Xem ảnh ${i + 1}`} onClick={() => setZoom(p.url)} className="block h-full cursor-zoom-in"><img src={p.url} alt="" className="h-full max-w-56 object-cover object-top"/></button>
                  <button type="button" aria-label={`Bỏ ảnh ${i + 1}`} onClick={() => drop(p)} className="absolute top-1 right-1 grid size-6 cursor-pointer place-items-center rounded-full bg-ink/70 text-white hover:bg-danger"><AppIcon name="close" size={12}/></button></li>)}
                {room > 0 && <li className={pics.length ? '' : 'w-full'}>
                  <button type="button" disabled={adding} onClick={() => file.current?.click()} className={cx('flex h-24 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed text-[13px] font-medium transition-colors disabled:cursor-progress disabled:opacity-60',
                    over ? 'border-primary bg-primary-transparent text-primary' : 'border-line-2 text-ink-2 hover:border-primary hover:text-primary', pics.length ? 'w-28 flex-col gap-1' : 'w-full')}>
                    {!adding && <AppIcon name="plus" size={18}/>}{adding ? 'Đang tải…' : pics.length ? 'Thêm ảnh' : <span>Dán ảnh <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-sans text-[11px] text-ink-2">Ctrl V</kbd>, kéo thả, hoặc bấm để chọn</span>}</button></li>}
              </ul>
              <input ref={file} type="file" accept="image/*" multiple className="hidden" aria-label="Chọn ảnh" onChange={(e) => { void add(images(e.target.files)); e.target.value = '' }}/>
            </div>
            <div>
              <label className={LABEL} htmlFor="role-text"><span>Nội dung</span><span className="text-xs font-normal text-ink-3 tabular-nums">{text.length > 3500 ? `${text.length}/4000` : ''}</span></label>
              <textarea id="role-text" rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} className={cx(INP, '[field-sizing:content] min-h-24 resize-y leading-6')}/>
            </div>
          </div>
          <footer className="flex flex-wrap items-center gap-x-3 gap-y-2.5 border-t border-line bg-surface-2 px-4 py-3">
            {sendTo}
            <span className="flex-1"/>
            {editing && <Button variant="ghost" onClick={() => void load()}>Hủy</Button>}
            <Button variant="primary" type="submit" busy={busy} disabled={adding || !can} title="Ctrl + Enter" className="max-sm:flex-1">{editing ? 'Gửi lại' : date < now ? 'Gửi bù' : 'Gửi báo cáo'}</Button>
          </footer>
        </form>}

        {ready && sent && !editing && <section className={cx(surface, 'overflow-hidden')} aria-label="Báo cáo của bạn">
          <header className={HEAD}>
            <h2 className="text-[15px] font-semibold text-ink">{ROLE[kind].title} của bạn</h2>
            <span className={cx('flex items-center gap-1.5 text-[13px] font-medium tabular-nums', ready.state === 'late' ? 'text-warning' : 'text-success')}><AppIcon name="check" size={15}/>{ready.state === 'late' ? 'Gửi muộn' : 'Đã gửi'} {clock(ready.report!.sent_at)}</span>
            {date === now && <Button size="sm" icon="edit" className="ml-auto" onClick={edit}>Sửa</Button>}
          </header>
          <div className="p-4"><Body report={ready.report!} who="bạn" onZoom={setZoom}/></div>
          <footer className="border-t border-line bg-surface-2 px-4 py-2.5">{sendTo}</footer>
        </section>}

        <section className={cx(surface, 'overflow-hidden')} aria-label="Báo cáo của Team">
          <header className={HEAD}>
            <h2 className="text-[15px] font-semibold text-ink">{writes ? 'Báo cáo của Team' : ROLE[kind].title}</h2>
            {team && <span className="text-[13px] text-ink-3 tabular-nums">{posts.length}</span>}
            {team && <span className="ml-auto text-[13px] text-ink-2 tabular-nums lg:hidden"><b className="font-semibold text-ink">{owed.length - waiting.length}/{owed.length}</b> đã gửi</span>}
          </header>
          <div className="divide-y divide-line" role="log" aria-label="Báo cáo trong ngày">
            {!team ? <div className="grid gap-3 p-4">{[0, 1].map((i) => <Skeleton key={i} className="h-24 rounded-lg"/>)}</div>
              : !posts.length ? <EmptyState icon="feed" title={writes && rows.length < 2 ? 'Team chưa có ai khác viết báo cáo này' : 'Chưa ai gửi báo cáo'}/>
              : posts.map((r) => <article key={r.person.id} id={`role-post-${r.person.id}`} className="grid scroll-mt-4 gap-3 p-4">
                <header className="flex items-center gap-2.5"><Avatar name={r.person.full_name} seed={r.person.username} size={32}/>
                  <span className="grid min-w-0 flex-1"><b className="truncate text-sm font-semibold text-ink">{r.person.full_name}</b><span className="truncate text-xs text-ink-3">{r.person.position}</span></span>
                  <span className={cx('shrink-0 text-xs tabular-nums', r.state === 'late' ? 'font-medium text-warning' : 'text-ink-3')}>{r.state === 'late' && 'Gửi muộn · '}{clock(r.sent_at!)}</span></header>
                <Body report={r.report!} who={r.person.full_name} onZoom={setZoom}/>
              </article>)}
          </div>
        </section>
      </div>

      <aside className="grid gap-4 lg:sticky lg:top-4" aria-label="Tình hình trong ngày">
        <section className={cx(surface, 'overflow-hidden')}>
          <header className={HEAD}>
            <h3 className="text-[13px] font-semibold text-ink">Ai đã gửi</h3>
            {team && <span className="ml-auto text-[13px] text-ink-2 tabular-nums"><b className="font-semibold text-ink">{owed.length - waiting.length}/{owed.length}</b></span>}
          </header>
          {!team ? <div className="grid gap-3 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-5"/>)}</div> : <ul className="divide-y divide-line">
            {listed.map((r) => { const name = <><Avatar name={r.person.full_name} seed={r.person.username} size={24}/><span className="min-w-0 flex-1 truncate text-left text-[13px] text-ink">{r.person.full_name}{r.person.id === me && <span className="text-ink-3"> (bạn)</span>}</span></>
              const tail = r.report ? <span className={cx('shrink-0 text-xs tabular-nums', r.state === 'late' ? 'font-medium text-warning' : 'text-ink-3')}>{clock(r.sent_at!)}</span>
                : r.state === 'missing' ? <span className="shrink-0 text-xs font-medium text-danger">Chưa gửi</span> : r.state === 'due' ? <span className="shrink-0 text-xs font-medium text-warning">Chưa gửi</span>
                : <span className="shrink-0 text-xs text-ink-3">{r.state === 'off' ? 'Nghỉ' : ''}</span>
              return <li key={r.person.id}>{r.report && r.person.id !== me
                ? <button type="button" onClick={() => jump(r.person.id)} className="flex w-full cursor-pointer items-center gap-2.5 px-4 py-2 hover:bg-surface-2">{name}{tail}</button>
                : <div className="flex items-center gap-2.5 px-4 py-2">{name}{tail}</div>}</li> })}
          </ul>}
          {leads && nudge.length > 0 && <div className="border-t border-line p-3"><Button icon="bell" className="w-full" onClick={() => void remind(nudge)}>Nhắc {nudge.length} người chưa gửi</Button></div>}
        </section>

        {ready && ready.history.length > 0 && <section className={cx(surface, 'overflow-hidden')} aria-label="Các ngày trước">
          <h3 className={cx(HEAD, 'text-[13px] font-semibold text-ink')}>Các ngày trước</h3>
          <ul className="divide-y divide-line">{ready.history.map((h) => <li key={h.date}><button type="button" aria-current={h.date === date || undefined} onClick={() => setDate(h.date)} className={cx('flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-2 text-left text-[13px]', h.date === date ? 'bg-primary-transparent font-semibold text-ink' : 'text-ink hover:bg-surface-2')}>
            <span className="tabular-nums">{periodLabel('day', h.date)}</span><Chip state={h.state}/></button></li>)}</ul>
        </section>}
      </aside>
    </div>

    {picking && desk && <Modal onClose={() => setPicking(false)} className="max-w-md">
      <ModalHeader title="Người nhận báo cáo" onClose={() => setPicking(false)}/>
      <div className="grid min-h-72 content-start gap-3 p-5">
        <p className="flex items-center gap-2.5 rounded-lg bg-surface-2 px-3 py-2 text-sm"><Avatar name={desk.leader.full_name} seed={desk.leader.username} size={28}/><b className="flex-1 font-medium text-ink">{desk.leader.full_name}</b><span className="text-xs text-ink-3">Luôn nhận</span></p>
        {also.map((x) => <p key={x.id} className="flex items-center gap-2.5 px-3 text-sm"><Avatar name={x.full_name} seed={x.username} size={28}/><span className="grid min-w-0 flex-1"><span className="truncate text-ink">{x.full_name}</span><span className="truncate text-xs text-ink-3">{x.position}</span></span>
          <button type="button" aria-label={`Bỏ ${x.full_name}`} onClick={() => void setAlso(also.filter((y) => y.id !== x.id).map((y) => y.id))} className="grid size-7 cursor-pointer place-items-center rounded text-ink-3 hover:text-danger"><AppIcon name="close" size={14}/></button></p>)}
        {also.length < 10 && <PersonSearch id="role-also" people={people as unknown as DocPerson[]} taken={[me, desk.leader.id, ...also.map((x) => x.id)]} onPick={(x) => void setAlso([...also.map((y) => y.id), x.id])}/>}
      </div>
    </Modal>}

    {zoom && <Zoom url={zoom} onClose={() => setZoom(null)}/>}
  </div>
}
