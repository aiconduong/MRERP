import { useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalRequestDetail, Session } from '../types'
import { Combobox } from '../ui/combobox'
import { Badge, Button, EmptyState, Notice, control, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { ApprovalChain } from './ApprovalChain'
import { FilePicker } from './FilePicker'
import { clock, due, errorText, money, notifyChanged } from './format'
import { Field, PanelSection, StatusBadge, dueTone, textarea } from './ui'

const APPROVE_LABEL: Record<string, string> = { ceo: 'Duyệt', boss: 'Duyệt', hr_check: 'Duyệt', hr_pay: 'Hoàn tất' }

const differenceText = (value: number) => `${value > 0 ? 'Cao hơn' : 'Thấp hơn'} ${money(Math.abs(value))}`

/** Detail panel: the request, its evidence, the approval path, and the one action the caller may take. */
export function RequestDrawer({ item, onChanged, onDeleted, onOpen }: {
  item: ApprovalRequestDetail | null; session: Session; onChanged: (next: ApprovalRequestDetail) => void; onDeleted?: (code: string) => void
  onOpen?: (uuid: string) => void
}) {
  const [note, setNote] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [needNote, setNeedNote] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteReason, setDeleteReason] = useState('')
  const [paidAmount, setPaidAmount] = useState('')
  const [mismatchReason, setMismatchReason] = useState('')
  const [billFiles, setBillFiles] = useState<File[]>([])
  const [fundUuid, setFundUuid] = useState('')
  const [itemKey, setItemKey] = useState('')
  const noteRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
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
  const shell = 'min-h-0 min-w-0 border-line bg-surface max-lg:border-t lg:border-l'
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
    if (decision !== 'approve' && !note.trim()) { setNeedNote(true); noteRef.current?.focus(); return }
    const extra: { paid_amount?: number; mismatch_reason?: string; fund_uuid?: string | null; files?: File[] } = {}
    if (decision === 'approve' && paying) {
      if (!(paidValue > 0)) { setError('Nhập số thực chi.'); return }
      if (difference && !mismatchReason.trim()) { setError('Ghi lý do lệch số.'); return }
      if (!billFiles.length) { setError('Cần ít nhất 1 ảnh bill chuyển khoản.'); return }
      extra.paid_amount = paidValue
      extra.files = billFiles
      if (difference) extra.mismatch_reason = mismatchReason.trim()
    }
    if (decision === 'approve' && fundChoices) extra.fund_uuid = fundUuid
    if (decision === 'refuse' && !window.confirm(`Từ chối yêu cầu ${current.code}? Yêu cầu sẽ đóng lại.`)) return
    void run(() => api.decideApproval(current.uuid, decision, note.trim(), current.version, extra))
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
  const deciding = item.can_decide && !pending
  const settling = item.can_decide && !!pending
  const cancelOnly = item.can_cancel && !item.can_resubmit
  const footer = deciding || settling || cancelOnly
  const errorNotice = error && <Notice onClose={() => setError('')}>{error}</Notice>
  const facts: [string, string, string?][] = [['Người tạo', item.requester.name]]
  if (item.recipient) facts.push(['Người nhận', item.recipient.name], ['Team thụ hưởng', item.beneficiary_name ?? '—'])
  facts.push([item.already_paid ? 'Ngày đã chi' : 'Ngày cần', d.text, d.tone === 'muted' && !item.already_paid ? undefined : dueTone(d.tone)])
  if (item.fund) facts.push([item.kind === 'advance' ? 'Quỹ nhận' : 'Quỹ chi', item.fund.name])
  if (item.recipient) facts.push(['VAT', item.has_vat ? 'Có' : 'Không'])
  const columns = facts.length === 2 || facts.length === 4 ? 2 : 3
  return <aside className={cx(shell, 'flex animate-pop-in flex-col')} aria-label={`Chi tiết ${item.code}`}>
    <header className="relative shrink-0 overflow-hidden border-b border-line px-5 py-3">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_srgb,var(--color-primary)_14%,transparent),transparent_65%)]" aria-hidden="true"/>
      <div className="relative grid gap-1.5">
        <div className="flex flex-wrap items-center gap-2"><small className="text-xs text-ink-3"><span className="font-mono">{item.code}</span> · {item.kind_label}</small></div>
        <h2 className="text-lg leading-snug font-semibold text-ink [overflow-wrap:anywhere]">{item.title}</h2>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {item.amount != null && <p className="text-[22px] leading-none font-semibold tracking-tight text-ink tabular-nums">{money(item.amount)}</p>}
          <div className="flex flex-wrap items-center gap-2"><StatusBadge status={item.status}>{item.status === 'in_review' ? item.step_label : item.status_label}</StatusBadge>{item.already_paid && <Badge tone="probation" dot={false}>Đã chi trước</Badge>}{item.repeat && <Badge tone="neutral" dot={false}>{item.repeat === 'year' ? 'Lặp hằng năm' : 'Lặp hằng tháng'}</Badge>}{item.round > 1 && <span className="text-xs text-ink-3">Lần trình {item.round}</span>}</div>
        </div>
      </div>
    </header>
    <div className="min-h-0 flex-1 lg:overflow-y-auto">
    <section className="grid gap-2 border-b border-line px-5 py-3">
      {item.paid_amount != null && !pending && <p className="text-sm font-medium text-ink-2 tabular-nums">Số thực chi: <strong className="font-semibold text-ink">{money(item.paid_amount)}</strong></p>}
      {item.mismatch && !pending && <p className="text-sm text-ink-2 tabular-nums [overflow-wrap:anywhere]">Lệch {money(Math.abs(item.mismatch.difference))}: {item.mismatch.reason}</p>}
      <dl className={cx('grid gap-px overflow-hidden rounded-lg border border-line bg-line text-xs [overflow-wrap:anywhere]', columns === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
        {facts.map(([label, value, tone], i) => <div key={label} className={cx('grid content-start gap-0.5 bg-surface px-3 py-2', i === facts.length - 1 && facts.length % columns === 2 && 'col-span-2')}>
          <dt className="text-ink-3">{label}</dt><dd className={cx('font-medium tabular-nums', tone ?? 'text-ink')}>{value}</dd></div>)}
      </dl>
    </section>
    {!footer && errorNotice && <div className="px-5 pt-4">{errorNotice}</div>}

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
    {paying && <section className={decideBox} aria-label="Chi tiền">
      {item.mismatch_return_note && <Notice tone="warning"><span className="whitespace-pre-wrap [overflow-wrap:anywhere]">Sếp duyệt trả lại: {item.mismatch_return_note}</span></Notice>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Số thực chi"><input className={cx(control, 'tabular-nums')} inputMode="numeric" value={paidAmount}
          onChange={e => setPaidAmount(e.target.value)} onBlur={() => { const n = Number(paidAmount.replace(/\D/g, '')); if (n) setPaidAmount(n.toLocaleString('vi-VN')) }} /></Field>
        <Field label="Ghi chú / lý do trả về" hint="bắt buộc khi trả về" error={needNote && 'Ghi lý do để người tạo biết cần bổ sung gì.'}>
          <input ref={noteRef} className={control} value={note} onChange={e => { setNote(e.target.value); setNeedNote(false) }} /></Field>
      </div>
      {difference !== 0 && <>
        <Notice tone="warning">{differenceText(difference)} so với số đã duyệt. Đơn sẽ chờ Sếp duyệt đồng ý.</Notice>
        <Field label="Lý do lệch (bắt buộc)"><input className={control} maxLength={500} value={mismatchReason} onChange={e => setMismatchReason(e.target.value)} /></Field>
      </>}
      {item.fund && <p className="text-sm text-ink-2 tabular-nums">Chi từ: <strong className="font-semibold text-ink">{item.fund.name}</strong>{item.fund.amount != null && <> · còn {money(item.fund.amount)}</>}</p>}
      <Field as="div" label={item.already_paid ? 'Bill trả lại tiền' : 'Bill chuyển khoản'}><FilePicker files={billFiles} onChange={setBillFiles} compact /></Field>
    </section>}

    {!item.can_decide && item.my_decision && <section className={decideBox}><p className="flex items-center gap-2 text-[13px] font-medium text-ink-2"><AppIcon name="lock" size={16}/>Bạn đã {item.my_decision.action === 'approve' ? 'đồng ý' : item.my_decision.action === 'refuse' ? 'không duyệt' : 'từ chối'} lúc {clock(item.my_decision.created_at)} · lần trình {item.my_decision.round}</p></section>}
    {item.blocked_by_other_step && <section className={decideBox}><p className="rounded-md bg-surface px-3 py-2 text-[13px] text-ink-2 ring-1 ring-line ring-inset">Bạn đã duyệt một bước khác của yêu cầu này. Người còn lại trong vị trí sẽ duyệt bước này.</p></section>}

    {item.can_resubmit && <section className={decideBox}>
      {lastReject && <p className="flex items-start gap-2 rounded-ctl border border-danger/20 bg-danger-transparent px-3 py-2.5 text-[13px] text-danger"><span className="mt-0.5"><AppIcon name="returned" size={16}/></span><span><strong className="font-semibold">{lastReject.actor?.name}</strong> từ chối: {lastReject.note}</span></p>}
      <Field label="Bổ sung" error={needNote && 'Ghi phần bổ sung.'}>
        <textarea rows={2} className={cx(textarea, 'min-h-16')} value={note} placeholder="Giải thích thêm hoặc nói rõ đã sửa gì" onChange={event => { setNote(event.target.value); setNeedNote(false) }} /></Field>
      <FilePicker files={files} onChange={setFiles} compact />
      <div className="grid grid-cols-2 gap-2">
        <Button variant="primary" size="lg" icon="upload" disabled={busy} onClick={resubmit}>Trình lại</Button>
        <Button size="lg" disabled={busy} onClick={cancel}>Huỷ yêu cầu</Button>
      </div>
    </section>}
    <PanelSection title="Đường duyệt" aria-label="Đường duyệt"><ApprovalChain item={item}/></PanelSection>
    {item.advance_for && <PanelSection title="Tạm ứng cho đơn"><p className="text-sm">{codeLink(item.advance_for)}</p></PanelSection>}
    {item.source_fund && <PanelSection title="Chuyển từ"><p className="text-sm font-medium text-ink">{item.source_fund.name}</p></PanelSection>}
    {item.content && item.content.trim().toLowerCase() !== item.title.trim().toLowerCase() && <PanelSection title="Nội dung"><p className="text-sm whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]">{item.content}</p></PanelSection>}
    {billList.length > 0 && <PanelSection title={`${item.already_paid ? 'Bill trả lại tiền' : 'Bill chuyển khoản'} · ${billList.length}`}>
      <ul className="grid gap-1.5">{billList.map(f => <li key={f.uuid} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2 text-[13px]">
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-surface-2 text-ink-3"><AppIcon name="receipt" size={14}/></span>
        <span className="min-w-0 flex-1 truncate text-ink">{f.name}</span><a className="inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline" href={f.download_url}><AppIcon name="download" size={14}/>Tải</a></li>)}</ul>
    </PanelSection>}
    <PanelSection title={`${item.kind === 'doc_sign' ? 'Văn bản' : 'Bằng chứng'} · ${docList.length}`}>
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
    </div>
    {footer && <footer className="grid shrink-0 gap-3 border-t border-line bg-surface-2 px-5 py-3 lg:max-h-[50%] lg:overflow-y-auto">
      {errorNotice}
      {deciding && !paying && <>
        {fundChoices && <Field label={item.kind === 'advance' ? 'Lấy từ quỹ' : 'Chi từ quỹ'}><Combobox aria-label={item.kind === 'advance' ? 'Lấy từ quỹ' : 'Chi từ quỹ'} wrapperClassName="w-full" value={fundUuid} disabled={!fundChoices.length}
          placeholder={fundChoices.length ? 'Chọn quỹ' : 'Chưa có quỹ dùng được'}
          groups={[{ label: 'Quỹ', options: fundChoices.map(f => ({ value: f.uuid, label: f.name, hint: f.amount == null ? undefined : `còn ${money(f.amount)}` })) }]}
          onValueChange={setFundUuid}/></Field>}
        <Field label="Lý do / nhận xét" hint={item.can_return ? 'bắt buộc khi trả về hoặc từ chối' : 'bắt buộc khi từ chối'}
          error={needNote && (item.can_return ? 'Ghi lý do để người tạo biết cần bổ sung gì.' : 'Ghi lý do từ chối.')}>
          <textarea ref={noteRef} rows={1} className={cx(textarea, 'min-h-10!')} value={note} onChange={event => { setNote(event.target.value); setNeedNote(false) }} /></Field>
      </>}
      {deciding && <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="lg" icon="check" disabled={busy || noBill || (difference ? !mismatchReason.trim() : lacking > 0) || (!!fundChoices && !fundUuid)} onClick={() => decide('approve')}>{difference ? 'Gửi Sếp duyệt' : APPROVE_LABEL[item.step_key] ?? 'Đồng ý'}</Button>
        {item.can_return && <Button variant="danger-soft" size="lg" icon="returned" disabled={busy} onClick={() => decide('reject')}>Trả về bổ sung</Button>}
        {item.can_refuse && <Button variant="danger-soft" size="lg" icon="close" disabled={busy} onClick={() => decide('refuse')}>Từ chối</Button>}
        {lacking > 0 && <span className="self-center text-[13px] font-medium text-danger tabular-nums">Quỹ thiếu {money(lacking)}.</span>}
        {noBill && <span className="self-center text-[13px] text-ink-3">Cần bill mới hoàn tất được.</span>}
      </div>}
      {settling && <>
        <Field label="Nhận xét" hint="bắt buộc khi trả lại" error={needNote && 'Ghi lý do để người chi biết cần sửa gì.'}>
          <textarea ref={noteRef} rows={1} className={cx(textarea, 'min-h-10!')} value={note} onChange={event => { setNote(event.target.value); setNeedNote(false) }} /></Field>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="lg" icon="check" disabled={busy} onClick={() => decide('approve')}>Đồng ý số này</Button>
          <Button variant="danger-soft" size="lg" icon="returned" disabled={busy} onClick={() => decide('reject')}>Trả lại người chi</Button>
        </div>
      </>}
      {cancelOnly && <Button className="justify-self-start" variant="ghost" size="sm" icon="close" disabled={busy} onClick={cancel}>Huỷ yêu cầu</Button>}
    </footer>}
  </aside>
}
