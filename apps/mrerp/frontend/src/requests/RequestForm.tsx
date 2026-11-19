import { useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalFormOptions, ApprovalGroup, ApprovalKind, ApprovalLevel, ApprovalRequestDetail } from '../types'
import { FilePicker } from './FilePicker'
import { GROUPS, KINDS, LEVELS, errorText, notifyChanged } from './format'

const SHORT = ['Leader', 'Thủ quỹ', 'CEO', 'Kế toán trưởng']

type Errors = Partial<Record<'group' | 'resource_type' | 'quantity' | 'amount' | 'due_date' | 'level' | 'content' | 'files', string>>

function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** One short form whose fields follow the request kind (ADR-0093). */
export function RequestForm({ options, onCancel, onCreated }: { options: ApprovalFormOptions; onCancel: () => void; onCreated: (item: ApprovalRequestDetail) => void }) {
  const [kind, setKind] = useState<ApprovalKind | null>(null)
  const [group, setGroup] = useState<ApprovalGroup | null>(null)
  const [resource, setResource] = useState('')
  const [quantity, setQuantity] = useState('')
  const [amount, setAmount] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [level, setLevel] = useState<ApprovalLevel | null>(null)
  const [content, setContent] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const money = kind === 'payment_request' || kind === 'payment_approval'
  const paid = kind === 'payment_approval'
  const amountValue = Number(amount.replace(/\D/g, ''))

  function chooseKind(value: ApprovalKind) {
    setKind(value); setGroup(null); setResource(''); setErrors({}); setError('')
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!kind) return
    const next: Errors = {}
    if (money && !group) next.group = 'Chọn nhóm.'
    if (money && group === 'resource' && !resource) next.resource_type = 'Chọn loại tài nguyên.'
    if (money && group === 'resource' && !(Number(quantity) > 0)) next.quantity = 'Nhập số lượng.'
    if (money && !(amountValue > 0)) next.amount = 'Nhập số tiền.'
    if (!paid && !dueDate) next.due_date = 'Chọn ngày.'
    if (!paid && !level) next.level = 'Chọn mức độ.'
    if (!paid && !content.trim()) next.content = 'Ghi nội dung.'
    if (!files.length) next.files = 'Cần ít nhất 1 tệp.'
    setErrors(next)
    if (Object.keys(next).length) {
      document.querySelector('.rq-form .err')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    const form = new FormData()
    form.append('kind', kind)
    if (money && group) form.append('group', group)
    if (money && group === 'resource') { form.append('resource_type', resource); form.append('quantity', quantity) }
    if (money) form.append('amount', String(amountValue))
    if (!paid) { form.append('due_date', dueDate); form.append('level', level ?? '') }
    form.append('content', content.trim())
    files.forEach(f => form.append('files', f))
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

  const route = options.route.filter(step => !step.skipped)
  const chosen = options.resource_types.find(r => r.code === resource)
  return <form className="rq-form" onSubmit={submit} noValidate>
    <div className="rq-crumb"><button type="button" className="text-button" onClick={onCancel}><AppIcon name="chevronLeft" size={14}/>Quay lại</button><strong>Tạo yêu cầu mới</strong></div>
    {options.missing.length > 0 && <div className="alert alert--error" role="alert">{options.missing.join(' ')}</div>}
    <div className="rq-block">
      <div className="rq-kinds" role="group" aria-label="Loại yêu cầu">
        {KINDS.map(k => <button key={k.value} type="button" className="rq-kind" aria-pressed={kind === k.value} onClick={() => chooseKind(k.value)}><AppIcon name={k.icon} size={20}/>{k.label}</button>)}
      </div>
    </div>
    {kind && <>
      {money && <div className="rq-block">
        <div className={`rq-field ${errors.group ? 'err' : ''}`}><span>Nhóm</span>
          <div className="rq-picks">{GROUPS.map(g => <button key={g.value} type="button" className="rq-pick" aria-pressed={group === g.value} onClick={() => { setGroup(g.value); if (g.value !== 'resource') setResource('') }}>{g.label}</button>)}</div>
          {errors.group && <small className="rq-msg">{errors.group}</small>}</div>
        {group === 'resource' && <>
          <div className={`rq-field ${errors.resource_type ? 'err' : ''}`}><span>Loại tài nguyên</span>
            <div className="rq-picks">{options.resource_types.map(r => <button key={r.code} type="button" className="rq-pick" aria-pressed={resource === r.code} onClick={() => setResource(r.code)}>{r.name}</button>)}</div>
            {errors.resource_type && <small className="rq-msg">{errors.resource_type}</small>}</div>
          <div className="rq-grid3">
            <label className={`rq-field ${errors.quantity ? 'err' : ''}`}><span>Số lượng</span><input type="number" min={1} inputMode="numeric" value={quantity} onChange={e => setQuantity(e.target.value)} />{errors.quantity && <small className="rq-msg">{errors.quantity}</small>}</label>
            {chosen && <div className="rq-stock"><AppIcon name="plug" size={16}/><span>Kho {chosen.name} của Team {options.team_name ?? ''}: <strong>chưa kết nối ASSETCONTROL</strong></span></div>}
          </div>
        </>}
        <div className="rq-grid2">
          <label className={`rq-field ${errors.amount ? 'err' : ''}`}><span>Số tiền</span><input inputMode="numeric" placeholder="0 ₫" value={amount}
            onChange={e => setAmount(e.target.value)} onBlur={() => amountValue && setAmount(amountValue.toLocaleString('vi-VN'))} />{errors.amount && <small className="rq-msg">{errors.amount}</small>}</label>
          {!paid && <label className={`rq-field ${errors.due_date ? 'err' : ''}`}><span>Ngày cần thanh toán</span><input type="date" min={localToday()} value={dueDate} onChange={e => setDueDate(e.target.value)} />{errors.due_date && <small className="rq-msg">{errors.due_date}</small>}</label>}
        </div>
      </div>}
      {!money && <div className="rq-block"><label className={`rq-field rq-narrow ${errors.due_date ? 'err' : ''}`}><span>Ngày cần xử lý</span><input type="date" min={localToday()} value={dueDate} onChange={e => setDueDate(e.target.value)} />{errors.due_date && <small className="rq-msg">{errors.due_date}</small>}</label></div>}
      {!paid && <div className="rq-block">
        <div className={`rq-field ${errors.level ? 'err' : ''}`}><span>Mức độ</span>
          <div className="rq-picks">{LEVELS.map(l => <button key={l.value} type="button" className={`rq-pick ${l.value}`} aria-pressed={level === l.value} onClick={() => setLevel(l.value)}>{l.label}</button>)}</div>
          {errors.level && <small className="rq-msg">{errors.level}</small>}</div>
        <label className={`rq-field ${errors.content ? 'err' : ''}`}><span>Nội dung</span><textarea rows={4} value={content} placeholder={kind === 'payment_request' ? 'Mua gì, cho việc gì' : 'Cần trình gì, vì sao'} onChange={e => setContent(e.target.value)} />{errors.content && <small className="rq-msg">{errors.content}</small>}</label>
      </div>}
      <div className="rq-block">
        <div className={`rq-field ${errors.files ? 'err' : ''}`}><span>{paid ? 'Hoá đơn, chứng từ đã chi' : 'Bằng chứng'}</span><FilePicker files={files} onChange={setFiles}/>{errors.files && <small className="rq-msg">{errors.files}</small>}</div>
        {paid && <label className="rq-field"><span>Ghi chú <em>· tuỳ chọn</em></span><input value={content} placeholder="Một dòng, nếu cần" onChange={e => setContent(e.target.value)} /></label>}
      </div>
      {error && <div className="alert alert--error" role="alert">{error}</div>}
      <div className="rq-submit">
        <button className="primary-button" type="submit" disabled={busy || options.missing.length > 0}><AppIcon name="upload" size={16}/>{busy ? 'Đang gửi…' : 'Gửi yêu cầu'}</button>
        <span className="rq-route" aria-label="Đường duyệt">{route.map((step, i) => <span key={step.step}>{i > 0 && <AppIcon name="chevronRight" size={12}/>}<strong>{SHORT[step.step]}</strong></span>)}</span>
      </div>
    </>}
  </form>
}
