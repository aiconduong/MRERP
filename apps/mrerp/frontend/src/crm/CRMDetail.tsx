import {PriceEditor,nativeMoney} from './ComboPrice'
import { CRMChanges } from './CRMChanges'
import { useEffect, useRef, useState } from 'react'
import { crm, money, dateLabel, type CRMRecord, type Kind } from './crm-api'

export function CRMDetail({ row, kind, onClose, onChanged }: { row: CRMRecord; kind: Kind; onClose: () => void; onChanged: (r: CRMRecord) => void }) {
  const panel = useRef<HTMLElement>(null), close = useRef<HTMLButtonElement>(null)
  const [editingPrice,setEditingPrice]=useState(false)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => {
    close.current?.focus()
    const listener = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'Tab') {
        const nodes = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],summary,textarea,input,select') ?? []).filter(n => n.offsetParent !== null)
        const first = nodes[0], last = nodes[nodes.length - 1]
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
      }
    }
    document.addEventListener('keydown', listener)
    return () => { document.removeEventListener('keydown', listener) }
  }, [onClose])
  async function confirm() {
    if (!row.candidates?.[0]) return
    setBusy(true); setError('')
    try { onChanged(await crm.confirm(row, row.candidates[0].uuid)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Không xác nhận được.') }
    finally { setBusy(false) }
  }
  return <div className="crm-detail-backdrop"><aside className="detail" ref={panel} role="dialog" aria-modal="true" aria-labelledby="crm-detail-title">
    <div className="detail-heading"><div><h2 id="crm-detail-title">{kind==='orders'?(row.customer_name||row.code):row.code}</h2><p>{kind==='orders'?`${row.code} · `:''}{dateLabel(row.date)}</p></div><button ref={close} onClick={onClose}>Đóng</button></div>
    {error && <div className="crm-error" role="alert">{error}</div>}

    {kind==='orders'&&row.marketing&&<dl className="facts"><div><dt>Campaign</dt><dd>{row.marketing.campaign_name||'Chưa có tên campaign'}</dd></div><div><dt>Landing page</dt><dd>{row.marketing.landing_url&&/^https?:\/\//i.test(row.marketing.landing_url)?<a href={row.marketing.landing_url} target="_blank" rel="noopener noreferrer">{row.marketing.landing_url} ↗</a>:'Chưa có'}</dd></div></dl>}
    <dl className="facts">{Object.entries({ Team: row.team_name, 'Người phụ trách': row.employee_name, 'Nguồn dữ liệu': row.source, 'Tên khách': row.customer_name, 'Điện thoại': row.customer_phone, 'Địa chỉ': row.customer_address, 'Vận đơn': row.waybill, 'Đơn vị kho vận': row.carrier, 'Nền tảng': row.platform, 'Tài khoản': row.account, 'Ghi chú': row.note }).filter(([, v]) => v !== undefined).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '—'}</dd></div>)}</dl>
    {kind === 'orders' && <><h3>Sản phẩm</h3><div className="table-wrap"><table><thead><tr><th>Sản phẩm</th><th>SL</th><th>Đơn giá</th></tr></thead><tbody>{row.lines?.map(l => <tr key={l.code}><td>{l.product}<small>{l.code}</small></td><td>{l.quantity??'Chưa có'}</td><td className="number">{money(l.unit_price)}</td></tr>)}</tbody></table></div><p className="crm-total">Giá trị đơn <strong>{money(row.value)}</strong></p><div className="status-list">{[['Xử lý', row.processing], ['Giao hàng', row.delivery], ['Thanh toán nguồn', row.payment]].map(([k, v]) => <div key={k}><span>{k}</span><strong>{v}</strong></div>)}</div></>}
    {kind === 'costs' && <p className="crm-total">Chi phí <strong>{money(row.amount)}</strong></p>}
    {kind === 'settlements' && <><h3>{row.status}</h3><dl className="facts">{[['Kỳ chuyển tiền', row.period], ['Đơn đã khớp', row.order_code], ['COD báo thu', money(row.collected)], ['Phí giao', money(row.shipping_fee)], ['Phí lưu kho', money(row.storage_fee)], ['Phí hoàn', money(row.return_fee)], ['Khấu trừ khác', money(row.other_fee)], ['Thực chuyển', money(row.received)]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '—'}</dd></div>)}</dl>{!row.confirmed_at && row.candidates && <><h3>Đơn khớp vận đơn</h3>{row.candidates.length ? row.candidates.map(c => <p key={c.uuid}>{c.code} · {c.team_name} · {money(c.value)}</p>) : <p>Chưa tìm thấy đơn cùng vận đơn và kho vận.</p>}{row.can_confirm ? <button className="crm-primary" disabled={busy} onClick={confirm}>Xác nhận khớp đơn</button> : <p className="muted">Kiểm tra mã vận đơn ở file nguồn rồi cập nhật lại. Chỉ xác nhận khi khớp duy nhất.</p>}</>}</>}
    {row.reconciliation && <><h3>Đối soát COD · {row.reconciliation.status}</h3><dl className="facts">{[['cod_due', 'COD phải thu'], ['collected', 'COD báo thu'], ['fees', 'Tổng phí'], ['received', 'Thực nhận'], ['transfer_gap', 'Lệch chuyển tiền'], ['collection_gap', 'COD còn chênh lệch']].map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{money(row.reconciliation?.[key])}</dd></div>)}</dl></>}
    {kind==='orders'&&row.pricing&&<section><h3>Doanh số khách đặt</h3><dl className="facts"><div><dt>Tiền hàng</dt><dd>{row.pricing.amount!=null?nativeMoney(row.pricing.amount,row.pricing.currency):'Cần xác nhận giá'}</dd></div><div><dt>Phí ship · không cộng doanh số</dt><dd>{nativeMoney(row.pricing.shipping,row.pricing.currency)}</dd></div><div><dt>Gói mua</dt><dd>{row.order_context?.package||row.company_import?.package||'—'}</dd></div><div><dt>Nguồn giá</dt><dd>{row.pricing.source==='manual'?'Đã xác nhận thủ công':row.pricing.source==='webcake'?'Webcake':['selected_combo','package_v1'].includes(row.pricing.source||'')?'Từ combo khách chọn':row.pricing.source==='structured'?'Giá cấu trúc Webcake':'Chưa xác định'}</dd></div></dl>{!!row.pricing.warnings?.length&&<p role="status">Giá Webcake: {row.pricing.source_amount==null?'Chưa có':Number(row.pricing.source_amount).toLocaleString('vi-VN')} · Ship nguồn: {row.pricing.source_shipping==null?'Chưa có':Number(row.pricing.source_shipping).toLocaleString('vi-VN')} · Đã dùng giá combo khách chọn</p>}{row.can_edit_price&&!editingPrice&&<button onClick={()=>setEditingPrice(true)}>Sửa giá</button>}{editingPrice&&<PriceEditor price={row.pricing} version={row.pricing.version!} url={`/api/v1/crm/orders/${row.uuid}/price/`} onClose={()=>setEditingPrice(false)} onSaved={value=>{onChanged(value as CRMRecord);setEditingPrice(false)}}/>}</section>}
    {row.company_import&&<details className="crm-history"><summary>Nguồn nhập</summary><dl className="facts"><div><dt>Thời điểm nguồn</dt><dd>{row.company_import.placed_at} · {row.company_import.timezone}</dd></div><div><dt>Gói khách chọn</dt><dd>{row.company_import.package}</dd></div><div><dt>Mã nhân sự nguồn</dt><dd>{row.company_import.source_code}</dd></div><div><dt>Dòng nguồn</dt><dd>{row.company_import.row_number}</dd></div><div><dt>Landing page</dt><dd style={{overflowWrap:'anywhere'}}>{row.company_import.landing_url}</dd></div></dl></details>}
    {row.history && <details className="crm-history"><summary>Lịch sử cập nhật ({row.history.length})</summary>{row.history.map((h, i) => <article key={i}><strong>{{ 'import.create': 'Nhập mới', 'import.update': 'Cập nhật từ Excel', 'settlement.confirm': 'Xác nhận đối soát' }[h.action] ?? 'Cập nhật'}</strong><p>{new Date(h.created_at).toLocaleString('vi-VN')}{h.reason && ` · ${h.reason}`}</p><details><summary>Xem thay đổi</summary><CRMChanges before={h.before} after={h.after} /></details></article>)}</details>}
  </aside></div>
}
