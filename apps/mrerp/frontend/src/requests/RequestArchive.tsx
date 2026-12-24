import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalArchive, ApprovalFile, ApprovalKind, ApprovalRequestDetail } from '../types'
import { Button, Notice, SearchField, Select, Skeleton, StatCard, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { ApprovalChain } from './ApprovalChain'
import { RequestLedger } from './RequestLedger'
import { clock, due, errorText, levelLabel, money, short, typeLine } from './format'
import { ListSkeleton } from './ui'

type Mode = 'day' | 'month' | 'year'
const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
const KIND_ICON: Record<string, 'receipt' | 'coins' | 'signature' | 'more'> = {
  buy_material: 'coins', buy_device: 'receipt', buy_admin: 'receipt', buy_other: 'receipt', advance: 'coins',
  doc_sign: 'signature', proposal: 'signature', general: 'more',
  payment_request: 'receipt', payment_approval: 'receipt', payment: 'receipt', purchase: 'coins', signature: 'signature', other: 'more',
}
const KIND_TONE: Record<string, string> = {
  buy_material: 'warning', buy_device: 'primary', buy_admin: 'info', buy_other: 'info', advance: 'warning',
  doc_sign: 'purple', proposal: 'purple', general: 'neutral',
  payment_request: 'primary', payment: 'primary', payment_approval: 'info', purchase: 'warning', signature: 'purple', other: 'neutral',
}
const DOT: Record<string, string> = { ok: 'bg-success', open: 'bg-primary', bad: 'bg-danger' }

/** Finance-only archive: pick a day, month or year on a calendar; totals by request kind; detail opens in a dialog. */
export function RequestArchive() {
  const now = new Date()
  const [mode, setMode] = useState<Mode>('month')
  const [y, setY] = useState(now.getFullYear())
  const [m, setM] = useState(now.getMonth() + 1)
  const [d, setD] = useState(now.getDate())
  const [kind, setKind] = useState<ApprovalKind | ''>('')
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [data, setData] = useState<ApprovalArchive | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<ApprovalRequestDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)

  const params = useMemo(() => {
    const p = new URLSearchParams({ year: String(y) })
    if (mode !== 'year') p.set('month', String(m))
    if (mode === 'day') p.set('day', String(d))
    if (kind) p.set('kind', kind)
    if (status) p.set('status', status)
    if (query) p.set('q', query)
    return p
  }, [y, m, d, mode, kind, status, query])

  const load = useCallback(() => {
    setError('')
    api.approvalArchive(params).then(setData).catch(reason => setError(errorText(reason, 'Không tải được Lưu trữ.')))
  }, [params])
  useEffect(() => { load() }, [load])

  function shift(step: number) {
    if (mode === 'year') { setY(y + step); return }
    let nm = m + step, ny = y
    if (nm < 1) { nm = 12; ny-- }
    if (nm > 12) { nm = 1; ny++ }
    setM(nm); setY(ny); setD(1)
  }
  async function openDetail(uuid: string) {
    setLoadingDetail(true)
    try { setOpen(await api.approvalRequest(uuid)) } catch (reason) { setError(errorText(reason)) } finally { setLoadingDetail(false) }
  }

  const cells = new Map((data?.calendar ?? []).map(c => [c.key, c]))
  const first = new Date(y, m - 1, 1).getDay()
  const days = new Date(y, m, 0).getDate()
  const label = mode === 'year' ? `Năm ${y}` : mode === 'month' ? `Tháng ${m}/${y}` : `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
  const zip = `/api/v1/approvals/archive/zip/?${params}`
  const years = data?.summary.years ?? [y]
  const isToday = (day: number) => y === now.getFullYear() && m === now.getMonth() + 1 && day === now.getDate()
  const results = data?.results ?? []
  const navButton = 'grid size-9 shrink-0 cursor-pointer place-items-center rounded-ctl! border border-line-2 bg-surface text-ink-2 shadow-xs hover:bg-surface-2 hover:text-ink'

  return <div className="grid min-w-0 gap-4">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><p className="text-[15px] font-semibold text-ink tabular-nums">{label}</p>
      {data && <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-3">
        {data.summary.by_group.map(g => <span key={g.group}>{g.label}: <strong className="font-semibold text-ink-2 tabular-nums">{g.count} · {short(g.amount)}</strong></span>)}
        {data.summary.resources.length > 0 && <span>Số lượng theo loại: <strong className="font-semibold text-ink-2">{data.summary.resources.map(r => `${r.name} ${r.quantity}`).join(', ')}</strong></span>}
      </p>}</div>
    {error && <Notice onClose={() => setError('')}><span className="flex flex-wrap items-center justify-between gap-3">{error}<Button size="xs" onClick={load}>Thử lại</Button></span></Notice>}
    <div role="group" aria-label="Theo loại yêu cầu" className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:gap-2.5">
      {data ? data.summary.by_kind.map(item => <StatCard key={item.kind} icon={KIND_ICON[item.kind] ?? 'more'} tone={KIND_TONE[item.kind] ?? 'neutral'} label={item.label} value={item.count}
        hint={short(item.amount)} active={kind === item.kind} onClick={() => setKind(kind === item.kind ? '' : item.kind)}/>)
        : [0, 1, 2, 3].map(i => <Skeleton key={i} className="h-[104px] rounded-card"/>)}
    </div>
    <div className="grid items-start gap-4 lg:grid-cols-[288px_minmax(0,1fr)]">
      <div className={cx(surface, 'grid gap-3 p-4 lg:sticky lg:top-4')}>
        <div role="group" aria-label="Phạm vi" className="grid h-9 grid-cols-3 gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5">{(['day', 'month', 'year'] as Mode[]).map(v => <button key={v} type="button" aria-pressed={mode === v} onClick={() => setMode(v)}
          className={cx('cursor-pointer rounded-md! text-[13px] font-medium transition-colors', mode === v ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-2 hover:text-ink')}>{v === 'day' ? 'Ngày' : v === 'month' ? 'Tháng' : 'Năm'}</button>)}</div>
        <div className="flex items-center gap-1.5">
          <button type="button" className={navButton} aria-label="Trước" onClick={() => shift(-1)}><AppIcon name="chevronLeft" size={16}/></button>
          <div className="flex min-w-0 flex-1 gap-1.5 [&>span]:min-w-0 [&>span]:flex-1 [&>span>button]:w-full">
            {mode !== 'year' && <Select aria-label="Tháng" value={m} onChange={e => { setM(Number(e.target.value)); setD(1) }}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>Tháng {i + 1}</option>)}</Select>}
            <Select aria-label="Năm" value={y} onChange={e => setY(Number(e.target.value))}>{years.map(v => <option key={v} value={v}>{v}</option>)}</Select>
          </div>
          <button type="button" className={navButton} aria-label="Sau" onClick={() => shift(1)}><AppIcon name="chevronRight" size={16}/></button>
        </div>
        {mode === 'year'
          ? <div className="grid grid-cols-3 gap-1.5">{Array.from({ length: 12 }, (_, i) => { const c = cells.get(i + 1); return <button key={i} type="button" disabled={!c} onClick={() => { setM(i + 1); setMode('month') }}
              className={cx('grid h-14 cursor-pointer place-content-center justify-items-center gap-0.5 rounded-lg! border text-[13px] font-medium disabled:cursor-default', c ? 'border-line bg-surface-2 text-ink hover:border-primary' : 'border-transparent text-ink-3 opacity-60')}>
              Th {i + 1}<small className="text-[11px] font-normal text-ink-3 tabular-nums">{c?.count ?? '–'}</small></button> })}</div>
          : <div className="grid grid-cols-7 gap-0.5">{WD.map(w => <span key={w} className="py-1 text-center text-[11px] font-medium text-ink-3">{w}</span>)}{Array.from({ length: first }, (_, i) => <span key={`b${i}`}/>)}
            {Array.from({ length: days }, (_, i) => { const day = i + 1, c = cells.get(day), on = mode === 'day' && d === day
              return <button key={day} type="button" disabled={!c} aria-pressed={on} aria-label={`Ngày ${day}: ${c?.count ?? 0} yêu cầu`} onClick={() => { setD(day); setMode('day') }}
                className={cx('relative grid aspect-square cursor-pointer place-content-center justify-items-center gap-0.5 rounded-lg! border text-[13px] tabular-nums transition-colors disabled:cursor-default',
                  on ? 'border-primary bg-primary font-semibold text-white' : c ? cx('border-line font-semibold text-ink hover:border-primary', mode === 'month' ? 'bg-primary-transparent' : 'bg-surface-2') : 'border-transparent text-ink-3/70',
                  isToday(day) && !on && 'ring-1 ring-ink ring-inset')}>
                <span>{day}</span>{c && <small className="flex items-center gap-0.5 text-[9px] leading-none font-medium opacity-90"><i className={cx('size-1.5 rounded-full', on ? 'bg-white' : DOT[c.tone])}/>{c.count}</small>}</button> })}</div>}
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-3"><span className="inline-flex items-center gap-1"><i className="size-1.5 rounded-full bg-success"/>Đã duyệt</span><span className="inline-flex items-center gap-1"><i className="size-1.5 rounded-full bg-primary"/>Đang xử lý</span><span className="inline-flex items-center gap-1"><i className="size-1.5 rounded-full bg-danger"/>Từ chối / huỷ</span></p>
        <Button className="w-full" icon="calendar" onClick={() => { setY(now.getFullYear()); setM(now.getMonth() + 1); setD(now.getDate()); setMode('day') }}>Hôm nay</Button>
      </div>
      <div className={cx(surface, 'min-w-0 overflow-hidden')}>
        <form className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3" onSubmit={e => { e.preventDefault(); setQuery(q.trim()) }}>
          <SearchField wrapperClassName="min-w-0 flex-[1_1_220px]" aria-label="Tìm" placeholder="Tìm mã, nội dung, người tạo, tên tệp" value={q} onChange={e => setQ(e.target.value)} onBlur={() => setQuery(q.trim())} />
          <Select aria-label="Trạng thái" value={status} onChange={e => setStatus(e.target.value)}><option value="">Mọi trạng thái</option><option value="approved">Đã duyệt</option><option value="open">Đang xử lý</option><option value="cancelled">Đã huỷ</option></Select>
        </form>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line bg-surface-2/60 px-4 py-2 text-xs text-ink-3"><strong className="font-semibold text-ink tabular-nums">{results.length} yêu cầu</strong>
          {kind && <span>· {data?.summary.by_kind.find(k => k.kind === kind)?.label} <button type="button" className="cursor-pointer font-medium text-primary hover:underline" onClick={() => setKind('')}>bỏ lọc</button></span>}
          <span className="tabular-nums">· {results.reduce((s, r) => s + r.file_count, 0)} tệp</span>
          {results.length > 0 && <a className="ml-auto inline-flex items-center gap-1 font-medium text-primary hover:underline" href={zip}><AppIcon name="download" size={14}/>Tải bằng chứng (.zip)</a>}</p>
        {data?.truncated && <p className="border-b border-warning/20 bg-warning-transparent px-4 py-2 text-xs text-warning">Chỉ hiện 500 yêu cầu mới nhất. Chọn kỳ nhỏ hơn để xem đủ.</p>}
        <div className="overflow-auto lg:max-h-[calc(100vh-360px)]">{data ? <RequestLedger rows={results} selected={open?.uuid ?? null} onSelect={openDetail} groupByDay empty={{ title: 'Không có yêu cầu nào', text: 'Chọn ngày, tháng hoặc năm khác trên lịch.' }}/> : <ListSkeleton/>}</div>
        {loadingDetail && <p className="border-t border-line px-4 py-2 text-xs text-ink-3" role="status">Đang mở yêu cầu…</p>}
      </div>
    </div>
    {open && <RequestDialog item={open} onClose={() => setOpen(null)}/>}
  </div>
}

/** Popup: what the requester filled in, their text and evidence images (click to enlarge), and the approval path.
 *  A native <dialog class="rq-dialog"> (top layer, focus trap, Esc); the e2e suite locates it by that class. */
function RequestDialog({ item, onClose }: { item: ApprovalRequestDetail; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [zoom, setZoom] = useState<ApprovalFile | null>(null)
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const dialog = ref.current!
    dialog.showModal()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { dialog.close(); document.body.style.overflow = overflow; opener?.focus() }
  }, [])
  const resends = item.decisions.filter(x => x.action === 'resubmit' && x.note)
  const facts: [string, string][] = [
    ['Người tạo', `${item.requester.name} · ${item.requester.code}`],
    ['Gửi lúc', clock(item.sent_at)],
    ['Loại', typeLine(item)],
    ...(item.resource_type ? [['Tài nguyên', `${item.resource_type.name} × ${item.quantity}`] as [string, string]] : []),
    [item.already_paid ? 'Ngày đã chi' : item.kind === 'payment_request' || item.kind === 'payment_approval' ? 'Ngày cần thanh toán' : 'Ngày cần xử lý', due(item).text],
    ...(item.level ? [['Mức độ', levelLabel(item.level)] as [string, string]] : []),
  ]
  const h3 = 'mb-2.5 text-xs font-semibold tracking-wide text-ink-3 uppercase'
  return <dialog ref={ref} className="rq-dialog m-auto h-auto max-h-[calc(100dvh-32px)] w-[min(960px,calc(100vw-32px))] max-w-none overflow-hidden rounded-2xl border border-line bg-surface p-0 text-ink shadow-pop backdrop:bg-[rgba(16,24,40,.45)] backdrop:backdrop-blur-[2px] open:flex open:flex-col"
    aria-labelledby="rq-dialog-title" onCancel={e => { e.preventDefault(); if (zoom) setZoom(null); else onClose() }}
    onClick={e => { if (e.target === ref.current) onClose() }}>
    <div className="flex min-h-0 flex-1 animate-pop-in flex-col">
      <header className="relative flex shrink-0 flex-wrap items-start gap-4 overflow-hidden border-b border-line px-6 py-5 max-sm:px-4">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_srgb,var(--color-primary)_14%,transparent),transparent_60%)]" aria-hidden="true"/>
        <div className="relative grid min-w-0 flex-1 gap-1"><small className="text-xs text-ink-3"><span className="font-mono">{item.code}</span> · {item.status_label}</small><h2 id="rq-dialog-title" className="text-xl leading-snug font-semibold text-ink [overflow-wrap:anywhere]">{item.title}</h2></div>
        {item.amount != null && <p className="relative grid text-right max-sm:order-3 max-sm:w-full max-sm:text-left"><small className="text-xs text-ink-3">Số tiền</small><span className="text-2xl font-semibold tracking-tight text-ink tabular-nums">{money(item.amount)}</span></p>}
        <button type="button" className="relative grid size-9 cursor-pointer place-items-center rounded-ctl! text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Đóng" onClick={onClose}><AppIcon name="close" size={18}/></button>
      </header>
      <div className="grid min-h-0 flex-1 overflow-x-hidden overflow-y-auto md:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid min-w-0 content-start gap-6 px-6 py-5 max-sm:px-4">
          <section><h3 className={h3}>Nhân sự đã điền</h3><dl className="grid grid-cols-3 gap-px overflow-hidden rounded-card border border-line bg-line max-sm:grid-cols-2">{facts.map(([k, v]) => <div key={k} className="grid content-start gap-0.5 bg-surface px-3 py-2.5"><dt className="text-xs text-ink-3">{k}</dt><dd className="text-[13px] font-medium text-ink [overflow-wrap:anywhere]">{v}</dd></div>)}</dl></section>
          <section className="grid gap-2"><h3 className={cx(h3, 'mb-0.5')}>Nội dung</h3>{item.content ? <p className="rounded-card bg-surface-2 px-4 py-3 text-sm whitespace-pre-wrap text-ink-2 ring-1 ring-line ring-inset [overflow-wrap:anywhere]">{item.content}</p> : <p className="rounded-card bg-surface-2 px-4 py-3 text-sm text-ink-3 ring-1 ring-line ring-inset">Không ghi nội dung</p>}
            {resends.map(x => <p key={x.created_at} className="rounded-card bg-surface-2 px-4 py-3 text-sm whitespace-pre-wrap text-ink-2 ring-1 ring-line ring-inset [overflow-wrap:anywhere]"><small className="mb-1 block text-xs font-medium text-ink-3">Bổ sung khi trình lại lần {x.round} · {clock(x.created_at)}</small>{x.note}</p>)}</section>
          <section><h3 className={h3}>Ảnh bằng chứng · {item.files.length}</h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">{item.files.map(f => f.preview_url
              ? <button key={f.uuid} type="button" className="rq-shot group grid cursor-pointer gap-0 overflow-hidden rounded-card border border-line bg-surface text-left transition-[border-color,box-shadow] hover:border-line-2 hover:shadow-card" onClick={() => setZoom(f)} aria-label={`Phóng to ${f.name}`}>
                  <img src={f.preview_url} alt={f.name} loading="lazy" className="block aspect-[3/4] w-full bg-surface-2 object-cover"/><span className="flex items-center gap-1.5 truncate border-t border-line px-2.5 py-2 text-xs font-medium text-ink-2"><AppIcon name="zoom" size={14}/>{f.name}</span></button>
              : <a key={f.uuid} className="rq-shot grid overflow-hidden rounded-card border border-line bg-surface text-left hover:border-line-2 hover:shadow-card" href={f.download_url}><span className="grid aspect-[3/4] place-items-center bg-surface-2 text-ink-3"><AppIcon name="documents" size={28}/></span><span className="flex items-center gap-1.5 truncate border-t border-line px-2.5 py-2 text-xs font-medium text-ink-2"><AppIcon name="download" size={14}/>{f.name}</span></a>)}</div>
          </section>
        </div>
        <aside className="border-line bg-surface-2/60 px-5 py-5 max-md:border-t md:border-l"><h3 className={h3}>Đường duyệt</h3><ApprovalChain item={item}/></aside>
      </div>
    </div>
    {zoom && <div className="fixed inset-0 z-10 grid animate-pop-in place-items-center bg-[rgba(9,9,9,.85)] p-6" role="dialog" aria-label={zoom.name} onClick={e => { if (e.target === e.currentTarget) setZoom(null) }}>
      <figure className="grid justify-items-center gap-3"><img src={zoom.preview_url ?? ''} alt={zoom.name} className="max-h-[calc(100dvh-120px)] max-w-[min(720px,100%)] rounded-lg bg-white shadow-pop"/>
        <figcaption className="flex flex-wrap items-center justify-center gap-2 text-xs text-white">{zoom.name}<a className="inline-flex h-8 items-center rounded-ctl border border-white/30 px-3 font-medium text-white hover:bg-white/10" href={zoom.download_url}>Tải</a><Button size="sm" variant="primary" onClick={() => setZoom(null)}>Đóng</Button></figcaption></figure>
    </div>}
  </dialog>
}
