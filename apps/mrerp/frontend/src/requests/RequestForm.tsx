import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { api } from '../api'
import type { ApprovalFormOptions, ApprovalKind, ApprovalRepeat, ApprovalRequestDetail, ApprovalSigner } from '../types'
import { Combobox } from '../ui/combobox'
import { Button, Notice, control, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { FilePicker } from './FilePicker'
import { PaymentForm } from './PaymentForm'
import { RoutePanel } from './RoutePanel'
import { KINDS, errorText, localToday, money, notifyChanged } from './format'
import { isMoneyKind, planRoute } from './route'
import { Field, textarea } from './ui'

type Group = 'money' | 'other'
type Errors = Partial<Record<'due_date' | 'content', string>>
type Props = { options: ApprovalFormOptions; onCancel: () => void; onCreated: (item: ApprovalRequestDetail) => void }

const GROUPS = [['money', 'Chi tiền'], ['other', 'Trình ký, đề xuất']] as const
const PAID = [['no', 'Chưa chi'], ['yes', 'Tôi đã chi, xin trả lại']] as const
const VAT = [['yes', 'Có'], ['no', 'Không']] as const
const REPEAT = [['no', 'Không'], ['month', 'Hằng tháng'], ['year', 'Hằng năm']] as const
const SIGNERS: Record<ApprovalSigner, string> = { director: 'Sếp duyệt', ceo: 'CEO' }
const input = cx(control, 'h-12! [.err_&]:border-danger!')

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return <div className="grid gap-2.5 border-b border-line px-5 py-[18px] max-sm:px-4">{title && <h3 className="text-[13px] font-semibold text-ink">{title}</h3>}{children}</div>
}

/** Two or more exclusive buttons in one track. */
function Switch<T extends string>({ label, value, options, onChange }: { label: string; value: T | null; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return <div role="group" aria-label={label} className="inline-flex max-w-full flex-wrap gap-0.5 justify-self-start rounded-ctl bg-surface-2 p-[3px] ring-1 ring-line ring-inset">
    {options.map(([key, text]) => <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
      className={cx('min-h-8 cursor-pointer rounded-md! px-3.5 text-sm font-medium transition-colors duration-150 focus-visible:shadow-ring focus-visible:outline-none pointer-coarse:min-h-11', value === key ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-2 hover:text-ink')}>{text}</button>)}
  </div>
}

/** Đề nghị thanh toán keeps its own form; every other kind shares one (ADR-0205). */
export function RequestForm({ initial, ...props }: Props & { initial?: { kind: ApprovalKind; parent?: string } | null }) {
  return initial?.kind === 'payment' ? <PaymentForm {...props} parent={initial.parent}/> : <NewRequestForm {...props}/>
}

function NewRequestForm({ options, onCancel, onCreated }: Props) {
  const allowed = KINDS.filter(k => options.creatable ? options.creatable.includes(k.value) : k.value !== 'advance')
  const groups = GROUPS.filter(([g]) => allowed.some(k => k.group === g))
  const [kind, setKind] = useState<ApprovalKind | null>(allowed[0]?.value ?? null)
  const [paid, setPaid] = useState(false)
  const [signer, setSigner] = useState<ApprovalSigner | null>(null)
  const [amount, setAmount] = useState('')
  const [chosenFund, setChosenFund] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [content, setContent] = useState('')
  const [recipient, setRecipient] = useState(options.me.uuid)
  const [beneficiary, setBeneficiary] = useState(options.teams.some(t => t.uuid === options.team_uuid) ? options.team_uuid! : '')
  const [vat, setVat] = useState<'yes' | 'no' | null>(null)
  const [repeat, setRepeat] = useState<'no' | ApprovalRepeat>('no')
  const [files, setFiles] = useState<File[]>([])
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!kind) return <Notice tone="info">Bạn chưa tạo được loại yêu cầu nào.</Notice>

  const buy = isMoneyKind(kind)
  const advance = kind === 'advance'
  const purchase = buy && !advance
  const spent = purchase && paid
  const repeatable = (kind === 'buy_material' || kind === 'buy_other') && !spent
  // The fund a tạm ứng goes to, or the one this creator pays from. undefined: the app or HCNS picks it (ADR-0203).
  const funds = advance ? options.funds ?? [] : options.create_fund_choices?.[kind]
  const fund = funds?.some(f => f.uuid === chosenFund) ? chosenFund : advance && funds?.length === 1 ? funds[0].uuid : ''
  const amountValue = Number(amount.replace(/\D/g, ''))
  const today = localToday()
  const plan = planRoute(options, { kind, amount: amountValue, paid: spent, signer })
  const fileNeed = spent ? 'bill mua' : kind === 'doc_sign' ? 'văn bản cần ký' : ''
  const lacks = [!buy && !signer && 'người duyệt', buy && !(amountValue > 0) && 'số tiền', funds && !fund && 'quỹ', fileNeed && !files.length && fileNeed,
    purchase && !recipient && 'người nhận', purchase && !beneficiary && 'Team thụ hưởng', purchase && !vat && 'VAT'].filter(Boolean)
  const path = plan.steps.filter(s => !s.skip).map(s => s.label).join(', rồi ')

  /** The date means "needed by" or "paid on": one of them never carries over to the other. */
  function choose(nextKind: ApprovalKind, nextPaid = paid) {
    if ((isMoneyKind(nextKind) && nextKind !== 'advance' && nextPaid) !== spent) setDueDate('')
    setKind(nextKind); setPaid(nextPaid); setChosenFund(''); setErrors({}); setError('')
  }
  function chooseGroup(group: Group) {
    if (group === (buy ? 'money' : 'other')) return
    const first = allowed.find(k => k.group === group)
    if (first) choose(first.value)
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!kind || busy || lacks.length || plan.missing.length) return
    const next: Errors = {}
    if (!dueDate) next.due_date = 'Chọn ngày.'
    else if (spent && dueDate > today) next.due_date = 'Ngày đã chi không sau hôm nay.'
    else if (!spent && dueDate < today) next.due_date = 'Chọn từ hôm nay trở đi.'
    if (!content.trim()) next.content = 'Ghi nội dung.'
    setErrors(next)
    if (Object.keys(next).length) {
      document.querySelector('.rq-form .err')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    const form = new FormData()
    form.append('kind', kind)
    if (buy) form.append('amount', String(amountValue))
    if (purchase) {
      form.append('already_paid', String(spent))
      form.append('recipient', recipient)
      form.append('beneficiary', beneficiary)
      form.append('has_vat', String(vat === 'yes'))
    }
    if (repeatable && repeat !== 'no') form.append('repeat', repeat)
    if (!buy && signer) form.append('signer', signer)
    form.append('due_date', dueDate)
    form.append('content', content.trim())
    if (fund) form.append('fund_uuid', fund)
    if (!advance) files.forEach(f => form.append('files', f))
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

  return <div className="grid w-full max-w-[1080px] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
    <form className={cx(surface, 'rq-form min-w-0 overflow-hidden')} onSubmit={submit} noValidate>
      <Section>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-ink">Tạo yêu cầu</h2>
          <Button variant="ghost" size="sm" icon="chevronLeft" onClick={onCancel}>Quay lại</Button>
        </div>
        {groups.length > 1 && <Switch label="Nhóm yêu cầu" value={buy ? 'money' : 'other'} options={groups} onChange={chooseGroup}/>}
        <div role="group" aria-label="Loại yêu cầu" className="grid gap-2 sm:grid-cols-2">
          {allowed.filter(k => (k.group === 'money') === buy).map(k => <button key={k.value} type="button" aria-pressed={kind === k.value} onClick={() => choose(k.value)}
            className={cx('grid cursor-pointer content-start rounded-card! border px-3 py-2.5 text-left transition-[border-color,background] duration-150 focus-visible:shadow-ring focus-visible:outline-none',
              kind === k.value ? 'border-primary bg-primary-transparent ring-1 ring-primary' : 'border-line bg-surface hover:border-line-2')}>
            <strong className="text-sm font-semibold text-ink">{k.label}</strong><span className="text-xs text-ink-3">{k.hint}</span></button>)}
        </div>
      </Section>
      {advance ? null : buy ? <Section title="Đã chi tiền chưa?">
        <Switch label="Đã chi tiền chưa?" value={paid ? 'yes' : 'no'} options={PAID} onChange={v => choose(kind, v === 'yes')}/>
        {paid && <Notice tone="warning">Chỉ dùng khi khẩn cấp. Phải gửi kèm bill mua. Bị từ chối thì bạn tự chịu khoản này.</Notice>}
      </Section> : <Section title="Ai duyệt?">
        <Switch label="Ai duyệt?" value={signer} options={(options.signer_options ?? []).map(s => [s, SIGNERS[s]] as const)} onChange={setSigner}/>
      </Section>}
      <Section>
        <div className="grid gap-3 sm:grid-cols-2">
          {buy && <Field label="Số tiền (₫)"><input className={cx(input, 'text-[22px]! font-semibold! tabular-nums')} inputMode="numeric" placeholder="0" value={amount}
            onChange={e => setAmount(e.target.value)} onBlur={() => amountValue && setAmount(amountValue.toLocaleString('vi-VN'))}/></Field>}
          <Field label={spent ? 'Ngày đã chi' : buy ? 'Ngày cần' : 'Ngày cần xử lý'} error={errors.due_date}>
            <input className={cx(input, 'tabular-nums')} type="date" min={spent ? undefined : today} max={spent ? today : undefined} value={dueDate} onChange={e => setDueDate(e.target.value)}/></Field>
        </div>
        {purchase && <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Người nhận"><Combobox aria-label="Người nhận" wrapperClassName="w-full" className="h-12!" value={recipient}
              groups={[{ label: 'Nhân sự', options: [{ value: options.me.uuid, label: `Bạn (${options.me.name})`, hint: options.me.code, keywords: `${options.me.name} ${options.me.code}` },
                ...options.stand_in_people.map(p => ({ value: p.uuid, label: p.name, hint: p.code, keywords: p.code }))] }]}
              onValueChange={v => v && setRecipient(v)}/></Field>
            <Field label="Team thụ hưởng"><Combobox aria-label="Team thụ hưởng" wrapperClassName="w-full" className="h-12!" value={beneficiary} placeholder="Chọn Team"
              groups={[{ label: 'Team', options: [...options.teams.map(t => ({ value: t.uuid, label: t.name })), { value: 'company', label: 'Toàn công ty' }] }]}
              onValueChange={v => v && setBeneficiary(v)}/></Field>
          </div>
          <Field as="div" label="Có hoá đơn VAT không?"><Switch label="Có hoá đơn VAT không?" value={vat} options={VAT} onChange={setVat}/></Field>
        </>}
        {repeatable && <Field as="div" label="Lặp lại"><Switch label="Lặp lại" value={repeat} options={REPEAT} onChange={setRepeat}/>
          {repeat !== 'no' && <Notice tone="info">Duyệt một lần. 5 ngày trước hạn mỗi kỳ, app tự tạo đơn ở bước chi.</Notice>}</Field>}
        {funds && <Field label={advance ? 'Quỹ nhận' : 'Chi từ quỹ'}><Combobox aria-label={advance ? 'Quỹ nhận' : 'Chi từ quỹ'} wrapperClassName="w-full" className="h-12!" value={fund} disabled={!funds.length}
          placeholder={funds.length ? 'Chọn quỹ' : 'Chưa có quỹ dùng được'}
          groups={[{ label: 'Quỹ', options: funds.map(f => ({ value: f.uuid, label: f.name, hint: f.amount == null ? undefined : `còn ${money(f.amount)}` })) }]}
          onValueChange={setChosenFund}/></Field>}
        {kind === 'buy_other' && !funds && <p className="text-[13px] text-ink-3">HCNS sẽ chọn quỹ khi kiểm tra.</p>}
        <Field label="Nội dung" error={errors.content}><textarea rows={3} className={textarea} value={content}
          placeholder={advance ? 'Cần thêm tiền để làm gì' : buy ? 'Cần gì, dùng cho việc gì' : 'Cần trình gì, vì sao'} onChange={e => setContent(e.target.value)}/></Field>
        {!advance && <Field as="div" label={spent ? 'Bill mua' : kind === 'doc_sign' ? 'Văn bản cần ký' : 'Báo giá, ảnh minh chứng'} hint={fileNeed ? 'bắt buộc' : undefined}><FilePicker files={files} onChange={setFiles}/></Field>}
      </Section>
      <div className="grid gap-2.5 px-5 py-[18px] max-sm:px-4">
        {plan.missing.length > 0 && <Notice>{plan.missing.join(' ')}</Notice>}
        {error && <Notice onClose={() => setError('')}>{error}</Notice>}
        {path && <p className="text-[13px] text-ink-3 lg:hidden">Đơn này sẽ đi: {path}.</p>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant="primary" size="lg" type="submit" busy={busy} disabled={lacks.length > 0 || plan.missing.length > 0} aria-describedby={lacks.length ? 'rq-lacks' : undefined}>{busy ? 'Đang gửi…' : 'Gửi yêu cầu'}</Button>
          {lacks.length > 0 && <span id="rq-lacks" className="text-[13px] text-ink-3">Thiếu {lacks.join(', ')}.</span>}
        </div>
      </div>
    </form>
    <RoutePanel plan={plan}/>
  </div>
}
