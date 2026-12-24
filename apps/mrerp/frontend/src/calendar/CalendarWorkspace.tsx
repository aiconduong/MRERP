/* Lịch (ADR-0145): copy of work.mrecom.vn Calendar.jsx — Ngày / Tuần / Tháng / Lịch của tôi, create an event from the button
 * or by clicking a day/hour, invite people, attach files / documents / links, filter by Loại lịch, manage Loại lịch (CEO/HR).
 * The server decides every permission (fail-closed); the session only decides whether the Cài đặt entry is shown. */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Session } from '../types'
import { AppIcon } from '../components/AppIcon'
import { Button, Spinner, buttonClass } from '../ui/kit'
import { cx } from '../ui/tw'
import { calendarApi } from './calendarApi'
import type { ReportGoal } from '../reports/CheckinPanel'
import { EventDetail } from './EventDetail'
import { EventModal } from './EventModal'
import { CalIcon } from './icons'
import { MyEvents } from './MyEvents'
import { TypeSettings } from './TypeSettings'
import type { CalendarEvent, CalendarType, EventInitial } from './types'
import { MonthView, TimeGridView } from './Views'
import { WEEKDAYS, addDays, addMonths, dateStr, dtStr, fmtDayLong, lsGet, lsSet, monthGrid, pad, parseDate, parseDT, sameDay, startOfWeek } from './calendarUtils'
import { sectionTitle } from './ui'

type View = 'day' | 'week' | 'month' | 'mine'
const VIEWS: readonly [View, string][] = [['day', 'Ngày'], ['week', 'Tuần'], ['month', 'Tháng'], ['mine', 'Lịch của tôi']]
const isView = (v: string): v is View => v === 'day' || v === 'week' || v === 'month' || v === 'mine'
const NONE_COLOR = '#64748B'

const urlParam = (key: string) => new URLSearchParams(window.location.search).get(key)
function dropUrlParam(key: string) {
  const url = new URL(window.location.href)
  if (!url.searchParams.has(key)) return
  url.searchParams.delete(key)
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

export function CalendarWorkspace({ session, onReport }: { session: Session; onReport: (goal: ReportGoal) => void }) {
  const [view, setView] = useState<View>(() => { const saved = lsGet('cal_view', window.innerWidth < 768 ? 'day' : 'week'); return isView(saved) ? saved : 'week' })
  const [anchor, setAnchor] = useState(() => { const d = urlParam('date'); return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? parseDate(d) : new Date() })
  const [miniMonth, setMiniMonth] = useState(() => new Date(anchor.getFullYear(), anchor.getMonth(), 1))
  const [types, setTypes] = useState<CalendarType[]>([])
  const [hidden, setHidden] = useState<Set<string>>(() => { try { const v: unknown = JSON.parse(lsGet('cal_hidden', '[]')); return new Set(Array.isArray(v) ? v.map(String) : []) } catch { return new Set() } })
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [detailId, setDetailId] = useState<string | null>(() => urlParam('event'))
  const [detailDay, setDetailDay] = useState<string | null>(null)
  const [modal, setModal] = useState<{ event?: CalendarEvent; initial?: EventInitial } | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  // work.mrecom isAdmin for calendar types = admin/HR; here CEO rank or the HR capability (the server also allows superusers).
  const canManageTypes = session.rank === 'ceo' || !!session.capabilities?.includes('people_domain.view_hr_detail')

  // ── Range to load: the main view plus the mini month ──
  const anchorKey = dateStr(anchor)
  const days = useMemo(() => {
    if (view === 'day') return [anchor]
    const start = startOfWeek(anchor)
    return Array.from({ length: 7 }, (_, i) => addDays(start, i))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, anchorKey])
  const miniGrid = useMemo(() => monthGrid(miniMonth), [miniMonth])
  const mainRange = useMemo(() => {
    if (view === 'month') { const g = monthGrid(anchor); return [g[0], g[41]] }
    return [days[0], days[days.length - 1]]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, anchorKey, days])
  const from = dateStr(new Date(Math.min(mainRange[0].getTime(), miniGrid[0].getTime())))
  const to = dateStr(new Date(Math.max(mainRange[1].getTime(), miniGrid[41].getTime())))

  const loadTypes = useCallback(() => calendarApi.types().then(rows => setTypes(Array.isArray(rows) ? rows : [])).catch(() => {}), [])
  const loadEvents = useCallback(() => {
    setReloadKey(k => k + 1)
    return calendarApi.events(from, to)
      .then(rows => { setEvents(rows); setLoadError('') })
      .catch(reason => setLoadError(reason instanceof Error ? reason.message : 'Không tải được lịch'))
      .finally(() => setLoading(false))
  }, [from, to])
  useEffect(() => { void loadTypes() }, [loadTypes])
  useEffect(() => { void loadEvents() }, [loadEvents])

  // Notification / link → open the event (?event=<uuid>), also when the URL changes while the page is open.
  useEffect(() => {
    const sync = () => { const id = urlParam('event'); if (id) { setDetailDay(null); setDetailId(id) } }
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])

  const visible = useMemo(() => events.filter(e => !hidden.has(e.type_id ? String(e.type_id) : 'none')), [events, hidden])
  const toggleType = (key: string) => setHidden(h => { const n = new Set(h); if (n.has(key)) n.delete(key); else n.add(key); lsSet('cal_hidden', JSON.stringify([...n])); return n })
  const changeView = (v: View) => { setView(v); lsSet('cal_view', v) }

  // ── Navigation ──
  const goTo = (d: Date) => { setAnchor(d); setMiniMonth(new Date(d.getFullYear(), d.getMonth(), 1)) }
  const go = (dir: number) => goTo(view === 'month' ? addMonths(anchor, dir) : addDays(anchor, dir * (view === 'week' ? 7 : 1)))
  const title = view === 'month' ? `Tháng ${anchor.getMonth() + 1}, ${anchor.getFullYear()}`
    : view === 'day' ? fmtDayLong(anchor)
    : `${pad(days[0].getDate())}/${pad(days[0].getMonth() + 1)} – ${pad(days[6].getDate())}/${pad(days[6].getMonth() + 1)}/${days[6].getFullYear()}`

  // ── Create ──
  const defaultStart = () => {
    const n = new Date()
    return sameDay(anchor, n) ? dtStr(new Date(n.getFullYear(), n.getMonth(), n.getDate(), Math.min(n.getHours() + 1, 22), 0)) : `${dateStr(anchor)}T09:00`
  }
  const newAt = (startAt?: string) => {
    const s = startAt || defaultStart()
    setModal({ initial: { start_at: s, end_at: dtStr(new Date(parseDT(s).getTime() + 3600 * 1000)) } })
  }
  const newAllDay = (d: string) => setModal({ initial: { all_day: true, start_at: `${d}T00:00`, end_at: `${d}T23:59` } })
  const newOnDay = (d: string) => newAt(`${d}T09:00`)

  const closeDetail = useCallback(() => { setDetailId(null); dropUrlParam('event') }, [])
  const openDetail = (ev: CalendarEvent) => { setDetailDay(ev.start_at.slice(0, 10)); setDetailId(String(ev.id)) }
  const closeModal = useCallback(() => setModal(null), [])
  const closeSettings = useCallback(() => setSettingsOpen(false), [])

  // Dots on the mini month
  const dotDays = useMemo(() => {
    const set = new Set<string>()
    for (const ev of visible) { let d = parseDate(ev.start_at); const end = parseDate(ev.end_at); for (let i = 0; i < 40 && d <= end; i++, d = addDays(d, 1)) set.add(dateStr(d)) }
    return set
  }, [visible])
  const rangeFrom = dateStr(days[0]), rangeTo = dateStr(days[days.length - 1])
  const inRange = (d: Date) => { const k = dateStr(d); return view !== 'month' && view !== 'mine' && k >= rangeFrom && k <= rangeTo }

  const today = new Date()
  const typeRows = [...types.map(t => ({ key: String(t.id), name: t.name, color: t.color })), { key: 'none', name: 'Chưa phân loại', color: NONE_COLOR }]

  return <div className="tw flex h-[calc(100dvh-96px)] min-h-[520px] max-md:h-[calc(100dvh-var(--dx-top)-var(--dx-bottom)-40px)] max-md:min-h-[420px] overflow-hidden rounded-card border border-line bg-surface shadow-card md:h-[calc(100dvh-112px)]">
    {/* ── Left column: mini month + Loại lịch filter ── */}
    <aside className="hidden w-[256px] shrink-0 flex-col overflow-y-auto border-r border-line lg:flex" aria-label="Lịch nhỏ và loại lịch">
      <div className="grid gap-2 border-b border-line p-4">
        <Button variant="dark" icon="plus" className="w-full" onClick={() => newAt()}>Tạo sự kiện</Button>
        <Button variant={view === 'mine' ? 'primary' : 'secondary'} className="w-full" aria-pressed={view === 'mine'} onClick={() => changeView(view === 'mine' ? 'week' : 'mine')}><CalIcon name="list" size={15}/>Lịch của tôi</Button>
      </div>
      <div className="p-3">
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-sm font-semibold text-ink">Tháng {miniMonth.getMonth() + 1}, {miniMonth.getFullYear()}</span>
          <div className="flex">
            <Button variant="ghost" size="xs" square icon="chevronLeft" aria-label="Tháng trước" onClick={() => setMiniMonth(addMonths(miniMonth, -1))}/>
            <Button variant="ghost" size="xs" square icon="chevronRight" aria-label="Tháng sau" onClick={() => setMiniMonth(addMonths(miniMonth, 1))}/>
          </div>
        </div>
        <div className="grid grid-cols-7 text-center">
          {WEEKDAYS.map(w => <div key={w} className="py-1 text-[10.5px] text-ink-3">{w}</div>)}
          {miniGrid.map((d, i) => {
            const isToday = sameDay(d, today)
            const sel = inRange(d) || (view === 'month' && sameDay(d, anchor))
            const cur = d.getMonth() === miniMonth.getMonth()
            return <button key={i} type="button" onClick={() => goTo(d)} aria-label={fmtDayLong(d)}
              className={cx('relative grid h-8 cursor-pointer place-items-center rounded-md text-xs transition', sel ? 'bg-primary-transparent' : 'hover:bg-surface-2', cur ? 'text-ink' : 'text-ink-3/70')}>
              <span className={cx('grid size-6 place-items-center rounded-full', isToday && 'bg-primary font-semibold text-white')}>{d.getDate()}</span>
              {dotDays.has(dateStr(d)) && <span className="absolute bottom-0.5 size-1 rounded-full bg-primary"/>}
            </button>
          })}
        </div>
      </div>

      <div className="flex-1 border-t border-line p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className={sectionTitle}>Loại lịch</span>
          {canManageTypes && <button type="button" onClick={() => setSettingsOpen(true)} className="flex cursor-pointer items-center gap-1 text-xs text-primary hover:underline"><AppIcon name="settings" size={12}/> Cài đặt</button>}
        </div>
        <div className="grid gap-0.5">
          {typeRows.map(t => <label key={t.key} className="flex cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1.5 text-sm text-ink hover:bg-surface-2">
            <input type="checkbox" className="size-4 shrink-0 rounded-sm" style={{ accentColor: t.color }} checked={!hidden.has(t.key)} onChange={() => toggleType(t.key)}/>
            <span className="truncate">{t.name}</span>
          </label>)}
        </div>
      </div>
    </aside>

    {/* ── Main area ── */}
    <section className="flex min-w-0 flex-1 flex-col" aria-label="Lịch">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-2.5 sm:px-4">
        {view === 'mine' ? <h2 className="text-base font-semibold text-ink sm:text-lg">Lịch của tôi</h2> : <>
          <Button size="sm" onClick={() => goTo(new Date())}>Hôm nay</Button>
          <div className="flex">
            <Button variant="ghost" size="sm" square icon="chevronLeft" aria-label="Trước" onClick={() => go(-1)}/>
            <Button variant="ghost" size="sm" square icon="chevronRight" aria-label="Sau" onClick={() => go(1)}/>
          </div>
          <h2 className="text-base font-semibold text-ink tabular-nums sm:text-lg">{title}</h2>
        </>}
        <div className="ml-auto flex items-center gap-2">
          <div role="tablist" aria-label="Chế độ xem lịch" className="inline-flex h-9 items-center gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5">
            {VIEWS.map(([k, l]) => <button key={k} role="tab" type="button" aria-selected={view === k} onClick={() => changeView(k)}
              className={cx('h-full cursor-pointer items-center rounded-md! px-3 text-[13px] font-medium transition-colors duration-150', k === 'mine' ? 'inline-flex lg:hidden' : 'inline-flex', view === k ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-2 hover:text-ink')}>{l}</button>)}
          </div>
          <button type="button" aria-label="Tạo sự kiện" className={cx(buttonClass('dark', 'sm', true), 'lg:hidden')} onClick={() => newAt()}><AppIcon name="plus" size={15}/></button>
          {canManageTypes && <button type="button" aria-label="Cài đặt lịch" className={cx(buttonClass('secondary', 'sm', true), 'lg:hidden')} onClick={() => setSettingsOpen(true)}><AppIcon name="settings" size={15}/></button>}
        </div>
      </div>

      {loadError && view !== 'mine' && <div role="alert" className="flex shrink-0 items-center gap-3 border-b border-danger/20 bg-danger-transparent px-4 py-2 text-[13px] text-danger">
        <span className="min-w-0 flex-1">{loadError}</span><Button size="xs" onClick={() => void loadEvents()}>Thử lại</Button>
      </div>}

      {view === 'mine' ? <MyEvents types={types} reloadKey={reloadKey} onOpen={openDetail}/>
        : loading ? <div className="grid flex-1 place-items-center text-primary"><Spinner size={28}/></div>
        : view === 'month' ? <MonthView anchor={anchor} events={visible} onDayClick={newOnDay} onEventClick={openDetail} onMore={d => { goTo(parseDate(d)); changeView('day') }}/>
        : <TimeGridView days={days} events={visible} onSlotClick={newAt} onAllDayClick={newAllDay} onEventClick={openDetail}/>}
    </section>

    {detailId && !modal && <EventDetail eventId={detailId} day={detailDay} onReport={onReport} onClose={closeDetail} onEdit={ev => setModal({ event: ev })} onChanged={() => void loadEvents()} onDeleted={() => { setDetailId(null); dropUrlParam('event'); void loadEvents() }}/>}
    {modal && <EventModal event={modal.event} initial={modal.initial} types={types} session={session}
      onClose={closeModal} onSaved={async () => { await loadEvents() }} onDeleted={() => { setDetailId(null); dropUrlParam('event'); void loadEvents() }}/>}
    {settingsOpen && canManageTypes && <TypeSettings types={types} canManage={canManageTypes} onClose={closeSettings} onChanged={async () => { await loadTypes(); await loadEvents() }}/>}
  </div>
}
