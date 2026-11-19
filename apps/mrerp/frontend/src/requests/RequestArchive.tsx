import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalArchive, ApprovalFile, ApprovalKind, ApprovalRequestDetail } from '../types'
import { ApprovalChain } from './ApprovalChain'
import { RequestLedger } from './RequestLedger'
import { clock, due, errorText, levelLabel, money, short, typeLine } from './format'

type Mode = 'day' | 'month' | 'year'
const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']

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

  return <div className="rq-archive">
    <p className="rq-crumb"><strong>{label}</strong></p>
    {error && <div className="alert alert--error" role="alert">{error}<button className="secondary-button" onClick={load}>Thử lại</button></div>}
    <div className="rq-sum" role="group" aria-label="Theo loại yêu cầu">
      {(data?.summary.by_kind ?? []).map(item => <button key={item.kind} aria-pressed={kind === item.kind} onClick={() => setKind(kind === item.kind ? '' : item.kind)}>
        <small>{item.label}</small><strong>{item.count}</strong><span>{short(item.amount)}</span></button>)}
    </div>
    {data && <p className="rq-split">
      {data.summary.by_group.map(g => <span key={g.group}>{g.label}: <strong>{g.count} · {short(g.amount)}</strong></span>)}
      {data.summary.resources.length > 0 && <span>Số lượng theo loại: <strong>{data.summary.resources.map(r => `${r.name} ${r.quantity}`).join(', ')}</strong></span>}
    </p>}
    <div className="rq-arc">
      <div className="rq-cal">
        <div className="rq-seg" role="group" aria-label="Phạm vi">{(['day', 'month', 'year'] as Mode[]).map(v => <button key={v} aria-pressed={mode === v} onClick={() => setMode(v)}>{v === 'day' ? 'Ngày' : v === 'month' ? 'Tháng' : 'Năm'}</button>)}</div>
        <div className="rq-cal-head">
          <button aria-label="Trước" onClick={() => shift(-1)}><AppIcon name="chevronLeft" size={16}/></button>
          {mode !== 'year' && <select aria-label="Tháng" value={m} onChange={e => { setM(Number(e.target.value)); setD(1) }}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>Tháng {i + 1}</option>)}</select>}
          <select aria-label="Năm" value={y} onChange={e => setY(Number(e.target.value))}>{years.map(v => <option key={v} value={v}>{v}</option>)}</select>
          <button aria-label="Sau" onClick={() => shift(1)}><AppIcon name="chevronRight" size={16}/></button>
        </div>
        {mode === 'year'
          ? <div className="rq-months">{Array.from({ length: 12 }, (_, i) => { const c = cells.get(i + 1); return <button key={i} className={c ? '' : 'none'} disabled={!c} onClick={() => { setM(i + 1); setMode('month') }}>Th {i + 1}<small>{c?.count ?? '–'}</small></button> })}</div>
          : <div className="rq-days">{WD.map(w => <span key={w} className="wd">{w}</span>)}{Array.from({ length: first }, (_, i) => <span key={`b${i}`}/>)}
            {Array.from({ length: days }, (_, i) => { const day = i + 1, c = cells.get(day)
              return <button key={day} className={`${c ? 'has' : 'none'} ${isToday(day) ? 'today' : ''} ${mode === 'month' && c ? 'in' : ''}`} disabled={!c}
                aria-pressed={mode === 'day' && d === day} aria-label={`Ngày ${day}: ${c?.count ?? 0} yêu cầu`} onClick={() => { setD(day); setMode('day') }}>
                <span>{day}</span>{c && <small><i className={c.tone}/>{c.count}</small>}</button> })}</div>}
        <p className="rq-legend"><span><i className="ok"/>Đã duyệt</span><span><i className="open"/>Đang xử lý</span><span><i className="bad"/>Từ chối / huỷ</span></p>
        <button className="secondary-button rq-full" onClick={() => { setY(now.getFullYear()); setM(now.getMonth() + 1); setD(now.getDate()); setMode('day') }}>Hôm nay</button>
      </div>
      <div className="rq-arc-main">
        <form className="rq-tools" onSubmit={e => { e.preventDefault(); setQuery(q.trim()) }}>
          <input aria-label="Tìm" placeholder="Tìm mã, nội dung, người tạo, tên tệp" value={q} onChange={e => setQ(e.target.value)} onBlur={() => setQuery(q.trim())} />
          <select aria-label="Trạng thái" value={status} onChange={e => setStatus(e.target.value)}><option value="">Mọi trạng thái</option><option value="approved">Đã duyệt</option><option value="open">Đang xử lý</option><option value="cancelled">Đã huỷ</option></select>
        </form>
        <p className="rq-crumb"><strong>{results.length} yêu cầu</strong>{kind && <span> · {data?.summary.by_kind.find(k => k.kind === kind)?.label} <button className="text-button" onClick={() => setKind('')}>bỏ lọc</button></span>}
          <span> · {results.reduce((s, r) => s + r.file_count, 0)} tệp</span>{results.length > 0 && <a className="rq-link" href={zip}><AppIcon name="download" size={14}/>Tải bằng chứng (.zip)</a>}</p>
        {data?.truncated && <p className="rq-muted">Chỉ hiện 500 yêu cầu mới nhất. Chọn kỳ nhỏ hơn để xem đủ.</p>}
        <div className="rq-ledger">{data ? <RequestLedger rows={results} selected={open?.uuid ?? null} onSelect={openDetail} groupByDay empty={{ title: 'Không có yêu cầu nào', text: 'Chọn ngày, tháng hoặc năm khác trên lịch.' }}/> : <div className="phase3-loading" role="status"><span className="visually-hidden">Đang tải…</span><span/><span/><span/></div>}</div>
        {loadingDetail && <p className="rq-muted" role="status">Đang mở yêu cầu…</p>}
      </div>
    </div>
    {open && <RequestDialog item={open} onClose={() => setOpen(null)}/>}
  </div>
}

/** Popup: what the requester filled in, their text and evidence images (click to enlarge), and the approval path. */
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
    [item.kind === 'payment_request' || item.kind === 'payment_approval' ? 'Ngày cần thanh toán' : 'Ngày cần xử lý', due(item).text],
    ...(item.level ? [['Mức độ', levelLabel(item.level)] as [string, string]] : []),
  ]
  return <dialog ref={ref} className="rq-dialog" aria-labelledby="rq-dialog-title" onCancel={e => { e.preventDefault(); if (zoom) setZoom(null); else onClose() }}
    onClick={e => { if (e.target === ref.current) onClose() }}>
    <header className="rq-dialog-head">
      <div><small>{item.code} · {item.status_label}</small><h2 id="rq-dialog-title">{item.title}</h2></div>
      {item.amount != null && <p className="rq-money"><small>Số tiền</small>{money(item.amount)}</p>}
      <button className="rq-x" aria-label="Đóng" onClick={onClose}><AppIcon name="close" size={18}/></button>
    </header>
    <div className="rq-dialog-body">
      <div className="rq-dialog-main">
        <section><h3>Nhân sự đã điền</h3><dl className="rq-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
        <section><h3>Nội dung</h3>{item.content ? <p className="rq-quote">{item.content}</p> : <p className="rq-quote rq-muted">Không ghi nội dung (phê duyệt thanh toán chỉ cần chứng từ).</p>}
          {resends.map(x => <p key={x.created_at} className="rq-quote"><small>Bổ sung khi trình lại lần {x.round} · {clock(x.created_at)}</small>{x.note}</p>)}</section>
        <section><h3>Ảnh bằng chứng · {item.files.length}</h3>
          <div className="rq-gallery">{item.files.map(f => f.preview_url
            ? <button key={f.uuid} className="rq-shot" onClick={() => setZoom(f)} aria-label={`Phóng to ${f.name}`}><img src={f.preview_url} alt={f.name} loading="lazy"/><span><AppIcon name="zoom" size={14}/>{f.name}</span></button>
            : <a key={f.uuid} className="rq-shot rq-doc" href={f.download_url}><span className="rq-doc-icon"><AppIcon name="documents" size={28}/></span><span><AppIcon name="download" size={14}/>{f.name}</span></a>)}</div>
        </section>
      </div>
      <aside className="rq-dialog-side"><h3>Đường duyệt</h3><ApprovalChain item={item}/></aside>
    </div>
    {zoom && <div className="rq-zoom" role="dialog" aria-label={zoom.name} onClick={e => { if (e.target === e.currentTarget) setZoom(null) }}>
      <figure><img src={zoom.preview_url ?? ''} alt={zoom.name}/><figcaption>{zoom.name}<a className="secondary-button" href={zoom.download_url}>Tải</a><button className="primary-button" onClick={() => setZoom(null)}>Đóng</button></figcaption></figure>
    </div>}
  </dialog>
}
