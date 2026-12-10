import { useCallback, useEffect, useRef, useState } from 'react'
import { request } from '../../api'

/** ADR-0149: one Shopee app (partner_id + partner_key) per Team; the Leader authorises shops; each shop belongs to one person. */
const url = '/api/v1/crm/shopee/configuration/'
type Owner = { uuid: string; name: string; code: string; valid_from: string }
type Shop = { uuid: string; shop_id: number; shop_name: string; region: string; state: 'ok' | 'reauthorize'; refresh_expires_at: string | null
  owner: Owner | null; last_sync: { state: string; error_code: string; finished_at: string | null } | null }
type Config = { configured: boolean; can_configure: boolean; can_restore: boolean; fingerprint: string | null; partner_id: number | null; environment: string | null
  previous: { fingerprint: string; saved_at: string | null } | null; shops: Shop[]; employees?: { uuid: string; name: string; code: string }[] }
type Challenge = { nonce: string; revision: string; public_key: string; actor: string; source: string }

const encode = (value: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(value)))
const message = (e: unknown) => e instanceof Error && e.message ? e.message : 'Không thực hiện được. Thử lại.'
const when = (value: string | null) => value ? new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : 'chưa đọc'
const day = (value: string | null) => value ? new Date(value).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—'

async function seal(partner_id: number, partner_key: string, environment: string, challenge: Challenge) {
  const publicKey = await crypto.subtle.importKey('spki', Uint8Array.from(atob(challenge.public_key), c => c.charCodeAt(0)), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
  const aes = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12)), encoder = new TextEncoder()
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(challenge.nonce) }, aes,
    encoder.encode(JSON.stringify({ partner_id, partner_key, environment, revision: challenge.revision, actor: challenge.actor, source: challenge.source })))
  const wrapped = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, publicKey, await crypto.subtle.exportKey('raw', aes))
  return { nonce: challenge.nonce, key: encode(wrapped), iv: encode(iv), ciphertext: encode(ciphertext) }
}

export function ShopeeAdsPanel({ team, onChanged }: { team: string; onChanged?: () => void }) {
  const [config, setConfig] = useState<Config | null>(null), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [editing, setEditing] = useState(false), [confirm, setConfirm] = useState<'' | 'restore' | 'remove'>(''), [busy, setBusy] = useState(false)
  const [partner, setPartner] = useState(''), [key, setKey] = useState(''), [environment, setEnvironment] = useState('live'), [formError, setFormError] = useState('')
  const [picking, setPicking] = useState(''), [person, setPerson] = useState('')
  const handled = useRef(false)
  const load = useCallback(() => {
    setError('')
    request<Config>(`${url}?${new URLSearchParams({ team })}`).then(setConfig).catch(e => setError(message(e)))
  }, [team])
  useEffect(() => { setConfig(null); setEditing(false); load() }, [load])

  // Shopee sends the Leader back here with ?code=…&shop_id=… (or main_account_id=…) after "Confirm".
  useEffect(() => {
    if (handled.current) return
    const q = new URLSearchParams(window.location.search)
    const code = q.get('code'), shop = q.get('shop_id'), main = q.get('main_account_id')
    if (!code || q.get('source') !== 'shopee_ads' || q.get('team') !== team) return
    handled.current = true
    for (const k of ['code', 'shop_id', 'main_account_id']) q.delete(k)
    window.history.replaceState(null, '', `${window.location.pathname}?${q}`)
    setBusy(true); setNotice('')
    request<{ shops: Shop[] }>('/api/v1/crm/shopee/authorize/', { method: 'POST', body: JSON.stringify({ team, code, ...(main ? { main_account_id: main } : { shop_id: shop }) }) })
      .then(r => { setNotice(`Đã uỷ quyền ${r.shops?.length ?? 0} shop. Gắn mỗi shop cho một nhân sự bên dưới.`); load(); onChanged?.() })
      .catch(e => setError(message(e))).finally(() => setBusy(false))
  }, [team, load, onChanged])

  async function save() {
    setFormError(''); setNotice('')
    const id = Number(partner.trim())
    if (!Number.isInteger(id) || id <= 0) return setFormError('Partner ID là số, lấy ở trang chi tiết app trên open.shopee.com.')
    if (key.trim().length < 16) return setFormError('Dán Partner Key của app (bấm hình con mắt trên open.shopee.com để hiện).')
    if (!crypto.subtle) return setFormError('Mở bằng HTTPS để lưu khóa.')
    setBusy(true)
    try {
      const challenge = await request<Challenge>(url, { method: 'POST', body: JSON.stringify({ team, action: 'challenge' }) })
      const envelope = await seal(id, key.trim(), environment, challenge); setKey('')
      await request(url, { method: 'POST', body: JSON.stringify({ team, action: 'rotate', envelope, source: challenge.source }) })
      setEditing(false); setPartner(''); setNotice('Đã lưu khóa app. Bấm "Uỷ quyền shop" để Leader chọn shop.'); load(); onChanged?.()
    } catch (e) { setFormError(message(e)) } finally { setBusy(false) }
  }
  async function act(action: 'restore' | 'remove') {
    setBusy(true); setError(''); setNotice('')
    try {
      await request(url, { method: 'POST', body: JSON.stringify({ team, action }) })
      setConfirm(''); setNotice(action === 'restore' ? 'Đã quay lại khóa trước.' : 'Đã xóa khóa Shopee của Team. Số đã đọc vẫn giữ.'); load(); onChanged?.()
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }
  async function authorize() {
    setBusy(true); setError('')
    try { const r = await request<{ url: string }>(`/api/v1/crm/shopee/auth-link/?${new URLSearchParams({ team })}`); window.location.assign(r.url) }
    catch (e) { setError(message(e)); setBusy(false) }
  }
  async function setOwner(shop: Shop, remove = false) {
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/v1/crm/shopee/shops/${shop.uuid}/owner/`, remove ? { method: 'DELETE' } : { method: 'POST', body: JSON.stringify({ employee: person }) })
      setPicking(''); setPerson(''); setNotice(remove ? `Đã gỡ người giữ shop ${shop.shop_name}. Từ hôm nay vào "Chưa nhận diện".` : `Đã gắn shop ${shop.shop_name}. Áp từ hôm nay, số cũ giữ người cũ.`); load(); onChanged?.()
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }

  if (error && !config) return <p role="alert" className="crm-error">{error}</p>
  if (!config) return <p role="status">Đang tải nguồn Shopee Ads…</p>
  const form = <div className="cx-form" role="group" aria-label="Khóa app Shopee">
    <ol className="cx-steps"><li>Mở app của công ty trên <b>open.shopee.com</b> (loại Hệ thống nội bộ của người bán, trạng thái Online).</li><li>Chép <b>Live Partner_id</b> và <b>Live API Partner Key</b> vào đây.</li></ol>
    <div className="cx-fields">
      <label>Partner ID<input inputMode="numeric" autoComplete="off" placeholder="2038754" value={partner} onChange={e => { setPartner(e.target.value); setFormError('') }}/></label>
      <label>Partner Key<input type="password" autoComplete="off" value={key} onChange={e => { setKey(e.target.value); setFormError('') }}/></label>
      <label>Môi trường<select value={environment} onChange={e => setEnvironment(e.target.value)}><option value="live">Live (số thật)</option><option value="test">Test (thử)</option></select></label>
    </div>
    <p className="cx-muted">Khóa được mã hóa ngay trên trình duyệt và chuyển thẳng cho bộ đọc; CRM không lưu khóa. Bộ đọc chỉ đọc, không sửa gì trên Shopee.</p>
    {formError && <p role="alert" className="crm-error">{formError}</p>}
    <div className="cx-actions"><button className="crm-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Đang lưu…' : 'Lưu khóa'}</button>{config.configured && <button disabled={busy} onClick={() => { setEditing(false); setFormError('') }}>Hủy</button>}</div>
  </div>
  if (!config.configured) return config.can_configure ? form : <p className="cx-muted">Team chưa có app Shopee. CEO hoặc Leader của Team thêm khóa tại đây.</p>
  return <div className="cx-google">
    {notice && <p role="status" className="cx-callout ok">{notice}</p>}
    {error && <p role="alert" className="crm-error">{error}</p>}
    {config.can_configure && <div className="cx-actions"><button className="crm-primary" disabled={busy} onClick={() => void authorize()}>Uỷ quyền shop</button><button onClick={() => { setEditing(v => !v); setConfirm(''); setNotice('') }}>Đổi khóa</button>{config.can_restore && <button onClick={() => setConfirm('restore')}>Quay lại khóa trước</button>}<button onClick={() => setConfirm('remove')}>Xóa khóa</button></div>}
    {confirm && <div className="cx-callout warn" role="group" aria-label="Xác nhận thao tác khóa"><span>{confirm === 'restore' ? `Quay lại khóa trước (mã ${config.previous?.fingerprint})?` : 'Xóa khóa Shopee của Team? CRM ngừng đọc; số đã đọc vẫn giữ. Muốn đọc lại phải nhập khóa và uỷ quyền lại.'}</span><div className="cx-actions"><button className="crm-primary" disabled={busy} onClick={() => void act(confirm)}>Xác nhận</button><button disabled={busy} onClick={() => setConfirm('')}>Hủy</button></div></div>}
    {editing && form}
    <dl className="cx-kv" aria-label="App Shopee">
      <div><dt>Partner ID</dt><dd>{config.partner_id}{config.environment === 'test' && ' · Test'}</dd></div>
      <div><dt>Mã phiên bản khóa</dt><dd><code>{config.fingerprint}</code></dd></div>
      <div><dt>Shop đã uỷ quyền</dt><dd>{config.shops.length}</dd></div>
    </dl>
    {config.can_configure && <p className="cx-muted">"Uỷ quyền shop" mở trang Shopee: Leader đăng nhập <b>tài khoản chính</b>, chọn các shop, bấm Confirm rồi được đưa về đây.</p>}
    <div className="table-wrap"><table className="cx-table"><caption className="sr-only">Shop Shopee của Team</caption><thead><tr><th>Shop</th><th>Nhân sự giữ shop</th><th>Uỷ quyền đến</th><th>Lần đọc gần nhất</th><th>Trạng thái</th></tr></thead>
      <tbody>{config.shops.map(s => <tr key={s.uuid}>
        <td>{s.shop_name || '—'}<small> · {s.shop_id}</small></td>
        <td>{picking === s.uuid
          ? <span className="cx-actions"><select aria-label={`Nhân sự giữ shop ${s.shop_name}`} value={person} onChange={e => setPerson(e.target.value)}><option value="" disabled>Chọn nhân sự</option>{(config.employees ?? []).map(e => <option key={e.uuid} value={e.uuid}>{e.name}{e.code ? ` · ${e.code}` : ''}</option>)}</select><button className="crm-primary" disabled={busy || !person} onClick={() => void setOwner(s)}>Lưu</button><button disabled={busy} onClick={() => setPicking('')}>Hủy</button></span>
          : <>{s.owner ? <>{s.owner.name}{s.owner.code && <small> · {s.owner.code}</small>}<small> · từ {day(s.owner.valid_from)}</small></> : <span className="wc-muted">Chưa nhận diện</span>}
            {config.can_configure && <><button className="wc-link" onClick={() => { setPicking(s.uuid); setPerson(s.owner?.uuid ?? '') }}>{s.owner ? 'Đổi' : 'Gắn người'}</button>{s.owner && <button className="wc-link" disabled={busy} onClick={() => void setOwner(s, true)}>Gỡ</button>}</>}</>}
        </td>
        <td>{day(s.refresh_expires_at)}</td>
        <td>{when(s.last_sync?.finished_at ?? null)}{s.last_sync && s.last_sync.state !== 'ok' && <small className="wc-warn"> · lỗi {s.last_sync.error_code}</small>}</td>
        <td><span className={`cx-state ${s.state === 'ok' ? 'ok' : 'off'}`}>{s.state === 'ok' ? 'Đang đọc' : 'Cần uỷ quyền lại'}</span></td>
      </tr>)}</tbody></table></div>
    {!config.shops.length && <p className="cx-muted">Chưa có shop nào. Bấm "Uỷ quyền shop".</p>}
  </div>
}
