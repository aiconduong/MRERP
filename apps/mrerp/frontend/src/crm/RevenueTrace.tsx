import { Fragment, useEffect, useRef, useState } from 'react'
import { request } from '../api'
import { sheetMoney } from './crm-api'
import type { CpqcCell } from './CpqcTrace'
import './revenue-trace.css'

type Row = { id: string; display_id: string; placed_at: string; page_name: string; page_url?: string; page_id: string; product: string; amount: string | null; currency: string; shipping_fee: string | null; customer_name?: string; channel: string; receive_count: number | null; received_at: string | null; price_mode: string }
type Trace = { source: string; amount: string | null; count: number | null; priced?: number; rows: Row[]; review_count: number; review: { id: string; display_id: string; product: string; state: string; reason: string }[]; published_at?: string | null }
const reasons: Record<string, string> = { suspected_duplicate: 'Trùng số điện thoại', phone_blacklisted: 'SĐT bị chặn', blacklisted: 'SĐT bị chặn', duplicate_rejected: 'Đã loại trùng', draft: 'Form chưa hoàn tất', unknown_source_status: 'Chưa xác định trạng thái nguồn', missing_product: 'Thiếu sản phẩm', received: 'Đang xử lý' }
const dateTime = (value: string) => new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(value))
export function RevenueTrace({ cell, version, onClose }: { cell: CpqcCell; version: unknown; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [data, setData] = useState<Trace | null>(null), [error, setError] = useState('')
  const [page, setPage] = useState(1), [reviewPage, setReviewPage] = useState(1), [retry, setRetry] = useState(0), [expanded, setExpanded] = useState<string | null>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    const controller = new AbortController()
    setError(''); setData(null)
    const query = new URLSearchParams({ team: cell.team, employee: cell.employee, date: cell.date, page: String(page), review_page: String(reviewPage) })
    request<Trace>(`/api/v1/crm/reports/revenue-trace/?${query}`, { signal: controller.signal }).then(setData).catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [cell, page, reviewPage, retry, version])
  return <dialog ref={dialog} className="revenue-trace" aria-labelledby="revenue-trace-title" onCancel={onClose} onClose={onClose}>
    <header><div><h2 id="revenue-trace-title">Doanh số · {cell.label}</h2><p>{cell.date.split('-').reverse().join('/')}</p></div><button type="button" autoFocus onClick={onClose}>Đóng</button></header>
    {error ? <div role="alert"><p>{error}</p><button type="button" onClick={() => setRetry(v => v + 1)}>Thử lại</button></div> : !data ? <p role="status">Đang tải nguồn doanh số…</p> : <>
      <div className="revenue-trace-total"><strong>{data.amount == null ? 'Chưa có giá' : sheetMoney(data.amount)}</strong><span>{data.count ?? 0} đơn{data.source === 'webcake' && data.priced !== data.count ? ` · Tạm tính từ ${data.priced}/${data.count} đơn` : ''}</span></div>
      {data.source === 'sheet' ? <p>Số tổng hợp từ Sheet; chưa có chi tiết từng đơn.{data.published_at && ` Công bố ${dateTime(data.published_at)}.`}</p> : <>
        <div className="table-wrap"><table><thead><tr><th>Đơn / Giờ đặt</th><th>Sản phẩm / Combo</th><th>Trang đặt hàng</th><th>Tiền hàng</th></tr></thead><tbody>{data.rows.map(r => <Fragment key={r.id}>
          <tr><td><button type="button" className="revenue-order" aria-expanded={expanded === r.id} onClick={() => setExpanded(expanded === r.id ? null : r.id)}>#{r.display_id}</button><small>{dateTime(r.placed_at)}</small></td><td>{r.product || 'Chưa có tên sản phẩm'}</td><td>{r.page_url ? <a href={r.page_url} target="_blank" rel="noopener noreferrer">{r.page_name || 'Mở landing page'}</a> : (r.page_name || 'Chưa có tên trang')}</td><td>{r.amount == null ? 'Chưa có giá' : sheetMoney(r.amount)}</td></tr>
          {expanded === r.id && <tr><td colSpan={4}><dl className="revenue-order-detail">{r.customer_name !== undefined && <div><dt>Khách hàng</dt><dd>{r.customer_name || 'Chưa có'}</dd></div>}<div><dt>Phí ship · đã gồm trong doanh số</dt><dd>{r.shipping_fee == null ? 'Chưa có' : sheetMoney(r.shipping_fee)}</dd></div><div><dt>Nguồn nhận</dt><dd>{r.channel === 'webhook' ? `Webhook · ${r.receive_count} lần nhận` : 'Nhập từ nguồn · không phải webhook'}</dd></div><div><dt>Ghi nhận</dt><dd>1 đơn{r.price_mode === 'fixed_test' ? ' · Giá thử lịch sử' : ''}{r.received_at ? ` · ${dateTime(r.received_at)}` : ''}</dd></div></dl></td></tr>}
        </Fragment>)}</tbody></table></div>
        {!data.count && <p>Chưa có đơn được tính trong ngày này.</p>}
        {(data.count ?? 0) > 50 && <nav aria-label="Trang đơn doanh số"><button type="button" disabled={page === 1} onClick={() => setPage(v => v - 1)}>Trước</button><span>{page} / {Math.ceil((data.count ?? 0) / 50)}</span><button type="button" disabled={page * 50 >= (data.count ?? 0)} onClick={() => setPage(v => v + 1)}>Sau</button></nav>}
        {!!data.review_count && <details className="revenue-review"><summary>Chưa tính vào số liệu ({data.review_count})</summary>{data.review.map(r => <div key={r.id}><strong>#{r.display_id}</strong><span>{r.product}</span><span>{reasons[r.reason] || `${r.state === 'excluded' ? 'Đã loại' : 'Chờ xử lý'} · ${r.reason}`}</span></div>)}{data.review_count > 50 && <nav aria-label="Trang đơn chưa tính"><button type="button" disabled={reviewPage === 1} onClick={() => setReviewPage(v => v - 1)}>Trước</button><span>{reviewPage} / {Math.ceil(data.review_count / 50)}</span><button type="button" disabled={reviewPage * 50 >= data.review_count} onClick={() => setReviewPage(v => v + 1)}>Sau</button></nav>}</details>}
        <footer>Webcake · Chỉ trang đã kết nối · Gồm tiền hàng + ship</footer>
      </>}
    </>}
  </dialog>
}
