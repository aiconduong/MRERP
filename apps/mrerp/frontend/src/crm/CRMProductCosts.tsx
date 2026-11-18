import { useState } from 'react'
import { createPortal } from 'react-dom'
import { sheetMoney, type ProductCosts } from './crm-api'
import './crm-ads-ledger.css'

// toolsTarget: render the Day/Product/Total controls into a host toolbar (Advertising page).
export function CRMProductCosts({ data, density, accountFilter = true, toolsTarget }: { data: ProductCosts; density: string; accountFilter?: boolean; toolsTarget?: HTMLElement | null }) {
  const [selected, setSelected] = useState('')
  const [page, setPage] = useState(1)
  const [day, setDay] = useState('')
  const [account, setAccount] = useState('')
  const accounts = [...new Set(data.details.map(row => row.account_name).filter((name): name is string => Boolean(name)))].sort((a,b) => a.localeCompare(b, 'vi', { numeric: true }))
  const dates = [...new Set(data.details.map(row => row.date))].sort()
  const dayLabel = (value: string) => `${value.slice(8)}/${value.slice(5,7)}`
  const rows = data.details.filter(row => (!selected || row.product === selected) && (!day || row.date === day) && (!account || row.account_name === account))
  const pages = Math.max(1, Math.ceil(rows.length / 50)), current = Math.min(page, pages)
  const summary = selected ? data.rows.find(row => row.name === selected) : data
  const dayTotal = rows.reduce((sum, row) => { const [whole, fraction = ''] = row.ad_cost.split('.'); return sum + BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0')) }, 0n)
  const shownTotal = day || account ? `${dayTotal / 1000000n}.${String(dayTotal % 1000000n).padStart(6, '0')}` : summary?.ad_cost
  const amount = (value: string | null | undefined) => value == null ? '—' : sheetMoney(value).replace(/\s*₫$/, '')
  const rate = (value: string) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 6 }).format(Number(value))
  // In the compact Advertising bar the note moves into the total's tooltip so the table keeps the height.
  const unassignedNote = data.unassigned_ad_cost && Number(data.unassigned_ad_cost) > 0 ? `Chưa phân bổ nhân sự: ${amount(data.unassigned_ad_cost)} đ · Đã giữ trong tổng Team, chưa nằm trong chi tiết sản phẩm.` : ''
  const tools = <div className="product-detail-tools"><label>Ngày<select aria-label="Ngày chi phí" value={day} onChange={e => { setDay(e.target.value); setPage(1) }}><option value="">{dates.length ? `Tất cả · ${dayLabel(dates[0])}–${dayLabel(dates[dates.length - 1])}` : 'Tất cả ngày'}</option>{dates.map(date => <option key={date} value={date}>{dayLabel(date)}</option>)}</select></label><label>Sản phẩm<select aria-label="Sản phẩm" value={selected} onChange={e => { setSelected(e.target.value); setPage(1) }}><option value="">Tất cả sản phẩm</option>{data.rows.map(row => <option key={row.name}>{row.name}</option>)}</select></label>{accountFilter && <label>Tài khoản chạy<select aria-label="Tài khoản chạy" value={account} onChange={e => { setAccount(e.target.value); setPage(1) }}><option value="">Tất cả tài khoản</option>{accounts.map(name => <option key={name} value={name}>{name}</option>)}</select></label>}<div className="product-period-total" title={unassignedNote || undefined}><span>{day ? `Tổng ngày ${dayLabel(day)}` : 'Tổng kỳ'}</span><strong>{amount(shownTotal)} đ</strong></div></div>
  return <div className={`crm-product-detail ads-${density}`}>
    {data.source_label && <p role="status">{data.source_label} · Tổng chi tiết độc lập với bảng nhân sự.</p>}
    {toolsTarget ? createPortal(tools, toolsTarget) : tools}
    <div className="ads-report-footer"><div><span>{rows.length} dòng</span><button disabled={current <= 1} onClick={() => setPage(current - 1)}>Trước</button><span>{current}/{pages}</span><button disabled={current >= pages} onClick={() => setPage(current + 1)}>Sau</button></div></div>
    {unassignedNote && !toolsTarget && <p className="ads-definition">{unassignedNote}</p>}
    <div className="product-detail-table" tabIndex={0} role="region" aria-label="Chi phí chi tiết theo ngày, sản phẩm và nhân sự">
      <table><caption className="sr-only">Chi phí theo ngày, sản phẩm, nhân sự và tài khoản chạy. Tổng kỳ không đổi khi chuyển trang.</caption>
        <colgroup><col className="product-date-col"/><col className="product-item-col"/><col className="product-person-col"/><col className="product-note-col"/><col className="product-cost-col"/><col className="product-rate-col"/><col className="product-account-col"/></colgroup>
        <thead><tr><th scope="col">Ngày</th><th scope="col">Sản phẩm (ITEM)</th><th scope="col">Nhân sự</th><th scope="col">Ghi chú</th><th scope="col" className="number">CPQC (VND)</th><th scope="col" className="number">CP Ads</th><th scope="col">Tài khoản chạy</th></tr></thead>
        <tbody>{rows.slice((current - 1) * 50, current * 50).map(row => <tr key={row.source_row || JSON.stringify([row.date,row.product,row.employee_uuid,row.currency,row.rate])}><td>{row.date.slice(8)}/{row.date.slice(5,7)}</td><th scope="row">{row.product}</th><td title={row.employee_name}>{row.employee_code || row.employee_name}</td><td>AGENCY</td><td className="number">{amount(row.ad_cost)}</td><td className="number">{row.ads_spend == null ? '—' : rate(row.ads_spend)}{row.currency && <small>{row.currency}</small>}</td><td>{row.account_name || '—'}</td></tr>)}</tbody>
      </table>
      {!rows.length && <p className="empty">{data.complete && data.ad_cost != null ? 'Không có dòng chi phí phát sinh trong kỳ.' : 'Chưa có dòng chi phí chi tiết trong nguồn đã lấy.'}</p>}
    </div>

  </div>
}
