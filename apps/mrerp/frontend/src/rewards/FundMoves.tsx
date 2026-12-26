// ADR-0202: the two ways a balance changes by hand, Chuyển tiền and Điều chỉnh. Only Sếp duyệt gets the buttons.
import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { request } from '../api'
import { AppIcon } from '../components/AppIcon'
import { Combobox } from '../ui/combobox'
import { Button, Notice, Select, toast } from '../ui/kit'
import { cx, field } from '../ui/tw'
import { RewardDialog } from './RewardDialog'
import { vnd } from './StarWallets'

type MoveFund = { uuid: string; name: string; amount: number }

const NOTE_MAX = 300
const REWARDS = '/api/v1/rewards/funds/'
const FILE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
const choice = cx(field.select, 'w-full')
const digits = (text: string) => text.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 12)
const grouped = (text: string) => text ? Number(text).toLocaleString('vi-VN') : ''

export const Must = () => <span className="text-danger" aria-hidden="true"> *</span>
export function Money({ label, value, onChange, required, hint }: { label: string; value: string; onChange: (digits: string) => void; required?: boolean; hint?: string }) {
  return <label className={field.label}><span>{label}{required && <Must/>}</span><span className="relative block"><input className={cx(field.input, 'pr-8 tabular-nums')} inputMode="numeric" required={required} placeholder={hint ?? '0'} value={grouped(value)} onChange={e => onChange(digits(e.target.value))}/><span className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-sm text-ink-3">đ</span></span></label>
}

/** What both dialogs share: send once, keep what was typed when the server refuses. */
function MoveDialog({ title, action, ready, url, body, done, onClose, onDone, children }: { title: string; action: string; ready: boolean; url: string; body: () => BodyInit; done: string; onClose: () => void; onDone: () => void; children: ReactNode }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !ready) return
    setBusy(true); setError('')
    try { await request(url, { method: 'POST', body: body() }); toast(done); onDone() }
    catch (e) { setError(e instanceof Error ? e.message : 'Không lưu được.'); setBusy(false) }
  }
  return <RewardDialog title={title} size="sm" busy={busy} onClose={onClose}>
    <form className="grid min-w-0 gap-4" onSubmit={submit}>
      {error && <Notice>{error}</Notice>}
      {children}
      <div className="flex justify-end gap-2"><Button disabled={busy} onClick={onClose}>Hủy</Button><Button type="submit" variant="primary" busy={busy} disabled={busy || !ready}>{action}</Button></div>
    </form>
  </RewardDialog>
}

/** `funds`: the ones in use. `api`: the funds of Đổi thưởng, or those of Yêu cầu. */
export function TransferDialog({ funds, api = REWARDS, onClose, onDone }: { funds: MoveFund[]; api?: string; onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useState(''), [to, setTo] = useState(''), [amount, setAmount] = useState(''), [note, setNote] = useState('')
  const picker = (label: string, value: string, other: string, set: (uuid: string) => void) => <label className={field.label}><span>{label}<Must/></span>
    <Combobox
      required
      aria-label={label}
      placeholder="Chọn quỹ"
      display={value ? (funds.find(f => f.uuid === value)?.name ?? '') : ''}
      wrapperClassName="w-full"
      className={cx(choice, 'pr-8 pl-9')}
      value={value}
      groups={[{
        label: 'Quỹ',
        options: funds.filter(f => f.uuid !== other).map(f => ({ value: f.uuid, label: f.name, hint: `còn ${vnd(f.amount)}` })),
      }]}
      onValueChange={set}
    /></label>
  return <MoveDialog title="Chuyển tiền" action="Chuyển" ready={!!from && !!to && Number(amount) > 0 && !!note.trim()} url={`${api}transfer/`} done="Đã chuyển tiền"
    body={() => JSON.stringify({ from_uuid: from, to_uuid: to, amount: Number(amount), note: note.trim() })} onClose={onClose} onDone={onDone}>
    {picker('Từ quỹ', from, to, setFrom)}
    {picker('Sang quỹ', to, from, setTo)}
    <Money label="Số tiền" required value={amount} onChange={setAmount}/>
    <label className={field.label}><span>Ghi chú<Must/></span><input className={field.input} required maxLength={NOTE_MAX} placeholder="Phân bổ tuần này" value={note} onChange={e => setNote(e.target.value)}/></label>
  </MoveDialog>
}

export function AdjustDialog({ fund, api = REWARDS, onClose, onDone }: { fund: MoveFund; api?: string; onClose: () => void; onDone: () => void }) {
  const [way, setWay] = useState<'up' | 'down'>('up'), [amount, setAmount] = useState(''), [note, setNote] = useState(''), [file, setFile] = useState<File | null>(null), [bad, setBad] = useState('')
  const attach = (f?: File) => {
    if (!f) return
    if (!FILE_TYPES.includes(f.type)) return setBad('Chỉ nhận ảnh PNG, JPG, WebP hoặc PDF.')
    if (f.size > 5 * 1024 * 1024) return setBad('Chứng từ tối đa 5 MB.')
    setFile(f); setBad('')
  }
  return <MoveDialog title={`Điều chỉnh · ${fund.name}`} action="Lưu điều chỉnh" ready={Number(amount) > 0 && !!note.trim() && !!file} url={`${api}${fund.uuid}/adjust/`} done="Đã điều chỉnh quỹ"
    body={() => { const form = new FormData(); form.set('delta', `${way === 'down' ? '-' : ''}${amount}`); form.set('note', note.trim()); form.set('file', file!); return form }} onClose={onClose} onDone={onDone}>
    <p className="m-0 text-[13px] text-ink-3 tabular-nums">Đang còn {vnd(fund.amount)}</p>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className={field.label}>Tăng hay giảm<Select wrapperClassName="w-full" className={choice} value={way} onChange={e => setWay(e.target.value as 'up' | 'down')}><option value="up">Tăng thêm</option><option value="down">Giảm bớt</option></Select></label>
      <Money label="Số tiền" required value={amount} onChange={setAmount}/>
    </div>
    <label className={field.label}><span>Lý do<Must/></span><input className={field.input} required maxLength={NOTE_MAX} placeholder="Ví dụ: lệch sau khi đối soát" value={note} onChange={e => setNote(e.target.value)}/></label>
    <div className={field.label}><span>Chứng từ<Must/></span>
      <label className="relative flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 rounded-ctl border border-dashed border-line-2 bg-surface-2 px-3 py-2 text-[13px] font-normal text-ink-2 focus-within:shadow-ring hover:bg-surface">
        <input type="file" className="sr-only" aria-label="Chứng từ" accept={FILE_TYPES.join(',')} onChange={e => { attach(e.target.files?.[0]); e.target.value = '' }}/>
        <AppIcon name={file ? 'paperclip' : 'upload'} size={16}/><span className="min-w-0 truncate">{file ? file.name : 'Thêm ảnh hoặc PDF, tối đa 5 MB'}</span></label>
      {bad && <small role="alert" className="text-xs font-normal text-danger">{bad}</small>}
    </div>
  </MoveDialog>
}
