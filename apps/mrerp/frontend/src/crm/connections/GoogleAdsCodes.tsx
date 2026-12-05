import { useCallback, useEffect, useState } from 'react'
import { request } from '../../api'

type Code = { uuid: string; code: string; employee_uuid: string; employee_name: string; employee_code: string; active: boolean; former?: boolean; left_on?: string | null; locked?: boolean; from_erp?: boolean }
const day = (iso?: string | null) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : ''
const fail = (e: unknown, fallback: string) => e instanceof Error && e.message ? e.message : fallback

/** ADR-0096: the Ads code on a Google campaign name (TULT - VIT - …) → a person of the Team. ADR-0128 (user
 * 03/12/2026): the code is filled on the ERP profile only; this table is read-only. */
export function GoogleAdsCodes({ team }: { team: string; canEdit?: boolean; onChanged?: () => void }) {
  const [codes, setCodes] = useState<Code[] | null>(null), [error, setError] = useState('')
  const load = useCallback(() => request<{ codes?: Code[] }>(`/api/v1/crm/google/ads-codes/?team=${encodeURIComponent(team)}`).then(r => setCodes(r.codes ?? [])).catch(e => setError(fail(e, 'Không tải được mã Ads.'))), [team])
  useEffect(() => { setCodes(null); void load() }, [load])
  return <section className="cx-mccs" aria-label="Mã Ads">
    <h3>Mã Ads</h3>
    <p className="cx-muted">Mã Ads điền ở hồ sơ nhân sự ERP. Mã chưa có người tính vào "Chưa nhận diện".</p>
    {!codes ? <p role="status">Đang tải mã Ads…</p> :
      <div className="table-wrap"><table className="cx-table"><caption className="sr-only">Mã Ads của Team</caption>
        <thead><tr><th>Mã Ads</th><th>Nhân sự</th><th>Trạng thái</th></tr></thead>
        <tbody>{codes.length ? codes.map(row => <tr key={row.uuid}><td><code>{row.code}</code></td>
          <td>{row.employee_name || '—'}{row.employee_code && <small> · {row.employee_code}</small>}</td>
          <td><span className={`cx-state ${row.active ? 'ok' : 'off'}`}>{row.former ? `đã nghỉ${row.left_on ? ' ' + day(row.left_on) : ''} · mã đã xóa sổ` : row.active ? 'đang làm' : 'không còn trong Team'}</span></td>
        </tr>) : <tr><td colSpan={3} className="cx-muted">Chưa có mã nào.</td></tr>}</tbody></table></div>}
    {error && <p role="alert" className="crm-error">{error}</p>}
  </section>
}
