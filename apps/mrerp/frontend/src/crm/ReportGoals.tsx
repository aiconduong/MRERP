import { useContext, useEffect, useMemo, useState, type ComponentProps, type KeyboardEvent } from 'react'
import { request } from '../api'
import { CRMAdsLedger } from './CRMAdsLedger'
import { money, sheetMoney } from './crm-api'
import { rankSales } from './sales-ranking'
import { ReportView } from './report-view'
import { ReportEmpty, kit, toneChip } from './report-ui'
import { cx } from '../ui/tw'

/**
 * User 16/12/2026: "ở báo cáo chi phí cho 2 nút mục tiêu tuần, tháng để nhân sự nắm được đã hoàn thành bao nhiêu/thời gian
 * đó" (mockup 20-giao-dien · Hướng 12). One row per person: done so far against the target of the week or the month,
 * where they should be today, where they will end at this pace and how much a day they still need.
 *  - Month target: set by the Team's Leader/CEO; until then a suggestion — the Team target (month box beside the report)
 *    shared by each person's part of the Team's sales, or without a Team target their own pace + 10 %.
 *  - Week target ("cả A+B"): the month target spread over the week's days, unless the Leader set one for that week.
 * Sales are the report's own numbers (shown at 90 %, ADR-0075); nothing here changes a total, a rank or a reward.
 */
type Props = ComponentProps<typeof CRMAdsLedger> & { mode: 'week' | 'month' }
type Cell = { key?: string; date?: string; value?: number | string | null; ad_cost?: number | string | null }
type Person = Cell & { key: string; name?: string; employee_code?: string; employee_uuid?: string | null }
type Stored = { target: string; version: number }
type Targets = { month: string; days: number; weeks: string[]; team_target: string | null; can_edit: boolean; results: { employee_uuid: string; month: Stored | null; weeks: ({ start: string } & Stored)[] }[] }
type Status = 'Kịp' | 'Sát' | 'Chậm'
const statusTone: Record<Status, 'g' | 'w' | 'b'> = { Kịp: 'g', Sát: 'w', Chậm: 'b' }
const barTone: Record<Status, string> = { Kịp: 'bg-success', Sát: 'bg-warning', Chậm: 'bg-danger' }
const num = (v: unknown) => v == null || v === '' || !Number.isFinite(Number(v)) ? 0 : Number(v)
const dayLabel = (iso: string) => `${iso.slice(8)}/${iso.slice(5, 7)}`
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const short = (v: number) => v >= 1e9 ? `${(v / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} tỷ` : v >= 1e6 ? `${(v / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr` : Math.round(v).toLocaleString('vi-VN')

function Gauge({ part, should, projected, label }: { part: number; should: number; projected: number; label: string }) {
  const R = 80, cx0 = 100, cy0 = 96, cap = 1.2
  const at = (f: number) => { const a = Math.PI * (1 - Math.min(cap, Math.max(0, f)) / cap); return [cx0 + R * Math.cos(a), cy0 - R * Math.sin(a)] as const }
  const arc = (f: number) => { const [x, y] = at(f); return `M ${cx0 - R} ${cy0} A ${R} ${R} 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)}` }
  const [tx, ty] = at(1), [sx, sy] = at(should), [px, py] = at(projected)
  return <svg viewBox="0 0 200 112" className="block h-[124px] w-[220px] flex-none max-[760px]:w-[190px]" role="img" aria-label={`Team đạt ${Math.round(part * 100)}% ${label}`}>
    <path d={arc(cap)} fill="none" stroke="var(--color-surface-2)" strokeWidth={16} strokeLinecap="round"/>
    <path d={arc(projected)} fill="none" stroke="var(--color-primary)" strokeOpacity={.22} strokeWidth={16} strokeLinecap="round"/>
    {part > 0 && <path d={arc(part)} fill="none" stroke="var(--color-primary)" strokeWidth={16} strokeLinecap="round"/>}
    <line x1={cx0 + (tx - cx0) * .78} y1={cy0 + (ty - cy0) * .78} x2={cx0 + (tx - cx0) * 1.14} y2={cy0 + (ty - cy0) * 1.14} stroke="var(--color-ink)" strokeWidth={2}/>
    <circle cx={sx} cy={sy} r={4} fill="var(--color-surface)" stroke="var(--color-ink-2)" strokeWidth={2}/>
    <circle cx={px} cy={py} r={2.5} fill="var(--color-primary)"/>
    <text x={cx0} y={cy0 - 18} textAnchor="middle" className="fill-ink text-[26px] font-semibold tabular-nums">{Math.round(part * 100)}%</text>
    <text x={cx0} y={cy0 + 2} textAnchor="middle" className="fill-ink-3 text-[10px]">{label}</text>
  </svg>
}

export function ReportGoals({ report, context, from, sort = 'revenue', mode }: Props) {
  const link = useContext(ReportView)
  const sheet = ['sheet', 'facebook_sheet'].includes(report.source || '')
  const text = (v: number) => (sheet ? sheetMoney(String(Math.round(v))) : money(String(Math.round(v)))).replace(/\s*₫$/, '')
  const month = (from ?? '').slice(0, 7)
  const team = link.team ?? ''
  const [targets, setTargets] = useState<Targets | null>(null)
  const [failed, setFailed] = useState('')
  const [editing, setEditing] = useState<{ key: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [onlySlow, setOnlySlow] = useState(false)
  const [order, setOrder] = useState<'gap' | 'value'>('gap')
  const today = new Date().toLocaleDateString('sv-SE')
  const [week, setWeek] = useState<string>('')

  useEffect(() => {
    if (!team || !/^\d{4}-\d{2}$/.test(month)) { setTargets(null); return }
    let live = true
    setFailed('')
    request<Targets>(`/api/v1/crm/reports/person-targets/?${new URLSearchParams({ team, month })}`)
      .then(r => { if (live) setTargets(r) }).catch(e => { if (live) setFailed(e instanceof Error ? e.message : 'Chưa tải được mục tiêu.') })
    return () => { live = false }
  }, [team, month])

  const model = useMemo(() => {
    const monthDays = targets?.days ?? new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()
    const first = `${month}-01`, last = `${month}-${String(monthDays).padStart(2, '0')}`
    const starts = targets?.weeks ?? []
    const current = starts.filter(s => s <= today).at(-1) ?? starts[0] ?? first
    const wStart = mode === 'week' ? (week && starts.includes(week) ? week : current) : first
    const nextStart = starts.find(s => s > wStart)
    const wEnd = mode === 'week' ? (nextStart ? addDays(nextStart, -1) : last) : last
    const periodDays = Math.round((Date.parse(wEnd) - Date.parse(wStart)) / 86400000) + 1
    const elapsed = today < wStart ? 0 : today > wEnd ? periodDays : Math.round((Date.parse(today) - Date.parse(wStart)) / 86400000) + 1
    const byDay = new Map((report.groups.employee_date ?? []).map(row => [`${(row as Cell).key}/${(row as Cell).date}`, row as Cell]))
    const people = rankSales((report.groups.employee_uuid ?? []) as Person[], report.groups.employee_date, sort, sheet)
      // Targets belong to a person on ERP: rows with no ERP person ("Chưa nhận diện", Sheet names) have none.
      .filter(p => !!p.employee_uuid && p.key !== 'unassigned' && !p.key.endsWith('/unknown'))
    const teamMonthSales = people.reduce((t, p) => t + num(p.value), 0)
    const stored = new Map((targets?.results ?? []).map(r => [r.employee_uuid, r]))
    const teamTarget = targets?.team_target ? Number(targets.team_target) : null
    const monthElapsed = today < first ? 0 : today > last ? monthDays : Number(today.slice(8))
    const list = people.map(p => {
      const uuid = sheet ? p.key.split('/').at(-1)! : p.key
      const ref = context.employees.find(e => e.uuid === uuid)
      const own = stored.get(uuid)
      const monthSales = num(p.value)
      const suggested = teamTarget != null
        ? (teamMonthSales > 0 ? teamTarget * monthSales / teamMonthSales : teamTarget / Math.max(1, people.length))
        : Math.max(1e6, Math.round(monthSales / Math.max(1, monthElapsed) * monthDays * 1.1 / 1e6) * 1e6)
      const monthTarget = own?.month ? Number(own.month.target) : Math.round(suggested / 1e5) * 1e5
      const weekRow = own?.weeks.find(w => w.start === wStart)
      const target = mode === 'month' ? monthTarget : weekRow ? Number(weekRow.target) : Math.round(monthTarget * periodDays / monthDays / 1e5) * 1e5
      const source: 'leader' | 'spread' | 'suggested' = mode === 'month' ? (own?.month ? 'leader' : 'suggested') : weekRow ? 'leader' : own?.month ? 'spread' : 'suggested'
      let value = 0
      for (let d = wStart; d <= wEnd; d = addDays(d, 1)) value += num(byDay.get(`${p.key}/${d}`)?.value)
      const projected = elapsed ? value / elapsed * periodDays : 0
      const ratio = target > 0 ? projected / target : 1
      const status: Status = elapsed === 0 ? 'Kịp' : ratio >= 1 ? 'Kịp' : ratio >= .9 ? 'Sát' : 'Chậm'
      const need = Math.max(0, target - value) / Math.max(1, periodDays - elapsed)
      return { key: p.key, uuid, name: p.name || ref?.name || 'Nhân sự', code: p.employee_code || ref?.code || '', value, target, projected, status, need, source, version: mode === 'month' ? own?.month?.version ?? 0 : weekRow?.version ?? 0, gap: ratio }
    })
    return { list, starts, wStart, wEnd, periodDays, elapsed }
  }, [report, sort, sheet, context, targets, month, mode, week, today])

  const { list, starts, wStart, wEnd, periodDays, elapsed } = model
  const share = periodDays ? elapsed / periodDays : 0
  const visible = list.filter(x => !onlySlow || x.status === 'Chậm').sort((a, b) => order === 'gap' ? a.gap - b.gap : b.value - a.value)
  const sum = (k: 'target' | 'value' | 'projected') => list.reduce((t, x) => t + x[k], 0)
  const teamTarget = sum('target'), teamValue = sum('value'), teamProjected = sum('projected')
  const counts = { Kịp: list.filter(x => x.status === 'Kịp').length, Sát: list.filter(x => x.status === 'Sát').length, Chậm: list.filter(x => x.status === 'Chậm').length }
  const canEdit = !!targets?.can_edit
  const period = mode === 'week' ? `Tuần ${dayLabel(wStart)}–${dayLabel(wEnd)}` : `Tháng ${month.slice(5)}/${month.slice(0, 4)}`

  async function save(uuid: string, raw: string | null, version: number) {
    const value = raw === null ? null : raw.replace(/\D/g, '')
    if (value !== null && !value) { setEditing(null); return }
    setBusy(true); setFailed('')
    try {
      setTargets(await request<Targets>('/api/v1/crm/reports/person-targets/', { method: 'PUT', body: JSON.stringify({ team, month, employee_uuid: uuid, period: mode, start: wStart, target: value, version }) }))
      setEditing(null)
    } catch (e) { setFailed(e instanceof Error ? e.message : 'Chưa lưu được mục tiêu.') } finally { setBusy(false) }
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>, uuid: string, version: number) => { if (e.key === 'Enter') void save(uuid, editing?.text ?? '', version); if (e.key === 'Escape') setEditing(null) }

  if (!team) return <div {...kit} className="tw flex flex-1 border-t border-line bg-canvas p-3"><ReportEmpty title="Chọn một Team để xem mục tiêu"><p>Mục tiêu đặt theo từng Team.</p></ReportEmpty></div>
  return <div {...kit} className="ro-goals tw flex min-h-0 min-w-0 flex-1 flex-col overflow-auto border-t border-line bg-canvas p-3 [scrollbar-width:thin] [&>*]:shrink-0" data-view={`goals-${mode}`}>
    <section className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-card border border-line bg-surface px-5 py-4 shadow-card max-[760px]:justify-center max-[760px]:px-3">
      <Gauge part={teamTarget ? teamValue / teamTarget : 0} should={share} projected={teamTarget ? teamProjected / teamTarget : 0} label={mode === 'week' ? 'mục tiêu tuần' : 'mục tiêu tháng'}/>
      <dl className="m-0 grid grid-cols-2 gap-x-8 gap-y-2.5 max-[760px]:w-full max-[760px]:gap-x-4">
        <div><dt className="text-[11.5px] text-ink-3">Đã đạt · {period}</dt><dd className="m-0 text-[17px] font-semibold text-ink tabular-nums">{text(teamValue)}</dd></div>
        <div><dt className="text-[11.5px] text-ink-3">Mục tiêu Team</dt><dd className="m-0 text-[17px] font-semibold text-ink tabular-nums">{text(teamTarget)}</dd></div>
        <div><dt className="text-[11.5px] text-ink-3">Dự kiến cuối {mode === 'week' ? 'tuần' : 'tháng'}</dt><dd className="m-0 text-[14px] font-semibold text-(--color-primary-ink,var(--color-primary)) tabular-nums">{text(teamProjected)}</dd></div>
        <div><dt className="text-[11.5px] text-ink-3">Đã qua</dt><dd className="m-0 text-[14px] font-semibold text-ink tabular-nums">{elapsed}/{periodDays} ngày</dd></div>
      </dl>
      <div className="ml-auto flex gap-2 max-[760px]:ml-0">
        {(['Kịp', 'Sát', 'Chậm'] as const).map(s => <span key={s} className={cx('grid min-w-[70px] justify-items-center rounded-lg px-3 py-2', toneChip[statusTone[s]])}><b className="text-[20px] leading-none font-semibold tabular-nums">{counts[s]}</b><span className="mt-1 text-[11.5px]">{s}</span></span>)}
      </div>
    </section>

    <div className="my-3 flex flex-wrap items-center gap-2">
      {mode === 'week' && starts.length > 0 && <span className="inline-flex max-w-full overflow-x-auto rounded-full border border-line-2 bg-surface p-0.5 text-[12px] [scrollbar-width:none]" role="group" aria-label="Chọn tuần">
        {starts.map((s, i) => { const end = starts[i + 1] ? addDays(starts[i + 1], -1) : `${month}-${String(targets?.days ?? 31).padStart(2, '0')}`
          return <button key={s} type="button" aria-pressed={s === wStart} onClick={() => setWeek(s)} className={cx('h-7 flex-none cursor-pointer rounded-full px-3 whitespace-nowrap tabular-nums', s === wStart ? 'bg-ink text-surface' : 'text-ink-2 hover:text-ink')}>{dayLabel(s)}–{dayLabel(end)}</button> })}
      </span>}
      <button type="button" aria-pressed={onlySlow} onClick={() => setOnlySlow(v => !v)} className={cx('inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium', onlySlow ? 'border-danger bg-danger-transparent text-danger' : 'border-line-2 bg-surface text-ink-2 hover:text-ink')}><i className="size-1.5 rounded-full bg-danger"/>Chỉ người chậm</button>
      <span className="inline-flex rounded-full border border-line-2 bg-surface p-0.5 text-[12px]">
        {([['gap', 'Chậm trước'], ['value', 'Doanh số']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={order === k} onClick={() => setOrder(k)} className={cx('h-7 cursor-pointer rounded-full px-3', order === k ? 'bg-ink text-surface' : 'text-ink-2')}>{l}</button>)}
      </span>
      <span className="ml-auto flex flex-wrap items-center gap-3 text-[11.5px] text-ink-3 max-[760px]:ml-0">
        <span className="inline-flex items-center gap-1"><i className="inline-block h-2 w-4 rounded-sm bg-primary"/>Đã đạt</span>
        <span className="inline-flex items-center gap-1"><i className="inline-block h-2 w-4 rounded-sm bg-primary/25"/>Dự kiến</span>
        <span className="inline-flex items-center gap-1"><i className="inline-block h-3 w-0.5 bg-ink"/>Nên đạt hôm nay</span>
      </span>
    </div>
    {failed && <p className="mb-3 rounded-card border border-danger/30 bg-danger-transparent px-3 py-2 text-[12.5px] text-danger" role="alert">{failed}</p>}

    {!list.length ? <ReportEmpty title="Chưa có dữ liệu bán hàng phù hợp"><p>Kiểm tra bộ lọc hoặc nhập và xác nhận đơn, chi phí.</p></ReportEmpty> : <ol className="m-0 grid list-none gap-2 p-0">
      {/* The bar measures against the target (or what was reached when above it): bar length reads as % done. */}
      {visible.map(x => { const scale = Math.max(x.target, x.value, 1) * 1.04, edit = editing?.key === x.key, pct = x.target ? Math.round(x.value / x.target * 100) : 0
        return <li key={x.key} className="grid grid-cols-[210px_minmax(0,1fr)_210px] items-center gap-4 rounded-card border border-line bg-surface px-4 py-3 shadow-card max-[900px]:grid-cols-1 max-[900px]:gap-2">
          <span className="grid min-w-0 gap-0.5">{link.openable.has(x.uuid) ? <a className="truncate text-[13.5px] font-semibold text-ink hover:text-primary hover:underline" href={link.href(x.uuid)} onClick={e => link.open(e, x.uuid)}>{x.name}</a> : <b className="truncate text-[13.5px] font-semibold text-ink">{x.name}</b>}<span className="font-mono text-[11.5px] text-ink-3">{x.code}</span></span>
          <div className="grid gap-1.5">
            <div className="relative h-3.5 rounded-full bg-surface-2" role="img" aria-label={`Đạt ${pct}% mục tiêu`}>
              <i className="absolute inset-y-0 left-0 rounded-full bg-primary/25" style={{ width: `${Math.min(100, x.projected / scale * 100)}%` }}/>
              <i className={cx('absolute inset-y-0 left-0 rounded-full', barTone[x.status])} style={{ width: `${Math.min(100, x.value / scale * 100)}%` }}/>
              <i className="absolute -top-1 -bottom-1 w-0.5 bg-ink" style={{ left: `${Math.min(100, x.target * share / scale * 100)}%` }} title={`Nên đạt hôm nay: ${text(x.target * share)}`}/>
              <i className="absolute -top-1.5 -bottom-1.5 w-[3px] rounded-full bg-ink-3" style={{ left: `calc(${x.target / scale * 100}% - 1.5px)` }} title={`Mục tiêu ${text(x.target)}`}/>
            </div>
            <div className="flex flex-wrap justify-between gap-x-3 text-[11.5px] text-ink-3 tabular-nums">
              <span><b className="font-semibold text-ink">{text(x.value)}</b> · {pct}%</span>
              <span>Dự kiến {short(x.projected)}</span>
              <span>{x.value >= x.target ? 'Đã đủ mục tiêu' : `Cần ${short(x.need)}/ngày`}</span>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2 max-[900px]:justify-between">
            {edit && editing ? <input autoFocus inputMode="numeric" aria-label={`Mục tiêu của ${x.name}`} value={editing.text} disabled={busy} onChange={e => setEditing({ key: x.key, text: e.target.value })} onBlur={() => void save(x.uuid, editing.text, x.version)} onKeyDown={e => onKey(e, x.uuid, x.version)}
                className="h-8 w-[140px] rounded-ctl border border-primary bg-surface px-2 text-right text-[12.5px] tabular-nums outline-none max-[760px]:text-[16px]"/>
              : <button type="button" disabled={!canEdit || busy} onClick={() => setEditing({ key: x.key, text: String(Math.round(x.target)) })} title={canEdit ? 'Sửa mục tiêu' : undefined} className="group/e inline-flex items-center gap-1.5 rounded-ctl px-1.5 py-1 text-right enabled:cursor-pointer enabled:hover:bg-surface-2 disabled:cursor-default">
                <span className="grid leading-tight"><span className="text-[10.5px] text-ink-3">{x.source === 'leader' ? 'Mục tiêu' : x.source === 'spread' ? 'Chia từ tháng' : 'Mục tiêu gợi ý'}</span><b className="text-[12.5px] font-semibold text-ink tabular-nums">{text(x.target)}</b></span>
                {canEdit && <svg viewBox="0 0 24 24" className="size-3.5 text-ink-3 group-hover/e:text-primary" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/></svg>}
              </button>}
            {canEdit && x.source === 'leader' && !edit && <button type="button" disabled={busy} onClick={() => void save(x.uuid, null, x.version)} className="cursor-pointer text-[11px] text-ink-3 hover:text-primary hover:underline" title={mode === 'week' ? 'Bỏ mục tiêu tuần, dùng phần chia từ tháng' : 'Bỏ mục tiêu, dùng mục tiêu gợi ý'}>Bỏ</button>}
            <span className={cx('inline-flex h-6 min-w-[52px] items-center justify-center rounded-full px-2 text-[11.5px] font-semibold', toneChip[statusTone[x.status]])}>{x.status}</span>
          </div>
        </li> })}
    </ol>}
    {list.length > 0 && visible.length === 0 && <p className="m-0 rounded-card border border-dashed border-line-2 bg-surface px-4 py-8 text-center text-[12.5px] text-ink-3">Không ai chậm.</p>}
  </div>
}
