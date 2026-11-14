import { useEffect, useState } from 'react'
import { request } from '../api'
import { FacebookTokenConfiguration } from './FacebookTokenConfiguration'

// ADR-0080 phase 1: the Team's CPQC source. The token itself never reaches the browser;
// the "token" line shows a prefix of the source revision fingerprint only.
type Pair = { id: string; name: string }
type Account = { account_id: string; name: string; currency: string; access: 'readable' | 'inactive' | 'missing_permission' | 'unknown'; account_status: string | null; business: Pair | null; last_fetched_at: string | null; error_code: string; error: string; cpqc: 'counting' | 'blocked'; shared_with: string[] }
type Source = { fingerprint: string; checked_at: string | null; configured: boolean; identity?: Pair; app?: Pair; permissions?: string[]; businesses?: Pair[] }
export type CpqcSource = { team: string; source: Source | null; accounts: Account[]; can_refresh: boolean }
const url = '/api/v1/crm/campaigns/source/'
// Never trust the shape: a missing or foreign response must not break the screen.
const valid = (r: unknown): r is CpqcSource => !!r && typeof r === 'object' && Array.isArray((r as CpqcSource).accounts)
const time = (s: string | null) => s ? new Date(s).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
const access = { readable: ['ok', 'Đọc được'], inactive: ['warn', 'Tài khoản bị khóa/tạm dừng'], missing_permission: ['err', 'Thiếu quyền'], unknown: ['gray', 'Chưa kiểm tra'] } as const

export function CpqcSourcePanel({ team }: { team: string }) {
  const [data, setData] = useState<CpqcSource | null>(null), [hidden, setHidden] = useState(false), [error, setError] = useState('')
  const [busy, setBusy] = useState(false), [shown, setShown] = useState(false), [rotate, setRotate] = useState(false)
  useEffect(() => {
    // Keyed by team in the parent: a new Team remounts with fresh state.
    const c = new AbortController()
    request<CpqcSource>(`${url}?${new URLSearchParams({ team })}`, { signal: c.signal }).then(r => { if (valid(r)) setData(r); else setHidden(true) })
      .catch(e => { if (c.signal.aborted) return; if (e?.status === 403) setHidden(true); else setError(e instanceof Error ? e.message : 'Không tải được nguồn CPQC.') })
    return () => c.abort()
  }, [team])
  async function refresh() {
    setBusy(true); setError('')
    try { const r = await request<CpqcSource>(url, { method: 'POST', body: JSON.stringify({ team, action: 'refresh' }) }); if (valid(r)) setData(r); else setError('Phản hồi nguồn không hợp lệ.') }
    catch (e) { setError(e instanceof Error ? e.message : 'Không kiểm tra được nguồn.') }
    finally { setBusy(false) }
  }
  if (hidden) return null
  const src = data?.source
  const blocked = data?.accounts.filter(a => a.cpqc === 'blocked').length ?? 0
  return <section className="wc-section cpqc-source" aria-labelledby="cpqc-source-title">
    <div className="wc-section-head"><h2 id="cpqc-source-title">CPQC · Nguồn</h2><small>Tài khoản quảng cáo theo quyền đã cấp trên Ads Manager</small>
      <span className="wc-spacer" />{data?.can_refresh && <button disabled={busy} onClick={() => void refresh()}>{busy ? 'Đang kiểm tra…' : 'Kiểm tra lại'}</button>}
      {data && src?.configured && <button onClick={() => setRotate(v => !v)} aria-expanded={rotate}>Đổi token</button>}</div>
    {error && <p role="alert" className="crm-error">{error}</p>}
    {!data && !error && <p role="status">Đang tải nguồn CPQC…</p>}
    {data && !src?.configured && <p className="wc-empty">Chưa có nguồn CPQC. Team chưa tính được chi phí quảng cáo.</p>}
    {data && src?.configured && <>
      {rotate && <div className="cpqc-rotate"><FacebookTokenConfiguration team={team} /><small>Chỉ người được chỉ định mới thấy ô nhập token.</small></div>}
      <dl className="cpqc-kv">
        <dt>Tài khoản nguồn</dt><dd>{src.identity ? `${src.identity.name} · ID ${src.identity.id}` : 'Chưa kiểm tra'}</dd>
        <dt>Business Manager</dt><dd>{src.businesses?.length ? src.businesses.map(b => `${b.name} · ID ${b.id}`).join(', ') : src.identity ? 'Không xác định' : '—'}</dd>
        <dt>Developer App</dt><dd>{src.app ? `${src.app.name} · App ID ${src.app.id}` : '—'}</dd>
        <dt>Token</dt><dd><code className="cpqc-secret">{shown ? `•••• mã nhận diện ${src.fingerprint}` : '••••••••••••••••'}</code><button className="wc-link" onClick={() => setShown(v => !v)}>{shown ? 'Ẩn' : 'Hiện'}</button></dd>
        <dt>Quyền</dt><dd>{src.permissions?.join(', ') || '—'}</dd>
        <dt>Kiểm tra lúc</dt><dd>{time(src.checked_at)}</dd>
      </dl>
      <div className="table-wrap"><table className="cpqc-accounts"><thead><tr><th>Tài khoản QC</th><th>ID</th><th>Quyền token</th><th>CPQC cho Team</th><th>Cập nhật</th></tr></thead>
        <tbody>{data.accounts.map(a => <tr key={a.account_id}><td><strong>{a.name}</strong>{a.business && <small>{a.business.name}</small>}</td><td><code>{a.account_id}</code></td>
          <td><span className={`cpqc-tag ${access[a.access][0]}`}>{access[a.access][1]}</span></td>
          <td><span className={`cpqc-tag ${a.cpqc === 'counting' ? 'ok' : 'err'}`}>{a.cpqc === 'counting' ? 'Đang tính' : 'Không tính được'}</span>{a.shared_with.length > 0 && <span className="cpqc-tag warn">Chung với {a.shared_with.join(', ')}</span>}{a.error && <small>{a.error}</small>}</td>
          <td>{time(a.last_fetched_at)}</td></tr>)}</tbody></table></div>
      {!data.accounts.length && <p className="wc-empty">Team chưa có tài khoản quảng cáo.</p>}
      {blocked > 0 && <p className="cpqc-note">{blocked} tài khoản không tính được CPQC. Chủ tài khoản cần cấp quyền cho tài khoản nguồn trên Business Manager.</p>}
    </>}
  </section>
}
