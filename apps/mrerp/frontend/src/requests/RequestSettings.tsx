import { useEffect, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalPerson, ApprovalPositions, ApprovalResourceType } from '../types'
import { errorText } from './format'

/** CEO and Admin pick the approvers; only the CEO hands out today's delegation. */
export function RequestSettings({ canDelegate }: { canDelegate: boolean }) {
  const [positions, setPositions] = useState<ApprovalPositions | null>(null)
  const [types, setTypes] = useState<ApprovalResourceType[]>([])
  const [draft, setDraft] = useState({ treasurer: '', assistant: '', chief_accountant: '', accountants: [] as string[] })
  const [delegate, setDelegate] = useState('')
  const [newType, setNewType] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function adopt(next: ApprovalPositions) {
    setPositions(next)
    setDraft({ treasurer: next.treasurer?.uuid ?? '', assistant: next.assistant?.uuid ?? '', chief_accountant: next.chief_accountant?.uuid ?? '', accountants: next.accountants.map(a => a.uuid) })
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

  const select = (key: 'treasurer' | 'assistant' | 'chief_accountant') => <select value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })}>
    <option value="">— Chưa gán —</option>{positions.candidates.map((p: ApprovalPerson) => <option key={p.uuid} value={p.uuid}>{p.name} · {p.code}</option>)}</select>
  return <div className="rq-settings">
    {message && <div className="alert alert--success" role="status">{message}</div>}
    {error && <div className="alert alert--error" role="alert">{error}</div>}
    <div className="rq-set-grid">
      <div className="rq-set-col">
        <section className="rq-panel"><h2>Người duyệt</h2>
          <div className="rq-line"><strong>Người tạo</strong><span className="rq-fixed"><AppIcon name="lock" size={14}/>Người đăng nhập tạo yêu cầu</span></div>
          <div className="rq-line"><strong>Leader xác nhận</strong><span className="rq-fixed"><AppIcon name="lock" size={14}/>Leader của Team người tạo</span></div>
          <div className="rq-line"><strong>Thủ quỹ</strong>{select('treasurer')}</div>
          <div className="rq-line"><strong>Trợ lý · Kế toán thanh toán</strong>{select('assistant')}</div>
          <div className="rq-line"><strong>CEO</strong><span className="rq-fixed">{positions.ceo.map(c => `${c.name} · ${c.code}`).join(', ') || 'Chưa có CEO'}</span></div>
          <div className="rq-line"><strong>Kế toán trưởng</strong>{select('chief_accountant')}</div>
          <div className="rq-line"><strong>Kế toán</strong>
            <div className="rq-multi">{draft.accountants.map(uuid => { const p = positions.candidates.find(c => c.uuid === uuid); return <span key={uuid}>{p?.name ?? uuid}<button type="button" aria-label={`Bỏ ${p?.name}`} onClick={() => setDraft({ ...draft, accountants: draft.accountants.filter(a => a !== uuid) })}><AppIcon name="close" size={12}/></button></span> })}
              <select aria-label="Thêm Kế toán" value="" onChange={e => e.target.value && setDraft({ ...draft, accountants: [...draft.accountants, e.target.value] })}><option value="">+ Thêm Kế toán</option>{positions.candidates.filter(c => !draft.accountants.includes(c.uuid)).map(c => <option key={c.uuid} value={c.uuid}>{c.name} · {c.code}</option>)}</select></div></div>
          <div className="rq-line"><span/><span><button className="primary-button" disabled={busy} onClick={() => act(async () => adopt(await api.saveApprovalPositions({ treasurer: draft.treasurer || null, assistant: draft.assistant || null, chief_accountant: draft.chief_accountant || null, accountants: draft.accountants })), 'Đã lưu người duyệt.')}>Lưu</button></span></div>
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
              {[positions.treasurer, positions.assistant, positions.chief_accountant].filter(Boolean).map(p => <option key={p!.uuid} value={p!.uuid}>{p!.name} · {p === positions.treasurer ? 'Thủ quỹ' : p === positions.assistant ? 'Trợ lý' : 'Kế toán trưởng'}</option>)}
              {positions.candidates.filter(c => ![positions.treasurer?.uuid, positions.assistant?.uuid, positions.chief_accountant?.uuid, ...positions.ceo.map(x => x.uuid)].includes(c.uuid)).map(c => <option key={c.uuid} value={c.uuid}>{c.name} · {c.code}</option>)}
            </select></label>
            <button className="primary-button" disabled={busy || !delegate} onClick={() => act(async () => { const r = await api.delegateApproval(delegate); adopt({ ...positions, delegation: r.delegation }) }, 'Đã uỷ quyền tới 23:59.')}>Uỷ quyền tới 23:59</button></>
          : <p className="rq-muted">Hôm nay CEO chưa uỷ quyền. Chỉ CEO uỷ quyền được.</p>}
        <p className="rq-muted">Khi Thủ quỹ nhận uỷ quyền, bước Thủ quỹ do Trợ lý duyệt, để không ai duyệt liền hai bước của cùng một yêu cầu.</p>
      </section>
    </div>
  </div>
}
