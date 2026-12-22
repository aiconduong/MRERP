// ADR-0154 (bổ sung 16/12/2026): "Lịch sử" — one person's month like Lark: real totals (công, muộn, sớm, quên, phép), "Xin nghỉ",
// a calendar with each day's in / out, and the punches of a picked day. Own month for everyone; HR / CEO anyone, Leader own Team.
import { type ReactNode, useCallback, useEffect, useState } from 'react'
import { toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText } from '../taskboard/api'
import { type MonthData, type MonthDay, type MonthDayStatus, HALF, clockApi } from './api'

const vnMonth = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7)
const shift = (m: string, by: number) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + by, 1)).toISOString().slice(0, 7) }
const WD = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
const WD_LONG = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']
/** Calendar tint (user, 16/12): red = nghỉ or no check-in/out on a past working day; amber = muộn / về sớm. */
const RED = new Set(['missing_in', 'missing_out', 'leave']), AMBER = new Set(['late', 'early', 'late_early'])
export function dayTone(d: { status: string; weekday: number; date: string; off?: string | null; early_excused?: boolean; leave?: { pending: boolean } | null }, today: string): 'red' | 'amber' | 'blue' | null {
  if (RED.has(d.status) || (d.status === 'none' && d.weekday !== 0 && d.date < today)) return 'red'
  if (d.off && (d.off === 'both' || !d.leave || d.leave.pending)) return 'red' // half a day off without leave
  if (d.early_excused) return 'blue' // left early with an approved "Xin về sớm": nothing is cut (17/12)
  return AMBER.has(d.status) ? 'amber' : null
}
const num = (n: number) => n.toLocaleString('vi-VN')
const TONE = { red: 'bg-red-100', amber: 'bg-amber-100', blue: 'bg-sky-100' } as const

export const CARD = 'rounded-2xl bg-surface shadow-[0_1px_3px_rgb(15_23_42/0.07)]'
// label, dot colour, chip colours
const LOOK: Record<MonthDayStatus, [string, string, string]> = {
  ok: ['Đủ công', 'bg-emerald-500', 'bg-emerald-50 text-emerald-700'],
  working: ['Đang làm', 'bg-emerald-500', 'bg-emerald-50 text-emerald-700'],
  late: ['Đi muộn', 'bg-amber-500', 'bg-amber-50 text-amber-800'],
  early: ['Về sớm', 'bg-amber-500', 'bg-amber-50 text-amber-800'],
  late_early: ['Muộn, về sớm', 'bg-amber-500', 'bg-amber-50 text-amber-800'],
  missing_in: ['Quên chấm vào', 'bg-red-500', 'bg-red-50 text-red-700'],
  missing_out: ['Quên chấm ra', 'bg-red-500', 'bg-red-50 text-red-700'],
  leave: ['Nghỉ phép', 'bg-violet-500', 'bg-violet-50 text-violet-700'],
  holiday: ['Nghỉ lễ', 'bg-sky-500', 'bg-sky-50 text-sky-700'],
  none: ['Không có dữ liệu', 'bg-line-2', 'bg-surface-2 text-ink-3'],
  future: ['', '', ''],
}
const EV: Record<string, [string, string]> = {
  ok: ['', ''], review: ['Chờ duyệt', 'text-amber-700'], approved: ['Đã duyệt', 'text-sky-700'], rejected: ['Bị từ chối', 'text-red-700'],
}

const PERMIT = { ok: 'bg-emerald-50 text-emerald-700', no: 'bg-red-50 text-red-700' }
function DayDetail({ d, extra }: { d: MonthDay; extra?: ReactNode }) {
  const [, m, day] = d.date.split('-')
  const late = d.status === 'late' || d.status === 'late_early', early = (d.status === 'early' || d.status === 'late_early') && !d.early_excused
  const cells: [string, string | null, string][] = [
    ['Vào', d.check_in, d.late_minutes ? `muộn ${d.late_minutes} phút` : ''],
    ['Ra', d.check_out, d.early_minutes ? `sớm ${d.early_minutes} phút` : ''],
    ['Giờ làm', d.hours ? `${Number(d.hours).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}h` : null, ''],
  ]
  return (
    <section className={cx(CARD, 'p-4')}>
      <div className="flex items-center gap-2">
        <h3 className="m-0 text-[15px] font-semibold text-ink">{WD_LONG[d.weekday]}, {day}/{m}</h3>
        {d.status !== 'future' && (d.absent_np
          ? <span className={cx('rounded-full px-2 py-0.5 text-xs font-semibold', PERMIT.no)}>Nghỉ không phép</span>
          : <span className={cx('rounded-full px-2 py-0.5 text-xs font-medium', LOOK[d.status][2])}>{d.status === 'ok' && d.off ? (d.off === 'both' ? 'Không tính công' : 'Nửa công') : d.status === 'holiday' && d.holiday_credit ? `Nghỉ lễ · ${num(d.holiday_credit)} công` : LOOK[d.status][0]}</span>)}
        {late && <span className={cx('rounded-full px-2 py-0.5 text-xs font-semibold', d.late_ok ? PERMIT.ok : PERMIT.no)}>Muộn {d.late_ok ? 'có phép' : 'không phép'}</span>}
        {early && <span className={cx('rounded-full px-2 py-0.5 text-xs font-semibold', PERMIT.no)}>Sớm không phép</span>}
        {d.remote && <span className="rounded-full bg-teal-50 px-2 py-0.5 text-xs font-semibold text-teal-800">Remote{HALF[d.remote_half ?? 'all']}</span>}
        {d.early_excused && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800">Về sớm có phép</span>}
        {d.source === 'excel' && <span className="ml-auto text-xs text-ink-3">Excel</span>}
      </div>
      <div className="mt-3 grid grid-cols-3">
        {cells.map(([l, v, note]) => (
          <div key={l}>
            <div className="text-xs text-ink-3">{l}</div>
            <div className={cx('text-lg font-semibold tabular-nums', v ? 'text-ink' : 'text-ink-3')}>{v || '--:--'}</div>
            {note && <div className="text-xs text-amber-700">{note}</div>}
          </div>
        ))}
      </div>
      {d.off && d.off !== 'both' && !(d.leave && !d.leave.pending) && <p className="m-0 mt-2 text-sm text-red-700">Nghỉ buổi {d.off === 'am' ? 'sáng' : 'chiều'} · không phép</p>}
      {(d.leave || d.holiday) && <p className="m-0 mt-2 text-sm text-ink-2">{d.leave && d.holiday ? `${d.holiday} · trừ ${num(d.leave.days)} ngày phép` : d.leave ? `Nghỉ phép${d.leave.half_day_period ? (d.leave.half_day_period === 'am' ? ' buổi sáng' : ' buổi chiều') : ''}${d.leave.pending ? ' · chờ duyệt' : ''}` : d.holiday}</p>}
      {d.events.length > 0 && (
        <ul className="m-0 mt-3 list-none space-y-1.5 border-t border-line p-0 pt-3">
          {d.events.map(e => (
            <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 text-sm">
              <span className="w-6 text-ink-3">{e.type === 'in' ? 'Vào' : 'Ra'}</span>
              <span className={cx('tabular-nums', e.status === 'rejected' ? 'text-ink-3 line-through' : 'text-ink')}>{e.local_time}</span>
              {EV[e.status]?.[0] && <span className={cx('ml-auto text-xs', EV[e.status][1])}>{EV[e.status][0]}</span>}
              {e.review_note && e.status === 'rejected' && <span className="basis-full pl-9 text-xs text-ink-3">{e.review_note}</span>}
            </li>
          ))}
        </ul>
      )}
      {extra}
    </section>
  )
}

function Big({ label, value, of, note, noteClass = 'text-ink-3' }: { label: string; value: number | null; of?: number; note?: string; noteClass?: string }) {
  return (
    <div className="rounded-xl bg-surface-2 px-1 py-2.5">
      <div className="text-2xl font-bold tabular-nums text-ink">{value === null ? '–' : num(value)}{of !== undefined && <span className="text-sm font-medium text-ink-3">/{num(of)}</span>}</div>
      <div className="text-xs text-ink-3">{label}</div>
      {note && <div className={cx('mt-0.5 text-[10.5px] leading-tight', noteClass)}>{note}</div>}
    </div>
  )
}

/** `dayExtra`: what to show under a picked day (own month: "Giải trình quên chấm", ClockFix). */
export function ClockMonth({ employeeId, onLeave, dayExtra }: { employeeId?: string; onLeave?: () => void; dayExtra?: (d: MonthDay, reload: () => void) => ReactNode }) {
  const [month, setMonth] = useState(vnMonth())
  const [data, setData] = useState<MonthData | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const load = useCallback(() => clockApi.month(month, employeeId).then(d => { setData(d); setPick(p => p ?? (d.days.some(x => x.date === d.today) ? d.today : null)) }).catch(e => toast(errorText(e, 'Không tải được'), 'danger')), [month, employeeId])
  useEffect(() => { setData(null); load() }, [load])
  const go = (by: number) => { setPick(null); setMonth(shift(month, by)) }
  const s = data?.summary
  const lead = data ? (data.days[0].weekday + 6) % 7 : 0, picked = data?.days.find(d => d.date === pick)
  const nav = 'grid size-9 cursor-pointer place-items-center rounded-full! border-0 bg-transparent text-xl leading-none text-ink-2 hover:bg-surface-2 disabled:cursor-default disabled:opacity-30'
  return (
    <div className="space-y-3">
      <div className="flex items-center">
        <button type="button" aria-label="Tháng trước" onClick={() => go(-1)} className={nav}>‹</button>
        <h2 className="m-0 flex-1 text-center text-base font-semibold text-ink">Tháng {Number(month.slice(5))}/{month.slice(0, 4)}</h2>
        <button type="button" aria-label="Tháng sau" disabled={month >= vnMonth()} onClick={() => go(1)} className={nav}>›</button>
      </div>
      {employeeId && data && <p className="m-0 -mt-1 text-center text-sm text-ink-3">{data.employee.name} · {data.employee.code}</p>}

      {!data || !s ? <p className="py-10 text-center text-sm text-ink-3">Đang tải…</p> : <>
        <section className={cx(CARD, 'p-4')}>
          <div className="grid grid-cols-3 gap-2 text-center">
            <Big label="Công" value={s.workdays} of={s.scheduled} />
            <Big label="Ngày nghỉ" value={s.leave} note={s.leave_pending > 0 ? `+${num(s.leave_pending)} chờ duyệt` : undefined} noteClass="text-violet-700" />
            {s.leave_quota > 0
              ? <Big label="Phép còn lại" value={s.leave_left} note={s.leave_over > 0 ? `${num(s.leave_over)} ngày ngoài phép` : `cộng ${num(s.leave_earned)} · dùng ${num(s.leave_used)}`} noteClass={s.leave_over > 0 ? 'text-red-600' : 'text-ink-3'} />
              : <Big label="Phép còn lại" value={null} note="Chưa có phép" />}
          </div>
          <div className="mt-3 grid grid-cols-5 border-t border-line pt-3 text-center">
            {([['Muộn', s.late, 0], ['Sớm', s.early, 0], ['Quên', s.missing, 0], ['M/S KP', s.np, 1], ['Nghỉ KP', s.off_np, 1]] as const).map(([l, v, kp]) => (
              <div key={l}>
                <div className={cx('text-base font-semibold tabular-nums', v ? (kp ? 'text-red-700' : 'text-amber-700') : 'text-ink')}>{num(v)}</div>
                <div className={cx('text-xs', kp ? 'font-medium text-red-700' : 'text-ink-3')}>{l}</div>
              </div>
            ))}
          </div>
          {s.late_fine != null && <div className="late-fine mt-3 flex items-center justify-between gap-3 border-t border-line pt-3 text-sm">
            <span className="min-w-0"><span className="block text-ink-2">Phạt đi muộn</span>{!!s.late_fine_next && <span className="block text-xs text-ink-3 tabular-nums">Lần muộn tới: {s.late_fine_next.toLocaleString('vi-VN')}đ</span>}</span>
            <strong className={cx('shrink-0 text-base font-semibold tabular-nums', s.late_fine ? 'text-red-700' : 'text-ink')}>{s.late_fine.toLocaleString('vi-VN')}đ</strong>
          </div>}
          {onLeave && !employeeId && (
            <button type="button" onClick={onLeave}
              className="mt-4 flex h-11 w-full cursor-pointer items-center justify-center rounded-xl! border-0 bg-red-600 px-4 text-center text-sm font-semibold text-white active:bg-red-700">Xin nghỉ</button>
          )}
        </section>

        <section className={cx(CARD, 'px-1.5 py-3')}>
          <div className="grid grid-cols-7 pb-1 text-center text-xs text-ink-3">{WD.map(w => <div key={w}>{w}</div>)}</div>
          <div className="grid grid-cols-7 gap-y-0.5">
            {Array.from({ length: lead }, (_, i) => <div key={`b${i}`} />)}
            {data.days.map(d => {
              const future = d.status === 'future', today = d.date === data.today, sel = pick === d.date
              const tone = dayTone(d, data.today)
              return (
                <button key={d.date} type="button" disabled={future} onClick={() => setPick(d.date)} aria-pressed={sel}
                  className={cx('flex min-h-11 cursor-pointer flex-col items-center rounded-xl! border-0 px-0 py-1 disabled:cursor-default', tone ? TONE[tone] : sel ? 'bg-surface-2' : 'bg-transparent', sel && 'ring-2 ring-primary/40 ring-inset', tone === 'red' && !today && 'text-red-700', tone === 'amber' && !today && 'text-amber-800', tone === 'blue' && !today && 'text-sky-800')}>
                  <span className={cx('grid size-6 place-items-center rounded-full text-[13px] tabular-nums', today ? 'bg-primary font-semibold text-white' : future ? 'text-ink-3/60' : tone ? 'font-semibold' : d.weekday === 0 ? 'text-ink-3' : 'text-ink')}>{Number(d.date.slice(8))}</span>
                  {!(d.check_in || d.check_out) && !future && d.status !== 'none' ? <span className={cx('mt-1.5 size-1.5 rounded-full', LOOK[d.status][1])} /> : null}
                </button>
              )
            })}
          </div>
        </section>

        {picked && <DayDetail d={picked} extra={dayExtra?.(picked, load)} />}
      </>}
    </div>
  )
}
