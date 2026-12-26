import { useEffect, useRef, useState } from 'react'
import type { ClipboardEvent, FormEvent } from 'react'
import { Combobox } from '../ui/combobox'
import { cx, field } from '../ui/tw'
import { Badge, Button, EmptyState } from '../ui/kit'
import { GiftEffect } from './GiftEffect'
import { GiftPic, giftOf, starGifts } from './star-gifts'

// ADR-0159: one star wallet (opening stars, monthly stars, giving moves stars); ADR-0151 bills paid by the payment accountant.
export type GiftRecord = { uuid: string; amount: number; message: string; month: string; created_at: string; sender: string; sender_name: string; recipient: string; recipient_name: string }
export type OneWallet = { balance: number; held: number; vnd: number; monthly: number; opening: number; next_on: string; given_this_month: number }
export type Wallet = {
  wallet?: OneWallet
  receive: { balance: number; held: number; vnd: number }
  /** The gift this person saves stars for. */
  wish?: string | null
  give: { month: string; monthly: number; used: number; remaining: number }
  vnd_per_star: number
  can_pay: boolean
  sees_payments: boolean; sees_funds?: boolean; manages_funds?: boolean
  sent: GiftRecord[]
  received: Omit<GiftRecord, 'sender' | 'sender_name'>[]
}
export type Redemption = {
  uuid: string; employee: string; employee_name: string; gift_title: string; cost: number; status: string; status_label: string; note: string; created_at: string
  bill_submitted_at?: string | null; paid_at?: string | null; pay_note?: string
  bank_name?: string; bank_account?: string; beneficiary?: string; bill_amount_vnd?: number | null; has_bill?: boolean; bill_name?: string; has_qr?: boolean; qr_name?: string
}
export type Person = { uuid: string; employee_code: string; display_name: string; team_name: string | null }
export type StarSettings = { monthly_give: number; vnd_per_star: number; opening_stars?: number }
export type WalletRow = Person & { balance: number; given: number }

export const emptyWallet: Wallet = { receive: { balance: 0, held: 0, vnd: 0 }, give: { month: '', monthly: 0, used: 0, remaining: 0 }, vnd_per_star: 1000, can_pay: false, sees_payments: false, sent: [], received: [] }
export const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`
/** The one wallet; older servers answer with the two-wallet names. */
export const walletOf = (w: Wallet): OneWallet => w.wallet ?? { balance: w.receive.balance, held: w.receive.held, vnd: w.receive.vnd, monthly: w.give.monthly, opening: 0, next_on: '', given_this_month: w.give.used }
/** "01/01" from "2027-01-01". */
export const dayMonth = (iso: string) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : ''
const n = (v: number) => v.toLocaleString('vi-VN')
const when = (iso: string) => new Date(iso).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const fileUrl = (r: Redemption, kind: 'bill' | 'qr') => `/api/v1/rewards/redemptions/${r.uuid}/file/?kind=${kind}`
export const statusTone: Record<string, string> = { pending: 'probation', approved: 'paused', bill_submitted: 'paused', paid: 'active', fulfilled: 'active', rejected: 'terminated', cancelled: 'neutral' }
const Star = ({ size = 14 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()

/** "Tặng sao": pick a person, a gift or any number of stars (never more than my balance), a short message; the gift then plays. */
export type ShowAs = { as: 'name' | 'nick' | 'anon'; nick: string; reason: string }
export const REASONS = ['Hỗ trợ nhiệt tình', 'Chốt đơn lớn', 'Cứu deadline', 'Ý tưởng hay', 'Tận tâm với khách']
const KEPT = 'mrerp-give-as', kept = (): Pick<ShowAs, 'as' | 'nick'> => { try { const v = JSON.parse(localStorage.getItem(KEPT) ?? '{}'); return { as: ['nick', 'anon'].includes(v.as) ? v.as : 'name', nick: String(v.nick ?? '').slice(0, 30) } } catch { return { as: 'name', nick: '' } } }
export const shownName = (show: Pick<ShowAs, 'as' | 'nick'>, mine: string) => show.as === 'anon' ? 'Ẩn danh' : show.as === 'nick' ? show.nick.trim() : mine

export function GivePanel({ wallet, people, busy, myName, preset, onGive }: { wallet: Wallet; people: Person[]; busy: boolean; myName: string; /** opened from a post or a wall: this person is chosen already */ preset?: string; onGive: (to: Person, amount: number, message: string, show: ShowAs) => Promise<boolean> }) {
  const [show, setShow] = useState(kept), [reason, setReason] = useState('')
  useEffect(() => { try { localStorage.setItem(KEPT, JSON.stringify(show)) } catch { /* private mode */ } }, [show])
  const [picked, setTo] = useState<Person | null | undefined>(undefined), to = picked === undefined ? people.find(p => p.uuid === preset || p.employee_code === preset) ?? null : picked
  const [amount, setAmount] = useState('1'), [message, setMessage] = useState('')
  const [sent, setSent] = useState<{ amount: number; name: string; note: string; by: string } | null>(null)
  const as = shownName(show, myName), named = show.as !== 'nick' || show.nick.trim().length > 0
  const search = useRef<HTMLInputElement>(null)
  const mine = walletOf(wallet)
  const top = mine.balance, stars = Number(amount) || 0
  return <section className="grid gap-4">
    <h3>Tặng sao</h3>
    {sent && <GiftEffect amount={sent.amount} title={`Đã tặng ${giftOf(sent.amount).name} cho ${sent.name}`} note={sent.note} by={`Hiện tên: ${sent.by}`} onDone={() => setSent(null)}/>}
    <div className="flex items-center justify-between gap-3 rounded-ctl border border-line bg-surface-2 px-3.5 py-2.5 text-[13px]">
      <span className="text-ink-2">Ví sao của bạn</span>
      <span className="font-semibold text-ink tabular-nums">còn {n(mine.balance)} sao</span>
    </div>
    {mine.balance < 1 ? <EmptyState icon="star" title="Ví đã hết sao" description={mine.next_on ? `Ngày ${dayMonth(mine.next_on)} được cộng ${n(mine.monthly)} sao.` : 'Sang tháng mới được cộng thêm sao.'}/> : <form className="grid gap-4" onSubmit={async (e: FormEvent) => {
      e.preventDefault(); if (!to || stars < 1 || stars > top || !named) return
      if (await onGive(to, stars, message.trim(), { ...show, reason })) { setSent({ amount: stars, name: to.display_name, note: message.trim(), by: as }); setTo(null); setMessage(''); setAmount('1'); setReason(''); requestAnimationFrame(() => search.current?.focus()) }
    }}>
      <label className={field.label}>
        <span>Tặng cho</span>
        <Combobox
          ref={search}
          dataDialogFocus
          aria-label="Tìm người nhận"
          placeholder="Tìm tên, mã nhân sự hoặc Team"
          display={to?.display_name ?? ''}
          className={cx(field.input, 'pr-8 pl-9')}
          value={to?.uuid ?? ''}
          groups={[{
            label: 'Nhân sự',
            options: people.map(p => ({
              value: p.uuid,
              label: p.display_name,
              hint: p.team_name ?? p.employee_code,
              keywords: `${p.employee_code} ${p.team_name ?? ''}`,
            })),
          }]}
          onValueChange={id => setTo(people.find(p => p.uuid === id) ?? null)}
        />
      </label>
      <div className="grid gap-1.5">
        <span className="text-[13px] font-medium text-ink">Chọn quà</span>
        <div className={cx('grid gap-2 max-sm:gap-1.5', starGifts.length <= 5 ? 'grid-cols-5' : 'grid-cols-[repeat(auto-fill,minmax(86px,1fr))]')} role="radiogroup" aria-label="Chọn quà">
          {starGifts.map(g => <button key={g.id} type="button" role="radio" aria-checked={stars > 0 && giftOf(stars) === g} aria-label={`${g.name}, ${g.stars} sao`} disabled={g.stars > top}
            className={cx('gift-pick grid cursor-pointer content-start justify-items-center gap-1 rounded-xl! border px-1 pt-3 pb-2.5 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-40', stars > 0 && giftOf(stars) === g ? 'border-warning bg-warning-transparent' : 'border-line bg-surface hover:border-line-2 hover:bg-surface-2')}
            onClick={() => setAmount(String(g.stars))}><GiftPic gift={g} size={52}/><span className="mt-1 text-[13px] leading-tight font-semibold text-ink max-sm:text-xs">{g.name}</span>
            <span className="inline-flex items-center gap-1 text-[12.5px] text-ink-2 tabular-nums"><span className="flex text-warning"><Star size={12}/></span>{g.stars}</span></button>)}
        </div>
      </div>
      <label className={field.label}>Số sao
        <span className="flex items-center gap-3"><input className={cx(field.input, 'w-36! shrink-0 text-[15px] font-semibold tabular-nums')} inputMode="numeric" pattern="[0-9]+" maxLength={6} required value={amount} aria-invalid={stars > top || undefined} onFocus={e => e.target.select()} onChange={e => setAmount(e.target.value.replace(/\D/g, '').replace(/^0+/, ''))}/>
          <span className={cx('text-[13px] font-normal tabular-nums', stars > top ? 'text-danger' : 'text-ink-3')} role={stars > top ? 'alert' : undefined}>{stars > top ? `Ví chỉ còn ${n(top)} sao` : stars > 0 ? `≈ ${vnd(stars * wallet.vnd_per_star)}` : ''}</span></span>
      </label>
      <div className="grid gap-1.5">
        <span className="text-[13px] font-medium text-ink">Vì điều gì</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Vì điều gì">{REASONS.map(r => <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(reason === r ? '' : r)}
          className={cx('h-8 cursor-pointer rounded-full! border px-3 text-[13px] font-medium transition-colors', reason === r ? 'border-warning bg-warning-transparent text-ink' : 'border-line bg-surface text-ink-2 hover:border-line-2 hover:bg-surface-2')}>{r}</button>)}</div>
      </div>
      <label className={field.label}>Lời nhắn<textarea className={cx(field.textarea, 'min-h-16')} maxLength={500} rows={2} placeholder="Cảm ơn vì…" value={message} onChange={e => setMessage(e.target.value)}/></label>
      <div className="grid gap-1.5">
        <span className="text-[13px] font-medium text-ink">Mọi người thấy bạn là</span>
        <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Mọi người thấy bạn là">
          {([['name', 'Tên thật'], ['nick', 'Biệt danh'], ['anon', 'Ẩn danh']] as const).map(([k, label]) => <button key={k} type="button" role="radio" aria-checked={show.as === k} onClick={() => setShow({ ...show, as: k })}
            className={cx('h-9 cursor-pointer rounded-ctl! border px-3.5 text-[13px] font-semibold transition-colors', show.as === k ? 'border-primary bg-primary text-[var(--on-primary,#fff)]' : 'border-line-2 bg-surface text-ink-2 hover:bg-surface-2')}>{label}</button>)}
          {show.as === 'nick' && <input aria-label="Biệt danh" className={cx(field.input, 'h-9! w-48! max-sm:w-full!')} maxLength={30} required placeholder="Biệt danh của bạn" value={show.nick} onChange={e => setShow({ ...show, nick: e.target.value })}/>}
        </div>
        <span className="text-[13px] text-ink-3">Hiện trên màn hình mọi người: <b className="font-semibold text-ink">{as || '…'}</b> tặng {to?.display_name ?? '…'}</span>
      </div>
      <div><Button type="submit" variant="primary" icon="star" busy={busy} disabled={busy || !to || stars < 1 || stars > top || !named}>Tặng {stars > 0 ? `${giftOf(stars).name} · ${n(stars)} sao` : 'quà'}{to ? ` cho ${to.display_name}` : ''}</Button></div>
    </form>}
    {wallet.sent.length > 0 && <div className="grid gap-1.5">
      <h4 className="text-[13px] font-semibold text-ink-2">Đã tặng gần đây</h4>
      <ul className="overflow-hidden rounded-ctl border border-line">{wallet.sent.slice(0, 6).map(g => <li key={g.uuid} className="flex items-center justify-between gap-3 border-b border-line px-3 py-2 text-[13px] last:border-b-0">
        <span className="flex min-w-0 items-center gap-2"><GiftPic gift={giftOf(g.amount)} size={26} className="shrink-0"/><span className="min-w-0 truncate text-ink">{g.recipient_name}{g.message ? <span className="text-ink-3"> · {g.message}</span> : null}</span></span><span className="shrink-0 text-ink-3 tabular-nums">{g.amount} sao · {when(g.created_at)}</span></li>)}</ul>
    </div>}
  </section>
}

/** Image from the clipboard (Ctrl+V), as in the post composer. */
function pastedImage(e: ClipboardEvent): File | null {
  const item = Array.from(e.clipboardData?.items ?? []).find(i => i.kind === 'file' && i.type.startsWith('image/'))
  const file = item?.getAsFile()
  if (!file) return null
  const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg')
  return new File([file], `bill-dan-${Date.now()}.${ext}`, { type: file.type })
}

function FilePick({ label, file, hint, required, onFile }: { label: string; file: File | null; hint: string; required?: boolean; onFile: (f: File | null) => void }) {
  const [preview, setPreview] = useState('')
  useEffect(() => { if (!file || !file.type.startsWith('image/')) { setPreview(''); return } const url = URL.createObjectURL(file); setPreview(url); return () => URL.revokeObjectURL(url) }, [file])
  return <div className="grid gap-1.5">
    <span className="text-[13px] font-medium text-ink">{label}</span>
    <label className={cx('flex cursor-pointer items-center gap-3 rounded-ctl border border-dashed px-3 py-2.5 text-[13px] hover:bg-surface-2', file ? 'border-primary/50' : 'border-line-2')}>
      {preview ? <img src={preview} alt="" className="size-12 rounded-md object-cover"/> : <span className="grid size-12 place-items-center rounded-md bg-surface-2 text-ink-3">+</span>}
      <span className="grid min-w-0"><span className="truncate text-ink">{file ? file.name : 'Chọn ảnh'}</span><small className="text-xs text-ink-3">{hint}</small></span>
      <input type="file" accept="image/*,application/pdf" className="sr-only" required={required && !file} onChange={e => onFile(e.target.files?.[0] ?? null)}/>
    </label>
  </div>
}

/** Bill form: the photo (pick or Ctrl+V), the amount on the bill, bank details, optional QR. */
export function BillForm({ row, vndPerStar, last, busy, onSubmit }: { row: Redemption; vndPerStar: number; last?: Redemption; busy: boolean; onSubmit: (form: FormData) => Promise<boolean> }) {
  const [bill, setBill] = useState<File | null>(null), [qr, setQr] = useState<File | null>(null)
  const [data, setData] = useState({
    bill_amount_vnd: String(row.bill_amount_vnd ?? row.cost * vndPerStar),
    bank_name: row.bank_name || last?.bank_name || '', bank_account: row.bank_account || last?.bank_account || '', beneficiary: row.beneficiary || last?.beneficiary || '',
  })
  const set = (k: keyof typeof data) => (e: { target: { value: string } }) => setData({ ...data, [k]: e.target.value })
  return <form className="grid gap-3 rounded-card border border-line bg-surface-2 p-4" onPaste={e => { const f = pastedImage(e); if (f) { e.preventDefault(); if (!bill) setBill(f); else setQr(f) } }} onSubmit={async e => {
    e.preventDefault()
    const form = new FormData()
    for (const [k, v] of Object.entries(data)) form.append(k, v.trim())
    if (bill) form.append('bill', bill)
    if (qr) form.append('qr', qr)
    await onSubmit(form)
  }}>
    <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
      <FilePick label="Ảnh bill" file={bill} required={!row.has_bill} hint={row.has_bill && !bill ? 'Đã có bill; chọn để thay' : 'Chọn hoặc dán (Ctrl+V)'} onFile={setBill}/>
      <FilePick label="QR chuyển khoản (không bắt buộc)" file={qr} hint={row.has_qr && !qr ? 'Đã có QR; chọn để thay' : 'Chọn hoặc dán sau ảnh bill'} onFile={setQr}/>
    </div>
    <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
      <label className={field.label}>Số tiền trên bill (đ)<input className={cx(field.input, 'tabular-nums')} required inputMode="numeric" pattern="[0-9]+" value={data.bill_amount_vnd} onChange={e => setData({ ...data, bill_amount_vnd: e.target.value.replace(/\D/g, '') })}/>
        <span className={field.hint}>Quà {n(row.cost)} sao ≈ {vnd(row.cost * vndPerStar)}</span></label>
      <label className={field.label}>Ngân hàng<input className={field.input} required maxLength={120} placeholder="Vietcombank" value={data.bank_name} onChange={set('bank_name')}/></label>
      <label className={field.label}>Số tài khoản<input className={cx(field.input, 'tabular-nums')} required maxLength={40} value={data.bank_account} onChange={set('bank_account')}/></label>
      <label className={field.label}>Người thụ hưởng<input className={field.input} required maxLength={120} value={data.beneficiary} onChange={set('beneficiary')}/></label>
    </div>
    <div><Button type="submit" variant="primary" icon="upload" busy={busy} disabled={busy}>{row.status === 'bill_submitted' ? 'Gửi lại bill' : 'Gửi bill cho Kế toán'}</Button></div>
  </form>
}

/** One redemption, as the employee or the accountant sees it. */
export function RedemptionCard({ row, me, wallet, last, busy, showName, onBill, onDecide }: {
  row: Redemption; me: string; wallet: Wallet; last?: Redemption; busy: boolean; showName: boolean
  onBill: (row: Redemption, form: FormData) => Promise<boolean>; onDecide: (row: Redemption, action: string, note: string) => Promise<boolean>
}) {
  const [note, setNote] = useState(''), [billOpen, setBillOpen] = useState(row.status === 'pending' && row.employee === me)
  const own = row.employee === me
  const open = ['pending', 'approved', 'bill_submitted'].includes(row.status)
  const amount = row.bill_amount_vnd ?? row.cost * wallet.vnd_per_star
  return <article className="redemption-item grid gap-3 rounded-card border border-line p-4">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <span className="grid"><h4 className="text-[15px] font-semibold text-ink">{row.gift_title} · {n(row.cost)} sao</h4>
        <small className="text-xs text-ink-3 tabular-nums">{showName ? `${row.employee_name} · ` : ''}{new Date(row.created_at).toLocaleDateString('vi-VN')}{row.paid_at ? ` · chuyển ${new Date(row.paid_at).toLocaleDateString('vi-VN')}` : ''}</small></span>
      <Badge tone={statusTone[row.status] ?? 'neutral'}>{row.status_label}</Badge>
    </header>
    {row.has_bill && <div className="grid grid-cols-[auto_1fr] gap-4 max-sm:grid-cols-1">
      <a href={fileUrl(row, 'bill')} target="_blank" rel="noreferrer" className="block w-28 overflow-hidden rounded-ctl border border-line bg-surface-2 max-sm:w-full" title="Mở ảnh bill">
        {/\.pdf$/i.test(row.bill_name ?? '') ? <span className="grid h-28 place-items-center text-xs text-ink-3">Bill PDF</span> : <img src={fileUrl(row, 'bill')} alt={`Bill ${row.gift_title}`} className="block h-28 w-full object-cover"/>}
      </a>
      <dl className="grid content-start gap-1 text-[13px]">
        <div className="flex gap-2"><dt className="w-28 shrink-0 text-ink-3">Số tiền</dt><dd className="font-semibold text-ink tabular-nums">{vnd(Number(amount))}</dd></div>
        <div className="flex gap-2"><dt className="w-28 shrink-0 text-ink-3">Ngân hàng</dt><dd className="text-ink">{row.bank_name}</dd></div>
        <div className="flex gap-2"><dt className="w-28 shrink-0 text-ink-3">Số tài khoản</dt><dd className="flex items-center gap-2 text-ink tabular-nums">{row.bank_account}<Button size="xs" variant="ghost" onClick={() => void navigator.clipboard?.writeText(row.bank_account ?? '')}>Chép</Button></dd></div>
        <div className="flex gap-2"><dt className="w-28 shrink-0 text-ink-3">Người nhận</dt><dd className="text-ink">{row.beneficiary}</dd></div>
        {row.has_qr && <div className="flex gap-2"><dt className="w-28 shrink-0 text-ink-3">QR</dt><dd><a className="text-primary underline" href={fileUrl(row, 'qr')} target="_blank" rel="noreferrer">Mở QR</a></dd></div>}
      </dl>
    </div>}
    {row.note && <p className="rounded-ctl bg-surface-2 px-3 py-2 text-[13px] text-ink-2">Lý do: {row.note}</p>}
    {row.pay_note && <p className="rounded-ctl bg-success-transparent px-3 py-2 text-[13px] text-ink-2">Kế toán: {row.pay_note}</p>}
    {own && open && <>
      {billOpen ? <BillForm row={row} vndPerStar={wallet.vnd_per_star} last={last} busy={busy} onSubmit={async form => { const ok = await onBill(row, form); if (ok) setBillOpen(false); return ok }}/>
        : <div><Button size="sm" icon="upload" onClick={() => setBillOpen(true)}>{row.has_bill ? 'Sửa / gửi lại bill' : 'Gửi bill'}</Button></div>}
    </>}
    {open && (own || (wallet.can_pay && row.status === 'bill_submitted')) && <div className="grid gap-2 border-t border-line pt-3">
      <label className={field.label}>{own ? 'Lý do hủy' : 'Ghi chú (bắt buộc khi từ chối)'}<input className={field.input} maxLength={500} value={note} onChange={e => setNote(e.target.value)} placeholder={own ? '' : 'VD: CK lúc 10h, mã GD…'}/></label>
      <div className="store-actions flex flex-wrap gap-2">
        {!own && wallet.can_pay && row.status === 'bill_submitted' && <><Button size="sm" variant="primary" icon="check" disabled={busy} onClick={() => void onDecide(row, 'pay', note)}>Đã chuyển tiền</Button>
          <Button size="sm" disabled={busy || !note.trim()} onClick={() => void onDecide(row, 'reject', note)}>Từ chối & hoàn sao</Button></>}
        {own && <Button size="sm" variant="danger-soft" disabled={busy || !note.trim()} onClick={() => void onDecide(row, 'cancel', note)}>Hủy & hoàn sao</Button>}
      </div>
    </div>}
  </article>
}

/** Kế toán: bills to pay first, then the rest. */
export function PaymentsPanel({ rows, me, wallet, busy, onBill, onDecide }: { rows: Redemption[]; me: string; wallet: Wallet; busy: boolean; onBill: (row: Redemption, form: FormData) => Promise<boolean>; onDecide: (row: Redemption, action: string, note: string) => Promise<boolean> }) {
  const [filter, setFilter] = useState<'wait' | 'paid' | 'all'>('wait')
  const shown = rows.filter(r => filter === 'all' || (filter === 'wait' ? r.status === 'bill_submitted' : r.status === 'paid'))
  const total = rows.filter(r => r.status === 'bill_submitted').reduce((s, r) => s + Number(r.bill_amount_vnd ?? 0), 0)
  const chip = (id: typeof filter, label: string) => <button type="button" aria-pressed={filter === id} onClick={() => setFilter(id)} className={cx('h-8 cursor-pointer rounded-ctl! px-3 text-[13px] font-medium', filter === id ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-2 hover:text-ink')}>{label}</button>
  return <section className="grid gap-3">
    <h3>Chuyển tiền đổi quà</h3>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="inline-flex rounded-ctl border border-line bg-surface-2 p-0.5">{chip('wait', `Chờ chuyển (${rows.filter(r => r.status === 'bill_submitted').length})`)}{chip('paid', 'Đã chuyển')}{chip('all', 'Tất cả')}</div>
      {filter === 'wait' && <span className="text-[13px] text-ink-2">Tổng cần chuyển <b className="text-ink tabular-nums">{vnd(total)}</b></span>}
    </div>
    {!wallet.can_pay && <p className="text-xs text-ink-3">Chỉ Kế toán thanh toán bấm được.</p>}
    {!shown.length && <EmptyState icon="receipt" title={filter === 'wait' ? 'Không có bill chờ chuyển tiền.' : 'Chưa có đơn.'}/>}
    {shown.map(r => <RedemptionCard key={r.uuid} row={r} me={me} wallet={wallet} busy={busy} showName onBill={onBill} onDecide={onDecide}/>)}
  </section>
}

/** HR/CEO: opening stars, monthly stars, per-gift cap, star value; every wallet. */
export function StarSettingsPanel({ settings, wallets, busy, onSave, onAdjust }: { settings: StarSettings; wallets: WalletRow[]; busy: boolean; onSave: (s: StarSettings) => Promise<boolean>; onAdjust: (who: WalletRow, amount: number, reason: string) => Promise<boolean> }) {
  const [form, setForm] = useState(settings), [query, setQuery] = useState(''), [adjust, setAdjust] = useState<{ who: WalletRow | null; amount: number; reason: string }>({ who: null, amount: 0, reason: '' })
  useEffect(() => setForm(settings), [settings])
  const list = wallets.filter(w => !query.trim() || fold(`${w.display_name} ${w.employee_code} ${w.team_name ?? ''}`).includes(fold(query.trim())))
  const num = (k: keyof StarSettings) => (e: { target: { value: string } }) => setForm({ ...form, [k]: Number(e.target.value) })
  return <section className="grid gap-5">
    <h3>Cài đặt sao</h3>
    <form className="grid grid-cols-3 gap-3 rounded-card border border-line bg-surface-2 p-4 max-lg:grid-cols-2 max-sm:grid-cols-1" onSubmit={e => { e.preventDefault(); void onSave(form) }}>
      <label className={field.label}>Sao mở ví<input className={cx(field.input, 'tabular-nums')} type="number" min={0} max={100000} required value={form.opening_stars ?? 100} onChange={num('opening_stars')}/><span className={field.hint}>Cộng một lần</span></label>
      <label className={field.label}>Cộng mỗi tháng<input className={cx(field.input, 'tabular-nums')} type="number" min={0} max={100000} required value={form.monthly_give} onChange={num('monthly_give')}/><span className={field.hint}>Ngày 1 hằng tháng</span></label>
      <label className={field.label}>1 sao bằng (đ)<input className={cx(field.input, 'tabular-nums')} type="number" min={1} max={100000000} required value={form.vnd_per_star} onChange={num('vnd_per_star')}/></label>
      <div className="col-span-full"><Button type="submit" variant="primary" disabled={busy}>Lưu cài đặt</Button></div>
    </form>
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3"><h4 className="text-[15px] font-semibold text-ink">Ví sao từng người</h4><input className={cx(field.input, 'w-64 max-sm:w-full')} placeholder="Tìm người" value={query} onChange={e => setQuery(e.target.value)} aria-label="Tìm người"/></div>
      {adjust.who && <form className="grid grid-cols-[1fr_120px_2fr_auto] items-end gap-2 rounded-card border border-primary/30 bg-primary-transparent p-3 max-md:grid-cols-1" onSubmit={async e => { e.preventDefault(); if (adjust.who && await onAdjust(adjust.who, adjust.amount, adjust.reason)) setAdjust({ who: null, amount: 0, reason: '' }) }}>
        <span className="text-sm font-semibold text-ink">{adjust.who.display_name}<small className="block text-xs font-normal text-ink-3">đang có {n(adjust.who.balance)} sao</small></span>
        <label className={field.label}>Cộng / trừ<input className={cx(field.input, 'tabular-nums')} type="number" required value={adjust.amount} onChange={e => setAdjust({ ...adjust, amount: Number(e.target.value) })}/></label>
        <label className={field.label}>Lý do<input className={field.input} required maxLength={500} value={adjust.reason} onChange={e => setAdjust({ ...adjust, reason: e.target.value })}/></label>
        <span className="flex gap-2"><Button type="submit" variant="primary" disabled={busy || !adjust.amount}>Lưu</Button><Button variant="ghost" onClick={() => setAdjust({ who: null, amount: 0, reason: '' })}>Hủy</Button></span>
      </form>}
      <div className="max-h-[420px] overflow-auto rounded-card border border-line">
        <table className="w-full text-[13px]"><thead className="sticky top-0 bg-surface-2 text-left text-xs text-ink-3"><tr><th className="px-3 py-2 font-medium">Nhân sự</th><th className="px-3 py-2 font-medium">Team</th><th className="px-3 py-2 text-right font-medium">Số dư</th><th className="px-3 py-2 text-right font-medium">Đã tặng tháng này</th><th/></tr></thead>
          <tbody>{list.map(w => <tr key={w.uuid} className="border-t border-line"><td className="px-3 py-2 text-ink">{w.display_name}</td><td className="px-3 py-2 text-ink-3">{w.team_name ?? '—'}</td>
            <td className="px-3 py-2 text-right font-semibold text-ink tabular-nums">{n(w.balance)}</td><td className="px-3 py-2 text-right text-ink-2 tabular-nums">{n(w.given)}</td>
            <td className="px-3 py-2 text-right"><Button size="xs" variant="ghost" icon="edit" onClick={() => setAdjust({ who: w, amount: 0, reason: '' })}>Điều chỉnh</Button></td></tr>)}</tbody></table>
      </div>
    </div>
  </section>
}
