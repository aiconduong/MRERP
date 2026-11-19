import { useCallback, useEffect, useMemo, useState } from 'react'
import { request } from '../../api'

/** ADR-0091: one Google Ads source per Team (MCC + service-account key). Phase 1: preview only, not CPQC. */
const url = '/api/v1/crm/google/configuration/'
type Account = { customer_id: string; name: string; currency: string; timezone: string; manager: boolean; status: string; available: boolean }
const SYNC_ERRORS: Record<string, string> = { permission: 'service account chưa có quyền trên MCC', not_read_only: 'service account không phải vai trò Chỉ đọc',
  not_approved: 'project Google Cloud chưa được cấp mức Explorer', rate_limit: 'Google đang giới hạn lượt gọi', token: 'khóa không đăng nhập được Google', network: 'chưa kết nối được bộ đọc Google' }
type Config = { configured: boolean; can_configure: boolean; can_restore: boolean; mcc: string | null; identity: string | null; fingerprint: string | null
  previous: { fingerprint: string; mcc: string | null; saved_at: string | null } | null; accounts: Account[]
  sync?: { last_ok_at: string | null; last_error: string | null; last_error_at: string | null } | null; rate?: string }
type Challenge = { nonce: string; revision: string; public_key: string; actor: string; source: string }
type Campaign = { campaign_id: string; name: string; status: string; total: string; days: Record<string, string> }
type Preview = { account: { customer_id: string; name: string; currency: string }; from: string; to: string; fetched_at: string | null; campaigns: Campaign[]; total: string }

const encode = (value: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(value)))
export const formatCustomer = (id?: string | null) => id ? id.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3') : '—'
const message = (e: unknown) => e instanceof Error && e.message ? e.message : 'Không thực hiện được. Thử lại.'
const iso = (d: Date) => d.toISOString().slice(0, 10)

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
  const today = useMemo(() => new Date(), [])
  const [account, setAccount] = useState(''), [from, setFrom] = useState(iso(new Date(today.getTime() - 6 * 864e5))), [to, setTo] = useState(iso(today))
  const [preview, setPreview] = useState<Preview | null>(null), [previewError, setPreviewError] = useState('')
  const [rate, setRate] = useState(''), [rateNote, setRateNote] = useState('')
  const load = useCallback(() => {
    setError('')
    request<Config>(`${url}?${new URLSearchParams({ team })}`).then(setConfig).catch(e => setError(message(e)))
  }, [team])
  useEffect(() => { setConfig(null); setPreview(null); setEditing(false); load() }, [load])
  const readable = (config?.accounts ?? []).filter(a => !a.manager && a.available)
  useEffect(() => { if (!account && readable[0]) setAccount(readable[0].customer_id) }, [readable, account])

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
  async function saveRate() {
    setBusy(true); setRateNote('')
    try {
      const saved = await request<{ rate: string }>('/api/v1/crm/google/rate/', { method: 'POST', body: JSON.stringify({ team, rate: rate.trim() }) })
      setConfig(c => c && { ...c, rate: saved.rate }); setRate(''); setRateNote(`Đã lưu tỷ giá ${saved.rate}.`); onChanged?.()
    } catch (e) { setRateNote(message(e)) } finally { setBusy(false) }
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
  async function read(fresh: boolean) {
    setPreviewError('')
    if (!account) return setPreviewError('Chọn tài khoản Google Ads.')
    const days = (Date.parse(to) - Date.parse(from)) / 864e5
    if (!(days >= 0 && days <= 30)) return setPreviewError('Kỳ đọc thử tối đa 31 ngày.')
    setBusy(true)
    try {
      setPreview(fresh
        ? await request<Preview>('/api/v1/crm/google/preview/', { method: 'POST', body: JSON.stringify({ team, account, from, to }) })
        : await request<Preview>(`/api/v1/crm/google/preview/?${new URLSearchParams({ team, account, from, to })}`))
    } catch (e) { setPreviewError(message(e)) } finally { setBusy(false) }
  }

  if (error && !config) return <p role="alert" className="crm-error">{error}</p>
  if (!config) return <p role="status">Đang tải nguồn Google Ads…</p>
  const form = <div className="cx-form" role="group" aria-label="Khóa Google Ads">
    <ol className="cx-steps"><li>Lấy mã MCC đang chứa các tài khoản Google Ads của Team.</li><li>Lấy file khóa JSON của service account công ty. Email của service account phải có vai trò <b>Chỉ đọc</b> trên MCC.</li></ol>
    <div className="cx-fields">
      <label>Mã MCC<input inputMode="numeric" autoComplete="off" placeholder="123-456-7890" value={mcc} onChange={e => { setMcc(e.target.value); setFormError('') }}/></label>
      <label>File khóa JSON<input type="file" accept=".json,application/json" onChange={e => { setFile(e.target.files?.[0] ?? null); setFormError('') }}/></label>
    </div>
    <p className="cx-muted">Khóa được mã hóa ngay trên trình duyệt và chuyển thẳng cho bộ đọc; CRM không lưu khóa.</p>
    {formError && <p role="alert" className="crm-error">{formError}</p>}
    <div className="cx-actions"><button className="crm-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Đang kiểm tra…' : 'Kiểm tra và lưu'}</button>{config.configured && <button disabled={busy} onClick={() => { setEditing(false); setFormError('') }}>Hủy</button>}</div>
  </div>
  if (!config.configured) return config.can_configure ? form : <p className="cx-muted">Team chưa có khóa Google Ads. CEO hoặc Leader của Team thêm khóa tại đây.</p>
  const dates = preview ? [...new Set(preview.campaigns.flatMap(c => Object.keys(c.days)))].sort() : []
  return <div className="cx-google">
    {notice && <p role="status" className="cx-callout ok">{notice}</p>}
    {error && <p role="alert" className="crm-error">{error}</p>}
    {config.can_configure && <div className="cx-actions"><button onClick={() => { setEditing(v => !v); setConfirm(''); setNotice('') }}>Đổi khóa</button>{config.can_restore && <button onClick={() => { setConfirm('restore'); setNotice('') }}>Quay lại khóa trước</button>}<button onClick={() => void refresh()} disabled={busy}>Làm mới tài khoản</button><button onClick={() => { setConfirm('remove'); setNotice('') }}>Xóa khóa</button></div>}
    {confirm && <div className="cx-callout warn" role="group" aria-label="Xác nhận thao tác khóa"><span>{confirm === 'restore' ? `Quay lại khóa trước (mã ${config.previous?.fingerprint}, MCC ${formatCustomer(config.previous?.mcc)})? Khóa đang dùng được giữ lại để có thể đổi lại.` : 'Xóa khóa Google Ads của Team? Bản xem thử đã đọc vẫn được giữ.'}</span><div className="cx-actions"><button className="crm-primary" disabled={busy} onClick={() => void act(confirm)}>Xác nhận</button><button disabled={busy} onClick={() => setConfirm('')}>Hủy</button></div></div>}
    {editing && form}
    <dl className="cx-kv">
      <div><dt>MCC</dt><dd>{formatCustomer(config.mcc)}</dd></div>
      <div><dt>Danh tính</dt><dd>{config.identity}</dd></div>
      <div><dt>Mã phiên bản khóa</dt><dd><code>{config.fingerprint}</code></dd></div>
      <div><dt>Tài khoản đọc được</dt><dd>{readable.length}</dd></div>
      {config.previous && <div><dt>Khóa trước đó</dt><dd><code>{config.previous.fingerprint}</code> · MCC {formatCustomer(config.previous.mcc)}</dd></div>}
    </dl>
    <div className="table-wrap"><table className="cx-table"><caption className="sr-only">Tài khoản Google Ads dưới MCC</caption><thead><tr><th>Tài khoản</th><th>Mã</th><th>Tiền tệ</th><th className="cx-hide-sm">Múi giờ</th><th>Trạng thái</th></tr></thead>
      <tbody>{config.accounts.map(a => <tr key={a.customer_id}><td>{a.name || '—'}{a.manager && <small> · MCC</small>}</td><td>{formatCustomer(a.customer_id)}</td><td>{a.currency}</td><td className="cx-hide-sm">{a.timezone}</td><td><span className={`cx-state ${!a.available ? 'off' : a.status === 'ENABLED' ? 'ok' : 'off'}`}>{!a.available ? 'Không còn trong MCC' : a.status === 'ENABLED' ? 'Đang hoạt động' : a.status || '—'}</span></td></tr>)}</tbody></table></div>
    <div className="cx-fields" role="group" aria-label="Tỷ giá khối GG">
      {config.can_configure
        ? <><label>Tỷ giá khối GG (VND / USD)<input inputMode="decimal" placeholder={config.rate ?? '400'} value={rate} onChange={e => { setRate(e.target.value); setRateNote('') }}/></label>
          <div className="cx-actions"><button disabled={busy || !rate.trim()} onClick={() => void saveRate()}>Lưu tỷ giá</button></div></>
        : <p className="cx-muted">Tỷ giá khối GG: <b>{config.rate ?? '400'}</b> VND / USD</p>}
      <p className="cx-muted">Đang dùng <b>{config.rate ?? '400'}</b>. Chỉ áp dụng cho khối GG của Team này; mặc định 400.</p>
      {rateNote && <p role="status">{rateNote}</p>}
    </div>
    <p className="cx-muted" role="status" aria-label="Lịch đọc Google Ads">CRM tự đọc chi phí cùng giờ với Facebook và tính vào <b>khối GG</b> của Team (chưa cộng vào tổng Team và xếp hạng).{' '}
      {config.sync?.last_ok_at ? `Lần đọc gần nhất: ${new Date(config.sync.last_ok_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}.` : 'Chưa có lượt đọc theo lịch.'}
      {config.sync?.last_error && <b className="cx-sync-error"> Lượt gần nhất lỗi: {SYNC_ERRORS[config.sync.last_error] ?? 'không đọc được Google'}; khung giờ sau sẽ thử lại.</b>}</p>
    <section className="cx-preview" aria-label="Xem thử chi phí Google Ads">
      <h3>Xem thử chi phí theo campaign</h3>
      <p className="cx-muted">Đọc ngay một kỳ tối đa 31 ngày để đối chiếu tên campaign và chi phí. Kết quả cũng được dùng cho khối GG.</p>
      <div className="cx-fields">
        <label>Tài khoản<select value={account} onChange={e => setAccount(e.target.value)}>{readable.map(a => <option key={a.customer_id} value={a.customer_id}>{a.name} · {formatCustomer(a.customer_id)}</option>)}</select></label>
        <label>Từ ngày<input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)}/></label>
        <label>Đến ngày<input type="date" value={to} max={iso(today)} onChange={e => setTo(e.target.value)}/></label>
      </div>
      <div className="cx-actions">{config.can_configure && <button className="crm-primary" disabled={busy} onClick={() => void read(true)}>{busy ? 'Đang đọc…' : 'Đọc thử'}</button>}<button disabled={busy} onClick={() => void read(false)}>Xem bản đã đọc</button></div>
      {previewError && <p role="alert" className="crm-error">{previewError}</p>}
      {preview && <>
        <p className="cx-muted">{preview.account.name} · {preview.from} → {preview.to} · Tổng {preview.total} {preview.account.currency}{preview.fetched_at ? ` · đọc lúc ${new Date(preview.fetched_at).toLocaleString('vi-VN')}` : ' · chưa đọc kỳ này'}</p>
        {preview.campaigns.length ? <div className="table-wrap"><table className="cx-table cx-preview-table"><thead><tr><th>Campaign</th><th>Trạng thái</th><th>Tổng</th>{dates.map(d => <th key={d}>{d.slice(8)}/{d.slice(5, 7)}</th>)}</tr></thead>
          <tbody>{preview.campaigns.map(c => <tr key={c.campaign_id}><td>{c.name}</td><td>{c.status}</td><td className="cx-num">{c.total}</td>{dates.map(d => <td key={d} className="cx-num">{c.days[d] ?? '—'}</td>)}</tr>)}</tbody></table></div>
          : <p className="cx-muted">Không có campaign nào có dữ liệu trong kỳ này.</p>}
      </>}
    </section>
  </div>
}
