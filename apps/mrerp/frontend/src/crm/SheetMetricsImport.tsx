import { Select } from '../ui/kit'
import { oncePerPerson } from './people'
import { useEffect, useState } from 'react'
import { request } from '../api'
import { sheetMoney as money, type CRMContext } from './crm-api'
import './sheet-metrics.css'
import { kitRoot } from './ops-ui'

type Person = { employee_uuid: string; employee_code: string; name: string; count: number | null; value: string | null; ad_cost: string | null }
type Preview = { uuid: string; version: number; errors: { row: string; message: string }[]; rows: { date: string; code: string; amount: string; kind: string }[]; committed_at: string | null; source_available: boolean; result: {
  employee?: { uuid: string; name: string } | null; sources?: string[]; from: string; to: string; team: { uuid: string; name: string }; unmapped: string[]; warnings: string[]; reason?: string
  before: Record<string, string | number | null>; after: Record<string, string | number | null>; delta: Record<string, string>
  days: Record<string, Person[]>; mapping: Record<string, { uuid: string }>
} }
const header = (kind: string, individual = false) => `Ngày\t${individual ? '' : 'Mã nhân sự\t'}${kind === 'orders' ? 'Doanh số' : 'CPQC'}`
const initialMonth = new Date().toLocaleDateString('sv-SE').slice(0, 7)
export function SheetMetricsImport({ context, onClose, onPublished }: { context: CRMContext; onClose: () => void; onPublished: (team: string, from: string, to: string, employee?: string) => void }) {
  const [mode, setMode] = useState('employee'), [employee, setEmployee] = useState('')
  const [sources, setSources] = useState<string[]>(['costs'])
  const [files, setFiles] = useState<Record<string, File | undefined>>({})
  const individual = mode === 'employee'
  const [team, setTeam] = useState(context.teams[0]?.uuid || '')
  const [from, setFrom] = useState(`${initialMonth}-01`), [to, setTo] = useState(new Date(Number(initialMonth.slice(0, 4)), Number(initialMonth.slice(5)), 0).toLocaleDateString('sv-SE'))
  const [orders, setOrders] = useState(''), [costs, setCosts] = useState('')
  const [ordersEmpty, setOrdersEmpty] = useState(false), [costsEmpty, setCostsEmpty] = useState(false)
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [preview, setPreview] = useState<Preview | null>(null), [history, setHistory] = useState<{ uuid: string; created_at: string; committed_at: string | null }[]>([])
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [complete, setComplete] = useState(false), [reason, setReason] = useState('')
  useEffect(() => { request<{ results: { uuid: string; kind: string; created_at: string; committed_at: string | null }[] }>('/api/v1/crm/imports/?kind=sheet_metrics').then(r => setHistory(r.results.filter(b => b.kind === 'sheet_metrics'))).catch(e => setError(String(e.message))) }, [])
  function invalidate() { setPreview(null); setComplete(false); setError('') }
  async function inspect() {
    setBusy(true); setError(''); setPreview(null); setComplete(false)
    try {
      const payload = { kind: 'sheet_metrics', team_uuid: team, from, to, orders_tsv: orders, costs_tsv: costs, orders_empty: ordersEmpty, costs_empty: costsEmpty, ...(individual ? { employee_uuid: employee, sources } : { mapping }) }
      let body: BodyInit = JSON.stringify(payload)
      if (Object.values(files).some(Boolean)) {
        const form = new FormData()
        for (const [key, value] of Object.entries(payload)) {
          if (key === 'sources') (value as string[]).forEach(source => form.append('sources', source))
          else if (key !== 'mapping') form.append(key, String(value))
        }
        for (const [kind, file] of Object.entries(files)) if (file && (!individual || sources.includes(kind))) form.append(`${kind}_file`, file)
        body = form
      }
      setPreview(await request<Preview>('/api/v1/crm/imports/', { method: 'POST', body }))
    }
    catch (e) { setError(e instanceof Error ? e.message : 'Không xem trước được.') } finally { setBusy(false) }
  }
  async function publish() {
    if (!preview) return
    setBusy(true); setError('')
    try { await request(`/api/v1/crm/imports/${preview.uuid}/commit/`, { method: 'POST', body: JSON.stringify({ version: preview.version, complete, reason }) }); onPublished(team, from, to, individual ? employee : undefined) }
    catch (e) { setError(e instanceof Error ? e.message : 'Chưa xác nhận được. Xem trước lại nếu dữ liệu đã thay đổi.') } finally { setBusy(false) }
  }
  async function restore(id: string) {
    setBusy(true); setError(''); setPreview(null); setComplete(false)
    try {
      const p = await request<Preview>(`/api/v1/crm/imports/${id}/`)
      setPreview(p)
      if (p.source_available) {
        setMode(p.result.employee ? 'employee' : 'team'); setEmployee(p.result.employee?.uuid || ''); setSources(p.result.sources || ['orders', 'costs']); setFiles({})
        setTeam(p.result.team.uuid); setFrom(p.result.from); setTo(p.result.to)
        const text = (kind: string) => [header(kind, !!p.result.employee), ...p.rows.filter(r => r.kind === kind).map(r => `${r.date}\t${p.result.employee ? '' : r.code + '\t'}${r.amount.replace('.', ',')}`)].join('\n')
        setOrders(p.rows.some(r => r.kind === 'orders') ? text('orders') : ''); setCosts(p.rows.some(r => r.kind === 'costs') ? text('costs') : '')
        setOrdersEmpty(!p.rows.some(r => r.kind === 'orders')); setCostsEmpty(!p.rows.some(r => r.kind === 'costs'))
        setMapping(Object.fromEntries(Object.entries(p.result.mapping).map(([k, v]) => [k, v.uuid])))
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Không mở được lịch sử.') } finally { setBusy(false) }
  }
  return <section {...kitRoot} className="tw kit-auto sheet-import" aria-label="Nhập số liệu Sheet">
    <div className="sheet-import-heading"><div><h2>Nhập số liệu Sheet</h2></div><button onClick={onClose} disabled={busy}>Đóng</button></div>
    <details><summary>Mẫu file và cách nhập</summary><p>Nhập theo nhân sự: file XLSX có một sheet, hoặc CSV/TSV UTF-8 với đúng hai cột dưới đây. Có thể copy từ Sheet và dán trực tiếp. File chỉ chứa giá trị, không có công thức; tối đa 2 MB và 20.000 dòng. Mỗi dòng đơn tương ứng một đơn đã hợp lệ.</p><pre>{header('costs', individual) + '\n01/10/2026\t' + (individual ? '' : 'NV001\t') + '100.000,25\n\n' + header('orders', individual) + '\n01/10/2026\t' + (individual ? '' : 'NV001\t') + '500.000'}</pre><p>Dấu chấm phân cách hàng nghìn, dấu phẩy phân cách phần lẻ. Chưa nhập nguồn nào thì nguồn đó vẫn thiếu dữ liệu; không tự chuyển thành 0.</p>{['costs', 'orders'].map(kind => <a key={kind} download={`mau-${kind}.tsv`} href={`data:text/tab-separated-values;charset=utf-8,${encodeURIComponent('\ufeff' + header(kind, individual) + '\n')}`}>Tải mẫu {kind === 'costs' ? 'chi phí' : 'đơn'} TSV </a>)}</details>
    <fieldset disabled={busy} onChange={invalidate}>
      <legend>Phạm vi và dữ liệu</legend>
      <div className="sheet-import-filters"><label>Phạm vi nhập<Select wrapperClassName="w-full" aria-label="Phạm vi nhập" value={mode} onChange={e => { setMode(e.target.value); setOrders(''); setCosts(''); setFiles({}); setOrdersEmpty(false); setCostsEmpty(false) }}><option value="employee">Một nhân sự</option><option value="team">Cả Team · mẫu ba cột</option></Select></label><label>Team nhập<Select wrapperClassName="w-full" aria-label="Team nhập" value={team} onChange={e => { setTeam(e.target.value); setEmployee('') }}>{context.teams.map(t => <option key={t.uuid} value={t.uuid}>{t.name}</option>)}</Select></label>{individual && <label>Nhân sự ERP<Select wrapperClassName="w-full" aria-label="Nhân sự ERP" value={employee} onChange={e => setEmployee(e.target.value)}><option value="">Chọn nhân sự</option>{context.employees.filter(p => p.team_uuid === team).map(p => <option key={p.uuid} value={p.uuid}>{p.name} · {p.code}</option>)}</Select></label>}<label>Từ ngày nhập<input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label><label>Đến ngày nhập<input type="date" value={to} min={from} onChange={e => setTo(e.target.value)}/></label></div>
      {individual && <div className="sheet-source-tools" aria-label="Nguồn cần cập nhật">{['costs', 'orders'].map(kind => <label className="sheet-check" key={kind}><input type="checkbox" checked={sources.includes(kind)} onChange={e => setSources(e.target.checked ? [...sources, kind] : sources.filter(s => s !== kind))}/>{kind === 'costs' ? 'Cập nhật CPQC' : 'Cập nhật số đơn và doanh số'}</label>)}</div>}
      <div className="sheet-import-inputs">{(['costs', 'orders'] as const).filter(kind => !individual || sources.includes(kind)).map(kind => <div key={kind}>
        {!files[kind] && <label>{kind === 'orders' ? 'Nguồn đơn' : 'Nguồn chi phí'} · {individual ? 'Ngày và giá trị' : 'Ngày, mã nhân sự và giá trị'}
          <textarea aria-label={kind === 'orders' ? 'Dán nguồn đơn' : 'Dán nguồn chi phí'} rows={5} spellCheck={false} value={kind === 'orders' ? orders : costs} onChange={e => kind === 'orders' ? setOrders(e.target.value) : setCosts(e.target.value)} placeholder={header(kind, individual)} disabled={!!files[kind] || (kind === 'orders' ? ordersEmpty : costsEmpty)}/>
        </label>}
        {individual && !files[kind] && <label>Hoặc chọn file {kind === 'orders' ? 'đơn' : 'chi phí'}<input aria-label={`File ${kind === 'orders' ? 'đơn' : 'chi phí'}`} type="file" accept=".xlsx,.csv,.tsv" disabled={kind === 'orders' ? ordersEmpty : costsEmpty} onChange={e => { setFiles({ ...files, [kind]: e.target.files?.[0] }); if (kind === 'orders') setOrders(''); else setCosts('') }}/></label>}
        {files[kind] && <div className="sheet-selected-file"><strong>Đã chọn: {files[kind]?.name}</strong><button onClick={() => { setFiles({ ...files, [kind]: undefined }); invalidate() }}>Bỏ file</button></div>}
        <label className="sheet-check"><input type="checkbox" checked={kind === 'orders' ? ordersEmpty : costsEmpty} onChange={e => { if (kind === 'orders') { setOrdersEmpty(e.target.checked); if (e.target.checked) setOrders('') } else { setCostsEmpty(e.target.checked); if (e.target.checked) setCosts('') } if (e.target.checked) setFiles({ ...files, [kind]: undefined }) }}/>{kind === 'orders' ? 'Không phát sinh đơn' : 'Không phát sinh chi phí'} trong kỳ</label>
      </div>)}</div>
    </fieldset>
    <button className="crm-primary" disabled={busy || !team || (individual && (!employee || !sources.length))} onClick={inspect}>{busy ? 'Đang xử lý…' : 'Xem trước số liệu'}</button>
    {error && <p role="alert" className="crm-error">{error}</p>}
    {preview && <section aria-label="Xem trước số liệu Sheet" className="sheet-preview">
      <h3>{preview.committed_at ? 'Bản đã công bố' : 'Chưa công bố'} · {preview.result.employee?.name || preview.result.team.name} · {preview.result.from} – {preview.result.to}</h3>
      {!preview.source_available && <p>Nguồn hết hạn 90 ngày. Dán nguồn mới.</p>}
      {preview.errors.length > 0 && <div role="alert"><strong>{preview.errors.length} lỗi cần sửa</strong><ul>{preview.errors.slice(0, 50).map((e, i) => <li key={i}>{e.row}: {e.message}</li>)}</ul></div>}
      {preview.result.unmapped.map(code => <label key={code}>Ánh xạ mã {code}<Select wrapperClassName="w-full" aria-label={`Ánh xạ mã ${code}`} value={mapping[code] || ''} onChange={e => { setMapping({ ...mapping, [code]: e.target.value }); setComplete(false) }}><option value="">Chọn đúng nhân sự ERP</option>{oncePerPerson(context.employees).map(p => <option key={p.uuid} value={p.uuid}>{p.name} · {p.code}</option>)}</Select></label>)}
      {preview.result.unmapped.length > 0 && <p>Chọn ánh xạ rồi bấm Xem trước số liệu lại.</p>}
      {preview.result.warnings.length > 0 && <details><summary>{preview.result.warnings.length} lưu ý về năm hoặc dòng trùng</summary><ul>{preview.result.warnings.slice(0, 50).map((w, i) => <li key={i}>{w}</li>)}</ul></details>}
      <div className="table-wrap"><table><thead><tr><th>Chỉ số</th><th>Đã công bố trong kỳ</th><th>Bản nhập</th><th>Chênh lệch</th></tr></thead><tbody>{(['count', 'value', 'ad_cost'] as const).map(k => <tr key={k}><th>{k === 'count' ? 'Số đơn' : k === 'value' ? 'Doanh số' : 'CPQC'}</th>{['before', 'after', 'delta'].map(v => <td key={v}>{k === 'count' ? (preview.result[v as 'before'][k] ?? '—') : money(preview.result[v as 'before'][k])}</td>)}</tr>)}</tbody></table></div>
      <details><summary>Chi tiết theo người và ngày</summary><div className="table-wrap sheet-preview-rows"><table><thead><tr><th>Ngày</th><th>Nhân sự</th><th>Số đơn</th><th>Doanh số</th><th>CPQC</th></tr></thead><tbody>{Object.entries(preview.result.days).flatMap(([day, ps]) => ps.map(p => <tr key={`${day}/${p.employee_uuid}`}><td>{day}</td><td>{p.name} · {p.employee_code}</td><td>{p.count ?? '—'}</td><td>{money(p.value)}</td><td>{money(p.ad_cost)}</td></tr>))}</tbody></table></div></details>
      {!preview.committed_at && <><label>Lý do thay thế<textarea value={reason} maxLength={2000} onChange={e => setReason(e.target.value)} placeholder="Bắt buộc khi kỳ đã có số liệu"/></label><label className="sheet-check"><input type="checkbox" checked={complete} onChange={e => setComplete(e.target.checked)}/>{preview.result.employee ? `Tôi xác nhận đủ dữ liệu nguồn đã chọn của ${preview.result.employee.name} trong kỳ. Chỉ thay nguồn này của người này; ngày không có dòng là không phát sinh.` : 'Tôi xác nhận đủ hai nguồn cho toàn bộ Team trong kỳ; ngày không có dòng là không phát sinh. Thay thế cả ba chỉ số trong kỳ này.'}</label><button className="crm-primary" disabled={busy || !complete || preview.errors.length > 0 || preview.result.unmapped.length > 0} onClick={publish}>Xác nhận và xem báo cáo</button></>}
      {preview.committed_at && <p>Đã công bố {new Date(preview.committed_at).toLocaleString('vi-VN')} · {preview.result.reason || 'Nhập lần đầu'}. Muốn dùng lại bản này, bấm Xem trước số liệu để tạo phiên bản mới.</p>}
    </section>}
    <details><summary>Lịch sử nhập Sheet</summary>{history.length ? <ul>{history.map(b => <li key={b.uuid}><button disabled={busy} onClick={() => restore(b.uuid)}>{new Date(b.created_at).toLocaleString('vi-VN')} · {b.committed_at ? 'Đã công bố' : 'Chưa công bố'}</button></li>)}</ul> : <p>Chưa có lần nhập.</p>}</details>
  </section>
}
