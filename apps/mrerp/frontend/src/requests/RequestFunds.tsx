// ADR 20261225-quy-rieng-cho-yeu-cau: the funds purchases are paid from, apart from those of Đổi thưởng. One root fund, the two
// funds with a role under it, then any other. The server decides who sees which fund and who may change them (can_edit).
import { useCallback, useEffect, useState } from 'react'
import { request } from '../api'
import { KeeperField, STATUSES, type Fund, type Keeper, type Status } from '../rewards/FundBoard'
import { FundLedger } from '../rewards/FundLedger'
import { AdjustDialog, Must, TransferDialog } from '../rewards/FundMoves'
import { RewardDialog } from '../rewards/RewardDialog'
import { vnd } from '../rewards/StarWallets'
import { useConfirm } from '../taskboard/shared'
import { Badge, Button, Notice, Segmented, Skeleton, surface, toast } from '../ui/kit'
import { cx, field } from '../ui/tw'
import { errorText } from './format'

const API = '/api/v1/approvals/funds/'
type Role = '' | 'root' | 'material' | 'admin'
type RequestFund = Fund & { role: Role }
type Options = { people: Keeper[]; can_edit?: boolean }
/** The funds the flows look up by role: shown also while they do not exist yet. */
const SLOT: Record<Exclude<Role, ''>, string> = { root: 'Quỹ gốc', material: 'Mua nguyên liệu', admin: 'Hành chính nhân sự' }
type Draft = { fund: RequestFund } | { role: Role }

function FundForm({ draft, people, onSaved, onClose }: { draft: Draft; people: Keeper[]; onSaved: () => void; onClose: () => void }) {
  const fund = 'fund' in draft ? draft.fund : null, role = 'role' in draft ? draft.role : ''
  const [name, setName] = useState(fund?.name ?? (role ? SLOT[role] : '')), [note, setNote] = useState(fund?.note ?? '')
  const [keeper, setKeeper] = useState<Keeper | null>(fund?.keeper ?? null), [status, setStatus] = useState<Status>(fund?.status ?? 'active')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const save = async () => {
    const body = new FormData()
    body.set('name', name.trim()); body.set('note', note.trim()); body.set('keeper_uuid', keeper?.uuid ?? ''); body.set('status', status)
    if (fund) body.set('updated_at', fund.updated_at); else body.set('role', role)
    setBusy(true); setError('')
    try { await request(`${API}${fund ? `${fund.uuid}/` : ''}`, { method: fund ? 'PATCH' : 'POST', body }); toast(fund ? 'Đã lưu quỹ' : 'Đã thêm quỹ'); onSaved() }
    catch (reason) { setError(errorText(reason, 'Không lưu được quỹ.')); setBusy(false) }
  }
  return <RewardDialog title={fund ? 'Sửa quỹ' : role ? `Tạo quỹ · ${SLOT[role]}` : 'Thêm quỹ con'} size="sm" busy={busy} onClose={onClose}>
    <form className="grid min-w-0 gap-4" onSubmit={event => { event.preventDefault(); if (!busy) void save() }}>
      {error && <Notice>{error}</Notice>}
      <label className={field.label}><span>Tên quỹ<Must/></span><input className={field.input} data-dialog-focus required maxLength={120} value={name} onChange={e => setName(e.target.value)}/></label>
      <KeeperField people={people} value={keeper} onChange={setKeeper}/>
      <label className={field.label}>Ghi chú<textarea className={cx(field.textarea, 'min-h-16')} rows={2} maxLength={1000} value={note} onChange={e => setNote(e.target.value)}/></label>
      <div className={cx(field.label, 'justify-items-start')}><span>Trạng thái</span><Segmented label="Trạng thái" value={status} options={STATUSES} onChange={setStatus}/></div>
      {!fund && <p className="m-0 text-[13px] text-ink-3">Quỹ mới bắt đầu bằng 0.</p>}
      <div className="flex justify-end gap-2"><Button disabled={busy} onClick={onClose}>Hủy</Button><Button type="submit" variant="primary" busy={busy} disabled={busy || !name.trim() || !keeper}>{fund ? 'Lưu' : 'Tạo quỹ'}</Button></div>
    </form>
  </RewardDialog>
}

/** `all`: sees every fund, so an empty place in the tree really is empty. A keeper gets only the funds they keep, as a list. */
export function RequestFunds({ all }: { all: boolean }) {
  const [funds, setFunds] = useState<RequestFund[] | null>(null), [failed, setFailed] = useState('')
  const [options, setOptions] = useState<Options>({ people: [] })
  const [draft, setDraft] = useState<Draft | null>(null), [ledger, setLedger] = useState<RequestFund | null>(null), [moving, setMoving] = useState<RequestFund | 'transfer' | null>(null)
  const [confirm, confirmUi] = useConfirm()
  const load = useCallback(() => request<RequestFund[]>(API).then(rows => { setFunds(rows); setFailed('') }).catch(reason => setFailed(errorText(reason, 'Không tải được quỹ.'))), [])
  useEffect(() => {
    void load()
    if (all) request<Options>(`${API}options/`).then(setOptions).catch(reason => toast(errorText(reason, 'Không tải được danh sách nhân sự.'), 'danger'))
  }, [load, all])

  const remove = async (fund: RequestFund) => {
    if (!await confirm(`Xóa "${fund.name}"?`, { danger: true, confirmLabel: 'Xóa' })) return
    try { await request(`${API}${fund.uuid}/`, { method: 'DELETE' }); toast('Đã xóa quỹ'); await load() }
    catch (reason) { toast(errorText(reason, 'Không xóa được quỹ.'), 'danger') }
  }
  const canEdit = !!options.can_edit

  if (failed && !funds) return <Notice><span className="flex flex-wrap items-center justify-between gap-2">{failed}<Button size="xs" variant="danger-soft" onClick={() => void load()}>Tải lại</Button></span></Notice>
  if (!funds) return <div className="grid gap-3" role="status"><span className="sr-only">Đang tải quỹ…</span>{[0, 1, 2].map(k => <Skeleton key={k} className="h-[74px] rounded-card"/>)}</div>

  const of = (role: Role) => funds.find(f => f.role === role)
  const others = funds.filter(f => !f.role).sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed'))
  const inUse = funds.filter(f => f.status !== 'closed'), usable = funds.filter(f => f.status === 'active'), total = inUse.reduce((sum, f) => sum + f.amount, 0)

  const tile = (fund: RequestFund) => <div className="request-fund flex min-w-0 flex-wrap items-center gap-x-2 rounded-card border border-line bg-surface shadow-xs">
    <button type="button" onClick={() => setLedger(fund)} aria-label={`Sổ thu chi ${fund.name}`} className="flex min-w-0 flex-1 basis-60 cursor-pointer flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-card! px-4 py-3 text-left hover:bg-surface-2 focus-visible:shadow-ring focus-visible:outline-none!">
      <span className="min-w-0">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><strong className="min-w-0 text-[15px] leading-snug font-semibold break-words text-ink">{fund.name}</strong>
          {fund.role && fund.name !== SLOT[fund.role] && <Badge tone="primary" dot={false}>{SLOT[fund.role]}</Badge>}
          {fund.status !== 'active' && <Badge tone={fund.status === 'paused' ? 'paused' : 'neutral'}>{STATUSES.find(([key]) => key === fund.status)?.[1]}</Badge>}</span>
        <span className="mt-0.5 block text-[13px] break-words text-ink-3">{fund.keeper ? `Người giữ: ${fund.keeper.display_name}` : 'Chưa có người giữ'}</span>
      </span>
      <span className="shrink-0"><span className="text-xs text-ink-3">Còn lại </span><strong className={cx('text-[17px] font-semibold tabular-nums', fund.amount < 0 ? 'text-danger' : 'text-ink')}>{vnd(fund.amount)}</strong></span>
    </button>
    {fund.can_edit && <span className="flex shrink-0 items-center gap-1 px-2 max-sm:pb-2">
      <Button size="sm" variant="ghost" onClick={() => setMoving(fund)}>Điều chỉnh</Button>
      <Button size="sm" square variant="ghost" icon="edit" aria-label={`Sửa ${fund.name}`} title="Sửa" onClick={() => setDraft({ fund })}/>
      {/* The server refuses to delete a fund with a role, so there is no button for it; the space stays, to keep the row aligned. */}
      {fund.role ? <span className="size-8 max-sm:hidden" aria-hidden="true"/> : <Button size="sm" square variant="ghost" icon="trash" className="hover:enabled:text-danger!" aria-label={`Xóa ${fund.name}`} title="Xóa" onClick={() => void remove(fund)}/>}
    </span>}
  </div>
  const slot = (role: Exclude<Role, ''>) => {
    const fund = of(role)
    return fund ? tile(fund) : <div className="request-fund flex min-h-[74px] min-w-0 items-center justify-between gap-3 rounded-card border border-dashed border-line-2 px-4 py-3">
      <span className="min-w-0"><strong className="block text-[15px] font-semibold text-ink">{SLOT[role]}</strong><span className="text-[13px] text-ink-3">Chưa có</span></span>
      {canEdit && <Button size="sm" aria-label={`Tạo ${SLOT[role]}`} onClick={() => setDraft({ role })}>Tạo</Button>}
    </div>
  }
  // Each child draws its part of the line down the left and the short line to its tile; the last one stops at its own tile.
  const branch = (add = false) => cx("relative min-w-0 pt-3 pl-6 before:absolute before:top-0 before:left-0 before:border-l before:border-line-2 before:content-[''] after:absolute after:left-0 after:w-6 after:border-t after:border-line-2 after:content-[''] max-sm:pl-4 max-sm:after:w-4",
    add ? 'before:h-7 after:top-7' : 'before:h-full after:top-[49px] last:before:h-[49px]')

  return <section className={cx('request-funds min-w-0 p-5 max-md:p-4', surface)} aria-labelledby="request-funds-heading">
    {confirmUi}
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-0"><h2 id="request-funds-heading" className="text-[17px] font-semibold text-ink">Quỹ</h2>
        {!!funds.length && <p className="mt-0.5 text-[13px] text-ink-3 tabular-nums">{inUse.length} quỹ · còn <span className={cx(total < 0 && 'font-medium text-danger')}>{vnd(total)}</span></p>}</div>
      {canEdit && usable.length > 1 && <Button size="sm" onClick={() => setMoving('transfer')}>Chuyển tiền</Button>}
    </div>
    {failed && <div className="mb-3"><Notice>{failed}</Notice></div>}
    {all ? <>
      {slot('root')}
      <ul aria-label="Quỹ con" className="m-0 ml-5 list-none p-0 max-sm:ml-3">
        {(['material', 'admin'] as const).map(role => <li key={role} className={branch()}>{slot(role)}</li>)}
        {others.map(fund => <li key={fund.uuid} className={branch()}>{tile(fund)}</li>)}
        {canEdit && <li className={branch(true)}><Button size="sm" icon="plus" onClick={() => setDraft({ role: '' })}>Thêm quỹ con</Button></li>}
      </ul>
    </> : <ul aria-label="Quỹ bạn giữ" className="m-0 grid list-none gap-3 p-0">{funds.map(fund => <li key={fund.uuid} className="min-w-0">{tile(fund)}</li>)}</ul>}
    <p className="mt-4 mb-0 text-[13px] text-ink-3">{canEdit ? 'Số dư chỉ đổi bằng Chuyển tiền hoặc Điều chỉnh. Chỉ quỹ gốc được âm.' : 'Bạn chỉ xem. Thay đổi quỹ là việc của Sếp duyệt.'}</p>
    {draft && <FundForm draft={draft} people={options.people} onSaved={() => { setDraft(null); void load() }} onClose={() => setDraft(null)}/>}
    {ledger && <RewardDialog title={`Sổ thu chi · ${ledger.name}`} onClose={() => setLedger(null)}>{ledger.note && <p className="m-0 text-[13px] break-words whitespace-pre-wrap text-ink-2">{ledger.note}</p>}<FundLedger fundUuid={ledger.uuid} api={API}/></RewardDialog>}
    {moving === 'transfer' ? <TransferDialog funds={usable} api={API} onClose={() => setMoving(null)} onDone={() => { setMoving(null); void load() }}/>
      : moving && <AdjustDialog fund={moving} api={API} onClose={() => setMoving(null)} onDone={() => { setMoving(null); void load() }}/>}
  </section>
}
