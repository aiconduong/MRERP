// Reports that go with a "Check-in" of Lịch: one turn of a daily / weekly / monthly check-in asks for the report of that
// day / week / month. Attendees see their own state; the organiser sees who has sent it.
import { useEffect, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { PersonAvatar } from '../calendar/ui'
import { Badge, Button, Skeleton } from '../ui/kit'
import { cx } from '../ui/tw'
import { reportsApi, type Checkin, type ReportKind } from './api'
import { KIND, periodLabel, startOf, today } from './period'

/** What to open in Báo cáo: one report, or the writer of a period. */
export type ReportGoal = { uuid?: string; write?: { kind: ReportKind; start: string } }
const KIND_OF = { daily: 'day', weekly: 'week', monthly: 'month' } as const
export const checkinKind = (freq?: string | null): ReportKind | null => KIND_OF[freq as keyof typeof KIND_OF] ?? null

const State = ({ sent }: { sent: boolean }) => <Badge tone={sent ? 'official' : 'neutral'} dot={false}>{sent ? 'Đã gửi' : 'Chưa gửi'}</Badge>

/** Everyone who owes a report at this turn; the ones who sent it open it. */
export function CheckinPeople({ people, onOpen, className }: { people: NonNullable<Checkin['people']>; onOpen: (id: string) => void; className?: string }) {
  return <ul className={cx('grid gap-0.5', className)}>{people.map((x) => {
    const inner = <><PersonAvatar name={x.full_name} seed={x.id} size={26}/><span className="min-w-0 flex-1 truncate text-left text-sm text-ink">{x.full_name}</span><State sent={!!x.report_id}/></>
    return <li key={x.id}>{x.report_id
      ? <button type="button" onClick={() => onOpen(x.report_id!)} className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-surface-2">{inner}</button>
      : <span className="flex items-center gap-2 px-1.5 py-1">{inner}</span>}</li>
  })}</ul>
}

/** In the detail of a check-in. `day` is the turn being looked at. */
export function CheckinReports({ eventId, kind, day, onGo }: { eventId: string; kind: ReportKind; day: string; onGo: (goal: ReportGoal) => void }) {
  const [item, setItem] = useState<Checkin | null | undefined>(undefined)
  const start = startOf(kind, day)
  const future = start > today()
  useEffect(() => {
    if (future) return
    let live = true
    setItem(undefined)
    reportsApi.checkins(kind, start).then((r) => { if (live) setItem(r.checkins.find((x) => x.event_id === eventId) ?? null) }).catch(() => { if (live) setItem(null) })
    return () => { live = false }
  }, [eventId, kind, start, future])

  if (item === null) return null
  return <section aria-label={KIND[kind].title} className="rounded-xl border border-line p-3">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="text-primary"><AppIcon name="progress" size={17}/></span>
      <div className="min-w-0 flex-1"><b className="block text-sm font-semibold text-ink">{KIND[kind].title}</b><span className="text-xs text-ink-3">{periodLabel(kind, start)}</span></div>
      {future ? <span className="text-xs text-ink-3">Chưa tới kỳ</span>
        : item === undefined ? <Skeleton className="h-8 w-28"/>
        : item.is_organiser ? <span className="text-[13px] font-medium text-ink-2 tabular-nums">{item.people!.filter((x) => x.report_id).length}/{item.people!.length} đã gửi</span>
        : <Button size="sm" variant={item.sent ? 'secondary' : 'primary'} icon={item.sent ? undefined : 'edit'} onClick={() => onGo(item.my_report_id ? { uuid: item.my_report_id } : { write: { kind, start } })}>
          {item.sent ? 'Xem báo cáo của tôi' : 'Viết báo cáo'}</Button>}
    </div>
    {!future && item?.is_organiser && item.people!.length > 0 && <CheckinPeople people={item.people!} className="mt-2.5 border-t border-line pt-2" onOpen={(id) => onGo({ uuid: id })}/>}
  </section>
}
