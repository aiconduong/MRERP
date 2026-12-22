import { useState } from 'react'
import { request } from '../api'
import { OrderOverlay } from './OrderOverlay'
import './add-ad-accounts.css'

// ADR-0113: the Leader adds the Team's Facebook ad accounts by ID; CRM reads name, currency and timezone itself.
type Result = { input: string; account_id: string; state: 'added' | 'reactivated' | 'exists' | 'permission' | 'invalid' | 'error'; name: string; currency: string; timezone: string; message: string; shared_with: string[] }
type Answer = { results: Result[]; added: number; backfill: string }
const label: Record<Result['state'], [string, string]> = {
  added: ['ok', 'Đã thêm · Đang tính'], reactivated: ['ok', 'Đã thêm lại · Đang tính'], exists: ['gray', 'Đã có'],
  permission: ['err', 'Thiếu quyền'], invalid: ['err', 'ID sai'], error: ['err', 'Chưa thêm được'],
}

export function AddAdAccounts({ team, onClose, onAdded }: { team: string; onClose: () => void; onAdded: () => void }) {
  const [ids, setIds] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [answer, setAnswer] = useState<Answer | null>(null)
  async function submit() {
    setBusy(true); setError('')
    try {
      const r = await request<Answer>('/api/v1/crm/campaigns/source/accounts/', { method: 'POST', body: JSON.stringify({ team, ids }) })
      setAnswer(r)
      if (r.added) onAdded()
    } catch (e) { setError(e instanceof Error ? e.message : 'Chưa thêm được tài khoản.') } finally { setBusy(false) }
  }
  return <OrderOverlay kit="auto" title="Thêm tài khoản quảng cáo" onClose={() => { if (!busy) onClose() }}>
    <form className="aa-form" onSubmit={e => { e.preventDefault(); void submit() }}>
      <label>ID tài khoản<span className="aa-hint">Mỗi dòng một ID, có hoặc không có "act_". Dán được cả cột từ Sheet, tối đa 20 ID.</span>
        <textarea value={ids} onChange={e => setIds(e.target.value)} rows={6} disabled={busy} autoFocus spellCheck={false}/></label>
      {busy && <p role="status" className="aa-hint">Đang kiểm tra với token của Team…</p>}
      {error && <p role="alert" className="crm-error">{error}</p>}
      {answer && <table className="aa-results"><tbody>{answer.results.map((r, i) => <tr key={`${r.input}-${i}`}>
        <td><code>{r.account_id || r.input}</code>{r.name && <small>{r.name}</small>}{r.currency && <small>{r.currency} · {r.timezone}</small>}</td>
        <td><span className={`cpqc-tag ${label[r.state][0]}`}>{label[r.state][1]}</span>{r.shared_with.length > 0 && <span className="cpqc-tag warn">Chung với {r.shared_with.join(', ')}</span>}{r.message && <small>{r.message}</small>}</td></tr>)}</tbody></table>}
      {answer?.backfill && <p role="status" className="aa-hint">{answer.backfill}</p>}
      <div className="aa-actions">{answer ? <><button type="button" onClick={() => { setAnswer(null); setIds('') }}>Thêm ID khác</button><button type="button" className="crm-primary" onClick={onClose}>Xong</button></>
        : <><button type="button" disabled={busy} onClick={onClose}>Hủy</button><button className="crm-primary" disabled={busy || !ids.trim()}>{busy ? 'Đang kiểm tra…' : 'Kiểm tra và thêm'}</button></>}</div>
    </form>
  </OrderOverlay>
}
