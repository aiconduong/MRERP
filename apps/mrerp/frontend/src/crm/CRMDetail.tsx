import {PriceEditor,nativeMoney} from './ComboPrice'
import { CRMChanges } from './CRMChanges'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { crm, money, dateLabel, type CRMRecord, type Kind } from './crm-api'
import { Badge, Button, Notice } from '../ui/kit'
import { cx } from '../ui/tw'
import { Fact, SheetSection, denseTd, denseTh, kitRoot, num } from './ops-ui'

const summaryClass = 'flex cursor-pointer list-none items-center justify-between gap-2 py-1 text-[13px] font-semibold text-ink [&::-webkit-details-marker]:hidden after:text-ink-3 after:content-["+"] group-open:after:content-["−"] focus-visible:shadow-ring focus-visible:outline-none rounded-md'
function Facts({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cx('facts grid grid-cols-2 gap-x-5 gap-y-3 max-sm:grid-cols-1', className)}>{children}</dl>
}

/** Order / cost / settlement detail: a right side sheet (portal) with the kit's backdrop. Close is the first stop. */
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
  const priceSource = (source?: string) => source==='manual'?'Đã xác nhận thủ công':source==='webcake'?'Webcake':['selected_combo','package_v1'].includes(source||'')?'Từ combo khách chọn':source==='structured'?'Giá cấu trúc Webcake':'Chưa xác định'
  return createPortal(<div {...kitRoot} className="tw crm-detail-backdrop fixed inset-0 z-[90] flex justify-end bg-ink/40">
    <aside className="detail flex h-dvh w-[600px] max-w-full animate-slide-in flex-col overflow-y-auto bg-surface text-ink shadow-pop sm:rounded-l-2xl" ref={panel} role="dialog" aria-modal="true" aria-labelledby="crm-detail-title">
      <div className="sticky top-0 z-[2] flex items-start justify-between gap-4 border-b border-line bg-surface/95 px-6 py-4 backdrop-blur max-sm:px-4">
        <div className="grid min-w-0 gap-1">
          <h2 id="crm-detail-title" className="text-xl leading-tight font-semibold [overflow-wrap:anywhere] text-ink">{kind==='orders'?(row.customer_name||row.code):row.code}</h2>
          <p className="text-[13px] text-ink-3 tabular-nums">{kind==='orders'?`${row.code} · `:''}{dateLabel(row.date)}</p>
        </div>
        <Button ref={close} size="sm" onClick={onClose}>Đóng</Button>
      </div>
      {error && <div className="px-6 pt-4 max-sm:px-4"><Notice tone="danger">{error}</Notice></div>}

      {kind==='orders'&&row.marketing&&<SheetSection title="Nguồn quảng cáo"><Facts><Fact label="Campaign">{row.marketing.campaign_name||'Chưa có tên campaign'}</Fact><Fact label="Landing page">{row.marketing.landing_url&&/^https?:\/\//i.test(row.marketing.landing_url)?<a className="font-medium text-primary hover:underline" href={row.marketing.landing_url} target="_blank" rel="noopener noreferrer">{row.marketing.landing_url} ↗</a>:'Chưa có'}</Fact></Facts></SheetSection>}
      <SheetSection title="Thông tin"><Facts>{Object.entries({ Team: row.team_name, 'Người phụ trách': row.employee_name, 'Nguồn dữ liệu': row.source, 'Tên khách': row.customer_name, 'Điện thoại': row.customer_phone, 'Địa chỉ': row.customer_address, 'Vận đơn': row.waybill, 'Đơn vị kho vận': row.carrier, 'Nền tảng': row.platform, 'Tài khoản': row.account, 'Ghi chú': row.note }).filter(([, v]) => v !== undefined).map(([k, v]) => <Fact key={k} label={k}>{v || '—'}</Fact>)}</Facts></SheetSection>
      {kind === 'orders' && <section className="grid gap-3 border-t border-line px-6 py-5 max-sm:px-4">
        <h3 className="text-[13px] font-semibold tracking-wide text-ink-2 uppercase">Sản phẩm</h3>
        <div className="overflow-auto rounded-xl border border-line"><table className="w-full border-separate border-spacing-0"><thead><tr><th className={denseTh}>Sản phẩm</th><th className={cx(denseTh,'text-right')}>SL</th><th className={cx(denseTh,'text-right')}>Đơn giá</th></tr></thead><tbody>{row.lines?.map(l => <tr key={l.code}><td className={cx(denseTd,'text-ink')}>{l.product}<small className="block text-xs text-ink-3">{l.code}</small></td><td className={cx(denseTd,num)}>{l.quantity??'Chưa có'}</td><td className={cx(denseTd,num)}>{money(l.unit_price)}</td></tr>)}</tbody></table></div>
        <p className="flex items-baseline justify-between gap-3 text-[13px] text-ink-2">Giá trị đơn <strong className="text-lg font-semibold text-ink tabular-nums">{money(row.value)}</strong></p>
        <div className="grid grid-cols-3 gap-2 max-sm:grid-cols-1">{[['Xử lý', row.processing], ['Giao hàng', row.delivery], ['Thanh toán nguồn', row.payment]].map(([k, v]) => <div key={k} className="grid gap-0.5 rounded-xl border border-line bg-surface-2 px-3 py-2"><span className="text-xs text-ink-3">{k}</span><strong className="text-[13px] font-semibold text-ink">{v}</strong></div>)}</div>
      </section>}
      {kind === 'costs' && <SheetSection title="Chi phí"><p className="flex items-baseline justify-between gap-3 text-[13px] text-ink-2">Chi phí <strong className="text-lg font-semibold text-ink tabular-nums">{money(row.amount)}</strong></p></SheetSection>}
      {kind === 'settlements' && <section className="grid gap-3 border-t border-line px-6 py-5 max-sm:px-4"><h3 className="text-[15px] font-semibold text-ink">{row.status}</h3><Facts>{[['Kỳ chuyển tiền', row.period], ['Đơn đã khớp', row.order_code], ['COD báo thu', money(row.collected)], ['Phí giao', money(row.shipping_fee)], ['Phí lưu kho', money(row.storage_fee)], ['Phí hoàn', money(row.return_fee)], ['Khấu trừ khác', money(row.other_fee)], ['Thực chuyển', money(row.received)]].map(([k, v]) => <Fact key={k} label={k}><span className="tabular-nums">{v || '—'}</span></Fact>)}</Facts>
        {!row.confirmed_at && row.candidates && <><h3 className="mt-2 text-[13px] font-semibold tracking-wide text-ink-2 uppercase">Đơn khớp vận đơn</h3>{row.candidates.length ? row.candidates.map(c => <p key={c.uuid} className="rounded-ctl border border-line px-3 py-2 text-[13px] tabular-nums">{c.code} · {c.team_name} · {money(c.value)}</p>) : <p className="text-[13px] text-ink-3">Chưa tìm thấy đơn cùng vận đơn và kho vận.</p>}{row.can_confirm ? <div><Button variant="primary" disabled={busy} onClick={confirm}>Xác nhận khớp đơn</Button></div> : <p className="text-[13px] text-ink-3">Kiểm tra mã vận đơn ở file nguồn rồi cập nhật lại. Chỉ xác nhận khi khớp duy nhất.</p>}</>}
      </section>}
      {row.reconciliation && <SheetSection title={<>Đối soát COD · <Badge tone="neutral" dot={false} className="normal-case">{row.reconciliation.status}</Badge></>}><Facts>{[['cod_due', 'COD phải thu'], ['collected', 'COD báo thu'], ['fees', 'Tổng phí'], ['received', 'Thực nhận'], ['transfer_gap', 'Lệch chuyển tiền'], ['collection_gap', 'COD còn chênh lệch']].map(([key, label]) => <Fact key={key} label={label}><span className="tabular-nums">{money(row.reconciliation?.[key])}</span></Fact>)}</Facts></SheetSection>}
      {kind==='orders'&&row.pricing&&<section className="grid gap-3 border-t border-line px-6 py-5 max-sm:px-4">
        <div className="flex items-center justify-between gap-3"><h3 className="text-[13px] font-semibold tracking-wide text-ink-2 uppercase">Doanh số khách đặt</h3>{row.can_edit_price&&!editingPrice&&<Button size="sm" icon="edit" onClick={()=>setEditingPrice(true)}>Sửa giá</Button>}</div>
        <Facts><Fact label="Tiền hàng"><span className="tabular-nums">{row.pricing.amount!=null?nativeMoney(row.pricing.amount,row.pricing.currency):'Cần xác nhận giá'}</span></Fact><Fact label="Phí ship · không cộng doanh số"><span className="tabular-nums">{nativeMoney(row.pricing.shipping,row.pricing.currency)}</span></Fact><Fact label="Gói mua">{row.order_context?.package||row.company_import?.package||'—'}</Fact><Fact label="Nguồn giá">{priceSource(row.pricing.source)}</Fact></Facts>
        {!!row.pricing.warnings?.length&&<p role="status" className="rounded-ctl border border-warning/25 bg-warning-transparent px-3 py-2 text-[13px] text-warning tabular-nums">Giá Webcake: {row.pricing.source_amount==null?'Chưa có':Number(row.pricing.source_amount).toLocaleString('vi-VN')} · Ship nguồn: {row.pricing.source_shipping==null?'Chưa có':Number(row.pricing.source_shipping).toLocaleString('vi-VN')} · Đã dùng giá combo khách chọn</p>}
        {editingPrice&&<PriceEditor price={row.pricing} version={row.pricing.version!} url={`/api/v1/crm/orders/${row.uuid}/price/`} onClose={()=>setEditingPrice(false)} onSaved={value=>{onChanged(value as CRMRecord);setEditingPrice(false)}}/>}
      </section>}
      {row.company_import&&<details className="crm-history group border-t border-line px-6 py-4 max-sm:px-4"><summary className={summaryClass}>Nguồn nhập</summary><Facts className="pt-3"><Fact label="Thời điểm nguồn">{row.company_import.placed_at} · {row.company_import.timezone}</Fact><Fact label="Gói khách chọn">{row.company_import.package}</Fact><Fact label="Mã nhân sự nguồn">{row.company_import.source_code}</Fact><Fact label="Dòng nguồn">{row.company_import.row_number}</Fact><Fact label="Landing page" className="col-span-full">{row.company_import.landing_url}</Fact></Facts></details>}
      {row.history && <details className="crm-history group border-t border-line px-6 py-4 max-sm:px-4"><summary className={summaryClass}>Lịch sử cập nhật ({row.history.length})</summary><ol className="mt-3 grid gap-3 border-l border-line pl-4">{row.history.map((h, i) => <li key={i} className="relative grid gap-1"><span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full bg-primary ring-4 ring-surface" aria-hidden="true"/><strong className="text-[13px] font-semibold text-ink">{{ 'import.create': 'Nhập mới', 'import.update': 'Cập nhật từ Excel', 'settlement.confirm': 'Xác nhận đối soát' }[h.action] ?? 'Cập nhật'}</strong><p className="text-xs text-ink-3">{new Date(h.created_at).toLocaleString('vi-VN')}{h.reason && ` · ${h.reason}`}</p><details className="group/c"><summary className="cursor-pointer list-none text-xs font-medium text-primary hover:underline [&::-webkit-details-marker]:hidden">Xem thay đổi</summary><div className="pt-2"><CRMChanges before={h.before} after={h.after} /></div></details></li>)}</ol></details>}
      <div className="h-6 shrink-0" aria-hidden="true"/>
    </aside></div>, document.body)
}
