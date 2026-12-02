import { Fragment, useEffect, useState } from 'react'
import { request } from '../api'
import { sheetMoney } from './crm-api'
import { OrderOverlay } from './OrderOverlay'

// What sits in "Chưa xác định sản phẩm": grouped by the product written on the order / campaign,
// with a plain reason, so accounting can reconcile it against the report row.
type Row = { kind: 'order' | 'sheet' | 'campaign' | 'unassigned'; label: string; detail: string; employee: string; date: string; amount: string; gross?: string }
type Group = { raw: string; reason_code: string; reason: string; assignable: boolean; count: number; amount: string; gross?: string; rows: Row[] }
type Part = { count: number; amount: string; gross?: string; groups: Group[]; matches: boolean }
type Product = { uuid: string; name: string; version: number }
export type UnknownBreakdown = { team: string; from: string; to: string; report: { count: number; value: string; gross: string; ad_cost: string }; sales: Part; costs: Part; can_assign: boolean; products: Product[] }
const url = '/api/v1/crm/reports/products/unknown/'
const tone = (code: string) => ['unknown_product', 'explicit_product_unmapped', 'ambiguous_alias'].includes(code) ? 'err' : ['sheet_no_product', 'unassigned_cost'].includes(code) ? 'gray' : 'warn'
const valid = (r: unknown): r is UnknownBreakdown => !!r && typeof r === 'object' && !!(r as UnknownBreakdown).sales && Array.isArray((r as UnknownBreakdown).sales.groups)

function download(data: UnknownBreakdown) {
  const cell = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const lines = [['Phần', 'Sản phẩm ghi nhận', 'Lý do', 'Nguồn', 'Chi tiết', 'Nhân sự', 'Ngày', 'Số tiền', 'Giá trị đơn'].map(cell).join(',')]
  for (const [part, label] of [[data.sales, 'Doanh số'], [data.costs, 'CPQC']] as const)
    for (const g of part.groups) for (const r of g.rows)
      lines.push([label, g.raw || '(trống)', g.reason, r.label, r.detail, r.employee, r.date, r.amount, r.gross ?? ''].map(cell).join(','))
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }))
  link.download = `chua-xac-dinh-san-pham-${data.from}-${data.to}.csv`; link.click(); URL.revokeObjectURL(link.href)
}

export function UnknownProductDetail({ query, onClose, onAssigned }: { query: string; onClose: () => void; onAssigned: () => void }) {
  const [data, setData] = useState<UnknownBreakdown | null>(null), [error, setError] = useState(''), [tab, setTab] = useState<'sales' | 'costs'>('sales')
  const [open, setOpen] = useState<Set<string>>(() => new Set()), [assigning, setAssigning] = useState(''), [product, setProduct] = useState('')
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [version, setVersion] = useState(0)
  useEffect(() => {
    let live = true; setError('')
    request<UnknownBreakdown>(`${url}?${query}`, { headers: { 'X-Report-Fresh': '1' } }).then(r => { if (!live) return; if (valid(r)) setData(r); else setError('Phản hồi không hợp lệ.') })
      .catch(e => { if (live) setError(e instanceof Error ? e.message : 'Không tải được chi tiết.') })
    return () => { live = false }
  }, [query, version])
  async function assign(group: Group) {
    const target = data?.products.find(p => p.uuid === product)
    if (!data || !target) return
    setBusy(true); setError('')
    try {
      await request('/api/v1/crm/reports/products/aliases/', { method: 'POST', body: JSON.stringify({ team: data.team, product: target.uuid, alias: group.raw, version: target.version }) })
      setNotice(`Đã gán “${group.raw}” vào ${target.name}.`); setAssigning(''); setProduct(''); setVersion(v => v + 1); onAssigned()
    } catch (e) { setError(e instanceof Error ? e.message : 'Chưa gán được.') }
    finally { setBusy(false) }
  }
  const part = data ? data[tab] : null
  const toggle = (k: string) => setOpen(v => { const n = new Set(v); if (n.has(k)) n.delete(k); else n.add(k); return n })
  return <OrderOverlay title="Chưa xác định sản phẩm" onClose={onClose} wide>
    <div className="unknown-product">
      {error && <p role="alert" className="crm-error">{error}</p>}
      {!data && !error && <p role="status">Đang tải chi tiết…</p>}
      {notice && <p role="status" className="unknown-note">{notice}</p>}
      {data && part && <>
        <div className="unknown-summary">
          <div><small>Đơn chưa gán sản phẩm</small><strong>{data.sales.count} đơn · {sheetMoney(data.sales.amount)}</strong></div>
          <div><small>CPQC chưa gán sản phẩm</small><strong>{sheetMoney(data.costs.amount)}</strong></div>
          <div><small>Nhóm cần xử lý</small><strong>{data.sales.groups.length + data.costs.groups.length} nhóm</strong></div>
          <button onClick={() => download(data)}>Tải Excel</button>
        </div>
        <div className="wc-tabs" role="tablist" aria-label="Phần chưa xác định">
          <button role="tab" aria-pressed={tab === 'sales'} aria-selected={tab === 'sales'} onClick={() => setTab('sales')}>Doanh số ({data.sales.count} đơn)</button>
          <button role="tab" aria-pressed={tab === 'costs'} aria-selected={tab === 'costs'} onClick={() => setTab('costs')}>CPQC ({data.costs.count} campaign)</button>
        </div>
        <div className="table-wrap"><table className="unknown-groups">
          <thead><tr><th>{tab === 'sales' ? 'Sản phẩm ghi trên đơn' : 'Sản phẩm đọc từ tên campaign'}</th><th>Lý do</th><th className="number">{tab === 'sales' ? 'Số đơn' : 'Campaign'}</th><th className="number">{tab === 'sales' ? 'Doanh số (90%)' : 'CPQC'}</th></tr></thead>
          <tbody>{part.groups.map((g, i) => { const k = `${tab}-${i}`, expanded = open.has(k); return <Fragment key={k}>
            <tr className="unknown-group"><td><button className="wc-toggle" aria-expanded={expanded} onClick={() => toggle(k)}>{g.raw || '(trống)'}</button>
              {assigning === k && <div className="unknown-assign"><select aria-label={`Gán ${g.raw} vào sản phẩm`} value={product} onChange={e => setProduct(e.target.value)}><option value="">Chọn sản phẩm…</option>{data.products.map(p => <option key={p.uuid} value={p.uuid}>{p.name}</option>)}</select><button className="crm-primary" disabled={!product || busy} onClick={() => void assign(g)}>{busy ? 'Đang gán…' : 'Gán'}</button><button onClick={() => setAssigning('')}>Hủy</button></div>}</td>
              <td><span className={`cpqc-tag ${tone(g.reason_code)}`}>{g.reason}</span>{g.assignable && data.can_assign && assigning !== k && <button className="wc-link" onClick={() => { setAssigning(k); setProduct('') }}>Gán vào sản phẩm…</button>}</td>
              <td className="number">{g.count || '—'}</td><td className="number">{sheetMoney(g.amount)}{g.gross && <small>Giá đơn {sheetMoney(g.gross)}</small>}</td></tr>
            {expanded && g.rows.map((r, j) => <tr key={j} className="unknown-row"><td><code>{r.label}</code>{r.detail && <small>{r.detail}</small>}</td><td>{[r.employee, r.date].filter(Boolean).join(' · ') || '—'}</td><td></td><td className="number">{sheetMoney(r.amount)}</td></tr>)}
          </Fragment> })}</tbody>
          <tfoot><tr><th colSpan={2}>Tổng</th><th className="number">{part.count}</th><th className="number">{sheetMoney(part.amount)}</th></tr></tfoot>
        </table></div>
        {!part.groups.length && <p className="empty">Không có khoản nào chưa xác định.</p>}
        <p className={part.matches ? 'unknown-check ok' : 'unknown-check err'}>{part.matches
          ? `✓ Tổng khớp dòng “Chưa xác định sản phẩm”: ${sheetMoney(tab === 'sales' ? data.report.value : data.report.ad_cost)}`
          : `Chưa khớp với dòng trên bảng (${sheetMoney(tab === 'sales' ? data.report.value : data.report.ad_cost)}). Tải lại bảng rồi mở lại.`}</p>
        {tab === 'sales' && <small className="unknown-hint">Doanh số hiển thị 90% như bảng Tổng hợp sản phẩm; “Giá đơn” là giá trị gốc của đơn.</small>}
      </>}
    </div>
  </OrderOverlay>
}
