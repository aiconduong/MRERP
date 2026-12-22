import { memo, useContext, useMemo, useState, type ComponentProps, type ReactNode } from 'react'
import { CRMAdsLedger } from './CRMAdsLedger'
import { money, sheetMoney } from './crm-api'
import { cpqcRatio } from './cpqc-ratio'
import { rankSales } from './sales-ranking'
import { ReportView } from './report-view'
import { LeaderBadge } from './LeaderBadge'
import { ReportGoals } from './ReportGoals'
import { isLeader } from './leader'
import { Badge } from '../ui/kit'
import { cx } from '../ui/tw'
import { ReportEmpty, kit, toneBg, toneChip } from './report-ui'
import './report-overview.css'

// "Mới" view of Báo cáo chi phí (user 02/12/2026, mockup output/mockups/ui-v2.html). It reads the same report the
// day-by-day ledger reads and only presents it differently: nothing here changes how a number is calculated.
//  - people (Tổng hợp MKT): one row per person, who needs attention first, with the month so far as small columns;
//  - products (Tổng hợp sản phẩm, a person's screen): a daily chart, then one row per product split by week.
type Props = ComponentProps<typeof CRMAdsLedger>
type Cell = { key?: string; date?: string; count?: number | string | null; value?: number | string | null; ad_cost?: number | string | null }
type Person = Cell & { key: string; name?: string; employee_code?: string; employee_uuid?: string | null }
type Tone = 'g' | 'w' | 'b' | 'n'

const dayMs = 86400000
function dayNumber(value?: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const time = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(time) ? Math.floor(time / dayMs) : null
}
const dayISO = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10)
const dayLabel = (day: number) => `${dayISO(day).slice(8)}/${dayISO(day).slice(5, 7)}`
const num = (v: unknown) => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v)
const plus = (a: number | null, b: number | null) => a == null ? b : b == null ? a : a + b
const fixed = (v: number | null) => v == null ? null : (Math.round(v * 100) / 100).toFixed(2)
const sumOf = (cells: (Cell | undefined)[], key: 'value' | 'ad_cost' | 'count') => cells.reduce<number | null>((total, cell) => plus(total, num(cell?.[key])), null)
const tones: Record<string, Tone> = { blue: 'g', amber: 'w', red: 'b' }
const badgeTone: Record<Tone, string> = { b: 'terminated', w: 'probation', g: 'official', n: 'neutral' }

// Table pieces: header and first column stay put; month columns carry a light primary wash. Each cell gets exactly one
// alignment, one background and one z-index, so no two utilities fight.
type Look = { align?: 'left' | 'right' | 'center'; team?: boolean; month?: boolean; fixed?: boolean; sep?: boolean }
const align = { left: 'text-left', right: 'text-right', center: 'text-center' }
function cell({ align: a = 'right', team, month, fixed, sep }: Look = {}) {
  return cx('h-9 border-b border-line px-2.5 align-middle text-[12.5px] whitespace-nowrap text-ink tabular-nums', align[fixed ? 'left' : a],
    month ? (team ? 'bg-primary-transparent' : 'bg-primary-transparent/60') : team ? 'bg-surface-2' : 'bg-surface group-hover/row:bg-surface-2',
    team || fixed ? 'font-semibold' : 'font-normal', fixed && 'sticky left-0 z-[1] min-w-[150px] border-r', sep && 'border-l')
}
function head({ align: a = 'right', month, fixed, sep }: Look = {}) {
  return cx('sticky top-0 h-9 border-b border-line bg-surface-2 px-2.5 align-middle text-[11px] font-medium whitespace-nowrap', align[fixed ? 'left' : a],
    month ? 'text-primary' : 'text-ink-2', fixed ? 'left-0 z-[3] min-w-[150px] border-r' : 'z-[2]', sep && 'border-l')
}
const empty = <ReportEmpty title="Chưa có dữ liệu bán hàng phù hợp"><p>Kiểm tra bộ lọc hoặc nhập và xác nhận đơn, chi phí.</p></ReportEmpty>
const none = <span className="text-ink-3/70">—</span>

export const ReportOverview = memo(function ReportOverview({ report, context, from, to, sort = 'revenue', groupLabel = 'Nhân sự', onEmployee }: Props) {
  const link = useContext(ReportView)
  const [query, setQuery] = useState('')
  const sheet = ['sheet', 'facebook_sheet'].includes(report.source || '')
  const products = groupLabel === 'Sản phẩm'
  const text = (v: number | string | null | undefined) => v == null ? '—' : (sheet ? sheetMoney(v) : money(v)).replace(/\s*₫$/, '')
  const count = (v: number | string | null | undefined) => num(v) == null ? '—' : Number(v).toLocaleString('vi-VN')
  const model = useMemo(() => {
    const today = Math.floor(Date.now() / dayMs)
    const first = dayNumber(from) ?? today, last = Math.max(first, dayNumber(to) ?? first)
    const days = Array.from({ length: last - first + 1 }, (_, i) => first + i)
    const ranked = rankSales((report.groups.employee_uuid ?? []) as Person[], report.groups.employee_date, sort, sheet)
    const people = products ? [...ranked.filter(r => !r.key.endsWith('/unknown')), ...ranked.filter(r => r.key.endsWith('/unknown'))] : ranked
    const index = new Map((report.groups.employee_date ?? []).map(row => [`${row.key}/${row.date}`, row as Cell]))
    const totals = new Map((report.groups.date ?? []).map(row => [row.key, row as Cell]))
    const totalCells = days.map(day => totals.get(dayISO(day)))
    // The newest day that has any number; later days of the month are still empty.
    let latest = -1
    days.forEach((day, i) => { const cell = totalCells[i]; if (day <= today && cell && (num(cell.value) != null || num(cell.ad_cost) != null)) latest = i })
    const weeks = Array.from({ length: Math.ceil(days.length / 7) }, (_, i) => [i * 7, Math.min(days.length, i * 7 + 7) - 1] as const)
    return { days, people, index, totalCells, latest, weeks }
  }, [report, from, to, sort, sheet, products])
  const { days, people, index, totalCells, latest, weeks } = model

  const chip = (cost: number | string | null | undefined, sales: number | string | null | undefined, small = false) => {
    const r = cpqcRatio({ ad_cost: cost, value: sales })
    return <span className={cx('inline-block rounded text-center font-semibold tabular-nums', small ? 'px-1.5 text-[10.5px]' : 'min-w-[54px] px-1.5 py-px text-[11.5px]', toneChip[r.fallback ? 'n' : tones[r.tone] ?? 'n'])} title={r.level}>{r.fallback && num(cost) == null && num(sales) == null ? '—' : r.text}</span>
  }
  const pair = (cells: (Cell | undefined)[]) => {
    const sales = sumOf(cells, 'value'), cost = sumOf(cells, 'ad_cost')
    return sales == null && cost == null ? none : <span className="inline-grid justify-items-end gap-0.5 leading-tight"><span>{text(fixed(sales))}</span>{chip(fixed(cost), fixed(sales), true)}</span>
  }
  const cellsOf = (key: string) => days.map(day => index.get(`${key}/${dayISO(day)}`))
  const identity = (person: Person) => {
    const ref = context.employees.find(e => e.uuid === (sheet ? person.key.split('/').at(-1) : person.key))
    const owner = person.employee_uuid || ref?.uuid || (sheet ? person.key.split('/').at(-1) : person.key) || ''
    const name = person.name || ref?.name || (person.key === 'unassigned' ? 'Chưa phân công / Chi phí chung' : 'Nhân sự lưu trong lịch sử')
    const code = person.employee_code || ref?.code || ''
    return { owner, name, code }
  }
  function status(person: Person, cells: (Cell | undefined)[]): [Tone, string, number] {
    const active = (cell?: Cell) => !!cell && ((num(cell.value) ?? 0) > 0 || (num(cell.ad_cost) ?? 0) > 0)
    if (latest >= 1 && cells.some(active) && !active(cells[latest]) && !active(cells[latest - 1])) return ['n', 'Ngừng 2 ngày', 1]
    const r = cpqcRatio(person)
    if (r.fallback) return ['n', 'Chưa đủ số', 4]
    return r.tone === 'red' ? ['b', 'Vượt ngưỡng', 0] : r.tone === 'amber' ? ['w', 'Cần xem', 2] : ['g', 'Tốt', 3]
  }
  // One row of cells: the sticky first column keeps its own background so it stays opaque while scrolling.
  const month = (data: Cell, team = false) => { const c = cell({ month: true, team }); return <><td className={c}>{text(data.value)}</td><td className={c}>{text(data.ad_cost)}</td><td className={c}>{chip(data.ad_cost, data.value)}</td><td className={c}>{count(data.count)}</td></> }
  const monthHead = <>{['Doanh số', 'CPQC', '%CPQC', 'Số đơn'].map(label => <th key={label} className={head({ month: true })} scope="col">{label}</th>)}</>
  const small = (children: ReactNode) => <small className="block text-[10.5px] font-normal text-ink-3">{children}</small>
  const isEmpty = !people.length
  const frame = 'flex flex-1 flex-col overflow-hidden border-t border-line bg-surface max-[900px]:h-[60dvh]'
  const scroller = 'relative min-h-0 flex-1 overflow-auto outline-none [scrollbar-width:thin] focus-visible:shadow-ring'

  if (products) {
    const top = (() => { const max = Math.max(1, ...totalCells.map(c => num(c?.value) ?? 0)); const p = Math.pow(10, Math.floor(Math.log10(max))), m = max / p; return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(step => m <= step) ?? 10) * p })()
    const cap = 60, y = (x: number) => Math.min(x, cap) / cap * 100
    const short = (v: number) => v >= 1e9 ? `${(v / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} tỷ` : v >= 1e6 ? `${Math.round(v / 1e6)} tr` : v.toLocaleString('vi-VN')
    const ratioOf = (cell?: Cell) => { const s = num(cell?.value), c = num(cell?.ad_cost); return s && c != null ? c / s * 100 : null }
    const segments: string[][] = []; let run: string[] = []
    totalCells.forEach((cell, i) => { const x = ratioOf(cell); if (x != null) run.push(`${i + .5},${(100 - y(x)).toFixed(2)}`); else { if (run.length > 1) segments.push(run); run = [] } })
    if (run.length > 1) segments.push(run)
    return <div {...kit} className="ro tw flex min-h-0 min-w-0 flex-1 flex-col" data-view="products">
      {!isEmpty && <figure className="m-0 border-t border-line bg-surface px-3 pt-2.5 pb-2" aria-label="Doanh số và %CPQC theo ngày">
        <figcaption className="mb-2.5 flex flex-wrap items-center gap-x-[18px] gap-y-1 text-[11.5px] text-ink-3">
          <b className="text-xs font-semibold text-ink">Theo ngày</b>
          <span className="inline-flex items-center gap-1.5"><i className="inline-block size-2.5 rounded-sm bg-primary/25"/>Doanh số (cột)</span>
          <span className="inline-flex items-center gap-1.5"><i className="inline-block size-2 rounded-full bg-ink-3"/>%CPQC (chấm)</span>
          <span className="inline-flex items-center gap-1.5"><i className="inline-block w-4 border-t border-dashed border-danger"/>ngưỡng 30–33%</span>
        </figcaption>
        <div className="grid grid-cols-[54px_minmax(0,1fr)_50px] gap-x-2">
          <div className="-mt-1.5 flex h-[140px] flex-col justify-between text-right text-[10.5px] text-ink-3 tabular-nums"><span>{short(top)}</span><span>{short(top / 2)}</span><span>0</span></div>
          <div className="relative h-[140px] border-b border-line">
            <div className="absolute inset-x-0 top-0 border-t border-line/70"/><div className="absolute inset-x-0 top-1/2 border-t border-line/70"/>
            <div className="absolute inset-x-0 border-t border-dashed border-warning/60" style={{ bottom: `${y(30)}%` }}/><div className="absolute inset-x-0 border-t border-dashed border-danger/60" style={{ bottom: `${y(33)}%` }}/>
            <div className="absolute inset-0 flex">{totalCells.map((cell, i) => { const sales = num(cell?.value), x = ratioOf(cell), r = cpqcRatio(cell ?? {})
              return <div className="group/col relative flex flex-1 items-end justify-center rounded-t-sm hover:bg-surface-2" key={days[i]} title={`${dayLabel(days[i])} · Doanh số ${text(cell?.value)} · CPQC ${text(cell?.ad_cost)}${x == null ? '' : ` · ${r.text}`}`}>
                <div className="w-[58%] max-w-6 rounded-t-[3px] bg-primary/25 transition-colors group-hover/col:bg-primary/60" style={{ height: `${(sales ?? 0) / top * 100}%` }}/>
                {x != null && <i className={cx('absolute left-1/2 z-[2] -mb-1 -ml-1 size-2 rounded-full ring-[1.5px] ring-surface', toneBg[tones[r.tone] ?? 'n'])} style={{ bottom: `${y(x)}%` }}/>}
              </div> })}</div>
            <svg className="pointer-events-none absolute inset-0 z-[1] size-full stroke-ink-3" viewBox={`0 0 ${days.length} 100`} preserveAspectRatio="none" aria-hidden="true">{segments.map((points, i) => <polyline key={i} points={points.join(' ')} fill="none" strokeWidth={1.2} vectorEffect="non-scaling-stroke"/>)}</svg>
          </div>
          <div className="relative h-[140px] text-[10.5px] text-ink-3"><span className="absolute left-0 translate-y-1/2 whitespace-nowrap text-danger" style={{ bottom: `${y(31.5)}%` }}>30–33%</span><span className="absolute bottom-0 left-0 translate-y-1/2">0%</span></div>
          <div className="col-start-2 flex pt-1 text-[10.5px] text-ink-3 tabular-nums">{days.map(day => { const dow = new Date(day * dayMs).getUTCDay(); return <span key={day} className={cx('flex-1 text-center', (dow === 0 || dow === 6) && 'text-danger', dow === 1 && 'font-semibold text-ink')}>{dayISO(day).slice(8)}</span> })}</div>
        </div>
      </figure>}
      <div className={cx(frame, 'h-[calc(100dvh-440px)] min-h-[220px]')}>
        <div className={scroller} tabIndex={0} role="region" aria-label="Bảng sản phẩm theo tuần">
          <table className="w-full border-separate border-spacing-0"><thead><tr><th className={head({ fixed: true })} scope="col">Sản phẩm</th>{monthHead}{weeks.map(([a, b], i) => <th className={head({ sep: true })} key={a} scope="col">Tuần {i + 1}{small(`${dayLabel(days[a])}–${dayLabel(days[b])}`)}</th>)}</tr></thead>
            <tbody>
              <tr className="group/row"><th className={cell({ fixed: true, team: true })} scope="row">Tổng cộng{small(`${people.length} sản phẩm`)}</th>{month(report.metrics, true)}{weeks.map(([a, b]) => <td className={cell({ sep: true, team: true })} key={a}>{pair(totalCells.slice(a, b + 1))}</td>)}</tr>
              {people.map(person => { const cells = cellsOf(person.key), name = person.name || 'Sản phẩm'
                return <tr key={person.key} className="group/row"><th className={cell({ fixed: true })} scope="row">{name}{person.key.endsWith('/unknown') && <button className="ml-2 inline-flex h-[22px] items-center rounded-md border border-line-2 bg-surface px-2 text-[11px] font-medium text-primary hover:bg-primary-transparent" type="button" aria-label={`Xem chi tiết ${name}`} onClick={() => onEmployee(person.key)}>Xem chi tiết</button>}</th>{month(person)}{weeks.map(([a, b]) => <td className={cell({ sep: true })} key={a}>{pair(cells.slice(a, b + 1))}</td>)}</tr> })}
            </tbody></table>
          {isEmpty && empty}
        </div>
      </div>
      <Footer>Mỗi ô tuần: doanh số và %CPQC của tuần đó.</Footer>
    </div>
  }

  const rows = people.map((person, order) => { const cells = cellsOf(person.key); return { person, cells, order, state: status(person, cells), ...identity(person) } })
    .sort((a, b) => a.state[2] - b.state[2] || a.order - b.order)
  const tally = (tone: Tone, label?: string) => rows.filter(r => r.state[0] === tone && (!label || r.state[1] === label)).length
  const change = (cells: (Cell | undefined)[]) => {
    if (latest < 13) return none
    const now = sumOf(cells.slice(latest - 6, latest + 1), 'value') ?? 0, before = sumOf(cells.slice(latest - 13, latest - 6), 'value') ?? 0
    if (!before) return none
    const delta = (now - before) / before * 100
    return <span className={cx('font-medium', delta >= 0 ? 'text-success' : 'text-danger')}>{delta >= 0 ? '▲' : '▼'} {Math.abs(delta).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%</span>
  }
  const latestHead = latest >= 0 ? `Ngày ${dayLabel(days[latest])}` : 'Ngày gần nhất'
  const tag = (tone: Tone, children: ReactNode) => <span className={cx('inline-flex h-[22px] items-center rounded-full px-2 text-[11px] font-medium whitespace-nowrap', toneChip[tone])}>{children}</span>
  // User 16/12/2026 (twice, the second time after the boss's final handover): "Mới" on Tổng hợp MKT follows the MISA AMIS direction (mockup 5-giao-dien, hướng 2) without its
  // chart row: four KPI widgets, then one dense grid with grouped headers, row numbers and a pinned total row.
  const weekSum = (cells: (Cell | undefined)[], key: 'value' | 'ad_cost') => latest >= 0 ? sumOf(cells.slice(Math.max(0, latest - 6), latest + 1), key) : null
  const latestCell = latest >= 0 ? totalCells[latest] : undefined
  const avg = num(report.metrics.count) ? (num(report.metrics.value) ?? 0) / Number(report.metrics.count) : null
  const needle = query.trim().toLocaleLowerCase('vi')
  const shown = needle ? rows.filter(r => `${r.name} ${r.code}`.toLocaleLowerCase('vi').includes(needle)) : rows
  const th = 'sticky z-[2] border-b border-r border-line bg-surface-2 px-2.5 text-[11.5px] font-semibold whitespace-nowrap text-ink-2 last:border-r-0'
  const td = 'h-10 border-b border-r border-line px-2.5 text-right text-[12.5px] whitespace-nowrap tabular-nums text-ink last:border-r-0 bg-surface transition-colors duration-150 group-hover/r:bg-surface-2'
  const tdl = td.replace('text-right', 'text-left'), tdc = td.replace('text-right', 'text-center')
  const tf = 'sticky bottom-0 z-[2] h-10 border-t-2 border-r border-line-2 bg-[color-mix(in_srgb,var(--color-primary)_7%,var(--color-surface))] px-2.5 text-right text-[12.5px] font-semibold whitespace-nowrap tabular-nums text-ink last:border-r-0'
  const widget = (icon: ReactNode, tint: string, label: string, value: ReactNode, foot: ReactNode) => <div className="ro-kpi flex gap-3.5 rounded-card border border-line bg-surface p-4 shadow-card max-[560px]:p-3">
    <span className={cx('grid size-10 flex-none place-items-center rounded-lg max-[560px]:hidden', tint)}><svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon}</svg></span>
    <div className="grid min-w-0 gap-1"><span className="ro-kpi-label text-[12px] text-ink-2">{label}</span><b className="text-[20px] leading-tight font-semibold tracking-tight text-ink tabular-nums max-[560px]:text-[16px]">{value}</b><span className="text-[11.5px] text-ink-3">{foot}</span></div>
  </div>
  return <div {...kit} className="ro ro-amis tw flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-auto border-t border-line bg-canvas p-3 [scrollbar-width:thin]" data-view="people">
    <div className="grid grid-cols-4 gap-3 max-[1100px]:grid-cols-2">
      {widget(<path d="M4 19V9m6 10V5m6 14v-7m4 7H2"/>, 'bg-primary-transparent text-primary', 'Doanh số tháng', text(report.metrics.value), <>7 ngày gần nhất {change(totalCells)} so với 7 ngày trước</>)}
      {widget(<><circle cx="12" cy="12" r="8"/><path d="M12 8v8m-3-5.5c0-1 1.3-1.8 3-1.8s3 .8 3 1.8-1.3 1.6-3 1.7-3 .8-3 1.8 1.3 1.8 3 1.8 3-.8 3-1.8"/></>, 'bg-secondary/10 text-secondary', 'Chi phí quảng cáo', text(report.metrics.ad_cost), <>{latestHead}: {text(latestCell?.ad_cost)}</>)}
      {widget(<><path d="m5 19 14-14"/><circle cx="7" cy="7" r="2.2"/><circle cx="17" cy="17" r="2.2"/></>, 'bg-warning-transparent text-warning', '%CPQC / Doanh số', chip(report.metrics.ad_cost, report.metrics.value), <>{tally('b')} người vượt 33% · {tally('w')} người 30–33%</>)}
      {widget(<><path d="M5 7h14l-1.2 11.2a1 1 0 0 1-1 .8H7.2a1 1 0 0 1-1-.8z"/><path d="M9 7a3 3 0 0 1 6 0"/></>, 'bg-success-transparent text-success', 'Số đơn', count(report.metrics.count), <>Giá trị TB/đơn {text(fixed(avg))}</>)}
    </div>
    <section className="flex min-h-[360px] flex-1 flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <b className="mr-auto text-[13.5px] font-semibold text-ink">Chi tiết theo {groupLabel.toLocaleLowerCase('vi')}</b>
        <span className="flex flex-wrap gap-1.5 max-[700px]:hidden">{tag('b', `${tally('b')} vượt ngưỡng`)}{tag('w', `${tally('w')} cần xem`)}{tag('n', `${tally('n', 'Ngừng 2 ngày')} ngừng chạy`)}{tag('g', `${tally('g')} tốt`)}</span>
        <label className="relative max-[560px]:order-last max-[560px]:w-full"><span className="sr-only">Tìm nhân sự</span><input value={query} onChange={e => setQuery(e.target.value)} className="h-8 w-[220px] rounded-ctl border border-line-2 bg-surface pr-2.5 pl-8 text-[12.5px] text-ink outline-none transition-[border-color,box-shadow] duration-150 focus:border-primary focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-primary)_16%,transparent)] max-[560px]:h-10 max-[560px]:w-full max-[560px]:text-[16px]" placeholder="Tìm theo tên, mã"/><svg viewBox="0 0 24 24" className="pointer-events-none absolute top-2 left-2.5 size-4 text-ink-3 max-[560px]:top-3" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/></svg></label>
      </div>
      <div className={scroller} tabIndex={0} role="region" aria-label="Bảng chi tiết theo nhân sự">
        <table className="w-full min-w-[1080px] border-separate border-spacing-0">
          <thead>
            <tr><th rowSpan={2} className={cx(th, 'top-0 left-0 z-[4] w-11 text-center')} scope="col">STT</th><th rowSpan={2} className={cx(th, 'top-0 left-11 z-[4] min-w-[190px] text-left')} scope="col">{groupLabel}</th><th rowSpan={2} className={cx(th, 'top-0 text-center')} scope="col">Tình trạng</th>
              <th colSpan={4} className={cx(th, 'top-0 h-8 bg-primary-transparent text-center text-primary')} scope="colgroup">Lũy kế tháng</th><th colSpan={3} className={cx(th, 'top-0 h-8 text-center')} scope="colgroup">7 ngày gần nhất</th><th colSpan={2} className={cx(th, 'top-0 h-8 text-center')} scope="colgroup">{latestHead}</th></tr>
            <tr>{['Doanh số', 'CPQC', '%CPQC', 'Số đơn'].map(l => <th key={l} className={cx(th, 'top-8 h-8 bg-primary-transparent text-right text-primary')} scope="col">{l}</th>)}{['Doanh số', 'So 7 ngày trước', '%CPQC'].map(l => <th key={l} className={cx(th, 'top-8 h-8 text-right')} scope="col">{l}</th>)}{['Doanh số', '%CPQC'].map(l => <th key={l} className={cx(th, 'top-8 h-8 text-right')} scope="col">{l}</th>)}</tr>
          </thead>
          <tbody>{shown.map(({ person, cells, state, owner, name, code }, i) => { const day = latest >= 0 ? cells[latest] : undefined
            return <tr key={person.key} className="group/r">
              <td className={cx(tdc, 'sticky left-0 z-[1] text-ink-3')}>{i + 1}</td>
              <th scope="row" className={cx(tdl, 'sticky left-11 z-[1] font-normal')}><span className="grid leading-tight"><span className="inline-flex items-center gap-1.5">{owner && link.openable.has(owner) ? <a className="font-medium text-ink transition-colors hover:text-primary hover:underline" href={link.href(owner)} title={`Mở báo cáo của ${name}`} onClick={e => link.open(e, owner)}>{name}</a> : <span className="font-medium">{name}</span>}{isLeader(context, owner) && <span className="crm-legacy"><LeaderBadge/></span>}</span><small className="text-[11px] text-ink-3">{code || (person.key.endsWith('/__unassigned__') || person.key === 'unassigned' ? 'Chờ xác nhận nhân sự' : 'Chưa có mã ERP')}</small></span></th>
              <td className={tdc}><Badge tone={badgeTone[state[0]]} className="min-w-[96px] justify-center">{state[1]}</Badge></td>
              <td className={td}>{text(person.value)}</td><td className={td}>{text(person.ad_cost)}</td><td className={td}>{chip(person.ad_cost, person.value)}</td><td className={td}>{count(person.count)}</td>
              <td className={td}>{text(fixed(weekSum(cells, 'value')))}</td><td className={td}>{change(cells)}</td><td className={td}>{chip(fixed(weekSum(cells, 'ad_cost')), fixed(weekSum(cells, 'value')))}</td>
              <td className={td}>{text(day?.value)}</td><td className={td}>{chip(day?.ad_cost, day?.value)}</td>
            </tr> })}</tbody>
          {!isEmpty && <tfoot><tr><td className={cx(tf, 'left-0 z-[3]')}/><th scope="row" className={cx(tf.replace('text-right', 'text-left'), 'left-11 z-[3]')}>Tổng cộng · {people.length} dòng</th><td className={tf}/>
            <td className={tf}>{text(report.metrics.value)}</td><td className={tf}>{text(report.metrics.ad_cost)}</td><td className={tf}>{chip(report.metrics.ad_cost, report.metrics.value)}</td><td className={tf}>{count(report.metrics.count)}</td>
            <td className={tf}>{text(fixed(weekSum(totalCells, 'value')))}</td><td className={tf}>{change(totalCells)}</td><td className={tf}>{chip(fixed(weekSum(totalCells, 'ad_cost')), fixed(weekSum(totalCells, 'value')))}</td>
            <td className={tf}>{text(latestCell?.value)}</td><td className={tf}>{chip(latestCell?.ad_cost, latestCell?.value)}</td></tr></tfoot>}
        </table>
        {isEmpty && empty}
        {!isEmpty && !shown.length && <p className="px-4 py-8 text-center text-[13px] text-ink-3">Không có nhân sự khớp "{query}".</p>}
      </div>
      
    </section>
  </div>
})

function Footer({ children }: { children: ReactNode }) {
  return <p className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line bg-surface px-3 py-1.5 text-[11.5px] text-ink-3">{children}
    <span className="flex gap-3.5 min-[901px]:ml-auto">{([['g', 'đến 30%'], ['w', '30–33%'], ['b', 'trên 33%']] as const).map(([tone, label]) => <span key={tone} className="inline-flex items-center gap-1.5"><i className={cx('inline-block size-2.5 rounded-[3px]', toneBg[tone])}/>{label}</span>)}</span>
  </p>
}

/** The report table of Báo cáo chi phí: day-by-day ledger ("Cũ") or the overview ("Mới"), per the viewer's switch. */
export const ReportLedger = memo(function ReportLedger(props: Props) {
  const { view } = useContext(ReportView)
  if (props.groupLabel === 'Team' || view === 'old') return <CRMAdsLedger {...props}/>
  // Targets are per person: a product screen keeps the overview.
  return (view === 'week' || view === 'month') && props.groupLabel !== 'Sản phẩm' ? <ReportGoals {...props} mode={view}/> : <ReportOverview {...props}/>
})
