import { useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalRequestDetail, Session } from '../types'
import { ApprovalChain } from './ApprovalChain'
import { FilePicker } from './FilePicker'
import { clock, due, errorText, levelLabel, money, notifyChanged, statusTone, typeLine } from './format'

const LOCK_CHECKS = ['Hoá đơn khớp số tiền đã chi', 'Phiếu chi đã có chữ ký', 'Đã hạch toán']

const APPROVE_LABEL: Record<string, string> = {
  assistant: 'Đã kiểm tra', buyer: 'Gửi báo giá', leader_quote: 'Xác nhận báo giá', ceo: 'Duyệt', receive: 'Đã nhận, chuẩn bị tiền', cashier: 'Đã chi tiền', lock: 'Khoá hoàn tất',
}

/** Detail panel: the request, its evidence, the approval path, and the one action the caller may take. */
export function RequestDrawer({ item, onChanged, onDeleted, onOpen, onPay }: {
  item: ApprovalRequestDetail | null; session: Session; onChanged: (next: ApprovalRequestDetail) => void; onDeleted?: (code: string) => void
  onOpen?: (uuid: string) => void; onPay?: (parent: string) => void
}) {
  const [note, setNote] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [needNote, setNeedNote] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteReason, setDeleteReason] = useState('')
  const [quote, setQuote] = useState(item?.quotes.find(q => q.chosen)?.uuid ?? '')
  const [vendor, setVendor] = useState('')
  const [quoteDesc, setQuoteDesc] = useState('')
  const [quotePrice, setQuotePrice] = useState('')
  const [quoteFile, setQuoteFile] = useState<File[]>([])
  const [voucher, setVoucher] = useState('')
  const [checks, setChecks] = useState<boolean[]>([false, false, false])
  if (!item) return <aside className="rq-drawer"><div className="rq-empty"><strong>Chọn một yêu cầu</strong><p>Chi tiết, bằng chứng và đường duyệt hiện ở đây.</p></div></aside>

  async function run(action: () => Promise<ApprovalRequestDetail>) {
    setBusy(true)
    setError('')
    try {
      const next = await action()
      setNote('')
      setFiles([])
      setNeedNote(false)
      notifyChanged()
      onChanged(next)
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }
  const current = item
  function decide(decision: 'approve' | 'reject' | 'refuse') {
    if (decision !== 'approve' && !note.trim()) { setNeedNote(true); return }
    const key = current.step_key
    const extra: { quote?: string; voucher_no?: string; confirm_lock?: boolean } = {}
    if (decision === 'approve' && key === 'leader_quote') { if (!quote) { setError('Chọn một báo giá.'); return } extra.quote = quote }
    if (decision === 'approve' && key === 'cashier') { if (!voucher.trim()) { setError('Ghi số phiếu chi.'); return } extra.voucher_no = voucher.trim() }
    if (decision === 'approve' && key === 'lock') { if (!checks.every(Boolean)) { setError('Đánh dấu đủ 3 mục đối chiếu.'); return } extra.confirm_lock = true }
    if (decision === 'refuse' && !window.confirm(`Không duyệt chủ trương ${current.code}? Yêu cầu sẽ đóng lại.`)) return
    void run(() => api.decideApproval(current.uuid, decision, note.trim(), current.version, extra))
  }
  function addQuote() {
    const price = Number(quotePrice.replace(/\D/g, ''))
    if (!vendor.trim() || !(price > 0)) { setError('Ghi nhà cung cấp và giá.'); return }
    const form = new FormData()
    form.append('vendor', vendor.trim())
    form.append('description', quoteDesc.trim())
    form.append('price', String(price))
    form.append('expected_version', String(current.version))
    if (quoteFile[0]) form.append('file', quoteFile[0])
    void run(async () => { const next = await api.addApprovalQuote(current.uuid, form); setVendor(''); setQuoteDesc(''); setQuotePrice(''); setQuoteFile([]); return next })
  }
  function removeQuote(uuid: string) {
    void run(() => api.removeApprovalQuote(current.uuid, uuid, current.version))
  }
  function resubmit() {
    if (!note.trim()) { setNeedNote(true); return }
    const form = new FormData()
    form.append('note', note.trim())
    form.append('expected_version', String(current.version))
    files.forEach(f => form.append('files', f))
    void run(() => api.resubmitApproval(current.uuid, form))
  }
  async function remove() {
    if (!deleteReason.trim()) { setError('Ghi lý do xoá.'); return }
    if (!window.confirm(`Xoá hẳn ${current.code}? Yêu cầu, đường duyệt và toàn bộ tệp bằng chứng sẽ bị xoá vĩnh viễn, không khôi phục được.`)) return
    setBusy(true)
    setError('')
    try {
      await api.deleteApproval(current.uuid, deleteReason.trim(), current.version)
      notifyChanged()
      onDeleted?.(current.code)
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }
  function cancel() {
    if (!window.confirm(`Huỷ yêu cầu ${current.code}? Yêu cầu sẽ đóng lại và không trình tiếp được.`)) return
    void run(() => api.cancelApproval(current.uuid, current.version))
  }

  const d = due(item)
  const lastReject = [...item.decisions].reverse().find(x => x.action === 'reject')
  return <aside className="rq-drawer" aria-label={`Chi tiết ${item.code}`}>
    <header className="rq-band">
      <small>{item.code} · {typeLine(item)}</small>
      <h2>{item.title}</h2>
      {item.amount != null && <p className="rq-money">{money(item.amount)}</p>}
      <dl>
        <div><dt>Người tạo</dt><dd>{item.requester.name}</dd></div>
        <div><dt>Ngày cần</dt><dd className={d.tone === 'over' ? 'rq-over' : undefined}>{d.text}</dd></div>
        {item.level && <div><dt>Mức độ</dt><dd>{levelLabel(item.level)}</dd></div>}
      </dl>
    </header>
    <section className="rq-sec rq-sec-flow" aria-label="Đường duyệt"><ApprovalChain item={item}/></section>

    {error && <div className="alert alert--error" role="alert">{error}</div>}

    {item.can_decide && <section className="rq-decide">
      <h3 className="rq-act-title">{item.step_label}</h3>
      {item.step_key === 'buyer' && <>
        <p className="rq-muted">Gửi 1–{item.max_quotes} báo giá để Leader chọn. Mỗi báo giá kèm tệp nếu có.</p>
        {item.can_add_quote && <div className="rq-quote-add">
          <input aria-label="Nhà cung cấp" placeholder="Nhà cung cấp" value={vendor} onChange={e => setVendor(e.target.value)} />
          <input aria-label="Hàng, quy cách" placeholder="Hàng, quy cách" value={quoteDesc} onChange={e => setQuoteDesc(e.target.value)} />
          <input aria-label="Giá" inputMode="numeric" placeholder="Giá (₫)" value={quotePrice} onChange={e => setQuotePrice(e.target.value)}
            onBlur={() => { const n = Number(quotePrice.replace(/\D/g, '')); if (n) setQuotePrice(n.toLocaleString('vi-VN')) }} />
          <FilePicker files={quoteFile} onChange={f => setQuoteFile(f.slice(-1))} compact />
          <button type="button" className="secondary-button" disabled={busy} onClick={addQuote}><AppIcon name="plus" size={14}/>Thêm báo giá</button>
        </div>}
      </>}
      {item.step_key === 'leader_quote' && <div className="rq-quotes" role="radiogroup" aria-label="Chọn báo giá">
        {item.quotes.map(q => <label key={q.uuid} className="rq-quote pick"><input type="radio" name="rq-quote" checked={quote === q.uuid} onChange={() => setQuote(q.uuid)} />
          <span><strong>{q.vendor}</strong>{q.description && <small>{q.description}</small>}</span><b>{money(q.price)}</b></label>)}
      </div>}
      {item.step_key === 'cashier' && <label className="rq-field"><span>Số phiếu chi</span><input value={voucher} placeholder="Ví dụ PC-120" onChange={e => setVoucher(e.target.value)} /></label>}
      {item.step_key === 'lock' && <div className="rq-checks">{LOCK_CHECKS.map((text, i) => <label key={text}>
        <input type="checkbox" checked={checks[i]} onChange={e => setChecks(checks.map((v, j) => j === i ? e.target.checked : v))} />{text}</label>)}</div>}
      {(item.can_return || item.can_refuse || !['buyer', 'leader_quote', 'cashier', 'lock', 'receive'].includes(item.step_key)) &&
        <label className={`rq-field ${needNote ? 'err' : ''}`}><span>{item.can_return || item.can_refuse ? 'Lý do' : 'Nhận xét'} <em>· {item.can_return ? (item.kind === 'payment' ? 'bắt buộc khi yêu cầu bổ sung' : 'bắt buộc khi từ chối') : item.can_refuse ? 'bắt buộc khi không duyệt' : 'tuỳ chọn'}</em></span>
          <textarea rows={2} value={note} onChange={event => { setNote(event.target.value); setNeedNote(false) }} />
          {needNote && <small className="rq-msg">{item.can_refuse ? 'Ghi lý do không duyệt.' : 'Ghi lý do để người tạo biết cần bổ sung gì.'}</small>}</label>}
      <div className={item.can_return || item.can_refuse ? 'rq-two' : 'rq-one'}>
        <button className="primary-button" disabled={busy || (item.step_key === 'buyer' && !item.quotes.length)} onClick={() => decide('approve')}>
          <AppIcon name={item.step_key === 'lock' ? 'lock' : 'check'} size={16}/>{APPROVE_LABEL[item.step_key] ?? 'Đồng ý'}</button>
        {item.can_return && <button className="rq-danger" disabled={busy} onClick={() => decide('reject')}><AppIcon name="returned" size={16}/>{item.kind === 'payment' ? 'Yêu cầu bổ sung' : 'Từ chối'}</button>}
        {item.can_refuse && <button className="rq-danger" disabled={busy} onClick={() => decide('refuse')}><AppIcon name="close" size={16}/>Không duyệt</button>}
      </div>
      {item.kind === 'purchase' && item.step_key === 'leader' && <p className="rq-muted">Muốn mua loại khác: ghi đề nghị vào nhận xét rồi bấm Đồng ý. Bộ phận mua sẽ báo giá theo đề nghị đó.</p>}
    </section>}

    {!item.can_decide && item.my_decision && <section className="rq-decide"><p className="rq-locked"><AppIcon name="lock" size={16}/>Bạn đã {item.my_decision.action === 'approve' ? 'đồng ý' : item.my_decision.action === 'refuse' ? 'không duyệt' : 'từ chối'} lúc {clock(item.my_decision.created_at)} · lần trình {item.my_decision.round}</p></section>}
    {item.blocked_by_other_step && <section className="rq-decide"><p className="rq-flag">Bạn đã duyệt một bước khác của yêu cầu này. Người còn lại trong vị trí sẽ duyệt bước này.</p></section>}

    {item.can_resubmit && <section className="rq-decide">
      {lastReject && <p className="rq-flag bad"><AppIcon name="returned" size={16}/><span><strong>{lastReject.actor?.name}</strong> {item.kind === 'payment' ? 'yêu cầu bổ sung' : 'từ chối'}: {lastReject.note}</span></p>}
      <label className={`rq-field ${needNote ? 'err' : ''}`}><span>Bổ sung</span>
        <textarea rows={2} value={note} placeholder="Giải thích thêm hoặc nói rõ đã sửa gì" onChange={event => { setNote(event.target.value); setNeedNote(false) }} />
        {needNote && <small className="rq-msg">Ghi phần bổ sung.</small>}</label>
      <FilePicker files={files} onChange={setFiles} compact />
      <div className="rq-two">
        <button className="primary-button" disabled={busy} onClick={resubmit}><AppIcon name="upload" size={16}/>Trình lại</button>
        <button className="secondary-button" disabled={busy} onClick={cancel}>Huỷ yêu cầu</button>
      </div>
    </section>}
    {item.can_cancel && !item.can_resubmit && <section className="rq-decide rq-quiet"><button className="text-button" disabled={busy} onClick={cancel}>Huỷ yêu cầu</button></section>}

    {item.status === 'approved' && item.kind === 'payment' && <section className="rq-sec"><p className="rq-locked rq-done"><AppIcon name="lock" size={16}/>Đã khoá hoàn tất. Không ai sửa được nữa.</p></section>}
    {item.parent && <section className="rq-sec"><h3>Theo chủ trương</h3>
      <button type="button" className="rq-linked" onClick={() => onOpen?.(item.parent!.uuid)}><strong>{item.parent.code} · {item.parent.title}</strong><span>Đã duyệt {money(item.parent.amount)}</span></button></section>}
    {item.kind === 'purchase' && item.status === 'approved' && <section className="rq-sec"><h3>Thanh toán</h3>
      {item.payments.map(x => <button key={x.uuid} type="button" className="rq-linked" onClick={() => onOpen?.(x.uuid)}><strong>{x.code} · {money(x.amount)}</strong><span className={`rq-st ${statusTone(x)}`}>{x.status_label}</span></button>)}
      {!item.payments.length && <p className="rq-muted">Chưa có đề nghị thanh toán.</p>}
      {item.can_pay && <button className="primary-button rq-pay" onClick={() => onPay?.(item.uuid)}><AppIcon name="receipt" size={16}/>Tạo đề nghị thanh toán</button>}</section>}
    {item.voucher_no && <section className="rq-sec"><h3>Phiếu chi</h3><p className="rq-pre"><strong>{item.voucher_no}</strong></p></section>}
    {item.kind === 'purchase' && (item.quotes.length > 0 || item.step_key === 'buyer') && !(item.can_decide && item.step_key === 'leader_quote') && <section className="rq-sec"><h3>Báo giá · {item.quotes.length}</h3>
      {item.quotes.length ? <ul className="rq-quotes">{item.quotes.map(q => <li key={q.uuid} className={`rq-quote ${q.chosen ? 'chosen' : ''}`}>
        <span><strong>{q.vendor}{q.chosen && <em> · đã chọn</em>}</strong>{q.description && <small>{q.description}</small>}{q.file && <a className="rq-link" href={q.file.download_url}><AppIcon name="paperclip" size={12}/>{q.file.name}</a>}</span>
        <b>{money(q.price)}</b>
        {item.can_decide && item.step_key === 'buyer' && <button type="button" className="text-button" aria-label={`Bỏ báo giá ${q.vendor}`} disabled={busy} onClick={() => removeQuote(q.uuid)}><AppIcon name="close" size={12}/></button>}
      </li>)}</ul> : <p className="rq-muted">Bộ phận mua chưa gửi báo giá.</p>}</section>}
    {item.content && item.content.trim().toLowerCase() !== item.title.trim().toLowerCase() && <section className="rq-sec"><h3>Nội dung</h3><p className="rq-pre">{item.content}</p></section>}
    <section className="rq-sec"><h3>{item.kind === 'payment' ? 'Hoá đơn, chứng từ' : 'Bằng chứng'} · {item.files.length}</h3>
      <ul className="rq-files">{item.files.map(f => <li key={f.uuid}><AppIcon name="paperclip" size={14}/><span>{f.name}</span><a href={f.download_url}>Tải</a></li>)}</ul>
    </section>
    {item.can_delete && <section className="rq-sec rq-admin">
      {!deleting ? <button className="text-button rq-delete" disabled={busy} onClick={() => setDeleting(true)}><AppIcon name="close" size={14}/>Xoá yêu cầu</button>
        : <>
          <label className="rq-field"><span>Lý do xoá <em>· bắt buộc · xoá vĩnh viễn cả tệp bằng chứng</em></span>
            <textarea rows={2} value={deleteReason} onChange={event => setDeleteReason(event.target.value)} /></label>
          <div className="rq-two">
            <button className="rq-danger" disabled={busy} onClick={() => void remove()}>Xoá {item.code}</button>
            <button className="secondary-button" disabled={busy} onClick={() => { setDeleting(false); setDeleteReason('') }}>Thôi</button>
          </div>
        </>}
    </section>}
  </aside>
}
