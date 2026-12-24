import { Select } from '../ui/kit'
import { useEffect, useState } from 'react'
import { request } from '../api'
import { OrderOverlay } from './OrderOverlay'
import './pos-key.css'

// ADR-0111 (user 28/11): LadiPage orders read from Pancake POS. Leader/CEO paste a POS account key; the shops it reads
// are used at once and their LadiPage pages show in the LadiPage table ("Điền API/token một phát là hiển thị ra hết").
// User 01/12: one box per key and a + for the next key (a Team may have several POS accounts, none overwrites another);
// orders of the last 30 days are read back by themselves (no "Đọc bù ngày").
type Shop = { shop_id: string; name: string; currency: string; enabled: boolean; key_id: string; key_hint: string; state: 'off' | 'error' | 'ok' | 'waiting'; last_error: string }
type Key = { id: string; key_hint: string; listing: boolean; error: string; configured: boolean; counts_from: string | null; shops: number }
type Status = { keys: Key[]; configured: boolean; key_hint: string; only_ladipage: boolean; field_map: Record<string, string>; note_fields: string[]; confirmed_at: string | null; shops: Shop[]; taken_shops: string[]; available_shops: { shop_id: string; name: string }[]; listing: boolean; key_error: string }

export const posPath = '/api/v1/crm/webcake/manage/pos/'
const ERROR: Record<string, string> = { auth_required: 'Khóa mất quyền shop', rate_limited: 'POS báo gọi nhanh', upstream_unavailable: 'POS tạm lỗi', invalid_response: 'POS trả dữ liệu lạ', no_key: 'Chưa có khóa', team_key_missing: 'Team chưa có khóa nhận đơn', currency_unknown: 'Chưa rõ loại tiền' }

export function PosKeyDialog({ team, onClose, onChanged }: { team: string; onClose: () => void; onChanged: () => void }) {
  const [s, setS] = useState<Status | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [typed, setTyped] = useState<Record<string, string>>({}), [adding, setAdding] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => { let live = true; request<Status>(`${posPath}?${new URLSearchParams({ team })}`).then(r => { if (live) setS(r) }).catch(e => { if (live) setError(e instanceof Error ? e.message : 'Không tải được.') }); return () => { live = false } }, [team, tick])
  // crm-backend never calls POS: the worker lists the key's shops a few seconds after the key is saved.
  useEffect(() => { if (!s?.listing) return; const t = window.setTimeout(() => setTick(v => v + 1), 3000); return () => window.clearTimeout(t) }, [s])
  async function call(path: string, method: string, body: object | null) {
    if (busy) return false
    setBusy(true); setError('')
    try { const r = await request<Status>(posPath + path, body ? { method, body: JSON.stringify({ team_uuid: team, ...body }) } : { method }); setS(r); onChanged(); return true }
    catch (e) { setError(e instanceof Error ? e.message : 'Không lưu được.'); return false }
    finally { setBusy(false) }
  }
  async function save(slot: string, keyId?: string) {
    const value = (typed[slot] || '').trim()
    if (value && await call('', 'PUT', keyId ? { key: value, key_id: keyId } : { key: value })) {
      setTyped(t => ({ ...t, [slot]: '' })); if (!keyId) setAdding(false)
    }
  }
  const keyState = (k: Key) => k.listing ? <span className="wc-state attention" role="status">Đang lấy danh sách shop…</span>
    : k.error ? <span className="wc-state attention">{ERROR[k.error] || k.error}</span>
    : <span className="wc-state active">Đang đọc · {k.shops} shop{k.counts_from ? ` · tính đơn tạo từ ${new Date(k.counts_from).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}` : ''}</span>
  const keys = s?.keys ?? []
  const listed = s ? [...s.shops.map(x => ({ shop_id: x.shop_id, name: x.name })), ...(s.available_shops ?? [])] : []
  const shopOf = (id: string) => s?.shops.find(x => x.shop_id === id)
  return <OrderOverlay kit="auto" title="Khóa POS" onClose={onClose}><div className="wc-drawer pos-dialog">
    {error && <p role="alert" className="crm-error">{error}</p>}
    {!s ? <p role="status">Đang tải…</p> : <>
      <div className="pos-keys" aria-label="Khóa POS của Team">
        {keys.map((k, i) => <div className="pos-keybox" key={k.id}>
          <span className="pos-keylabel">Khóa POS {i + 1}</span>
          <div className="pos-keyrow"><input type="password" autoComplete="off" aria-label={`Khóa POS ${i + 1}`} placeholder={`Đã lưu · …${k.key_hint}`} value={typed[k.id] || ''} onChange={e => setTyped(t => ({ ...t, [k.id]: e.target.value.trim() }))} />
            <button className="crm-primary" disabled={!typed[k.id] || busy} onClick={() => void save(k.id, k.id)}>Đổi khóa</button>
            <button disabled={busy} aria-label={`Xóa khóa POS ${i + 1}`} onClick={() => { if (window.confirm(`Xóa khóa POS …${k.key_hint}? Shop của khóa này ngừng đọc; đơn đã tính vẫn giữ.`)) void call(`?${new URLSearchParams({ team, key_id: k.id })}`, 'DELETE', null) }}>Xóa</button></div>
          <div>{keyState(k)}</div>
        </div>)}
        {(adding || !keys.length) && <div className="pos-keybox">
          <span className="pos-keylabel">Khóa POS {keys.length + 1}</span>
          <div className="pos-keyrow"><input type="password" autoComplete="off" aria-label={`Khóa POS ${keys.length + 1}`} placeholder="pos_user_…" value={typed.new || ''} onChange={e => setTyped(t => ({ ...t, new: e.target.value.trim() }))} />
            <button className="crm-primary" disabled={!typed.new || busy} onClick={() => void save('new')}>Lưu</button>
            {keys.length > 0 && <button disabled={busy} onClick={() => { setAdding(false); setTyped(t => ({ ...t, new: '' })) }}>Hủy</button>}</div>
          <div className="wc-muted">Lưu xong, CRM đọc bù đơn 30 ngày.</div>
        </div>}
        {keys.length > 0 && !adding && <button className="pos-add" onClick={() => setAdding(true)}>+ Thêm khóa POS</button>}
      </div>
      {listed.length > 0 && <><h4 className="pos-cap">Shop</h4><div className="table-wrap"><table className="wc-tree pos-table" aria-label="Shop POS">
        <thead><tr><th>Shop</th><th>Khóa</th><th>Tiền</th><th>Dùng cho</th><th>Tình trạng</th></tr></thead>
        <tbody>{listed.map(x => { const own = shopOf(x.shop_id), taken = s.taken_shops.includes(x.shop_id); return <tr key={x.shop_id}>
          <td><strong>{x.name || 'Shop'}</strong><small className="wc-muted"> · {x.shop_id}</small></td><td className="pos-nowrap">{own?.key_hint ? `…${own.key_hint}` : '—'}</td><td>{own?.currency || '—'}</td>
          <td><Select aria-label={`Dùng shop ${x.name}`} wrapperClassName="w-[108px] max-sm:w-[100px]" className="h-8! px-2! gap-1! text-xs!" disabled={taken || busy} value={own?.enabled ? 'on' : 'off'} onChange={e => void call('', 'PATCH', { shops: [{ shop_id: x.shop_id, enabled: e.target.value === 'on' }] })}>
            {taken ? <option value="off">Thuộc Team khác</option> : <><option value="on">Team này</option><option value="off">Không dùng</option></>}</Select></td>
          <td>{!own?.enabled ? <span className="wc-muted">—</span> : own.state === 'error' ? <span className="wc-state attention">{ERROR[own.last_error] || own.last_error}</span> : <span className="wc-state active">{own.state === 'ok' ? 'Đang đọc' : 'Chờ đọc'}</span>}</td></tr> })}</tbody>
      </table></div></>}
    </>}
  </div></OrderOverlay>
}

export function PosGuide({ onClose, onKey, onGetKey }: { onClose: () => void; onKey: () => void; onGetKey: () => void }) {
  return <OrderOverlay kit="auto" title="Cách nối POS" onClose={onClose}><div className="wc-drawer lp-guide">
    <ol>
      <li>POS → Tài khoản → <b>API Key</b> → tạo khóa tài khoản</li>
      <li>Bấm <b>Khóa POS</b>, dán khóa: page LadiPage trong POS hiện ra ở bảng, đơn 30 ngày gần nhất được đọc bù</li>
      <li>Team có nhiều tài khoản POS: bấm <b>+ Thêm khóa POS</b> cho từng khóa</li>
      <li>Shop nào không phải của Team thì chọn <b>Không dùng</b></li>
    </ol>
    <button className="crm-primary" onClick={() => { onClose(); onKey() }}>Khóa POS</button>
    <p className="wc-muted">Page còn ô liên kết LadiPage vẫn gửi thẳng được: <button className="pos-link" onClick={() => { onClose(); onGetKey() }}>Lấy khóa Team</button></p>
  </div></OrderOverlay>
}
