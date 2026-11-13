import { CRMChanges } from './CRMChanges'
import { CompanyOrderImport } from './CompanyOrders'
import { useRef, useState } from 'react'
import { crm, titles, type ImportPreview, type Kind } from './crm-api'

const labels: Record<string, string> = { create: 'Thêm mới', update: 'Cập nhật', unchanged: 'Không đổi' }
export function CRMImport({ kind, onClose, onCommitted }: { kind: Kind; onClose: () => void; onCommitted: () => void }) {
  const [format,setFormat] = useState(kind==='orders'?'company':'standard')
  const [preview, setPreview] = useState<ImportPreview | null>(null), [file, setFile] = useState<File | null>(null)
  const [previewPage, setPreviewPage] = useState(1)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [reason, setReason] = useState('')
  const titleRef = useRef<HTMLHeadingElement>(null)
  async function inspect() {
    if (!file) return
    setError(''); setBusy(true)
    try { setPreview(await crm.preview(kind, file)); setPreviewPage(1); requestAnimationFrame(() => titleRef.current?.focus()) }
    catch (e) { setError(e instanceof Error ? e.message : 'Không đọc được file.') }
    finally { setBusy(false) }
  }
  async function commit() {
    if (!preview) return
    setError(''); setBusy(true)
    try { const result = await crm.commit(preview, reason); setPreview({ ...preview, ...result }); onCommitted() }
    catch (e) { setError(e instanceof Error ? e.message : 'Chưa nhập được dữ liệu.') }
    finally { setBusy(false) }
  }
  return <section className="crm-import" aria-busy={busy}>
    <div className="crm-section-heading"><div><h2 ref={titleRef} tabIndex={-1}>Nhập {titles[kind].toLocaleLowerCase('vi')}</h2><p>Kiểm tra dữ liệu trước khi cập nhật vào CRM.</p></div><button onClick={onClose} disabled={busy}>Đóng</button></div>
    {kind==='orders'&&<label>Định dạng<select value={format} onChange={e=>{setFormat(e.target.value);setPreview(null)}}><option value="standard">Mẫu CRM</option><option value="company">File đơn hàng công ty</option></select></label>}
    {format==='company'?<CompanyOrderImport onClose={onClose} onCommitted={onCommitted}/>:<>
    {error && <div className="crm-error" role="alert">{error}</div>}
    {preview?.committed_at ? <div className="crm-success" role="status"><h3>Đã nhập dữ liệu</h3><p>{preview.result.created} mới · {preview.result.updated} cập nhật · {preview.result.unchanged} không đổi.</p><button className="crm-primary" onClick={onClose}>Xem bảng dữ liệu</button></div> : <>
      <div className="crm-import-start"><a href={`/api/v1/crm/templates/${kind}/`} className="crm-download">Tải mẫu Excel</a><label>File XLSX<input type="file" accept=".xlsx" disabled={busy} onChange={e => { setFile(e.target.files?.[0] ?? null); setPreview(null); setError('') }} /></label><button className="crm-primary" disabled={!file || busy} onClick={inspect}>{busy ? 'Đang xử lý…' : 'Xem trước'}</button></div>
      <p className="muted">Tối đa 10 MB / 5.000 dòng. Dùng mã Team và mã nhân sự trong sheet danh mục của mẫu.</p>
      {preview && <><div className="ledger-summary"><strong>{preview.changes.length} bản ghi</strong><span>{preview.changes.filter(x => x.action === 'create').length} mới · {preview.changes.filter(x => x.action === 'update').length} cập nhật · {preview.errors.length} lỗi</span></div>
        {kind === 'orders' && <p className="source-note">Mỗi mã đơn trong file thay toàn bộ dòng sản phẩm của đơn đó. Các đơn không có trong file được giữ nguyên.</p>}
        {preview.errors.length > 0 && <div className="crm-error" role="alert"><strong>Sửa các dòng sau rồi chọn lại file</strong><ul>{preview.errors.map((x, i) => <li key={i}>Dòng {x.row}: {x.message}</li>)}</ul></div>}
        <div className="table-wrap crm-preview-table"><table><thead><tr><th>Mã</th><th>Thay đổi</th><th>Nội dung</th></tr></thead><tbody>{preview.changes.slice((previewPage - 1) * 50, previewPage * 50).map(x => <tr key={x.code}><td>{x.code}</td><td><span className="badge">{labels[x.action]}</span></td><td><details><summary>Xem trước và sau</summary><CRMChanges before={x.before} after={x.after} /></details></td></tr>)}</tbody></table></div>
        {preview.changes.length > 50 && <div className="pagination"><span>Xem trước · Trang {previewPage} / {Math.ceil(preview.changes.length / 50)}</span><div><button disabled={previewPage === 1} onClick={() => setPreviewPage(p => p - 1)}>Trước</button><button disabled={previewPage * 50 >= preview.changes.length} onClick={() => setPreviewPage(p => p + 1)}>Sau</button></div></div>}
        {(kind === 'settlements' || kind === 'performance') && <label className="crm-reason">{kind === 'performance' ? 'Lý do sửa mục tiêu' : 'Lý do sửa dòng đã xác nhận'}<textarea value={reason} onChange={e => setReason(e.target.value)} placeholder={kind === 'performance' ? 'Bắt buộc nếu thay đổi mục tiêu đã có' : 'Bắt buộc nếu thay đổi COD đã xác nhận'} maxLength={1000}/></label>}
        {kind === 'performance' && <p className="source-note">Xác nhận sẽ phát hành số tổng kết cho Team. Số liệu này do Leader/CEO xác nhận, tách riêng số CRM tự tính.</p>}
        <div className="crm-import-footer"><span>Chỉ ghi dữ liệu khi anh/chị xác nhận.</span><button className="crm-primary" onClick={commit} disabled={busy || preview.errors.length > 0 || preview.changes.length === 0}>Xác nhận nhập {preview.changes.length} bản ghi</button></div>
      </>}
    </>}
  </>}</section>
}
