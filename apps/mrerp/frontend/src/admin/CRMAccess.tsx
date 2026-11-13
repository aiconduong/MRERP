import { useEffect, useState } from 'react'
import { request } from '../api'

type Grant = { employee_uuid: string; employee_code: string; display_name: string; team_name: string; role: string; version: number; eligible: boolean }
export function CRMAccess({ ownId }: { ownId?: string | null }) {
  const [rows, setRows] = useState<Grant[]>([]), [error, setError] = useState(''), [busy, setBusy] = useState('')
  function load() { return request<Grant[]>('/api/v1/people/access/crm/').then(setRows) }
  useEffect(() => { load().catch(e => setError(e.message)) }, [])
  async function change(row: Grant, role: string) {
    setBusy(row.employee_uuid); setError('')
    try { await request('/api/v1/people/access/crm/', { method: 'POST', body: JSON.stringify({ employee_uuid: row.employee_uuid, version: row.version, role }) }); await load() }
    catch (e) { setError(e instanceof Error ? e.message : 'Không lưu được quyền CRM.') }
    finally { setBusy('') }
  }
  return <section className="panel"><h3>Quyền MRECRM</h3><p>Quyền riêng cho CRM. HR không tự được truy cập; Ads chỉ đọc phần được giao và không thấy liên hệ khách.</p>{error && <div className="alert alert--error" role="alert">{error}</div>}<div className="access-table"><table style={{ width: '100%' }}><thead><tr><th>Nhân sự</th><th>Team</th><th>Quyền CRM</th></tr></thead><tbody>{rows.map(r => <tr key={r.employee_uuid}><td>{r.display_name}<small> · {r.employee_code}</small></td><td>{r.team_name || '—'}</td><td><select aria-label={`Quyền CRM ${r.employee_code}`} value={r.role} disabled={!!busy || (!r.eligible && !r.role) || r.employee_uuid === ownId} onChange={e => change(r, e.target.value)}><option value="">Không cấp</option><option value="ceo" disabled={!r.eligible}>CEO</option><option value="leader" disabled={!r.eligible}>Leader · Team lãnh đạo</option><option value="accountant" disabled={!r.eligible}>Kế toán · Toàn công ty</option><option value="ads" disabled={!r.eligible}>Ads · Phần được giao</option></select></td></tr>)}</tbody></table></div></section>
}
