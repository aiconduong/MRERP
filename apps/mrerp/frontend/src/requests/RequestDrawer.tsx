import { useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalRequestDetail, Session } from '../types'
import { Combobox } from '../ui/combobox'
import { Badge, Button, EmptyState, Notice, control, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { ApprovalChain } from './ApprovalChain'
import { FilePicker } from './FilePicker'
import { KINDS, clock, due, errorText, levelLabel, money, notifyChanged, typeLine } from './format'
import { Field, PanelSection, StatusBadge, dueTone, textarea } from './ui'

const LOCK_CHECKS = ['Hoá đơn khớp số tiền đã chi', 'Phiếu chi đã có chữ ký', 'Đã hạch toán']

const APPROVE_LABEL: Record<string, string> = {
  assistant: 'Đã kiểm tra', buyer: 'Gửi báo giá', leader_quote: 'Xác nhận báo giá', ceo: 'Duyệt', receive: 'Đã nhận, chuẩn bị tiền', cashier: 'Đã chi tiền', lock: 'Khoá hoàn tất',
  boss: 'Duyệt', hr_check: 'Duyệt', hr_pay: 'Hoàn tất',
}
const NEW_KINDS = new Set<string>(KINDS.map(k => k.value))

const linked = 'flex w-full cursor-pointer items-center justify-between gap-3 rounded-ctl! border border-line bg-surface px-3 py-2.5 text-left text-sm text-ink transition-colors hover:border-line-2 hover:bg-surface-2'

const differenceText = (value: number) => `${value > 0 ? 'Cao hơn' : 'Thấp hơn'} ${money(Math.abs(value))}`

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
  const [paidAmount, setPaidAmount] = useState('')
  const [mismatchReason, setMismatchReason] = useState('')
  const [billFiles, setBillFiles] = useState<File[]>([])
  const [fundUuid, setFundUuid] = useState('')
  const [itemKey, setItemKey] = useState('')
  const nextKey = item ? `${item.uuid}:${item.step_key}:${item.version}` : ''
  if (nextKey !== itemKey) {
    setItemKey(nextKey)
    setPaidAmount(item?.amount ? item.amount.toLocaleString('vi-VN') : '')
    setMismatchReason('')
    setBillFiles([])
    setFundUuid('')
    setNote('')
    setNeedNote(false)
    setError('')
  }
  const shell = 'min-w-0 border-line bg-surface max-lg:border-t lg:max-h-[calc(100vh-236px)] lg:overflow-y-auto lg:border-l'
  if (!item) return <aside className={cx(shell, 'grid place-items-center')}><EmptyState icon="requests" title="Chọn một yêu cầu"/></aside>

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
  const isNewFlow = NEW_KINDS.has(current.kind)
  // ADR-0203: the server sends the choices only to whoever picks the fund at this step. Paying never picks one.
  const fundChoices = current.fund_choices
  // ADR-0208: while a differing amount waits for Sếp duyệt, the step is still hr_pay but nobody pays.
  const pending = current.mismatch?.pending ? current.mismatch : null
  const paying = current.can_decide && current.step_key === 'hr_pay' && !pending
  const paidValue = Number(paidAmount.replace(/\D/g, ''))
  const fundLeft = paying && current.fund && !current.fund.root ? current.fund.amount : null
  const difference = paying && current.amount != null && paidValue > 0 ? paidValue - current.amount : 0
  const lacking = fundLeft == null ? 0 : Math.max(0, paidValue - fundLeft)
  function decide(decision: 'approve' | 'reject' | 'refuse') {
    if (decision !== 'approve' && !note.trim()) { setNeedNote(true); return }
    const key = current.step_key
    const extra: { quote?: string; voucher_no?: string; confirm_lock?: boolean; paid_amount?: number; mismatch_reason?: string; fund_uuid?: string | null; files?: File[] } = {}
    if (decision === 'approve' && key === 'leader_quote') { if (!quote) { setError('Chọn một báo giá.'); return } extra.quote = quote }
    if (decision === 'approve' && key === 'cashier') { if (!voucher.trim()) { setError('Ghi số phiếu chi.'); return } extra.voucher_no = voucher.trim() }
    if (decision === 'approve' && key === 'lock') { if (!checks.every(Boolean)) { setError('Đánh dấu đủ 3 mục đối chiếu.'); return } extra.confirm_lock = true }
    if (decision === 'approve' && paying) {
      if (!(paidValue > 0)) { setError('Nhập số thực chi.'); return }
      if (difference && !mismatchReason.trim()) { setError('Ghi lý do lệch số.'); return }
      if (!billFiles.length) { setError('Cần ít nhất 1 ảnh bill chuyển khoản.'); return }
      extra.paid_amount = paidValue
      extra.files = billFiles
      if (difference) extra.mismatch_reason = mismatchReason.trim()
    }
    if (decision === 'approve' && fundChoices) extra.fund_uuid = fundUuid
    if (decision === 'refuse' && !window.confirm(isNewFlow ? `Từ chối yêu cầu ${current.code}? Yêu cầu sẽ đóng lại.` : `Không duyệt chủ trương ${current.code}? Yêu cầu sẽ đóng lại.`)) return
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
  async function askAdvance() {
    setBusy(true)
    setError('')
    try {
      const next = await api.requestAdvance(current.uuid, current.version)
      toast(next.advance ? `Đã gửi tạm ứng ${next.advance.code} cho Sếp duyệt` : 'Đã gửi tạm ứng cho Sếp duyệt')
      notifyChanged()
      onOpen?.(current.uuid)  // the request itself did not move: show it again without the "chuyển tới" notice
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

  const codeLink = (to: { uuid: string; code: string; can_open: boolean }) => !to.can_open ? <span className="font-mono">{to.code}</span> : <button type="button" className="cursor-pointer font-mono font-semibold text-primary underline-offset-2 hover:underline focus-visible:shadow-ring focus-visible:outline-none" onClick={() => onOpen?.(to.uuid)}>{to.code}</button>
  const codeEnd = (to: { uuid: string; code: string; can_open: boolean }) => <span className="whitespace-nowrap">{codeLink(to)}.</span>
  const waiting = item.status === 'in_review' && item.step_key === 'hr_pay'
  const advanceText = !waiting || !item.advance ? null : item.advance.status === 'in_review' ? <>Đã gửi tạm ứng {codeLink(item.advance)} cho Sếp duyệt.</>
    : item.advance.status === 'refused' ? <>Sếp duyệt đã từ chối tạm ứng {codeEnd(item.advance)}</> : null
  const noBill = paying && !billFiles.length
  const d = due(item)
  const lastReject = [...item.decisions].reverse().find(x => x.action === 'reject')
  const decideBox = 'grid gap-3 border-b border-line bg-surface-2/70 px-5 py-4'
  const billList = item.files.filter(f => f.is_bill)
  const docList = item.files.filter(f => !f.is_bill)
  return <aside className={cx(shell, 'animate-pop-in')} aria-label={`Chi tiết ${item.code}`}>
    <header className="relative overflow-hidden border-b border-line px-5 pt-4 pb-4">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_srgb,var(--color-primary)_14%,transparent),transparent_65%)]" aria-hidden="true"/>
      <div className="relative grid gap-2">
        <div className="flex flex-wrap items-center gap-2"><small className="text-xs text-ink-3"><span className="font-mono">{item.code}</span> · {typeLine(item)}</small></div>
        <h2 className="text-lg leading-snug font-semibold text-ink [overflow-wrap:anywhere]">{item.title}</h2>
        <div className="flex flex-wrap items-center gap-2"><StatusBadge status={item.status}>{item.status === 'in_review' ? item.step_label : item.status_label}</StatusBadge>{item.already_paid && <Badge tone="probation" dot={false}>Đã chi trước</Badge>}{item.repeat && <Badge tone="neutral" dot={false}>{item.repeat === 'year' ? 'Lặp hằng năm' : 'Lặp hằng tháng'}</Badge>}{item.round > 1 && <span className="text-xs text-ink-3">Lần trình {item.round}</span>}</div>
        {item.amount != null && <p className="mt-1 text-[26px] leading-none font-semibold tracking-tight text-ink tabular-nums">{money(item.amount)}</p>}
        {item.paid_amount != null && !pending && <p className="text-sm font-medium text-ink-2 tabular-nums">Số thực chi: <strong className="font-semibold text-ink">{money(item.paid_amount)}</strong></p>}
        {item.mismatch && !pending && <p className="text-sm text-ink-2 tabular-nums [overflow-wrap:anywhere]">Lệch {money(Math.abs(item.mismatch.difference))}: {item.mismatch.reason}</p>}
        <dl className="mt-2 grid auto-cols-fr grid-flow-col gap-px overflow-hidden rounded-lg border border-line bg-line text-xs">
          <div className="grid gap-0.5 bg-surface px-3 py-2"><dt className="text-ink-3">Người tạo</dt><dd className="truncate font-medium text-ink">{item.requester.name}</dd></div>
          <div className="grid gap-0.5 bg-surface px-3 py-2"><dt className="text-ink-3">{item.already_paid ? 'Ngày đã chi' : 'Ngày cần'}</dt><dd className={cx('font-medium tabular-nums', d.tone === 'muted' && !item.already_paid ? 'text-ink' : dueTone(d.tone))}>{d.text}</dd></div>
          {item.level && <div className="grid gap-0.5 bg-surface px-3 py-2"><dt className="text-ink-3">Mức độ</dt><dd className="font-medium text-ink">{levelLabel(item.level)}</dd></div>}
        </dl>
        {item.recipient && <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-px overflow-hidden rounded-lg border border-line bg-line text-xs [overflow-wrap:anywhere]">
          <div className="grid content-start gap-0.5 bg-surface px-3 py-2"><dt className="text-ink-3">Người nhận</dt><dd className="font-medium text-ink">{item.recipient.name}</dd></div>
          <div className="grid content-start gap-0.5 bg-surface px-3 py-2"><dt className="text-ink-3">Team thụ hưởng</dt><dd className="font-medium text-ink">{item.beneficiary_name ?? '—'}</dd></div>
          <div className="grid content-start gap-0.5 bg-surface px-3 py-2"><dt className="text-ink-3">VAT</dt><dd className="font-medium text-ink">{item.has_vat ? 'Có' : 'Không'}</dd></div>
        </dl>}
      </div>
    </header>
    <PanelSection title="Đường duyệt" aria-label="Đường duyệt"><ApprovalChain item={item}/></PanelSection>

    {error && <div className="px-5 pt-4"><Notice onClose={() => setError('')}>{error}</Notice></div>}

    {(advanceText || item.can_request_advance) && <div className="px-5 py-4"><Notice tone={item.advance?.status === 'in_review' ? 'info' : 'warning'}>
      <div className="grid justify-items-start gap-2"><span>{advanceText ?? 'Quỹ không đủ tiền cho đơn này.'}</span>
        {item.can_request_advance && <Button size="sm" disabled={busy} onClick={() => void askAdvance()}>{item.advance?.status === 'refused' ? 'Xin tạm ứng lại' : 'Xin tạm ứng'}</Button>}</div></Notice></div>}

    {pending && <PanelSection title="Bill lệch số đã duyệt" aria-label="Bill lệch số đã duyệt">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-sm text-ink tabular-nums [&_dt]:text-ink-3">
        <dt>Đã duyệt</dt><dd>{money(item.amount)}</dd>
        <dt>Thực chi</dt><dd className="font-semibold">{money(item.paid_amount ?? null)}</dd>
        <dt>Lệch</dt><dd className="font-medium text-danger">{differenceText(pending.difference)}</dd>
        <dt>Lý do</dt><dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{pending.reason}</dd>
        {pending.by && <><dt>Người chi</dt><dd>{pending.by.name}</dd></>}
      </dl></PanelSection>}
    {pending && item.can_decide && <section className={decideBox}>
      <Field label="Nhận xét" hint="bắt buộc khi trả lại" error={needNote && 'Ghi lý do để người chi biết cần sửa gì.'}>
        <textarea rows={2} className={cx(textarea, 'min-h-16')} value={note} onChange={event => { setNote(event.target.value); setNeedNote(false) }} /></Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="lg" icon="check" disabled={busy} onClick={() => decide('approve')}>Đồng ý số này</Button>
        <Button variant="danger-soft" size="lg" icon="returned" disabled={busy} onClick={() => decide('reject')}>Trả lại người chi</Button>
      </div>
    </section>}

    {item.can_decide && !pending && <section className={decideBox}>
      <h3 className="text-[15px] font-semibold text-ink">{item.step_label}</h3>
      {item.step_key === 'buyer' && <>
        <p className="text-[13px] text-ink-3">Gửi 1–{item.max_quotes} báo giá để Leader chọn. Mỗi báo giá kèm tệp nếu có.</p>
        {item.can_add_quote && <div className="grid grid-cols-2 gap-2 rounded-card border border-line bg-surface p-3">
          <input className={control} aria-label="Nhà cung cấp" placeholder="Nhà cung cấp" value={vendor} onChange={e => setVendor(e.target.value)} />
          <input className={cx(control, 'tabular-nums')} aria-label="Giá" inputMode="numeric" placeholder="Giá (₫)" value={quotePrice} onChange={e => setQuotePrice(e.target.value)}
            onBlur={() => { const n = Number(quotePrice.replace(/\D/g, '')); if (n) setQuotePrice(n.toLocaleString('vi-VN')) }} />
          <input className={cx(control, 'col-span-2')} aria-label="Hàng, quy cách" placeholder="Hàng, quy cách" value={quoteDesc} onChange={e => setQuoteDesc(e.target.value)} />
          <div className="col-span-2"><FilePicker files={quoteFile} onChange={f => setQuoteFile(f.slice(-1))} compact /></div>
          <Button className="col-span-2 justify-self-start" size="sm" icon="plus" disabled={busy} onClick={addQuote}>Thêm báo giá</Button>
        </div>}
      </>}
      {item.step_key === 'leader_quote' && <div className="grid gap-2" role="radiogroup" aria-label="Chọn báo giá">
        {item.quotes.map(q => <label key={q.uuid} className="grid cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-card border border-line bg-surface px-3 py-2.5 transition-colors hover:border-line-2 has-[:checked]:border-primary has-[:checked]:bg-primary-transparent has-[:checked]:ring-1 has-[:checked]:ring-primary">
          <input type="radio" name="rq-quote" className="size-4 accent-primary" checked={quote === q.uuid} onChange={() => setQuote(q.uuid)} />
          <span className="grid min-w-0"><strong className="truncate text-sm font-semibold text-ink">{q.vendor}</strong>{q.description && <small className="truncate text-xs text-ink-3">{q.description}</small>}</span>
          <b className="text-sm font-semibold text-ink tabular-nums">{money(q.price)}</b></label>)}
      </div>}
      {item.step_key === 'cashier' && <Field label="Số phiếu chi"><input className={control} value={voucher} placeholder="Ví dụ PC-120" onChange={e => setVoucher(e.target.value)} /></Field>}
      {item.step_key === 'lock' && <div className="grid gap-1 rounded-card border border-line bg-surface p-2">{LOCK_CHECKS.map((text, i) => <label key={text} className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm text-ink hover:bg-surface-2">
        <input type="checkbox" className="size-4 accent-primary" checked={checks[i]} onChange={e => setChecks(checks.map((v, j) => j === i ? e.target.checked : v))} />{text}</label>)}</div>}
      {item.step_key === 'hr_pay' && <>
        {item.mismatch_return_note && <Notice tone="warning"><span className="whitespace-pre-wrap [overflow-wrap:anywhere]">Sếp duyệt trả lại: {item.mismatch_return_note}</span></Notice>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Số thực chi"><input className={cx(control, 'tabular-nums')} inputMode="numeric" value={paidAmount}
            onChange={e => setPaidAmount(e.target.value)} onBlur={() => { const n = Number(paidAmount.replace(/\D/g, '')); if (n) setPaidAmount(n.toLocaleString('vi-VN')) }} /></Field>
          <Field label="Ghi chú / lý do trả về" hint="bắt buộc khi trả về" error={needNote && 'Ghi lý do để người tạo biết cần bổ sung gì.'}>
            <input className={control} value={note} onChange={e => { setNote(e.target.value); setNeedNote(false) }} /></Field>
        </div>
        {difference !== 0 && <>
          <Notice tone="warning">{differenceText(difference)} so với số đã duyệt. Đơn sẽ chờ Sếp duyệt đồng ý.</Notice>
          <Field label="Lý do lệch (bắt buộc)"><input className={control} maxLength={500} value={mismatchReason} onChange={e => setMismatchReason(e.target.value)} /></Field>
        </>}
        {item.fund && <p className="text-sm text-ink-2 tabular-nums">Chi từ: <strong className="font-semibold text-ink">{item.fund.name}</strong>{item.fund.amount != null && <> · còn {money(item.fund.amount)}</>}</p>}
        <Field as="div" label={item.already_paid ? 'Bill trả lại tiền' : 'Bill chuyển khoản'}><FilePicker files={billFiles} onChange={setBillFiles} compact /></Field>
      </>}
      {fundChoices && <Field label={item.kind === 'advance' ? 'Lấy từ quỹ' : 'Chi từ quỹ'}><Combobox aria-label={item.kind === 'advance' ? 'Lấy từ quỹ' : 'Chi từ quỹ'} wrapperClassName="w-full" value={fundUuid} disabled={!fundChoices.length}
        placeholder={fundChoices.length ? 'Chọn quỹ' : 'Chưa có quỹ dùng được'}
        groups={[{ label: 'Quỹ', options: fundChoices.map(f => ({ value: f.uuid, label: f.name, hint: f.amount == null ? undefined : `còn ${money(f.amount)}` })) }]}
        onValueChange={setFundUuid}/></Field>}
      {item.step_key !== 'hr_pay' && (item.can_return || item.can_refuse || !['buyer', 'leader_quote', 'cashier', 'lock', 'receive'].includes(item.step_key)) &&
        <Field label={item.can_return || item.can_refuse ? 'Lý do / nhận xét' : 'Nhận xét'} hint={item.can_return && item.can_refuse ? 'bắt buộc khi trả về hoặc từ chối' : item.can_return ? (item.kind === 'payment' ? 'bắt buộc khi yêu cầu bổ sung' : 'bắt buộc khi từ chối') : item.can_refuse ? (isNewFlow ? 'bắt buộc khi từ chối' : 'bắt buộc khi không duyệt') : 'tuỳ chọn'}
          error={needNote && (item.can_refuse && !item.can_return ? (isNewFlow ? 'Ghi lý do từ chối.' : 'Ghi lý do không duyệt.') : 'Ghi lý do để người tạo biết cần bổ sung gì.')}>
          <textarea rows={2} className={cx(textarea, 'min-h-16')} value={note} onChange={event => { setNote(event.target.value); setNeedNote(false) }} /></Field>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="lg" icon={item.step_key === 'lock' ? 'lock' : 'check'} disabled={busy || noBill || (difference ? !mismatchReason.trim() : lacking > 0) || (!!fundChoices && !fundUuid) || (item.step_key === 'buyer' && !item.quotes.length)} onClick={() => decide('approve')}>{difference ? 'Gửi Sếp duyệt' : APPROVE_LABEL[item.step_key] ?? 'Đồng ý'}</Button>
        {item.can_return && <Button variant="danger-soft" size="lg" icon="returned" disabled={busy} onClick={() => decide('reject')}>{isNewFlow ? 'Trả về bổ sung' : item.kind === 'payment' ? 'Yêu cầu bổ sung' : 'Từ chối'}</Button>}
        {item.can_refuse && <Button variant="danger-soft" size="lg" icon="close" disabled={busy} onClick={() => decide('refuse')}>{isNewFlow ? 'Từ chối' : 'Không duyệt'}</Button>}
        {lacking > 0 && <span className="self-center text-[13px] font-medium text-danger tabular-nums">Quỹ thiếu {money(lacking)}.</span>}
        {noBill && <span className="self-center text-[13px] text-ink-3">Cần bill mới hoàn tất được.</span>}
      </div>
      {item.kind === 'purchase' && item.step_key === 'leader' && <p className="text-xs text-ink-3">Muốn mua loại khác: ghi đề nghị vào nhận xét rồi bấm Đồng ý. Bộ phận mua sẽ báo giá theo đề nghị đó.</p>}
    </section>}

    {!item.can_decide && item.my_decision && <section className={decideBox}><p className="flex items-center gap-2 text-[13px] font-medium text-ink-2"><AppIcon name="lock" size={16}/>Bạn đã {item.my_decision.action === 'approve' ? 'đồng ý' : item.my_decision.action === 'refuse' ? 'không duyệt' : 'từ chối'} lúc {clock(item.my_decision.created_at)} · lần trình {item.my_decision.round}</p></section>}
    {item.blocked_by_other_step && <section className={decideBox}><p className="rounded-md bg-surface px-3 py-2 text-[13px] text-ink-2 ring-1 ring-line ring-inset">Bạn đã duyệt một bước khác của yêu cầu này. Người còn lại trong vị trí sẽ duyệt bước này.</p></section>}

    {item.can_resubmit && <section className={decideBox}>
      {lastReject && <p className="flex items-start gap-2 rounded-ctl border border-danger/20 bg-danger-transparent px-3 py-2.5 text-[13px] text-danger"><span className="mt-0.5"><AppIcon name="returned" size={16}/></span><span><strong className="font-semibold">{lastReject.actor?.name}</strong> {item.kind === 'payment' ? 'yêu cầu bổ sung' : 'từ chối'}: {lastReject.note}</span></p>}
      <Field label="Bổ sung" error={needNote && 'Ghi phần bổ sung.'}>
        <textarea rows={2} className={cx(textarea, 'min-h-16')} value={note} placeholder="Giải thích thêm hoặc nói rõ đã sửa gì" onChange={event => { setNote(event.target.value); setNeedNote(false) }} /></Field>
      <FilePicker files={files} onChange={setFiles} compact />
      <div className="grid grid-cols-2 gap-2">
        <Button variant="primary" size="lg" icon="upload" disabled={busy} onClick={resubmit}>Trình lại</Button>
        <Button size="lg" disabled={busy} onClick={cancel}>Huỷ yêu cầu</Button>
      </div>
    </section>}
    {item.can_cancel && !item.can_resubmit && <section className="border-b border-line px-5 py-2.5"><Button variant="ghost" size="sm" icon="close" disabled={busy} onClick={cancel}>Huỷ yêu cầu</Button></section>}

    {item.status === 'approved' && item.kind === 'payment' && <PanelSection><p className="flex items-center gap-2 rounded-ctl bg-success-transparent px-3 py-2.5 text-[13px] font-medium text-success"><AppIcon name="lock" size={16}/>Đã khoá hoàn tất. Không ai sửa được nữa.</p></PanelSection>}
    {item.parent && <PanelSection title="Theo chủ trương">
      <button type="button" className={linked} onClick={() => onOpen?.(item.parent!.uuid)}><strong className="min-w-0 truncate font-semibold">{item.parent.code} · {item.parent.title}</strong><span className="text-xs whitespace-nowrap text-ink-3 tabular-nums">Đã duyệt {money(item.parent.amount)}</span></button></PanelSection>}
    {item.kind === 'purchase' && item.status === 'approved' && <PanelSection title="Thanh toán">
      <div className="grid gap-1.5">{item.payments.map(x => <button key={x.uuid} type="button" className={linked} onClick={() => onOpen?.(x.uuid)}><strong className="font-semibold tabular-nums">{x.code} · {money(x.amount)}</strong><StatusBadge status={x.status}>{x.status_label}</StatusBadge></button>)}</div>
      {!item.payments.length && <p className="text-[13px] text-ink-3">Chưa có đề nghị thanh toán.</p>}
      {item.can_pay && <Button className="mt-3" variant="primary" icon="receipt" onClick={() => onPay?.(item.uuid)}>Tạo đề nghị thanh toán</Button>}</PanelSection>}
    {item.advance_for && <PanelSection title="Tạm ứng cho đơn"><p className="text-sm">{codeLink(item.advance_for)}</p></PanelSection>}
    {item.fund && !paying && <PanelSection title={item.kind === 'advance' ? 'Quỹ nhận' : 'Quỹ chi'}><p className="text-sm font-medium text-ink">{item.fund.name}</p></PanelSection>}
    {item.source_fund && <PanelSection title="Chuyển từ"><p className="text-sm font-medium text-ink">{item.source_fund.name}</p></PanelSection>}
    {item.voucher_no && <PanelSection title="Phiếu chi"><p className="font-mono text-sm font-semibold text-ink">{item.voucher_no}</p></PanelSection>}
    {item.kind === 'purchase' && (item.quotes.length > 0 || item.step_key === 'buyer') && !(item.can_decide && item.step_key === 'leader_quote') && <PanelSection title={`Báo giá · ${item.quotes.length}`}>
      {item.quotes.length ? <ul className="grid gap-1.5">{item.quotes.map(q => <li key={q.uuid} className={cx('grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 rounded-card border px-3 py-2.5', q.chosen ? 'border-success/40 bg-success-transparent' : 'border-line bg-surface')}>
        <span className="grid min-w-0 gap-0.5"><strong className="truncate text-sm font-semibold text-ink">{q.vendor}{q.chosen && <em className="font-medium text-success not-italic"> · đã chọn</em>}</strong>{q.description && <small className="text-xs text-ink-3">{q.description}</small>}
          {q.file && <a className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline" href={q.file.download_url}><AppIcon name="paperclip" size={12}/>{q.file.name}</a>}</span>
        <b className="text-sm font-semibold text-ink tabular-nums">{money(q.price)}</b>
        {item.can_decide && item.step_key === 'buyer' && <button type="button" className="grid size-7 cursor-pointer place-items-center rounded-md! text-ink-3 hover:bg-surface-2 hover:text-danger" aria-label={`Bỏ báo giá ${q.vendor}`} disabled={busy} onClick={() => removeQuote(q.uuid)}><AppIcon name="close" size={12}/></button>}
      </li>)}</ul> : <p className="text-[13px] text-ink-3">Bộ phận mua chưa gửi báo giá.</p>}</PanelSection>}
    {item.content && item.content.trim().toLowerCase() !== item.title.trim().toLowerCase() && <PanelSection title="Nội dung"><p className="text-sm whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]">{item.content}</p></PanelSection>}
    {billList.length > 0 && <PanelSection title={`${item.already_paid ? 'Bill trả lại tiền' : 'Bill chuyển khoản'} · ${billList.length}`}>
      <ul className="grid gap-1.5">{billList.map(f => <li key={f.uuid} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2 text-[13px]">
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-surface-2 text-ink-3"><AppIcon name="receipt" size={14}/></span>
        <span className="min-w-0 flex-1 truncate text-ink">{f.name}</span><a className="inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline" href={f.download_url}><AppIcon name="download" size={14}/>Tải</a></li>)}</ul>
    </PanelSection>}
    <PanelSection title={`${item.kind === 'doc_sign' ? 'Văn bản' : item.kind === 'payment' ? 'Hoá đơn, chứng từ' : 'Bằng chứng'} · ${docList.length}`}>
      {docList.length ? <ul className="grid gap-1.5">{docList.map(f => <li key={f.uuid} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2 text-[13px]">
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-surface-2 text-ink-3"><AppIcon name="paperclip" size={14}/></span>
        <span className="min-w-0 flex-1 truncate text-ink">{f.name}</span><a className="inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline" href={f.download_url}><AppIcon name="download" size={14}/>Tải</a></li>)}</ul>
        : <p className="text-[13px] text-ink-3">Không có tệp.</p>}
    </PanelSection>
    {item.can_delete && <section className="grid gap-3 px-5 py-4">
      {!deleting ? <Button className="justify-self-start" variant="ghost" size="sm" icon="trash" disabled={busy} onClick={() => setDeleting(true)}><span className="text-danger">Xoá yêu cầu</span></Button>
        : <>
          <Field label="Lý do xoá" hint="bắt buộc · xoá vĩnh viễn cả tệp bằng chứng">
            <textarea rows={2} className={cx(textarea, 'min-h-16')} value={deleteReason} onChange={event => setDeleteReason(event.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="danger" disabled={busy} onClick={() => void remove()}>Xoá {item.code}</Button>
            <Button disabled={busy} onClick={() => { setDeleting(false); setDeleteReason('') }}>Thôi</Button>
          </div>
        </>}
    </section>}
  </aside>
}
