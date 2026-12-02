import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { sheetMoney, type ProductCostDetail, type ProductCosts } from './crm-api'
import './crm-ads-ledger.css'

// User 28/11/2026: a search box on the Quảng cáo bar (toolsTarget only, not Báo cáo). It filters the rows already loaded; no accents needed, every word
// must match (product, person, note, account, "nhập tay").
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()
const words = (q: string) => fold(q).trim().split(/\s+/).filter(Boolean)
function marked(text: string, terms: string[]): ReactNode {
  if (!terms.length) return text
  // Fold one character at a time so positions match the shown text ("Hạt điều" → "hat dieu").
  const folded = Array.from(text, c => fold(c).slice(0, 1) || ' ').join(''), hit = new Array<boolean>(text.length).fill(false)
  if (folded.length !== text.length) return text
  for (const t of terms) for (let i = folded.indexOf(t); i >= 0; i = folded.indexOf(t, i + 1)) hit.fill(true, i, i + t.length)
  const out: ReactNode[] = []
  for (let i = 0; i < text.length;) { let j = i; while (j < text.length && hit[j] === hit[i]) j++; out.push(hit[i] ? <mark key={i}>{text.slice(i, j)}</mark> : text.slice(i, j)); i = j }
  return out
}

// toolsTarget: render the Day/Product/Total controls into a host toolbar (Advertising page).
// ADR-0112: `manual` lets the Quảng cáo page edit typed rows; synced rows never get the controls.
export function CRMProductCosts({ data, density, accountFilter = true, toolsTarget, manual }: { data: ProductCosts; density: string; accountFilter?: boolean; toolsTarget?: HTMLElement | null; manual?: { canChange: (row: ProductCostDetail) => boolean; onEdit: (row: ProductCostDetail) => void; onDelete: (row: ProductCostDetail) => void } }) {
  const [selected, setSelected] = useState('')
  const [page, setPage] = useState(1)
  const [day, setDay] = useState('')
  const [account, setAccount] = useState('')
  const [query, setQuery] = useState(''), [armed, setArmed] = useState(false)
  const terms = words(query)
  const accounts = [...new Set(data.details.map(row => row.account_name).filter((name): name is string => Boolean(name)))].sort((a,b) => a.localeCompare(b, 'vi', { numeric: true }))
  const dates = [...new Set(data.details.map(row => row.date))].sort()
  const dayLabel = (value: string) => `${value.slice(8)}/${value.slice(5,7)}`
  const filtered = data.details.filter(row => (!selected || row.product === selected) && (!day || row.date === day) && (!account || row.account_name === account))
  const rows = terms.length ? filtered.filter(row => { const hay = fold([row.product, row.employee_code, row.employee_name, row.note || 'AGENCY', row.account_name, row.manual ? 'nhập tay' : ''].join(' ')); return terms.every(t => hay.includes(t)) }) : filtered
  const pages = Math.max(1, Math.ceil(rows.length / 50)), current = Math.min(page, pages)
  const summary = selected ? data.rows.find(row => row.name === selected) : data
  const dayTotal = rows.reduce((sum, row) => { const [whole, fraction = ''] = row.ad_cost.split('.'); return sum + BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0')) }, 0n)
  const shownTotal = day || account || terms.length ? `${dayTotal / 1000000n}.${String(dayTotal % 1000000n).padStart(6, '0')}` : summary?.ad_cost
  const amount = (value: string | null | undefined) => value == null ? '—' : sheetMoney(value).replace(/\s*₫$/, '')
  const rate = (value: string) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 6 }).format(Number(value))
  // In the compact Advertising bar the note moves into the total's tooltip so the table keeps the height.
  const unassignedNote = data.unassigned_ad_cost && Number(data.unassigned_ad_cost) > 0 ? `Chưa phân bổ nhân sự: ${amount(data.unassigned_ad_cost)} đ · Đã giữ trong tổng Team, chưa nằm trong chi tiết sản phẩm.` : ''
  const actions = Boolean(manual) && data.details.some(row => manual!.canChange(row))
  const tools = <div className="product-detail-tools"><label>Ngày<select aria-label="Ngày chi phí" value={day} onChange={e => { setDay(e.target.value); setPage(1) }}><option value="">{dates.length ? `Tất cả · ${dayLabel(dates[0])}–${dayLabel(dates[dates.length - 1])}` : 'Tất cả ngày'}</option>{dates.map(date => <option key={date} value={date}>{dayLabel(date)}</option>)}</select></label><label>Sản phẩm<select aria-label="Sản phẩm" value={selected} onChange={e => { setSelected(e.target.value); setPage(1) }}><option value="">Tất cả sản phẩm</option>{data.rows.map(row => <option key={row.name}>{row.name}</option>)}</select></label>{accountFilter && <label>Tài khoản chạy<select aria-label="Tài khoản chạy" value={account} onChange={e => { setAccount(e.target.value); setPage(1) }}><option value="">Tất cả tài khoản</option>{accounts.map(name => <option key={name} value={name}>{name}</option>)}</select></label>}{toolsTarget && <div className={`product-search${query ? ' has-query' : ''}`} role="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    {/* Read-only until the user's own focus, so the browser never autofills a saved login here (as on Cấu hình kết nối). */}
    <input type="text" value={query} placeholder="Tìm sản phẩm, nhân sự, tài khoản…" aria-label="Tìm trong bảng" autoComplete="off" name="crm-ads-search"
      data-lpignore="true" data-1p-ignore="true" data-form-type="other" spellCheck={false} readOnly={!armed}
      onFocus={() => setArmed(true)} onPointerDown={() => setArmed(true)}
      onChange={e => { if (document.activeElement !== e.target) return; setQuery(e.target.value); setPage(1) }}
      onKeyDown={e => { if (e.key === 'Escape') { setQuery(''); setPage(1) } }}/>
    {query && <button type="button" aria-label="Xóa tìm" onClick={() => { setQuery(''); setPage(1) }}>×</button>}</div>}
  <div className="product-period-total" title={unassignedNote || undefined}><span>{terms.length ? 'Tổng tìm thấy' : day ? `Tổng ngày ${dayLabel(day)}` : 'Tổng kỳ'}</span><strong>{amount(shownTotal)} đ</strong></div></div>
  return <div className={`crm-product-detail ads-${density}`}>
    {data.source_label && <p role="status">{data.source_label} · Tổng chi tiết độc lập với bảng nhân sự.</p>}
    {toolsTarget ? createPortal(tools, toolsTarget) : tools}
    <div className="ads-report-footer"><div><span>{terms.length ? `${rows.length}/${filtered.length} dòng khớp` : `${rows.length} dòng`}</span><button disabled={current <= 1} onClick={() => setPage(current - 1)}>Trước</button><span>{current}/{pages}</span><button disabled={current >= pages} onClick={() => setPage(current + 1)}>Sau</button></div></div>
    {unassignedNote && !toolsTarget && <p className="ads-definition">{unassignedNote}</p>}
    <div className="product-detail-table" tabIndex={0} role="region" aria-label="Chi phí chi tiết theo ngày, sản phẩm và nhân sự">
      <table><caption className="sr-only">Chi phí theo ngày, sản phẩm, nhân sự và tài khoản chạy. Tổng kỳ không đổi khi chuyển trang.</caption>
        <colgroup><col className="product-date-col"/><col className="product-item-col"/><col className="product-person-col"/><col className="product-note-col"/><col className="product-cost-col"/><col className="product-rate-col"/><col className="product-account-col"/>{actions && <col className="product-action-col"/>}</colgroup>
        <thead><tr><th scope="col">Ngày</th><th scope="col">Sản phẩm (ITEM)</th><th scope="col">Nhân sự</th><th scope="col">Ghi chú</th><th scope="col" className="number">CPQC (VND)</th><th scope="col" className="number">CP Ads</th><th scope="col">Tài khoản chạy</th>{actions && <th scope="col"><span className="sr-only">Thao tác</span></th>}</tr></thead>
        <tbody>{rows.slice((current - 1) * 50, current * 50).map(row => { const editable = Boolean(manual?.canChange(row)); return <tr key={row.source_row || JSON.stringify([row.date,row.product,row.employee_uuid,row.currency,row.rate])} className={row.manual ? 'manual-cost-row' : undefined} onClick={editable ? e => { if (!(e.target as HTMLElement).closest('button')) manual!.onEdit(row) } : undefined}><td>{row.date.slice(8)}/{row.date.slice(5,7)}</td><th scope="row">{marked(row.product, terms)}{row.manual && <span className="manual-cost-tag">{marked('Nhập tay', terms)}</span>}</th><td title={row.employee_name}>{marked(row.employee_code || row.employee_name || '', terms)}</td><td>{marked(row.note || 'AGENCY', terms)}</td><td className="number">{amount(row.ad_cost)}</td><td className="number">{row.ads_spend == null ? '—' : rate(row.ads_spend)}{row.currency && <small>{row.currency}</small>}</td><td>{row.account_name ? marked(row.account_name, terms) : '—'}</td>{actions && <td className="manual-cost-actions">{editable && <><button type="button" aria-label={`Sửa dòng ${row.product} ${row.date}`} onClick={() => manual!.onEdit(row)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z"/></svg></button><button type="button" className="manual-cost-delete" aria-label={`Xóa dòng ${row.product} ${row.date}`} onClick={() => manual!.onDelete(row)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg></button></>}</td>}</tr> })}</tbody>
      </table>
      {!rows.length && <p className="empty">{terms.length && filtered.length ? `Không có dòng nào khớp "${query.trim()}".` : data.complete && data.ad_cost != null ? 'Không có dòng chi phí phát sinh trong kỳ.' : 'Chưa có dòng chi phí chi tiết trong nguồn đã lấy.'}</p>}
    </div>

  </div>
}
