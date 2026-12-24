import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { sheetMoney, type ProductCostDetail, type ProductCosts } from './crm-api'
import { Select } from '../ui/kit'
import { kit } from './report-ui'
import { cx } from '../ui/tw'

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
  for (let i = 0; i < text.length;) { let j = i; while (j < text.length && hit[j] === hit[i]) j++; out.push(hit[i] ? <mark key={i} className="rounded-[2px] bg-warning/30 p-0 text-inherit">{text.slice(i, j)}</mark> : text.slice(i, j)); i = j }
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
  const ads = Boolean(toolsTarget), comfortable = density === 'comfortable'
  const selectCls = cx('rounded-md px-2 text-[12px]!', ads ? 'h-[30px]' : 'h-8')
  const selectWrap = ads ? 'min-w-[120px] max-w-[230px] max-[700px]:w-full max-[700px]:max-w-none max-[700px]:min-w-0' : 'w-[360px] max-w-[65vw]'
  const filter = cx('flex min-w-0 items-center gap-2', ads ? 'text-[0px] max-[700px]:min-w-[125px] max-[700px]:flex-1' : 'text-[12px] text-ink-2')
  const tools = <div {...kit} className={cx('product-detail-tools tw', ads ? 'contents' : 'mb-3 flex flex-wrap items-center justify-between gap-4')}><label className={filter}>Ngày<Select wrapperClassName={selectWrap} className={selectCls} aria-label="Ngày chi phí" value={day} onChange={e => { setDay(e.target.value); setPage(1) }}><option value="">{dates.length ? `Tất cả · ${dayLabel(dates[0])}–${dayLabel(dates[dates.length - 1])}` : 'Tất cả ngày'}</option>{dates.map(date => <option key={date} value={date}>{dayLabel(date)}</option>)}</Select></label><label className={filter}>Sản phẩm<Select wrapperClassName={selectWrap} className={selectCls} aria-label="Sản phẩm" value={selected} onChange={e => { setSelected(e.target.value); setPage(1) }}><option value="">Tất cả sản phẩm</option>{data.rows.map(row => <option key={row.name}>{row.name}</option>)}</Select></label>{accountFilter && <label className={filter}>Tài khoản chạy<Select wrapperClassName={selectWrap} className={selectCls} aria-label="Tài khoản chạy" value={account} onChange={e => { setAccount(e.target.value); setPage(1) }}><option value="">Tất cả tài khoản</option>{accounts.map(name => <option key={name} value={name}>{name}</option>)}</Select></label>}{toolsTarget && <div className={`product-search${query ? ' has-query' : ''} relative w-[220px] flex-none max-[700px]:order-first max-[700px]:w-full max-[700px]:flex-[1_1_100%]`} role="search"><svg className="pointer-events-none absolute top-1/2 left-[9px] size-3.5 -translate-y-1/2 text-ink-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    {/* Read-only until the user's own focus, so the browser never autofills a saved login here (as on Cấu hình kết nối). */}
    <input className="h-[30px] w-full rounded-md border border-line-2 bg-surface pr-[26px] pl-[30px] text-[12px] text-ink shadow-xs outline-none placeholder:text-ink-3 focus:border-primary focus:shadow-ring" type="text" value={query} placeholder="Tìm sản phẩm, nhân sự, tài khoản…" aria-label="Tìm trong bảng" autoComplete="off" name="crm-ads-search"
      data-lpignore="true" data-1p-ignore="true" data-form-type="other" spellCheck={false} readOnly={!armed}
      onFocus={() => setArmed(true)} onPointerDown={() => setArmed(true)}
      onChange={e => { if (document.activeElement !== e.target) return; setQuery(e.target.value); setPage(1) }}
      onKeyDown={e => { if (e.key === 'Escape') { setQuery(''); setPage(1) } }}/>
    {query && <button className="absolute top-1/2 right-[3px] grid size-6 -translate-y-1/2 cursor-pointer place-items-center rounded text-[16px] leading-none text-ink-3 hover:bg-surface-2 hover:text-ink" type="button" aria-label="Xóa tìm" onClick={() => { setQuery(''); setPage(1) }}>×</button>}</div>}
  <div className={cx('product-period-total flex items-baseline gap-1.5 whitespace-nowrap tabular-nums', ads ? 'ml-1.5 text-[11px] text-ink-2 max-[700px]:col-span-full max-[700px]:m-0' : 'gap-2.5 text-[12px] text-ink-2')} title={unassignedNote || undefined}><span>{terms.length ? 'Tổng tìm thấy' : day ? `Tổng ngày ${dayLabel(day)}` : 'Tổng kỳ'}</span><strong className={cx('font-semibold text-ink', ads ? 'text-[16px]' : 'text-[18px]')}>{amount(shownTotal)} đ</strong></div></div>
  const pager = 'inline-flex cursor-pointer items-center rounded-md border border-line-2 bg-surface px-2 text-[11px] font-medium text-ink shadow-xs hover:enabled:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50'
  const cell = (head: boolean, number = false) => cx('border-0 border-r border-b border-solid border-line text-left align-middle [overflow-wrap:anywhere] last:border-r-0', ads ? 'px-2.5 py-1.5' : comfortable ? 'px-3 py-4' : 'px-3 py-2.5',
    head ? 'sticky top-0 z-[2] bg-surface-2 text-[11px] font-medium text-ink-2' : 'bg-surface text-ink group-hover/row:bg-surface-2 group-[.manual-cost-row]/row:bg-[color-mix(in_srgb,var(--color-warning)_5%,var(--color-surface))] group-[.manual-cost-row]/row:group-hover/row:bg-[color-mix(in_srgb,var(--color-warning)_10%,var(--color-surface))]',
    number && 'text-right whitespace-nowrap')
  const icon = 'ml-1 inline-flex size-7 cursor-pointer items-center justify-center rounded-lg border border-line-2 bg-surface shadow-xs hover:bg-surface-2 [&_svg]:size-[15px]'
  return <div {...kit} className={cx(`crm-product-detail ads-${density}`, 'tw min-w-0', ads ? 'flex min-h-0 flex-1 flex-col' : 'p-3')}>
    {data.source_label && <p className="mb-2 text-[12px] text-ink-2" role="status">{data.source_label} · Tổng chi tiết độc lập với bảng nhân sự.</p>}
    {toolsTarget ? createPortal(tools, toolsTarget) : tools}
    <div className={cx('ads-report-footer flex flex-none flex-wrap items-center justify-between gap-3 text-[11px] text-ink-3', ads ? 'order-2 min-h-[30px] py-[3px]' : 'mt-2.5 border-t border-line py-2')}><div className="flex flex-wrap items-center gap-2 tabular-nums"><span>{terms.length ? `${rows.length}/${filtered.length} dòng khớp` : `${rows.length} dòng`}</span><button className={cx(pager, ads ? 'h-[26px]' : 'h-7')} disabled={current <= 1} onClick={() => setPage(current - 1)}>Trước</button><span>{current}/{pages}</span><button className={cx(pager, ads ? 'h-[26px]' : 'h-7')} disabled={current >= pages} onClick={() => setPage(current + 1)}>Sau</button></div></div>
    {unassignedNote && !toolsTarget && <p className="ads-definition my-2 text-[12px] text-ink-3">{unassignedNote}</p>}
    <div className={cx('product-detail-table overflow-auto rounded-lg border border-line bg-surface outline-none [scrollbar-color:var(--color-line-2)_transparent] [scrollbar-width:thin] focus-visible:shadow-ring',
      ads ? 'min-h-[100px] flex-1 [.crm-advertising-frame:fullscreen_&]:h-[calc(100dvh-220px)]' : 'max-h-[65dvh] min-h-[220px] [.crm-sales-fullscreen_&]:max-h-[calc(100dvh-290px)]')} tabIndex={0} role="region" aria-label="Chi phí chi tiết theo ngày, sản phẩm và nhân sự">
      <table className={cx('w-full table-fixed border-separate border-spacing-0 tabular-nums', ads ? 'min-w-[1050px] text-[13px]' : 'min-w-[850px] text-[12px]')}><caption className="sr-only">Chi phí theo ngày, sản phẩm, nhân sự và tài khoản chạy. Tổng kỳ không đổi khi chuyển trang.</caption>
        <colgroup><col className={cx('product-date-col', ads ? 'w-[70px]' : 'w-[76px]')}/><col className={cx('product-item-col', ads ? 'w-auto' : 'w-[36%]')}/><col className={cx('product-person-col', ads ? 'w-28' : 'w-[120px]')}/><col className={cx('product-note-col', ads ? 'w-[85px]' : 'w-[90px]')}/><col className={cx('product-cost-col', ads ? 'w-[145px]' : 'w-[140px]')}/><col className={cx('product-rate-col', ads ? 'w-[115px]' : 'w-[140px]')}/><col className={cx('product-account-col', ads ? 'w-[155px]' : 'w-40')}/>{actions && <col className="product-action-col w-[84px]"/>}</colgroup>
        <thead><tr><th className={cell(true)} scope="col">Ngày</th><th className={cell(true)} scope="col">Sản phẩm (ITEM)</th><th className={cell(true)} scope="col">Nhân sự</th><th className={cell(true)} scope="col">Ghi chú</th><th scope="col" className={cx('number', cell(true, true))}>CPQC (VND)</th><th scope="col" className={cx('number', cell(true, true))}>CP Ads</th><th className={cell(true)} scope="col">Tài khoản chạy</th>{actions && <th className={cell(true)} scope="col"><span className="sr-only">Thao tác</span></th>}</tr></thead>
        <tbody>{rows.slice((current - 1) * 50, current * 50).map(row => { const editable = Boolean(manual?.canChange(row)); return <tr key={row.source_row || JSON.stringify([row.date,row.product,row.employee_uuid,row.currency,row.rate])} className={cx(row.manual ? 'manual-cost-row' : undefined, 'group/row', editable && 'max-[600px]:cursor-pointer')} onClick={editable ? e => { if (!(e.target as HTMLElement).closest('button')) manual!.onEdit(row) } : undefined}><td className={cell(false)}>{row.date.slice(8)}/{row.date.slice(5,7)}</td><th className={cx(cell(false), 'font-medium')} scope="row">{marked(row.product, terms)}{row.manual && <span className="manual-cost-tag ml-2 inline-block rounded-full border border-warning/30 bg-warning-transparent px-1.5 py-px align-[1px] text-[11px] font-semibold whitespace-nowrap text-warning">{marked('Nhập tay', terms)}</span>}</th><td className={cell(false)} title={row.employee_name}>{marked(row.employee_code || row.employee_name || '', terms)}</td><td className={cell(false)}>{marked(row.note || 'AGENCY', terms)}</td><td className={cx('number', cell(false, true))}>{amount(row.ad_cost)}</td><td className={cx('number', cell(false, true))}>{row.ads_spend == null ? '—' : rate(row.ads_spend)}{row.currency && <small className={cx('text-[10px] text-ink-3', ads ? 'ml-1 inline' : 'mt-[3px] block')}>{row.currency}</small>}</td><td className={cell(false)}>{row.account_name ? marked(row.account_name, terms) : '—'}</td>{actions && <td className={cx('manual-cost-actions', cell(false, true), 'pr-2.5')}>{editable && <><button type="button" className={icon} aria-label={`Sửa dòng ${row.product} ${row.date}`} onClick={() => manual!.onEdit(row)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z"/></svg></button><button type="button" className={cx('manual-cost-delete', icon, 'text-danger')} aria-label={`Xóa dòng ${row.product} ${row.date}`} onClick={() => manual!.onDelete(row)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg></button></>}</td>}</tr> })}</tbody>
      </table>
      {!rows.length && <p className="empty px-4 py-10 text-center text-[13px] text-ink-3">{terms.length && filtered.length ? `Không có dòng nào khớp "${query.trim()}".` : data.complete && data.ad_cost != null ? 'Không có dòng chi phí phát sinh trong kỳ.' : 'Chưa có dòng chi phí chi tiết trong nguồn đã lấy.'}</p>}
    </div>

  </div>
}
