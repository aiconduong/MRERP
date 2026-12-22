/* Lịch của tôi, as work.mrecom MyEvents.jsx: events I created or am invited to (−365..+365 days) with filters. */
import { useEffect, useMemo, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { Badge, SearchField, Select, Spinner, td, th } from '../ui/kit'
import { calendarApi } from './calendarApi'
import { CalIcon } from './icons'
import type { CalendarEvent, CalendarType } from './types'
import { EVENT_COLOR_FALLBACK, addDays, dateStr, fmtRange, parseDT, withAlpha } from './calendarUtils'
import { PersonAvatar } from './ui'

type State = 'ongoing' | 'upcoming' | 'done'
const STATE: Record<State, { l: string; tone: string }> = {
  ongoing: { l: 'Đang diễn ra', tone: 'official' },
  upcoming: { l: 'Sắp tới', tone: 'paused' },
  done: { l: 'Đã kết thúc', tone: 'neutral' },
}
const RSVP: Record<string, { l: string; tone: string }> = {
  accepted: { l: 'Tham gia', tone: 'official' },
  declined: { l: 'Từ chối', tone: 'terminated' },
  pending: { l: 'Chưa trả lời', tone: 'probation' },
}
const stateOf = (ev: CalendarEvent, now: Date): State => parseDT(ev.end_at) < now ? 'done' : parseDT(ev.start_at) <= now ? 'ongoing' : 'upcoming'

export function MyEvents({ types, reloadKey, onOpen }: { types: CalendarType[]; reloadKey: number; onOpen: (ev: CalendarEvent) => void }) {
  const [events, setEvents] = useState<CalendarEvent[] | null>(null)
  const [q, setQ] = useState('')
  const [st, setSt] = useState('active')   // active | all | upcoming | ongoing | done
  const [role, setRole] = useState('all')  // all | mine | invited
  const [typeId, setTypeId] = useState('all')

  useEffect(() => {
    const now = new Date()
    calendarApi.events(dateStr(addDays(now, -365)), dateStr(addDays(now, 365))).then(setEvents).catch(() => setEvents([]))
  }, [reloadKey])

  const rows = useMemo(() => {
    const n = new Date()
    const kw = q.trim().toLowerCase()
    return (events || []).map(ev => ({ ev, s: stateOf(ev, n) })).filter(({ ev, s }) => {
      if (st === 'active' ? s === 'done' : st !== 'all' && s !== st) return false
      if (role === 'mine' && !ev.is_owner) return false
      if (role === 'invited' && ev.is_owner) return false
      if (typeId !== 'all' && String(ev.type_id || 'none') !== typeId) return false
      if (kw && !`${ev.title} ${ev.location || ''} ${ev.creator_name || ''}`.toLowerCase().includes(kw)) return false
      return true
    }).sort((a, b) => st === 'done' ? b.ev.start_at.localeCompare(a.ev.start_at) : a.ev.start_at.localeCompare(b.ev.start_at))
  }, [events, q, st, role, typeId])

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-3 sm:px-4">
      <SearchField wrapperClassName="min-w-[180px] max-w-xs flex-1" aria-label="Tìm sự kiện" value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm sự kiện…"/>
      <Select aria-label="Trạng thái" value={st} onChange={e => setSt(e.target.value)}>
        <option value="active">Sắp tới & đang diễn ra</option>
        <option value="upcoming">Sắp tới</option>
        <option value="ongoing">Đang diễn ra</option>
        <option value="done">Đã kết thúc</option>
        <option value="all">Tất cả</option>
      </Select>
      <Select aria-label="Vai trò" value={role} onChange={e => setRole(e.target.value)}>
        <option value="all">Tất cả vai trò</option>
        <option value="mine">Tôi tạo</option>
        <option value="invited">Tôi được mời</option>
      </Select>
      <Select aria-label="Loại lịch" value={typeId} onChange={e => setTypeId(e.target.value)}>
        <option value="all">Tất cả loại lịch</option>
        {types.map(t => <option key={t.id} value={String(t.id)}>{t.name}</option>)}
        <option value="none">Chưa phân loại</option>
      </Select>
      <span className="ml-auto text-xs text-ink-3 tabular-nums">{rows.length} sự kiện</span>
    </div>

    <div className="flex-1 overflow-auto">
      {events === null ? <div className="grid place-items-center py-16 text-primary"><Spinner size={28}/></div>
        : rows.length === 0 ? <p className="py-16 text-center text-sm text-ink-3">Không có sự kiện nào phù hợp.</p>
        : <table className="w-full min-w-[860px] border-separate border-spacing-0">
          <thead><tr>
            <th className={th}>Sự kiện</th><th className={th}>Loại</th><th className={th}>Trạng thái</th><th className={th}>Thời gian</th><th className={th}>Người tham gia</th><th className={th}>Phản hồi của tôi</th>
          </tr></thead>
          <tbody>
            {rows.map(({ ev, s }) => {
              const color = ev.type_color || EVENT_COLOR_FALLBACK
              const people = [{ id: ev.created_by, full_name: ev.creator_name, avatar: ev.creator_avatar }, ...ev.attendees.map(a => ({ id: a.user_id, full_name: a.full_name, avatar: a.avatar }))]
              const my = ev.is_owner ? null : ev.my_status ? RSVP[ev.my_status] : null
              return <tr key={ev.id + ev.start_at} onClick={() => onOpen(ev)} className="cursor-pointer hover:bg-surface-2">
                <td className={`${td} max-w-[280px]`}>
                  <div className="flex items-stretch gap-2">
                    <span className="w-1 shrink-0 self-stretch rounded-full" style={{ background: color }}/>
                    <div className="min-w-0">
                      <div className="truncate font-medium text-ink">{ev.title}</div>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-ink-3">
                        {ev.is_owner ? <span>Tôi tạo</span> : <span className="truncate">Bởi {ev.creator_name}</span>}
                        {ev.location && <span className="flex items-center gap-0.5 truncate"><CalIcon name="mapPin" size={11}/>{ev.location}</span>}
                        {ev.meeting_link && <CalIcon name="video" size={12}/>}
                        {ev.attachment_count > 0 && <span className="flex items-center gap-0.5"><AppIcon name="paperclip" size={11}/>{ev.attachment_count}</span>}
                      </div>
                    </div>
                  </div>
                </td>
                <td className={td}>{ev.type_name ? <span className="inline-flex h-[22px] items-center rounded-full px-2 text-xs font-medium" style={{ background: withAlpha(color, 0.15), color }}>{ev.type_name}</span> : <span className="text-xs text-ink-3">—</span>}</td>
                <td className={td}><Badge tone={STATE[s].tone}>{STATE[s].l}</Badge></td>
                <td className={`${td} whitespace-nowrap tabular-nums`}>{fmtRange(ev)}</td>
                <td className={td}>
                  <div className="flex items-center">
                    <span className="inline-flex items-center -space-x-1.5">{people.slice(0, 4).map((p, i) => <span key={i} className="rounded-full ring-2 ring-surface" title={p.full_name || ''}><PersonAvatar name={p.full_name} seed={p.id} avatar={p.avatar} size={24}/></span>)}</span>
                    {people.length > 4 && <span className="ml-1.5 text-xs text-ink-3">+{people.length - 4}</span>}
                    <span className="ml-2 text-xs text-ink-3">{people.length} người</span>
                  </div>
                </td>
                <td className={td}>{my ? <Badge tone={my.tone}>{my.l}</Badge> : <span className="text-xs text-ink-3">{ev.is_owner ? 'Người tổ chức' : '—'}</span>}</td>
              </tr>
            })}
          </tbody>
        </table>}
    </div>
  </div>
}
