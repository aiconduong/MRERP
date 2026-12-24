import { Fragment, useEffect, useState } from 'react'
import { request } from '../api'
import { sheetMoney } from './crm-api'
import { OrderOverlay } from './OrderOverlay'
import { AppIcon } from '../components/AppIcon'
import { Button, Select, Skeleton, control } from '../ui/kit'
import { cx } from '../ui/tw'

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
  const th = 'sticky top-0 z-[1] h-9 border-b border-line bg-surface-2 px-3 text-left align-middle text-[11px] font-medium whitespace-nowrap text-ink-2'
  const td = 'border-b border-line px-3 py-2 align-middle text-[13px] text-ink-2'
  const num = 'text-right tabular-nums whitespace-nowrap'
  const tag = { err: 'bg-danger-transparent text-danger', warn: 'bg-warning-transparent text-warning', gray: 'bg-surface-2 text-ink-2 ring-1 ring-inset ring-line' }
  const fact = (label: string, value: string) => <div className="grid gap-1 rounded-xl border border-line bg-surface px-3.5 py-2.5 shadow-xs"><small className="text-xs text-ink-3">{label}</small><strong className="text-[17px] leading-tight font-semibold tracking-tight text-ink tabular-nums">{value}</strong></div>
  return <OrderOverlay title="Chưa xác định sản phẩm" onClose={onClose} wide kit>
    <div className="unknown-product grid gap-3 p-5 max-sm:p-4">
      {error && <p role="alert" className="rounded-ctl border border-danger/20 bg-danger-transparent px-3.5 py-2 text-[13px] text-danger">{error}</p>}
      {!data && !error && <div role="status" className="grid gap-2"><span className="text-[13px] text-ink-3">Đang tải chi tiết…</span><div className="grid grid-cols-3 gap-2.5 max-sm:grid-cols-1">{[0, 1, 2].map(i => <Skeleton key={i} className="h-16 rounded-xl"/>)}</div><Skeleton className="h-40 rounded-xl"/></div>}
      {notice && <p role="status" className="unknown-note rounded-ctl border border-success/20 bg-success-transparent px-3.5 py-2 text-[13px] text-success">{notice}</p>}
      {data && part && <>
        <div className="unknown-summary grid grid-cols-[repeat(3,minmax(0,1fr))_auto] items-center gap-2.5 max-sm:grid-cols-1">
          {fact('Đơn chưa gán sản phẩm', `${data.sales.count} đơn · ${sheetMoney(data.sales.amount)}`)}
          {fact('CPQC chưa gán sản phẩm', sheetMoney(data.costs.amount))}
          {fact('Nhóm cần xử lý', `${data.sales.groups.length + data.costs.groups.length} nhóm`)}
          <Button icon="download" size="sm" onClick={() => download(data)}>Tải Excel</Button>
        </div>
        <div className="inline-flex h-9 w-max max-w-full items-center gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5" role="tablist" aria-label="Phần chưa xác định">
          {([['sales', `Doanh số (${data.sales.count} đơn)`], ['costs', `CPQC (${data.costs.count} campaign)`]] as const).map(([key, text]) =>
            <button key={key} role="tab" aria-pressed={tab === key} aria-selected={tab === key} onClick={() => setTab(key)} className={cx('inline-flex h-full cursor-pointer items-center rounded-md px-3 text-[13px] font-medium whitespace-nowrap transition-colors', tab === key ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-2 hover:text-ink')}>{text}</button>)}
        </div>
        <div className="overflow-auto rounded-xl border border-line"><table className="unknown-groups w-full min-w-[640px] border-separate border-spacing-0">
          <thead><tr><th className={th}>{tab === 'sales' ? 'Sản phẩm ghi trên đơn' : 'Sản phẩm đọc từ tên campaign'}</th><th className={th}>Lý do</th><th className={cx(th, 'text-right')}>{tab === 'sales' ? 'Số đơn' : 'Campaign'}</th><th className={cx(th, 'text-right')}>{tab === 'sales' ? 'Doanh số (90%)' : 'CPQC'}</th></tr></thead>
          <tbody>{part.groups.map((g, i) => { const k = `${tab}-${i}`, expanded = open.has(k); return <Fragment key={k}>
            <tr className="unknown-group bg-surface-2/60"><td className={cx(td, 'font-semibold text-ink')}><button className="inline-flex cursor-pointer items-center gap-1.5 text-left font-semibold text-ink hover:text-primary" aria-expanded={expanded} onClick={() => toggle(k)}><span className={cx('text-ink-3 transition-transform', expanded && 'rotate-90')} aria-hidden="true"><AppIcon name="chevronRight" size={14}/></span>{g.raw || '(trống)'}</button>
              {assigning === k && <div className="unknown-assign mt-2 flex flex-wrap items-center gap-1.5 font-normal"><Select aria-label={`Gán ${g.raw} vào sản phẩm`} value={product} onChange={e => setProduct(e.target.value)} wrapperClassName="min-w-[200px]" className={cx(control, 'h-8 cursor-pointer text-[13px]!')}><option value="">Chọn sản phẩm…</option>{data.products.map(p => <option key={p.uuid} value={p.uuid}>{p.name}</option>)}</Select><Button variant="primary" size="sm" disabled={!product || busy} onClick={() => void assign(g)}>{busy ? 'Đang gán…' : 'Gán'}</Button><Button size="sm" variant="ghost" onClick={() => setAssigning('')}>Hủy</Button></div>}</td>
              <td className={td}><span className={cx('inline-flex h-[22px] items-center rounded-full px-2 text-xs font-medium', tag[tone(g.reason_code) as keyof typeof tag])}>{g.reason}</span>{g.assignable && data.can_assign && assigning !== k && <button className="ml-2 cursor-pointer text-[13px] font-medium text-primary hover:underline" onClick={() => { setAssigning(k); setProduct('') }}>Gán vào sản phẩm…</button>}</td>
              <td className={cx(td, num)}>{g.count || '—'}</td><td className={cx(td, num, 'font-medium text-ink')}>{sheetMoney(g.amount)}{g.gross && <small className="block text-xs font-normal text-ink-3">Giá đơn {sheetMoney(g.gross)}</small>}</td></tr>
            {expanded && g.rows.map((r, j) => <tr key={j} className="unknown-row"><td className={cx(td, 'pl-9')}><code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-ink">{r.label}</code>{r.detail && <small className="mt-0.5 block text-xs text-ink-3">{r.detail}</small>}</td><td className={td}>{[r.employee, r.date].filter(Boolean).join(' · ') || '—'}</td><td className={td}></td><td className={cx(td, num)}>{sheetMoney(r.amount)}</td></tr>)}
          </Fragment> })}</tbody>
          <tfoot><tr><th colSpan={2} className="h-10 bg-surface-2 px-3 text-left text-[13px] font-semibold text-ink">Tổng</th><th className={cx('h-10 bg-surface-2 px-3 text-[13px] font-semibold text-ink', num)}>{part.count}</th><th className={cx('h-10 bg-surface-2 px-3 text-[13px] font-semibold text-ink', num)}>{sheetMoney(part.amount)}</th></tr></tfoot>
        </table>
        {!part.groups.length && <p className="px-4 py-8 text-center text-[13px] text-ink-3">Không có khoản nào chưa xác định.</p>}</div>
        <p className={cx(part.matches ? 'unknown-check ok border-success/20 bg-success-transparent text-success' : 'unknown-check err border-danger/20 bg-danger-transparent text-danger', 'rounded-ctl border px-3.5 py-2 text-[13px] font-semibold')}>{part.matches
          ? `✓ Tổng khớp dòng “Chưa xác định sản phẩm”: ${sheetMoney(tab === 'sales' ? data.report.value : data.report.ad_cost)}`
          : `Chưa khớp với dòng trên bảng (${sheetMoney(tab === 'sales' ? data.report.value : data.report.ad_cost)}). Tải lại bảng rồi mở lại.`}</p>
        
      </>}
    </div>
  </OrderOverlay>
}
