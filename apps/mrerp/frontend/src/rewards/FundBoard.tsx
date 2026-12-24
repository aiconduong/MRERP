// User 19/12/2026: "Quỹ" tab of Đánh giá & Đổi thưởng. HR, the Leader and the accountants of BackOffice, plus the CEO,
// see every fund and a keeper sees theirs. ADR-0202: only Sếp duyệt changes them (can_edit from the server).
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { request } from '../api'
import { AppIcon } from '../components/AppIcon'
import { useConfirm } from '../taskboard/shared'
import { Badge, Button, EmptyState, Notice, Segmented, Select, Skeleton, surface, toast } from '../ui/kit'
import { cx, field } from '../ui/tw'
import { FundLedger } from './FundLedger'
import { LateFineLine, LateFines, type LateFineMonth, loadLateFines } from './LateFines'
import { AdjustDialog, Money, Must, TransferDialog } from './FundMoves'
import { RewardDialog } from './RewardDialog'
import { vnd } from './StarWallets'

type Period = '' | 'month' | 'quarter' | 'once'
type Source = '' | 'company' | 'staff' | 'both'
type Status = 'active' | 'paused' | 'closed'
type Team = { uuid: string; name: string }
type Keeper = { uuid: string; employee_code: string; display_name: string; team_name: string | null }
type Role = '' | 'root' | 'material' | 'admin'
type Options = { people: Keeper[]; teams: Team[]; can_edit?: boolean }
/** amount = money left. budget and max_spend 0 = not set; teams empty = the whole company. */
export type Fund = { uuid: string; name: string; amount: number; note: string; photo: string; photo_url: string | null; updated_at: string; updated_by_name: string
  keeper: Keeper | null; budget: number; period: Period; source: Source; teams: Team[]; max_spend: number; status: Status; role: Role; can_edit: boolean }

const PERIODS: [Period, string][] = [['month', 'Hằng tháng'], ['quarter', 'Hằng quý'], ['once', 'Một lần']]
const SOURCES: [Source, string][] = [['company', 'Công ty cấp'], ['staff', 'Nhân sự góp'], ['both', 'Công ty cấp và nhân sự góp']]
const STATUSES = [['active', 'Đang dùng'], ['paused', 'Tạm dừng'], ['closed', 'Đã đóng']] as const
/** ADR-0203: the kind of purchase paid from the fund, on the card and in the form. */
const ROLES: [Role, string, string][] = [['', 'Không gắn loại chi', 'Không gắn'], ['root', 'Quỹ gốc', 'Quỹ gốc (thiết bị)'], ['material', 'Nguyên liệu', 'Nguyên liệu'], ['admin', 'Hành chính', 'Hành chính']]
const labelOf = <T extends string>(rows: readonly (readonly [T, string])[], key: T) => rows.find(([k]) => k === key)?.[1] ?? ''

/** Ready-made photos (public/gifts). The first one is the default template. */
export const FUND_PHOTOS: { id: string; label: string; name: string; note: string }[] = [
  { id: 'milk-tea', label: 'Trà sữa', name: 'Quỹ trà sữa', note: 'Trà sữa chung cho cả văn phòng.' },
  { id: 'coffee', label: 'Cà phê', name: 'Quỹ cà phê', note: '' },
  { id: 'lunch', label: 'Ăn uống', name: 'Quỹ ăn uống', note: '' },
  { id: 'gift', label: 'Sinh nhật', name: 'Quỹ sinh nhật', note: '' },
  { id: 'travel', label: 'Du lịch', name: 'Quỹ du lịch', note: '' },
  { id: 'sport', label: 'Thể thao', name: 'Quỹ thể thao', note: '' },
]
const photoOf = (f: Pick<Fund, 'photo' | 'photo_url'>) => f.photo_url ?? `/gifts/${f.photo || 'milk-tea'}.webp`
const Photo = ({ src }: { src: string }) => <span className="block aspect-[16/10] w-full overflow-hidden bg-surface-2"><img className="block size-full object-cover" src={src} alt="" decoding="async" width={640} height={400}/></span>
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
const stamp = (iso: string) => new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' })
const message = (e: unknown, fallback: string) => e instanceof Error ? e.message : fallback

const choice = cx(field.select, 'w-full')

/** Type to filter, arrows and Enter to choose. Leaving without choosing puts the chosen name back. */
function KeeperField({ people, value, onChange }: { people: Keeper[]; value: Keeper | null; onChange: (next: Keeper) => void }) {
  const [query, setQuery] = useState<string | null>(null), [at, setAt] = useState(0), list = useRef<HTMLUListElement>(null), id = useId()
  const shown = query !== null
  const found = useMemo(() => { const q = fold((query ?? '').trim()); return people.filter(p => !q || fold(`${p.display_name} ${p.employee_code} ${p.team_name ?? ''}`).includes(q)) }, [people, query])
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest' }) }, [at, shown])
  const choose = (p: Keeper) => { onChange(p); setQuery(null) }
  return <div className={cx(field.label, 'relative content-start')}><label htmlFor={id}>Người giữ quỹ<Must/></label>
    <input id={id} className={cx(field.input, 'pr-8')} role="combobox" aria-expanded={shown} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={shown && found[at] ? `${id}-${at}` : undefined} autoComplete="off" required
      placeholder="Tìm tên hoặc mã nhân sự" value={query ?? value?.display_name ?? ''}
      onFocus={e => e.target.select()} onClick={() => { if (!shown) { setQuery(''); setAt(0) } }} onChange={e => { setQuery(e.target.value); setAt(0) }} onBlur={() => setQuery(null)}
      onKeyDown={e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!shown) { setQuery(''); setAt(0) } else setAt(k => Math.max(0, Math.min(found.length - 1, k + (e.key === 'ArrowDown' ? 1 : -1)))) }
        else if (e.key === 'Enter' && shown) { e.preventDefault(); if (found[at]) choose(found[at]) }
        else if (e.key === 'Escape' && shown) { e.preventDefault(); e.stopPropagation(); setQuery(null) }
      }}/>
    <span className="pointer-events-none absolute right-2.5 bottom-2.5 text-ink-3"><AppIcon name="selector" size={14}/></span>
    {shown && <ul ref={list} id={`${id}-list`} role="listbox" aria-label="Nhân sự" className="absolute inset-x-0 top-full z-[3] m-0 mt-1 max-h-52 list-none overflow-auto rounded-ctl border border-line bg-surface p-1 shadow-pop">
      {found.map((p, k) => <li key={p.uuid} id={`${id}-${k}`} role="option" aria-selected={k === at} onMouseDown={e => { e.preventDefault(); choose(p) }} onMouseMove={() => setAt(k)}
        className={cx('flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-2', k === at && 'bg-surface-2')}><span className="min-w-0 truncate text-sm font-normal text-ink">{p.display_name}</span><small className="shrink-0 text-xs font-normal text-ink-3">{[p.employee_code, p.team_name].filter(Boolean).join(' · ')}</small></li>)}
      {!found.length && <li className="px-2.5 py-2 text-[13px] font-normal text-ink-3">Không tìm thấy người này.</li>}
    </ul>}
  </div>
}

function FundForm({ fund, options, busy, error, onSave, onClose }: { fund: Fund | null; options: Options; busy: boolean; error: string; onSave: (body: FormData) => void; onClose: () => void }) {
  const first = FUND_PHOTOS[0]
  const [name, setName] = useState(fund ? fund.name : first.name), [role, setRole] = useState<Role>(fund?.role ?? ''), [note, setNote] = useState(fund ? fund.note : first.note)
  const [photo, setPhoto] = useState(fund?.photo_url ? '' : fund?.photo || first.id), [file, setFile] = useState<File | null>(null), [bad, setBad] = useState('')
  const [keeper, setKeeper] = useState<Keeper | null>(fund?.keeper ?? null), [budget, setBudget] = useState(fund?.budget ? String(fund.budget) : ''), [maxSpend, setMaxSpend] = useState(fund?.max_spend ? String(fund.max_spend) : '')
  const [period, setPeriod] = useState<Period>(fund ? fund.period : 'month'), [source, setSource] = useState<Source>(fund ? fund.source : 'company'), [status, setStatus] = useState<Status>(fund?.status ?? 'active')
  const [byTeam, setByTeam] = useState(!!fund?.teams.length), [teams, setTeams] = useState<string[]>(fund?.teams.map(x => x.uuid) ?? [])
  // A Team closed since stays on the fund, so it can still be seen and taken off.
  const choices = [...options.teams, ...(fund?.teams ?? []).filter(x => !options.teams.some(k => k.uuid === x.uuid))]
  const preview = useMemo(() => file ? URL.createObjectURL(file) : null, [file])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])
  const own = preview ?? (!photo ? fund?.photo_url ?? null : null)
  // Picking a ready-made photo also fills the name and note, as long as they still read like another template.
  const pick = (id: string) => {
    const next = FUND_PHOTOS.find(p => p.id === id)!
    if (!name.trim() || FUND_PHOTOS.some(p => p.name === name)) setName(next.name)
    if (!note.trim() || FUND_PHOTOS.some(p => p.note && p.note === note)) setNote(next.note)
    setPhoto(id); setFile(null); setBad('')
  }
  const upload = (f?: File) => {
    if (!f) return
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return setBad('Chỉ nhận ảnh PNG, JPG hoặc WebP.')
    if (f.size > 5 * 1024 * 1024) return setBad('Ảnh tối đa 5 MB.')
    setFile(f); setPhoto(''); setBad('')
  }
  return <form className="grid gap-4" onSubmit={e => {
    e.preventDefault()
    const body = new FormData()
    body.set('name', name.trim()); body.set('role', role); body.set('note', note.trim()); body.set('photo', photo)
    if (file) body.set('file', file)
    body.set('keeper_uuid', keeper?.uuid ?? ''); body.set('budget', budget || '0'); body.set('max_spend', maxSpend || '0')
    body.set('period', period); body.set('source', source); body.set('status', status); body.set('team_uuids', JSON.stringify(byTeam ? teams : []))
    onSave(body)
  }}>
    {(error || bad) && <Notice>{bad || error}</Notice>}
    <div className="grid gap-1.5"><span className="text-[13px] font-medium text-ink">Ảnh</span>
      <div className="grid grid-cols-7 gap-2 max-md:grid-cols-4" role="group" aria-label="Ảnh quỹ">
        {FUND_PHOTOS.map(p => <button key={p.id} type="button" aria-pressed={photo === p.id} onClick={() => pick(p.id)}
          className={cx('cursor-pointer overflow-hidden rounded-ctl! border bg-surface p-0 text-center focus-visible:shadow-ring focus-visible:outline-none!', photo === p.id ? 'border-primary ring-2 ring-primary/30' : 'border-line hover:border-line-2')}>
          <Photo src={`/gifts/${p.id}.webp`}/><span className={cx('block py-1 text-xs font-medium', photo === p.id ? 'text-primary' : 'text-ink-2')}>{p.label}</span></button>)}
        <label className={cx('relative grid cursor-pointer overflow-hidden rounded-ctl border text-center focus-within:shadow-ring', own ? 'border-primary ring-2 ring-primary/30' : 'border-dashed border-line-2 hover:bg-surface-2')}>
          <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Tải ảnh khác" onChange={e => { upload(e.target.files?.[0]); e.target.value = '' }}/>
          {own ? <Photo src={own}/> : <span className="grid aspect-[16/10] w-full place-items-center text-ink-3"><AppIcon name="upload" size={18}/></span>}
          <span className={cx('block py-1 text-xs font-medium', own ? 'text-primary' : 'text-ink-2')}>{own ? 'Ảnh của bạn' : 'Tải ảnh'}</span></label>
      </div>
    </div>
    <div className="grid grid-cols-6 gap-x-4 gap-y-4 max-md:grid-cols-2 max-sm:grid-cols-1 [&>*]:col-span-2 max-md:[&>*]:col-span-1">
      <label className={cx(field.label, 'col-span-3! max-md:col-span-1!')}><span>Tên quỹ<Must/></span><input className={field.input} data-dialog-focus required maxLength={120} value={name} onChange={e => setName(e.target.value)}/></label>
      <div className="col-span-3! max-md:col-span-1!"><KeeperField people={options.people} value={keeper} onChange={setKeeper}/></div>
      <label className={field.label}>Dùng cho loại chi<Select wrapperClassName="w-full" className={choice} value={role} onChange={e => setRole(e.target.value as Role)}>{ROLES.map(([k,, text]) => <option key={k} value={k}>{text}</option>)}</Select></label>
      <Money label="Ngân sách mỗi kỳ" hint="Không đặt" value={budget} onChange={setBudget}/>
      <label className={field.label}>Kỳ cấp<Select wrapperClassName="w-full" className={choice} value={period} onChange={e => setPeriod(e.target.value as Period)}>{!period && <option value="">Chưa chọn</option>}{PERIODS.map(([k, text]) => <option key={k} value={k}>{text}</option>)}</Select></label>
      <label className={field.label}>Nguồn tiền<Select wrapperClassName="w-full" className={choice} value={source} onChange={e => setSource(e.target.value as Source)}>{!source && <option value="">Chưa chọn</option>}{SOURCES.map(([k, text]) => <option key={k} value={k}>{text}</option>)}</Select></label>
      <label className={field.label}>Dùng cho<Select wrapperClassName="w-full" className={choice} value={byTeam ? 'teams' : 'all'} onChange={e => setByTeam(e.target.value === 'teams')}><option value="all">Cả công ty</option><option value="teams">Chọn Team</option></Select></label>
      <Money label="Chi tối đa mỗi lần" hint="Không giới hạn" value={maxSpend} onChange={setMaxSpend}/>
      {byTeam && <div className="col-span-full! flex flex-wrap gap-2" role="group" aria-label="Team được dùng quỹ">{choices.map(x => { const on = teams.includes(x.uuid)
        return <button key={x.uuid} type="button" aria-pressed={on} onClick={() => setTeams(on ? teams.filter(k => k !== x.uuid) : [...teams, x.uuid])}
          className={cx('inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full! border px-3 text-[13px] font-medium focus-visible:shadow-ring focus-visible:outline-none!', on ? 'border-primary bg-primary-transparent text-primary' : 'border-line-2 bg-surface text-ink-2 hover:bg-surface-2')}>{on && <AppIcon name="check" size={13}/>}{x.name}</button> })}</div>}
      <label className={cx(field.label, 'col-span-full!')}>Ghi chú<textarea className={cx(field.textarea, 'min-h-16')} rows={2} maxLength={1000} value={note} onChange={e => setNote(e.target.value)}/></label>
      <div className={cx(field.label, 'col-span-full! justify-items-start')}><span>Trạng thái</span><Segmented label="Trạng thái" value={status} options={STATUSES} onChange={setStatus}/></div>
    </div>
    {!fund && <p className="m-0 text-[13px] text-ink-3">Quỹ mới bắt đầu bằng 0.</p>}
    <div className="flex justify-end gap-2"><Button disabled={busy} onClick={onClose}>Hủy</Button><Button type="submit" variant="primary" busy={busy} disabled={busy || !name.trim() || !keeper || (byTeam && !teams.length)}>{fund ? 'Lưu' : 'Thêm quỹ'}</Button></div>
  </form>
}

/** Money left against the budget of one period: amber under 20%, red when negative. */
function Left({ fund }: { fund: Fund }) {
  const pct = fund.budget ? Math.max(0, Math.min(100, Math.round(fund.amount / fund.budget * 100))) : 0
  return <div className="mt-2.5">
    <span className="block text-xs text-ink-3">Còn lại</span>
    <p className="m-0 flex flex-wrap items-baseline gap-x-1.5"><strong className={cx('text-[22px] leading-tight font-semibold tabular-nums', fund.amount < 0 ? 'text-danger' : 'text-ink')}>{vnd(fund.amount)}</strong>{!!fund.budget && <span className="text-[13px] text-ink-3 tabular-nums">/ {vnd(fund.budget)}</span>}</p>
    {!!fund.budget && <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-surface-2 ring-1 ring-line ring-inset" role="meter" aria-label="Còn lại so với ngân sách" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span className={cx('block h-full rounded-full', pct < 20 ? 'bg-warning' : 'bg-primary')} style={{ width: `${pct}%` }}/></span>}
  </div>
}

function Facts({ fund }: { fund: Fund }) {
  const rows = [['Người giữ', fund.keeper?.display_name], ['Kỳ cấp', labelOf(PERIODS, fund.period)], ['Nguồn tiền', labelOf(SOURCES, fund.source)],
    ['Dùng cho', fund.teams.length ? fund.teams.map(x => x.name).join(', ') : 'Cả công ty'], ['Chi tối đa', fund.max_spend ? `${vnd(fund.max_spend)} mỗi lần` : '']].filter(([, v]) => v)
  return <dl className="m-0 mt-3.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">{rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-ink-3">{k}</dt><dd className="m-0 text-right font-medium break-words text-ink">{v}</dd></div>)}</dl>
}

export function FundBoard({ manage = true }: { manage?: boolean }) {
  const [options, setOptions] = useState<Options>({ people: [], teams: [] })
  const [funds, setFunds] = useState<Fund[] | null>(null), [failed, setFailed] = useState('')
  const [open, setOpen] = useState<Fund | 'new' | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [moving, setMoving] = useState<Fund | 'transfer' | null>(null)
  const [ledgerFund, setLedgerFund] = useState<Fund | null>(null)
  const [confirm, confirmUi] = useConfirm()
  const [fines, setFines] = useState<LateFineMonth | null>(null), [showFines, setShowFines] = useState(false)
  useEffect(() => { if (manage) loadLateFines().then(setFines).catch(() => setFines(null)) }, [manage])
  const load = useCallback(() => request<Fund[]>('/api/v1/rewards/funds/').then(rows => { setFunds(rows); setFailed('') }).catch(e => setFailed(message(e, 'Không tải được quỹ.'))), [])
  useEffect(() => {
    void load()
    if (manage) request<Options>('/api/v1/rewards/funds/options/').then(setOptions).catch(e => toast(message(e, 'Không tải được danh sách nhân sự.'), 'danger'))
  }, [load, manage])
  const inUse = (funds ?? []).filter(f => f.status !== 'closed'), rows = [...inUse, ...(funds ?? []).filter(f => f.status === 'closed')]
  const total = inUse.reduce((sum, f) => sum + f.amount, 0)
  const edit = (next: Fund | 'new') => { setError(''); setOpen(next) }
  const save = async (body: FormData) => {
    const old = open === 'new' ? null : open
    if (old) body.set('updated_at', old.updated_at)
    setBusy(true); setError('')
    try { await request(`/api/v1/rewards/funds/${old ? `${old.uuid}/` : ''}`, { method: old ? 'PATCH' : 'POST', body }); toast(old ? 'Đã lưu quỹ' : 'Đã thêm quỹ'); setOpen(null); await load() }
    catch (e) { setError(message(e, 'Không lưu được quỹ.')) }
    setBusy(false)
  }
  const remove = async (f: Fund) => {
    if (!await confirm(`Xóa "${f.name}"?`, { danger: true, confirmLabel: 'Xóa' })) return
    try { await request(`/api/v1/rewards/funds/${f.uuid}/`, { method: 'DELETE' }); toast('Đã xóa quỹ'); await load() }
    catch (e) { toast(message(e, 'Không xóa được quỹ.'), 'danger') }
  }
  const moved = () => { setMoving(null); void load() }
  const canEdit = !!options.can_edit, usable = (funds ?? []).filter(f => f.status === 'active')
  const add = canEdit ? <Button size="sm" variant="primary" icon="plus" onClick={() => edit('new')}>Thêm quỹ</Button> : null
  return <section className={cx('fund-board min-w-0 p-5 max-md:p-4', surface)} aria-labelledby="funds-heading">
    {confirmUi}
    <div className="mb-5 flex items-center justify-between gap-4">
      <div className="min-w-0"><h3 id="funds-heading" className="text-[17px] font-semibold text-ink">Quỹ</h3>
        {!!funds?.length && <p className="mt-0.5 text-[13px] text-ink-3 tabular-nums">{inUse.length} quỹ · còn <span className={cx(total < 0 && 'font-medium text-danger')}>{vnd(total)}</span></p>}</div>
      {!!funds?.length && canEdit && <div className="flex shrink-0 flex-wrap justify-end gap-2">{usable.length > 1 && <Button size="sm" onClick={() => setMoving('transfer')}>Chuyển tiền</Button>}{add}</div>}
    </div>
    {failed ? <Notice><span className="flex flex-wrap items-center justify-between gap-2">{failed}<Button size="xs" variant="danger-soft" onClick={() => void load()}>Tải lại</Button></span></Notice>
      : !funds ? <div className="grid grid-cols-3 gap-4 max-[1060px]:grid-cols-2 max-sm:grid-cols-1" role="status"><span className="sr-only">Đang tải quỹ…</span>{[0, 1, 2].map(k => <Skeleton key={k} className="h-64 rounded-card"/>)}</div>
      : !funds.length ? <EmptyState icon="coins" title="Chưa có quỹ nào" action={add}/>
      : <ul className="m-0 grid list-none grid-cols-3 gap-4 p-0 max-[1060px]:grid-cols-2 max-sm:grid-cols-1">{rows.map(f => <li key={f.uuid} className="fund-card flex min-w-0 flex-col overflow-hidden rounded-card border border-line bg-surface shadow-xs">
        <div className={cx(f.status !== 'active' && 'opacity-60 grayscale')}><Photo src={photoOf(f)}/></div>
        <div className="flex flex-1 flex-col p-4">
          <div className="flex items-start justify-between gap-2"><h4 className="m-0 min-w-0 text-[15px] leading-snug font-semibold break-words text-ink">{f.name}</h4>{f.status !== 'active' && <Badge tone={f.status === 'paused' ? 'paused' : 'neutral'}>{labelOf(STATUSES, f.status)}</Badge>}</div>
          <div className="mt-1.5">{f.role ? <Badge tone="primary" dot={false}>{ROLES.find(([k]) => k === f.role)?.[1]}</Badge> : <span className="text-xs text-ink-3">{ROLES[0][1]}</span>}</div>
          <Left fund={f}/>{fines?.fund_uuid === f.uuid && <LateFineLine now={fines} onOpen={() => setShowFines(true)}/>}<Facts fund={f}/>
          {f.note && <p className="mt-3 mb-0 line-clamp-2 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-ink-2" title={f.note}>{f.note}</p>}
          <div className="mt-auto pt-4"><div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <span className="min-w-0 truncate text-xs text-ink-3">{[stamp(f.updated_at), f.updated_by_name].filter(Boolean).join(' · ')}</span>
            <span className="flex min-w-0 flex-wrap items-center gap-1">
              <Button size="sm" variant="ghost" icon="receipt" onClick={() => setLedgerFund(f)}>Sổ thu chi</Button>
              {f.can_edit && <><Button size="sm" variant="ghost" onClick={() => setMoving(f)}>Điều chỉnh</Button><Button size="sm" square variant="ghost" icon="edit" aria-label={`Sửa ${f.name}`} title="Sửa" onClick={() => edit(f)}/><Button size="sm" square variant="ghost" icon="trash" className="hover:enabled:text-danger!" aria-label={`Xóa ${f.name}`} title="Xóa" onClick={() => void remove(f)}/></>}
            </span>
          </div></div>
        </div>
      </li>)}</ul>}
    {!!funds?.length && <p className="mt-4 mb-0 text-[13px] text-ink-3">{funds.some(f => f.can_edit) ? 'Số dư chỉ đổi bằng Chuyển tiền hoặc Điều chỉnh. Chỉ quỹ gốc được âm.' : 'Bạn chỉ xem. Thay đổi quỹ là việc của Sếp duyệt.'}</p>}
    {moving === 'transfer' ? <TransferDialog funds={usable} onClose={() => setMoving(null)} onDone={moved}/> : moving && <AdjustDialog fund={moving} onClose={() => setMoving(null)} onDone={moved}/>}
    {ledgerFund && <RewardDialog title={`Sổ thu chi · ${ledgerFund.name}`} onClose={() => setLedgerFund(null)}><FundLedger fundUuid={ledgerFund.uuid}/></RewardDialog>}
    {showFines && fines && <RewardDialog title={`Phạt đi muộn · ${fines.fund_name}`} onClose={() => setShowFines(false)}><LateFines first={fines}/></RewardDialog>}
    {open && <RewardDialog title={open === 'new' ? 'Thêm quỹ' : 'Sửa quỹ'} busy={busy} onClose={() => setOpen(null)}>
      <FundForm key={open === 'new' ? 'new' : open.uuid} fund={open === 'new' ? null : open} options={options} busy={busy} error={error} onSave={save} onClose={() => setOpen(null)}/>
    </RewardDialog>}
  </section>
}
