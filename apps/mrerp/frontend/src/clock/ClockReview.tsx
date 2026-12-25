// ADR-0154: "Duyệt chấm công" — copy of work.mrecom.vn pages/AttendanceReview.jsx. HR / CEO: Hôm nay, Cần duyệt,
// Tất cả chấm công, Nhân sự & thiết bị, Thiết lập & nhật ký. Leader: only "Hôm nay" of their Teams, read-only.
import { useCallback, useEffect, useState } from 'react'
import { Combobox } from '../ui/combobox'
import { Button, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText } from '../taskboard/api'
import { INP, useConfirm } from '../taskboard/shared'
import { type AuditRow, type ClockConfig, type ClockDevice, type ClockPerson, type ReviewItem, type TodayData, type TodayPerson, HALF, clockApi } from './api'
import { ClockMonth } from './ClockMonth'
import { FixInbox, fixApi } from './ClockFix'
import { WifiOnlySheet, wifiOnlyLive } from './ClockWifiOnly'
import { ClockNetworks } from './ClockNetworks'
import { ClockHours, ClockModeCards } from './ClockSetup'
import { DeviceList } from './ClockDevices'

const hm = (t: string | null | undefined) => { if (!t) return 0; const [h, m] = String(t).slice(0, 5).split(':').map(Number); return h * 60 + m }
const vnToday = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)
const vnTime = (t: string) => { try { return new Date(t).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) } catch { return t } }
const DEV: Record<string, [string, string]> = {
  ok: ['Face ID / vân tay ✓', 'bg-emerald-50 text-emerald-700'], nokey: ['Chưa tạo khoá', 'bg-amber-50 text-amber-700'],
  none: ['Chưa đăng ký máy', 'bg-gray-100 text-gray-500'], pending: ['Máy mới chờ duyệt', 'bg-sky-50 text-sky-700'],
}
const STATUS: Record<string, [string, string]> = {
  ok: ['Đã ghi nhận', 'bg-emerald-50 text-emerald-700'], review: ['Cần duyệt', 'bg-amber-50 text-amber-700'],
  approved: ['Đã duyệt', 'bg-sky-50 text-sky-700'], rejected: ['Bị từ chối', 'bg-red-50 text-red-700'],
}
const Pill = ({ c, children }: { c: string; children: React.ReactNode }) => <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', c)}>{children}</span>

type Row = TodayPerson & { tin: string | null; tout: string | null; devKey: string; st: [string, string, string]; hours: string; late: boolean }
function shapeToday(p: TodayPerson, d: TodayData): Row {
  const okEv = p.events.filter(e => e.status !== 'rejected')
  const evIn = okEv.find(e => e.type === 'in')?.local_time, evOut = [...okEv].reverse().find(e => e.type === 'out')?.local_time
  const tin = p.day?.check_in || evIn?.slice(0, 5) || null, tout = p.day?.check_out || evOut?.slice(0, 5) || null
  const devKey = p.pending_device ? 'pending' : !p.device ? 'none' : p.device.has_passkey ? 'ok' : 'nokey'
  const isToday = d.date === d.today
  // same rule as Lịch sử and Bảng công: vào ca + cho phép muộn; in after 12:00 (or a morning leave) = morning off, measured
  // from vào ca chiều; out before vào ca chiều (or an afternoon leave) = afternoon off, measured to 12:00
  const amEnd = hm(d.am_end ?? '12:00'), pmStart = hm(d.pm_start ?? '13:30'), half = p.leave?.half_day_period
  const amOff = half === 'am' || (!!tin && hm(tin) >= amEnd), pmOff = half === 'pm' || (!!tout && hm(tout) <= pmStart)
  const lateAt = (amOff ? pmStart : hm(d.work_start)) + (d.late_grace ?? 3), earlyAt = pmOff ? amEnd : hm(d.work_end)
  let st: [string, string, string]
  if (p.leave && !tin) st = ['leave', `Nghỉ phép${p.leave.half_day_period ? ' nửa ngày' : ''}`, 'bg-violet-50 text-violet-700']
  else if (!tin) st = d.date > d.today ? ['future', '—', 'bg-gray-100 text-gray-500'] : isToday ? ['absent', devKey === 'none' ? 'Chưa vào · chưa có máy' : 'Chưa vào', 'bg-red-50 text-red-700'] : ['absent', 'Vắng', 'bg-red-50 text-red-700']
  else if (tout && hm(tout) < earlyAt) st = ['early', `Về sớm ${earlyAt - hm(tout)} phút`, 'bg-amber-50 text-amber-700']
  else if (hm(tin) > lateAt) st = ['late', `Muộn ${hm(tin) - lateAt} phút`, 'bg-amber-50 text-amber-700']
  else st = tout ? ['ok', amOff || pmOff ? (amOff && pmOff ? 'Không đủ giờ' : 'Nửa công') : 'Đủ công', 'bg-emerald-50 text-emerald-700'] : isToday ? ['ok', 'Đang làm', 'bg-emerald-50 text-emerald-700'] : ['missed', 'Quên chấm ra', 'bg-amber-50 text-amber-700']
  if (st[0] === 'late' && !tout && !isToday) st = ['missed', `Muộn ${hm(tin) - lateAt} phút · quên chấm ra`, 'bg-amber-50 text-amber-700']
  const end = tout ? hm(tout) : isToday ? hm(d.now) : null
  const hours = tin && end != null ? `${tout ? '' : '~'}${Math.max(0, (end - hm(tin)) / 60).toFixed(1).replace('.', ',')}h` : '—'
  return { ...p, tin, tout, devKey, st, hours, late: !!tin && hm(tin) > lateAt }
}

function TodayTab({ canReview }: { canReview: boolean }) {
  const [date, setDate] = useState(vnToday())
  const [data, setData] = useState<TodayData | null>(null), [q, setQ] = useState(''), [dept, setDept] = useState(''), [filt, setFilt] = useState('all'), [sel, setSel] = useState<string | null>(null)
  const [monthOf, setMonthOf] = useState<string | null>(null)
  const [confirm, confirmUi] = useConfirm()
  const load = useCallback(() => clockApi.today(date).then(setData).catch(e => { toast(errorText(e, 'Không tải được'), 'danger'); setData(null) }), [date])
  useEffect(() => { setData(null); load() }, [load])
  useEffect(() => { const t = setInterval(load, 60000); return () => clearInterval(t) }, [load])
  if (!data) return <p className="px-4 py-6 text-sm text-ink-3">Đang tải…</p>
  const rows = data.people.map(p => shapeToday(p, data))
  const KP: [string, string, string, (p: Row) => boolean][] = [['all', 'Tất cả', 'bg-gray-400', () => true], ['in', 'Đã vào', 'bg-emerald-500', p => !!p.tin], ['absent', 'Chưa vào', 'bg-red-500', p => p.st[0] === 'absent'],
    ['late', 'Đi muộn', 'bg-amber-500', p => p.late], ['leave', 'Nghỉ phép', 'bg-violet-500', p => p.st[0] === 'leave'], ['dev', 'Máy chưa sẵn sàng', 'bg-sky-500', p => p.devKey !== 'ok']]
  const depts = [...new Set(rows.map(p => p.department_name).filter(Boolean) as string[])].sort()
  const f = KP.find(k => k[0] === filt)![3], qq = q.trim().toLowerCase()
  const list = rows.filter(p => f(p) && (!dept || p.department_name === dept) && (!qq || `${p.full_name} ${p.employee_code}`.toLowerCase().includes(qq)))
  const cur = rows.find(p => p.id === sel)
  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok); load() } catch (e) { toast(errorText(e, 'Không thực hiện được'), 'danger') } }
  const decide = (id: number, status: 'approved' | 'blocked') => act(() => clockApi.decideDevice(id, status), status === 'approved' ? 'Đã duyệt máy mới' : 'Đã từ chối máy mới')
  const reset = async (p: Row) => { if (await confirm(`Xoá thiết bị đã đăng ký của ${p.full_name}? Người này phải đăng ký lại máy và tạo khoá.`, { danger: true, confirmLabel: 'Đặt lại' })) act(() => clockApi.resetDevices(p.id), 'Đã đặt lại thiết bị') }
  const mode = (p: Row) => act(() => clockApi.setMode(p.id, p.work_mode === 'remote' ? 'office' : 'remote'), 'Đã đổi hình thức làm việc')
  return (
    <div>
      {confirmUi}
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} className={cx(INP, 'w-auto!')} />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm tên hoặc mã nhân viên" className={cx(INP, 'max-w-xs min-w-[160px] flex-1')} />
        <Combobox
          aria-label="Team"
          placeholder="Tất cả Team"
          display={dept || ''}
          wrapperClassName="w-44 max-sm:w-full"
          value={dept || 'all'}
          groups={[{
            label: 'Team',
            options: [
              { value: 'all', label: 'Tất cả Team' },
              ...depts.map(d => ({ value: d, label: d })),
            ],
          }]}
          onValueChange={val => setDept(val === 'all' || !val ? '' : val)}
        />
        <span className="ml-auto hidden text-xs text-ink-3 md:inline">Cập nhật {data.now} · ca {data.work_start}–{data.work_end}</span>
      </div>
      <div className="grid grid-cols-3 border-b border-line md:grid-cols-6">
        {KP.map(([k, l, c, fn]) => (
          <button key={k} type="button" onClick={() => setFilt(k)} className={cx('cursor-pointer border-0 border-t-[3px] border-r border-b border-solid border-r-line border-b-line bg-transparent px-3 py-2.5 text-left md:border-b-0', filt === k ? 'border-t-primary bg-primary-transparent/40' : 'border-t-transparent')}>
            <div className="text-xl leading-tight font-bold text-ink">{rows.filter(fn).length}</div>
            <div className="flex items-center gap-1.5 text-xs text-ink-3"><span className={cx('size-2 rounded-full', c)} />{l}</div></button>
        ))}
      </div>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-sm">
          <thead className="bg-surface-2"><tr className="text-left text-xs text-ink-3">{['Nhân viên', 'Team', 'Thiết bị', 'Vào', 'Ra', 'Giờ làm', 'Trạng thái'].map(h => <th key={h} className="px-3 py-2.5 font-semibold whitespace-nowrap">{h}</th>)}</tr></thead>
          <tbody>
            {list.length ? list.map(p => (
              <tr key={p.id} onClick={() => setSel(p.id)} className={cx('cursor-pointer border-t border-line', sel === p.id ? 'bg-primary-transparent' : 'hover:bg-surface-2')}>
                <td className="px-3 py-2.5"><div className="font-semibold whitespace-nowrap text-ink">{p.full_name}</div><div className="text-xs text-ink-3">{p.employee_code}{p.work_mode === 'remote' ? ` · Remote${HALF[p.remote_half ?? 'all']}` : ''}</div></td>
                <td className="px-3 py-2.5 text-ink-2">{p.department_name || '—'}</td>
                <td className="px-3 py-2.5"><Pill c={DEV[p.devKey][1]}>{DEV[p.devKey][0]}</Pill>{p.device?.label && <div className="mt-0.5 text-xs text-ink-3">{p.device.label}</div>}</td>
                <td className={cx('px-3 py-2.5 font-semibold tabular-nums', p.late ? 'text-amber-700' : 'text-ink')}>{p.tin || <span className="text-gray-300">—</span>}</td>
                <td className="px-3 py-2.5 font-semibold text-ink tabular-nums">{p.tout || <span className="text-gray-300">—</span>}</td>
                <td className="px-3 py-2.5 whitespace-nowrap">{p.hours}</td>
                <td className="px-3 py-2.5"><Pill c={p.st[2]}>{p.st[1]}</Pill></td>
              </tr>)) : <tr><td colSpan={7} className="px-4 py-8 text-center text-ink-3">Không có ai.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="divide-y divide-line md:hidden">
        {list.length ? list.map(p => (
          <button key={p.id} type="button" onClick={() => setSel(p.id)} className="w-full cursor-pointer border-0 bg-transparent px-4 py-3 text-left">
            <div className="flex items-start gap-2"><div className="flex-1"><div className="font-semibold text-ink">{p.full_name}</div><div className="text-xs text-ink-3">{p.employee_code} · {p.department_name || '—'}</div></div><Pill c={p.st[2]}>{p.st[1]}</Pill></div>
            <div className="mt-1.5 text-sm">Vào <b className={cx('tabular-nums', p.late ? 'text-amber-700' : 'text-ink')}>{p.tin || '—'}</b> · Ra <b className="text-ink tabular-nums">{p.tout || '—'}</b> · {p.hours}</div>
            <div className="mt-1 flex items-center gap-1.5"><Pill c={DEV[p.devKey][1]}>{DEV[p.devKey][0]}</Pill><span className="text-xs text-ink-3">{p.device?.label || ''}</span></div>
          </button>)) : <p className="px-4 py-8 text-center text-ink-3">Không có ai.</p>}
      </div>
      {cur && <div className="fixed inset-0 z-50 flex items-end bg-black/40 md:items-stretch md:justify-end" onClick={() => setSel(null)}>
        <div className="max-h-[80vh] w-full overflow-auto rounded-t-2xl bg-surface shadow-xl md:h-full md:max-h-none md:w-[380px] md:rounded-none" onClick={e => e.stopPropagation()}>
          <div className="divide-y divide-line text-sm">
            <div className="px-4 py-3"><div className="flex items-start gap-2"><div className="flex-1"><p className="m-0 font-semibold text-ink">{cur.full_name}</p>
              <p className="m-0 text-xs text-ink-3">{cur.employee_code} · {cur.department_name || '—'} · {cur.work_mode === 'remote' ? `Remote${HALF[cur.remote_half ?? 'all']}` : 'Văn phòng'}</p></div>
              <button type="button" onClick={() => setSel(null)} className="cursor-pointer border-0 bg-transparent px-1 text-lg leading-none text-ink-3" aria-label="Đóng">×</button></div>
              <div className="mt-2 flex items-center"><Pill c={cur.st[2]}>{cur.st[1]}</Pill>{cur.day?.source === 'excel' ? <span className="ml-2 text-xs text-ink-3">Theo file Excel HR</span> : null}
                <Button size="sm" icon="calendar" className="ml-auto" onClick={() => setMonthOf(cur.id)}>Xem tháng</Button></div></div>
            <div className="px-4 py-3"><p className="m-0 mb-1 font-semibold text-ink">Các lần bấm {data.date === data.today ? 'hôm nay' : data.date.split('-').reverse().join('/')}</p>
              {cur.events.length ? cur.events.map(e => (
                <div key={e.id} className={cx('flex gap-3 py-1.5', e.status === 'rejected' && 'line-through opacity-50')}><b className="w-8 text-ink">{e.type === 'in' ? 'Vào' : 'Ra'}</b>
                  <div><span className="font-semibold text-ink tabular-nums">{e.local_time}</span>
                    <p className="m-0 text-xs text-ink-3">{e.device_label || '—'} · {e.work_mode === 'remote' ? 'Remote' : 'wifi công ty ✓'}{e.webauthn ? ' · Face ID / vân tay ✓' : ''}{e.status === 'review' ? ' · chờ duyệt' : ''}</p></div></div>
              )) : <p className="m-0 text-ink-3">Chưa bấm lần nào.</p>}
              {cur.day && cur.day.source !== 'phone' && <p className="m-0 mt-1 text-xs text-ink-3">Công ngày: vào {cur.day.check_in || '—'} · ra {cur.day.check_out || '—'} (file Excel HR)</p>}</div>
            <div className="px-4 py-3"><p className="m-0 mb-2 font-semibold text-ink">Thiết bị</p>
              <div className="grid grid-cols-[96px_1fr] gap-x-2 gap-y-1.5"><span className="text-ink-3">Trạng thái</span><span><Pill c={DEV[cur.devKey][1]}>{DEV[cur.devKey][0]}</Pill></span>
                <span className="text-ink-3">Máy</span><b className="font-medium text-ink">{cur.device?.label || 'Chưa đăng ký'}</b>
                {cur.device && <><span className="text-ink-3">Đăng ký</span><span>{vnTime(cur.device.first_seen)}</span></>}
                {cur.pending_device && <><span className="text-ink-3">Máy mới</span><span>{cur.pending_device.label}{cur.pending_device.reason ? ` · ${cur.pending_device.reason}` : ''}</span></>}</div>
              {canReview && <div className="mt-3 flex flex-wrap gap-1.5">
                {cur.pending_device && <><Button size="sm" variant="primary" onClick={() => decide(cur.pending_device!.id, 'approved')}>Duyệt máy mới</Button><Button size="sm" onClick={() => decide(cur.pending_device!.id, 'blocked')}>Từ chối</Button></>}
                {(cur.device || cur.pending_device) && <Button size="sm" className="text-danger" onClick={() => reset(cur)}>Đặt lại thiết bị</Button>}
                <Button size="sm" onClick={() => mode(cur)}>{cur.work_mode === 'remote' ? 'Chuyển Văn phòng' : 'Chuyển Remote'}</Button></div>}</div>
          </div>
        </div></div>}
      {monthOf && <div className="fixed inset-0 z-[60] flex items-end bg-black/40 md:items-center md:justify-center" onClick={() => setMonthOf(null)}>
        <div className="max-h-[92vh] w-full overflow-auto rounded-t-2xl bg-surface-2 p-3 shadow-xl md:max-w-lg md:rounded-2xl" onClick={e => e.stopPropagation()}>
          <div className="mb-1 flex justify-end"><button type="button" onClick={() => setMonthOf(null)} className="cursor-pointer border-0 bg-transparent px-1 text-lg leading-none text-ink-3" aria-label="Đóng">×</button></div>
          <ClockMonth employeeId={monthOf} />
        </div></div>}
    </div>
  )
}

function Photo({ url, label = 'Xem ảnh' }: { url: string; label?: string }) {
  const [src, setSrc] = useState<string | null>(null), [open, setOpen] = useState(false)
  const show = async () => {
    setOpen(true)
    if (src) return
    try {
      const r = await fetch(url, { credentials: 'include' })
      if (!r.ok) throw new Error('Không có ảnh (có thể đã quá 90 ngày)')
      setSrc(URL.createObjectURL(await r.blob()))
    } catch (e) { toast(errorText(e, 'Không có ảnh'), 'danger'); setOpen(false) }
  }
  return <>
    <button type="button" onClick={show} className="cursor-pointer border-0 bg-transparent p-0 text-xs text-primary">{label}</button>
    {open && src && <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4" onClick={() => setOpen(false)}><img src={src} alt="Ảnh chấm công" className="max-h-[85vh] max-w-full rounded-lg" /></div>}
  </>
}

function EventTable({ items, flagText, onReview }: { items: ReviewItem[] | null; flagText: Record<string, string>; onReview: (e: ReviewItem, d: 'approve' | 'reject') => void }) {
  if (!items) return <p className="px-4 py-6 text-sm text-ink-3">Đang tải…</p>
  if (!items.length) return <p className="px-4 py-6 text-sm text-ink-3">Không có dữ liệu.</p>
  return (
    <div className="divide-y divide-line">
      {items.map(e => (
        <div key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
          <div className="min-w-[170px]"><b className="text-ink">{e.full_name}</b><span className="text-ink-3"> · {e.employee_code}</span><br />
            <span className="text-xs text-ink-3">{e.local_date.split('-').reverse().join('/')} · {e.type === 'in' ? 'Vào' : 'Ra'} <b className="text-ink tabular-nums">{e.local_time}</b> · {e.work_mode === 'remote' ? 'Remote' : 'Văn phòng'}</span></div>
          <div className="flex flex-1 flex-wrap gap-1">{e.flags.filter(f => f !== 'remote').map(f => <span key={f} className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] text-amber-700">{flagText[f] || f}</span>)}
            <span className="w-full text-[11px] text-ink-3">{e.device_label || ''} · IP {e.ip || '—'}</span></div>
          {e.has_photo && <Photo url={clockApi.photoUrl(e.id)} />}
          <Pill c={STATUS[e.status]?.[1] ?? ''}>{STATUS[e.status]?.[0]}</Pill>
          {e.review_note && <span className="basis-full text-xs text-ink-3">Ghi chú: {e.review_note}</span>}
          {e.status === 'review' && <span className="ml-auto flex gap-2">
            <Button size="sm" icon="check" onClick={() => onReview(e, 'approve')}>Duyệt</Button>
            <Button size="sm" icon="close" className="text-danger" onClick={() => onReview(e, 'reject')}>Từ chối</Button></span>}
        </div>
      ))}
    </div>
  )
}

const auditText = (a: AuditRow) => (a.action === 'wifi_only_on' ? `Cho chấm bằng wifi${a.new_json?.until ? ` đến ${a.new_json.until.split('-').reverse().join('/')}` : ''}` : a.action === 'wifi_only_off' ? 'Tắt chấm bằng wifi' : a.action)

export function ClockReview({ canReview }: { canReview: boolean }) {
  const [tab, setTab] = useState('today')
  const [flagText, setFlagText] = useState<Record<string, string>>({})
  const [all, setAll] = useState<ReviewItem[] | null>(null), [from, setFrom] = useState(new Date(Date.now() - 6 * 86400000 + 7 * 3600000).toISOString().slice(0, 10)), [to, setTo] = useState(vnToday())
  const [people, setPeople] = useState<ClockPerson[] | null>(null), [devices, setDevices] = useState<ClockDevice[] | null>(null)
  const [cfg, setCfg] = useState<ClockConfig | null>(null), [audit, setAudit] = useState<AuditRow[] | null>(null), [chain, setChain] = useState<{ ok: boolean; events: number; first_broken_event: number | null } | null>(null)
  const [pendingDev, setPendingDev] = useState(0), [pendingFix, setPendingFix] = useState(0)
  const [devOf, setDevOf] = useState<ClockPerson | null>(null), [wifiOf, setWifiOf] = useState<ClockPerson | null>(null)
  const [rejecting, setRejecting] = useState<ReviewItem | null>(null), [note, setNote] = useState('')

  // "Cần duyệt" tab removed (user 17/12/2026); unusual punches still show and can be decided in "Tất cả chấm công"
  const loadAll = useCallback(() => clockApi.review({ status: 'all', date_from: from, date_to: to }).then(r => { setAll(r.items); setFlagText(r.flag_text) }).catch(() => setAll([])), [from, to])
  const loadPeople = () => { clockApi.people().then(setPeople).catch(() => setPeople([])); clockApi.devices().then(setDevices).catch(() => setDevices([])) }
  const refreshPending = useCallback(() => { if (canReview) { clockApi.devices('pending').then(d => setPendingDev(d.length)).catch(() => {}); fixApi.list('pending').then(r => setPendingFix(r.length)).catch(() => {}) } }, [canReview])
  useEffect(() => { refreshPending() }, [refreshPending])
  useEffect(() => { if (tab === 'all') loadAll() }, [tab, loadAll])
  useEffect(() => { if (tab === 'people') loadPeople() }, [tab])
  useEffect(() => { if (tab === 'setup') { if (!people) clockApi.people().then(setPeople).catch(() => {}); clockApi.config().then(setCfg).catch(() => {}); clockApi.audit().then(setAudit).catch(() => setAudit([])) } }, [tab])

  const decide = async (e: ReviewItem, decision: 'approve' | 'reject', why = '') => {
    try { await clockApi.decide(e.id, decision, why); toast(decision === 'approve' ? 'Đã duyệt' : 'Đã từ chối'); if (tab === 'all') loadAll() }
    catch (er) { toast(errorText(er, 'Không thực hiện được'), 'danger') }
  }
  const review = (e: ReviewItem, decision: 'approve' | 'reject') => { if (decision === 'reject') { setRejecting(e); setNote('') } else decide(e, 'approve') }
  const decideDevice = async (d: ClockDevice, status: 'approved' | 'blocked') => { try { await clockApi.decideDevice(d.id, status); toast(status === 'approved' ? 'Đã duyệt thiết bị' : 'Đã từ chối thiết bị'); loadPeople(); refreshPending() } catch (e) { toast(errorText(e, 'Không thực hiện được'), 'danger') } }
  const [confirm, confirmUi] = useConfirm()
  const resetDev = async (p: ClockPerson) => { if (!await confirm(`Xoá thiết bị đã đăng ký của ${p.full_name}?`, { danger: true, confirmLabel: 'Đặt lại' })) return; try { await clockApi.resetDevices(p.id); toast('Đã đặt lại'); loadPeople() } catch (e) { toast(errorText(e, 'Lỗi'), 'danger') } }

  const tabs: [string, string][] = canReview
    ? [['today', 'Hôm nay'], ['all', 'Tất cả chấm công'], ['fix', `Giải trình${pendingFix ? ` (${pendingFix})` : ''}`], ['people', `Nhân sự & thiết bị${pendingDev ? ` (${pendingDev})` : ''}`], ['setup', 'Thiết lập & nhật ký']]
    : [['today', 'Hôm nay']]
  return (
    <div className="tw mx-auto max-w-6xl space-y-4 p-4">
      {confirmUi}
      {wifiOf && <WifiOnlySheet person={wifiOf} onClose={() => setWifiOf(null)} onSaved={() => { setWifiOf(null); loadPeople() }} />}
      {devOf && <DeviceList person={devOf} onClose={() => setDevOf(null)} onChanged={() => { loadPeople(); refreshPending() }} />}
      <h1 className="m-0 text-xl font-bold text-ink">Quản lý chấm công</h1>
      {tabs.length > 1 && <div className="flex flex-wrap gap-1">{tabs.map(([k, l]) => <button key={k} type="button" onClick={() => setTab(k)} className={cx('cursor-pointer rounded-lg border-0 px-3 py-1.5 text-sm font-medium', tab === k ? 'bg-primary-transparent text-primary' : 'bg-transparent text-ink-2 hover:bg-surface-2')}>{l}</button>)}</div>}

      <div className="overflow-hidden rounded-card border border-line bg-surface">
        {tab === 'today' && <TodayTab canReview={canReview} />}
        {tab === 'fix' && <FixInbox onCount={setPendingFix} />}
        {tab === 'all' && <>
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
            <input type="date" className={cx(INP, 'w-auto!')} value={from} max={to} onChange={e => setFrom(e.target.value)} /><span className="text-ink-3">–</span>
            <input type="date" className={cx(INP, 'w-auto!')} value={to} min={from} onChange={e => setTo(e.target.value)} />
            <span className="text-xs text-ink-3">{all ? `${all.length} lần chấm` : ''}</span></div>
          <EventTable items={all} flagText={flagText} onReview={review} /></>}
        {tab === 'people' && (!people ? <p className="px-4 py-6 text-sm text-ink-3">Đang tải…</p> : (
          <div className="overflow-x-auto">
            {devices?.some(d => d.status === 'pending') && (
              <div className="space-y-1.5 border-b border-line bg-amber-50/60 px-4 py-3">
                <p className="m-0 mb-1 text-sm font-semibold text-amber-800">Thiết bị chờ duyệt</p>
                {devices.filter(d => d.status === 'pending').map(d => (
                  <div key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <div className="min-w-[180px]"><b className="text-ink">{d.full_name}</b> <span className="text-xs text-ink-3">{d.employee_code}</span><br />
                      <span className="text-xs text-ink-3">{d.current_label ? `Đổi từ ${d.current_label} sang ${d.label}` : `Đăng ký ${d.label}`} · {vnTime(d.first_seen)}{d.has_passkey ? ' · đã có khoá' : ' · chưa tạo khoá'}</span>
                      {d.reason && <span className="block text-xs text-ink">Lý do: {d.reason}</span>}
                      {d.twin && <span className="block text-xs font-medium text-danger">Máy giống máy của {d.twin}</span>}</div>
                    {d.has_photo && <Photo url={clockApi.devicePhotoUrl(d.id)} label="Xem selfie đăng ký" />}
                    <span className="ml-auto flex gap-2"><Button size="sm" icon="check" onClick={() => decideDevice(d, 'approved')}>Duyệt{d.current_label ? ' (thay máy cũ)' : ''}</Button><Button size="sm" icon="close" className="text-danger" onClick={() => decideDevice(d, 'blocked')}>Từ chối</Button></span></div>))}
              </div>)}
            <table className="w-full border-collapse text-sm"><thead className="text-xs text-ink-3"><tr className="border-b border-line"><th className="px-4 py-2 text-left font-medium">Nhân viên</th><th className="px-2 text-left font-medium">Team</th><th className="px-2 font-medium">Thiết bị</th><th /></tr></thead>
              <tbody>{people.map(p => (
                <tr key={p.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-2"><b className="text-ink">{p.full_name}</b> <span className="text-xs text-ink-3">{p.employee_code}</span></td><td className="px-2 text-ink-3">{p.department_name || '—'}</td>
                  <td className="px-2 text-center">{p.devices || p.devices_pending
                    ? <button type="button" onClick={() => setDevOf(p)} className="cursor-pointer rounded-md border-0 bg-transparent px-2 py-0.5 font-medium text-primary underline-offset-2 hover:bg-primary/5 hover:underline">{p.devices}{p.devices_pending ? <span className="text-amber-700"> (+{p.devices_pending} chờ duyệt)</span> : ''}</button>
                    : <span className="text-ink-3">0</span>}</td>
                  <td className="space-x-3 px-2 text-right"><button type="button" onClick={() => setWifiOf(p)} title={p.wifi_only ? p.wifi_only_reason ?? undefined : undefined} className={cx('cursor-pointer border-0 bg-transparent text-xs underline', wifiOnlyLive(p) ? 'font-medium text-amber-700' : 'text-primary')}>{wifiOnlyLive(p) ? `Chỉ cần wifi${p.wifi_only_until ? ` đến ${p.wifi_only_until.split('-').reverse().slice(0, 2).join('/')}` : ''}` : 'Cho chấm bằng wifi'}</button><button type="button" onClick={() => resetDev(p)} className="cursor-pointer border-0 bg-transparent text-xs text-primary underline">Đặt lại thiết bị</button></td></tr>))}</tbody></table></div>))}
        {tab === 'setup' && (
          <div className="grid gap-8 p-4">
            {cfg && <div className="grid max-w-2xl" style={{ rowGap: 28 }}>
              <ClockModeCards cfg={cfg} onChange={setCfg} />
              <ClockHours cfg={cfg} onChange={setCfg} />
              <ClockNetworks />
            </div>}
            <div className="space-y-2">
              <div className="flex items-center gap-3"><p className="m-0 text-sm font-semibold text-ink">Kiểm tra toàn vẹn dữ liệu</p>
                <Button size="sm" onClick={() => clockApi.verifyChain().then(setChain).catch(e => toast(errorText(e), 'danger'))}>Kiểm tra ngay</Button></div>
              {chain && <p className={cx('m-0 text-sm', chain.ok ? 'text-success' : 'text-danger')}>{chain.ok ? `Toàn vẹn: ${chain.events} lần chấm không bị sửa.` : `Dữ liệu bị thay đổi ở lần chấm số ${chain.first_broken_event}.`}</p>}
            </div>
            <div><p className="m-0 mb-2 text-sm font-semibold text-ink">Nhật ký</p>
              {!audit ? <p className="text-sm text-ink-3">Đang tải…</p> : !audit.length ? <p className="text-sm text-ink-3">Chưa có.</p> : (
                <div className="divide-y divide-line rounded-lg border border-line text-sm">{audit.map(a => (
                  <div key={a.id} className="px-3 py-2"><b className="text-ink">{a.by_name}</b> <span className="text-ink-3">· {auditText(a)}{a.full_name ? ` · ${a.full_name}` : ''}{a.date ? ` · ${a.date}` : ''} · {a.at}</span>{a.reason ? <span className="block text-xs text-ink-3">Lý do: {a.reason}</span> : null}</div>))}</div>)}
            </div>
          </div>
        )}
      </div>

      {rejecting && <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4" onMouseDown={e => { if (e.target === e.currentTarget) setRejecting(null) }}>
        <div role="dialog" aria-modal="true" className="w-full max-w-sm space-y-3 rounded-xl bg-surface p-4 shadow-pop">
          <p className="m-0 font-semibold text-ink">Từ chối lần chấm của {rejecting.full_name}</p>
          <input autoFocus className={INP} value={note} onChange={e => setNote(e.target.value)} placeholder="Lý do (nhân sự sẽ nhận được)" />
          <div className="flex justify-end gap-2"><Button onClick={() => setRejecting(null)}>Huỷ</Button>
            <Button variant="danger" disabled={!note.trim()} onClick={() => { const r = rejecting; setRejecting(null); decide(r, 'reject', note.trim()) }}>Từ chối</Button></div>
        </div></div>}
    </div>
  )
}
