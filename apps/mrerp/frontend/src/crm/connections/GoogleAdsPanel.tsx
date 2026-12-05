import { useCallback, useEffect, useState } from 'react'
import { GoogleAdsCodes } from './GoogleAdsCodes'
import { request } from '../../api'

/** ADR-0091/0096: one service-account key per Team, read through several MCCs (one card each). */
const url = '/api/v1/crm/google/configuration/'
type Account = { customer_id: string; name: string; currency: string; timezone: string; manager: boolean; status: string; available: boolean; mcc?: string | null }
type Mcc = { id: string; mcc: string; name: string; state: 'ok' | 'permission' | 'not_read_only' | 'error'; checked_at: string | null; accounts: number; last_ok_at: string | null }
const MCC_STATES: Record<Mcc['state'], string> = { ok: 'Chỉ đọc · đang đọc', permission: 'Chưa cấp quyền', not_read_only: 'Không phải Chỉ đọc', error: 'Chưa kiểm tra được' }
const when = (value: string | null) => value ? new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : 'chưa đọc'
type Config = { configured: boolean; can_configure: boolean; can_restore: boolean; mcc: string | null; identity: string | null; fingerprint: string | null
  previous: { fingerprint: string; mcc: string | null; saved_at: string | null } | null; accounts: Account[]
  sync?: { last_ok_at: string | null; last_error: string | null; last_error_at: string | null } | null; rate?: string; mccs?: Mcc[] }
type Challenge = { nonce: string; revision: string; public_key: string; actor: string; source: string }

const encode = (value: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(value)))
export const formatCustomer = (id?: string | null) => id ? id.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3') : '—'
const message = (e: unknown) => e instanceof Error && e.message ? e.message : 'Không thực hiện được. Thử lại.'

async function seal(key: string, mcc: string, challenge: Challenge) {
  const publicKey = await crypto.subtle.importKey('spki', Uint8Array.from(atob(challenge.public_key), c => c.charCodeAt(0)), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
  const aes = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12)), encoder = new TextEncoder()
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(challenge.nonce) }, aes,
    encoder.encode(JSON.stringify({ key, mcc, revision: challenge.revision, actor: challenge.actor, source: challenge.source })))
  const wrapped = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, publicKey, await crypto.subtle.exportKey('raw', aes))
  return { nonce: challenge.nonce, key: encode(wrapped), iv: encode(iv), ciphertext: encode(ciphertext) }
}

export function GoogleAdsPanel({ team, onChanged }: { team: string; onChanged?: () => void }) {
  const [config, setConfig] = useState<Config | null>(null), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [editing, setEditing] = useState(false), [confirm, setConfirm] = useState<'' | 'restore' | 'remove'>(''), [busy, setBusy] = useState(false)
  const [mcc, setMcc] = useState(''), [file, setFile] = useState<File | null>(null), [formError, setFormError] = useState('')
  const [newMcc, setNewMcc] = useState(''), [newName, setNewName] = useState(''), [mccNote, setMccNote] = useState(''), [mccError, setMccError] = useState(''), [dropping, setDropping] = useState('')
  const load = useCallback(() => {
    setError('')
    request<Config>(`${url}?${new URLSearchParams({ team })}`).then(setConfig).catch(e => setError(message(e)))
  }, [team])
  useEffect(() => { setConfig(null); setEditing(false); load() }, [load])
  const readable = (config?.accounts ?? []).filter(a => !a.manager && a.available)

  async function save() {
    setFormError(''); setNotice('')
    const digits = mcc.replace(/\D/g, '')
    if (digits.length !== 10) return setFormError('Mã MCC gồm 10 chữ số, ví dụ 123-456-7890.')
    if (!file) return setFormError('Chọn file khóa JSON của service account.')
    let text = ''
    try {
      text = await file.text()
      const parsed = JSON.parse(text)
      if (parsed?.type !== 'service_account' || typeof parsed.client_email !== 'string') throw new Error()
    } catch { return setFormError('File không phải khóa service account (JSON có "type": "service_account").') }
    if (!crypto.subtle) return setFormError('Mở bằng HTTPS để lưu khóa.')
    setBusy(true)
    try {
      const challenge = await request<Challenge>(url, { method: 'POST', body: JSON.stringify({ team, action: 'challenge' }) })
      const envelope = await seal(text, digits, challenge); text = ''
      await request(url, { method: 'POST', body: JSON.stringify({ team, action: 'rotate', envelope, source: challenge.source }) })
      setEditing(false); setFile(null); setMcc(''); setNotice('Đã lưu khóa. Service account có vai trò Chỉ đọc trên MCC.'); load(); onChanged?.()
    } catch (e) { setFormError(message(e)) }
    finally { setBusy(false) }
  }
  async function addMcc() {
    setMccError(''); setMccNote('')
    const digits = newMcc.replace(/\D/g, '')
    if (digits.length !== 10) return setMccError('Mã MCC gồm 10 chữ số, ví dụ 123-456-7890.')
    setBusy(true)
    try {
      await request('/api/v1/crm/google/mccs/', { method: 'POST', body: JSON.stringify({ team, mcc: digits, name: newName.trim() }) })
      setNewMcc(''); setNewName(''); setMccNote(`Đã thêm MCC ${formatCustomer(digits)}.`); load(); onChanged?.()
    } catch (e) { setMccError(message(e)) } finally { setBusy(false) }
  }
  async function checkMcc(card: Mcc) {
    setBusy(true); setMccError(''); setMccNote('')
    try {
      const r = await request<{ state: Mcc['state']; error: string | null }>(`/api/v1/crm/google/mccs/${card.id}/`, { method: 'POST' })
      setMccNote(r.state === 'ok' ? `MCC ${formatCustomer(card.mcc)} đọc được.` : r.error ?? 'Chưa đọc được MCC này.'); load()
    } catch (e) { setMccError(message(e)) } finally { setBusy(false) }
  }
  async function dropMcc(card: Mcc) {
    setBusy(true); setMccError(''); setMccNote('')
    try {
      await request(`/api/v1/crm/google/mccs/${card.id}/`, { method: 'DELETE' })
      setDropping(''); setMccNote(`Đã gỡ MCC ${formatCustomer(card.mcc)}. Chi phí đã đọc vẫn giữ.`); load(); onChanged?.()
    } catch (e) { setMccError(message(e)) } finally { setBusy(false) }
  }
  async function act(action: 'restore' | 'remove') {
    setBusy(true); setError(''); setNotice('')
    try {
      await request(url, { method: 'POST', body: JSON.stringify({ team, action }) })
      setConfirm(''); setNotice(action === 'restore' ? 'Đã quay lại khóa trước.' : 'Đã xóa khóa Google Ads của Team.'); load(); onChanged?.()
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }
  async function refresh() {
    setBusy(true); setError('')
    try { await request('/api/v1/crm/google/accounts/refresh/', { method: 'POST', body: JSON.stringify({ team }) }); load() }
    catch (e) { setError(message(e)) } finally { setBusy(false) }
  }

  if (error && !config) return <p role="alert" className="crm-error">{error}</p>
  if (!config) return <p role="status">Đang tải nguồn Google Ads…</p>
  const form = <div className="cx-form" role="group" aria-label="Khóa Google Ads">
    <ol className="cx-steps"><li>Lấy mã một MCC đang chứa các tài khoản Google Ads của Team (MCC khác thêm sau, không cần tải lại file).</li><li>Lấy file khóa JSON của service account công ty. Email của service account phải có vai trò <b>Chỉ đọc</b> trên MCC.</li></ol>
    <div className="cx-fields">
      <label>Mã MCC<input inputMode="numeric" autoComplete="off" placeholder="123-456-7890" value={mcc} onChange={e => { setMcc(e.target.value); setFormError('') }}/></label>
      <label>File khóa JSON<input type="file" accept=".json,application/json" onChange={e => { setFile(e.target.files?.[0] ?? null); setFormError('') }}/></label>
    </div>
    <p className="cx-muted">Khóa được mã hóa ngay trên trình duyệt và chuyển thẳng cho bộ đọc; CRM không lưu khóa.</p>
    {formError && <p role="alert" className="crm-error">{formError}</p>}
    <div className="cx-actions"><button className="crm-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Đang kiểm tra…' : 'Kiểm tra và lưu'}</button>{config.configured && <button disabled={busy} onClick={() => { setEditing(false); setFormError('') }}>Hủy</button>}</div>
  </div>
  if (!config.configured) return config.can_configure ? form : <p className="cx-muted">Team chưa có khóa Google Ads. CEO hoặc Leader của Team thêm khóa tại đây.</p>
  return <div className="cx-google">
    {notice && <p role="status" className="cx-callout ok">{notice}</p>}
    {error && <p role="alert" className="crm-error">{error}</p>}
    {config.can_configure && <div className="cx-actions"><button onClick={() => { setEditing(v => !v); setConfirm(''); setNotice('') }}>Đổi khóa</button>{config.can_restore && <button onClick={() => { setConfirm('restore'); setNotice('') }}>Quay lại khóa trước</button>}<button onClick={() => void refresh()} disabled={busy}>Làm mới tài khoản</button><button onClick={() => { setConfirm('remove'); setNotice('') }}>Xóa khóa</button></div>}
    {confirm && <div className="cx-callout warn" role="group" aria-label="Xác nhận thao tác khóa"><span>{confirm === 'restore' ? `Quay lại khóa trước (mã ${config.previous?.fingerprint}, MCC ${formatCustomer(config.previous?.mcc)})? Khóa đang dùng được giữ lại để có thể đổi lại.` : 'Xóa khóa Google Ads của Team? Bản xem thử đã đọc vẫn được giữ.'}</span><div className="cx-actions"><button className="crm-primary" disabled={busy} onClick={() => void act(confirm)}>Xác nhận</button><button disabled={busy} onClick={() => setConfirm('')}>Hủy</button></div></div>}
    {editing && form}
    <dl className="cx-kv" aria-label="Khóa service account">
      <div><dt>Danh tính</dt><dd>{config.identity}</dd></div>
      <div><dt>Mã phiên bản khóa</dt><dd><code>{config.fingerprint}</code></dd></div>
      <div><dt>Tài khoản đọc được</dt><dd>{readable.length}</dd></div>
      {config.previous && <div><dt>Khóa trước đó</dt><dd><code>{config.previous.fingerprint}</code> · MCC {formatCustomer(config.previous.mcc)}</dd></div>}
    </dl>
    <section className="cx-mccs" aria-label="MCC của Team">
      <h3>MCC của Team</h3>
      <p className="cx-muted">Một khóa đọc được mọi MCC đã thêm email <b>{config.identity}</b> với vai trò Chỉ đọc. Thêm MCC không cần tải lại file.</p>
      <ul className="cx-mcc-list">{(config.mccs ?? []).map(card => <li key={card.id} className="cx-mcc" aria-label={`MCC ${formatCustomer(card.mcc)}`}>
        <div className="cx-mcc-head"><b>{card.name || 'MCC'}</b><code>{formatCustomer(card.mcc)}</code><span className={`cx-state ${card.state === 'ok' ? 'ok' : 'off'}`}>{MCC_STATES[card.state] ?? card.state}</span></div>
        <p className="cx-muted">{card.accounts} tài khoản · lần đọc gần nhất {when(card.last_ok_at)}</p>
        {card.state !== 'ok' && <p className="cx-callout warn">Nhờ quản trị MCC này thêm email <b>{config.identity}</b> với vai trò <b>Chỉ đọc</b>, rồi bấm Kiểm tra lại.</p>}
        {config.can_configure && (dropping === card.id
          ? <div className="cx-callout warn" role="group" aria-label="Xác nhận gỡ MCC"><span>Gỡ MCC {formatCustomer(card.mcc)}? CRM ngừng đọc các tài khoản của MCC này; chi phí đã đọc vẫn giữ.</span><div className="cx-actions"><button className="crm-primary" disabled={busy} onClick={() => void dropMcc(card)}>Gỡ MCC</button><button disabled={busy} onClick={() => setDropping('')}>Hủy</button></div></div>
          : <div className="cx-actions"><button disabled={busy} onClick={() => void checkMcc(card)}>Kiểm tra lại</button><button disabled={busy} onClick={() => setDropping(card.id)}>Gỡ MCC</button></div>)}
      </li>)}</ul>
      {/* ADR-0124: every MCC can be removed, the last one too; the key stays. */}
      {!(config.mccs ?? []).length && <p className="cx-muted">Chưa có MCC nào. Thêm MCC để đọc chi phí Google Ads.</p>}
      {config.can_configure && <div className="cx-form" role="group" aria-label="Thêm MCC">
        <div className="cx-fields">
          <label>Mã MCC<input inputMode="numeric" autoComplete="off" placeholder="123-456-7890" value={newMcc} onChange={e => { setNewMcc(e.target.value); setMccError('') }}/></label>
          <label>Tên gợi nhớ (không bắt buộc)<input autoComplete="off" placeholder="MCC THUONGPH" value={newName} onChange={e => setNewName(e.target.value)}/></label>
        </div>
        <div className="cx-actions"><button className="crm-primary" disabled={busy} onClick={() => void addMcc()}>{busy ? 'Đang kiểm tra…' : 'Kiểm tra và thêm'}</button></div>
      </div>}
      {mccNote && <p role="status" className="cx-callout ok">{mccNote}</p>}
      {mccError && <p role="alert" className="crm-error">{mccError}</p>}
    </section>
    <GoogleAdsCodes team={team} canEdit={!!config.can_configure} onChanged={onChanged}/>
    <div className="table-wrap"><table className="cx-table"><caption className="sr-only">Tài khoản Google Ads của mọi MCC</caption><thead><tr><th>Tài khoản</th><th>Mã</th><th>MCC</th><th>Tiền tệ</th><th className="cx-hide-sm">Múi giờ</th><th>Trạng thái</th></tr></thead>
      <tbody>{config.accounts.map(a => <tr key={a.customer_id}><td>{a.name || '—'}{a.manager && <small> · MCC</small>}</td><td>{formatCustomer(a.customer_id)}</td><td>{formatCustomer(a.mcc)}</td><td>{a.currency}</td><td className="cx-hide-sm">{a.timezone}</td><td><span className={`cx-state ${!a.available ? 'off' : a.status === 'ENABLED' ? 'ok' : 'off'}`}>{!a.available ? 'Không còn trong MCC' : a.status === 'ENABLED' ? 'Đang hoạt động' : a.status || '—'}</span></td></tr>)}</tbody></table></div>
  </div>
}
