import { useEffect, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalPerson, ApprovalPositions, ApprovalResourceType } from '../types'
import { errorText } from './format'

type Draft = { treasurers: string[]; payment_accountant: string; chief_accountant: string; assistants: string[] }

/** People chips plus an "add" select; `max` caps the list (two treasurers). */
function MultiPick({ label, value, options, max, onChange }: { label: string; value: string[]; options: ApprovalPerson[]; max?: number; onChange: (next: string[]) => void }) {
  const full = max != null && value.length >= max
  return <div className="rq-multi">
    {value.map(uuid => { const p = options.find(c => c.uuid === uuid); return <span key={uuid}>{p ? `${p.name} · ${p.code}` : uuid}<button type="button" aria-label={`Bỏ ${p?.name ?? ''}`} onClick={() => onChange(value.filter(v => v !== uuid))}><AppIcon name="close" size={12}/></button></span> })}
    {!full && <select aria-label={label} value="" onChange={e => e.target.value && onChange([...value, e.target.value])}>
      <option value="">+ {label}</option>{options.filter(c => !value.includes(c.uuid)).map(c => <option key={c.uuid} value={c.uuid}>{c.name} · {c.code}</option>)}</select>}
    {full && <small className="rq-muted">Tối đa {max} người</small>}
  </div>
}

/** CEO and Admin pick the approvers; only the CEO hands out today's delegation. */
export function RequestSettings({ canDelegate }: { canDelegate: boolean }) {
  const [positions, setPositions] = useState<ApprovalPositions | null>(null)
  const [types, setTypes] = useState<ApprovalResourceType[]>([])
  const [draft, setDraft] = useState<Draft>({ treasurers: [], payment_accountant: '', chief_accountant: '', assistants: [] })
  const [delegate, setDelegate] = useState('')
  const [newType, setNewType] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function adopt(next: ApprovalPositions) {
    setPositions(next)
    setDraft({ treasurers: next.treasurers.map(p => p.uuid), payment_accountant: next.payment_accountant?.uuid ?? '', chief_accountant: next.chief_accountant?.uuid ?? '', assistants: next.assistants.map(p => p.uuid) })
  }
  useEffect(() => {
    Promise.all([api.approvalPositions(), api.approvalResourceTypes()])
      .then(([p, t]) => { adopt(p); setTypes(t) })
      .catch(reason => setError(errorText(reason, 'Không tải được cài đặt.')))
  }, [])

  async function act(action: () => Promise<void>, done: string) {
    setBusy(true); setError(''); setMessage('')
    try { await action(); setMessage(done) } catch (reason) { setError(errorText(reason)) } finally { setBusy(false) }
  }
  if (!positions) return error ? <div className="alert alert--error" role="alert">{error}</div> : <div className="phase3-loading" role="status"><span className="visually-hidden">Đang tải…</span><span/><span/><span/></div>

  const accountantSelect = (key: 'payment_accountant' | 'chief_accountant') => <div className="rq-stack">
    <select value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })}>
      <option value="">— Chưa gán —</option>{positions.accountant_candidates.map(p => <option key={p.uuid} value={p.uuid}>{p.name} · {p.code}</option>)}</select>
    <small className="rq-muted">Chỉ hiện nhân sự có chức danh "Kế toán" trong hồ sơ ERP.</small></div>
  const named = new Map<string, string>([...positions.treasurers.map(p => [p.uuid, 'Thủ quỹ'] as [string, string]), ...(positions.payment_accountant ? [[positions.payment_accountant.uuid, 'Kế toán thanh toán'] as [string, string]] : []), ...(positions.chief_accountant ? [[positions.chief_accountant.uuid, 'Kế toán trưởng'] as [string, string]] : []), ...positions.assistants.map(p => [p.uuid, 'Trợ lý'] as [string, string])])
  const ceoIds = new Set(positions.ceo.map(c => c.uuid))
  const delegateOptions = [...positions.candidates.filter(c => named.has(c.uuid)), ...positions.candidates.filter(c => !named.has(c.uuid) && !ceoIds.has(c.uuid))]
  return <div className="rq-settings">
    {message && <div className="alert alert--success" role="status">{message}</div>}
    {error && <div className="alert alert--error" role="alert">{error}</div>}
    <div className="rq-set-grid">
      <div className="rq-set-col">
        <section className="rq-panel"><h2>Người duyệt</h2>
          <div className="rq-line"><strong>Người tạo</strong><span className="rq-fixed"><AppIcon name="lock" size={14}/>Bất kỳ ai đăng nhập ERP, kể cả CEO và Admin</span></div>
          <div className="rq-line"><strong>Leader xác nhận</strong><span className="rq-fixed"><AppIcon name="lock" size={14}/>Leader của Team người tạo</span></div>
          <div className="rq-line"><strong>Thủ quỹ</strong><MultiPick label="Thêm Thủ quỹ" value={draft.treasurers} options={positions.candidates} max={2} onChange={v => setDraft({ ...draft, treasurers: v })}/></div>
          <div className="rq-line"><strong>Kế toán thanh toán</strong>{accountantSelect('payment_accountant')}</div>
          <div className="rq-line"><strong>CEO</strong><span className="rq-fixed">{positions.ceo.map(c => `${c.name} · ${c.code}`).join(', ') || 'Chưa có CEO'}</span></div>
          <div className="rq-line"><strong>Kế toán trưởng</strong>{accountantSelect('chief_accountant')}</div>
          <div className="rq-line"><strong>Trợ lý</strong><div className="rq-stack"><MultiPick label="Thêm Trợ lý" value={draft.assistants} options={positions.candidates} onChange={v => setDraft({ ...draft, assistants: v })}/><small className="rq-muted">Trợ lý duyệt được bước CEO; đường duyệt ghi rõ tên người duyệt.</small></div></div>
          <div className="rq-line"><span/><span><button className="primary-button" disabled={busy} onClick={() => act(async () => adopt(await api.saveApprovalPositions({ treasurers: draft.treasurers, payment_accountant: draft.payment_accountant || null, chief_accountant: draft.chief_accountant || null, assistants: draft.assistants })), 'Đã lưu người duyệt.')}>Lưu</button></span></div>
        </section>
        <section className="rq-panel"><h2>Loại tài nguyên</h2>
          <div className="rq-picks rq-pad">{types.map(t => <button key={t.uuid} className={`rq-pick ${t.is_active ? '' : 'off'}`} aria-pressed={t.is_active} disabled={busy}
            onClick={() => act(async () => { const next = await api.toggleApprovalResourceType(t.uuid, !t.is_active); setTypes(types.map(x => x.uuid === t.uuid ? next : x)) }, `${t.is_active ? 'Tắt' : 'Bật'} ${t.name}.`)}>{t.name}</button>)}</div>
          <form className="rq-line" onSubmit={e => { e.preventDefault(); if (!newType.trim()) return; void act(async () => { const created = await api.addApprovalResourceType(newType.trim()); setTypes([...types, created]); setNewType('') }, 'Đã thêm loại tài nguyên.') }}>
            <input aria-label="Tên loại tài nguyên mới" placeholder="Thêm loại, ví dụ MiniMax" value={newType} onChange={e => setNewType(e.target.value)} /><span><button className="secondary-button" disabled={busy || !newType.trim()}><AppIcon name="plus" size={14}/>Thêm</button></span></form>
          <div className="rq-line"><strong>Kho Team từ ASSETCONTROL</strong><span className="rq-fixed"><AppIcon name="plug" size={14}/>Chưa kết nối (OD-32)</span></div>
        </section>
      </div>
      <section className="rq-panel rq-deleg"><h2>Uỷ quyền hôm nay</h2>
        {positions.delegation
          ? <><p className="rq-flag"><AppIcon name="check" size={16}/><span><strong>{positions.delegation.delegate.name}</strong> duyệt thay CEO tới 23:59 hôm nay.</span></p>
            {canDelegate && <button className="secondary-button" disabled={busy} onClick={() => act(async () => { await api.revokeApprovalDelegation(); adopt({ ...positions, delegation: null }) }, 'Đã thu hồi uỷ quyền.')}>Thu hồi</button>}</>
          : canDelegate ? <>
            <label className="rq-field"><span>Người nhận</span><select value={delegate} onChange={e => setDelegate(e.target.value)}><option value="">— Chọn người —</option>
              {delegateOptions.map(c => <option key={c.uuid} value={c.uuid}>{c.name} · {named.get(c.uuid) ?? c.code}</option>)}</select></label>
            <button className="primary-button" disabled={busy || !delegate} onClick={() => act(async () => { const r = await api.delegateApproval(delegate); adopt({ ...positions, delegation: r.delegation }) }, 'Đã uỷ quyền tới 23:59.')}>Uỷ quyền tới 23:59</button></>
          : <p className="rq-muted">Hôm nay CEO chưa uỷ quyền. Chỉ CEO uỷ quyền được.</p>}
        <p className="rq-muted">Trợ lý luôn duyệt được bước CEO. Uỷ quyền dành cho người khác, chỉ trong hôm nay. Thủ quỹ nhận uỷ quyền thì bước Thủ quỹ do người còn lại duyệt.</p>
      </section>
    </div>
  </div>
}
