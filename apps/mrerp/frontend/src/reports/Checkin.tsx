// Check-in: a sheet link and a text box, once a day, to the Leader. Nothing here touches the reports.
import { useCallback, useEffect, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { errorText } from '../taskboard/api'
import { Avatar, INP } from '../taskboard/shared'
import { useKept } from '../ui/kept'
import { Button, EmptyState, Skeleton, surface, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { checkinApi, type CheckinDesk, type CheckinRow, type CheckinSent } from './checkinApi'
import type { DeskState } from './deskApi'
import { clock } from './deskParts'
import { PeriodStrip, StatusLine, Step } from './formParts'
import { isStart, periodLabel, today } from './period'

const isLink = (v: string) => /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(v)
const day = (d: string) => d === today() ? 'hôm nay' : periodLabel('day', d).replace(/^./, (c) => c.toLowerCase())

const SheetLink = ({ url }: { url: string }) => <a href={url} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-full items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm font-medium text-primary hover:border-primary">
  <AppIcon name="external" size={15}/><span className="truncate">{url.replace(/^https?:\/\//, '')}</span></a>
const Sent = ({ sent }: { sent: CheckinSent }) => <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] justify-items-start gap-3">
  <SheetLink url={sent.link}/>{sent.text && <p className="max-w-[72ch] text-sm leading-6 break-words whitespace-pre-line text-ink">{sent.text}</p>}</div>

export function MyCheckin({ me, onSent }: { me: string; onSent: () => void }) {
  const [date, setDate] = useKept(me, 'checkin.date', today, (v) => isStart('day', v))
  const [desk, setDesk] = useState<CheckinDesk | null>(null)
  const [failed, setFailed] = useState('')
  const [link, setLink] = useState(''), [text, setText] = useState('')
  const [editing, setEditing] = useState(false), [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    setFailed('')
    try { const d = await checkinApi.mine(date); setDesk(d); setLink(d.link); setText(d.text) } catch (e) { setFailed(errorText(e, 'Chưa tải được Check-in')) }
  }, [date])
  useEffect(() => { setEditing(false); void load() }, [load])
  if (failed) return <div className={surface}><EmptyState icon="feed" title={failed} action={<Button onClick={() => void load()}>Tải lại</Button>}/></div>
  const ready = desk?.date === date ? desk : null, sent = ready?.sent, writing = !!ready && (!sent || editing), wrong = !!link.trim() && !isLink(link.trim())
  const submit = async () => {
    setBusy(true)
    try { setDesk(await checkinApi.send(date, link.trim(), text.trim())); setEditing(false); toast('Đã gửi Check-in'); onSent() } catch (e) { toast(errorText(e, 'Chưa gửi được'), 'danger') }
    setBusy(false)
  }
  return <div className="mx-auto grid w-full max-w-[880px] gap-4">
    <section className={cx(surface, 'grid gap-3 p-4')} aria-label="Tình hình Check-in">
      {!ready ? <div className="flex items-center gap-3" role="status" aria-label="Đang tải"><Skeleton className="size-11 rounded-full"/><Skeleton className="h-5 w-64 max-w-full"/></div>
        : <StatusLine icon={sent ? 'check' : ready.state === 'missing' ? 'bell' : 'edit'} state={ready.state} text={sent ? `Đã gửi Check-in ${day(date)}` : `Bạn chưa gửi Check-in ${day(date)}`}>{sent && !editing && date === today() && <Button size="sm" icon="edit" onClick={() => setEditing(true)}>Sửa</Button>}</StatusLine>}
      <div className="border-t border-line pt-3"><PeriodStrip kind="day" start={date} states={new Map((ready?.history ?? []).map((h) => [h.date, h.state]))} onMove={(d) => setDate(d, today())}/></div>
    </section>
    {writing && <form className={cx(surface, 'min-w-0')} aria-label="Viết Check-in" onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <div className="grid gap-5 p-4 sm:p-5">
        <Step n={1} title="Link Sheet">
          <input type="url" inputMode="url" aria-label="Link Sheet" aria-invalid={wrong || undefined} value={link} onChange={(e) => setLink(e.target.value)} className={INP}/>
          {wrong && <p role="alert" className="mt-1.5 text-[13px] text-danger">Link phải bắt đầu bằng https://</p>}
        </Step>
        <Step n={2} title="Nội dung"><textarea rows={5} maxLength={5000} aria-label="Nội dung Check-in" value={text} onChange={(e) => setText(e.target.value)} className={cx(INP, '[field-sizing:content] min-h-32 resize-y leading-6')}/></Step>
      </div>
      <footer className="flex flex-wrap items-center justify-end gap-3 rounded-b-card border-t border-line bg-surface-2 px-4 py-3 sm:px-5">
        {editing && <Button variant="ghost" onClick={() => { setEditing(false); setLink(ready.link); setText(ready.text) }}>Đóng</Button>}
        <Button variant="primary" icon="send" type="submit" busy={busy} disabled={!isLink(link.trim()) || !text.trim() || (!!sent && sent.link === link.trim() && sent.text === text.trim())} className="max-sm:flex-1">{sent ? 'Gửi lại' : date < today() ? 'Gửi bù' : 'Gửi'}{ready.leader ? ` cho ${ready.leader.full_name}` : ''}</Button>
      </footer>
    </form>}
    {sent && !writing && <section className={surface} aria-label="Check-in của bạn">
      <h3 className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 border-b border-line px-4 py-2.5 text-sm font-semibold text-ink sm:px-5">Check-in của bạn<span className="text-xs font-normal text-ink-3 tabular-nums">Gửi {clock(sent.sent_at)}</span></h3>
      <div className="p-4 sm:p-5"><Sent sent={sent}/></div>
    </section>}
  </div>
}

export function TeamCheckin({ me, onSetup }: { me: string; onSetup: () => void }) {
  const [date, setDate] = useKept(me, 'checkin.team-date', today, (v) => isStart('day', v))
  const [rows, setRows] = useState<CheckinRow[] | null>(null)
  const [failed, setFailed] = useState(''), [busy, setBusy] = useState(false)
  const load = useCallback(() => { setRows(null); setFailed(''); return checkinApi.team(date).then((r) => setRows(r.rows)).catch((e) => setFailed(errorText(e, 'Chưa tải được Check-in'))) }, [date])
  useEffect(() => { void load() }, [load])
  if (failed) return <div className={surface}><EmptyState icon="feed" title={failed} action={<Button onClick={() => void load()}>Tải lại</Button>}/></div>
  const sent = (rows ?? []).filter((r) => r.sent), off = (rows ?? []).filter((r) => !r.sent && r.state === 'off'), todo = (rows ?? []).filter((r) => !r.sent && r.state !== 'off')
  const state: DeskState = !rows ? 'none' : todo.length ? 'due' : 'sent'
  const remind = async (list: CheckinRow[]) => {
    setBusy(true)
    try { setRows((await checkinApi.remind(date, list.map((r) => r.person.id))).rows); toast(list.length === 1 ? `Đã nhắc ${list[0].person.full_name}` : `Đã nhắc ${list.length} người`) } catch (e) { toast(errorText(e, 'Chưa nhắc được'), 'danger') }
    setBusy(false)
  }
  const who = (r: CheckinRow) => <><Avatar name={r.person.full_name} seed={r.person.username} size={34}/><span className="grid min-w-0 flex-1"><b className="truncate text-sm font-semibold text-ink">{r.person.full_name}</b><span className="truncate text-xs text-ink-3">{r.person.position}</span></span></>
  const head = (title: string, n: number) => <h3 className="flex min-h-12 items-center gap-2 border-b border-line px-4 py-2.5 text-sm font-semibold text-ink sm:px-5">{title}<span className="font-normal text-ink-3 tabular-nums">{n}</span></h3>
  return <div className="mx-auto grid w-full max-w-[880px] gap-4">
    <section className={cx(surface, 'grid gap-3 p-4')} aria-label="Tình hình Check-in của Team">
      {!rows ? <div className="flex items-center gap-3" role="status" aria-label="Đang tải"><Skeleton className="size-11 rounded-full"/><Skeleton className="h-5 w-64 max-w-full"/></div>
        : <StatusLine icon={todo.length ? 'edit' : 'check'} state={state} text={!rows.length ? 'Chưa ai phải gửi Check-in' : todo.length ? `${sent.length}/${sent.length + todo.length} người đã gửi` : `Mọi người đã gửi Check-in ${day(date)}`}>
          {!rows.length ? <Button size="sm" onClick={onSetup}>Chọn người gửi</Button> : todo.length > 0 && <Button size="sm" icon="bell" busy={busy} onClick={() => void remind(todo)}>Nhắc {todo.length} người</Button>}</StatusLine>}
      <div className="border-t border-line pt-3"><PeriodStrip kind="day" start={date} states={new Map()} onMove={(d) => setDate(d, today())}/></div>
    </section>
    {todo.length > 0 && <section className={cx(surface, 'overflow-hidden')} aria-label="Chưa gửi">{head('Chưa gửi', todo.length)}
      <ul className="divide-y divide-line">{todo.map((r) => <li key={r.person.id} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">{who(r)}{r.reminded_at ? <span className="shrink-0 text-xs text-ink-3 tabular-nums">Đã nhắc {clock(r.reminded_at)}</span> : <Button size="sm" icon="bell" onClick={() => void remind([r])}>Nhắc</Button>}</li>)}</ul></section>}
    {sent.length > 0 && <section className={cx(surface, 'overflow-hidden')} aria-label="Đã gửi">{head('Đã gửi', sent.length)}
      <div className="divide-y divide-line">{sent.map((r) => <article key={r.person.id} aria-label={`Check-in của ${r.person.full_name}`} className="grid grid-cols-[minmax(0,1fr)] gap-3 px-4 py-4 sm:px-5">
        <header className="flex items-center gap-3">{who(r)}<span className="shrink-0 text-xs text-ink-3 tabular-nums">{clock(r.sent!.sent_at)}</span></header><Sent sent={r.sent!}/></article>)}</div></section>}
    {off.length > 0 && <p className="px-1 text-[13px] text-ink-3">Nghỉ: {off.map((r) => r.person.full_name).join(', ')}</p>}
  </div>
}
