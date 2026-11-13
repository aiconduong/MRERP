import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { crm, money, type CRMContext, type PerformanceRow } from './crm-api'
import { CRMChanges } from './CRMChanges'
import { currentMonth, performanceFields } from './performance-utils'

export function PerformanceDrawer({ row, context, month, team, onClose, onSaved }: { row: PerformanceRow; context: CRMContext; month: string; team: string; onClose: () => void; onSaved: () => void }) {
  const [data, setData] = useState(row), [loading, setLoading] = useState(!!row.uuid), [error, setError] = useState('')
  const panel = useRef<HTMLElement>(null), close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    let active = true
    if (row.uuid) crm.performanceDetail(row.uuid).then(d => { if (active) setData({ ...row, ...d }) }).catch(e => { if (active) setError(e instanceof Error ? e.message : 'Không tải được chi tiết.') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [row])
  useEffect(() => {
    const frame = document.querySelector<HTMLElement>('.crm-frame')
    if (frame) frame.inert = true
    close.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'Tab') {
        const nodes = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],summary,textarea,input,select') ?? []).filter(n => n.offsetParent !== null)
        const first = nodes[0], last = nodes[nodes.length - 1]
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
      }
    }
    document.addEventListener('keydown', key)
    return () => { if (frame) frame.inert = false; document.removeEventListener('keydown', key) }
  }, [onClose])
  const canEdit = ['ceo', 'leader'].includes(context.role) && (context.role === 'ceo' || month >= currentMonth()) && context.employees.some(e => e.uuid === row.employee_uuid && e.team_uuid === team)
  return createPortal(<div className="crm-detail-backdrop"><aside className="detail crm-performance-detail" ref={panel} role="dialog" aria-modal="true" aria-labelledby="performance-detail-title">
    <div className="detail-heading"><div><h2 id="performance-detail-title">{row.employee_name}</h2><p>{row.employee_code} · Tháng {month} · Bản {data.version}</p></div><button ref={close} onClick={onClose}>Đóng</button></div>
    {loading && <p role="status">Đang tải chi tiết…</p>}{error && <div className="crm-error" role="alert"><p>{error}</p><button onClick={() => { setError(''); setLoading(true); crm.performanceDetail(row.uuid!).then(d => setData({ ...row, ...d })).catch(e => setError(e.message)).finally(() => setLoading(false)) }}>Thử lại</button></div>}
    {!loading && !error && <>
      <section><h3>Tổng kết do Leader/CEO xác nhận</h3><p className="muted">{data.confirmed ? `${data.confirmed_name} · ${new Date(data.confirmed_at!).toLocaleString('vi-VN')}` : 'Chưa có tổng kết xác nhận trong tháng này.'}</p><dl className="facts">{performanceFields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{money(data[key])}</dd></div>)}<div><dt>Hoàn thành xả tồn</dt><dd>{data.completion == null ? 'Chưa áp dụng' : `${data.completion}%`}</dd></div></dl><p>{data.source_filename || data.source || 'Mục tiêu do Leader/CEO đặt'}</p></section>
      {canEdit ? <TargetForm key={data.version} data={data} team={team} month={month} onSaved={d => { setData({ ...data, ...d }); onSaved() }}/> : <p className="muted">{month < currentMonth() && context.role === 'leader' ? 'Mục tiêu tháng đã kết thúc chỉ CEO được sửa.' : 'Mục tiêu được quản lý bởi Leader/CEO.'}</p>}
      <details className="crm-computed"><summary>Số CRM tự tính · Tham khảo riêng</summary><dl className="facts"><div><dt>Số đơn</dt><dd>{row.computed.count}</dd></div><div><dt>Giá trị đơn</dt><dd>{money(row.computed.value)}</dd></div><div><dt>Giá trị đã giao</dt><dd>{money(row.computed.delivered_value)}</dd></div><div><dt>Chi phí Ads</dt><dd>{money(row.computed.ad_cost)}</dd></div></dl><p className="muted">Đơn theo ngày tạo và trạng thái mới nhất. Đây là nguồn riêng, chưa dùng để thay doanh số cá nhân hoặc tính lợi nhuận.</p></details>
      <details className="crm-history"><summary>Lịch sử hiệu suất ({data.history?.length ?? 0})</summary>{data.history?.length ? data.history.map((h, i) => <article key={i}><strong>{h.action === 'performance.target' ? 'Cập nhật mục tiêu' : h.action === 'import.create' ? 'Xác nhận tổng kết' : 'Cập nhật tổng kết'}</strong><p>{h.actor_name} · {new Date(h.created_at).toLocaleString('vi-VN')}</p>{h.reason && <p>{h.reason}</p>}<details><summary>Xem thay đổi</summary><CRMChanges before={h.before} after={h.after}/></details></article>) : <p>Chưa có lịch sử cập nhật.</p>}</details>
    </>}
  </aside></div>, document.querySelector('.crm-app')!)
}

function TargetForm({ data, team, month, onSaved }: { data: PerformanceRow; team: string; month: string; onSaved: (d: PerformanceRow) => void }) {
  const [target, setTarget] = useState(data.clearance_target ?? ''), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const needsReason = !!data.uuid && target !== (data.clearance_target ?? '')
  return <form className="crm-target-form" onSubmit={async e => { e.preventDefault(); setBusy(true); setError(''); try { onSaved(await crm.target({ team_uuid: team, employee_uuid: data.employee_uuid, month, target: target || null, version: data.version, reason })) } catch (err) { setError(err instanceof Error ? err.message : 'Chưa lưu được mục tiêu.') } finally { setBusy(false) } }}>
    <h3>Mục tiêu xả tồn tháng</h3><label>Doanh số xả tồn tối thiểu (VND)<input type="number" min="0" step="0.01" value={target} onChange={e => setTarget(e.target.value)} placeholder="Để trống nếu chưa đặt mục tiêu"/></label><label>Lý do sửa mục tiêu<textarea maxLength={1000} required={needsReason} value={reason} onChange={e => setReason(e.target.value)} placeholder="Ghi lý do khi thay đổi mục tiêu đã có"/></label>{error && <div className="crm-error" role="alert">{error}</div>}<button className="crm-primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu mục tiêu'}</button>
  </form>
}
