import { Select } from '../ui/kit'
import { CRMChanges } from './CRMChanges'
import { CompanyOrderImport } from './CompanyOrders'
import { useRef, useState } from 'react'
import { kitRoot } from './ops-ui'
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
  return <section {...kitRoot} className="tw kit-auto crm-import grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 rounded-card border border-line bg-surface p-6 shadow-card max-sm:p-4 in-[.order-overlay]:rounded-none in-[.order-overlay]:border-0 in-[.order-overlay]:shadow-none" aria-busy={busy}>
    <div className="crm-section-heading flex in-[.order-overlay]:hidden items-start justify-between gap-4 max-sm:flex-col max-sm:gap-2"><div className="grid gap-1"><h2 ref={titleRef} tabIndex={-1} className="text-[17px] outline-none">Nhập {titles[kind].toLocaleLowerCase('vi')}</h2><p className="text-ink-3">Kiểm tra dữ liệu trước khi cập nhật vào CRM.</p></div><button onClick={onClose} disabled={busy}>Đóng</button></div>
    {kind==='orders'&&<label className="max-w-xs">Định dạng<Select wrapperClassName="w-full" value={format} onChange={e=>{setFormat(e.target.value);setPreview(null)}}><option value="standard">Mẫu CRM</option><option value="company">File đơn hàng công ty</option></Select></label>}
    {format==='company'?<CompanyOrderImport onClose={onClose} onCommitted={onCommitted}/>:<>
    {error && <div className="crm-error" role="alert">{error}</div>}
    {preview?.committed_at ? <div className="crm-success grid justify-items-start gap-2" role="status"><h3>Đã nhập dữ liệu</h3><p>{preview.result.created} mới · {preview.result.updated} cập nhật · {preview.result.unchanged} không đổi.</p><button className="crm-primary" onClick={onClose}>Xem bảng dữ liệu</button></div> : <>
      <div className="crm-import-start flex flex-wrap items-end gap-4 max-sm:flex-col max-sm:items-stretch"><a href={`/api/v1/crm/templates/${kind}/`} className="crm-download inline-flex h-9 items-center">Tải mẫu Excel</a><label className="min-w-[180px] flex-1">File XLSX<input type="file" accept=".xlsx" disabled={busy} onChange={e => { setFile(e.target.files?.[0] ?? null); setPreview(null); setError('') }} /></label><button className="crm-primary" disabled={!file || busy} onClick={inspect}>{busy ? 'Đang xử lý…' : 'Xem trước'}</button></div>
      <p className="muted">Tối đa 10 MB / 5.000 dòng. Dùng mã Team và mã nhân sự trong sheet danh mục của mẫu.</p>
      {preview && <><div className="ledger-summary flex flex-wrap items-baseline gap-3 text-[13px]"><strong>{preview.changes.length} bản ghi</strong><span>{preview.changes.filter(x => x.action === 'create').length} mới · {preview.changes.filter(x => x.action === 'update').length} cập nhật · {preview.errors.length} lỗi</span></div>
        {kind === 'orders' && <p className="source-note">Đơn trong file thay toàn bộ dòng sản phẩm cũ của đơn đó.</p>}
        {preview.errors.length > 0 && <div className="crm-error" role="alert"><strong>Sửa các dòng sau rồi chọn lại file</strong><ul className="mt-1 list-disc pl-5">{preview.errors.map((x, i) => <li key={i}>Dòng {x.row}: {x.message}</li>)}</ul></div>}
        <div className="table-wrap crm-preview-table max-h-[420px]"><table><thead><tr><th>Mã</th><th>Thay đổi</th><th>Nội dung</th></tr></thead><tbody>{preview.changes.slice((previewPage - 1) * 50, previewPage * 50).map(x => <tr key={x.code}><td>{x.code}</td><td><span className="badge">{labels[x.action]}</span></td><td><details><summary>Xem trước và sau</summary><CRMChanges before={x.before} after={x.after} /></details></td></tr>)}</tbody></table></div>
        {preview.changes.length > 50 && <div className="pagination flex flex-wrap items-center justify-between gap-3 text-[13px] tabular-nums"><span>Xem trước · Trang {previewPage} / {Math.ceil(preview.changes.length / 50)}</span><div className="flex gap-2"><button disabled={previewPage === 1} onClick={() => setPreviewPage(p => p - 1)}>Trước</button><button disabled={previewPage * 50 >= preview.changes.length} onClick={() => setPreviewPage(p => p + 1)}>Sau</button></div></div>}
        {(kind === 'settlements' || kind === 'performance') && <label className="crm-reason">{kind === 'performance' ? 'Lý do sửa mục tiêu' : 'Lý do sửa dòng đã xác nhận'}<textarea value={reason} onChange={e => setReason(e.target.value)} placeholder={kind === 'performance' ? 'Bắt buộc nếu thay đổi mục tiêu đã có' : 'Bắt buộc nếu thay đổi COD đã xác nhận'} maxLength={1000}/></label>}
        {kind === 'performance' && <p className="source-note">Xác nhận sẽ phát hành số tổng kết cho Team.</p>}
        <div className="crm-import-footer flex items-center justify-between gap-4 border-t border-line pt-4 text-[13px] text-ink-3 max-sm:flex-col max-sm:items-stretch"><span>Chỉ ghi dữ liệu khi anh/chị xác nhận.</span><button className="crm-primary" onClick={commit} disabled={busy || preview.errors.length > 0 || preview.changes.length === 0}>Xác nhận nhập {preview.changes.length} bản ghi</button></div>
      </>}
    </>}
  </>}</section>
}
