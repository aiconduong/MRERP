import { useEffect, useRef, useState } from 'react'
import { request } from '../api'
import { type TokenPermissions } from './FacebookTokenConfiguration'
import { AddAdAccounts } from './AddAdAccounts'
import { CpqcTokenBoxes, type TokenInfo, type TokenPerms } from './CpqcTokenBoxes'
import { kitRoot } from './ops-ui'

// ADR-0080: the Team's CPQC source (shared token or the Team's own token). The token itself never reaches the browser;
// the "token" line shows a prefix of the source revision fingerprint only.
type Pair = { id: string; name: string }
type Identity = Pair & { kind?: 'system_user' | 'user' | null }
type Account = { account_id: string; name: string; currency: string; access: 'readable' | 'inactive' | 'missing_permission' | 'unknown'; account_status: string | null; business: Pair | null; last_fetched_at: string | null; error_code: string; error: string; cpqc: 'counting' | 'blocked'; shared_with: string[]; token?: string }
type Source = { fingerprint: string; checked_at: string | null; configured: boolean; kind?: 'shared' | 'own'; shared_teams?: number; identity?: Identity; app?: Pair; permissions?: string[]; businesses?: Pair[] }
type Health = { status: 'ok' | 'partial' | 'token_error' | 'not_configured' | 'new_token' | 'unknown'; schedule_enabled: boolean; last_success_at: string | null; last_fetched_at: string | null; next_run_at: string | null; error_code: string; error: string; missing_permission: number; accounts: number }
export type CpqcSource = { team: string; source: Source | null; accounts: Account[]; can_refresh: boolean; health?: Health; policy_pending?: string[]; tokens?: TokenInfo[] }
const url = '/api/v1/crm/campaigns/source/'
const configUrl = '/api/v1/crm/facebook/configuration/'
// Never trust the shape: a missing or foreign response must not break the screen.
const valid = (r: unknown): r is CpqcSource => !!r && typeof r === 'object' && Array.isArray((r as CpqcSource).accounts)
const time = (s: string | null | undefined) => s ? new Date(s).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
const access = { readable: ['ok', 'Đọc được'], inactive: ['warn', 'Tài khoản bị khóa/tạm dừng'], missing_permission: ['err', 'Thiếu quyền'], unknown: ['gray', 'Chưa kiểm tra'] } as const
// User 03/12/2026: the table says why Meta stopped an account, not one shared "khóa/tạm dừng" label.
const metaReason: Record<string, readonly [string, string]> = { disabled: ['err', 'Bị Meta vô hiệu hóa'], unsettled: ['warn', 'Nợ thanh toán'], pending_review: ['warn', 'Meta đang xét duyệt'], grace_period: ['warn', 'Đang ân hạn thanh toán'], closed: ['gray', 'Tài khoản đã đóng'] }
const accessTag = (a: Account) => (a.access === 'inactive' && a.account_status ? metaReason[a.account_status] : undefined) ?? access[a.access]
const healthLabel = { ok: ['ok', 'Hoạt động'], partial: ['warn', 'Thiếu quyền một số tài khoản'], token_error: ['err', 'Lỗi token'], not_configured: ['err', 'Chưa có token'], new_token: ['gray', 'Token mới · chờ lượt CPQC đầu'], unknown: ['gray', 'Chưa kiểm tra'] } as const
// EDU2 before EDU10, GD1..GD4: numbers compared as numbers, spaces ignored.
const collator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' })
const sortKey = (name: string) => name.replace(/\s+/g, '').toUpperCase()
// CRM only needs read access; anything beyond these is flagged.
const READ_ONLY = new Set(['ads_read', 'public_profile'])
// ADR-0088: the server keeps one previous token per source; only its fingerprint and time reach the browser.
// ADR-0124: Token 2…N come with their own previous token and rights.
type Perms = TokenPermissions & TokenPerms

export function CpqcSourcePanel({ team }: { team: string }) {
  const [data, setData] = useState<CpqcSource | null>(null), [hidden, setHidden] = useState(false), [error, setError] = useState('')
  // `checking`: the token being checked (null = Token 1), undefined when none.
  const [checking, setChecking] = useState<string | null | undefined>(undefined)
  const [perms, setPerms] = useState<Perms>({ can_configure: false }), [version, setVersion] = useState(0)
  const [notice, setNotice] = useState('')
  const [adding, setAdding] = useState(false)  // ADR-0113
  const autoChecked = useRef(new Set<string>())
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
    // A manager opening a source never checked (or whose 24 h check expired) reads it once, automatically:
    // Token 1 first, then each further token, one at a time (ADR-0124).
    if (!data || checking !== undefined || !data.can_refresh || !data.source?.configured) return
    const boxes = data.tokens?.length ? data.tokens : [{ id: null, identity: data.source.identity }]
    const next = boxes.find(t => !t.identity && !autoChecked.current.has(t.id ?? 'first'))
    if (!next) return
    autoChecked.current.add(next.id ?? 'first')
    void refresh(next.id, true)
  }, [data, checking])
  const saved = (message = '') => { setNotice(message); autoChecked.current = new Set(); setVersion(v => v + 1) }
  async function refresh(token: string | null = null, quiet = false) {
    setChecking(token); if (!quiet) setError('')
    try {
      const r = await request<CpqcSource>(url, { method: 'POST', body: JSON.stringify(token ? { team, action: 'refresh', token } : { team, action: 'refresh' }) })
      if (valid(r)) setData(r); else if (!quiet) setError('Phản hồi nguồn không hợp lệ.')
    }
    catch (e) { setError(`Chưa kiểm tra được token${e instanceof Error && e.message ? `: ${e.message}` : '.'}`) }
    finally { setChecking(undefined) }
  }
  if (hidden) return null
  const src = data?.source, health = data?.health
  const accounts = [...(data?.accounts ?? [])].sort((a, b) => collator.compare(sortKey(a.name), sortKey(b.name)) || a.account_id.localeCompare(b.account_id))
  const own = src?.kind === 'own'
  const canEdit = perms.can_configure || perms.can_create
  const extra = (src?.permissions ?? []).filter(p => !READ_ONLY.has(p))
  // ADR-0124: one box per token. A response without `tokens` (older server) is Token 1 from the source fields.
  const tokens: TokenInfo[] = data?.tokens?.length ? data.tokens : src?.configured ? [{ id: null, label: 'Token 1', fingerprint: src.fingerprint,
    accounts: accounts.length, checked_at: src.checked_at, status: 'unknown', identity: src.identity, businesses: src.businesses }] : []
  const several = tokens.length > 1
  return <section {...kitRoot} className="tw kit-auto wc-section cpqc-source" aria-labelledby="cpqc-source-title">
    <div className="wc-section-head"><h2 id="cpqc-source-title">CPQC · Nguồn</h2></div>
    {error && <p role="alert" className="crm-error">{error}</p>}
    {notice && <p role="status" className="cpqc-note">{notice}</p>}
    {!data && !error && <p role="status">Đang tải nguồn CPQC…</p>}
    {data && src?.configured && extra.length > 0 && <p className="cpqc-warning" role="note">Token có quyền ngoài <code>ads_read</code>: {extra.join(', ')}.</p>}
    {data && !canEdit && <p className="cpqc-note">Chỉ xem. Leader Team hoặc CEO đổi token.</p>}
    {data && (src?.configured || canEdit) && <CpqcTokenBoxes team={team} tokens={tokens} perms={perms} own={own} shared={src?.kind === 'shared'}
      sharedTeams={src?.shared_teams ?? 1} canRefresh={!!data.can_refresh} checking={checking} onRefresh={id => void refresh(id)} onChanged={saved} />}
    {data && health && <div className="cpqc-health" aria-label="Tình trạng nguồn">
      <span className={`cpqc-tag ${healthLabel[health.status][0]}`}>{healthLabel[health.status][1]}</span>
      <span>CPQC xong: <strong>{time(health.last_success_at)}</strong></span>
      <span>Lấy số: <strong>{time(health.last_fetched_at)}</strong></span>
      <span>{health.schedule_enabled ? <>Lượt tới: <strong>{time(health.next_run_at)}</strong></> : <strong>Lịch CPQC đang tắt</strong>}</span>
      {health.missing_permission > 0 && <span>{health.missing_permission}/{health.accounts} tài khoản thiếu quyền</span>}
      {/* ADR-0097: new accounts join the month's rule at its rate; these could not (no rule or no single rate). */}
      {!!data.policy_pending?.length && <span className="cpqc-tag warn" title={data.policy_pending.join(', ')}>{data.policy_pending.length} tài khoản chưa vào quy tắc CPQC</span>}
      {health.error && <small className="crm-error">{health.error}</small>}
    </div>}
    {data && !src?.configured && <p className="wc-empty">Chưa có nguồn CPQC.</p>}
    {data && src?.configured && <>
      <dl className="cpqc-kv">
        <dt>Loại nguồn</dt><dd>{own ? (several ? `Token riêng của Team · ${tokens.length} token` : 'Token riêng của Team') : src.kind === 'shared' ? `Token chung · ${src.shared_teams ?? 1} Team` : '—'}</dd>
        <dt>Business Manager</dt><dd>{src.businesses?.length ? src.businesses.map(b => `${b.name} · ID ${b.id}`).join(', ') : '—'}</dd>
        <dt>Developer App</dt><dd>{src.app ? `${src.app.name} · App ID ${src.app.id}` : '—'}</dd>
        <dt>Quyền{several ? ' (Token 1)' : ''}</dt><dd>{src.permissions?.length ? src.permissions.map(p => <span key={p} className={`cpqc-tag ${p === 'ads_read' ? 'ok' : READ_ONLY.has(p) ? 'gray' : 'warn'}`}>{p}</span>) : '—'}</dd>
      </dl>
      {data.can_refresh && <div className="aa-bar"><button className="aa-add" onClick={() => setAdding(true)}>+ Thêm tài khoản</button></div>}
      <div className="table-wrap"><table className="cpqc-accounts"><thead><tr><th>Tài khoản QC</th><th>ID</th>{several && <th>Token</th>}<th>Trạng thái Meta</th><th>CPQC cho Team</th><th>Cập nhật</th></tr></thead>
        <tbody>{accounts.map(a => <tr key={a.account_id}><td><strong>{a.name}</strong>{a.business && <small>{a.business.name}</small>}</td><td><code>{a.account_id}</code></td>{several && <td>{a.token ?? 'Token 1'}</td>}
          <td><span className={`cpqc-tag ${accessTag(a)[0]}`}>{accessTag(a)[1]}</span></td>
          <td><span className={`cpqc-tag ${a.cpqc === 'counting' ? 'ok' : 'err'}`}>{a.cpqc === 'counting' ? 'Đang tính' : 'Không tính được'}</span>{a.shared_with.length > 0 && <span className="cpqc-tag warn">Chung với {a.shared_with.join(', ')}</span>}{a.error && <small>{a.error}</small>}</td>
          <td>{time(a.last_fetched_at)}</td></tr>)}</tbody></table></div>
      {!accounts.length && <p className="wc-empty">Team chưa có tài khoản quảng cáo.</p>}
      {adding && <AddAdAccounts team={team} onClose={() => setAdding(false)} onAdded={() => setVersion(v => v + 1)}/>}
    </>}
  </section>
}
