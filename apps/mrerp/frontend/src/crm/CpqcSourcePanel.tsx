import { useEffect, useRef, useState } from 'react'
import { request } from '../api'
import { FacebookTokenConfiguration, type TokenPermissions } from './FacebookTokenConfiguration'

// ADR-0080: the Team's CPQC source (shared token or the Team's own token). The token itself never reaches the browser;
// the "token" line shows a prefix of the source revision fingerprint only.
type Pair = { id: string; name: string }
type Account = { account_id: string; name: string; currency: string; access: 'readable' | 'inactive' | 'missing_permission' | 'unknown'; account_status: string | null; business: Pair | null; last_fetched_at: string | null; error_code: string; error: string; cpqc: 'counting' | 'blocked'; shared_with: string[] }
type Source = { fingerprint: string; checked_at: string | null; configured: boolean; kind?: 'shared' | 'own'; shared_teams?: number; identity?: Pair; app?: Pair; permissions?: string[]; businesses?: Pair[] }
type Health = { status: 'ok' | 'partial' | 'token_error' | 'not_configured' | 'unknown'; schedule_enabled: boolean; last_success_at: string | null; last_fetched_at: string | null; next_run_at: string | null; error_code: string; error: string; missing_permission: number; accounts: number }
export type CpqcSource = { team: string; source: Source | null; accounts: Account[]; can_refresh: boolean; health?: Health }
const url = '/api/v1/crm/campaigns/source/'
const configUrl = '/api/v1/crm/facebook/configuration/'
// Never trust the shape: a missing or foreign response must not break the screen.
const valid = (r: unknown): r is CpqcSource => !!r && typeof r === 'object' && Array.isArray((r as CpqcSource).accounts)
const time = (s: string | null | undefined) => s ? new Date(s).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
const access = { readable: ['ok', 'Đọc được'], inactive: ['warn', 'Tài khoản bị khóa/tạm dừng'], missing_permission: ['err', 'Thiếu quyền'], unknown: ['gray', 'Chưa kiểm tra'] } as const
const healthLabel = { ok: ['ok', 'Hoạt động'], partial: ['warn', 'Thiếu quyền một số tài khoản'], token_error: ['err', 'Lỗi token'], not_configured: ['err', 'Chưa có token'], unknown: ['gray', 'Chưa kiểm tra'] } as const
// EDU2 before EDU10, GD1..GD4: numbers compared as numbers, spaces ignored.
const collator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' })
const sortKey = (name: string) => name.replace(/\s+/g, '').toUpperCase()

// ADR-0088: the server keeps one previous token per source; only its fingerprint and time reach the browser.
type Perms = TokenPermissions & { previous?: { fingerprint: string; saved_at: string | null } | null; can_restore?: boolean }

export function CpqcSourcePanel({ team }: { team: string }) {
  const [data, setData] = useState<CpqcSource | null>(null), [hidden, setHidden] = useState(false), [error, setError] = useState('')
  const [busy, setBusy] = useState(false), [shown, setShown] = useState(false), [form, setForm] = useState<'rotate' | 'create' | null>(null)
  const [perms, setPerms] = useState<Perms>({ can_configure: false }), [version, setVersion] = useState(0)
  const [confirmRemove, setConfirmRemove] = useState(false), [confirmRestore, setConfirmRestore] = useState(false), [notice, setNotice] = useState('')
  const autoChecked = useRef(false)
  useEffect(() => {
    // Keyed by team in the parent: a new Team remounts with fresh state.
    const c = new AbortController()
    request<CpqcSource>(`${url}?${new URLSearchParams({ team })}`, { signal: c.signal }).then(r => { if (valid(r)) setData(r); else setHidden(true) })
      .catch(e => { if (c.signal.aborted) return; if (e?.status === 403) setHidden(true); else setError(e instanceof Error ? e.message : 'Không tải được nguồn CPQC.') })
    // Who may replace or add a token is decided by the server; this only hides refused buttons.
    request<Perms>(`${configUrl}?${new URLSearchParams({ team })}`, { signal: c.signal })
      .then(r => { if (r && typeof r === 'object' && typeof r.can_configure === 'boolean') setPerms(r) }).catch(() => undefined)
    return () => c.abort()
  }, [team, version])
  useEffect(() => {
    // A manager opening a source never checked (or whose 24 h check expired) reads it once, automatically.
    if (!data || autoChecked.current || !data.can_refresh || !data.source?.configured || data.source.identity) return
    autoChecked.current = true
    void refresh(true)
  }, [data])
  const saved = () => { setForm(null); setNotice(''); autoChecked.current = false; setVersion(v => v + 1) }
  async function refresh(quiet = false) {
    setBusy(true); if (!quiet) setError('')
    try { const r = await request<CpqcSource>(url, { method: 'POST', body: JSON.stringify({ team, action: 'refresh' }) }); if (valid(r)) setData(r); else if (!quiet) setError('Phản hồi nguồn không hợp lệ.') }
    catch (e) { if (!quiet) setError(e instanceof Error ? e.message : 'Không kiểm tra được nguồn.') }
    finally { setBusy(false) }
  }
  async function remove() {
    setBusy(true); setError('')
    try { await request(configUrl, { method: 'POST', body: JSON.stringify({ team, action: 'remove' }) }); setConfirmRemove(false); saved(); setNotice('Đã xóa token riêng. Team quay về token chung.') }
    catch (e) { setError(e instanceof Error ? e.message : 'Chưa xóa được token riêng.') }
    finally { setBusy(false) }
  }
  async function restore() {
    setBusy(true); setError('')
    try { await request(configUrl, { method: 'POST', body: JSON.stringify({ team, action: 'restore' }) }); setConfirmRestore(false); saved(); setNotice('Đã quay lại token trước. Token vừa thay được giữ lại làm token trước.') }
    catch (e) { setError(e instanceof Error ? e.message : 'Chưa quay lại được token trước.') }
    finally { setBusy(false) }
  }
  if (hidden) return null
  const src = data?.source, health = data?.health
  const accounts = [...(data?.accounts ?? [])].sort((a, b) => collator.compare(sortKey(a.name), sortKey(b.name)) || a.account_id.localeCompare(b.account_id))
  const blocked = accounts.filter(a => a.cpqc === 'blocked').length
  const own = src?.kind === 'own'
  const canEdit = perms.can_configure || perms.can_create
  return <section className="wc-section cpqc-source" aria-labelledby="cpqc-source-title">
    <div className="wc-section-head"><h2 id="cpqc-source-title">CPQC · Nguồn</h2><small>Tài khoản quảng cáo theo quyền đã cấp trên Ads Manager</small>
      <span className="wc-spacer" />{data?.can_refresh && <button disabled={busy} onClick={() => void refresh()}>{busy ? 'Đang kiểm tra…' : 'Kiểm tra quyền'}</button>}
      {data && perms.can_create && <button onClick={() => setForm(f => f === 'create' ? null : 'create')} aria-expanded={form === 'create'}>{src?.configured ? 'Dùng token riêng cho Team' : 'Thêm token'}</button>}
      {data && src?.configured && perms.can_configure && <button onClick={() => setForm(f => f === 'rotate' ? null : 'rotate')} aria-expanded={form === 'rotate'}>Đổi token</button>}
      {data && own && perms.can_configure && <button className="crm-danger" onClick={() => setConfirmRemove(v => !v)} aria-expanded={confirmRemove}>Xóa token riêng</button>}</div>
    {error && <p role="alert" className="crm-error">{error}</p>}
    {notice && <p role="status" className="cpqc-note">{notice}</p>}
    {!data && !error && <p role="status">Đang tải nguồn CPQC…</p>}
    {data && !canEdit && <p className="cpqc-note">Bạn chỉ xem được nguồn. Token riêng của Team do Leader Team hoặc CEO quản lý; token chung do CEO hoặc người được chỉ định quản lý.</p>}
    {confirmRemove && <div className="cpqc-rotate" role="group" aria-label="Xác nhận xóa token riêng">
      <p>Xóa token riêng khỏi máy chủ. Team quay về token chung; chi phí đã công bố giữ nguyên. Tài khoản mà token chung không đọc được sẽ báo thiếu quyền.</p>
      <button className="crm-danger" disabled={busy} onClick={() => void remove()}>{busy ? 'Đang xóa…' : 'Xác nhận xóa'}</button><button disabled={busy} onClick={() => setConfirmRemove(false)}>Hủy</button></div>}
    {confirmRestore && <div className="cpqc-rotate" role="group" aria-label="Xác nhận quay lại token trước">
      <p>Dùng lại token trước (mã {perms.previous?.fingerprint}). Token đang dùng được giữ lại làm token trước, nên có thể đổi lại. Chi phí đã lấy giữ nguyên. Tài khoản mà token trước không đọc được sẽ báo thiếu quyền.</p>
      <button className="crm-primary" disabled={busy} onClick={() => void restore()}>{busy ? 'Đang quay lại…' : 'Xác nhận quay lại'}</button><button disabled={busy} onClick={() => setConfirmRestore(false)}>Hủy</button></div>}
    {form && <div className="cpqc-rotate"><FacebookTokenConfiguration key={form} team={team} mode={form} permissions={perms} onSaved={saved} /></div>}
    {data && health && <div className="cpqc-health" aria-label="Tình trạng nguồn">
      <span className={`cpqc-tag ${healthLabel[health.status][0]}`}>{healthLabel[health.status][1]}</span>
      <span>Lượt CPQC thành công gần nhất: <strong>{time(health.last_success_at)}</strong></span>
      <span>Lấy dữ liệu gần nhất: <strong>{time(health.last_fetched_at)}</strong></span>
      <span>{health.schedule_enabled ? <>Lượt kế tiếp: <strong>{time(health.next_run_at)}</strong></> : <strong>Lịch CPQC đang tắt</strong>}</span>
      {health.missing_permission > 0 && <span>{health.missing_permission}/{health.accounts} tài khoản thiếu quyền</span>}
      {health.error && <small className="crm-error">{health.error}</small>}
    </div>}
    {data && !src?.configured && <p className="wc-empty">Chưa có nguồn CPQC. Team chưa tính được chi phí quảng cáo.</p>}
    {data && src?.configured && <>
      <dl className="cpqc-kv">
        <dt>Loại nguồn</dt><dd>{own ? 'Token riêng của Team' : src.kind === 'shared' ? `Token chung · ${src.shared_teams ?? 1} Team` : '—'}</dd>
        <dt>Tài khoản nguồn</dt><dd>{src.identity ? `${src.identity.name} · ID ${src.identity.id}` : busy ? 'Đang kiểm tra…' : 'Chưa kiểm tra'}</dd>
        <dt>Business Manager</dt><dd>{src.businesses?.length ? src.businesses.map(b => `${b.name} · ID ${b.id}`).join(', ') : src.identity ? 'Không xác định' : '—'}</dd>
        <dt>Developer App</dt><dd>{src.app ? `${src.app.name} · App ID ${src.app.id}` : '—'}</dd>
        <dt>Token</dt><dd><code className="cpqc-secret">{shown ? `•••• mã nhận diện ${src.fingerprint}` : '••••••••••••••••'}</code><button className="wc-link" onClick={() => setShown(v => !v)}>{shown ? 'Ẩn' : 'Hiện'}</button></dd>
        {perms.can_configure && <><dt>Token trước đó</dt><dd>{perms.previous ? <>mã <code>{perms.previous.fingerprint}</code> · thay lúc {time(perms.previous.saved_at)}{perms.can_restore && <button className="wc-link" disabled={busy} onClick={() => setConfirmRestore(v => !v)} aria-expanded={confirmRestore}>Quay lại token trước</button>}</> : 'Chưa có'}<small>Máy chủ giữ token ngay trước lần đổi gần nhất để quay lại khi cần; token không hiện ra ở đây.</small></dd></>}
        <dt>Quyền</dt><dd>{src.permissions?.join(', ') || '—'}</dd>
        <dt>Kiểm tra lúc</dt><dd>{time(src.checked_at)}</dd>
      </dl>
      <div className="table-wrap"><table className="cpqc-accounts"><thead><tr><th>Tài khoản QC</th><th>ID</th><th>Quyền token</th><th>CPQC cho Team</th><th>Cập nhật</th></tr></thead>
        <tbody>{accounts.map(a => <tr key={a.account_id}><td><strong>{a.name}</strong>{a.business && <small>{a.business.name}</small>}</td><td><code>{a.account_id}</code></td>
          <td><span className={`cpqc-tag ${access[a.access][0]}`}>{access[a.access][1]}</span></td>
          <td><span className={`cpqc-tag ${a.cpqc === 'counting' ? 'ok' : 'err'}`}>{a.cpqc === 'counting' ? 'Đang tính' : 'Không tính được'}</span>{a.shared_with.length > 0 && <span className="cpqc-tag warn">Chung với {a.shared_with.join(', ')}</span>}{a.error && <small>{a.error}</small>}</td>
          <td>{time(a.last_fetched_at)}</td></tr>)}</tbody></table></div>
      {!accounts.length && <p className="wc-empty">Team chưa có tài khoản quảng cáo.</p>}
      {blocked > 0 && <p className="cpqc-note">{blocked} tài khoản không tính được CPQC. Chủ tài khoản cần cấp quyền cho tài khoản nguồn trên Business Manager.</p>}
    </>}
  </section>
}
