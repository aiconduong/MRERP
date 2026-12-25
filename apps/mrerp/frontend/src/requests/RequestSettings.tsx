import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalCategory, ApprovalPerson, ApprovalPositions, ApprovalResourceType } from '../types'
import { Combobox } from '../ui/combobox'
import { Button, Card, Notice, Skeleton, control } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText } from './format'
import { pick } from './ui'

type Draft = { treasurers: string[]; payment_accountant: string; chief_accountant: string; assistants: string[]; general_accountant: string; purchase_head: string; director: string; hr_buyer: string }

/** People chips plus an "add" combobox; `max` caps the list (two treasurers). */
export function MultiPick({ label, value, options, max, onChange }: { label: string; value: string[]; options: ApprovalPerson[]; max?: number; onChange: (next: string[]) => void }) {
  const full = max != null && value.length >= max
  return <div className="grid min-w-0 gap-1.5">
    <Combobox
      multiple
      aria-label={label}
      placeholder={full ? `Tối đa ${max} người` : `+ ${label}`}
      display=""
      disabled={full}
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
        if (id && (!max || value.length < max)) onChange([...value, id])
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
export function Line({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return <div className={cx('rq-line grid items-center gap-x-4 gap-y-1.5 border-b border-line px-5 py-3 last:border-b-0 sm:grid-cols-[200px_minmax(0,1fr)]', className)}>
    {typeof label === 'string' ? <strong className="text-[13px] font-medium text-ink">{label}</strong> : label}
    <div className="min-w-0">{children}</div>
  </div>
}
export const Fixed = ({ children, lock = true }: { children: ReactNode; lock?: boolean }) => <span className="inline-flex min-h-9 items-center gap-1.5 text-[13px] text-ink-3">{lock && <AppIcon name="lock" size={14}/>}{children}</span>

/** CEO and Admin pick the approvers; only the CEO hands out today's delegation. */
export function RequestSettings({ canDelegate }: { canDelegate: boolean }) {
  const [positions, setPositions] = useState<ApprovalPositions | null>(null)
  const [types, setTypes] = useState<ApprovalResourceType[]>([])
  const [draft, setDraft] = useState<Draft>({ treasurers: [], payment_accountant: '', chief_accountant: '', assistants: [], general_accountant: '', purchase_head: '', director: '', hr_buyer: '' })
  const [categories, setCategories] = useState<ApprovalCategory[]>([])
  const [newCategory, setNewCategory] = useState('')
  const [newBuyer, setNewBuyer] = useState('')
  const [delegate, setDelegate] = useState('')
  const [newType, setNewType] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function adopt(next: ApprovalPositions) {
    setPositions(next)
    setDraft({ treasurers: next.treasurers.map(p => p.uuid), payment_accountant: next.payment_accountant?.uuid ?? '', chief_accountant: next.chief_accountant?.uuid ?? '', assistants: next.assistants.map(p => p.uuid),
      general_accountant: next.general_accountant?.uuid ?? '', purchase_head: next.purchase_head?.uuid ?? '', director: next.director?.uuid ?? '', hr_buyer: next.hr_buyer?.uuid ?? '' })
  }
  useEffect(() => {
    Promise.all([api.approvalPositions(), api.approvalResourceTypes(), api.approvalCategories()])
      .then(([p, t, c]) => { adopt(p); setTypes(t); setCategories(c) })
      .catch(reason => setError(errorText(reason, 'Không tải được cài đặt.')))
  }, [])

  async function act(action: () => Promise<void>, done: string) {
    setBusy(true); setError(''); setMessage('')
    try { await action(); setMessage(done) } catch (reason) { setError(errorText(reason)) } finally { setBusy(false) }
  }
  if (!positions) return error ? <Notice>{error}</Notice> : <div role="status" className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]"><span className="sr-only">Đang tải…</span><Skeleton className="h-[460px] rounded-card"/><Skeleton className="h-[260px] rounded-card"/></div>

  const personSelect = (key: 'purchase_head' | 'director' | 'hr_buyer', label: string) => <Combobox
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
  const accountantSelect = (key: 'payment_accountant' | 'chief_accountant' | 'general_accountant', label: string) => <Combobox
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
  const named = new Map<string, string>([...positions.treasurers.map(p => [p.uuid, 'Thủ quỹ'] as [string, string]), ...(positions.payment_accountant ? [[positions.payment_accountant.uuid, 'Kế toán thanh toán'] as [string, string]] : []), ...(positions.chief_accountant ? [[positions.chief_accountant.uuid, 'Kế toán trưởng'] as [string, string]] : []), ...positions.assistants.map(p => [p.uuid, 'Trợ lý'] as [string, string])])
  const ceoIds = new Set(positions.ceo.map(c => c.uuid))
  const delegateOptions = [...positions.candidates.filter(c => named.has(c.uuid)), ...positions.candidates.filter(c => !named.has(c.uuid) && !ceoIds.has(c.uuid))]
  const save = () => act(async () => adopt(await api.saveApprovalPositions({ treasurers: draft.treasurers, payment_accountant: draft.payment_accountant || null, chief_accountant: draft.chief_accountant || null, assistants: draft.assistants, general_accountant: draft.general_accountant || null, purchase_head: draft.purchase_head || null, director: draft.director || null, hr_buyer: draft.hr_buyer || null })), 'Đã lưu người duyệt.')
  // Positions only the old flows use: a saved or just picked person keeps the row, so they can still be removed.
  const shown = (key: 'purchase_head' | 'payment_accountant' | 'general_accountant' | 'chief_accountant') => positions.old_flow_open || !!positions[key] || !!draft[key]
  return <div className="grid gap-4">
    {message && <Notice tone="success" onClose={() => setMessage('')}>{message}</Notice>}
    {error && <Notice onClose={() => setError('')}>{error}</Notice>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="grid min-w-0 gap-4">
        <Card title="Người duyệt" flush actions={<Button variant="primary" size="sm" icon="check" disabled={busy} onClick={save}>Lưu</Button>}>
          <Line label="Người tạo"><Fixed>Bất kỳ ai đăng nhập ERP, kể cả CEO và Admin</Fixed></Line>
          <Line label="Leader"><Fixed>Leader của Team người tạo</Fixed></Line>
          {shown('purchase_head') && <Line label="Trưởng bộ phận mua">{personSelect('purchase_head', 'Trưởng bộ phận mua')}</Line>}
          {shown('payment_accountant') && <Line label="Kế toán thanh toán">{accountantSelect('payment_accountant', 'Kế toán thanh toán')}</Line>}
          {shown('general_accountant') && <Line label="Kế toán tổng hợp">{accountantSelect('general_accountant', 'Kế toán tổng hợp')}</Line>}
          {shown('chief_accountant') && <Line label="Kế toán trưởng">{accountantSelect('chief_accountant', 'Kế toán trưởng')}</Line>}
          <Line label="Trợ lý"><MultiPick label="Thêm Trợ lý" value={draft.assistants} options={positions.candidates} onChange={v => setDraft({ ...draft, assistants: v })}/></Line>
          <Line label="CEO"><Fixed lock={false}>{positions.ceo.map(c => `${c.name} · ${c.code}`).join(', ') || 'Chưa có CEO'}</Fixed></Line>
          <Line label="Sếp duyệt">{personSelect('director', 'Sếp duyệt')}</Line>
          <Line label="HCNS mua hàng">{personSelect('hr_buyer', 'HCNS mua hàng')}</Line>
          <Line label="Thủ quỹ"><MultiPick label="Thêm Thủ quỹ" value={draft.treasurers} options={positions.candidates} max={2} onChange={v => setDraft({ ...draft, treasurers: v })}/></Line>
        </Card>
        {positions.old_flow_open && <><Card title="Nhóm hàng và người mua" description="Nhận Duyệt chủ trương và gửi báo giá." flush>
          {categories.map(c => <Line key={c.uuid} label={<strong className={cx('text-[13px] font-medium', c.is_active ? 'text-ink' : 'text-ink-3 line-through')}>{c.name}</strong>}>
            <span className="flex items-center gap-2">
              <Combobox aria-label={`Người mua ${c.name}`} wrapperClassName="min-w-0 flex-1" value={c.buyer?.uuid ?? 'none'} display={c.buyer ? undefined : ''} placeholder="— Chưa có người mua —" disabled={busy}
                groups={[{ label: 'Lựa chọn', options: [{ value: 'none', label: '— Chưa có người mua —' }] }, { label: 'Nhân sự', options: positions.candidates.map(p => ({ value: p.uuid, label: p.name, hint: p.code, keywords: p.code })) }]}
                onValueChange={v => { const nextBuyer = v === 'none' ? null : v || null; void act(async () => { const next = await api.updateApprovalCategory(c.uuid, { buyer_uuid: nextBuyer }); setCategories(categories.map(x => x.uuid === c.uuid ? next : x)) }, `Đã đổi người mua ${c.name}.`) }}/>
              <Button size="md" disabled={busy}
                onClick={() => act(async () => { const next = await api.updateApprovalCategory(c.uuid, { is_active: !c.is_active }); setCategories(categories.map(x => x.uuid === c.uuid ? next : x)) }, `${c.is_active ? 'Tắt' : 'Bật'} ${c.name}.`)}>{c.is_active ? 'Tắt' : 'Bật'}</Button>
            </span></Line>)}
          <form className="grid items-center gap-2 bg-surface-2/60 px-5 py-3 sm:grid-cols-[200px_minmax(0,1fr)]" onSubmit={e => { e.preventDefault(); if (!newCategory.trim()) return; void act(async () => { const created = await api.addApprovalCategory({ name: newCategory.trim(), buyer_uuid: newBuyer || null }); setCategories([...categories, created]); setNewCategory(''); setNewBuyer('') }, 'Đã thêm nhóm hàng.') }}>
            <input aria-label="Tên nhóm hàng mới" className={control} placeholder="Thêm nhóm, ví dụ Vật tư" value={newCategory} onChange={e => setNewCategory(e.target.value)} />
            <span className="flex items-center gap-2"><Combobox aria-label="Người mua của nhóm mới" wrapperClassName="min-w-0 flex-1" value={newBuyer || 'none'} display={newBuyer ? undefined : ''} placeholder="— Người mua —"
              groups={[{ label: 'Lựa chọn', options: [{ value: 'none', label: '— Người mua —' }] }, { label: 'Nhân sự', options: positions.candidates.map(p => ({ value: p.uuid, label: p.name, hint: p.code, keywords: p.code })) }]}
              onValueChange={v => setNewBuyer(v === 'none' ? '' : v)}/>
              <Button type="submit" icon="plus" disabled={busy || !newCategory.trim()}>Thêm</Button></span></form>
        </Card>
        <Card title="Loại tài nguyên" flush>
          <div className="flex flex-wrap gap-1.5 px-5 py-4">{types.map(t => <button key={t.uuid} type="button" className={cx(pick(t.is_active), !t.is_active && 'line-through')} aria-pressed={t.is_active} disabled={busy}
            onClick={() => act(async () => { const next = await api.toggleApprovalResourceType(t.uuid, !t.is_active); setTypes(types.map(x => x.uuid === t.uuid ? next : x)) }, `${t.is_active ? 'Tắt' : 'Bật'} ${t.name}.`)}>{t.name}</button>)}</div>
          <form className="flex gap-2 border-t border-line bg-surface-2/60 px-5 py-3" onSubmit={e => { e.preventDefault(); if (!newType.trim()) return; void act(async () => { const created = await api.addApprovalResourceType(newType.trim()); setTypes([...types, created]); setNewType('') }, 'Đã thêm loại tài nguyên.') }}>
            <input aria-label="Tên loại tài nguyên mới" className={cx(control, 'flex-1')} placeholder="Thêm loại, ví dụ MiniMax" value={newType} onChange={e => setNewType(e.target.value)} />
            <Button type="submit" icon="plus" disabled={busy || !newType.trim()}>Thêm</Button></form>
          <Line label="Kho Team từ ASSETCONTROL" className="border-t"><Fixed lock={false}><AppIcon name="plug" size={14}/>Chưa kết nối (OD-32)</Fixed></Line>
        </Card></>}
      </div>
      <Card title="Uỷ quyền hôm nay" description="Hiệu lực tới 23:59 cùng ngày." className="lg:sticky lg:top-4" bodyClassName="grid gap-3">
        {positions.delegation
          ? <><p className="flex items-start gap-2 rounded-ctl border border-success/20 bg-success-transparent px-3 py-2.5 text-[13px] text-success"><span className="mt-0.5"><AppIcon name="check" size={16}/></span><span><strong className="font-semibold">{positions.delegation.delegate.name}</strong> duyệt thay CEO tới 23:59 hôm nay.</span></p>
            {canDelegate && <Button className="justify-self-start" disabled={busy} onClick={() => act(async () => { await api.revokeApprovalDelegation(); adopt({ ...positions, delegation: null }) }, 'Đã thu hồi uỷ quyền.')}>Thu hồi</Button>}</>
          : canDelegate ? <>
            <label className="grid gap-1.5"><span className="text-[13px] font-medium text-ink">Người nhận</span><Combobox aria-label="Người nhận" wrapperClassName="w-full" value={delegate} placeholder="— Chọn người —"
              groups={[{ label: 'Nhân sự', options: delegateOptions.map(c => ({ value: c.uuid, label: c.name, hint: named.get(c.uuid) ?? c.code, keywords: c.code })) }]}
              onValueChange={setDelegate}/></label>
            <Button variant="primary" disabled={busy || !delegate} onClick={() => act(async () => { const r = await api.delegateApproval(delegate); adopt({ ...positions, delegation: r.delegation }) }, 'Đã uỷ quyền tới 23:59.')}>Uỷ quyền tới 23:59</Button></>
          : <p className="rounded-ctl bg-surface-2 px-3 py-2.5 text-[13px] text-ink-2">Hôm nay CEO chưa uỷ quyền. Chỉ CEO uỷ quyền được.</p>}
        <p className="text-xs leading-relaxed text-ink-3">Trợ lý duyệt thay bước CEO, trừ Đề nghị thanh toán. Uỷ quyền chỉ trong hôm nay.</p>
      </Card>
    </div>
  </div>
}
