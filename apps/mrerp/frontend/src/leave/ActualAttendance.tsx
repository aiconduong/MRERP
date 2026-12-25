import { useEffect, useRef, useState } from 'react'
import { request } from '../api'
import type { Session } from '../types'
import { AppIcon } from '../components/AppIcon'
import { cx } from '../ui/tw'
import { Combobox } from '../ui/combobox'
import { Button, EmptyState, Notice, Skeleton, surface, Select } from '../ui/kit'
import { fileButton, fieldLabel, gridCell, gridFirst, gridHead, gridTable, gridWrap, input, note } from './ui'

type Day = { date: string; punches: (string | null)[]; workdays: string | null; hours: string | null; late: string | null; early: string | null; overtime1: string | null; overtime2: string | null; overtime3: string | null; imported_at?: string }
type Member = { uuid: string; code: string; name: string; team: string; days: Day[]; totals: Omit<Day, 'date' | 'punches'>; incomplete: boolean }
type Source = { month: string; team_uuid?: string; team_name?: string; employees: { code: string; name: string; rows: Day[] }[]; row_count: number; errors: string[] }
type Batch = { uuid: string; filename: string; month: string; created_at: string; committed_at: string | null; row_count: number; replaced_count: number; imported_by: string }
type Preview = Batch & { source: Source; mappings: Record<string, string>; employee_options: { uuid: string; code: string; name: string; team: string }[]; existing_days: Record<string, string[]> }
const base = '/api/v1/leave/'
const value = (text: string | null | undefined) => text == null ? '—' : new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 8 }).format(Number(text))
const when = (text: string) => new Date(text).toLocaleString('vi-VN')

export function ActualAttendance({ session, onOpenSource, initialMonth, ownOnly=false }: { session: Session; onOpenSource?: () => void; initialMonth?: string; ownOnly?: boolean }) {
  const canImport = session.capabilities?.includes('leave_domain.import_attendance')
  const now = new Date()
  const [month, setMonth] = useState(initialMonth ?? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`)
  const [members, setMembers] = useState<Member[]>([])
  const [search, setSearch] = useState('')
  const [team, setTeam] = useState('')
  const [teams, setTeams] = useState<{uuid:string;name:string}[]>([])
  const [importTeam, setImportTeam] = useState('')
  const [sourceFile, setSourceFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [replace, setReplace] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [history, setHistory] = useState<Batch[]>([])
  const [selected, setSelected] = useState<{ member: string; day: Day } | null>(null)
  const [refresh, setRefresh] = useState(0)
  const detail = useRef<HTMLDivElement>(null)
  const dayTrigger = useRef<HTMLButtonElement | null>(null)
  function changeMonth(next: string) {
    setLoading(true); setError(''); setSelected(null); setTeam(''); setMonth(next)
  }
  useEffect(() => {
    let active = true
    request<{ employees: Member[] }>(`${base}actual-attendance/?month=${encodeURIComponent(month)}`)
      .then(data => { if (active) setMembers(data.employees) })
      .catch(reason => { if (active) { setMembers([]); setError(String(reason.message)) } })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [month, refresh])
  useEffect(() => {
    if (!canImport) return
    let active = true
    request<{uuid:string;name:string}[]>(`${base}attendance-imports/options/`).then(data => { if(active) {setTeams(data);setImportTeam(current=>current || data[0]?.uuid || '')} }).catch(reason=>{if(active)setError(reason.message)})
    request<Batch[]>(`${base}attendance-imports/`).then(data => { if (active) setHistory(data) }).catch(reason => { if (active) setError(reason.message) })
    return () => { active = false }
  }, [canImport, refresh])
  useEffect(() => { if (selected) detail.current?.focus() }, [selected])

  async function upload(file?: File) {
    if (!file) return
    setBusy(true); setError(''); setNotice(''); setPreview(null)
    try {
      const form = new FormData(); form.append('file', file); form.append('team_uuid', importTeam); form.append('month', month)
      const result = await request<Preview>(`${base}attendance-imports/preview/`, { method: 'POST', body: form })
      setPreview(result); setSourceFile(file); setMapping(result.mappings); setReplace(false)
      if (month !== result.month) changeMonth(result.month)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không đọc được file.') }
    finally { setBusy(false) }
  }
  const conflicts = preview?.source.employees.reduce((sum, e) => sum + e.rows.filter(d => preview.existing_days[mapping[e.code]]?.includes(d.date)).length, 0) ?? 0
  const complete = preview && preview.source.employees.every(e => preview.employee_options.some(o => o.uuid === mapping[e.code])) && new Set(Object.values(mapping).filter(Boolean)).size === preview.source.employees.length
  async function commit() {
    if (!preview) return
    setBusy(true); setError('')
    try {
      const result = await request<Batch>(`${base}attendance-imports/${preview.uuid}/commit/`, { method: 'POST', body: JSON.stringify({ mappings: mapping, replace_existing: replace }) })
      changeMonth(result.month); setPreview(null); setRefresh(n => n + 1)
      setNotice(`Đã nhập ${result.row_count} dòng chấm công tháng ${result.month}${result.replaced_count ? `, thay thế ${result.replaced_count} dòng cũ` : ''}.`)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không nhập được bảng công.') }
    finally { setBusy(false) }
  }
  const days = Array.from({ length: new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
  const visible = members.filter(m => (!team || m.team === team) && `${m.code} ${m.name}`.toLocaleLowerCase('vi-VN').includes(search.toLocaleLowerCase('vi-VN')))
  const weekday = (d: string) => new Intl.DateTimeFormat('vi-VN', { weekday: 'short' }).format(new Date(`${d}T00:00:00`))
  const sunday = (d: string) => new Date(`${d}T00:00:00`).getDay() === 0
  const dayHead = (d: string, i: number) => <th scope="col" key={d} className={cx(gridHead, 'h-11 w-11 min-w-11 px-0 leading-tight', sunday(d) && 'text-danger')}>{i + 1}<small className="block text-[10px] font-normal text-ink-3">{weekday(d)}</small></th>
  const unmatchedCount = preview ? preview.source.employees.filter(e => !preview.employee_options.some(o => o.uuid === mapping[e.code])).length : 0
  return <section className="tw grid min-w-0 gap-4" aria-label="Chấm công từ file HR">
    <div className="flex flex-wrap items-end justify-between gap-3"><div className="grid gap-0.5"><h2 className={cx('font-semibold text-ink', ownOnly ? 'text-[15px]' : 'text-lg')}>{ownOnly?'Công của tôi':'Bảng công cả tháng'}</h2><p className="text-[13px] text-ink-3">{canImport?'Chọn Team, nhập Excel và kiểm tra công trước khi cập nhật.':'Số công từng ngày do HR cập nhật từ Excel.'}</p></div>{!ownOnly&&<label className={fieldLabel}>Tháng chấm công<input className={cx(input, 'w-44 tabular-nums')} type="month" value={month} disabled={busy || Boolean(preview)} onChange={e => { if (e.target.value && e.target.value !== month) changeMonth(e.target.value) }} /></label>}</div>
    {notice && <Notice tone="success">{notice}</Notice>}
    {error && <Notice>{error}</Notice>}
    {canImport && <div className={cx(surface, 'flex flex-wrap items-end justify-between gap-3 px-4 py-3 max-sm:grid max-sm:grid-cols-1')}>
      <label className={fieldLabel}>Team nhập công<Combobox wrapperClassName="w-60 max-sm:w-full" aria-label="Team nhập công" placeholder="Chọn Team…" display={importTeam?(teams.find(t=>t.uuid===importTeam)?.name??''):''} value={importTeam||'none'} disabled={busy || Boolean(preview)} groups={[{label:'Team',options:[{value:'none',label:'Chọn Team…'},...teams.map(t=>({value:t.uuid,label:t.name}))]}]} onValueChange={val=>setImportTeam(val==='none'||!val?'':val)}/></label>
      <div className="flex flex-wrap items-center gap-2 max-sm:grid max-sm:grid-cols-1"><label className={fileButton}><AppIcon name="upload" size={16}/>{busy ? 'Đang xử lý…' : 'Nhập Excel'}<input aria-label="Chọn file Excel" type="file" accept=".xlsx" disabled={busy || !importTeam || Boolean(preview)} onChange={e => { void upload(e.target.files?.[0]); e.target.value = '' }} /></label>{onOpenSource&&<Button disabled={busy || Boolean(preview)} onClick={onOpenSource}>Đăng ảnh / xem file gốc</Button>}</div>
    </div>}
    {preview && <section className={cx(surface, 'grid min-w-0 gap-3 p-4')} aria-label="Xem trước nhập công">
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="grid min-w-0 gap-0.5"><h3 className="text-[15px] font-semibold text-ink">Xem trước tháng {preview.month}</h3><p className="text-xs [overflow-wrap:anywhere] text-ink-3">{preview.source.team_name} · {preview.filename} · {preview.source.employees.length} nhân sự</p></div><Button size="sm" icon="download" onClick={()=>{if(sourceFile){const url=URL.createObjectURL(sourceFile);const a=document.createElement('a');a.href=url;a.download=sourceFile.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}}}>Tải file vừa chọn</Button></div>
      <p className="text-[13px] text-ink-2">Ghép các dòng chưa khớp.</p>
      {preview.source.errors.length > 0 && <div className="rounded-ctl border border-danger/20 bg-danger-transparent px-3.5 py-2.5 text-sm text-danger" role="alert"><strong className="font-semibold">File còn lỗi, chưa thể nhập</strong><ul className="mt-1 list-disc! pl-5! text-[13px]">{preview.source.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
      <p className="text-xs text-ink-3 md:hidden">Cuộn ngang bảng để xem đủ các ngày và tổng công.</p>
      <div className={cx(gridWrap, 'max-h-[65vh]')} tabIndex={0} aria-label="Xem trước công cả tháng, cuộn ngang để xem các ngày"><table className={gridTable}><thead><tr><th scope="col" className={cx(gridHead, 'left-0 z-[3] min-w-44 text-left shadow-[1px_0_0_var(--color-line)]')}>Họ và tên trong file</th><th scope="col" className={cx(gridHead, 'min-w-48 text-left')}>Nhân sự ERP</th>{days.map(dayHead)}<th scope="col" className={cx(gridHead, 'right-0 z-[3] min-w-20 border-r-0 shadow-[-1px_0_0_var(--color-line)]')}>Tổng công</th></tr></thead><tbody>{preview.source.employees.map(e=>{
        const matched=preview.employee_options.find(o=>o.uuid===mapping[e.code]); const saved=Boolean(preview.mappings[e.code]);
        return <tr key={e.code} className={cx('group', !matched && 'actual-unmatched')}><th scope="row" className={cx(gridFirst, 'max-w-48 min-w-44 group-hover:bg-surface-2', !matched && 'bg-warning-transparent!')}><strong className="block truncate text-[13px] font-semibold text-ink">{e.name}</strong><small className="block text-[11px] font-normal text-ink-3">Mã chấm công {e.code}</small></th><td className={cx(gridCell, 'max-w-56 min-w-48 px-2 py-1.5 text-left', !matched && 'bg-warning-transparent')}>{matched&&saved?<span className="grid gap-0.5"><strong className="truncate text-[13px] font-semibold text-ink">{matched.name}</strong><small className="inline-flex items-center gap-1 text-[11px] text-success"><AppIcon name="check" size={12}/>{matched.code} · Đã khớp</small></span>:<Select className="h-8 w-full min-w-0 cursor-pointer rounded-ctl! border border-line-2! bg-surface px-2 text-xs text-ink outline-none! focus:border-primary! focus:shadow-ring disabled:bg-surface-2" aria-label={`Ghép mã ${e.code}`} disabled={busy || saved} value={matched?.uuid??''} onChange={event=>{setMapping({...mapping,[e.code]:event.target.value});setReplace(false)}}><option value="">Chọn nhân sự…</option>{preview.employee_options.map(o=><option key={o.uuid} value={o.uuid} disabled={Object.entries(mapping).some(([code,id])=>code!==e.code&&id===o.uuid)}>{o.code} · {o.name}</option>)}</Select>}{saved&&!matched&&<small className="mt-1 block text-[11px] text-warning">Liên kết đã lưu thuộc Team khác. Kiểm tra lại Team/file.</small>}</td>{days.map(d=><td key={d} className={cx(gridCell, 'group-hover:bg-surface-2', sunday(d) && 'bg-surface-2', !matched && 'bg-warning-transparent')}>{value(e.rows.find(r=>r.date===d)?.workdays)}</td>)}<td className={cx(gridCell, 'sticky right-0 z-[1] border-r-0 bg-surface px-2 font-semibold text-ink shadow-[-1px_0_0_var(--color-line)] group-hover:bg-surface-2')}>{value(e.rows.some(r=>r.workdays!==null)?String(e.rows.reduce((sum,r)=>sum+Number(r.workdays??0),0)):null)}</td></tr>
      })}</tbody></table></div>
      <p className={note}>— chưa có số công</p>
      {conflicts > 0 && <label className="flex items-start gap-2.5 rounded-ctl border border-warning/25 bg-warning-transparent px-3.5 py-2.5 text-[13px] text-ink"><input className="mt-0.5 size-4 shrink-0 accent-primary" type="checkbox" checked={replace} disabled={busy} onChange={e => setReplace(e.target.checked)} />Tôi xác nhận thay thế {conflicts} ngày đã có bằng dữ liệu trong file này. Lịch sử nhập cũ được giữ lại.</label>}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3 max-sm:[&>button]:flex-1"><span className={cx('mr-auto text-[13px] font-medium max-sm:basis-full', unmatchedCount ? 'text-warning' : 'text-success')}>{unmatchedCount} dòng chưa khớp</span><Button disabled={busy} onClick={()=>{setPreview(null);setSourceFile(null)}}>Hủy nhập</Button><Button variant="primary" disabled={busy || !complete || preview.source.errors.length > 0 || (conflicts > 0 && !replace)} onClick={() => void commit()}>{busy ? 'Đang nhập…' : 'Xác nhận cập nhật công'}</Button></div>
    </section>}
    {!preview && <div className={cx(!ownOnly && surface, 'grid min-w-0 gap-3', !ownOnly && 'p-4')}>{!ownOnly&&<div className="flex flex-wrap items-end gap-3 max-sm:grid max-sm:grid-cols-1"><label className={fieldLabel}>Tìm nhân sự<input className={cx(input, 'w-64 max-sm:w-full')} placeholder="Tên hoặc mã nhân sự" value={search} onChange={e => setSearch(e.target.value)} /></label><label className={fieldLabel}>Team<Select className={cx(input, 'w-56 cursor-pointer max-sm:w-full')} value={team} onChange={e => setTeam(e.target.value)}><option value="">Tất cả Team được xem</option>{[...new Set(members.map(m => m.team))].map(t => <option key={t}>{t}</option>)}</Select></label><span className="ml-auto pb-2 text-xs text-ink-3 tabular-nums max-sm:ml-0 max-sm:pb-0"><b className="font-semibold text-ink-2">{visible.length}</b> nhân sự · Đơn vị: ngày công</span></div>}
    <p className="text-xs text-ink-3 md:hidden">Cuộn ngang bảng để xem đủ các ngày và tổng công.</p>
    {loading ? <div role="status" aria-label="Đang tải bảng công…" className="grid gap-2"><span className="sr-only">Đang tải bảng công…</span><Skeleton className="h-9 rounded-ctl"/><Skeleton className="h-48 rounded-ctl"/></div> : !members.length ? <div className="rounded-card border border-dashed border-line-2"><EmptyState icon="calendar" title="Chưa có dữ liệu tháng này" description={canImport ? 'Chọn file Excel để xem trước và nhập bảng công.' : 'HR chưa nhập công cho bạn hoặc Team trong tháng đã chọn.'}/></div> : !visible.length ? <p className="py-6 text-center text-[13px] text-ink-3">Không có nhân sự khớp bộ lọc.</p> : <div className={cx(gridWrap, 'max-h-[70vh]')} tabIndex={0} aria-label="Bảng công theo ngày, cuộn ngang để xem cả tháng"><table className={gridTable}><thead><tr><th scope="col" className={cx(gridHead, 'left-0 z-[3] min-w-48 text-left shadow-[1px_0_0_var(--color-line)]')}>Nhân sự</th><th scope="col" className={cx(gridHead, 'min-w-20')}>Tổng công</th>{days.map(dayHead)}</tr></thead><tbody>{visible.map(m => <tr key={m.uuid} className="group"><th scope="row" className={cx(gridFirst, 'max-w-52 min-w-48 group-hover:bg-surface-2')}><strong className="block truncate text-[13px] font-semibold text-ink">{m.name}</strong><small className="block truncate text-[11px] font-normal text-ink-3"><span className="font-mono">{m.code}</span> · {m.team}</small></th><td className={cx(gridCell, 'px-2 font-semibold text-ink group-hover:bg-surface-2')}>{value(m.totals.workdays)}{m.incomplete && <small className="block text-[10px] font-medium text-warning">Thiếu dữ liệu</small>}</td>{days.map(d => { const day = m.days.find(v => v.date === d); const picked = selected?.member === m.name && selected.day.date === d; return <td key={d} className={cx(gridCell, 'p-0.5 group-hover:bg-surface-2', sunday(d) && 'bg-surface-2')}>{day ? <button type="button" className={cx('relative block h-8 w-full min-w-9 cursor-pointer rounded-md! text-[13px] tabular-nums transition-colors focus-visible:shadow-ring focus-visible:outline-none', picked ? 'bg-primary font-semibold text-white' : 'text-ink hover:bg-primary-transparent hover:text-primary')} aria-label={`${m.name}, ngày ${d}, ${value(day.workdays)} công`} onClick={event => { dayTrigger.current = event.currentTarget; setSelected({ member: m.name, day }) }}>{value(day.workdays)}{(Number(day.late) > 0 || Number(day.early) > 0) && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-danger" aria-label="Có trễ hoặc sớm" />}</button> : <span className="text-ink-3/60" title="Chưa nhập ngày này">—</span>}</td> })}</tr>)}</tbody></table></div>}
    <p className={note}>— chưa có dữ liệu · chấm nhỏ: trễ hoặc về sớm</p>
    </div>}
    {selected && <div className={cx(surface, 'grid animate-pop-in gap-3 p-4 outline-none focus-visible:shadow-ring')} ref={detail} tabIndex={-1}>
      <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-[15px] font-semibold text-ink tabular-nums">{selected.member} · {selected.day.date.split('-').reverse().join('/')}</h3><Button size="sm" icon="close" onClick={() => { setSelected(null); dayTrigger.current?.focus() }}>Đóng chi tiết</Button></div>
      <dl className="grid grid-cols-4 gap-px overflow-hidden rounded-ctl border border-line bg-line max-sm:grid-cols-2">{([['Công', value(selected.day.workdays)], ['Tổng giờ', value(selected.day.hours)], ['Trễ / sớm (phút)', `${value(selected.day.late)} / ${value(selected.day.early)}`], ['Tăng ca 1 / 2 / 3', `${value(selected.day.overtime1)} / ${value(selected.day.overtime2)} / ${value(selected.day.overtime3)}`]] as const).map(([term, text]) => <div key={term} className="grid gap-0.5 bg-surface px-3 py-2.5"><dt className="text-[11px] font-medium text-ink-3">{term}</dt><dd className="m-0 text-sm font-semibold text-ink tabular-nums">{text}</dd></div>)}</dl>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-ink-2">{[0, 1, 2].map(i => <p key={i}>Cặp {i + 1}: <strong className="font-semibold text-ink tabular-nums">{selected.day.punches[i * 2] ?? '—'} → {selected.day.punches[i * 2 + 1] ?? '—'}</strong></p>)}</div>
      {selected.day.imported_at && <small className="text-xs text-ink-3">Nhập lúc {when(selected.day.imported_at)}</small>}
    </div>}
    {canImport && <details className={cx(surface, 'group overflow-hidden')}><summary className="flex cursor-pointer list-none items-center gap-1.5 px-4 py-3 text-[13px] font-medium text-ink [&::-webkit-details-marker]:hidden"><span className="text-ink-3 transition-transform group-open:rotate-90"><AppIcon name="chevronRight" size={14}/></span>Lịch sử nhập ({history.length} đợt gần nhất)</summary><div className="border-t border-line">{history.length ? history.map(h => <div key={h.uuid} className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-line px-4 py-2.5 text-[13px] [overflow-wrap:anywhere] last:border-b-0"><strong className="font-medium text-ink">{h.filename}</strong><span className="text-ink-2 tabular-nums">Tháng {h.month} · {h.row_count} dòng · thay thế {h.replaced_count}</span><small className="ml-auto text-xs text-ink-3 tabular-nums max-sm:ml-0">{h.imported_by} · {when(h.committed_at!)}</small></div>) : <p className="px-4 py-3 text-[13px] text-ink-3">Chưa có lần nhập nào được xác nhận.</p>}</div></details>}
  </section>
}
