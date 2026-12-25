import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalFormOptions, ApprovalLevel, ApprovalRequestDetail } from '../types'
import { Combobox } from '../ui/combobox'
import { Button, Notice, control, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { FilePicker } from './FilePicker'
import { Fixed, Line, MultiPick } from './RequestSettings'
import { LEVELS, STEP_SHORT, errorText, localToday, money, notifyChanged } from './format'
import { Field, pick, textarea } from './ui'

type Errors = Partial<Record<'parent' | 'amount' | 'due_date' | 'level' | 'content' | 'files', string>>
const input = cx(control, '[.err_&]:border-danger!')

/** A numbered block of the form: step number, title, then fields. */
function Block({ n, title, children, className }: { n: number; title: string; children: ReactNode; className?: string }) {
  return <div className={cx('grid gap-4 border-b border-line px-6 py-5 max-sm:px-4 sm:grid-cols-[180px_minmax(0,1fr)]', className)}>
    <div className="flex items-start gap-2.5 sm:pt-0.5"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-surface-2 text-xs font-semibold text-ink-2 ring-1 ring-line tabular-nums">{n}</span><span className="text-sm font-semibold text-ink">{title}</span></div>
    <div className="grid min-w-0 gap-4">{children}</div>
  </div>
}

/** Đề nghị thanh toán, opened from an approved purchase: the creator picks who handles each position (ADR-0100, ADR-0120). */
export function PaymentForm({ options, parent: startUuid, onCancel, onCreated }: {
  options: ApprovalFormOptions; parent?: string; onCancel: () => void; onCreated: (item: ApprovalRequestDetail) => void
}) {
  const startParent = startUuid ? options.payable.find(p => p.uuid === startUuid) : undefined
  const [parent, setParent] = useState(startParent?.uuid ?? '')
  const [amount, setAmount] = useState(startParent?.amount ? startParent.amount.toLocaleString('vi-VN') : '')
  const [dueDate, setDueDate] = useState('')
  const [level, setLevel] = useState<ApprovalLevel | null>(null)
  const [content, setContent] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [handlers, setHandlers] = useState<Record<string, string[]>>({})
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const amountValue = Number(amount.replace(/\D/g, ''))
  const chosenParent = options.payable.find(p => p.uuid === parent)

  function chooseParent(uuid: string) {
    setParent(uuid)
    const p = options.payable.find(x => x.uuid === uuid)
    setAmount(p?.amount ? p.amount.toLocaleString('vi-VN') : '')
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    const next: Errors = {}
    if (!(amountValue > 0)) next.amount = 'Nhập số tiền.'
    if (chosenParent?.amount != null && amountValue > chosenParent.amount) next.amount = `Không vượt số đã duyệt (${money(chosenParent.amount)}).`
    if (!dueDate) next.due_date = 'Chọn ngày.'
    if (!level) next.level = 'Chọn mức độ.'
    if (!content.trim()) next.content = 'Ghi nội dung.'
    if (!files.length) next.files = 'Cần ít nhất 1 tệp.'
    setErrors(next)
    if (Object.keys(next).length) {
      document.querySelector('.rq-form .err')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    const form = new FormData()
    form.append('kind', 'payment')
    if (parent) form.append('parent', parent)
    form.append('amount', String(amountValue))
    form.append('due_date', dueDate)
    form.append('level', level ?? '')
    form.append('content', content.trim())
    files.forEach(f => form.append('files', f))
    form.append('handlers', JSON.stringify(Object.fromEntries(payRows.map(r => [r.row, picked(r)]))))
    setBusy(true)
    setError('')
    try {
      const created = await api.createApproval(form)
      notifyChanged()
      onCreated(created)
    } catch (reason) {
      setError(errorText(reason, 'Chưa gửi được yêu cầu.'))
    } finally {
      setBusy(false)
    }
  }

  const payRows = options.payment_rows ?? []
  const picked = (r: { row: string; people: { uuid: string }[] }) => handlers[r.row] ?? r.people.map(p => p.uuid)
  const payRoute = options.routes.payment ?? []
  const route = payRoute.filter(step => !step.skipped)
  const leaderStep = payRoute.find(s => s.key === 'leader'), ceoStep = payRoute.find(s => s.key === 'ceo')
  const emptyRows = payRows.filter(r => !r.skipped && !picked(r).length)
  const people = options.stand_in_people ?? []
  const rowLabel: Record<string, string> = { leader: 'Leader', purchase_head: 'Trưởng bộ phận mua', payment_acc: 'Kế toán thanh toán', general_acc: 'Kế toán tổng hợp', chief: 'Kế toán trưởng', assistant: 'Trợ lý', cashier: 'Thủ quỹ' }
  const rowLine = (r: typeof payRows[number]) => <Line key={r.row} label={rowLabel[r.row] ?? r.label} className={cx(!r.skipped && !picked(r).length && 'err')}>
    {r.most > 1
      ? <MultiPick label={`Thêm ${rowLabel[r.row] ?? r.label}`} value={picked(r)} options={people} max={r.most} onChange={v => setHandlers({ ...handlers, [r.row]: v })}/>
      : <Combobox
          aria-label={rowLabel[r.row] ?? r.label}
          wrapperClassName="w-full"
          className="[.err_&]:border-danger!"
          value={picked(r)[0] || 'none'}
          display={picked(r)[0] ? undefined : ''}
          placeholder={r.skipped ? '— Bỏ qua (bạn giữ vị trí này) —' : '— Chưa gán —'}
          groups={[
            { label: 'Lựa chọn', options: [{ value: 'none', label: r.skipped ? '— Bỏ qua (bạn giữ vị trí này) —' : '— Chưa gán —' }] },
            { label: 'Nhân sự', options: people.map(p => ({ value: p.uuid, label: p.name, hint: p.code, keywords: p.code })) },
          ]}
          onValueChange={v => setHandlers({ ...handlers, [r.row]: v && v !== 'none' ? [v] : [] })}
        />}</Line>

  return <form className={cx(surface, 'rq-form min-w-0 overflow-hidden')} onSubmit={submit} noValidate>
    <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface-2/60 px-6 py-3.5 max-sm:px-4">
      <Button variant="ghost" size="sm" icon="chevronLeft" onClick={onCancel}>Quay lại</Button>
      <span className="h-5 w-px bg-line" aria-hidden="true"/>
      <h2 className="text-[15px] font-semibold text-ink">Tạo yêu cầu mới</h2>
    </div>
    <Block n={1} title="Số tiền">
      {options.payable.length > 0 && <Field label="Theo chủ trương" error={errors.parent}>
        <Combobox aria-label="Theo chủ trương" wrapperClassName="w-full" value={parent} placeholder="Chọn chủ trương…"
          groups={[{ label: 'Chủ trương đã duyệt', options: options.payable.map(p => ({ value: p.uuid, label: `${p.code} · ${p.title}`, hint: money(p.amount), keywords: `${p.code} ${p.title}` })) }]}
          onValueChange={v => v && chooseParent(v)}/></Field>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Số tiền" hint={chosenParent ? 'không vượt số đã duyệt' : undefined} error={errors.amount}><input className={cx(input, 'tabular-nums')} inputMode="numeric" placeholder="0 ₫" value={amount}
          onChange={e => setAmount(e.target.value)} onBlur={() => amountValue && setAmount(amountValue.toLocaleString('vi-VN'))} /></Field>
        <Field label="Ngày cần thanh toán" error={errors.due_date}><input className={cx(input, 'tabular-nums')} type="date" min={localToday()} value={dueDate} onChange={e => setDueDate(e.target.value)} /></Field>
      </div>
    </Block>
    <Block n={2} title="Chi tiết">
      <Field as="div" label="Mức độ" error={errors.level}>
        <div className="flex flex-wrap gap-1.5">{LEVELS.map(l => <button key={l.value} type="button" className={pick(level === l.value, l.value)} aria-pressed={level === l.value} onClick={() => setLevel(l.value)}>{l.label}</button>)}</div></Field>
      <Field label="Nội dung" error={errors.content}><textarea rows={4} className={textarea} value={content}
        placeholder="Thanh toán cho gì" onChange={e => setContent(e.target.value)} /></Field>
    </Block>
    <Block n={3} title="Tệp đính kèm">
      <Field as="div" label="Hoá đơn, chứng từ" error={errors.files}><FilePicker files={files} onChange={setFiles}/></Field>
    </Block>
    <section className="grid gap-4 border-b border-line px-6 py-5 max-sm:px-4 sm:grid-cols-[180px_minmax(0,1fr)]" aria-label="Người xử lý">
      <div className="flex items-start gap-2.5"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-surface-2 text-xs font-semibold text-ink-2 ring-1 ring-line tabular-nums">4</span><span className="text-sm font-semibold text-ink">Người xử lý</span></div>
      <div className="min-w-0 overflow-hidden rounded-card border border-line [&_.rq-line]:px-4!">
        {!payRows.some(r => r.row === 'leader') && <Line label="Leader"><Fixed>{leaderStep?.skipped ? 'Bỏ qua · bạn là Leader của Team' : leaderStep?.people.length ? leaderStep.people.map(p => `${p.name} · ${p.code}`).join(', ') : 'Leader của Team bạn'}</Fixed></Line>}
        {payRows.filter(r => r.row === 'leader').map(rowLine)}
        {payRows.filter(r => r.row !== 'leader' && r.row !== 'cashier').map(rowLine)}
        <Line label="CEO"><Fixed>{ceoStep?.people.map(p => `${p.name} · ${p.code}`).join(', ') || 'CEO'}</Fixed></Line>
        {payRows.filter(r => r.row === 'cashier').map(rowLine)}
        {emptyRows.length > 0 && <small className="block border-t border-danger/15 bg-danger-transparent px-4 py-2 text-xs text-danger">Chọn người cho: {emptyRows.map(r => rowLabel[r.row] ?? r.label).join(', ')}</small>}
      </div>
    </section>
    {error && <div className="px-6 pt-4 max-sm:px-4"><Notice onClose={() => setError('')}>{error}</Notice></div>}
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-6 py-4 max-sm:px-4">
      <Button variant="primary" size="lg" type="submit" icon="upload" busy={busy} disabled={emptyRows.length > 0}>{busy ? 'Đang gửi…' : 'Gửi yêu cầu'}</Button>
      <span className="flex flex-wrap items-center gap-1 text-xs text-ink-3" aria-label="Đường duyệt">{route.length > 0 ? route.map((step, i) => <span key={step.step} className="inline-flex items-center gap-1">{i > 0 && <AppIcon name="chevronRight" size={12}/>}<strong className="rounded-md bg-surface-2 px-1.5 py-0.5 font-medium text-ink-2 ring-1 ring-line ring-inset">{STEP_SHORT[step.key] ?? step.label}</strong></span>) : <strong className="rounded-md bg-surface-2 px-1.5 py-0.5 font-medium text-ink-2 ring-1 ring-line ring-inset">Tự duyệt</strong>}</span>
    </div>
  </form>
}
