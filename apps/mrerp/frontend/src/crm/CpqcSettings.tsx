import { useEffect, useRef, useState } from 'react'
import { request } from '../api'
import { sheetMoney, type ReportMetrics } from './crm-api'

type Account = { account_id: string; name: string; currency: string; timezone: string; platform?: 'facebook' | 'google' }
type Preview = { uuid: string; before: ReportMetrics; after: ReportMetrics; sheet: ReportMetrics; issues: string[]; people: ({ name: string; employee_code: string; sheet_ad_cost: string | null; difference: string | null } & ReportMetrics)[] }
const base = '/api/v1/crm/cpqc/policies/'
export function CpqcSettings({ team, from, to, onSaved }: { team: string; from: string; to: string; onSaved: () => void }) {
  const [open, setOpen] = useState(false), [accounts, setAccounts] = useState<Account[]>([])
  const [rates, setRates] = useState<Record<string, string>>({}), [mode, setMode] = useState(''), [campaigns, setCampaigns] = useState('')
  const [evidence, setEvidence] = useState(''), [complete, setComplete] = useState(false), [confirmed, setConfirmed] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    if (!open || !team) return
    let active = true
    request<{ accounts: Account[] }>(`${base}?team=${encodeURIComponent(team)}`).then(data => { if (active) setAccounts(data.accounts) }).catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [open, team])
  function edited() { setPreview(null); setConfirmed(false); setMessage('') }
  async function inspect() {
    setBusy(true); setError(''); setPreview(null); setConfirmed(false)
    try {
      const data = await request<Preview>(base, { method: 'POST', body: JSON.stringify({ team, from, to, evidence, inventory_complete: complete, rules: { mode, campaigns: mode === 'selected' ? campaigns.split(/[\s,]+/).filter(Boolean) : [], accounts: accounts.filter(a => a.account_id in rates).map(a => ({ account_id: a.account_id, currency: a.currency, rate: rates[a.account_id].replace(',', '.') })) } }) })
      if (alive.current) setPreview(data)
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : 'Không xem trước được.') }
    finally { if (alive.current) setBusy(false) }
  }
  async function publish() {
    if (!preview) return
    setBusy(true); setError('')
    try {
      await request(`${base}${preview.uuid}/commit/`, { method: 'POST', body: JSON.stringify({ confirmed }) })
      if (alive.current) { setPreview(null); setConfirmed(false); setMessage('Đã áp dụng quy tắc cho kỳ này.'); onSaved() }
    } catch (e) { if (alive.current) { setError(e instanceof Error ? e.message : 'Không áp dụng được.'); setPreview(null); setConfirmed(false) } }
    finally { if (alive.current) setBusy(false) }
  }
  return <section className="cpqc-settings">
    <button onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="cpqc-settings-body">{open ? 'Đóng quy tắc CPQC' : 'Quy tắc CPQC · CEO'}</button>
    {open && <div id="cpqc-settings-body">
      <p>Áp dụng cho Team và kỳ đang chọn: <strong>{from} – {to}</strong>. Chỉ quy đổi chi phí Facebook; số đơn và doanh số giữ nguồn Sheet.</p>
      {!team ? <p>Chọn Team trước.</p> : <>
        <fieldset disabled={busy}><legend>Nguồn và căn cứ tính</legend>
          {accounts.length === 0 && <p>Chưa có tài khoản Facebook hoặc Google Ads được cấp cho Team. Cấp nguồn trong Cấu hình kết nối trước.</p>}
          {accounts.map(a => <div key={a.account_id} className="cpqc-account"><label><input type="checkbox" checked={a.account_id in rates} onChange={e => { const next = { ...rates }; if (e.target.checked) next[a.account_id] = a.currency === 'VND' ? '1' : ''; else delete next[a.account_id]; setRates(next); edited() }}/>{a.platform === 'google' && <b>Google Ads · </b>}{a.name} · {a.account_id} · {a.currency} · {a.timezone}</label>{a.account_id in rates && <label>Tỷ giá VND / {a.currency}<input aria-label={`Tỷ giá ${a.name}`} inputMode="decimal" value={rates[a.account_id]} onChange={e => { setRates({ ...rates, [a.account_id]: e.target.value }); edited() }} placeholder="Theo Sheet đã xác nhận"/></label>}</div>)}
          <label>Campaign được tính<select value={mode} onChange={e => { setMode(e.target.value); edited() }}><option value="">Chọn quy tắc đã đối chiếu</option><option value="all_recognized">Tất cả campaign đã nhận diện nhân sự</option><option value="selected">Danh sách campaign đã đối chiếu với Sheet</option></select></label>
          {mode === 'selected' && <label>Khóa campaign hợp lệ, mỗi dòng một khóa<textarea value={campaigns} onChange={e => { setCampaigns(e.target.value); edited() }} placeholder="act_123/456"/></label>}
          <label>Căn cứ tỷ giá, điều kiện lọc và nguồn Sheet<textarea value={evidence} maxLength={2000} onChange={e => { setEvidence(e.target.value); edited() }} placeholder="Ghi trang/ô Sheet, kỳ áp dụng, người xác nhận; không nhập token."/></label>
          <label><input type="checkbox" checked={complete} onChange={e => { setComplete(e.target.checked); edited() }}/>Đã xác minh đủ toàn bộ nguồn Facebook của Team trong kỳ. Bỏ chọn nếu mới đối chiếu một phần.</label>
          <button onClick={inspect} disabled={!mode || !Object.keys(rates).length || evidence.trim().length < 10}>Xem trước chênh lệch</button>
        </fieldset>
        {preview && <div><div className="table-wrap"><table><caption>CPQC theo dữ liệu hiện có · VND</caption><thead><tr><th>Sheet đã nhập</th><th>Facebook hiện tại</th><th>Sau áp dụng</th></tr></thead><tbody><tr><td>{sheetMoney(preview.sheet.ad_cost)}</td><td>{sheetMoney(preview.before.ad_cost)}</td><td>{sheetMoney(preview.after.ad_cost)}</td></tr></tbody></table></div>
          {preview.issues.map(issue => <p key={issue}>{issue}</p>)}
          <details><summary>Chi tiết từng nhân sự</summary><table><thead><tr><th>Nhân sự</th><th>CPQC Sheet</th><th>CPQC sau áp dụng</th><th>Chênh lệch</th></tr></thead><tbody>{preview.people.map(p => <tr key={p.employee_code}><td>{p.name} · {p.employee_code}</td><td>{sheetMoney(p.sheet_ad_cost)}</td><td>{sheetMoney(p.ad_cost)}</td><td>{sheetMoney(p.difference)}</td></tr>)}</tbody></table></details>
          <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)}/>Tôi đã kiểm tra quy tắc và chênh lệch với Sheet.</label><button disabled={busy || !confirmed} onClick={publish}>Áp dụng quy tắc CPQC</button>
        </div>}
      </>}
      {busy && <p role="status">Đang xử lý…</p>}{error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    </div>}
  </section>
}
