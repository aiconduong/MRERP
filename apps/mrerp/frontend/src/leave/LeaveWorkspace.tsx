// One request form (17/12/2026, Ra ngoài 18/12): a switch Nghỉ | Đến muộn | Về sớm | Ra ngoài over the same fields (day, half or minutes, reason,
// approver, HR follow-up). Only a leave changes Bảng công; a late / early request never does: the day stays late / early
// whatever the answer. Kinds live in KINDS here and REQUEST_KINDS on the server.
// "Nghỉ & Công" laid out like the Phê duyệt page of work.mrecom.vn (approved 14/12/2026): one primary action opening a
// dialog, status pills with counts, filters for reviewers, a table on desktop and cards on phones, approve in one click,
// reject with a required reason. Same API as before; the server still decides who may review or edit.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, request } from '../api'
import { clockApi } from '../clock/api'
import { ConfirmDialog } from '../components/ConfirmDialog'
import type { LeaveRequest, Session } from '../types'
import { UnifiedAttendance } from './UnifiedAttendance'
import { ActualAttendance } from './ActualAttendance'
import { RewardDialog } from '../rewards/RewardDialog'
import { cx } from '../ui/tw'
import { Combobox } from '../ui/combobox'
import { Avatar, Badge, Button, EmptyState, Notice, PageHeader, Skeleton, surface, th, td, toast, Select } from '../ui/kit'
import { AppIcon } from '../components/AppIcon'
import { fieldLabel, input, PressedTabs, textarea, textLink } from './ui'
import { TeamToday } from './TeamToday'
import { FilterCards } from '../ui/FilterCards'

type View = 'mine' | 'review' | 'follow' | 'board' | 'days' | 'team'
type Status = '' | LeaveRequest['status']
type Range = 'all' | 'week' | 'month'
/** 24/12/2026 (user): the number cards ARE the filter of the list below; only "Tất cả đơn" opens the detailed selects. */
type Scope = 'wait' | 'off' | 'late' | 'early' | 'all'
const STATUS: [Status, string][] = [['', 'Tất cả'], ['pending', 'Chờ duyệt'], ['approved', 'Đã duyệt'], ['rejected', 'Từ chối'], ['cancelled', 'Đã hủy']]
const select = cx(input, 'h-9 cursor-pointer text-[13px] max-sm:w-full!')
const tone = (s: LeaveRequest['status']) => s === 'cancelled' ? 'neutral' : s === 'approved' ? 'official' : s === 'rejected' ? 'terminated' : 'probation'
const day = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const clock = (iso: string) => new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
const part = (p: 'am' | 'pm') => p === 'am' ? 'sáng' : 'chiều'
const initials = (name: string) => name.split(' ').filter(Boolean).slice(-2).map(w => w[0]).join('').toUpperCase()
const num = (n: number) => n.toLocaleString('vi-VN')
type Kind = NonNullable<LeaveRequest['kind']>
const kindOf = (l: LeaveRequest): Kind => (l.kind as Kind | undefined) ?? 'leave'
/** a late / early / out request: one day with minutes, never leave */
const isTime = (l: LeaveRequest) => kindOf(l) !== 'leave'
function length(l: LeaveRequest) {
  const days = (Date.parse(l.end_date) - Date.parse(l.start_date)) / 864e5 + 1
  return days - (l.start_period === 'pm' ? .5 : 0) - (l.end_period === 'am' ? .5 : 0)
}
function when(l: LeaveRequest) {
  if (kindOf(l) === 'remote') return [day(l.start_date), l.start_period === l.end_period ? `Buổi ${part(l.start_period)}` : 'Cả ngày']
  if (isTime(l)) return [day(l.start_date), `${KINDS[kindOf(l)].minutes} ${l.late_minutes} phút`]
  const full = l.start_period === 'am' && l.end_period === 'pm'
  if (l.start_date === l.end_date) return [day(l.start_date), full ? 'Cả ngày' : `Buổi ${part(l.start_period)}`]
  return [`${day(l.start_date)} → ${day(l.end_date)}`, full ? 'Cả ngày' : `Từ ${part(l.start_period)} đến ${part(l.end_period)}`]
}
function inRange(l: LeaveRequest, range: Range) {
  if (range === 'all') return true
  const now = new Date(), d = (x: Date) => x.toLocaleDateString('sv-SE') // the local day: the UTC one left out the 31st
  let a: string, b: string
  if (range === 'week') { const mon = new Date(now); mon.setDate(now.getDate() - (now.getDay() + 6) % 7); const sun = new Date(mon); sun.setDate(mon.getDate() + 6); a = d(mon); b = d(sun) }
  else { a = d(new Date(now.getFullYear(), now.getMonth(), 1)); b = d(new Date(now.getFullYear(), now.getMonth() + 1, 0)) }
  return l.start_date <= b && l.end_date >= a
}
// Common leave reasons; "Khác" asks for the reason in words. Stored in reason as "Loại" or "Loại: ghi chú".
const REASONS = ['Ốm, khám bệnh', 'Con ốm', 'Việc gia đình', 'Việc cá nhân', 'Hiếu, hỷ', 'Khác'] as const
const LATE_REASONS = ['Tắc đường, hỏng xe', 'Ốm, khám bệnh', 'Con ốm', 'Việc gia đình', 'Việc cá nhân', 'Khác'] as const
const EARLY_REASONS = ['Ốm, khám bệnh', 'Con ốm', 'Việc gia đình', 'Việc cá nhân', 'Khác'] as const
const REMOTE_REASONS = ['Việc gia đình', 'Ốm nhẹ', 'Đi công tác', 'Thời tiết, đi lại', 'Khác'] as const
const OUT_REASONS = ['Gặp khách, đối tác', 'Ngân hàng, giấy tờ', 'Ốm, khám bệnh', 'Việc gia đình', 'Việc cá nhân', 'Khác'] as const
// 22/12/2026 (user): someone stuck on the road sends the request in as few taps as possible, so a new form opens filled in.
const dayNow = () => new Date().toLocaleDateString('sv', { timeZone: 'Asia/Ho_Chi_Minh' })
/** `usual` = the reason and `preset` = the minutes filled in when the form opens; `least` = the fewest minutes (the server checks it too). The kinds of the one form: switch label, dialog title, list badge, colours (user 17/12: nghỉ đỏ, muộn vàng, sớm xanh),
 *  minutes label (time requests) and fixed half. `tone` = list badge, `tab` / `tabOn` = the switch segment idle / picked. */
const KINDS: Record<Kind, { tab: string; title: string; badge: string; tone: string; idle: string; on: string; minutes: string | null; period: 'am' | 'pm' | null; today?: boolean; usual?: string; preset?: number; least?: number; reasons: readonly string[] }> = {
  leave: { tab: 'Nghỉ', title: 'Xin nghỉ', badge: 'Xin nghỉ', tone: 'bg-red-50 text-red-700', idle: 'bg-red-50/60 text-red-700/70 hover:text-red-700', on: 'bg-red-100 text-red-800 ring-1 ring-red-200 font-semibold', minutes: null, period: null, reasons: REASONS },
  late: { tab: 'Đến muộn', title: 'Xin đi muộn', badge: 'Đi muộn', tone: 'bg-amber-50 text-amber-800', idle: 'bg-amber-50/60 text-amber-800/70 hover:text-amber-800', on: 'bg-amber-100 text-amber-900 ring-1 ring-amber-200 font-semibold', minutes: 'Muộn', period: 'am', usual: LATE_REASONS[0], preset: 20, reasons: LATE_REASONS },
  early: { tab: 'Về sớm', title: 'Xin về sớm', badge: 'Về sớm', tone: 'bg-sky-50 text-sky-800', idle: 'bg-sky-50/60 text-sky-800/70 hover:text-sky-800', on: 'bg-sky-100 text-sky-900 ring-1 ring-sky-200 font-semibold', minutes: 'Sớm', period: 'pm', preset: 30, least: 30, reasons: EARLY_REASONS },
  out: { tab: 'Ra ngoài', title: 'Xin ra ngoài', badge: 'Ra ngoài', tone: 'bg-violet-50 text-violet-700', idle: 'bg-violet-50/60 text-violet-700/70 hover:text-violet-700', on: 'bg-violet-100 text-violet-800 ring-1 ring-violet-200 font-semibold', minutes: 'Ra ngoài', period: null, today: true, preset: 15, least: 15, reasons: OUT_REASONS },
  remote: { tab: 'Remote', title: 'Làm remote', badge: 'Remote', tone: 'bg-teal-50 text-teal-800', idle: 'bg-teal-50/60 text-teal-800/70 hover:text-teal-800', on: 'bg-teal-100 text-teal-900 ring-1 ring-teal-200 font-semibold', minutes: null, period: null, reasons: REMOTE_REASONS },
}
// ADR-0164 Làm remote: the Leader opens days for a person first; only then does the person see the segment.
type Grant = { uuid: string; employee_code: string; name: string; date: string; period?: Part; part?: Part | null; by_name: string; used: boolean }
/** A remote day is opened whole, or for one half; a whole day may be used for one half only. */
type Part = 'all' | 'am' | 'pm'
const PARTS: [Part, string][] = [['all', 'Cả ngày'], ['am', 'Buổi sáng'], ['pm', 'Buổi chiều']]
const partLabel = (p?: Part) => PARTS.find(x => x[0] === (p ?? 'all'))![1]
const span = (p?: Part) => p === 'am' || p === 'pm' ? { start_period: p, end_period: p } : { start_period: 'am' as const, end_period: 'pm' as const }
type Grants = { can_grant: boolean; mine: Grant[]; given: Grant[]; people: { code: string; name: string }[] }
// ADR-0164 Ngày nghỉ chung: HR / CEO; who it covers and what the day counts as.
type Person = { uuid: string; code: string; name: string }
type CompanyDay = { uuid: string; name: string; start: string; end: string; groups: ('probation' | 'official')[]; mode: string; people?: Person[] }
const MAX_SPAN = 31 // days one Ngày nghỉ chung may last; the server refuses more
const spanOf = (start: string, end: string) => start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1 : 0
/** `mode` is 'leave' or the công of one day. What HR types ("1,5") → 1.5; null when the server would refuse it. */
const creditOf = (typed: string) => { const t = typed.trim().replace(',', '.'); const n = /^\d{1,2}(\.\d0*)?$/.test(t) ? Number(t) : 0; return n > 0 && n <= 10 ? n : null }
/** Days of a span that count: Sundays never do. */
const countedDays = (start: string, end: string) => Array.from({ length: Math.max(0, spanOf(start, end)) }, (_, i) => new Date(Date.parse(start) + i * 86400000).getUTCDay()).filter(d => d !== 0).length
const GROUPS: ['probation' | 'official', string][] = [['probation', 'Thử việc'], ['official', 'Chính thức']]
/** Named people of a company day (user, 18/12/2026): searchable combobox, chips below. */
function PeoplePick({ all, picked, disabled, onChange }: { all: Person[]; picked: Person[]; disabled: boolean; onChange: (next: Person[]) => void }) {
  const byId = new Map(all.map(p => [p.uuid, p]))
  return <div className="grid gap-2">
    <Combobox
      multiple
      aria-label="Tìm nhân sự"
      placeholder="Tìm tên hoặc mã"
      display=""
      disabled={disabled}
      value={picked.map(p => p.uuid)}
      groups={[{
        label: 'Nhân sự',
        options: all.map(p => ({ value: p.uuid, label: p.name, hint: p.code, keywords: p.code })),
      }]}
      onValueChange={ids => onChange(ids.map(id => byId.get(id) ?? picked.find(p => p.uuid === id)).filter((p): p is Person => !!p))}
    />
    {picked.length > 0 && <div className="flex max-h-[74px] flex-wrap gap-1.5 overflow-y-auto p-px">{picked.map(p => <button key={p.uuid} type="button" disabled={disabled} aria-label={`Bỏ ${p.name}`} onClick={() => onChange(picked.filter(x => x.uuid !== p.uuid))}
      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-primary bg-primary-transparent pr-1.5 pl-2.5 text-[12.5px] font-medium text-primary">{p.name}<AppIcon name="close" size={13} /></button>)}</div>}
  </div>
}
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const WEEKDAY = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
const dayLong = (iso: string) => `${WEEKDAY[new Date(`${iso}T00:00:00`).getDay()]} ${day(iso)}`
function splitReason(text: string, list: readonly string[] = REASONS): [string, string] {
  const hit = list.find(k => k !== 'Khác' && (text === k || text.startsWith(`${k}: `)))
  return hit ? [hit, text.slice(hit.length + 2)] : text ? ['Khác', text] : ['', '']
}
type Draft = { start_date: string; end_date: string; start_period: 'am' | 'pm'; end_period: 'am' | 'pm'; reason: string }
const END_FIRST = 'Đến ngày phải từ ngày bắt đầu trở đi.'
/** New dates for a leave; the halves start over when it turns from one day into several or back. */
const withDates = (f: Draft, start_date: string, end_date: string): Draft => ({ ...f, start_date, end_date, ...((start_date === end_date) !== (f.start_date === f.end_date) ? { start_period: 'am' as const, end_period: 'pm' as const } : {}) })
const empty: Draft = { start_date: '', end_date: '', start_period: 'am', end_period: 'pm', reason: '' }

export function LeaveWorkspace({ session, target, newAt = 0, newKind = 'leave' }: { session: Session; target?: { uuid: string; revision: number } | null; newAt?: number; newKind?: Kind }) {
  const caps = useMemo(() => new Set(session.capabilities ?? []), [session.capabilities])
  const holdsReview = caps.has('leave_domain.review_team_leave_request') || caps.has('leave_domain.review_leader_leave_request')
  const canBoard = caps.has('leave_domain.view_team_attendance_board')
  const canActual = caps.has('leave_domain.view_company_attendance') || caps.has('leave_domain.view_own_actual_attendance') || caps.has('leave_domain.view_team_actual_attendance')
  const [view, setView] = useState<View>(holdsReview ? 'review' : session.rank === 'ceo' ? 'mine' : 'team') // user 24/12/2026: a person first sees who of their Team is in today
  const [requests, setRequests] = useState<LeaveRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status>('')
  const [scope, setScope] = useState<Scope>(holdsReview ? 'wait' : 'all')
  const [person, setPerson] = useState('')
  const [range, setRange] = useState<Range>('all')
  const [kindFilter, setKindFilter] = useState<Kind | ''>('')
  const [form, setForm] = useState<Draft | null>(null)
  const [editing, setEditing] = useState<LeaveRequest | null>(null)
  const [timeError, setTimeError] = useState('')
  const [kind, setKind] = useState('')
  const [type, setType] = useState<Kind>('leave')
  const [arrive, setArrive] = useState('')
  const [note, setNote] = useState('')
  const [approvers, setApprovers] = useState<Awaited<ReturnType<typeof api.leaveApprovers>> | null>(null)
  // ADR-0182: a Trưởng nhóm whose Team has no Leader reviews too; the server says so, and the screen then opens on Cần duyệt like a Leader's
  const canReview = holdsReview || !!approvers?.reviews_team
  const reviewsTeam = !!approvers?.reviews_team
  useEffect(() => { if (reviewsTeam && !holdsReview) { setView('review'); setScope('wait') } }, [reviewsTeam, holdsReview])
  const [approver, setApprover] = useState('')
  const [hr, setHr] = useState('')
  const canDays = caps.has('leave_domain.manage_company_days')
  const [grants, setGrants] = useState<Grants | null>(null)
  const [granting, setGranting] = useState(false)
  const [gPerson, setGPerson] = useState('')
  const [gDate, setGDate] = useState('')
  const [gPart, setGPart] = useState<Part>('all')
  const loadGrants = useCallback(() => { request<Grants>('/api/v1/leave/remote-grants/').then(setGrants).catch(() => setGrants(null)) }, [])
  useEffect(() => { loadGrants() }, [loadGrants])
  const openDays = (grants?.mine ?? []).filter(g => !g.used)
  const [days, setDays] = useState<CompanyDay[]>([])
  const [dayForm, setDayForm] = useState<(Omit<CompanyDay, 'uuid'> & { uuid?: string }) | null>(null) // with a uuid: editing that day
  const [dayError, setDayError] = useState('')
  const openDay = (d?: CompanyDay) => { setDayError(''); setNaming(!!d?.people?.length)
    setDayForm(d ? { ...d, mode: d.mode.replace('.', ','), people: d.people ?? [] } : { name: '', start: '', end: '', groups: ['probation', 'official'], mode: '1', people: [] }) }
  /** A new first day keeps the last day while that still makes a valid span; otherwise it becomes a single day. */
  const startDay = (v: string) => setDayForm(f => { if (!f) return f; const n = spanOf(v, f.end)
    return { ...f, start: v, end: v < '2000' || (n >= 1 && n <= MAX_SPAN) ? f.end : v } })
  const dayCredit = dayForm && dayForm.mode !== 'leave' ? creditOf(dayForm.mode) : null
  const dayCount = dayForm ? spanOf(dayForm.start, dayForm.end) : 0
  const [staff, setStaff] = useState<Person[]>([])
  const [naming, setNaming] = useState(false)
  const loadDays = useCallback(() => { if (canDays) request<{ items: CompanyDay[]; people?: Person[] }>('/api/v1/leave/company-days/').then(r => { setDays(r.items); setStaff(r.people ?? []) }).catch(() => setDays([])) }, [canDays])
  useEffect(() => { loadDays() }, [loadDays])
  async function grant(event: React.FormEvent) {
    event.preventDefault(); setBusy(true)
    try { await request('/api/v1/leave/remote-grants/', { method: 'POST', body: JSON.stringify({ employee_code: gPerson, date: gDate, period: gPart }) }); setGDate(''); toast('Đã mở ngày remote'); loadGrants() }
    catch (e) { setError(e instanceof Error ? e.message : 'Không mở được.') } finally { setBusy(false) }
  }
  async function revoke(g: Grant) { setBusy(true); try { await request(`/api/v1/leave/remote-grants/${g.uuid}/`, { method: 'DELETE' }); toast('Đã thu hồi', 'info'); loadGrants() } finally { setBusy(false) } }
  const named = naming ? dayForm?.people ?? [] : []
  async function saveDay(event: React.FormEvent) {
    event.preventDefault(); if (!dayForm) return; setBusy(true); setDayError('')
    const { uuid, ...body } = dayForm
    try { await request(`/api/v1/leave/company-days/${uuid ? `${uuid}/` : ''}`, { method: uuid ? 'PUT' : 'POST', body: JSON.stringify({ ...body, mode: dayCredit ? String(dayCredit) : body.mode, people: named.map(p => p.uuid) }) }); setDayForm(null); toast(uuid ? 'Đã lưu ngày nghỉ chung' : 'Đã thêm ngày nghỉ chung'); loadDays() }
    catch (e) { setDayError(e instanceof Error ? e.message : 'Không lưu được.') } finally { setBusy(false) }
  }
  async function removeDay(d: CompanyDay) { setBusy(true); try { await request(`/api/v1/leave/company-days/${d.uuid}/`, { method: 'DELETE' }); toast('Đã xóa', 'info'); loadDays() } catch (e) { setError(e instanceof Error ? e.message : 'Không xóa được.') } finally { setBusy(false) } }
  const [rejecting, setRejecting] = useState<LeaveRequest | null>(null)
  const [why, setWhy] = useState('')
  // Hủy đơn: the sender cancels their own; the approver / HR follower cancels an approved one with a reason
  const [cancelling, setCancelling] = useState<LeaveRequest | null>(null)
  // what it changes, worked out by the server from Bảng công: paid leave back, or the day turning không phép
  const [effect, setEffect] = useState<{ of: string; change: { refund: number } | { unpermitted: true } | null } | null>(null)
  function askCancel(l: LeaveRequest) {
    setCancelling(l); setWhy(''); setEffect(null)
    if (l.status === 'approved') request<{ effect: NonNullable<typeof effect>['change'] }>(`/api/v1/leave/requests/${l.uuid}/cancel/`).then(r => setEffect({ of: l.uuid, change: r.effect })).catch(() => {})
  }
  const ownRequest = (l: LeaveRequest) => l.requester_code === session.employee_code
  // A notification opens one request in a dialog, even when it is not in the list loaded here.
  const [opened, setOpened] = useState<{ item: LeaveRequest | null; error: string } | null>(null)
  const [openedRevision, setOpenedRevision] = useState(0)
  useEffect(() => {
    if (!target) return
    let active = true
    setOpened({ item: null, error: '' })
    request<LeaveRequest>(`/api/v1/leave/requests/${target.uuid}/`)
      .then(item => { if (active) setOpened({ item, error: '' }) })
      .catch(e => { if (active) setOpened({ item: null, error: e instanceof Error ? e.message : 'Không mở được đơn nghỉ.' }) })
    return () => { active = false }
  }, [target, openedRevision])

  const load = useCallback(async () => {
    setError('')
    try { setRequests((await api.leaveRequests()).results) } catch (e) { setError(e instanceof Error ? e.message : 'Không tải được đơn nghỉ.') } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const [approverError, setApproverError] = useState('')
  const loadApprovers = useCallback(() => {
    setApproverError('')
    api.leaveApprovers().then(a => { setApprovers(a); setApprover(a.default_approver_uuid ?? ''); setHr(a.default_hr_follower_uuid ?? '') })
      .catch(e => { setApprovers(null); setApprover(''); setApproverError(e instanceof Error ? e.message : 'Không tải được người duyệt.') })
  }, [])
  useEffect(() => { loadApprovers() }, [loadApprovers])

  const followed = requests.filter(r => !!session.employee_uuid && r.hr_follower_uuid === session.employee_uuid && r.requester_code !== session.employee_code)
  const base = view === 'review' ? requests.filter(r => r.requester_code !== session.employee_code && (r.can_review || r.hr_follower_uuid !== session.employee_uuid)) : view === 'follow' ? followed : requests.filter(r => r.requester_code === session.employee_code)
  const waiting = requests.filter(r => r.can_review && r.status === 'pending').length
  const people = [...new Map(base.map(r => [r.requester_code, r.requester_name || r.requester_code])).entries()].sort((a, b) => a[1].localeCompare(b[1]))
  const review = view === 'review' || view === 'follow'
  const today = dayNow()
  const live = (r: LeaveRequest) => r.status !== 'rejected' && r.status !== 'cancelled'
  // One catalogue: a card counts exactly the requests it lists when picked.
  const cards: { key: Scope; label: string; unit: string; none: string; match: (r: LeaveRequest) => boolean }[] = [
    { key: 'wait', label: view === 'follow' ? 'Chờ duyệt' : 'Chờ bạn duyệt', unit: 'đơn', none: 'Không còn đơn chờ duyệt', match: r => r.status === 'pending' && (view === 'follow' || r.can_review) },
    { key: 'off', label: 'Nghỉ hôm nay', unit: 'người', none: 'Hôm nay không ai nghỉ', match: r => kindOf(r) === 'leave' && r.status === 'approved' && r.start_date <= today && r.end_date >= today },
    { key: 'late', label: 'Đến muộn hôm nay', unit: 'người', none: 'Hôm nay không ai xin đến muộn', match: r => kindOf(r) === 'late' && live(r) && r.start_date === today },
    { key: 'early', label: 'Về sớm hôm nay', unit: 'người', none: 'Hôm nay không ai xin về sớm', match: r => kindOf(r) === 'early' && live(r) && r.start_date === today },
    { key: 'all', label: 'Tất cả đơn', unit: 'đơn', none: 'Chưa có đơn nào', match: () => true },
  ]
  const card = cards.find(c => c.key === (review ? scope : 'all'))!, detailed = card.key === 'all'
  const mine = base.filter(r => !person || r.requester_code === person)
  const inKind = mine.filter(r => detailed && inRange(r, range) && (!kindFilter || kindOf(r) === kindFilter))
  const shown = (detailed ? inKind.filter(r => !status || r.status === status) : mine.filter(card.match)).sort((x, y) => y.created_at.localeCompare(x.created_at))
  const filtered = detailed && !!(status || kindFilter || range !== 'all' || person)
  const clearFilters = () => { setStatus(''); setKindFilter(''); setRange('all'); setPerson('') }
  const openView = (next: View, first: Scope) => { setView(next); setScope(first); clearFilters() }

  // "Xin nghỉ" / "Xin đến muộn" pressed on Chấm công: open the form once the approvers are known
  const [newDone, setNewDone] = useState(0)
  type LeavePayload = Parameters<typeof api.submitLeave>[0]
  const [reminder, setReminder] = useState<{ kind: 'leave' | 'late'; count: number | null; payload: LeavePayload } | null>(null)
  const reminderReq = useRef(0)
  const sending = useRef(false)
  function triggerReminder(k: 'leave' | 'late', payload: LeavePayload) {
    const id = ++reminderReq.current
    setReminder({ kind: k, count: null, payload })
    clockApi.month(dayNow().slice(0, 7))
      .then(data => {
        if (id !== reminderReq.current) return
        const count = k === 'leave' ? data.summary.leave + data.summary.leave_pending : data.summary.late
        setReminder(cur => cur && cur.kind === k ? { ...cur, count } : cur)
      })
      .catch(() => {
        if (id !== reminderReq.current) return
        reminderReq.current++
        setReminder(null)
        void submitPayload(payload)
      })
  }
  useEffect(() => { if (newAt && newAt !== newDone && approvers) { setNewDone(newAt); openNew(newKind) } }, [newAt, newDone, approvers]) // eslint-disable-line react-hooks/exhaustive-deps
  function openNew(start: Kind = 'leave') {
    const day = dayNow(); setType(start); setArrive(String(KINDS[start].preset ?? '')); setEditing(null); setTimeError(''); setKind(KINDS[start].usual ?? ''); setNote(''); setForm({ ...empty, start_date: day, end_date: day }); setApprover(approvers?.default_approver_uuid ?? ''); setHr(approvers?.default_hr_follower_uuid ?? '')
  }
  function openEdit(l: LeaveRequest) { reminderReq.current++; setReminder(null); setType(kindOf(l)); setArrive(String(l.late_minutes ?? '')); setEditing(l); setTimeError(''); { const [k, n] = splitReason(l.reason, KINDS[kindOf(l)].reasons); setKind(k); setNote(n) } setForm({ start_date: l.start_date, end_date: l.end_date, start_period: l.start_period, end_period: l.end_period, reason: l.reason }); setApprover((approvers?.approvers.some(a => a.uuid === l.approver_uuid) ? l.approver_uuid : approvers?.default_approver_uuid) ?? ''); setHr((approvers?.hr_followers?.some(a => a.uuid === l.hr_follower_uuid) ? l.hr_follower_uuid : approvers?.default_hr_follower_uuid) ?? '') }
  async function submitPayload(payload: LeavePayload) {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    try {
      if (editing) await api.updateLeave(editing.uuid, { ...payload, expected_version: editing.version })
      else await api.submitLeave(payload)
      setForm(null); setEditing(null); openView('mine', 'all')
      toast(editing ? 'Đã lưu đơn' : type === 'remote' ? 'Đã ghi nhận ngày remote' : KINDS[type].minutes ? `Đã gửi đơn ${KINDS[type].title.toLowerCase()}` : 'Đã gửi đơn')
      await load(); loadGrants()
    } catch (e) { setError(e instanceof Error ? e.message : 'Không gửi được đơn.') } finally { sending.current = false; setBusy(false) }
  }
  async function send(event: React.FormEvent) {
    event.preventDefault()
    if (!form) return
    const k = KINDS[type], timed = !!k.minutes
    if (!k.today && (!form.start_date || !form.end_date)) { setTimeError('Chọn ngày.'); return }
    if (timed && !(Number(arrive) > 0)) { setTimeError('Ghi số phút.'); return }
    if (type === 'leave' && form.end_date < form.start_date) { setTimeError(END_FIRST); return }
    if (!kind) { setTimeError('Chọn lý do.'); return }
    const reason = kind === 'Khác' ? note.trim() : note.trim() ? `${kind}: ${note.trim()}` : kind
    if (!reason) { setTimeError('Ghi lý do.'); return }
    const payload = k.today ? { ...form, start_date: dayNow(), end_date: dayNow(), start_period: 'am' as const, end_period: 'pm' as const, reason, kind: type, late_minutes: Number(arrive) } : timed ? { ...form, end_date: form.start_date, start_period: k.period!, end_period: k.period!, reason, kind: type, late_minutes: Number(arrive) } : type === 'remote' ? { ...form, end_date: form.start_date, reason, kind: type } : { ...form, reason }
    const fullPayload: LeavePayload = { ...payload, approver_uuid: approver, hr_follower_uuid: hr }
    if (!editing && (type === 'leave' || type === 'late')) {
      triggerReminder(type, fullPayload)
      return
    }
    await submitPayload(fullPayload)
  }
  async function decide(l: LeaveRequest, decision: 'approved' | 'rejected', note = '') {
    setBusy(true)
    try {
      await api.reviewLeave(l.uuid, decision, note)
      setRejecting(null); setWhy('')
      toast(decision === 'approved' ? `Đã duyệt đơn của ${l.requester_name}` : 'Đã từ chối', decision === 'approved' ? 'success' : 'info')
      window.dispatchEvent(new Event('mrerp:notifications-changed'))
      if (opened?.item?.uuid === l.uuid) setOpenedRevision(v => v + 1)
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Không xử lý được đơn.') } finally { setBusy(false) }
  }

  async function cancel(l: LeaveRequest, note: string) {
    setBusy(true)
    try {
      await request(`/api/v1/leave/requests/${l.uuid}/cancel/`, { method: 'POST', body: JSON.stringify({ note, expected_version: l.version }) })
      setCancelling(null); setWhy(''); toast('Đã hủy đơn', 'info')
      if (opened?.item?.uuid === l.uuid) setOpenedRevision(v => v + 1)
      await load(); loadGrants()
    } catch (e) { setCancelling(null); setError(e instanceof Error ? e.message : 'Không hủy được đơn.') } finally { setBusy(false) }
  }

  const actions = (l: LeaveRequest, reviewing = review) => <div className="flex justify-end gap-1.5">
    {reviewing && l.can_review && l.status === 'pending' && <><Button size="sm" variant="danger-soft" disabled={busy} onClick={() => { setRejecting(l); setWhy('') }}>Từ chối</Button><Button size="sm" variant="primary" icon="check" disabled={busy} onClick={() => void decide(l, 'approved')}>Duyệt</Button></>}
    {!reviewing && l.can_edit && <Button size="sm" icon="edit" disabled={busy} onClick={() => openEdit(l)}>Sửa</Button>}
    {l.can_cancel && <Button size="sm" disabled={busy} onClick={() => askCancel(l)}>Hủy đơn</Button>}
  </div>
  const reasonCell = (l: LeaveRequest) => <>
    <span className="line-clamp-2 [overflow-wrap:anywhere] text-ink"><span className={cx('mr-1.5 inline-flex h-5 items-center rounded-full px-2 align-[1px] text-[11px] font-semibold', KINDS[kindOf(l)].tone)}>{KINDS[kindOf(l)].badge}</span>{l.reason || '—'}</span>
    {l.status === 'rejected' && l.review_note && <span className="mt-0.5 block text-xs text-danger">Lý do từ chối: {l.review_note}</span>}
    {l.status === 'approved' && l.review_note && <span className="mt-0.5 block text-xs text-ink-3">Ghi chú: {l.review_note}</span>}
    {l.status === 'cancelled' && <span className="mt-0.5 block text-xs text-ink-3">{l.cancelled_by_name === l.requester_name ? 'Tự hủy' : `${l.cancelled_by_name} hủy`}{l.cancelled_at ? ` ${day(l.cancelled_at)}` : ''}{l.cancel_note ? `: ${l.cancel_note}` : ''}</span>}
  </>

  // User 18/12/2026 (thiết kế lại): one "Xin phép" opens the form (its switch picks Nghỉ / Đến muộn / Về sớm / Ra ngoài),
  // the person who reviews gets the number cards, which filter the list (user, 24/12/2026); one's own numbers are in Bảng công.
  // Mode buttons are spaced apart; idle hover stays neutral so it never looks picked.
  const tabClass = (on: boolean) => cx('inline-flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-ctl! border px-5 text-[14px] font-semibold whitespace-nowrap transition-[background-color,border-color,color,box-shadow] duration-150 focus-visible:shadow-ring focus-visible:outline-none max-sm:h-10 max-sm:px-4',
    on ? 'border-primary bg-primary text-[var(--on-primary,#fff)] shadow-sm' : 'border-line-2 bg-surface text-ink shadow-xs hover:border-ink-3 hover:bg-surface-2')
  return <section className="tw grid min-w-0 gap-5 pb-12">
    <PageHeader title="Nghỉ phép" actions={<>{grants?.can_grant && <Button icon="people" onClick={() => { setGranting(true); setGPerson(grants.people[0]?.code ?? ''); setGDate(''); setGPart('all') }}>Cho làm remote</Button>}<Button variant="primary" icon="plus" onClick={() => openNew()}>Xin phép</Button></>} />

    <nav className="flex max-w-full flex-wrap items-center gap-3" aria-label="Chế độ Nghỉ và Công">
      {canReview && <button type="button" aria-pressed={view === 'review'} className={tabClass(view === 'review')} onClick={() => openView('review', 'wait')}><AppIcon name="check" size={17} />Cần duyệt {waiting > 0 && <b className={cx('grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums', view === 'review' ? 'bg-white/25' : 'bg-warning text-white')}>{waiting}</b>}</button>}
      {followed.length > 0 && <button type="button" aria-pressed={view === 'follow'} className={tabClass(view === 'follow')} onClick={() => openView('follow', 'all')}><AppIcon name="people" size={17} />Theo dõi</button>}
      {session.rank !== 'ceo' && <button type="button" aria-pressed={view === 'team'} className={tabClass(view === 'team')} onClick={() => setView('team')}><AppIcon name="people" size={17} />Team hôm nay</button>}
      <button type="button" aria-pressed={view === 'mine'} className={tabClass(view === 'mine')} onClick={() => openView('mine', 'all')}><AppIcon name="profile" size={17} />Đơn của tôi</button>
      {(canBoard || canActual) && <button type="button" aria-pressed={view === 'board'} className={tabClass(view === 'board')} onClick={() => setView('board')}><AppIcon name="calendar" size={17} />Bảng công</button>}
      {canDays && <button type="button" aria-pressed={view === 'days'} className={tabClass(view === 'days')} onClick={() => setView('days')}><AppIcon name="calendar" size={17} />Ngày nghỉ chung</button>}
    </nav>

    {error && <Notice onClose={() => setError('')}>{error}</Notice>}
    {view === 'team' ? <TeamToday /> : view === 'days' ? <div className={cx(surface, 'min-w-0 overflow-hidden')}>
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3 max-sm:px-3">
        <span className="text-[13px] font-medium text-ink-2 tabular-nums">{num(days.length)} ngày nghỉ chung</span>
        <Button size="sm" variant="primary" icon="plus" onClick={() => openDay()}>Thêm ngày nghỉ chung</Button>
      </div>
      {days.length === 0 ? <EmptyState icon="calendar" title="Chưa có ngày nghỉ chung" />
        : <div className="overflow-x-auto"><table className="w-full border-separate border-spacing-0">
          <thead><tr><th className={th}>Tên</th><th className={th}>Ngày</th><th className={th}>Áp dụng</th><th className={th}>Cách tính</th><th className={cx(th, 'w-1')} aria-label="Thao tác" /></tr></thead>
          <tbody>{days.map(d => <tr key={d.uuid} className="transition-colors hover:bg-surface-2/60 [&:last-child>td]:border-b-0">
            <td className={cx(td, 'whitespace-nowrap')}><b className="font-medium text-ink">{d.name}</b></td>
            <td className={cx(td, 'whitespace-nowrap tabular-nums')}>{d.start === d.end ? dmy(d.start) : `${dmy(d.start)} → ${dmy(d.end)}`}</td>
            <td className={td}><span className="flex gap-1.5">{GROUPS.filter(([g]) => d.groups.includes(g)).map(([g, label]) => <span key={g} className="inline-flex h-6 items-center rounded-full bg-surface-2 px-2.5 text-[12px] font-medium whitespace-nowrap text-ink-2">{label}</span>)}
              {(d.people ?? []).length > 0 && <span title={d.people!.map(p => p.name).join(', ')} className="inline-flex h-6 max-w-[220px] items-center rounded-full bg-primary-transparent px-2.5 text-[12px] font-medium whitespace-nowrap text-primary"><span className="truncate">{d.people!.slice(0, 2).map(p => p.name).join(', ')}</span>{d.people!.length > 2 && <span className="shrink-0">&nbsp;+{d.people!.length - 2}</span>}</span>}</span></td>
            <td className={td}><span className={cx('inline-flex h-6 items-center rounded-full px-2.5 text-[12px] font-semibold whitespace-nowrap', d.mode === 'leave' ? 'bg-red-50 text-red-700' : 'bg-sky-50 text-sky-800')}>{d.mode === 'leave' ? 'Trừ ngày phép' : `${num(Number(d.mode))} công`}</span></td>
            <td className={td}><span className="flex justify-end gap-1.5"><Button size="sm" disabled={busy} aria-label={`Sửa ${d.name}`} onClick={() => openDay(d)}>Sửa</Button><Button size="sm" variant="danger-soft" disabled={busy} aria-label={`Xóa ${d.name}`} onClick={() => void removeDay(d)}>Xóa</Button></span></td>
          </tr>)}</tbody>
        </table></div>}
    </div> : view === 'board' ? (canBoard ? <UnifiedAttendance session={session} /> : <ActualAttendance session={session} onOpenSource={() => setView('board')} />) : <>
      {review && <FilterCards label="Lọc đơn" value={card.key} loading={loading} onPick={setScope} options={cards.map(c => { const hit = mine.filter(c.match)
        return { key: c.key, label: c.label, unit: c.unit, tone: c.key === 'wait' ? 'text-warning' : undefined, count: c.unit === 'người' ? new Set(hit.map(r => r.requester_code)).size : hit.length } })} />}

      <div className={cx(surface, 'min-w-0 overflow-hidden')}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 max-sm:px-3">
          <span className="text-[13px] text-ink-3 tabular-nums"><b className="font-semibold text-ink">{review ? card.label : 'Đơn của tôi'}</b>{loading ? '' : ` · ${num(shown.length)} đơn`}</span>
          <div className="flex flex-wrap items-center gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-2">
            {filtered && <button type="button" onClick={clearFilters} className={cx(textLink, 'mr-1 max-sm:col-span-2 max-sm:justify-self-end')}>Bỏ lọc</button>}
            {review && <Combobox
              aria-label="Nhân viên"
              placeholder="Tất cả nhân viên"
              display={person ? (people.find(([c]) => c === person)?.[1] ?? '') : ''}
              wrapperClassName={cx('w-48 max-sm:w-full', !detailed && 'max-sm:col-span-2')}
              value={person || 'all'}
              groups={[{
                label: 'Nhân viên',
                options: [
                  { value: 'all', label: 'Tất cả nhân viên' },
                  ...people.map(([code, name]) => ({ value: code, label: name, keywords: code })),
                ],
              }]}
              onValueChange={val => setPerson(val === 'all' || !val ? '' : val)}
            />}
            {detailed && <>
              <Select aria-label="Loại đơn" className={cx(select, 'w-36!')} value={kindFilter} onChange={e => setKindFilter(e.target.value as Kind | '')}>
                <option value="">Mọi loại đơn</option>{(Object.keys(KINDS) as Kind[]).map(k => <option key={k} value={k}>{KINDS[k].tab}</option>)}</Select>
              <Select aria-label="Trạng thái" className={cx(select, 'w-44!')} value={status} onChange={e => setStatus(e.target.value as Status)}>
                {STATUS.map(([v, label]) => { const n = inKind.filter(r => !v || r.status === v).length
                  return <option key={v} value={v}>{v ? label : 'Mọi trạng thái'}{n ? ` (${n})` : ''}</option> })}</Select>
              <Select aria-label="Thời gian" className={cx(select, 'w-36!')} value={range} onChange={e => setRange(e.target.value as Range)}>
                <option value="all">Mọi thời gian</option><option value="week">Tuần này</option><option value="month">Tháng này</option></Select>
            </>}
          </div>
        </div>
        {loading ? <div className="grid gap-3 p-5">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-11 w-full" />)}</div>
          : shown.length === 0 ? <EmptyState icon="calendar"
              title={filtered ? 'Không có đơn khớp bộ lọc' : review ? card.none : 'Bạn chưa gửi đơn nào'}
              description={filtered || review ? undefined : 'Bấm Xin phép để gửi đơn nghỉ, đến muộn, về sớm hoặc ra ngoài.'}
              action={filtered ? <Button size="sm" onClick={clearFilters}>Bỏ lọc</Button> : review && !detailed ? <Button size="sm" onClick={() => setScope('all')}>Xem tất cả đơn</Button> : undefined} />
          : <>
            <div className="overflow-x-auto max-md:hidden"><table className="w-full border-separate border-spacing-0">
              <thead><tr>{review && <th className={th}>Nhân viên</th>}<th className={th}>Thời gian</th><th className={cx(th, 'text-right')}>Số ngày</th><th className={th}>Lý do</th>{!review && <th className={th}>Người duyệt</th>}<th className={th}>Gửi lúc</th><th className={th}>Trạng thái</th><th className={cx(th, 'w-1')} aria-label="Thao tác" /></tr></thead>
              <tbody>{shown.map(l => { const [d, p] = when(l)
                return <tr key={l.uuid} className="transition-colors hover:bg-surface-2/60 [&:last-child>td]:border-b-0">
                  {review && <td className={td}><span className="flex items-center gap-2.5"><Avatar name={initials(l.requester_name || l.requester_code)} seed={l.requester_code} size={30} /><span className="grid"><b className="font-medium whitespace-nowrap text-ink">{l.requester_name || l.requester_code}</b><small className="text-xs text-ink-3">{l.team_name ?? l.requester_code}</small></span></span></td>}
                  <td className={cx(td, 'whitespace-nowrap')}><b className="font-medium text-ink tabular-nums">{d}</b><small className="block text-xs text-ink-3">{p}</small></td>
                  <td className={cx(td, 'text-right font-medium text-ink tabular-nums')}>{isTime(l) ? <span className="text-ink-3">-</span> : num(length(l))}</td>
                  <td className={cx(td, 'max-w-[320px] min-w-[220px] py-2.5')}>{reasonCell(l)}</td>
                  {!review && <td className={cx(td, 'whitespace-nowrap')}>{l.reviewer_name || l.approver_name || '-'}{l.hr_follower_name && <small className="block text-xs text-ink-3">HR: {l.hr_follower_name}</small>}</td>}
                  <td className={cx(td, 'whitespace-nowrap tabular-nums')}>{day(l.created_at)}<small className="block text-xs text-ink-3">{clock(l.created_at)}</small></td>
                  <td className={td}><Badge tone={tone(l.status)}>{l.status_label}</Badge></td>
                  <td className={td}>{actions(l)}</td>
                </tr> })}</tbody>
            </table></div>
            <div className="hidden divide-y divide-line max-md:block">{shown.map(l => { const [d, p] = when(l)
              return <article key={l.uuid} className="grid gap-2 px-4 py-3.5">
                <div className="flex items-start justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2.5">{review && <Avatar name={initials(l.requester_name || l.requester_code)} seed={l.requester_code} size={30} />}<span className="grid min-w-0">
                    <b className="font-medium text-ink">{review ? (l.requester_name || l.requester_code) : `${d} · ${p}`}</b>
                    <small className="text-xs text-ink-3 tabular-nums">{isTime(l) ? (review ? `${d} · ${p}` : `${KINDS[kindOf(l)].badge} · gửi ${day(l.created_at)}`) : review ? `${d} · ${p} · ${num(length(l))} ngày` : `${num(length(l))} ngày · gửi ${day(l.created_at)}`}</small></span></span>
                  <Badge tone={tone(l.status)}>{l.status_label}</Badge>
                </div>
                <div className="text-sm">{reasonCell(l)}</div>
                {actions(l)}
              </article> })}</div>
          </>}
      </div>
    </>}

    {opened && <RewardDialog size="sm" title={`Đơn ${KINDS[opened.item ? kindOf(opened.item) : 'leave'].title.toLowerCase()}`} busy={busy} onClose={() => setOpened(null)}>
      {opened.error ? <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">{opened.error}<Button size="sm" onClick={() => setOpenedRevision(v => v + 1)}>Thử lại</Button></p>
        : !opened.item ? <p role="status" className="text-sm text-ink-3">Đang tải đơn nghỉ…</p>
        : (() => { const l = opened.item, [d, p] = when(l); return <div className="grid gap-3">
          <div className="flex items-start justify-between gap-3"><span className="flex items-center gap-2.5"><Avatar name={initials(l.requester_name || l.requester_code)} seed={l.requester_code} size={34} /><span className="grid"><b className="font-medium text-ink">{l.requester_name || l.requester_code}</b><small className="text-xs text-ink-3">{l.team_name ?? l.requester_code}</small></span></span><Badge tone={tone(l.status)}>{l.status_label}</Badge></div>
          <p className="text-sm text-ink-2 tabular-nums"><b className="text-ink">{d}</b> · {p}{isTime(l) ? '' : ` · ${num(length(l))} ngày`}</p>
          <div className="text-sm">{reasonCell(l)}</div>
          {actions(l, l.can_review)}
        </div> })()}
    </RewardDialog>}

    {form && <RewardDialog size="sm" title={editing ? `Sửa đơn ${KINDS[type].title.toLowerCase()}` : KINDS[type].title} busy={busy} onClose={() => { reminderReq.current++; setReminder(null); setForm(null); setEditing(null) }}>
      <form className="grid grid-cols-[minmax(0,1fr)] gap-4" onSubmit={send}>
        {!editing && <div className="[&>div]:flex [&>div]:w-full [&>div]:gap-1"><PressedTabs label="Loại đơn">
          {(Object.keys(KINDS) as Kind[]).filter(v => v !== 'remote' || openDays.length > 0).map(v => <button key={v} type="button" aria-pressed={type === v} disabled={busy}
            onClick={() => { setType(v); setArrive(String(KINDS[v].preset ?? '')); setKind(KINDS[v].usual ?? ''); setNote(''); setTimeError(''); if (v === 'remote') setForm(f => f && { ...f, start_date: openDays[0].date, end_date: openDays[0].date, ...span(openDays[0].period) }); else if (type === 'remote') setForm(f => f && { ...f, start_date: dayNow(), end_date: dayNow(), ...span() }) }} className={cx('inline-flex h-full flex-1 cursor-pointer items-center justify-center rounded-md! px-2 text-[13px] font-medium whitespace-nowrap transition-colors duration-150 max-sm:flex-auto max-sm:px-0.5! max-sm:text-xs', type === v ? KINDS[v].on : KINDS[v].idle)}>{KINDS[v].tab}</button>)}
        </PressedTabs></div>}
        <div className="grid grid-cols-2 gap-3">
          {type === 'remote' ? <><label className={fieldLabel}>Ngày<Select className={cx(input, 'cursor-pointer')} disabled={busy} value={form.start_date} onChange={e => { const v = e.target.value; setForm(f => f && { ...f, start_date: v, end_date: v, ...span(openDays.find(g => g.date === v)?.period) }) }}>
            {openDays.map(g => <option key={g.uuid} value={g.date}>{dayLong(g.date)}</option>)}</Select></label>
            <label className={fieldLabel}>Buổi<Select className={cx(input, 'cursor-pointer')} disabled={busy} value={form.start_period === form.end_period ? form.start_period : 'all'} onChange={e => { const v = e.target.value as Part; setForm(f => f && { ...f, ...span(v) }) }}>
              {PARTS.filter(([p]) => { const only = openDays.find(g => g.date === form.start_date)?.period ?? 'all'; return only === 'all' || only === p }).map(([p, label]) => <option key={p} value={p}>{label}</option>)}</Select></label></>
          : type === 'leave' ? <>
            <label className={fieldLabel}>Từ ngày<input type="date" className={input} required disabled={busy} value={form.start_date} onChange={e => { const v = e.target.value; setTimeError(''); setForm(f => f && withDates(f, v, f.end_date === f.start_date || f.end_date < v ? v : f.end_date)) }} /></label>
            <label className={fieldLabel}>Đến ngày<input type="date" className={input} required disabled={busy} min={form.start_date} value={form.end_date} onChange={e => { const v = e.target.value; setTimeError(v && v < form.start_date ? END_FIRST : ''); setForm(f => f && withDates(f, f.start_date, v)) }} /></label></>
          : !KINDS[type].today && <label className={fieldLabel}>Ngày<input type="date" className={input} required disabled={busy} value={form.start_date} onChange={e => { const v = e.target.value; setTimeError(''); setForm(f => f && { ...f, start_date: v, end_date: v }) }} /></label>}
          {type === 'remote' ? null : KINDS[type].minutes
            ? <label className={cx(fieldLabel, KINDS[type].today && 'col-span-2')}>{KINDS[type].minutes}<span className="relative"><input type="number" inputMode="numeric" min={KINDS[type].least ?? 1} max={480} step={1} placeholder={String(KINDS[type].preset)} className={cx(input, 'pr-12')} required disabled={busy} value={arrive} onChange={e => { setArrive(e.target.value); setTimeError('') }} /><span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm font-normal text-ink-3">phút</span></span></label>
            : form.start_date === form.end_date ? <label className={cx(fieldLabel, 'col-span-2')}>Buổi<Select className={cx(input, 'cursor-pointer')} disabled={busy} value={form.start_period === form.end_period ? form.start_period : 'all'}
                onChange={e => { const v = e.target.value as Part; setForm(f => f && { ...f, ...span(v) }) }}>
                <option value="all">Cả ngày</option><option value="am">Buổi sáng</option><option value="pm">Buổi chiều</option></Select></label>
            : <><label className={fieldLabel}>Ngày đầu<Select className={cx(input, 'cursor-pointer')} disabled={busy} value={form.start_period} onChange={e => { const v = e.target.value as 'am' | 'pm'; setForm(f => f && { ...f, start_period: v }) }}>
                <option value="am">Cả ngày</option><option value="pm">Chỉ buổi chiều</option></Select></label>
              <label className={fieldLabel}>Ngày cuối<Select className={cx(input, 'cursor-pointer')} disabled={busy} value={form.end_period} onChange={e => { const v = e.target.value as 'am' | 'pm'; setForm(f => f && { ...f, end_period: v }) }}>
                <option value="pm">Cả ngày</option><option value="am">Chỉ buổi sáng</option></Select></label></>}
        </div>
        {timeError && <p role="alert" className="text-[13px] text-danger">{timeError}</p>}
        <div className="grid gap-2"><span className="text-[13px] font-medium text-ink">Lý do</span>
          <div role="group" aria-label="Lý do" className="flex flex-wrap gap-1.5">{KINDS[type].reasons.map(k => <button key={k} type="button" aria-pressed={kind === k} disabled={busy} onClick={() => { setKind(k); setTimeError('') }} className={cx('inline-flex h-8 cursor-pointer items-center rounded-full border px-3 text-[13px] font-medium transition-colors', kind === k ? 'border-primary bg-primary-transparent text-primary' : 'border-line-2 bg-surface text-ink-2 hover:text-ink')}>{k}</button>)}</div>
          {kind && <textarea aria-label={kind === 'Khác' ? 'Lý do' : 'Ghi chú'} className={textarea} required={kind === 'Khác'} maxLength={1900} rows={2} placeholder={kind === 'Khác' ? 'Ghi lý do' : 'Ghi chú thêm (không bắt buộc)'} value={note} onChange={e => setNote(e.target.value)} />}
        </div>
        {type !== 'remote' && <label className={fieldLabel}>Người duyệt<Combobox
          aria-label="Người duyệt"
          required
          placeholder={approvers ? 'Chưa có người duyệt' : approverError ? 'Không tải được người duyệt' : 'Đang tải…'}
          emptyText={approvers ? 'Chưa có người duyệt' : approverError ? 'Không tải được người duyệt' : 'Đang tải…'}
          display={approver ? (() => { const a = approvers?.approvers.find(x => x.uuid === approver); return a ? `${a.display_name || a.employee_code} · ${{ ceo: 'CEO', captain: 'Trưởng nhóm', team: 'Leader' }[approvers!.route]}` : '' })() : ''}
          disabled={busy || !approvers?.approvers.length}
          value={approver}
          groups={[{
            label: 'Người duyệt',
            options: approvers?.approvers.map(a => ({
              value: a.uuid,
              label: `${a.display_name || a.employee_code} · ${{ ceo: 'CEO', captain: 'Trưởng nhóm', team: 'Leader' }[approvers.route]}`,
              keywords: a.employee_code,
            })) ?? [],
          }]}
          onValueChange={setApprover}
        /></label>}
        <label className={fieldLabel}>Hành chính nhân sự<Combobox
          aria-label="Hành chính nhân sự"
          required
          placeholder={approvers ? 'Chưa có người hành chính nhân sự' : approverError ? 'Không tải được danh sách' : 'Đang tải…'}
          emptyText={approvers ? 'Chưa có người hành chính nhân sự' : approverError ? 'Không tải được danh sách' : 'Đang tải…'}
          display={hr ? (() => { const a = approvers?.hr_followers?.find(x => x.uuid === hr); return a ? (a.display_name || a.employee_code) : '' })() : ''}
          disabled={busy || !approvers?.hr_followers?.length}
          value={hr}
          groups={[{
            label: 'Hành chính nhân sự',
            options: approvers?.hr_followers?.map(a => ({
              value: a.uuid,
              label: a.display_name || a.employee_code,
              keywords: a.employee_code,
            })) ?? [],
          }]}
          onValueChange={setHr}
        /></label>
        {approverError && <p role="alert" className="flex flex-wrap items-center gap-2 text-[13px] text-danger">{approverError}<Button size="xs" onClick={loadApprovers}>Thử lại</Button></p>}
        {approvers && !approvers.approvers.length && <p className="text-xs text-ink-3">Liên hệ HR để cấu hình người duyệt.</p>}
        <div className="sticky bottom-0 z-[1] -mx-6 -mb-6 flex justify-end gap-2 border-t border-line bg-surface px-6 py-4 max-sm:-mx-4 max-sm:-mb-4 max-sm:px-4 max-sm:py-3 max-sm:[&>button]:h-11 max-sm:[&>button:last-child]:flex-1"><Button disabled={busy} onClick={() => { setForm(null); setEditing(null) }}>Hủy</Button><Button type="submit" variant="primary" busy={busy} disabled={(type !== 'remote' && !approver) || (!!approvers?.hr_followers?.length && !hr)}>{editing ? 'Lưu' : type === 'remote' ? 'Xác nhận' : 'Gửi đơn'}</Button></div>
      </form>
      {reminder && !editing && (() => {
        const nText = reminder.count == null ? '…' : num(reminder.count)
        const overLate = reminder.kind === 'late' && reminder.count != null && reminder.count > 2
        return <ConfirmDialog
          portal={false}
          tone="primary"
          icon="calendar"
          title={KINDS[reminder.kind].title}
          confirmLabel="Tiếp tục"
          message={reminder.kind === 'leave'
            ? <>{'Bạn đã xin nghỉ '}<strong className="font-semibold text-ink">{nText} ngày</strong>{' trong tháng này. Bạn vẫn muốn tiếp tục?'}</>
            : <>{'Bạn đã đi muộn '}<strong className={cx('font-semibold', overLate ? 'text-danger' : 'text-ink')}>{nText} buổi</strong>{' trong tháng này. Theo quy định chỉ được đi muộn tối đa 2 lần 1 tháng, bạn vẫn muốn tiếp tục?'}</>}
          onConfirm={() => { const cur = reminder; reminderReq.current++; setReminder(null); if (cur) void submitPayload(cur.payload) }}
          onCancel={() => { reminderReq.current++; setReminder(null) }}
        />
      })()}
    </RewardDialog>}

    {granting && grants && <RewardDialog size="sm" title="Cho làm remote" busy={busy} onClose={() => setGranting(false)}>
      <div className="grid gap-4">
        <form className="grid grid-cols-[1fr_auto] items-end gap-3 max-sm:grid-cols-1" onSubmit={grant}>
          <label className={cx(fieldLabel, 'col-span-full')}>Nhân sự<Combobox
            aria-label="Nhân sự"
            required
            disabled={busy}
            value={gPerson}
            groups={[{
              label: 'Nhân sự',
              options: grants.people.map(p => ({ value: p.code, label: p.name, keywords: p.code })),
            }]}
            onValueChange={val => setGPerson(val)}
          /></label>
          <div className="grid grid-cols-2 gap-3"><label className={fieldLabel}>Ngày<input type="date" className={input} required disabled={busy} min={today} value={gDate} onChange={e => setGDate(e.target.value)} /></label>
            <label className={fieldLabel}>Buổi<Select className={cx(input, 'cursor-pointer')} disabled={busy} value={gPart} onChange={e => setGPart(e.target.value as Part)}>{PARTS.map(([p, label]) => <option key={p} value={p}>{label}</option>)}</Select></label></div>
          <Button type="submit" variant="primary" busy={busy} disabled={!gPerson || !gDate}>Mở</Button>
        </form>
        {grants.given.length > 0 && <ul className="m-0 grid list-none gap-0 divide-y divide-line border-t border-line p-0">
          {grants.given.map(g => <li key={g.uuid} className="flex items-center gap-3 py-2.5">
            <Avatar name={initials(g.name)} seed={g.employee_code} size={30} />
            <span className="grid min-w-0 flex-1"><b className="truncate text-sm font-medium text-ink">{g.name}</b><small className="text-xs text-ink-3 tabular-nums">{dayLong(g.date)} · {partLabel(g.part ?? g.period)}</small></span>
            {g.used ? <span className="inline-flex h-6 items-center rounded-full bg-teal-50 px-2.5 text-[12px] font-semibold text-teal-800">Đã xác nhận</span> : <Button size="sm" variant="danger-soft" disabled={busy} onClick={() => void revoke(g)}>Thu hồi</Button>}
          </li>)}
        </ul>}
      </div>
    </RewardDialog>}

    {dayForm && <RewardDialog size="sm" title={dayForm.uuid ? 'Sửa ngày nghỉ chung' : 'Thêm ngày nghỉ chung'} busy={busy} onClose={() => setDayForm(null)}>
      <form className="grid gap-4" onSubmit={saveDay}>
        <label className={fieldLabel}>Tên<input className={input} required maxLength={80} placeholder="Giỗ Tổ Hùng Vương" disabled={busy} value={dayForm.name} onChange={e => setDayForm(f => f && { ...f, name: e.target.value })} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className={fieldLabel}>Từ ngày<input type="date" className={input} required disabled={busy} value={dayForm.start} onChange={e => startDay(e.target.value)} /></label>
          <label className={fieldLabel}>Đến ngày<input type="date" className={input} required disabled={busy} min={dayForm.start} value={dayForm.end} onChange={e => setDayForm(f => f && { ...f, end: e.target.value })} /></label>
          {dayCount > 0 && <p aria-live="polite" className={cx('col-span-2 m-0 text-[12.5px] font-medium tabular-nums', dayCount > MAX_SPAN ? 'text-danger' : 'text-ink-3')}>{num(dayCount)} ngày{dayCount > MAX_SPAN && `, tối đa ${MAX_SPAN} ngày`}</p>}
        </div>
        <div className="grid gap-2"><span className="text-[13px] font-medium text-ink">Áp dụng cho</span>
          <div role="group" aria-label="Áp dụng cho" className="flex flex-wrap gap-1.5">{GROUPS.map(([g, label]) => { const on = dayForm.groups.includes(g)
            return <button key={g} type="button" aria-pressed={on} disabled={busy} onClick={() => setDayForm(f => f && { ...f, groups: on ? f.groups.filter(x => x !== g) : [...f.groups, g] })} className={cx('inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors', on ? 'border-primary bg-primary-transparent text-primary' : 'border-line-2 bg-surface text-ink-2 hover:text-ink')}>{on && <AppIcon name="check" size={14} />}{label}</button> })}
            <button type="button" aria-pressed={naming} disabled={busy} onClick={() => setNaming(v => !v)} className={cx('inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors', naming ? 'border-primary bg-primary-transparent text-primary' : 'border-line-2 bg-surface text-ink-2 hover:text-ink')}>{naming && <AppIcon name="check" size={14} />}Từng nhân sự{named.length > 0 && ` (${named.length})`}</button></div>
          {naming && <PeoplePick all={staff} picked={dayForm.people ?? []} disabled={busy} onChange={people => setDayForm(f => f && { ...f, people })} />}
        </div>
        <div className="grid gap-2"><span className="text-[13px] font-medium text-ink">Cách tính</span>
          <div className="[&>div]:flex [&>div]:w-full [&>div]:gap-1"><PressedTabs label="Cách tính">{([['credit', 'Tính công'], ['leave', 'Trừ ngày phép']] as const).map(([m, label]) => { const on = (dayForm.mode === 'leave') === (m === 'leave')
            return <button key={m} type="button" aria-pressed={on} disabled={busy} onClick={() => { if (!on) setDayForm(f => f && { ...f, mode: m === 'leave' ? 'leave' : '1' }) }}
              className={cx('inline-flex h-full flex-1 cursor-pointer items-center justify-center rounded-md! px-2 text-[13px] font-medium whitespace-nowrap transition-colors duration-150', on ? (m === 'leave' ? 'bg-red-100 text-red-800 ring-1 ring-red-200 font-semibold' : 'bg-sky-100 text-sky-900 ring-1 ring-sky-200 font-semibold') : 'text-ink-2 hover:text-ink')}>{label}</button> })}</PressedTabs></div>
          {dayForm.mode !== 'leave' && <><div className="flex items-center gap-2.5">
            <input aria-label="Số công mỗi ngày" aria-invalid={dayCredit === null} inputMode="decimal" autoComplete="off" maxLength={4} className={cx(input, 'w-20! text-center tabular-nums')} disabled={busy} value={dayForm.mode} onFocus={e => e.target.select()} onChange={e => { const v = e.target.value; setDayForm(f => f && { ...f, mode: v === 'leave' ? '' : v }) }} />
            <span className="text-[13px] text-ink-2">công mỗi ngày</span>
            {dayCredit !== null && dayCount > 1 && dayCount <= MAX_SPAN && <span aria-live="polite" className="ml-auto text-[12.5px] font-medium text-ink-2 tabular-nums">Cả đợt {num(Math.round(dayCredit * countedDays(dayForm.start, dayForm.end) * 10) / 10)} công, trừ CN</span>}</div>
            {dayCredit === null && <p role="status" className="m-0 text-[12.5px] font-medium text-danger">Từ 0,1 đến 10, một số lẻ</p>}</>}
        </div>
        {dayError && <p role="alert" className="m-0 rounded-lg bg-danger-transparent px-3 py-2 text-[13px] font-medium text-danger">{dayError}</p>}
        <div className="flex justify-end gap-2 border-t border-line pt-4"><Button disabled={busy} onClick={() => setDayForm(null)}>Hủy</Button><Button type="submit" variant="primary" busy={busy} disabled={dayCount > MAX_SPAN || (dayForm.mode !== 'leave' && dayCredit === null) || (!dayForm.groups.length && !named.length)}>Lưu</Button></div>
      </form>
    </RewardDialog>}

    {cancelling && (() => { const l = cancelling, own = ownRequest(l), fx = effect?.of === l.uuid ? effect.change : null; return <RewardDialog size="sm" title={`Hủy đơn ${KINDS[kindOf(l)].title.toLowerCase()}`} busy={busy} onClose={() => setCancelling(null)}>
      <form className="grid gap-4" onSubmit={e => { e.preventDefault(); void cancel(l, why.trim()) }}>
        <p className="text-sm text-ink-2 tabular-nums">{!own && <><b className="text-ink">{l.requester_name}</b> · </>}{when(l).join(' · ')}</p>
        {fx && ('refund' in fx
          ? <p className="rounded-ctl bg-success-transparent px-3 py-2.5 text-[13px] font-medium text-success">Trả lại {num(fx.refund)} ngày phép</p>
          : <p className="rounded-ctl bg-warning-transparent px-3 py-2.5 text-[13px] font-medium text-warning">Ngày {day(l.start_date)} sẽ tính {kindOf(l) === 'late' ? 'muộn' : kindOf(l) === 'early' ? 'về sớm' : 'nghỉ'} không phép</p>)}
        {!own && <label className={fieldLabel}>Lý do hủy<textarea data-dialog-focus className={textarea} required maxLength={300} value={why} onChange={e => setWhy(e.target.value)} /></label>}
        <div className="flex justify-end gap-2 border-t border-line pt-4"><Button disabled={busy} onClick={() => setCancelling(null)}>Quay lại</Button><Button type="submit" variant="danger" busy={busy} disabled={!own && !why.trim()}>Hủy đơn</Button></div>
      </form>
    </RewardDialog> })()}

    {rejecting && <RewardDialog size="sm" title="Từ chối đơn nghỉ" busy={busy} onClose={() => setRejecting(null)}>
      <form className="grid gap-4" onSubmit={e => { e.preventDefault(); void decide(rejecting, 'rejected', why.trim()) }}>
        <p className="text-sm text-ink-2"><b className="text-ink">{rejecting.requester_name}</b> · {when(rejecting).join(' · ')}</p>
        <label className={fieldLabel}>Lý do từ chối<textarea data-dialog-focus className={textarea} required maxLength={2000} value={why} onChange={e => setWhy(e.target.value)} /></label>
        <div className="flex justify-end gap-2 border-t border-line pt-4"><Button disabled={busy} onClick={() => setRejecting(null)}>Hủy</Button><Button type="submit" variant="danger" busy={busy} disabled={!why.trim()}>Từ chối</Button></div>
      </form>
    </RewardDialog>}
  </section>
}
