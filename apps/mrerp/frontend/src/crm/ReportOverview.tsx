import { memo, useContext, useMemo, type ComponentProps } from 'react'
import { CRMAdsLedger } from './CRMAdsLedger'
import { money, sheetMoney } from './crm-api'
import { cpqcRatio } from './cpqc-ratio'
import { rankSales } from './sales-ranking'
import { ReportView } from './report-view'
import { LeaderBadge } from './LeaderBadge'
import { isLeader } from './leader'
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

export const ReportOverview = memo(function ReportOverview({ report, context, from, to, sort = 'revenue', groupLabel = 'Nhân sự', onEmployee }: Props) {
  const link = useContext(ReportView)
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
    return <span className={`ro-pct ${small ? 'ro-pct-s' : ''} ${r.fallback ? 'ro-n' : `ro-${tones[r.tone] ?? 'n'}`}`} title={r.level}>{r.fallback && num(cost) == null && num(sales) == null ? '—' : r.text}</span>
  }
  const pair = (cells: (Cell | undefined)[]) => {
    const sales = sumOf(cells, 'value'), cost = sumOf(cells, 'ad_cost')
    return sales == null && cost == null ? <span className="ro-none">—</span> : <span className="ro-two"><span>{text(fixed(sales))}</span>{chip(fixed(cost), fixed(sales), true)}</span>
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
  const month = (data: Cell) => <><td className="ro-mo">{text(data.value)}</td><td className="ro-mo">{text(data.ad_cost)}</td><td className="ro-mo">{chip(data.ad_cost, data.value)}</td><td className="ro-mo">{count(data.count)}</td></>
  const monthHead = <><th className="ro-mo" scope="col">Doanh số</th><th className="ro-mo" scope="col">CPQC</th><th className="ro-mo" scope="col">%CPQC</th><th className="ro-mo" scope="col">Số đơn</th></>
  const empty = !people.length

  if (products) {
    const top = (() => { const max = Math.max(1, ...totalCells.map(c => num(c?.value) ?? 0)); const p = Math.pow(10, Math.floor(Math.log10(max))), m = max / p; return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(step => m <= step) ?? 10) * p })()
    const cap = 60, y = (x: number) => Math.min(x, cap) / cap * 100
    const short = (v: number) => v >= 1e9 ? `${(v / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} tỷ` : v >= 1e6 ? `${Math.round(v / 1e6)} tr` : v.toLocaleString('vi-VN')
    const ratioOf = (cell?: Cell) => { const s = num(cell?.value), c = num(cell?.ad_cost); return s && c != null ? c / s * 100 : null }
    const segments: string[][] = []; let run: string[] = []
    totalCells.forEach((cell, i) => { const x = ratioOf(cell); if (x != null) run.push(`${i + .5},${(100 - y(x)).toFixed(2)}`); else { if (run.length > 1) segments.push(run); run = [] } })
    if (run.length > 1) segments.push(run)
    return <div className="ro" data-view="products">
      {!empty && <figure className="ro-chart" aria-label="Doanh số và %CPQC theo ngày">
        <figcaption><b>Theo ngày</b><span><i className="ro-key-bar"/>Doanh số (cột)</span><span><i className="ro-key-dot"/>%CPQC (chấm)</span><span><i className="ro-key-line"/>ngưỡng 30–33%</span></figcaption>
        <div className="ro-plotw">
          <div className="ro-yax"><span>{short(top)}</span><span>{short(top / 2)}</span><span>0</span></div>
          <div className="ro-plot"><div className="ro-gl" style={{ top: 0 }}/><div className="ro-gl" style={{ top: '50%' }}/><div className="ro-thr ro-thr-w" style={{ bottom: `${y(30)}%` }}/><div className="ro-thr ro-thr-b" style={{ bottom: `${y(33)}%` }}/>
            <div className="ro-cols">{totalCells.map((cell, i) => { const sales = num(cell?.value), x = ratioOf(cell), r = cpqcRatio(cell ?? {})
              return <div className="ro-col" key={days[i]} title={`${dayLabel(days[i])} · Doanh số ${text(cell?.value)} · CPQC ${text(cell?.ad_cost)}${x == null ? '' : ` · ${r.text}`}`}><div className="ro-bar" style={{ height: `${(sales ?? 0) / top * 100}%` }}/>{x != null && <i className={`ro-dot ro-${tones[r.tone] ?? 'n'}`} style={{ bottom: `${y(x)}%` }}/>}</div> })}</div>
            <svg className="ro-line" viewBox={`0 0 ${days.length} 100`} preserveAspectRatio="none" aria-hidden="true">{segments.map((points, i) => <polyline key={i} points={points.join(' ')} fill="none" vectorEffect="non-scaling-stroke"/>)}</svg></div>
          <div className="ro-rax"><span style={{ bottom: `${y(31.5)}%` }}>30–33%</span><span style={{ bottom: 0 }}>0%</span></div>
          <div className="ro-xax">{days.map(day => { const dow = new Date(day * dayMs).getUTCDay(); return <span key={day} className={dow === 0 || dow === 6 ? 'ro-we' : dow === 1 ? 'ro-mon' : undefined}>{dayISO(day).slice(8)}</span> })}</div>
        </div>
      </figure>}
      <div className="ro-wrap table-wrap" tabIndex={0} role="region" aria-label="Bảng sản phẩm theo tuần">
        <table><thead><tr><th className="ro-fx" scope="col">Sản phẩm</th>{monthHead}{weeks.map(([a, b], i) => <th className="ro-sep" key={a} scope="col">Tuần {i + 1}<small>{dayLabel(days[a])}–{dayLabel(days[b])}</small></th>)}</tr></thead>
          <tbody>
            <tr className="ro-team"><th className="ro-fx" scope="row">Tổng cộng<small>{people.length} sản phẩm</small></th>{month(report.metrics)}{weeks.map(([a, b]) => <td className="ro-sep" key={a}>{pair(totalCells.slice(a, b + 1))}</td>)}</tr>
            {people.map(person => { const cells = cellsOf(person.key), name = person.name || 'Sản phẩm'
              return <tr key={person.key}><th className="ro-fx" scope="row">{name}{person.key.endsWith('/unknown') && <button className="ro-detail" type="button" aria-label={`Xem chi tiết ${name}`} onClick={() => onEmployee(person.key)}>Xem chi tiết</button>}</th>{month(person)}{weeks.map(([a, b]) => <td className="ro-sep" key={a}>{pair(cells.slice(a, b + 1))}</td>)}</tr> })}
          </tbody></table>
        {empty && <div className="empty"><h3>Chưa có dữ liệu bán hàng phù hợp</h3><p>Kiểm tra bộ lọc hoặc nhập và xác nhận đơn, chi phí.</p></div>}
      </div>
      <p className="ro-legend">Mỗi ô tuần: doanh số và %CPQC của tuần đó.<Legend/></p>
    </div>
  }

  const rows = people.map((person, order) => { const cells = cellsOf(person.key); return { person, cells, order, state: status(person, cells), ...identity(person) } })
    .sort((a, b) => a.state[2] - b.state[2] || a.order - b.order)
  const tally = (tone: Tone, label?: string) => rows.filter(r => r.state[0] === tone && (!label || r.state[1] === label)).length
  const bars = (cells: (Cell | undefined)[]) => { const w = 4, gap = 1, h = 24, max = Math.max(1, ...cells.map(c => num(c?.value) ?? 0))
    return <svg className="ro-bars" width={cells.length * (w + gap)} height={h} role="img" aria-label="Doanh số từng ngày, màu theo %CPQC">{cells.map((cell, i) => { const sales = num(cell?.value) ?? 0, r = cpqcRatio(cell ?? {}), hh = sales ? Math.max(3, sales / max * h) : 2
      return <rect key={i} x={i * (w + gap)} y={h - hh} width={w} height={hh} rx={1} className={sales ? `ro-${r.fallback ? 'n' : tones[r.tone] ?? 'n'}` : 'ro-off'}><title>{`${dayLabel(days[i])} · ${text(cell?.value)} · ${sales ? r.text : 'không có số'}`}</title></rect> })}</svg> }
  const change = (cells: (Cell | undefined)[]) => {
    if (latest < 13) return <span className="ro-none">—</span>
    const now = sumOf(cells.slice(latest - 6, latest + 1), 'value') ?? 0, before = sumOf(cells.slice(latest - 13, latest - 6), 'value') ?? 0
    if (!before) return <span className="ro-none">—</span>
    const delta = (now - before) / before * 100
    return <span className={delta >= 0 ? 'ro-up' : 'ro-down'}>{delta >= 0 ? '▲' : '▼'} {Math.abs(delta).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%</span>
  }
  const latestHead = latest >= 0 ? `Ngày ${dayLabel(days[latest])}` : 'Ngày gần nhất'
  return <div className="ro" data-view="people">
    <p className="ro-strip" role="status"><span>Doanh số<b>{text(report.metrics.value)}</b></span><span>CPQC<b>{text(report.metrics.ad_cost)}</b></span><span>%CPQC {chip(report.metrics.ad_cost, report.metrics.value)}</span><span>Số đơn<b>{count(report.metrics.count)}</b></span>
      <span className="ro-tally"><span className="ro-tag ro-b">{tally('b')} vượt ngưỡng</span><span className="ro-tag ro-w">{tally('w')} cần xem</span><span className="ro-tag ro-n">{tally('n', 'Ngừng 2 ngày')} ngừng chạy</span><span className="ro-tag ro-g">{tally('g')} tốt</span></span></p>
    <div className="ro-wrap table-wrap" tabIndex={0} role="region" aria-label="Bảng tình trạng nhân sự">
      <table><thead><tr><th className="ro-fx" scope="col">{groupLabel}</th><th className="ro-c" scope="col">Tình trạng</th>{monthHead}<th scope="col">So 7 ngày trước</th><th className="ro-c ro-sep" scope="col">{days.length} ngày<small>cột cao = doanh số, màu = %CPQC</small></th><th className="ro-sep" scope="col">{latestHead}</th></tr></thead>
        <tbody>
          <tr className="ro-team"><th className="ro-fx" scope="row">Tổng cộng<small>{people.length} nhóm nhân sự</small></th><td/>{month(report.metrics)}<td>{change(totalCells)}</td><td className="ro-c ro-sep">{bars(totalCells)}</td><td className="ro-sep">{latest >= 0 ? pair([totalCells[latest]]) : <span className="ro-none">—</span>}</td></tr>
          {rows.map(({ person, cells, state, owner, name, code }) => <tr key={person.key}>
            <th className="ro-fx" scope="row">{owner && link.openable.has(owner) ? <a className="ro-open" href={link.href(owner)} title={`Mở báo cáo của ${name}`} onClick={e => link.open(e, owner)}>{name}</a> : <span>{name}</span>}{isLeader(context, owner) && <LeaderBadge/>}<small>{code || (person.key.endsWith('/__unassigned__') || person.key === 'unassigned' ? 'Chờ xác nhận nhân sự' : 'Chưa có mã ERP')}</small></th>
            <td className="ro-c"><span className={`ro-tag ro-${state[0]}`}>{state[1]}</span></td>{month(person)}<td>{change(cells)}</td><td className="ro-c ro-sep">{bars(cells)}</td><td className="ro-sep">{latest >= 0 ? pair([cells[latest]]) : <span className="ro-none">—</span>}</td>
          </tr>)}
        </tbody></table>
      {empty && <div className="empty"><h3>Chưa có dữ liệu bán hàng phù hợp</h3><p>Kiểm tra bộ lọc hoặc nhập và xác nhận đơn, chi phí.</p></div>}
    </div>
    <p className="ro-legend">Người cần chú ý nằm trên cùng. Bấm tên nhân sự để mở báo cáo riêng của người đó.<Legend/></p>
  </div>
})

function Legend() {
  return <span className="ro-keys"><span><i className="ro-g"/>đến 30%</span><span><i className="ro-w"/>30–33%</span><span><i className="ro-b"/>trên 33%</span></span>
}

/** The report table of Báo cáo chi phí: day-by-day ledger ("Cũ") or the overview ("Mới"), per the viewer's switch. */
export const ReportLedger = memo(function ReportLedger(props: Props) {
  const { view } = useContext(ReportView)
  return view === 'new' && props.groupLabel !== 'Team' ? <ReportOverview {...props}/> : <CRMAdsLedger {...props}/>
})
