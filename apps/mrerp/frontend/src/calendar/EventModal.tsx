/* Tạo / sửa sự kiện, as work.mrecom EventModal.jsx. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Session } from '../types'
import { AppIcon } from '../components/AppIcon'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Button, Select, control, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { calendarApi } from './calendarApi'
import { CalIcon, type CalIconName } from './icons'
import type { Recurrence, CalendarEvent, CalendarPerson, CalendarType, EventAttachment, EventBody, EventInitial, StagedAttachment } from './types'
import { EVENT_COLOR_FALLBACK, REMINDER_OPTIONS, WEEKDAYS, WEEKDAYS_LONG, dtStr, fmtSize, parseDate, parseDT, withAlpha } from './calendarUtils'
import { KIND } from '../reports/period'
import { checkinKind } from '../reports/CheckinPanel'
import { Overlay, PersonAvatar } from './ui'

let peopleCache: CalendarPerson[] | null = null
const MAX_FILES = 10
const MAX_FILE_BYTES = 25 * 1024 * 1024

// Meeting rooms of the office; the event stores the room name in location.
const ROOMS = ['Phòng đơn', 'Phòng nhỏ', 'Phòng to'] as const

type Picked = { id: string; full_name: string; avatar: string | null }

function Row({ icon, app, top = true, children }: { icon?: CalIconName; app?: 'paperclip' | 'bell' | 'progress'; top?: boolean; children: ReactNode }) {
  return <div className={cx('flex gap-3', !top && 'items-center')}>
    <span className={cx('shrink-0 text-ink-3', top && 'mt-2')}>{icon ? <CalIcon name={icon} size={18}/> : app && <AppIcon name={app} size={18}/>}</span>
    {children}
  </div>
}

function AttachmentIcon({ kind }: { kind: EventAttachment['kind'] }) {
  return kind === 'doc' ? <span className="text-primary"><CalIcon name="file" size={14}/></span>
    : kind === 'link' ? <span className="text-info"><CalIcon name="link" size={14}/></span>
    : <span className="text-ink-3"><AppIcon name="paperclip" size={14}/></span>
}

const newTag = <span className="inline-flex h-5 items-center rounded-full bg-primary px-1.5 text-[10.5px] font-semibold text-white">mới</span>
const removeBtn = 'grid size-5 shrink-0 cursor-pointer place-items-center rounded text-ink-3 hover:text-danger'

export function EventModal({ event, initial, types, session, onSaved, onDeleted, onClose }: {
  event?: CalendarEvent | null
  initial?: EventInitial | null
  types: CalendarType[]
  session: Session
  onSaved: (saved: CalendarEvent) => void | Promise<void>
  onDeleted: (id: string) => void
  onClose: () => void
}) {
  const isEdit = !!event?.id
  const me = session.employee_uuid
  const now = new Date()
  const defStart = event?.start_at || initial?.start_at || dtStr(new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1, 0))
  const defEnd = event?.end_at || initial?.end_at || dtStr(new Date(parseDT(defStart).getTime() + 3600 * 1000))
  const allDayInit = !!(event ? event.all_day : initial?.all_day)
  // The form asks only for a day and a start time; an edited event keeps its length, a new one lasts an hour.
  const length = Math.max(15 * 60 * 1000, parseDT(defEnd).getTime() - parseDT(defStart).getTime()) || 3600 * 1000

  const [repeat, setRepeat] = useState<Recurrence | null>(event?.recurrence ?? null)
  const [form, setForm] = useState({
    title: event?.title || '',
    type_id: event?.type_id ?? '',
    all_day: allDayInit,
    sd: defStart.slice(0, 10), st: defStart.slice(11, 16) || '09:00',
    ed: defEnd.slice(0, 10), et: defEnd.slice(11, 16) || '10:00',
    location: event?.location || '',
    meeting_link: event?.meeting_link || '',
    description: event?.description || '',
    reminder_minutes: event?.reminder_minutes ?? 15,
  })
  const [attendees, setAttendees] = useState<Picked[]>(() => (event?.attendees ?? []).map(a => ({ id: a.user_id, full_name: a.full_name, avatar: a.avatar })))
  const [people, setPeople] = useState<CalendarPerson[]>(peopleCache || [])
  const [q, setQ] = useState('')
  const [staged, setStaged] = useState<StagedAttachment[]>([])
  const [files, setFiles] = useState<File[]>([])
  const [existing, setExisting] = useState<EventAttachment[]>(event?.attachments ?? [])
  const [removedIds, setRemovedIds] = useState<string[]>([])
  const [docQ, setDocQ] = useState('')
  const [allDocs, setAllDocs] = useState<{ uuid: string; title: string }[] | null>(null)
  const [showDocs, setShowDocs] = useState(false)
  const [linkUrl, setLinkUrl] = useState('')
  const [showLink, setShowLink] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  // A check-in always repeats by day, week or month: its report follows each turn.
  const checkin = types.find(t => String(t.id) === String(form.type_id))?.kind === 'checkin'
  const pickType = (t: CalendarType, on: boolean) => {
    set('type_id', on ? '' : t.id)
    if (!on && t.kind === 'checkin') setRepeat(r => r && checkinKind(r.freq) ? r : { freq: 'weekly', until: r?.until ?? null })
  }
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm(f => ({ ...f, [k]: v }))

  useEffect(() => {
    if (peopleCache) return
    calendarApi.people().then(rows => { peopleCache = Array.isArray(rows) ? rows : []; setPeople(peopleCache) }).catch(() => {})
  }, [])
  // Documents from Tài liệu: loaded once when the picker opens, filtered by title on the client.
  useEffect(() => {
    if (!showDocs || allDocs) return
    calendarApi.documents().then(setAllDocs).catch(() => setAllDocs([]))
  }, [showDocs, allDocs])
  const docs = useMemo(() => {
    const t = docQ.trim().toLowerCase()
    return (allDocs ?? []).filter(d => !t || (d.title || '').toLowerCase().includes(t)).slice(0, 8)
  }, [allDocs, docQ])


  // Both pickers open their whole list on click; typing only narrows it.
  const [peopleOpen, setPeopleOpen] = useState(false)
  const peopleBox = useRef<HTMLDivElement>(null)
  const peopleInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!peopleOpen) return
    const away = (e: PointerEvent) => { if (!peopleBox.current?.contains(e.target as Node)) setPeopleOpen(false) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [peopleOpen])
  const suggestions = useMemo(() => {
    const t = q.trim().toLowerCase()
    return people.filter(p => p.id !== me && p.id !== event?.created_by && !attendees.some(a => a.id === p.id) &&
      (!t || `${p.full_name} ${p.position || ''} ${p.department_name || ''}`.toLowerCase().includes(t)))
  }, [q, people, attendees, me, event?.created_by])

  const addLink = () => {
    const u = linkUrl.trim()
    if (!u) return
    setStaged(s => [...s, { kind: 'link', url: u, title: u.replace(/^https?:\/\//, '').slice(0, 60) }])
    setLinkUrl(''); setShowLink(false)
  }
  const pickFiles = (list: FileList | null) => {
    const picked = Array.from(list || [])
    const tooBig = picked.filter(f => f.size > MAX_FILE_BYTES)
    if (tooBig.length) toast(`Tệp quá 25MB: ${tooBig.map(f => f.name).join(', ')}`, 'danger')
    setFiles(f => {
      const next = [...f, ...picked.filter(x => x.size <= MAX_FILE_BYTES)]
      if (next.length > MAX_FILES) toast(`Tối đa ${MAX_FILES} tệp mỗi lần tải lên`, 'danger')
      return next.slice(0, MAX_FILES)
    })
  }

  const submit = async () => {
    if (!form.title.trim()) return toast('Nhập tiêu đề sự kiện', 'danger')
    if (!form.sd || (!form.all_day && !form.st)) return toast('Chọn ngày và giờ', 'danger')
    const start_at = form.all_day ? form.sd : `${form.sd}T${form.st}`
    const end_at = form.all_day ? form.sd : dtStr(new Date(parseDT(start_at).getTime() + length))
    setSaving(true)
    try {
      const body: EventBody = {
        title: form.title.trim(), type_id: form.type_id || null, all_day: form.all_day, start_at, end_at,
        location: form.location, meeting_link: form.meeting_link, description: form.description,
        reminder_minutes: Number(form.reminder_minutes) || 0,
        attendee_ids: attendees.map(a => a.id),
        attachments_add: staged,
        recurrence: repeat && repeat.freq === 'days' && !repeat.days?.length ? { ...repeat, days: [parseDate(form.sd).getDay()] } : repeat,
      }
      if (isEdit) body.removed_attachment_ids = removedIds
      let saved = isEdit && event ? await calendarApi.update(event.id, body) : await calendarApi.create(body)
      if (files.length) saved = await calendarApi.upload(saved.id, files)
      toast(isEdit ? 'Đã cập nhật sự kiện' : 'Đã tạo sự kiện')
      await onSaved(saved)
      onClose()
    } catch (reason) {
      toast(reason instanceof Error ? reason.message : 'Không lưu được sự kiện', 'danger')
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!event) return
    setDeleting(true)
    try { await calendarApi.remove(event.id); toast('Đã xoá sự kiện'); onDeleted(event.id); onClose() }
    catch (reason) { toast(reason instanceof Error ? reason.message : 'Không xoá được', 'danger'); setDeleting(false); setConfirmDelete(false) }
  }

  const day = parseDate(form.sd || dtStr(new Date()).slice(0, 10))
  const color = types.find(t => String(t.id) === String(form.type_id))?.color || EVENT_COLOR_FALLBACK
  const organiser = isEdit ? (event?.creator_name || 'Người tạo') : 'Bạn'
  const organiserName = isEdit ? event?.creator_name : session.display_name
  const organiserSeed = isEdit ? event?.created_by : me

  return <Overlay onClose={onClose} busy={saving || confirmDelete} label={isEdit ? 'Sửa sự kiện' : 'Tạo sự kiện'} className="max-h-[94vh] max-w-lg">
    <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-2.5">
      <h3 className="text-[16px] font-semibold text-ink">{isEdit ? 'Sửa sự kiện' : 'Tạo sự kiện'}</h3>
      <Button variant="ghost" size="sm" square icon="close" aria-label="Đóng" onClick={onClose}/>
    </div>

    <div className="grid flex-1 content-start gap-3 overflow-y-auto px-4 py-3">
      {/* Title + type */}
      <div>
        <input autoFocus value={form.title} onChange={e => set('title', e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
          placeholder="Thêm tiêu đề sự kiện" aria-label="Tiêu đề sự kiện"
          className="w-full border-0 border-b-2 border-line bg-transparent py-1 text-[17px] font-semibold text-ink outline-none! placeholder:font-normal placeholder:text-ink-3 focus:border-primary"/>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {types.map(t => {
            const on = String(form.type_id) === String(t.id)
            return <button key={t.id} type="button" aria-pressed={on} onClick={() => pickType(t, on)}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-[12.5px] font-medium text-ink-2 transition"
              style={on ? { background: withAlpha(t.color, 0.14), borderColor: t.color, color: t.color } : { borderColor: 'var(--color-line-2)' }}>
              <span className="size-2 rounded-full" style={{ background: t.color }}/>{t.name}
            </button>
          })}
          {types.length === 0 && <span className="text-xs text-ink-3">Chưa có loại lịch — thêm ở Cài đặt lịch</span>}
        </div>
      </div>

      {/* Day + time */}
      <Row icon="clock" top={false}>
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" aria-label="Ngày" value={form.sd} onChange={e => setForm(f => ({ ...f, sd: e.target.value, ed: e.target.value }))} className={cx(control, 'w-auto!')}/>
          {!form.all_day && <input type="time" aria-label="Giờ" value={form.st} onChange={e => set('st', e.target.value)} className={cx(control, 'w-auto!')}/>}
          <Select aria-label="Lặp lại" value={repeat?.freq || ''} onChange={e => {
            const v = e.target.value as Recurrence['freq'] | ''
            setRepeat(v ? { freq: v, days: v === 'days' ? (repeat?.days?.length ? repeat.days : [day.getDay()]) : undefined, until: repeat?.until ?? null } : null)
          }}>
            {!checkin && <option value="">Không lặp lại</option>}
            <option value="daily">Hằng ngày</option>
            <option value="weekly">Hằng tuần vào {WEEKDAYS_LONG[day.getDay()].toLowerCase()}</option>
            <option value="monthly">Hằng tháng vào ngày {day.getDate()}</option>
            {!checkin && <option value="days">Theo thứ trong tuần…</option>}
          </Select>
        </div>
      </Row>
      {repeat && <div className="-mt-1 grid gap-2 pl-[30px]">
        {repeat.freq === 'days' && <div role="group" aria-label="Lặp vào các thứ" className="flex flex-wrap gap-1">
          {[1, 2, 3, 4, 5, 6, 0].map(x => {
            const on = !!repeat.days?.includes(x)
            return <button key={x} type="button" aria-pressed={on} aria-label={WEEKDAYS_LONG[x]} onClick={() => setRepeat(r => r && ({ ...r, days: on ? (r.days || []).filter(y => y !== x) : [...(r.days || []), x] }))}
              className={cx('grid size-8 cursor-pointer place-items-center rounded-full border text-[12px] font-semibold transition-colors', on ? 'border-primary bg-primary text-white' : 'border-line-2 bg-surface text-ink-2 hover:text-ink')}>{WEEKDAYS[x]}</button>
          })}
        </div>}
        <label className="inline-flex flex-wrap items-center gap-2 text-[13px] text-ink-2">Kết thúc
          <Select aria-label="Kết thúc lặp" value={repeat.until ? 'on' : ''} onChange={e => setRepeat(r => r && ({ ...r, until: e.target.value ? (r.until || form.sd) : null }))}>
            <option value="">Không bao giờ</option>
            <option value="on">Vào ngày</option>
          </Select>
          {repeat.until && <input type="date" aria-label="Ngày kết thúc lặp" min={form.sd} value={repeat.until} onChange={e => setRepeat(r => r && ({ ...r, until: e.target.value || null }))} className={cx(control, 'w-auto!')}/>}
        </label>
      </div>}
      {checkin && repeat && <Row app="progress" top={false}>
        <span className="text-[13px] text-ink-2">Mỗi lần kèm <b className="font-semibold text-ink">{KIND[checkinKind(repeat.freq) ?? 'week'].title.toLowerCase()}</b> của người tham dự</span>
      </Row>}

      {/* Attendees */}
      <Row icon="users">
        <div className="min-w-0 flex-1">
          <div className="relative" ref={peopleBox} onKeyDown={e => { if (e.key === 'Escape' && peopleOpen) { e.stopPropagation(); setPeopleOpen(false) } }}>
            <label className="relative block">
              <input ref={peopleInput} className={cx(control, 'pr-9')} placeholder="Chọn người tham dự (bấm để xem danh sách, gõ để lọc)" aria-label="Thêm người tham dự" role="combobox" aria-expanded={peopleOpen}
                value={q} onFocus={() => setPeopleOpen(true)} onClick={() => setPeopleOpen(true)} onChange={e => { setQ(e.target.value); setPeopleOpen(true) }}/>
              <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-ink-3"><AppIcon name="selector" size={14}/></span>
            </label>
            {peopleOpen && <div role="listbox" aria-label="Người tham dự" className="absolute top-full right-0 left-0 z-20 mt-1 max-h-72 overflow-auto overscroll-contain rounded-xl border border-line bg-surface shadow-pop">
              {suggestions.length === 0 && <p className="m-0 px-3 py-2.5 text-sm text-ink-3">{people.length ? 'Không còn ai phù hợp' : 'Đang tải danh sách…'}</p>}
              {suggestions.map(p => <button key={p.id} type="button" role="option" aria-selected={false} onClick={() => { setAttendees(a => [...a, { id: p.id, full_name: p.full_name, avatar: p.avatar }]); setQ(''); peopleInput.current?.focus() }}
                className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left hover:bg-surface-2">
                <PersonAvatar name={p.full_name} seed={p.id} avatar={p.avatar} size={26}/>
                <span className="min-w-0"><span className="block truncate text-sm text-ink">{p.full_name}</span>
                  <span className="block truncate text-xs text-ink-3">{[p.position, p.department_name].filter(Boolean).join(' · ')}</span></span>
              </button>)}
            </div>}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line bg-surface-2 pr-2 pl-1 text-xs text-ink">
              <PersonAvatar name={organiserName} seed={organiserSeed} size={20}/> {organiser}
              <span className="text-warning" title="Người tổ chức"><CalIcon name="crown" size={11} filled/></span>
            </span>
            {attendees.map(a => <span key={a.id} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-primary-transparent pr-1.5 pl-1 text-xs text-ink">
              <PersonAvatar name={a.full_name} seed={a.id} avatar={a.avatar} size={20}/> {a.full_name}
              <button type="button" onClick={() => setAttendees(l => l.filter(x => x.id !== a.id))} className="cursor-pointer text-ink-3 hover:text-danger" aria-label={`Bỏ ${a.full_name}`}><AppIcon name="close" size={11}/></button>
            </span>)}
          </div>
        </div>
      </Row>

      {/* Room */}
      <Row icon="mapPin" top={false}>
        <div role="group" aria-label="Phòng họp" className="flex flex-wrap gap-1.5">
          {[...ROOMS, ...(form.location && !(ROOMS as readonly string[]).includes(form.location) ? [form.location] : [])].map(v => {
            const on = form.location === v
            return <button key={v} type="button" aria-pressed={on} onClick={() => set('location', on ? '' : v)}
              className={cx('inline-flex h-8 cursor-pointer items-center rounded-full border px-3 text-[13px] font-medium transition-colors', on ? 'border-primary bg-primary-transparent text-primary' : 'border-line-2 bg-surface text-ink-2 hover:text-ink')}>{v}</button>
          })}
        </div>
      </Row>

      {/* Description (plain text: the app has no rich-text editor) */}
      <Row icon="text">
        <textarea rows={2} className={cx(control, 'h-auto min-h-[60px] py-2 leading-relaxed')} placeholder="Nội dung, chương trình, ghi chú…" aria-label="Nội dung" value={form.description} onChange={e => set('description', e.target.value)}/>
      </Row>

      {/* Attachments */}
      <Row app="paperclip">
        <div className="grid min-w-0 flex-1 gap-2">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon="upload" onClick={() => fileRef.current?.click()}>Tải tệp lên</Button>
            <Button size="sm" icon="documents" aria-expanded={showDocs} onClick={() => { setShowDocs(v => !v); setShowLink(false) }}>Từ Tài liệu</Button>
            <Button size="sm" aria-expanded={showLink} onClick={() => { setShowLink(v => !v); setShowDocs(false) }}><CalIcon name="link" size={15}/>Thêm link</Button>
            <input ref={fileRef} type="file" multiple className="hidden" onChange={e => { pickFiles(e.target.files); e.target.value = '' }}/>
          </div>

          {showDocs && <div className="grid gap-1.5 rounded-xl border border-line p-2">
            <label className="relative block">
              <input autoFocus className={cx(control, 'h-8 pr-8 text-[13px]')} placeholder="Tìm tài liệu theo tiêu đề…" aria-label="Tìm tài liệu" value={docQ} onChange={e => setDocQ(e.target.value)}/>
              <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-ink-3"><AppIcon name="search" size={13}/></span>
            </label>
            <div className="max-h-40 overflow-y-auto">
              {allDocs === null ? <p className="px-2 py-1.5 text-xs text-ink-3">Đang tải…</p>
                : docs.length === 0 ? <p className="px-2 py-1.5 text-xs text-ink-3">Không có tài liệu phù hợp</p>
                : docs.map(d => <button key={d.uuid} type="button" className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[13px] text-ink hover:bg-surface-2"
                  onClick={() => { if (!staged.some(s => s.kind === 'doc' && s.document_id === d.uuid) && !existing.some(x => x.document_id === d.uuid)) setStaged(s => [...s, { kind: 'doc', document_id: d.uuid, title: d.title }]); setShowDocs(false) }}>
                  <span className="text-primary"><CalIcon name="file" size={14}/></span><span className="truncate">{d.title || '(Không tiêu đề)'}</span>
                </button>)}
            </div>
            <p className="px-1 text-[11px] text-ink-3">Người tham dự cần có quyền xem tài liệu (chia sẻ ở trang Tài liệu).</p>
          </div>}
          {showLink && <div className="flex gap-2">
            <input autoFocus className={cx(control, 'h-8 text-[13px]')} placeholder="https://…" aria-label="Link đính kèm" value={linkUrl} onChange={e => setLinkUrl(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addLink() } }}/>
            <Button size="sm" variant="primary" onClick={addLink}>Thêm</Button>
          </div>}

          {(existing.length > 0 || staged.length > 0 || files.length > 0) && <ul className="grid gap-1">
            {existing.map(a => <li key={`e${a.id}`} className="flex items-center gap-2 rounded-lg bg-surface-2 px-2.5 py-1.5 text-sm">
              <AttachmentIcon kind={a.kind}/><span className="flex-1 truncate text-ink">{a.title}</span><span className="text-xs text-ink-3">{fmtSize(a.size)}</span>
              <button type="button" onClick={() => { setExisting(l => l.filter(x => x.id !== a.id)); setRemovedIds(r => [...r, a.id]) }} className={removeBtn} aria-label={`Gỡ ${a.title}`}><AppIcon name="close" size={13}/></button>
            </li>)}
            {staged.map((a, i) => <li key={`s${i}`} className="flex items-center gap-2 rounded-lg bg-primary-transparent px-2.5 py-1.5 text-sm">
              <AttachmentIcon kind={a.kind}/><span className="flex-1 truncate text-ink">{a.title || (a.kind === 'link' ? a.url : '')}</span>{newTag}
              <button type="button" onClick={() => setStaged(l => l.filter((_, x) => x !== i))} className={removeBtn} aria-label={`Gỡ ${a.title}`}><AppIcon name="close" size={13}/></button>
            </li>)}
            {files.map((f, i) => <li key={`f${i}`} className="flex items-center gap-2 rounded-lg bg-primary-transparent px-2.5 py-1.5 text-sm">
              <AttachmentIcon kind="file"/><span className="flex-1 truncate text-ink">{f.name}</span><span className="text-xs text-ink-3">{fmtSize(f.size)}</span>{newTag}
              <button type="button" onClick={() => setFiles(l => l.filter((_, x) => x !== i))} className={removeBtn} aria-label={`Gỡ ${f.name}`}><AppIcon name="close" size={13}/></button>
            </li>)}
          </ul>}
        </div>
      </Row>

      {/* Reminder */}
      <Row app="bell" top={false}>
        <Select aria-label="Nhắc lịch" value={String(form.reminder_minutes)} onChange={e => set('reminder_minutes', Number(e.target.value))}>
          {REMINDER_OPTIONS.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
        </Select>
              </Row>
    </div>

    <div className="flex shrink-0 items-center gap-2 border-t border-line bg-surface-2 px-4 py-2.5">
      <span className="size-2.5 rounded-full" style={{ background: color }}/>
      {isEdit && event?.can_edit ? <Button variant="ghost" size="sm" icon="trash" className="text-danger! hover:enabled:bg-danger-transparent!" onClick={() => setConfirmDelete(true)}>Xoá</Button> : null}
      <div className="ml-auto flex gap-2">
        <Button disabled={saving} onClick={onClose}>Huỷ</Button>
        <Button variant="primary" busy={saving} onClick={() => void submit()}>{saving ? 'Đang lưu…' : isEdit ? 'Lưu' : 'Tạo sự kiện'}</Button>
      </div>
    </div>
    {confirmDelete && <ConfirmDialog title="Xoá sự kiện?" message="Xoá sự kiện này? Người tham dự sẽ nhận thông báo huỷ." confirmLabel="Xoá sự kiện" busy={deleting} onConfirm={() => void remove()} onCancel={() => setConfirmDelete(false)}/>}
  </Overlay>
}
