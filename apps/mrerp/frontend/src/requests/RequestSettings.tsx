import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalPerson, ApprovalPositions } from '../types'
import { Combobox } from '../ui/combobox'
import { Button, Card, Notice, Skeleton } from '../ui/kit'
import { cx } from '../ui/tw'
import { SIGNERS, errorText } from './format'

type Draft = { payment_accountant: string; chief_accountant: string; assistants: string[]; director: string; hr_buyer: string }

/** People chips plus an "add" combobox. */
function MultiPick({ label, value, options, onChange }: { label: string; value: string[]; options: ApprovalPerson[]; onChange: (next: string[]) => void }) {
  return <div className="grid min-w-0 gap-1.5">
    <Combobox
      multiple
      aria-label={label}
      placeholder={`+ ${label}`}
      display=""
      wrapperClassName="w-full"
      className="h-8! border-dashed! text-[13px]!"
      value={[]}
      groups={[{
        label: 'Nhân sự',
        options: options.filter(c => !value.includes(c.uuid)).map(c => ({
          value: c.uuid,
          label: c.name,
          hint: c.code,
          keywords: c.code,
        })),
      }]}
      onValueChange={picked => {
        const id = picked[0]
        if (id) onChange([...value, id])
      }}
    />
    {value.length > 0 && <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {value.map(uuid => { const p = options.find(c => c.uuid === uuid); return <span key={uuid} className="inline-flex h-8 max-w-full items-center gap-1 rounded-full bg-primary-transparent pr-1 pl-3 text-[13px] font-medium text-primary">
        <span className="truncate">{p ? `${p.name} · ${p.code}` : uuid}</span>
        <button type="button" aria-label={`Bỏ ${p?.name ?? ''}`} className="grid size-6 cursor-pointer place-items-center rounded-full! hover:bg-primary/15" onClick={() => onChange(value.filter(v => v !== uuid))}><AppIcon name="close" size={12}/></button></span> })}
    </div>}
  </div>
}

/** One position: name at the left, picker or fixed value at the right (stacks on phones). `.rq-line` is an e2e hook. */
function Line({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return <div className={cx('rq-line grid items-center gap-x-4 gap-y-1.5 border-b border-line px-5 py-3 last:border-b-0 sm:grid-cols-[200px_minmax(0,1fr)]', className)}>
    {typeof label === 'string' ? <strong className="text-[13px] font-medium text-ink">{label}</strong> : label}
    <div className="min-w-0">{children}</div>
  </div>
}
const Fixed = ({ children, lock = true }: { children: ReactNode; lock?: boolean }) => <span className="inline-flex min-h-9 items-center gap-1.5 text-[13px] text-ink-3">{lock && <AppIcon name="lock" size={14}/>}{children}</span>

/** CEO and Admin pick the approvers; only the CEO hands out today's delegation. */
export function RequestSettings({ canDelegate }: { canDelegate: boolean }) {
  const [positions, setPositions] = useState<ApprovalPositions | null>(null)
  const [draft, setDraft] = useState<Draft>({ payment_accountant: '', chief_accountant: '', assistants: [], director: '', hr_buyer: '' })
  const [delegate, setDelegate] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function adopt(next: ApprovalPositions) {
    setPositions(next)
    setDraft({ payment_accountant: next.payment_accountant?.uuid ?? '', chief_accountant: next.chief_accountant?.uuid ?? '', assistants: next.assistants.map(p => p.uuid),
      director: next.director?.uuid ?? '', hr_buyer: next.hr_buyer?.uuid ?? '' })
  }
  useEffect(() => {
    api.approvalPositions().then(adopt)
      .catch(reason => setError(errorText(reason, 'Không tải được cài đặt.')))
  }, [])

  async function act(action: () => Promise<void>, done: string) {
    setBusy(true); setError(''); setMessage('')
    try { await action(); setMessage(done) } catch (reason) { setError(errorText(reason)) } finally { setBusy(false) }
  }
  if (!positions) return error ? <Notice>{error}</Notice> : <div role="status" className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]"><span className="sr-only">Đang tải…</span><Skeleton className="h-[460px] rounded-card"/><Skeleton className="h-[260px] rounded-card"/></div>

  const personSelect = (key: 'director' | 'hr_buyer', label: string) => <Combobox
    aria-label={label}
    wrapperClassName="w-full"
    value={draft[key] || 'none'}
    display={draft[key] ? undefined : ''}
    placeholder="— Chưa gán —"
    groups={[
      { label: 'Lựa chọn', options: [{ value: 'none', label: '— Chưa gán —' }] },
      { label: 'Nhân sự', options: positions.candidates.map(p => ({ value: p.uuid, label: p.name, hint: p.code, keywords: p.code })) },
    ]}
    onValueChange={v => setDraft({ ...draft, [key]: v === 'none' ? '' : v })}
  />
  const accountantSelect = (key: 'payment_accountant' | 'chief_accountant', label: string) => <Combobox
    aria-label={label}
    wrapperClassName="w-full"
    value={draft[key] || 'none'}
    display={draft[key] ? undefined : ''}
    placeholder="— Chưa gán —"
    groups={[
      { label: 'Lựa chọn', options: [{ value: 'none', label: '— Chưa gán —' }] },
      { label: 'Kế toán', options: positions.accountant_candidates.map(p => ({ value: p.uuid, label: p.name, hint: p.code, keywords: p.code })) },
    ]}
    onValueChange={v => setDraft({ ...draft, [key]: v === 'none' ? '' : v })}
  />
  const named = new Map<string, string>([...(positions.payment_accountant ? [[positions.payment_accountant.uuid, 'Kế toán thanh toán'] as [string, string]] : []), ...(positions.chief_accountant ? [[positions.chief_accountant.uuid, 'Kế toán trưởng'] as [string, string]] : []), ...positions.assistants.map(p => [p.uuid, 'Trợ lý'] as [string, string])])
  const ceoIds = new Set(positions.ceo.map(c => c.uuid))
  const delegateOptions = [...positions.candidates.filter(c => named.has(c.uuid)), ...positions.candidates.filter(c => !named.has(c.uuid) && !ceoIds.has(c.uuid))]
  const save = () => act(async () => adopt(await api.saveApprovalPositions({ payment_accountant: draft.payment_accountant || null, chief_accountant: draft.chief_accountant || null, assistants: draft.assistants, director: draft.director || null, hr_buyer: draft.hr_buyer || null })), 'Đã lưu người duyệt.')
  return <div className="grid gap-4">
    {message && <Notice tone="success" onClose={() => setMessage('')}>{message}</Notice>}
    {error && <Notice onClose={() => setError('')}>{error}</Notice>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <Card title="Người duyệt" flush className="min-w-0" actions={<Button variant="primary" size="sm" icon="check" disabled={busy} onClick={save}>Lưu</Button>}>
        <Line label="Leader"><Fixed>Leader của Team người tạo</Fixed></Line>
        <Line label="Trợ lý"><MultiPick label="Thêm Trợ lý" value={draft.assistants} options={positions.candidates} onChange={v => setDraft({ ...draft, assistants: v })}/></Line>
        <Line label={SIGNERS.ceo}><Fixed lock={false}>{positions.ceo.map(c => `${c.name} · ${c.code}`).join(', ') || 'Chưa có CEO'}</Fixed></Line>
        <Line label={SIGNERS.director}>{personSelect('director', SIGNERS.director)}</Line>
        <Line label="HCNS mua hàng">{personSelect('hr_buyer', 'HCNS mua hàng')}</Line>
        <section aria-labelledby="rq-set-rewards" className="border-t border-line">
          <h3 id="rq-set-rewards" className="border-b border-line bg-surface-2/60 px-5 py-2 text-[13px] font-semibold text-ink">Đổi thưởng</h3>
          <Line label="Kế toán thanh toán">{accountantSelect('payment_accountant', 'Kế toán thanh toán')}</Line>
          <Line label="Kế toán trưởng">{accountantSelect('chief_accountant', 'Kế toán trưởng')}</Line>
        </section>
      </Card>
      <Card title="Uỷ quyền hôm nay" description="Hiệu lực tới 23:59 cùng ngày." className="lg:sticky lg:top-4" bodyClassName="grid gap-3">
        {positions.delegation
          ? <><p className="flex items-start gap-2 rounded-ctl border border-success/20 bg-success-transparent px-3 py-2.5 text-[13px] text-success"><span className="mt-0.5"><AppIcon name="check" size={16}/></span><span><strong className="font-semibold">{positions.delegation.delegate.name}</strong> duyệt thay {SIGNERS.ceo} tới 23:59 hôm nay.</span></p>
            {canDelegate && <Button className="justify-self-start" disabled={busy} onClick={() => act(async () => { await api.revokeApprovalDelegation(); adopt({ ...positions, delegation: null }) }, 'Đã thu hồi uỷ quyền.')}>Thu hồi</Button>}</>
          : canDelegate ? <>
            <label className="grid gap-1.5"><span className="text-[13px] font-medium text-ink">Người nhận</span><Combobox aria-label="Người nhận" wrapperClassName="w-full" value={delegate} placeholder="— Chọn người —"
              groups={[{ label: 'Nhân sự', options: delegateOptions.map(c => ({ value: c.uuid, label: c.name, hint: named.get(c.uuid) ?? c.code, keywords: c.code })) }]}
              onValueChange={setDelegate}/></label>
            <Button variant="primary" disabled={busy || !delegate} onClick={() => act(async () => { const r = await api.delegateApproval(delegate); adopt({ ...positions, delegation: r.delegation }) }, 'Đã uỷ quyền tới 23:59.')}>Uỷ quyền tới 23:59</Button></>
          : <p className="rounded-ctl bg-surface-2 px-3 py-2.5 text-[13px] text-ink-2">Hôm nay {SIGNERS.ceo} chưa uỷ quyền. Chỉ {SIGNERS.ceo} uỷ quyền được.</p>}
        <p className="text-xs leading-relaxed text-ink-3">Trợ lý duyệt thay {SIGNERS.ceo}. Uỷ quyền chỉ trong hôm nay.</p>
      </Card>
    </div>
  </div>
}
