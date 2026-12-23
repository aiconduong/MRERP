import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalFormOptions, ApprovalKind, ApprovalLevel, ApprovalRequestDetail } from '../types'
import { Button, Notice, control, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { FilePicker } from './FilePicker'
import { Fixed, Line, MultiPick } from './RequestSettings'
import { KINDS, LEVELS, STEP_SHORT, errorText, money, notifyChanged } from './format'
import { Field, pick, textarea } from './ui'

type Errors = Partial<Record<'parent' | 'amount' | 'due_date' | 'level' | 'content' | 'files' | 'fund_uuid', string>>
const MONEY_KINDS = new Set<ApprovalKind>(['buy_digital', 'buy_hard', 'buy_device', 'buy_admin', 'reimburse', 'advance'])

function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const input = cx(control, '[.err_&]:border-danger!')
const select = cx(control, 'cursor-pointer')

/** A numbered block of the form: step number, title, then fields. */
function Block({ n, title, children, className }: { n: number; title: string; children: ReactNode; className?: string }) {
  return <div className={cx('grid gap-4 border-b border-line px-6 py-5 max-sm:px-4 sm:grid-cols-[180px_minmax(0,1fr)]', className)}>
    <div className="flex items-start gap-2.5 sm:pt-0.5"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-surface-2 text-xs font-semibold text-ink-2 ring-1 ring-line tabular-nums">{n}</span><span className="text-sm font-semibold text-ink">{title}</span></div>
    <div className="grid min-w-0 gap-4">{children}</div>
  </div>
}

/** One short form whose fields follow the request kind (ADR-0093, ADR-0100). */
export function RequestForm({ options, initial, onCancel, onCreated }: {
  options: ApprovalFormOptions; initial?: { kind: ApprovalKind; parent?: string } | null; onCancel: () => void; onCreated: (item: ApprovalRequestDetail) => void
}) {
  const startParent = initial?.parent ? options.payable.find(p => p.uuid === initial.parent) : undefined
  const [kind, setKind] = useState<ApprovalKind | null>(initial?.kind ?? null)
  const [parent, setParent] = useState(startParent?.uuid ?? '')
  const [amount, setAmount] = useState(startParent?.amount ? startParent.amount.toLocaleString('vi-VN') : '')
  const [dueDate, setDueDate] = useState('')
  const [level, setLevel] = useState<ApprovalLevel | null>(null)
  const [content, setContent] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [fundUuid, setFundUuid] = useState('')
  const [handlers, setHandlers] = useState<Record<string, string[]>>({})
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const payment = kind === 'payment'
  const isBuy = !!kind && MONEY_KINDS.has(kind)
  const needsFund = kind === 'buy_admin' || kind === 'advance'
  const funds = options.funds ?? []
  const isMoney = isBuy || payment
  const amountValue = Number(amount.replace(/\D/g, ''))
  const chosenParent = options.payable.find(p => p.uuid === parent)

  function chooseKind(value: ApprovalKind) {
    setKind(value); setParent(''); setAmount(''); setErrors({}); setError(''); setHandlers({})
    setFundUuid((value === 'buy_admin' || value === 'advance') && funds.length === 1 ? funds[0].uuid : '')
  }
  function chooseParent(uuid: string) {
    setParent(uuid)
    const p = options.payable.find(x => x.uuid === uuid)
    setAmount(p?.amount ? p.amount.toLocaleString('vi-VN') : '')
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!kind) return
    const next: Errors = {}
    if (isMoney && !(amountValue > 0)) next.amount = 'Nhập số tiền.'
    if (needsFund && !fundUuid) next.fund_uuid = 'Chọn quỹ.'
    if (payment && chosenParent?.amount != null && amountValue > chosenParent.amount) next.amount = `Không vượt số đã duyệt (${money(chosenParent.amount)}).`
    if (!dueDate) next.due_date = 'Chọn ngày.'
    if (!level) next.level = 'Chọn mức độ.'
    if (!content.trim()) next.content = 'Ghi nội dung.'
    const fileRequired = kind === 'buy_digital' || kind === 'buy_hard' || kind === 'reimburse' || kind === 'doc_sign' || payment
    if (fileRequired && !files.length) next.files = 'Cần ít nhất 1 tệp.'
    setErrors(next)
    if (Object.keys(next).length) {
      document.querySelector('.rq-form .err')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    const form = new FormData()
    form.append('kind', kind)
    if (isBuy) form.append('amount', String(amountValue))
    if (needsFund && fundUuid) form.append('fund_uuid', fundUuid)
    if (payment) { if (parent) form.append('parent', parent); form.append('amount', String(amountValue)) }
    form.append('due_date', dueDate)
    form.append('level', level ?? '')
    form.append('content', content.trim())
    files.forEach(f => form.append('files', f))
    if (payment) form.append('handlers', JSON.stringify(Object.fromEntries(payRows.map(r => [r.row, picked(r)]))))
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

  const allowed = new Set<ApprovalKind>(options.creatable ?? KINDS.map(k => k.value))
  const moneyKinds = KINDS.filter(k => k.group === 'money' && allowed.has(k.value))
  const otherKinds = KINDS.filter(k => k.group === 'other' && allowed.has(k.value))
  const limit = kind && isBuy ? (options.limits?.[kind] ?? 0) : 0
  const bossSkippedByLimit = isBuy && kind !== 'advance' && amountValue > 0 && amountValue <= limit
  const route = (kind ? options.routes[kind] ?? [] : []).filter(step => !step.skipped && !(bossSkippedByLimit && step.key === 'boss'))
  const missingSteps = (kind && !payment ? options.missing_steps_by_kind?.[kind] ?? [] : []).filter(s => !(bossSkippedByLimit && s.key === 'boss'))
  const missingTexts = [...new Set(missingSteps.map(s => s.text))]
  const payRows = options.payment_rows ?? []
  const picked = (r: { row: string; people: { uuid: string }[] }) => handlers[r.row] ?? r.people.map(p => p.uuid)
  const payRoute = options.routes.payment ?? []
  const leaderStep = payRoute.find(s => s.key === 'leader'), ceoStep = payRoute.find(s => s.key === 'ceo')
  const emptyRows = payment ? payRows.filter(r => !r.skipped && !picked(r).length) : []
  const blocked = payment ? emptyRows.length > 0 : missingSteps.length > 0
  const people = options.stand_in_people ?? []
  const rowLabel: Record<string, string> = { leader: 'Leader', purchase_head: 'Trưởng bộ phận mua', payment_acc: 'Kế toán thanh toán', general_acc: 'Kế toán tổng hợp', chief: 'Kế toán trưởng', assistant: 'Trợ lý', cashier: 'Thủ quỹ' }
  const rowLine = (r: typeof payRows[number]) => <Line key={r.row} label={rowLabel[r.row] ?? r.label} className={cx(!r.skipped && !picked(r).length && 'err')}>
    {r.most > 1
      ? <MultiPick label={`Thêm ${rowLabel[r.row] ?? r.label}`} value={picked(r)} options={people} max={r.most} onChange={v => setHandlers({ ...handlers, [r.row]: v })}/>
      : <select aria-label={rowLabel[r.row] ?? r.label} className={cx(select, '[.err_&]:border-danger!')} value={picked(r)[0] ?? ''} onChange={e => setHandlers({ ...handlers, [r.row]: e.target.value ? [e.target.value] : [] })}>
          <option value="">{r.skipped ? '— Bỏ qua (bạn giữ vị trí này) —' : '— Chưa gán —'}</option>
          {people.map(p => <option key={p.uuid} value={p.uuid}>{p.name} · {p.code}</option>)}</select>}</Line>
  let n = 1
  const dateField = (label: string, className?: string) => <Field label={label} error={errors.due_date} className={className}><input className={cx(input, 'tabular-nums')} type="date" min={localToday()} value={dueDate} onChange={e => setDueDate(e.target.value)} /></Field>

  return <form className={cx(surface, 'rq-form min-w-0 overflow-hidden')} onSubmit={submit} noValidate>
    <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface-2/60 px-6 py-3.5 max-sm:px-4">
      <Button variant="ghost" size="sm" icon="chevronLeft" onClick={onCancel}>Quay lại</Button>
      <span className="h-5 w-px bg-line" aria-hidden="true"/>
      <h2 className="text-[15px] font-semibold text-ink">Tạo yêu cầu mới</h2>
    </div>
    {!payment && <Block n={n++} title="Loại yêu cầu">
      <div className="grid gap-3">
        {moneyKinds.length > 0 && <div className="grid gap-1.5">
          <span className="text-xs font-medium text-ink-3">Liên quan tiền</span>
          <div className="grid grid-cols-4 gap-2 max-md:grid-cols-2" role="group" aria-label="Liên quan tiền">
            {moneyKinds.map(k => <button key={k.value} type="button" aria-pressed={kind === k.value} onClick={() => chooseKind(k.value)}
              className={cx('group grid cursor-pointer content-start gap-2 rounded-card border p-3 text-left transition-[border-color,box-shadow,background] duration-150 focus-visible:shadow-ring focus-visible:outline-none',
                kind === k.value ? 'border-primary bg-primary-transparent ring-1 ring-primary' : 'border-line bg-surface hover:border-line-2 hover:shadow-xs')}>
              <span className={cx('grid size-8 place-items-center rounded-lg', kind === k.value ? 'bg-primary text-white' : 'bg-surface-2 text-ink-2 ring-1 ring-line')}><AppIcon name={k.icon} size={17}/></span>
              <span className="text-[13px] font-semibold text-ink">{k.label}</span></button>)}
          </div>
        </div>}
        {otherKinds.length > 0 && <div className="grid gap-1.5">
          <span className="text-xs font-medium text-ink-3">Không liên quan tiền</span>
          <div className="grid grid-cols-4 gap-2 max-md:grid-cols-2" role="group" aria-label="Không liên quan tiền">
            {otherKinds.map(k => <button key={k.value} type="button" aria-pressed={kind === k.value} onClick={() => chooseKind(k.value)}
              className={cx('group grid cursor-pointer content-start gap-2 rounded-card border p-3 text-left transition-[border-color,box-shadow,background] duration-150 focus-visible:shadow-ring focus-visible:outline-none',
                kind === k.value ? 'border-primary bg-primary-transparent ring-1 ring-primary' : 'border-line bg-surface hover:border-line-2 hover:shadow-xs')}>
              <span className={cx('grid size-8 place-items-center rounded-lg', kind === k.value ? 'bg-primary text-white' : 'bg-surface-2 text-ink-2 ring-1 ring-line')}><AppIcon name={k.icon} size={17}/></span>
              <span className="text-[13px] font-semibold text-ink">{k.label}</span></button>)}
          </div>
        </div>}
      </div>
    </Block>}
    {kind && <>
      {isBuy && <Block n={n++} title="Số tiền & thời hạn">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Số tiền" error={errors.amount}><input className={cx(input, 'tabular-nums')} inputMode="numeric" placeholder="0 ₫" value={amount}
            onChange={e => setAmount(e.target.value)} onBlur={() => amountValue && setAmount(amountValue.toLocaleString('vi-VN'))} /></Field>
          {dateField('Ngày cần')}
        </div>
        {needsFund && <Field label={kind === 'advance' ? 'Quỹ nhận' : 'Quỹ chi'} error={errors.fund_uuid}>
          <select className={select} value={fundUuid} onChange={e => setFundUuid(e.target.value)}>
            <option value="">— Chọn quỹ —</option>
            {funds.map(f => <option key={f.uuid} value={f.uuid}>{f.name} · còn {money(f.amount)}</option>)}
          </select>
        </Field>}
      </Block>}
      {payment && <Block n={n++} title="Số tiền">
        {options.payable.length > 0 && <Field label="Theo chủ trương" error={errors.parent}>
          <select className={select} value={parent} onChange={e => chooseParent(e.target.value)}>
            {options.payable.map(p => <option key={p.uuid} value={p.uuid}>{p.code} · {p.title} · {money(p.amount)}</option>)}</select></Field>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Số tiền" hint={chosenParent ? 'không vượt số đã duyệt' : undefined} error={errors.amount}><input className={cx(input, 'tabular-nums')} inputMode="numeric" placeholder="0 ₫" value={amount}
            onChange={e => setAmount(e.target.value)} onBlur={() => amountValue && setAmount(amountValue.toLocaleString('vi-VN'))} /></Field>
          {dateField('Ngày cần thanh toán')}
        </div>
      </Block>}
      {!isMoney && <Block n={n++} title="Thời hạn">{dateField('Ngày cần xử lý', 'max-w-64')}</Block>}
      <Block n={n++} title="Chi tiết">
        <Field as="div" label="Mức độ" error={errors.level}>
          <div className="flex flex-wrap gap-1.5">{LEVELS.map(l => <button key={l.value} type="button" className={pick(level === l.value, l.value)} aria-pressed={level === l.value} onClick={() => setLevel(l.value)}>{l.label}</button>)}</div></Field>
        <Field label="Nội dung" error={errors.content}><textarea rows={4} className={textarea} value={content}
          placeholder={kind === 'reimburse' ? 'Đã mua gì, vì sao' : kind === 'advance' ? 'Tạm ứng để làm gì' : isBuy ? 'Cần mua gì, vì sao' : payment ? 'Thanh toán cho gì' : 'Cần trình gì, vì sao'} onChange={e => setContent(e.target.value)} /></Field>
      </Block>
      <Block n={n++} title="Tệp đính kèm">
        <Field as="div" label={kind === 'reimburse' ? 'Minh chứng' : kind === 'doc_sign' ? 'Văn bản' : payment ? 'Hoá đơn, chứng từ' : 'Bằng chứng'} hint={kind === 'buy_digital' || kind === 'buy_hard' || kind === 'reimburse' || kind === 'doc_sign' || payment ? undefined : 'tuỳ chọn'} error={errors.files}><FilePicker files={files} onChange={setFiles}/></Field>
      </Block>
      {payment && <section className="grid gap-4 border-b border-line px-6 py-5 max-sm:px-4 sm:grid-cols-[180px_minmax(0,1fr)]" aria-label="Người xử lý">
        <div className="flex items-start gap-2.5"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-surface-2 text-xs font-semibold text-ink-2 ring-1 ring-line tabular-nums">{n++}</span><span className="text-sm font-semibold text-ink">Người xử lý</span></div>
        <div className="min-w-0 overflow-hidden rounded-card border border-line [&_.rq-line]:px-4!">
          {!payRows.some(r => r.row === 'leader') && <Line label="Leader"><Fixed>{leaderStep?.skipped ? 'Bỏ qua · bạn là Leader của Team' : leaderStep?.people.length ? leaderStep.people.map(p => `${p.name} · ${p.code}`).join(', ') : 'Leader của Team bạn'}</Fixed></Line>}
          {payRows.filter(r => r.row === 'leader').map(rowLine)}
          {payRows.filter(r => r.row !== 'leader' && r.row !== 'cashier').map(rowLine)}
          <Line label="CEO"><Fixed>{ceoStep?.people.map(p => `${p.name} · ${p.code}`).join(', ') || 'CEO'}</Fixed></Line>
          {payRows.filter(r => r.row === 'cashier').map(rowLine)}
          {emptyRows.length > 0 && <small className="block border-t border-danger/15 bg-danger-transparent px-4 py-2 text-xs text-danger">Chọn người cho: {emptyRows.map(r => rowLabel[r.row] ?? r.label).join(', ')}</small>}
        </div>
      </section>}
      {missingTexts.length > 0 && <div className="px-6 pt-4 max-sm:px-4"><Notice>{missingTexts.join(' ')}</Notice></div>}
      {error && <div className="px-6 pt-4 max-sm:px-4"><Notice onClose={() => setError('')}>{error}</Notice></div>}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-6 py-4 max-sm:px-4">
        <Button variant="primary" size="lg" type="submit" icon="upload" busy={busy} disabled={blocked}>{busy ? 'Đang gửi…' : 'Gửi yêu cầu'}</Button>
        <span className="flex flex-wrap items-center gap-1 text-xs text-ink-3" aria-label="Đường duyệt">{route.length > 0 ? route.map((step, i) => <span key={step.step} className="inline-flex items-center gap-1">{i > 0 && <AppIcon name="chevronRight" size={12}/>}<strong className="rounded-md bg-surface-2 px-1.5 py-0.5 font-medium text-ink-2 ring-1 ring-line ring-inset">{STEP_SHORT[step.key] ?? step.label}</strong></span>) : <strong className="rounded-md bg-surface-2 px-1.5 py-0.5 font-medium text-ink-2 ring-1 ring-line ring-inset">Tự duyệt</strong>}</span>
      </div>
    </>}
  </form>
}
