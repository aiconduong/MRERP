/* Xem chi tiết sự kiện, as work.mrecom EventDetail.jsx: time, attendees + RSVP, content, attachments; respond; edit/delete. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Badge, Button, buttonClass, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { calendarApi } from './calendarApi'
import { CalIcon, type CalIconName } from './icons'
import type { CalendarEvent, RsvpStatus } from './types'
import { CheckinReports, checkinKind, type ReportGoal } from '../reports/CheckinPanel'
import { today } from '../reports/period'
import { EVENT_COLOR_FALLBACK, REMINDER_OPTIONS, addDays, dateStr, fmtRange, fmtSize, occurrenceDates, parseDate, recurrenceLabel, withAlpha } from './calendarUtils'
import { Overlay, PersonAvatar } from './ui'

const STATUS: Record<string, { l: string; tone: string }> = {
  accepted: { l: 'Tham gia', tone: 'official' },
  declined: { l: 'Từ chối', tone: 'terminated' },
  pending: { l: 'Chưa trả lời', tone: 'neutral' },
}
const ANSWER: Record<RsvpStatus, string> = { accepted: 'Tham gia', pending: 'Chưa chắc', declined: 'Từ chối' }

function Row({ icon, app, top, children }: { icon?: CalIconName; app?: 'paperclip' | 'bell'; top?: boolean; children: ReactNode }) {
  return <div className={cx('flex gap-3', top ? 'items-start' : 'items-center')}>
    <span className={cx('shrink-0 text-ink-3', top && 'mt-0.5')}>{icon ? <CalIcon name={icon} size={17}/> : app && <AppIcon name={app} size={17}/>}</span>
    <div className="flex min-w-0 flex-1 flex-wrap items-center">{children}</div>
  </div>
}

/** The turn of a repeating event being looked at: the one clicked, else the latest one up to today. */
function turnOf(ev: CalendarEvent, day: string | null): CalendarEvent {
  if (!ev.recurrence) return ev
  const first = ev.start_at.slice(0, 10)
  const at = day ?? occurrenceDates(first, ev.recurrence, first, today()).at(-1) ?? first
  const span = Math.round((parseDate(ev.end_at).getTime() - parseDate(ev.start_at).getTime()) / 86400000)
  return { ...ev, start_at: at + ev.start_at.slice(10), end_at: dateStr(addDays(parseDate(at), span)) + ev.end_at.slice(10) }
}

export function EventDetail({ eventId, day = null, onReport, onClose, onEdit, onChanged, onDeleted }: { eventId: string; day?: string | null; onReport: (goal: ReportGoal) => void; onClose: () => void; onEdit: (ev: CalendarEvent) => void; onChanged: () => void; onDeleted: (id: string) => void }) {
  const [ev, setEv] = useState<CalendarEvent | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmRsvp, setConfirmRsvp] = useState<RsvpStatus | null>(null)
  const [deleting, setDeleting] = useState(false)
  const shown = useRef<string | null>(null) // the event on screen now; null once closed

  useEffect(() => {
    let live = true
    shown.current = eventId
    setEv(null); setErr('')
    calendarApi.event(eventId).then(row => { if (live) setEv(row) }).catch(reason => { if (live) setErr(reason instanceof Error ? reason.message : 'Không mở được sự kiện') })
    return () => { live = false; shown.current = null }
  }, [eventId])

  const respond = async (status: RsvpStatus) => {
    if (!ev) return
    setBusy(true)
    try {
      await calendarApi.respond(ev.id, status)
      onChanged(); toast(`Đã trả lời: ${ANSWER[status]}`)
      // Closed while sending, and maybe another event opened since: leave that one alone.
      if (shown.current === eventId) onClose()
    }
    catch (reason) { toast(reason instanceof Error ? reason.message : 'Không gửi được phản hồi', 'danger') }
    setBusy(false)
  }
  const remove = async () => {
    if (!ev) return
    setDeleting(true)
    try { await calendarApi.remove(ev.id); toast('Đã xoá sự kiện'); onDeleted(ev.id); onClose() }
    catch (reason) { toast(reason instanceof Error ? reason.message : 'Không xoá được', 'danger'); setDeleting(false); setConfirmDelete(false) }
  }

  const color = ev?.type_color || EVENT_COLOR_FALLBACK
  const turn = ev && turnOf(ev, day)
  const report = ev?.type_kind === 'checkin' ? checkinKind(ev.recurrence?.freq) : null
  const reminder = REMINDER_OPTIONS.find(o => o.v === Number(ev?.reminder_minutes))?.l
  const answered = ev?.my_status === 'accepted' || ev?.my_status === 'declined'
  const rsvp = (status: RsvpStatus, icon: ReactNode, activeClass: string) => {
    const active = answered && ev?.my_status === status
    return <button type="button" disabled={busy || active} aria-pressed={active} onClick={() => answered ? setConfirmRsvp(status) : void respond(status)}
      className={cx(buttonClass('secondary', 'sm'), active && activeClass)}>{icon}{ANSWER[status]}</button>
  }

  return <Overlay onClose={onClose} busy={confirmDelete || confirmRsvp !== null} z="z-[65]" label={ev?.title || 'Sự kiện'} className="max-h-[92vh] max-w-lg">
    {!ev ? <div className="p-10 text-center text-sm text-ink-3">{err || 'Đang tải…'}{err && <div className="mt-3"><Button size="sm" onClick={onClose}>Đóng</Button></div>}</div> : <>
      <div className="shrink-0 px-5 pt-4 pb-3" style={{ borderTop: `4px solid ${color}`, background: withAlpha(color, 0.06) }}>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {ev.type_name && <span className="mb-1.5 inline-flex h-[22px] items-center rounded-full px-2 text-xs font-medium text-white" style={{ background: color }}>{ev.type_name}</span>}
            <h3 className="max-h-[25dvh] overflow-y-auto text-lg leading-snug font-semibold [overflow-wrap:anywhere] text-ink">{ev.title}</h3>
          </div>
          <div className="flex shrink-0 gap-1">
            {ev.can_edit ? <>
              <Button variant="ghost" size="sm" square icon="edit" title="Sửa" aria-label="Sửa" onClick={() => onEdit(ev)}/>
              <Button variant="ghost" size="sm" square icon="trash" title="Xoá" aria-label="Xoá" className="text-danger! hover:enabled:bg-danger-transparent!" onClick={() => setConfirmDelete(true)}/>
            </> : null}
            <Button variant="ghost" size="sm" square icon="close" aria-label="Đóng" onClick={onClose}/>
          </div>
        </div>
      </div>

      <div className="grid flex-1 content-start gap-4 overflow-y-auto px-5 py-4 text-sm">
        <Row icon="clock"><span className="grid"><span className="font-medium text-ink">{fmtRange(turn!)}</span>{ev.recurrence && <span className="text-[13px] text-ink-2">{recurrenceLabel(ev.recurrence, ev.start_at)}</span>}</span></Row>
        {ev.location && <Row icon="mapPin"><span className="text-ink">{ev.location}</span></Row>}
        {ev.meeting_link && <Row icon="video"><a href={ev.meeting_link} target="_blank" rel="noreferrer" className={buttonClass('primary', 'sm')}>Tham gia họp online</a><span className="ml-2 truncate text-xs text-ink-3">{ev.meeting_link}</span></Row>}
        {reminder && Number(ev.reminder_minutes) > 0 && <Row app="bell"><span className="text-ink-2">{reminder}</span></Row>}

        {report && <CheckinReports eventId={ev.id} kind={report} day={turn!.start_at.slice(0, 10)} onGo={onReport}/>}

        {ev.description && <div className="border-t border-line pt-3 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-ink-2">{ev.description}</div>}

        <Row icon="users" top>
          <div className="grid w-full gap-1.5">
            <p className="text-xs text-ink-3">{1 + (ev.attendees?.length || 0)} người</p>
            <div className="flex items-center gap-2"><PersonAvatar name={ev.creator_name} seed={ev.created_by} avatar={ev.creator_avatar} size={26}/>
              <span className="text-ink">{ev.creator_name || 'Người tạo'}</span><span className="text-warning" title="Người tổ chức"><CalIcon name="crown" size={12} filled/></span></div>
            {ev.attendees.map(a => <div key={a.user_id} className="flex items-center gap-2"><PersonAvatar name={a.full_name} seed={a.user_id} avatar={a.avatar} size={26}/>
              <span className="flex-1 truncate text-ink">{a.full_name}</span><Badge tone={STATUS[a.status]?.tone ?? 'neutral'} dot={false}>{STATUS[a.status]?.l || a.status}</Badge></div>)}
          </div>
        </Row>

        {ev.attachments.length > 0 && <Row app="paperclip" top>
          <ul className="grid w-full gap-1">
            {ev.attachments.map(a => {
              const internal = a.kind === 'doc' && a.url.startsWith('/') && !a.url.startsWith('/api/')
              return <li key={a.id}>
                <a href={a.url} {...(internal ? {} : { target: '_blank', rel: 'noreferrer', download: a.kind === 'file' ? a.title : undefined })}
                  className="flex items-center gap-2 rounded-lg bg-surface-2 px-2.5 py-1.5 no-underline! transition hover:bg-line">
                  <span className={a.kind === 'doc' ? 'text-primary' : a.kind === 'link' ? 'text-info' : 'text-ink-3'}>{a.kind === 'file' ? <AppIcon name="paperclip" size={15}/> : <CalIcon name={a.kind === 'doc' ? 'file' : 'link'} size={15}/>}</span>
                  <span className="flex-1 truncate text-ink">{a.title}</span>
                  <span className="text-xs text-ink-3">{a.kind === 'doc' ? 'Tài liệu' : fmtSize(a.size)}</span>
                </a>
              </li>
            })}
          </ul>
        </Row>}
      </div>

      {!ev.is_owner && ev.my_status && <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-surface-2 px-5 py-3">
        <span className="mr-1 text-xs text-ink-3">Bạn tham dự?</span>
        {rsvp('accepted', <AppIcon name="check" size={13}/>, 'border-success! bg-success! text-white!')}
        {rsvp('pending', <CalIcon name="question" size={13}/>, 'border-ink! bg-ink! text-white!')}
        {rsvp('declined', <AppIcon name="close" size={13}/>, 'border-danger! bg-danger! text-white!')}
      </div>}
    </>}
    {confirmDelete && <ConfirmDialog title="Xoá sự kiện?" message="Xoá sự kiện này? Người tham dự sẽ nhận thông báo huỷ." confirmLabel="Xoá sự kiện" busy={deleting} onConfirm={() => void remove()} onCancel={() => setConfirmDelete(false)}/>}
    {confirmRsvp && ev && <ConfirmDialog tone="primary" icon="calendar" title="Đổi câu trả lời?"
      message={`Bạn đang chọn “${ANSWER[ev.my_status as RsvpStatus]}”. Đổi sang “${ANSWER[confirmRsvp]}”?`}
      confirmLabel="Đổi" busyLabel="Đang gửi…" busy={busy}
      onConfirm={() => { const next = confirmRsvp; setConfirmRsvp(null); void respond(next) }}
      onCancel={() => setConfirmRsvp(null)}/>}
  </Overlay>
}
