import { useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalFormOptions, ApprovalKind, ApprovalLevel, ApprovalRequestDetail } from '../types'
import { FilePicker } from './FilePicker'
import { MultiPick } from './RequestSettings'
import { KINDS, LEVELS, STEP_SHORT, errorText, money, notifyChanged } from './format'

type Errors = Partial<Record<'category' | 'parent' | 'amount' | 'due_date' | 'level' | 'content' | 'files', string>>

function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** One short form whose fields follow the request kind (ADR-0093, ADR-0100). */
export function RequestForm({ options, initial, onCancel, onCreated }: {
  options: ApprovalFormOptions; initial?: { kind: ApprovalKind; parent?: string } | null; onCancel: () => void; onCreated: (item: ApprovalRequestDetail) => void
}) {
  const startParent = initial?.parent ? options.payable.find(p => p.uuid === initial.parent) : undefined
  const [kind, setKind] = useState<ApprovalKind | null>(initial?.kind ?? null)
  const [category, setCategory] = useState('')
  const [parent, setParent] = useState(startParent?.uuid ?? '')
  const [amount, setAmount] = useState(startParent?.amount ? startParent.amount.toLocaleString('vi-VN') : '')
  const [dueDate, setDueDate] = useState('')
  const [level, setLevel] = useState<ApprovalLevel | null>(null)
  const [content, setContent] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [standIn, setStandIn] = useState('')
  const [handlers, setHandlers] = useState<Record<string, string[]>>({})
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const purchase = kind === 'purchase'
  const payment = kind === 'payment'
  const amountValue = Number(amount.replace(/\D/g, ''))
  const chosenParent = options.payable.find(p => p.uuid === parent)

  function chooseKind(value: ApprovalKind) {
    setKind(value); setCategory(''); setParent(''); setAmount(''); setErrors({}); setError(''); setStandIn(''); setHandlers({})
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
    if (purchase && !category && options.categories.length) next.category = 'Chọn nhóm hàng.'
    if (payment && !(amountValue > 0)) next.amount = 'Nhập số tiền.'
    if (payment && chosenParent?.amount != null && amountValue > chosenParent.amount) next.amount = `Không vượt số đã duyệt (${money(chosenParent.amount)}).`
    if (!dueDate) next.due_date = 'Chọn ngày.'
    if (!level) next.level = 'Chọn mức độ.'
    if (!content.trim()) next.content = 'Ghi nội dung.'
    if (!purchase && !files.length) next.files = 'Cần ít nhất 1 tệp.'
    setErrors(next)
    if (Object.keys(next).length) {
      document.querySelector('.rq-form .err')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    const form = new FormData()
    form.append('kind', kind)
    if (purchase && category) form.append('category', category)  // no item group yet: send nothing, not ""
    if (payment) { if (parent) form.append('parent', parent); form.append('amount', String(amountValue)) }  // ADR-0117: chủ trương optional
    form.append('due_date', dueDate)
    form.append('level', level ?? '')
    form.append('content', content.trim())
    files.forEach(f => form.append('files', f))
    if (payment) form.append('handlers', JSON.stringify(Object.fromEntries(payRows.map(r => [r.row, picked(r)]))))
    else if (steps.length && standIn) form.append('stand_in', standIn)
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

  const route = (kind ? options.routes[kind] ?? [] : []).filter(step => !step.skipped)
  const buyer = options.categories.find(c => c.uuid === category)?.buyer
  const order = (key: string) => (kind ? options.routes[kind] ?? [] : []).findIndex(s => s.key === key)
  // 27/11: each step nobody can decide gets a person picked by the creator (no more "Liên hệ CEO hoặc Admin").
  const steps = [...(kind ? options.missing_steps_by_kind?.[kind] ?? [] : []),
    ...(purchase && (!options.categories.length || (category !== '' && !buyer)) ? options.missing_steps_by_kind?.purchase_no_buyer ?? [] : [])]
    .sort((a, b) => order(a.key) - order(b.key))
  // User 01/12/2026: a Đề nghị thanh toán shows every position of Cài đặt, filled with its holders; the creator may pick
  // other people for this request. The Leader is the creator's Leader (skipped when the creator is one), the CEO is fixed.
  const payRows = options.payment_rows ?? []
  const picked = (r: { row: string; people: { uuid: string }[] }) => handlers[r.row] ?? r.people.map(p => p.uuid)
  const payRoute = options.routes.payment ?? []
  const leaderStep = payRoute.find(s => s.key === 'leader'), ceoStep = payRoute.find(s => s.key === 'ceo')
  const emptyRows = payment ? payRows.filter(r => !r.skipped && !picked(r).length) : []
  const blocked = payment ? emptyRows.length > 0 : steps.length > 0 && !standIn  // ADR-0117: a payment no longer needs a chủ trương
  const people = options.stand_in_people ?? []
  const rowLabel: Record<string, string> = { leader: 'Leader', purchase_head: 'Trưởng bộ phận mua', payment_acc: 'Kế toán thanh toán', general_acc: 'Kế toán tổng hợp', chief: 'Kế toán trưởng', assistant: 'Trợ lý', cashier: 'Thủ quỹ' }
  const rowLine = (r: typeof payRows[number]) => <div key={r.row} className={`rq-line${!r.skipped && !picked(r).length ? ' err' : ''}`}><strong>{rowLabel[r.row] ?? r.label}</strong>
    {r.most > 1
      ? <MultiPick label={`Thêm ${rowLabel[r.row] ?? r.label}`} value={picked(r)} options={people} max={r.most} onChange={v => setHandlers({ ...handlers, [r.row]: v })}/>
      : <select aria-label={rowLabel[r.row] ?? r.label} value={picked(r)[0] ?? ''} onChange={e => setHandlers({ ...handlers, [r.row]: e.target.value ? [e.target.value] : [] })}>
          <option value="">{r.skipped ? '— Bỏ qua (bạn giữ vị trí này) —' : '— Chưa gán —'}</option>
          {people.map(p => <option key={p.uuid} value={p.uuid}>{p.name} · {p.code}</option>)}</select>}</div>
  return <form className="rq-form" onSubmit={submit} noValidate>
    <div className="rq-crumb"><button type="button" className="text-button" onClick={onCancel}><AppIcon name="chevronLeft" size={14}/>Quay lại</button><strong>Tạo yêu cầu mới</strong></div>
    <div className="rq-block">
      <div className="rq-kinds" role="group" aria-label="Loại yêu cầu">
        {KINDS.map(k => <button key={k.value} type="button" className="rq-kind" aria-pressed={kind === k.value} onClick={() => chooseKind(k.value)}>
          <AppIcon name={k.icon} size={20}/><span>{k.label}<small>{k.hint}</small></span></button>)}
      </div>
    </div>
    {kind && !payment && steps.length > 0 && <div className="rq-block rq-standins">
      <label className="rq-field"><span>Người xử lý thay <em>· {steps.map(s => s.label).join(', ')}</em></span>
        <select aria-label="Người xử lý thay" value={standIn} onChange={e => setStandIn(e.target.value)}>
          <option value="">— Chọn người —</option>
          {(options.stand_in_people ?? []).map(p => <option key={p.uuid} value={p.uuid}>{p.code} · {p.name}</option>)}
        </select></label>
    </div>}
    {kind && <>
      {purchase && <div className="rq-block">
        {options.categories.length > 0 && <div className={`rq-field ${errors.category ? 'err' : ''}`}><span>Nhóm hàng</span>
          {options.categories.length
            ? <div className="rq-picks">{options.categories.map(c => <button key={c.uuid} type="button" className="rq-pick" aria-pressed={category === c.uuid} onClick={() => setCategory(c.uuid)}>{c.name}</button>)}</div>
            : null}
          {category && buyer && <small className="rq-muted">Người mua: {buyer.name} · {buyer.code}</small>}
          {errors.category && <small className="rq-msg">{errors.category}</small>}</div>}
        <label className={`rq-field rq-narrow ${errors.due_date ? 'err' : ''}`}><span>Ngày cần hàng</span><input type="date" min={localToday()} value={dueDate} onChange={e => setDueDate(e.target.value)} />{errors.due_date && <small className="rq-msg">{errors.due_date}</small>}</label>
      </div>}
      {payment && <div className="rq-block">
        {options.payable.length > 0 && <label className={`rq-field ${errors.parent ? 'err' : ''}`}><span>Theo chủ trương <em>· không bắt buộc</em></span>
            <select value={parent} onChange={e => chooseParent(e.target.value)}><option value="">Không theo chủ trương</option>
              {options.payable.map(p => <option key={p.uuid} value={p.uuid}>{p.code} · {p.title} · {money(p.amount)}</option>)}</select>
            {errors.parent && <small className="rq-msg">{errors.parent}</small>}</label>}
        <div className="rq-grid2">
          <label className={`rq-field ${errors.amount ? 'err' : ''}`}><span>Số tiền{chosenParent && <em> · không vượt số đã duyệt</em>}</span><input inputMode="numeric" placeholder="0 ₫" value={amount}
            onChange={e => setAmount(e.target.value)} onBlur={() => amountValue && setAmount(amountValue.toLocaleString('vi-VN'))} />{errors.amount && <small className="rq-msg">{errors.amount}</small>}</label>
          <label className={`rq-field ${errors.due_date ? 'err' : ''}`}><span>Ngày cần thanh toán</span><input type="date" min={localToday()} value={dueDate} onChange={e => setDueDate(e.target.value)} />{errors.due_date && <small className="rq-msg">{errors.due_date}</small>}</label>
        </div>
      </div>}
      {!purchase && !payment && <div className="rq-block"><label className={`rq-field rq-narrow ${errors.due_date ? 'err' : ''}`}><span>Ngày cần xử lý</span><input type="date" min={localToday()} value={dueDate} onChange={e => setDueDate(e.target.value)} />{errors.due_date && <small className="rq-msg">{errors.due_date}</small>}</label></div>}
      <div className="rq-block">
        <div className={`rq-field ${errors.level ? 'err' : ''}`}><span>Mức độ</span>
          <div className="rq-picks">{LEVELS.map(l => <button key={l.value} type="button" className={`rq-pick ${l.value}`} aria-pressed={level === l.value} onClick={() => setLevel(l.value)}>{l.label}</button>)}</div>
          {errors.level && <small className="rq-msg">{errors.level}</small>}</div>
        <label className={`rq-field ${errors.content ? 'err' : ''}`}><span>Nội dung</span><textarea rows={4} value={content}
          placeholder={purchase ? 'Cần mua gì, số lượng, quy cách, vì sao' : payment ? 'Thanh toán cho gì' : 'Cần trình gì, vì sao'} onChange={e => setContent(e.target.value)} />{errors.content && <small className="rq-msg">{errors.content}</small>}</label>
      </div>
      <div className="rq-block">
        <div className={`rq-field ${errors.files ? 'err' : ''}`}><span>{purchase ? <>Tệp tham khảo <em>· tuỳ chọn</em></> : payment ? 'Hoá đơn, chứng từ' : 'Bằng chứng'}</span><FilePicker files={files} onChange={setFiles}/>{errors.files && <small className="rq-msg">{errors.files}</small>}</div>
      </div>
      {payment && <section className="rq-block rq-handlers" aria-label="Người xử lý">
      {!payRows.some(r => r.row === 'leader') && <div className="rq-line"><strong>Leader</strong><span className="rq-fixed"><AppIcon name="lock" size={14}/>{leaderStep?.skipped ? 'Bỏ qua · bạn là Leader của Team' : leaderStep?.people.length ? leaderStep.people.map(p => `${p.name} · ${p.code}`).join(', ') : 'Leader của Team bạn'}</span></div>}
      {payRows.filter(r => r.row === 'leader').map(rowLine)}
      {payRows.filter(r => r.row !== 'leader' && r.row !== 'cashier').map(rowLine)}
      <div className="rq-line"><strong>CEO</strong><span className="rq-fixed">{ceoStep?.people.map(p => `${p.name} · ${p.code}`).join(', ') || 'CEO'}</span></div>
      {payRows.filter(r => r.row === 'cashier').map(rowLine)}
      {emptyRows.length > 0 && <small className="rq-msg">Chọn người cho: {emptyRows.map(r => rowLabel[r.row] ?? r.label).join(', ')}</small>}
      </section>}
      {error && <div className="alert alert--error" role="alert">{error}</div>}
      <div className="rq-submit">
        <button className="primary-button" type="submit" disabled={busy || blocked}><AppIcon name="upload" size={16}/>{busy ? 'Đang gửi…' : 'Gửi yêu cầu'}</button>
        <span className="rq-route" aria-label="Đường duyệt">{route.map((step, i) => <span key={step.step}>{i > 0 && <AppIcon name="chevronRight" size={12}/>}<strong>{STEP_SHORT[step.key] ?? step.label}</strong></span>)}</span>
      </div>
    </>}
  </form>
}
