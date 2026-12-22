import { ReportHorizontalScroll } from './ReportHorizontalScroll'
import { LeaderBadge } from './LeaderBadge'
import { isLeader } from './leader'
import { Fragment, useContext, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { money, sheetMoney, type CRMContext, type Report } from './crm-api'
import { CpqcTrace, type CpqcCell } from './CpqcTrace'
import { rankSales, type SalesSort } from './sales-ranking'
import { cpqcRatio as ratio } from './cpqc-ratio'
import { PlatformIcons, platformsForTitle } from '../components/PlatformIcons'
import { ReportView } from './report-view'
import { ReportEmpty, kit } from './report-ui'
import { cx } from '../ui/tw'

type Metrics = { sales_confirmed_zero?: boolean; sales_partial?: boolean; count?: number | string | null; value?: string | number | null; ad_cost?: string | number | null; ratio_applicable?: boolean }
type Metric = 'ad_cost' | 'value' | 'count' | 'ratio'
const metrics: [Metric, string][] = [['ad_cost', 'CPQC'], ['value', 'Doanh thu đơn'], ['count', 'Số đơn'], ['ratio', '%CPQC']]
const empty: Metrics = { count: 0, value: '0', ad_cost: null }
const dayMs = 86400000
function dayNumber(value?: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const time = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(time) ? Math.floor(time / dayMs) : null
}
const dayISO = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10)
const dayLabel = (day: number) => `${dayISO(day).slice(8)}/${dayISO(day).slice(5, 7)}`
// Dense ledger cells (kit tokens). Every cell gets exactly one position, background, text colour and z-index, so no
// two utilities compete. Widths come from the CSS variables on the report root; at ≤700px the side column scrolls away
// and Nhân sự / Chỉ số / Tổng kỳ stay pinned from the left edge.
type Part = 'head' | 'agg' | 'body'
type Col = 'side' | 'person' | 'metric' | 'total' | 'day'
const left: Record<Col, string> = {
  side: 'left-0 max-[700px]:static',
  person: 'left-[var(--ads-side)] max-[700px]:left-0',
  metric: 'left-[calc(var(--ads-side)+var(--ads-person))] max-[700px]:left-[var(--ads-person)]',
  total: 'left-[calc(var(--ads-side)+var(--ads-person)+var(--ads-metric))] max-[700px]:left-[calc(var(--ads-person)+var(--ads-metric))]',
  day: '',
}
const toneText: Record<string, string> = { blue: 'text-success', amber: 'text-warning', red: 'text-danger' }
// Tên lớp phải viết đủ để Tailwind sinh CSS; ghép chuỗi lúc chạy thì ô dính không có nền và dòng bên dưới lộ ra.
const tints = {
  4: 'bg-[color-mix(in_srgb,var(--color-primary)_4%,var(--color-surface))]',
  11: 'bg-[color-mix(in_srgb,var(--color-primary)_11%,var(--color-surface))]',
  12: 'bg-[color-mix(in_srgb,var(--color-primary)_12%,var(--color-surface))]',
} as const
const tint = (pct: keyof typeof tints) => tints[pct]
const info = 'bg-[color-mix(in_srgb,var(--color-info)_6%,var(--color-surface))]'
function ledgerCell(part: Part, col: Col, compact: boolean, o: { row?: Metric; first?: boolean; last?: boolean; tone?: string } = {}) {
  const pinned = col !== 'day'
  const position = part === 'head' ? cx('sticky top-0', pinned ? 'z-[7]' : 'z-[5]', left[col])
    : part === 'agg' ? cx('sticky', col === 'side' || col === 'person' ? 'top-11' : 'top-[calc(44px+var(--ads-index)*var(--ads-row))]', pinned ? 'z-[6]' : 'z-[3]', left[col])
    : pinned ? cx('sticky z-[2]', left[col]) : ''
  const wash = col !== 'side' && col !== 'person'
  const tone = o.tone && toneText[o.tone]
  const paint = part === 'head' ? (col === 'total' ? cx(tint(12), 'text-primary') : 'bg-surface-2 text-ink-2')
    : o.row === 'ratio' && wash ? cx(info, tone || 'text-ink-2')
    : part === 'agg' ? cx(o.row === 'value' && wash ? tint(11) : 'bg-surface-2', 'text-ink')
    : col === 'total' ? cx(tint(4), 'text-ink')
    : cx('bg-surface group-hover/pg:bg-surface-2', col === 'metric' ? 'text-ink-2' : 'text-ink')
  const size = col === 'metric' ? (compact ? 'text-[12px] leading-[1.2]' : 'text-[11px] leading-[1.3]') : compact && (part === 'head' || col === 'person') ? 'text-[13px] leading-[1.3]' : compact ? 'text-[14px] leading-[1.3]' : 'text-[12px] leading-[1.3]'
  const weight = part === 'head' ? 'font-medium' : part === 'agg' || col === 'total' ? 'font-semibold' : col === 'metric' ? 'font-medium' : 'font-normal'
  return cx(position, paint, size, weight,
    part === 'head' ? 'h-11' : 'h-[var(--ads-row)]',
    'border-0 border-r border-b border-solid border-line last:border-r-0', col === 'side' ? (part === 'head' ? 'px-2' : part === 'agg' ? 'px-1' : 'p-1') : 'px-2.5 max-[700px]:px-1.5',
    col === 'total' && 'border-r-line-2', col === 'person' && 'border-b-line-2',
    part === 'body' && o.first && 'border-t-[3px] border-t-surface-2', part === 'body' && o.last && 'border-b-line-2',
    col === 'person' || col === 'metric' || (col === 'side' && part === 'head') ? 'text-left' : col === 'side' ? 'text-center' : 'text-right',
    col === 'person' || (col === 'metric' && compact) ? 'whitespace-normal' : 'whitespace-nowrap',
    col === 'side' && part === 'agg' ? 'align-top' : 'align-middle')
}
const small = (compact: boolean) => cx('mt-[3px] block font-normal leading-[1.4] text-ink-3', compact ? 'text-[11px]' : 'text-[10px]')
function valueText(data: Metrics, key: Metric, sheet = false) {
  if (key === 'ratio') return ratio(data, sheet)?.text ?? '—'
  if (data[key] == null) return '—'
  return key === 'count' ? Number(data.count).toLocaleString('vi-VN') : (sheet ? sheetMoney(data[key]) : money(data[key])).replace(/\s*₫$/, '')
}

export function CRMAdsLedger({ report, context, from, to, sample, onEmployee, density, sort = 'revenue', onOrders, onCost, groupLabel = 'Nhân sự', compact = false, side, sideLabel = '' }: {
  compact?: boolean; side?: ReactNode; sideLabel?: string
  report: Report; context: CRMContext; from: string; to: string; sample: boolean; onEmployee: (id: string) => void; density: string; sort?: SalesSort; onOrders?: (cell: CpqcCell) => void; onCost?: (cell: CpqcCell) => void; groupLabel?: string
}) {
  const ledger = useRef<HTMLDivElement>(null)
  const link = useContext(ReportView)
  const [windowChoice, setWindowChoice] = useState('all')
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState(1), [pageSize, setPageSize] = useState(['sheet', 'facebook_sheet'].includes(report.source || '') ? 10000 : 10)
  const [trace, setTrace] = useState<CpqcCell | null>(null)
  const [inspection, setInspection] = useState('')
  const [today] = useState(() => Math.floor(Date.now() / dayMs))
  const sheet = ['sheet', 'facebook_sheet'].includes(report.source || '')
  const emptyCell: Metrics = sheet ? { count: null, value: null, ad_cost: null } : empty
  const people = useMemo(() => { const rows = rankSales(report.groups.employee_uuid ?? [], report.groups.employee_date, sort, sheet); return groupLabel === 'Sản phẩm' ? [...rows.filter(r => !r.key.endsWith('/unknown')), ...rows.filter(r => r.key.endsWith('/unknown'))] : rows }, [report, sort, sheet, groupLabel])
  const daily = report.groups.employee_date
  const first = dayNumber(from) ?? today
  const last = Math.max(first, dayNumber(to) ?? first)
  const length = last - first + 1
  const windowSize = compact || windowChoice === 'all' ? length : Number(windowChoice)
  const start = first + (compact ? 0 : Math.min(offset, length - 1)), end = Math.min(last, start + windowSize - 1)
  const days = Array.from({ length: end - start + 1 }, (_, i) => start + i)
  const windows = Array.from({ length: Math.ceil(length / windowSize) }, (_, i) => first + i * windowSize)
  const index = useMemo(() => new Map(daily?.map(row => [`${row.key}/${row.date}`, row])), [daily])
  const dailyTotals = new Map((report.groups.date ?? []).map(row => [row.key, row]))
  const pages = Math.max(1, Math.ceil(people.length / pageSize)), current = Math.min(page, pages)
  const visible = people.slice((current - 1) * pageSize, current * pageSize)
  function ordersLink(cell: CpqcCell) {
    const q = new URLSearchParams({trace: 'orders', from: cell.date || from, to: cell.date || to})
    if (cell.team) q.set('team', cell.team)
    // Prod 01/12/2026: rows with no ERP person ("Chưa nhận diện", Sheet names) sent their row key
    // (e.g. "__unassigned__") and the order list answered "Bộ lọc Team/nhân sự không hợp lệ". The list only takes a
    // person id or "unassigned".
    const person = cell.employee
    if (person && /^[\w-]+$/.test(person) && !person.startsWith('__') && person !== 'None') q.set('employee', person)
    else if (person) q.set('employee', 'unassigned')
    q.set('return_to', window.location.pathname + window.location.search)
    return `/crm/orders?${q}`
  }
  function amount(data: Metrics, key: Metric, label: string, total = false, cell?: CpqcCell, look: { part: Part; first?: boolean; last?: boolean } = { part: 'body' }) {
    const level = key === 'ratio' ? ratio(data, sheet) : null
    const link = 'cursor-pointer underline decoration-dotted decoration-1 underline-offset-[3px] hover:text-primary'
    return <td className={cx(`${total ? 'ads-period-total' : 'ads-day-value'} ${key === 'ratio' ? `ads-ratio ${level ? `ads-${level.tone}` : ''}` : ''}`, ledgerCell(look.part, total ? 'total' : 'day', compact, { row: key, first: look.first, last: look.last, tone: level?.tone }))}>
      {level ? <button type="button" className={cx('ads-ratio-value inline-flex h-[calc(var(--ads-row)-1px)] w-full cursor-pointer items-center justify-end text-right hover:underline hover:underline-offset-[3px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current', level.tone === 'pending' ? 'font-normal text-ink-3' : 'font-semibold')} title={`${label}: ${level.level}`} aria-label={`${label}: %CPQC ${level.text}, ${level.level}`} onClick={() => setInspection(level.fallback ? `${label} · ${level.level}` : `${label} · ${valueText(data, 'ad_cost')} ÷ ${valueText(data, 'value')} = ${level.text}`)}>{level.text}</button> : (onOrders || !sample) && cell && (key === 'value' || key === 'count') && data[key] != null ? <a className={cx('ads-cost-trace', link)} href={onOrders ? '#orders' : ordersLink(cell)} onClick={onOrders ? e => { e.preventDefault(); onOrders(cell) } : undefined} aria-label={`Xem đơn ${cell.label}`}>{valueText(data, key, sheet)}</a> : (!total || onCost) && cell && key === 'ad_cost' && (context.team_read_access || context.role !== 'accountant') && data.ad_cost != null ? <button type="button" className={cx('ads-cost-trace', link)} onClick={() => onCost ? onCost(cell) : setTrace(cell)} aria-label={`Căn cứ CPQC ${cell.label}`}>{valueText(data, key, sheet)}</button> : <span title={valueText(data, key, sheet) === '—' ? key === 'ratio' ? 'Chưa áp dụng tỷ lệ' : 'Chưa có dữ liệu' : undefined}>{valueText(data, key, sheet)}</span>}
    </td>
  }
  if (!daily && people.length) return <ReportEmpty icon="calendar" title="Chưa có số liệu chi tiết theo ngày"><p>Chọn tổng hợp theo Nhân sự để xem tổng kỳ.</p></ReportEmpty>
  const quiet = 'inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md border border-line-2 bg-surface px-2 font-medium text-ink shadow-xs hover:enabled:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50'
  const select = 'cursor-pointer rounded-md border border-line-2 bg-surface px-1.5 text-ink shadow-xs outline-none focus:border-primary'
  const vars = cx('[--ads-person:124px] [--ads-metric:96px] [--ads-total:130px]', side ? '[--ads-side:92px] max-[700px]:[--ads-side:76px]' : '[--ads-side:0px]',
    compact ? 'max-[700px]:[--ads-person:120px] max-[700px]:[--ads-metric:58px] max-[700px]:[--ads-total:105px]' : 'max-[700px]:[--ads-person:112px] max-[700px]:[--ads-metric:78px] max-[700px]:[--ads-total:112px]',
    compact ? '[--ads-row:30px]' : density === 'comfortable' ? '[--ads-row:36px]' : '[--ads-row:28px]')
  const personName = 'ads-person-name block font-semibold leading-normal [overflow-wrap:anywhere]'
  return <div {...kit} className={cx(`crm-ads-report ${density === 'comfortable' ? 'ads-comfortable' : ''} ${side ? 'ads-has-side' : ''}`, 'tw relative flex min-h-0 min-w-0 flex-1 flex-col bg-surface', vars)} style={{ '--ads-days': days.length } as CSSProperties}>
    {!compact && <details className="report-display-options border-b border-line bg-surface-2" open><summary hidden={!compact} className="cursor-pointer text-[11px]">Hiển thị bảng</summary><div className="ads-window-tools flex flex-wrap items-center gap-2 px-3 py-2 text-xs text-ink-2 max-[700px]:gap-1.5 max-[700px]:p-2">
      <button type="button" className={cx(quiet, 'h-8 text-xs')} aria-label="Khoảng ngày trước" disabled={start === first} onClick={() => { setOffset(Math.max(0, offset - windowSize)); setInspection('') }}>Trước</button>
      <label className="ads-start flex items-center gap-1.5 whitespace-nowrap"><span className="sr-only">Khoảng ngày đang xem</span><select className={cx(select, 'h-8 min-w-[170px] text-xs font-semibold tabular-nums max-[700px]:w-[140px] max-[700px]:min-w-0')} aria-label="Khoảng ngày đang xem" value={start} onChange={e => { setOffset(Number(e.target.value) - first); setInspection('') }}>{windows.map(day => <option key={day} value={day}>{dayLabel(day)} – {dayLabel(Math.min(last, day + windowSize - 1))}</option>)}</select></label>
      <button type="button" className={cx(quiet, 'mr-auto h-8 text-xs')} aria-label="Khoảng ngày tiếp theo" disabled={end === last} onClick={() => { setOffset(Math.min(length - 1, offset + windowSize)); setInspection('') }}>Sau</button>
      <label className="flex items-center gap-1.5 whitespace-nowrap"><span className="sr-only">Hiển thị</span><select className={cx(select, 'h-8 min-w-20 text-xs')} aria-label="Hiển thị" value={windowChoice} onChange={e => { setWindowChoice(e.target.value); setOffset(0); setInspection('') }}><option value="3">3 ngày</option><option value="7">7 ngày</option><option value="all">Cả tháng ({length} ngày)</option></select></label>
    </div>
    </details>}

    <div ref={ledger} className={cx('table-wrap ads-ledger isolate w-full max-w-full overflow-auto border-t border-line bg-surface outline-none focus-visible:shadow-ring',
      compact ? 'order-none min-h-[100px] flex-1 [&::-webkit-scrollbar]:h-0 [&::-webkit-scrollbar]:w-2.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-line-2'
        : 'h-[calc(100dvh-310px)] min-h-[180px] flex-1 [scrollbar-gutter:stable] [scrollbar-width:thin] max-[700px]:h-[58dvh] max-[700px]:flex-none')} tabIndex={0} role="region" aria-label="Bảng Ads gộp theo nhân sự và ngày">
      <table className="w-full min-w-[calc(var(--ads-side)+var(--ads-person)+var(--ads-metric)+var(--ads-total)+var(--ads-days)*118px)] table-fixed border-separate border-spacing-0 tabular-nums">
        <caption className="sr-only">Nhân sự xếp theo {sort === 'revenue' ? 'doanh số giảm dần' : sort === 'ratio' ? '%CPQC tăng dần' : 'doanh số trừ CPQC giảm dần'} trong kỳ; thiếu dữ liệu xếp cuối. Bốn chỉ số mỗi nhân sự. Tổng kỳ {from || dayISO(first)} đến {to || dayISO(last)}, không thay đổi khi chuyển khoảng ngày.</caption>
        <colgroup>{side && <col className="ledger-side-col w-[var(--ads-side)]"/>}<col className="ads-person-col w-[var(--ads-person)]"/><col className="ads-metric-col w-[var(--ads-metric)]"/><col className="ads-total-col w-[var(--ads-total)]"/>{days.map(day => <col key={day}/>)}</colgroup>
        <thead><tr>{side && <th className={cx('ledger-side', ledgerCell('head', 'side', compact))} scope="col">{sideLabel}</th>}<th className={cx('ads-person', ledgerCell('head', 'person', compact))} scope="col">{groupLabel}</th><th className={cx('ads-metric', ledgerCell('head', 'metric', compact))} scope="col">Chỉ số</th><th className={cx('ads-period-total', ledgerCell('head', 'total', compact))} scope="col">Tổng kỳ<small className={cx(small(compact), 'text-primary/75')}>{dayLabel(first)}–{dayLabel(last)}</small></th>{days.map(day => { const dow = new Date(day * dayMs).getUTCDay(); return <th key={day} scope="col" className={ledgerCell('head', 'day', compact)}><span className={dow === 0 || dow === 6 ? 'text-danger' : undefined}>{dayLabel(day)}</span><small className={small(compact)}>{new Intl.DateTimeFormat('vi-VN', { weekday: 'short', timeZone: 'UTC' }).format(day * dayMs)}</small></th> })}</tr></thead>
        <tbody className="ads-aggregate">{metrics.map(([key, label], i) => <tr className={`ads-metric-${key}`} key={key} style={{ '--ads-index': i } as CSSProperties}>
          {i === 0 && side && <td className={cx('ledger-side', ledgerCell('agg', 'side', compact))} rowSpan={4}>{side}</td>}
          {i === 0 && <th className={cx('ads-person', ledgerCell('agg', 'person', compact))} rowSpan={4} scope="rowgroup">{groupLabel === 'Team' ? 'Tổng thị trường' : 'Tổng cộng'}<small className={small(compact)}>{people.length} {groupLabel === 'Sản phẩm' ? 'sản phẩm' : groupLabel === 'Team' ? 'Team' : 'nhóm nhân sự'}</small></th>}
          <th className={cx('ads-metric', ledgerCell('agg', 'metric', compact, { row: key }))} scope="row">{sheet && key === 'value' ? 'Doanh số' : label}</th>{amount(report.metrics, key, 'Tổng cộng · Tổng kỳ', true, undefined, { part: 'agg' })}{days.map(day => <Fragment key={day}>{amount(dailyTotals.get(dayISO(day)) ?? emptyCell, key, `Tổng cộng · ${dayLabel(day)}`, false, undefined, { part: 'agg' })}</Fragment>)}
        </tr>)}</tbody>
        {visible.map((person, position) => {
          const ref = context.employees.find(e => e.uuid === (sheet ? person.key.split('/').at(-1) : person.key))
          const metadata = person as typeof person & { name?: string; employee_code?: string; employee_uuid?: string | null }
          const owner = metadata.employee_uuid || ref?.uuid || (sheet ? person.key.split('/').at(-1) : person.key)
          const platforms = platformsForTitle([...(context.performance_employees ?? []), ...context.employees].find(e => e.uuid === owner)?.job_title)
          const name = metadata.name || ref?.name || (person.key === 'unassigned' ? 'Chưa phân công / Chi phí chung' : 'Nhân sự lưu trong lịch sử')
          const code = metadata.employee_code || ref?.code
          return <tbody className="ads-person-group group/pg" key={person.key}>{metrics.map(([key, label], i) => { const edge = { first: i === 0, last: i === metrics.length - 1 }; return <tr className={`ads-metric-${key}`} key={key}>
            {i === 0 && side && <td className={cx('ledger-side ledger-side-person', ledgerCell('body', 'side', compact, edge))} rowSpan={4}><div className="ledger-side-box flex h-[calc(4*var(--ads-row)-9px)] items-center gap-1"><span className="ledger-side-index min-w-4 flex-none text-right text-[14px] font-semibold text-ink-2 tabular-nums">{(current - 1) * pageSize + position + 1}</span><span className="crm-legacy flex min-w-0 flex-1 self-stretch [&_.platform-icons]:size-full [&_.platform-icons]:flex-col [&_.platform-icons]:justify-center [&_svg]:min-h-0 [&_svg]:w-full [&_svg]:flex-1"><PlatformIcons platforms={platforms}/></span></div></td>}
            {i === 0 && <th className={cx('ads-person', ledgerCell('body', 'person', compact, edge))} rowSpan={4} scope="rowgroup">{groupLabel === 'Team' ? <button type="button" className="ads-team-link cursor-pointer text-left font-semibold text-ink underline decoration-primary/45 underline-offset-[3px] hover:decoration-ink" onClick={() => onEmployee(person.key)}>{name}</button> : groupLabel === 'Nhân sự' && owner && link.openable.has(owner) ? <a className={cx(personName, 'ads-person-open text-[12px] text-primary hover:underline')} href={link.href(owner)} title={`Mở báo cáo của ${name}`} onClick={e => link.open(e, owner)}>{name}</a> : <span className={cx(personName, 'text-[12px]')}>{name}</span>}{groupLabel === 'Nhân sự' && isLeader(context, owner) && <span className="crm-legacy"><LeaderBadge/></span>}<small className={small(compact)} hidden={groupLabel === 'Sản phẩm'}>{code || (person.key.endsWith('/__unassigned__') || person.key === 'unassigned' ? 'Chờ xác nhận nhân sự' : 'Chưa có mã ERP')}</small>{groupLabel === 'Sản phẩm' && person.key.endsWith('/unknown') ? <button className="ads-orders mt-[9px] block cursor-pointer py-[3px] text-[11px] text-primary underline underline-offset-[3px]" type="button" aria-label={`Xem chi tiết ${name}`} onClick={() => onEmployee(person.key)}>Xem chi tiết</button>
              : !sheet && !sample && person.key !== 'unassigned' && (context.team_read_access || context.role !== 'ads' || person.key === context.employee_uuid) && <button className="ads-orders mt-[9px] block cursor-pointer py-[3px] text-[11px] text-ink-3 underline underline-offset-[3px] hover:text-primary" type="button" aria-label={`Xem đơn của ${name}`} onClick={() => onEmployee(person.key)}>Xem đơn</button>}</th>}
            <th className={cx('ads-metric', ledgerCell('body', 'metric', compact, { row: key, ...edge }))} scope="row">{sheet && key === 'value' ? 'Doanh số' : label}</th>{amount(person, key, `${name} · Tổng kỳ`, true, {team: sheet ? person.key.split('/')[0] : '', employee: metadata.employee_uuid || ref?.uuid || (sheet ? person.key.split('/').at(-1)! : person.key), date: '', label: `${name} · Tổng kỳ`}, { part: 'body', ...edge })}{days.map(day => <Fragment key={day}>{amount(index.get(`${person.key}/${dayISO(day)}`) ?? emptyCell, key, `${name} · ${dayLabel(day)}`, false, report.source === 'facebook_sheet' && !!metadata.employee_uuid && (groupLabel === 'Sản phẩm' || context.team_read_access || context.role !== 'ads' || person.key.split('/')[1] === context.employee_uuid) ? { account: report.selected_account, team: person.key.split('/')[0], employee: person.key.split('/')[1], date: dayISO(day), label: `${name} · ${dayLabel(day)}` } : undefined, { part: 'body', ...edge })}</Fragment>)}
          </tr> })}</tbody>
        })}
      </table>
    </div>
    {compact && <span className="crm-legacy contents"><ReportHorizontalScroll target={ledger}/></span>}
    {!people.length && <ReportEmpty title="Chưa có dữ liệu bán hàng phù hợp"><p>Kiểm tra bộ lọc hoặc nhập và xác nhận đơn, chi phí.</p></ReportEmpty>}
    <div className={cx('ads-report-footer order-3 flex flex-none flex-wrap items-center justify-between gap-2 text-ink-3', compact ? 'min-h-6 text-[10px]' : 'border-t border-line px-3 py-2 text-[11px]')}><div className="report-footer-status flex min-w-0 flex-1 gap-2.5 overflow-auto whitespace-nowrap [scrollbar-width:none]"><span role="status" className="font-medium text-ink-2 tabular-nums">{inspection || ''}</span></div><div className="flex flex-none items-center gap-1.5 whitespace-nowrap tabular-nums"><label className="flex items-center gap-1.5 max-[700px]:text-[0px]">{groupLabel} mỗi trang<select className={cx(select, compact ? 'h-[22px] text-[10px]' : 'h-7 text-[11px]')} value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPage(1) }}>{[5, 10, 25, 50].map(size => <option key={size}>{size}</option>)}<option value={10000}>Tất cả</option></select></label><button className={cx(quiet, compact ? 'h-[22px] text-[10px]' : 'h-7 text-[11px]')} disabled={current === 1} onClick={() => setPage(current - 1)} aria-label="Trang nhân sự trước">Trước</button><span>{current}/{pages}</span><button className={cx(quiet, compact ? 'h-[22px] text-[10px]' : 'h-7 text-[11px]')} disabled={current === pages} onClick={() => setPage(current + 1)} aria-label="Trang nhân sự sau">Sau</button></div></div>
    {trace && <CpqcTrace cell={trace} onClose={() => setTrace(null)}/>}
  </div>
}
