import { useEffect, useState } from 'react'
import { request } from '../api'
import { Badge, Card, EmptyState, Notice, Select, td, th } from '../ui/kit'
import { cx } from '../ui/tw'

type Grant = { employee_uuid: string; employee_code: string; display_name: string; team_name: string; role: string; version: number; eligible: boolean; rank: string; reads: 'company' | 'team' | 'none' }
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
  const granted = rows.filter(r => r.role).length
  return <Card title="Quyền MRECRM" description="Ai có Team đều xem được Team mình, gồm SĐT khách. Cột Quyền sửa chỉ quyết định việc sửa." actions={<Badge tone="primary"><span className="tabular-nums">{granted}</span> người được sửa</Badge>} flush className="overflow-hidden">
    {error && <div className="border-b border-line p-4"><Notice tone="danger">{error}</Notice></div>}
    <div className="max-h-[480px] overflow-auto">
      <table className="w-full min-w-[640px] border-separate border-spacing-0">
        <thead><tr><th scope="col" className={th}>Nhân sự</th><th scope="col" className={th}>Team</th><th scope="col" className={th}>Xem được</th><th scope="col" className={th}>Quyền sửa</th></tr></thead>
        <tbody>{rows.length === 0 ? <tr><td colSpan={4}><EmptyState icon="chart" title="Chưa có nhân sự đủ điều kiện"/></td></tr> : rows.map(r => <tr key={r.employee_uuid} className={cx('transition-colors hover:bg-surface-2/70', !r.eligible && !r.role && 'opacity-60')}>
          <td className={td}><span className="font-medium text-ink">{r.display_name}</span><small className="font-mono text-xs text-ink-3"> · {r.employee_code}</small></td>
          <td className={td}>{r.team_name || '—'}</td>
          <td className={td}>{r.reads === 'company' ? <Badge tone="info">Toàn công ty</Badge> : r.reads === 'team' ? <span className="text-[13px] text-ink">Team mình</span> : <span className="text-[13px] text-ink-3">Không vào được</span>}</td>
          <td className={td}><Select className="h-8 min-w-[220px] text-[13px]" aria-label={`Quyền sửa CRM ${r.employee_code}`} value={r.role} disabled={!!busy || (!r.eligible && !r.role) || r.employee_uuid === ownId} onChange={e => change(r, e.target.value)}><option value="">{r.reads === 'none' ? 'Không cấp' : 'Chỉ xem'}</option><option value="ceo" disabled={!r.eligible || r.rank !== 'ceo'}>CEO · Toàn công ty</option><option value="leader" disabled={!r.eligible || r.rank !== 'leader'}>Leader · Team lãnh đạo</option><option value="accountant" disabled={!r.eligible}>Kế toán · Các Team xem được</option><option value="ads" disabled={!r.eligible}>Ads · Phần của mình</option></Select></td>
        </tr>)}</tbody>
      </table>
    </div>
  </Card>
}
