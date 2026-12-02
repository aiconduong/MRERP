import { ReportHorizontalScroll } from './ReportHorizontalScroll'
import { Fragment, useContext, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { money, sheetMoney, type CRMContext, type Report } from './crm-api'
import { CpqcTrace, type CpqcCell } from './CpqcTrace'
import { rankSales, type SalesSort } from './sales-ranking'
import { cpqcRatio as ratio } from './cpqc-ratio'
import { PlatformIcons, platformsForTitle } from '../components/PlatformIcons'
import './crm-ads-ledger.css'
import { NewCodeName, NewCodePicker } from './NewCodePicker'
import { ReportView } from './report-view'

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
    // Prod 01/12/2026: rows with no ERP person ("Chưa phân bổ", "Nhân sự mới · mã", Sheet names) sent their row key
    // (e.g. "__unassigned__") and the order list answered "Bộ lọc Team/nhân sự không hợp lệ". The list only takes a
    // person id or "unassigned".
    const person = cell.employee
    if (person && /^[\w-]+$/.test(person) && !person.startsWith('__') && person !== 'None') q.set('employee', person)
    else if (person) q.set('employee', 'unassigned')
    q.set('return_to', window.location.pathname + window.location.search)
    return `/crm/orders?${q}`
  }
  function amount(data: Metrics, key: Metric, label: string, total = false, cell?: CpqcCell) {
    const level = key === 'ratio' ? ratio(data, sheet) : null
    return <td className={`${total ? 'ads-period-total' : 'ads-day-value'} ${key === 'ratio' ? `ads-ratio ${level ? `ads-${level.tone}` : ''}` : ''}`}>
      {level ? <button type="button" className="ads-ratio-value" title={`${label}: ${level.level}`} aria-label={`${label}: %CPQC ${level.text}, ${level.level}`} onClick={() => setInspection(level.fallback ? `${label} · ${level.level}` : `${label} · ${valueText(data, 'ad_cost')} ÷ ${valueText(data, 'value')} = ${level.text}`)}>{level.text}</button> : (onOrders || !sample) && cell && (key === 'value' || key === 'count') && data[key] != null ? <a className="ads-cost-trace" href={onOrders ? '#orders' : ordersLink(cell)} onClick={onOrders ? e => { e.preventDefault(); onOrders(cell) } : undefined} aria-label={`Xem đơn ${cell.label}`}>{valueText(data, key, sheet)}</a> : (!total || onCost) && cell && key === 'ad_cost' && (context.team_read_access || context.role !== 'accountant') && data.ad_cost != null ? <button type="button" className="ads-cost-trace" onClick={() => onCost ? onCost(cell) : setTrace(cell)} aria-label={`Căn cứ CPQC ${cell.label}`}>{valueText(data, key, sheet)}</button> : <span title={valueText(data, key, sheet) === '—' ? key === 'ratio' ? 'Chưa áp dụng tỷ lệ' : 'Chưa có dữ liệu' : undefined}>{valueText(data, key, sheet)}</span>}
    </td>
  }
  if (!daily && people.length) return <div className="empty"><h3>Chưa có số liệu chi tiết theo ngày</h3><p>Chọn tổng hợp theo Nhân sự để xem tổng kỳ.</p></div>
  return <div className={`crm-ads-report ${density === 'comfortable' ? 'ads-comfortable' : ''} ${side ? 'ads-has-side' : ''}`} style={{ '--ads-days': days.length } as CSSProperties}>
    {!compact && <details className="report-display-options" open><summary hidden={!compact}>Hiển thị bảng</summary><div className="ads-window-tools">
      <button type="button" aria-label="Khoảng ngày trước" disabled={start === first} onClick={() => { setOffset(Math.max(0, offset - windowSize)); setInspection('') }}>Trước</button>
      <label className="ads-start"><span className="sr-only">Khoảng ngày đang xem</span><select aria-label="Khoảng ngày đang xem" value={start} onChange={e => { setOffset(Number(e.target.value) - first); setInspection('') }}>{windows.map(day => <option key={day} value={day}>{dayLabel(day)} – {dayLabel(Math.min(last, day + windowSize - 1))}</option>)}</select></label>
      <button type="button" aria-label="Khoảng ngày tiếp theo" disabled={end === last} onClick={() => { setOffset(Math.min(length - 1, offset + windowSize)); setInspection('') }}>Sau</button>
      <label><span className="sr-only">Hiển thị</span><select aria-label="Hiển thị" value={windowChoice} onChange={e => { setWindowChoice(e.target.value); setOffset(0); setInspection('') }}><option value="3">3 ngày</option><option value="7">7 ngày</option><option value="all">Cả tháng ({length} ngày)</option></select></label>
    </div>
    </details>}

    <div ref={ledger} className="table-wrap ads-ledger" tabIndex={0} role="region" aria-label="Bảng Ads gộp theo nhân sự và ngày">
      <table>
        <caption className="sr-only">Nhân sự xếp theo {sort === 'revenue' ? 'doanh số giảm dần' : sort === 'ratio' ? '%CPQC tăng dần' : 'doanh số trừ CPQC giảm dần'} trong kỳ; thiếu dữ liệu xếp cuối. Bốn chỉ số mỗi nhân sự. Tổng kỳ {from || dayISO(first)} đến {to || dayISO(last)}, không thay đổi khi chuyển khoảng ngày.</caption>
        <colgroup>{side && <col className="ledger-side-col"/>}<col className="ads-person-col"/><col className="ads-metric-col"/><col className="ads-total-col"/>{days.map(day => <col key={day}/>)}</colgroup>
        <thead><tr>{side && <th className="ledger-side" scope="col">{sideLabel}</th>}<th className="ads-person" scope="col">{groupLabel}</th><th className="ads-metric" scope="col">Chỉ số</th><th className="ads-period-total" scope="col">Tổng kỳ<small>{dayLabel(first)}–{dayLabel(last)}</small></th>{days.map(day => <th key={day} scope="col">{dayLabel(day)}<small>{new Intl.DateTimeFormat('vi-VN', { weekday: 'short', timeZone: 'UTC' }).format(day * dayMs)}</small></th>)}</tr></thead>
        <tbody className="ads-aggregate">{metrics.map(([key, label], i) => <tr className={`ads-metric-${key}`} key={key} style={{ '--ads-index': i } as CSSProperties}>
          {i === 0 && side && <td className="ledger-side" rowSpan={4}>{side}</td>}
          {i === 0 && <th className="ads-person" rowSpan={4} scope="rowgroup">{groupLabel === 'Team' ? 'Tổng thị trường' : 'Tổng cộng'}<small>{people.length} {groupLabel === 'Sản phẩm' ? 'sản phẩm' : groupLabel === 'Team' ? 'Team' : 'nhóm nhân sự'}</small></th>}
          <th className="ads-metric" scope="row">{sheet && key === 'value' ? 'Doanh số' : label}</th>{amount(report.metrics, key, 'Tổng cộng · Tổng kỳ', true)}{days.map(day => <Fragment key={day}>{amount(dailyTotals.get(dayISO(day)) ?? emptyCell, key, `Tổng cộng · ${dayLabel(day)}`)}</Fragment>)}
        </tr>)}</tbody>
        {visible.map((person, position) => {
          const ref = context.employees.find(e => e.uuid === (sheet ? person.key.split('/').at(-1) : person.key))
          const metadata = person as typeof person & { name?: string; employee_code?: string; employee_uuid?: string | null; new_code?: string; new_since?: string; fixed_from?: string[] }
          const owner = metadata.employee_uuid || ref?.uuid || (sheet ? person.key.split('/').at(-1) : person.key)
          const platforms = platformsForTitle([...(context.performance_employees ?? []), ...context.employees].find(e => e.uuid === owner)?.job_title)
          const name = metadata.name || ref?.name || (person.key === 'unassigned' ? 'Chưa phân công / Chi phí chung' : 'Nhân sự lưu trong lịch sử')
          const code = metadata.employee_code || ref?.code
          return <tbody className="ads-person-group" key={person.key}>{metrics.map(([key, label], i) => <tr className={`ads-metric-${key}`} key={key}>
            {i === 0 && side && <td className="ledger-side ledger-side-person" rowSpan={4}><div className="ledger-side-box"><span className="ledger-side-index">{(current - 1) * pageSize + position + 1}</span><PlatformIcons platforms={platforms}/></div></td>}
            {i === 0 && metadata.new_code && <th className="ads-person ads-new-person" rowSpan={4} scope="rowgroup"><span className="ads-new-tag">Nhân sự mới</span><NewCodeName team={person.key.split('/')[0]} code={metadata.new_code} fixedFrom={metadata.fixed_from} canEdit={!sample && ['ceo', 'leader'].includes(context.role)}/><small>chạy từ {metadata.new_since ? metadata.new_since.split('-').reverse().slice(0, 2).join('/') : '—'}</small>{!sample && ['ceo', 'leader'].includes(context.role) && <NewCodePicker team={person.key.split('/')[0]} code={metadata.new_code}/>}</th>}
            {i === 0 && !metadata.new_code && <th className="ads-person" rowSpan={4} scope="rowgroup">{groupLabel === 'Team' ? <button type="button" className="ads-team-link" onClick={() => onEmployee(person.key)}>{name}</button> : groupLabel === 'Nhân sự' && owner && link.openable.has(owner) ? <a className="ads-person-name ads-person-open" href={link.href(owner)} title={`Mở báo cáo của ${name}`} onClick={e => link.open(e, owner)}>{name}</a> : <span className="ads-person-name">{name}</span>}<small hidden={groupLabel === 'Sản phẩm'}>{code || (person.key.endsWith('/__unassigned__') || person.key === 'unassigned' ? 'Chờ xác nhận nhân sự' : 'Chưa có mã ERP')}</small>{groupLabel === 'Sản phẩm' && person.key.endsWith('/unknown') ? <button className="ads-orders" type="button" aria-label={`Xem chi tiết ${name}`} onClick={() => onEmployee(person.key)}>Xem chi tiết</button>
              : !sheet && !sample && person.key !== 'unassigned' && (context.team_read_access || context.role !== 'ads' || person.key === context.employee_uuid) && <button className="ads-orders" type="button" aria-label={`Xem đơn của ${name}`} onClick={() => onEmployee(person.key)}>Xem đơn</button>}</th>}
            <th className="ads-metric" scope="row">{sheet && key === 'value' ? 'Doanh số' : label}</th>{amount(person, key, `${name} · Tổng kỳ`, true, {team: sheet ? person.key.split('/')[0] : '', employee: metadata.employee_uuid || ref?.uuid || (sheet ? person.key.split('/').at(-1)! : person.key), date: '', label: `${name} · Tổng kỳ`})}{days.map(day => <Fragment key={day}>{amount(index.get(`${person.key}/${dayISO(day)}`) ?? emptyCell, key, `${name} · ${dayLabel(day)}`, false, report.source === 'facebook_sheet' && !!metadata.employee_uuid && (groupLabel === 'Sản phẩm' || context.team_read_access || context.role !== 'ads' || person.key.split('/')[1] === context.employee_uuid) ? { account: report.selected_account, team: person.key.split('/')[0], employee: person.key.split('/')[1], date: dayISO(day), label: `${name} · ${dayLabel(day)}` } : undefined)}</Fragment>)}
          </tr>)}</tbody>
        })}
      </table>
    </div>
    {compact && <ReportHorizontalScroll target={ledger}/>}
    {!people.length && <div className="empty"><h3>Chưa có dữ liệu bán hàng phù hợp</h3><p>Kiểm tra bộ lọc hoặc nhập và xác nhận đơn, chi phí.</p></div>}
    <div className="ads-report-footer"><div className="report-footer-status"><span role="status">{inspection || ''}</span></div><div><label>{groupLabel} mỗi trang<select value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPage(1) }}>{[5, 10, 25, 50].map(size => <option key={size}>{size}</option>)}<option value={10000}>Tất cả</option></select></label><button disabled={current === 1} onClick={() => setPage(current - 1)} aria-label="Trang nhân sự trước">Trước</button><span>{current}/{pages}</span><button disabled={current === pages} onClick={() => setPage(current + 1)} aria-label="Trang nhân sự sau">Sau</button></div></div>
    {trace && <CpqcTrace cell={trace} onClose={() => setTrace(null)}/>}
  </div>
}
