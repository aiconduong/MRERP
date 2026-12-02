import { useCallback, useEffect, useState } from 'react'
import { request } from '../../api'

type Code = { uuid: string; code: string; employee_uuid: string; employee_name: string; employee_code: string; active: boolean; former?: boolean; left_on?: string | null; locked?: boolean; from_erp?: boolean }
type Person = { uuid: string; name: string; code: string; former?: boolean; left_on?: string | null }
const day = (iso?: string | null) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : ''
type Data = { codes: Code[]; suggested: string[]; people: Person[] }
const fail = (e: unknown, fallback: string) => e instanceof Error && e.message ? e.message : fallback

/** ADR-0096: the Ads code on a Google campaign name (TULT - VIT - …) → a person of the Team. GG unit only. */
export function GoogleAdsCodes({ team, canEdit, onChanged }: { team: string; canEdit: boolean; onChanged?: () => void }) {
  const [data, setData] = useState<Data | null>(null), [error, setError] = useState('')
  const [code, setCode] = useState(''), [person, setPerson] = useState(''), [busy, setBusy] = useState(false), [dropping, setDropping] = useState('')
  const load = useCallback(() => request<Partial<Data>>(`/api/v1/crm/google/ads-codes/?team=${encodeURIComponent(team)}`).then(r => setData({ codes: r.codes ?? [], suggested: r.suggested ?? [], people: r.people ?? [] })).catch(e => setError(fail(e, 'Không tải được mã Ads.'))), [team])
  useEffect(() => { setData(null); void load() }, [load])
  async function add() {
    const value = code.trim().toUpperCase()
    if (!/^[A-Z0-9_]{2,20}$/.test(value)) { setError('Mã Ads gồm 2–20 chữ in hoa, số hoặc dấu gạch dưới, ví dụ TULT.'); return }
    if (!person) { setError('Chọn nhân sự cho mã này.'); return }
    setBusy(true); setError('')
    try {
      const r = await request<{ codes: Code[] }>('/api/v1/crm/google/ads-codes/', { method: 'POST', body: JSON.stringify({ team, code: value, employee: person }) })
      setData(d => d && { ...d, codes: r.codes, suggested: d.suggested.filter(c => c !== value) }); setCode(''); setPerson(''); onChanged?.()
    } catch (e) { setError(fail(e, 'Không thêm được mã.')) } finally { setBusy(false) }
  }
  async function drop(row: Code) {
    setBusy(true); setError('')
    try {
      const r = await request<{ codes: Code[] }>(`/api/v1/crm/google/ads-codes/${row.uuid}/`, { method: 'DELETE' })
      setData(d => d && { ...d, codes: r.codes }); setDropping(''); onChanged?.()
    } catch (e) { setError(fail(e, 'Không gỡ được mã.')) } finally { setBusy(false) }
  }
  return <section className="cx-mccs" aria-label="Mã Ads">
    <h3>Mã Ads</h3>
    <p className="cx-muted">Tên camp Google bắt đầu bằng mã Ads (ví dụ <code>TULT - VIT - …</code>). Gắn mã với nhân sự để chi phí vào đúng người; mã chưa gắn hiện "Chưa nhận diện · MÃ".</p>
    {!data ? <p role="status">Đang tải mã Ads…</p> : <>
      <div className="table-wrap"><table className="cx-table"><caption className="sr-only">Mã Ads của Team</caption>
        <thead><tr><th>Mã Ads</th><th>Nhân sự</th><th>Trạng thái</th>{canEdit && <th aria-label="Thao tác"/>}</tr></thead>
        <tbody>{data.codes.length ? data.codes.map(row => <tr key={row.uuid}><td><code>{row.code}</code></td>
          <td>{row.employee_name || '—'}{row.employee_code && <small> · {row.employee_code}</small>}</td>
          <td><span className={`cx-state ${row.active ? 'ok' : 'off'}`}>{row.former ? `đã nghỉ${row.left_on ? ' ' + day(row.left_on) : ''} · mã đã xóa sổ` : row.active ? 'đang làm' : 'không còn trong Team'}</span></td>
          {canEdit && <td>{row.locked ? <small className="cx-muted">không gỡ, không cấp lại</small> : row.from_erp ? <small className="cx-muted">từ hồ sơ ERP · sửa trong hồ sơ</small> : dropping === row.uuid
            ? <span className="cx-actions"><button className="crm-primary" disabled={busy} onClick={() => void drop(row)}>Gỡ mã {row.code}</button><button disabled={busy} onClick={() => setDropping('')}>Hủy</button></span>
            : <button disabled={busy} onClick={() => setDropping(row.uuid)}>Gỡ</button>}</td>}
        </tr>) : <tr><td colSpan={canEdit ? 4 : 3} className="cx-muted">Chưa có mã nào.</td></tr>}</tbody></table></div>
      {canEdit && <div className="cx-form" role="group" aria-label="Thêm mã Ads">
        <div className="cx-fields">
          <label>Mã Ads<input autoComplete="off" placeholder="TULT" value={code} onChange={e => { setCode(e.target.value.toUpperCase()); setError('') }}/></label>
          <label>Nhân sự<select value={person} onChange={e => { setPerson(e.target.value); setError('') }}><option value="">Chọn nhân sự</option>{data.people.map(p => <option key={p.uuid} value={p.uuid}>{p.name}{p.code ? ` · ${p.code}` : ''}{p.former ? ` · đã nghỉ${p.left_on ? ' ' + day(p.left_on) : ''}` : ''}</option>)}</select></label>
        </div>
        <p className="cx-muted">Người chưa có hồ sơ (kể cả đã nghỉ): nhờ HR tạo hồ sơ trong ERP trước, rồi gắn mã. Mã của người đã nghỉ bị khóa: không gỡ, không cấp lại.</p>
        {data.suggested.length > 0 && <p className="cx-muted">Mã đang chưa nhận diện ({data.suggested.length}): {data.suggested.map(c => <button key={c} type="button" className="cx-chip" onClick={() => { setCode(c); setError('') }}>{c}</button>)}</p>}
        <div className="cx-actions"><button className="crm-primary" disabled={busy} onClick={() => void add()}>{busy ? 'Đang lưu…' : 'Gắn mã'}</button></div>
      </div>}
    </>}
    {error && <p role="alert" className="crm-error">{error}</p>}
  </section>
}
