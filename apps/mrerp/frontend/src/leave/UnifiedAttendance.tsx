import { useEffect, useRef, useState } from 'react'
import { request } from '../api'
import type { Session } from '../types'
import { AppIcon } from '../components/AppIcon'
import { BoardViewer } from './TeamAttendance'
import { AttendanceMonth } from './AttendanceMonth'
import { AttendanceSheetPanel } from './AttendanceSheet'
import type { Sheet } from './StyledSheet'
import { cx } from '../ui/tw'
import { Combobox } from '../ui/combobox'
import { Badge, Button, buttonClass, EmptyState, Notice, Select, Skeleton, control, surface } from '../ui/kit'
import { dropZone, fieldLabel, gridCell, gridFirst, gridHead, gridTable, gridWrap, input, note as noteClass, textarea, textLink } from './ui'

type Day = {date:string;workdays:string|null}
type Row = {code:string;name:string;days:Day[];total:string|null}
type Team = {uuid:string;name:string;code:string}
type Period = {key:string;label:string;start_date:string;end_date:string;file_kind:'image'|'sheet'}
type ImportPreview = {uuid:string;source:{employees:{code:string;name:string;rows:Day[]}[];errors:string[]};mappings:Record<string,string>;employee_options:{uuid:string;name:string;code:string}[];existing_days:Record<string,string[]>}
type Publication = {uuid:string;team_uuid:string;team_name:string;month:string;period:string;period_label:string;title:string;note:string;filename:string;file_kind:'image'|'sheet';size:number;version:number;published_at:string|null;author:string;is_latest:boolean;file_available:boolean;file_expires_at:string;preview_url:string;download_url:string;preview?:{sheets?:Sheet[];monthly_grid?:Row[];attendance_notice?:string;limited?:boolean;notice?:string};attendance_preview?:ImportPreview|null}
const base='/api/v1/leave/team-boards/'
const monthNow=()=>new Date().toLocaleDateString('sv-SE').slice(0,7)
const number=(v:string|null)=>v===null?'—':new Intl.NumberFormat('vi-VN',{maximumFractionDigits:8}).format(Number(v))

function EmployeeMatch({code,preview,mapping,onMatch,busy,compact=false}:{code:string;preview:ImportPreview;mapping:Record<string,string>;onMatch?:(code:string,id:string)=>void;busy:boolean;compact?:boolean}) {
 const matched=preview.employee_options.find(e=>e.uuid===mapping[code])
 const saved=Boolean(preview.mappings[code])
 return <>{saved&&matched?<span className="grid gap-0.5"><strong className="truncate text-[13px] font-semibold text-ink">{matched.name}</strong><small className="inline-flex items-center gap-1 text-[11px] text-success"><AppIcon name="check" size={12}/>{matched.code} · Đã khớp</small></span>:<><Combobox className="h-8 text-xs" wrapperClassName="w-full min-w-0" aria-label={`Ghép mã ${code}`} placeholder="Chọn nhân sự…" display={matched?`${matched.name} · ${matched.code}`:''} disabled={busy||saved} value={matched?.uuid??'none'} groups={[{label:'Nhân sự',options:[{value:'none',label:'Chọn nhân sự…'},...preview.employee_options.map(e=>({value:e.uuid,label:`${e.name} · ${e.code}`,keywords:`${e.code} ${e.name}`,disabled:Object.entries(mapping).some(([source,id])=>source!==code&&id===e.uuid)}))]}]} onValueChange={val=>onMatch?.(code,val==='none'||!val?'':val)}/>{compact&&matched&&<div className="mt-1.5 grid gap-0.5"><strong className="text-[13px] font-semibold text-ink">{matched.name}</strong><small className="text-[11px] text-ink-3">{matched.code}</small></div>}</>}{saved&&!matched&&<small className="mt-1 block text-[11px] text-warning">Liên kết thuộc Team khác. Kiểm tra Team hoặc file.</small>}</>
}

function MonthGrid({rows,month,preview,mapping,onMatch,busy=false}:{rows:Row[];month:string;preview?:ImportPreview|null;mapping:Record<string,string>;onMatch?:(code:string,id:string)=>void;busy?:boolean}) {
 const [narrow,setNarrow]=useState(()=>window.matchMedia('(max-width:700px)').matches)
 useEffect(()=>{const media=window.matchMedia('(max-width:700px)');const update=()=>setNarrow(media.matches);media.addEventListener('change',update);return()=>media.removeEventListener('change',update)},[])
 const dayCount=new Date(Number(month.slice(0,4)),Number(month.slice(5,7)),0).getDate()
 const days=Array.from({length:dayCount},(_,i)=>`${month}-${String(i+1).padStart(2,'0')}`)
 return <div className="grid gap-2"><p className="text-xs text-ink-3 md:hidden">Cuộn ngang để xem đủ ngày và tổng công.</p><div className={cx(gridWrap,'max-h-[70vh]')} tabIndex={0} aria-label="Bảng công cả tháng, cuộn ngang để xem các ngày"><table className={gridTable}><thead><tr><th scope="col" className={cx(gridHead,'left-0 z-[3] min-w-40 text-left shadow-[1px_0_0_var(--color-line)]')}>Nhân sự</th>{preview&&!narrow&&<th scope="col" className={cx(gridHead,'min-w-48 text-left')}>Khớp nhân sự ERP</th>}{days.map((d,i)=>{const sunday=new Date(`${d}T00:00:00`).getDay()===0;return <th className={cx(gridHead,'w-9 min-w-9 px-0',sunday&&'text-danger')} key={d} scope="col">{i+1}</th>})}<th scope="col" className={cx(gridHead,'right-0 z-[3] min-w-16 border-r-0 shadow-[-1px_0_0_var(--color-line)]')}>Tổng công</th></tr></thead><tbody>{rows.map(row=>{
  const source=preview?.source.employees.find(e=>e.code===row.code)
  const matched=preview?.employee_options.find(e=>e.uuid===mapping[row.code])
  const dayMap=new Map(row.days.map(d=>[d.date,d.workdays]))
  const match=source&&preview?<EmployeeMatch code={row.code} preview={preview} mapping={mapping} onMatch={onMatch} busy={busy} compact={narrow}/>:null
  const unmatched=Boolean(preview&&!matched)
  return <tr key={row.code} className={cx('group',unmatched&&'unmatched')}><th scope="row" className={cx(gridFirst,'max-w-48 min-w-40 group-hover:bg-surface-2',unmatched&&'bg-warning-transparent!',preview&&narrow&&'w-44 min-w-44')}><strong className="block truncate text-[13px] font-semibold text-ink">{row.name}</strong><small className="block font-mono text-[11px] font-normal text-ink-3">{row.code}</small>{narrow&&match&&<div className="mt-2 grid gap-1 border-t border-line pt-2 whitespace-normal"><small className="text-[11px] font-medium text-ink-3">Nhân sự ERP</small>{match}</div>}</th>{!narrow&&source&&<td className={cx(gridCell,'max-w-60 min-w-48 px-2 py-1.5 text-left',unmatched&&'bg-warning-transparent')}>{match}</td>}{days.map(d=>{const v=dayMap.get(d)??null;const sunday=new Date(`${d}T00:00:00`).getDay()===0;return <td className={cx(gridCell,'px-0 group-hover:bg-surface-2',sunday&&'bg-surface-2',v!==null&&Number(v)===0.5&&'bg-warning-transparent font-medium text-warning',v===null&&'text-ink-3/60',v!==null&&Number(v)>=1&&'text-ink',unmatched&&'bg-warning-transparent')} key={d}>{number(v)}</td>})}<td className={cx(gridCell,'sticky right-0 z-[1] border-r-0 bg-surface px-2 font-semibold text-ink shadow-[-1px_0_0_var(--color-line)] group-hover:bg-surface-2')}>{number(row.total)}</td></tr>
 })}</tbody></table></div><p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-3"><span><b className="font-medium text-ink-2">—</b> Chưa có số công</span><span><b className="font-medium text-ink-2">0</b> là số công nguồn</span><span className="inline-flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-sm bg-warning-transparent ring-1 ring-warning/40"/>0,5 Nửa công</span></p></div>
}

export function UnifiedAttendance({session}:{session:Session}) {
 const [teams,setTeams]=useState<Team[]>([]); const [team,setTeam]=useState(''); const [month,setMonth]=useState(monthNow)
 const [periods,setPeriods]=useState<Period[]>([]); const [period,setPeriod]=useState('month'); const [optionsMonth,setOptionsMonth]=useState('')
 const [canPublish,setCanPublish]=useState(false); const [rows,setRows]=useState<Publication[]>([]); const [detail,setDetail]=useState<Publication|null>(null)
 const [selected,setSelected]=useState(''); const [roster,setRoster]=useState<Row[]>([]); const [mode,setMode]=useState<'list'|'upload'|'preview'>('list')
 const [file,setFile]=useState<File|null>(null); const [note,setNote]=useState(''); const [draft,setDraft]=useState<Publication|null>(null)
 const [replacing,setReplacing]=useState<Publication|null>(null)
 const [mapping,setMapping]=useState<Record<string,string>>({}); const [replace,setReplace]=useState(false); const [showSource,setShowSource]=useState(false)
 const [loading,setLoading]=useState(true); const [busy,setBusy]=useState(false); const [error,setError]=useState(''); const [notice,setNotice]=useState(''); const [refresh,setRefresh]=useState(0)
 const [fallback,setFallback]=useState<Row[]>([]); const [showWeekImage,setShowWeekImage]=useState(false); const [sheetTeam,setSheetTeam]=useState(''); const fileInput=useRef<HTMLInputElement>(null)
 const companyOrTeam=session.capabilities?.some(c=>['leave_domain.view_company_attendance','leave_domain.view_team_actual_attendance'].includes(c))
 useEffect(()=>{let live=true;setLoading(true);setOptionsMonth('');request<{teams:Team[];can_publish:boolean;periods:Period[]}>(`${base}options/?month=${month}`).then(data=>{if(live){setTeams(data.teams);setCanPublish(data.can_publish);setTeam(previous=>data.teams.some(t=>t.uuid===previous)?previous:data.teams[0]?.uuid??'');setPeriods(data.periods);setPeriod(previous=>data.periods.some(p=>p.key===previous)?previous:'month');setOptionsMonth(month);if(!data.teams.length)setLoading(false)}}).catch(e=>{if(live){setError(e.message);setLoading(false)}});return()=>{live=false}},[month])
 useEffect(()=>{
  if(!team||optionsMonth!==month)return;let live=true;setLoading(true);setError('');setDetail(null);setSelected('');setRows([]);setShowSource(false);setRoster([]);setFallback([])
  Promise.all([request<Publication[]>(`${base}?team_uuid=${team}&month=${month}&period=${period}`),period==='month'?request<Row[]>(`${base}roster/?team_uuid=${team}`):Promise.resolve([]),companyOrTeam&&period==='month'?request<{employees:(Row&{team_uuid:string;totals:{workdays:string|null}})[]}>(`/api/v1/leave/actual-attendance/?month=${month}`):Promise.resolve(null)])
   .then(([pubs,people,actual])=>{if(live){setRows(pubs);setSelected(pubs[0]?.uuid??'');setRoster(people);setFallback(actual?.employees.filter(e=>e.team_uuid===team).map(e=>({...e,total:e.totals.workdays}))??[])}})
   .catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setLoading(false)})
  return()=>{live=false}
 },[team,month,period,optionsMonth,refresh,companyOrTeam])
 useEffect(()=>{if(!selected)return;let live=true;setDetail(null);request<Publication>(base+selected+'/').then(data=>{if(live)setDetail(data)}).catch(e=>{if(live)setError(e.message)});return()=>{live=false}},[selected])
 useEffect(()=>{if(!draft)return;const stop=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',stop);return()=>window.removeEventListener('beforeunload',stop)},[draft])
 async function preview(e:React.FormEvent) {
  e.preventDefault();if(!file)return;setBusy(true);setError('');setNotice('')
  const data=new FormData();data.append('team_uuid',team);data.append('month',month);data.append('period',period);data.append('title',replacing?.title??`Bảng công ${teams.find(t=>t.uuid===team)?.name??''} – ${periods.find(p=>p.key===period)?.label??month} (${month.slice(0,4)})`);data.append('note',note);data.append('file',file);data.append('read_attendance',!replacing&&period==='month'?'true':'false');if(replacing)data.append('replaces_uuid',replacing.uuid)
  try{const item=await request<Publication>(base+'upload-preview/',{method:'POST',body:data});setDraft(item);setMapping(item.attendance_preview?.mappings??{});setReplace(false);setMode('preview')}
  catch(e){setError(e instanceof Error?e.message:'Không xem trước được file.')}finally{setBusy(false)}
 }
 async function discard(next:'list'|'upload') {
  setBusy(true);setError('');try{if(draft)await request(base+draft.uuid+'/',{method:'DELETE'});setDraft(null);setMode(next);if(next==='list'){setFile(null);setReplacing(null)}}catch(e){setError(e instanceof Error?e.message:'Không hủy được bản xem trước.')}finally{setBusy(false)}
 }
 async function publish() {
  if(!draft)return;setBusy(true);setError('');try{const item=await request<Publication>(base+draft.uuid+'/publish/',{method:'POST',body:JSON.stringify({mappings:mapping,replace_existing:replace})});setDraft(null);setMode('list');setFile(null);setNotice(`${replacing?'Đã thay ảnh bảng công':'Đã đăng bảng công'} cho ${item.team_name} · ${item.period_label} (${item.month.slice(0,4)}).`);setReplacing(null);setRefresh(n=>n+1)}catch(e){setError(e instanceof Error?e.message:'Không đăng được bảng công.')}finally{setBusy(false)}
 }
 function chooseFile(next?:File) {
  if(!next)return;const validType=replacing||period!=='month'?/\.(png|jpe?g)$/i.test(next.name):/\.xlsx$/i.test(next.name);if(!validType||!next.size||next.size>10*1024*1024){setError(replacing?'Chọn ảnh PNG/JPG mới, tối đa 10 MB.':period==='month'?'Cả tháng: chọn Excel XLSX, tối đa 10 MB.':'Tuần: chọn ảnh PNG/JPG, tối đa 10 MB.');setFile(null);if(fileInput.current)fileInput.current.value='';return}setError('');setFile(next)
 }
 function startUpload(previous:Publication|null=null) {
  setReplacing(previous);setMode('upload');setNote(previous?.note??'');setFile(null);setError('');setNotice('')
 }
 const importPreview=draft?.attendance_preview
 const conflicts=importPreview?.source.employees.reduce((sum,e)=>sum+e.rows.filter(d=>importPreview.existing_days[mapping[e.code]]?.includes(d.date)).length,0)??0
 const unresolved=importPreview?.source.employees.filter(e=>!importPreview.employee_options.some(o=>o.uuid===mapping[e.code])).length??0
 const invalid=Boolean(importPreview&&(unresolved||importPreview.source.errors.length||new Set(Object.values(mapping).filter(Boolean)).size!==importPreview.source.employees.length||(conflicts&&!replace)))
 const teamName=teams.find(t=>t.uuid===team)?.name??'Team của tôi'
 const periodLabel=periods.find(p=>p.key===period)?.label??'Cả tháng'
 const weekly=period!=='month'
 const imageInput=weekly||Boolean(replacing)
 function changePeriod(next:string) {setPeriod(next);setShowWeekImage(false);setNotice('');setFile(null);setError('');if(fileInput.current)fileInput.current.value=''}
 function changeMonth(next:string) {if(next){setMonth(next);setNotice('');setFile(null);setError('');if(fileInput.current)fileInput.current.value=''}}
 const displayed=detail?.preview?.monthly_grid
 const imported=new Map(fallback.map(e=>[e.code,e])); const unposted=roster.map(e=>imported.get(e.code)??e)
 const sourceRows=weekly?[]:displayed??(!detail?unposted:[])
 // User 19/12/2026: one bar. Tháng and Kỳ xem sit in the sheet's bar before its Team filter; the panel above it is gone.
 // The sheet's Team filter also picks whose posted file shows under the sheet ("Tất cả Team" keeps the last one).
 const pickSheetTeam=(name:string)=>{setSheetTeam(name);const t=teams.find(x=>x.name===name);if(t){setTeam(t.uuid);setNotice('')}}
 const bar={team:sheetTeam,onTeam:pickSheetTeam,lead:<>
  <input className={cx(control,'w-40! shrink-0 tabular-nums')} aria-label="Tháng bảng công Team" title="Tháng" type="month" value={month} required disabled={busy} onChange={e=>changeMonth(e.target.value)}/>
  <Select className="max-w-56" aria-label="Kỳ xem bảng công" title="Kỳ xem" value={period} disabled={busy||optionsMonth!==month} onChange={e=>changePeriod(e.target.value)}>{periods.map(p=><option key={p.key} value={p.key}>{p.label}</option>)}</Select>
  {!canPublish&&teams.length>1&&<Combobox wrapperClassName="max-w-44" aria-label="Team bảng công" title="Team" value={team} disabled={busy||loading} groups={[{label:'Team',options:teams.map(t=>({value:t.uuid,label:t.name,keywords:t.code}))}]} onValueChange={val=>{setTeam(val);setNotice('')}}/>}
 </>}
 const heading=mode==='upload'?(replacing?'Thay ảnh bảng công':weekly?'Đăng ảnh tuần':'Nhập Excel tháng'):mode==='preview'?(replacing?'Kiểm tra ảnh mới':'Kiểm tra bảng công'):'Bảng công'
 return <section className="tw grid min-w-0 gap-4" aria-busy={loading||busy}>
  {mode!=='list'&&<header className="flex flex-wrap items-end justify-between gap-3"><div className="grid gap-0.5"><h2 className="text-lg font-semibold text-ink">{heading}</h2><p className="text-[13px] text-ink-3">{`${teamName} · ${periodLabel}`}</p></div><Badge tone={mode==='preview'?'probation':'neutral'}>{mode==='preview'?'Chưa đăng':'Bước 1 / 2'}</Badge></header>}
  {error&&<Notice onClose={()=>setError('')}>{error}</Notice>}{notice&&<p role="status" className="unified-notice flex items-start gap-2 rounded-ctl border border-success/20 bg-success-transparent px-3.5 py-2.5 text-sm text-success"><span className="mt-0.5"><AppIcon name="check" size={16}/></span>{notice}</p>}
  {mode==='list'&&!weekly&&<AttendanceMonth key={month} session={session} month={month} team={team} bar={bar}/>}
  {/* A week of "Kỳ xem" (17/12/2026): ERP counts it from phone punches and approved leave, like the month sheet; HR no longer posts a picture. */}
  {mode==='list'&&weekly&&(()=>{const p=periods.find(x=>x.key===period);return p?<AttendanceSheetPanel key={`${month}-${period}`} month={month} period={{from:p.start_date,to:p.end_date,label:p.label}} bar={bar}/>:null})()}
  {mode==='upload'?<form className={cx(surface,'grid w-full max-w-xl gap-4 p-5 max-sm:p-4')} onSubmit={preview}>
   {replacing?<p className="rounded-ctl bg-surface-2 px-3.5 py-2.5 text-[13px] [overflow-wrap:anywhere] text-ink-2 ring-1 ring-line ring-inset">{periodLabel} · {month.slice(0,4)}<br/>Ảnh hiện tại: <strong className="font-semibold text-ink">{replacing.filename}</strong></p>:<div className="grid grid-cols-3 gap-3 max-sm:grid-cols-1"><label className={fieldLabel}>Team<Combobox aria-label="Team đăng bảng công" value={team} disabled={busy} groups={[{label:'Team',options:teams.map(t=>({value:t.uuid,label:t.name,keywords:t.code}))}]} onValueChange={val=>setTeam(val)}/></label><label className={fieldLabel}>Tháng<input className={cx(input,'tabular-nums')} aria-label="Tháng đăng bảng công" type="month" value={month} required disabled={busy} onChange={e=>changeMonth(e.target.value)}/></label><label className={fieldLabel}>Kỳ đăng<Select className={cx(input,'cursor-pointer')} aria-label="Kỳ đăng bảng công" value={period} disabled={busy||optionsMonth!==month} onChange={e=>changePeriod(e.target.value)}>{periods.map(p=><option key={p.key} value={p.key}>{p.label}</option>)}</Select></label></div>}
   <div className="grid gap-2"><label className={dropZone}><span className="grid size-10 place-items-center rounded-full bg-surface text-primary shadow-xs ring-1 ring-line"><AppIcon name="upload" size={18}/></span><strong className="text-sm font-semibold text-ink">{replacing?'Chọn ảnh mới':weekly?'Chọn ảnh bảng công tuần':'Chọn Excel cả tháng'}</strong><span className="text-xs text-ink-3">{imageInput?'PNG hoặc JPG':'Excel XLSX'} · Tối đa 10 MB</span><input ref={fileInput} aria-label="File bảng công" type="file" accept={imageInput?'.png,.jpg,.jpeg':'.xlsx'} required disabled={busy||optionsMonth!==month} onChange={e=>chooseFile(e.target.files?.[0])}/></label>{file&&<div className="flex items-center gap-2.5 rounded-ctl border border-line bg-surface px-3 py-2 text-[13px]"><span className="text-primary"><AppIcon name="paperclip" size={15}/></span><span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-ink">{file.name}</span><button type="button" className={buttonClass('ghost','xs',true)} aria-label="Bỏ file đã chọn" disabled={busy} onClick={()=>{setFile(null);if(fileInput.current)fileInput.current.value=''}}><AppIcon name="close" size={14}/></button></div>}</div>
   <details className="group"><summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-[13px] font-medium text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden"><span className="transition-transform group-open:rotate-90"><AppIcon name="chevronRight" size={14}/></span>Thêm ghi chú (tùy chọn)</summary><label className={cx(fieldLabel,'mt-2')}>Ghi chú<textarea className={textarea} maxLength={2000} value={note} disabled={busy} onChange={e=>setNote(e.target.value)}/></label></details>
   <p className="text-[13px] text-ink-2">{replacing?'Ảnh hiện tại vẫn hiển thị cho Team đến khi bạn lưu.':'Kiểm tra đúng Team và kỳ trước khi đăng.'}</p>
   <footer className="flex gap-2 border-t border-line pt-4 [&>button]:flex-1"><Button type="button" disabled={busy} onClick={()=>void discard('list')}>Hủy</Button><Button type="submit" variant="primary" disabled={busy||!file||!team||optionsMonth!==month}>{busy?'Đang đọc file…':'Xem trước'}</Button></footer>
   {!replacing&&<div className={cx('unified-input-note border-t border-line pt-3',noteClass)}><p>{weekly?'Ảnh tuần hiển thị nguyên bản, không tự cập nhật số công.':'Mẫu Chi Tiet cập nhật công từng người; file khác chỉ để xem.'}</p></div>}
  </form>:mode==='preview'&&draft?<div className="grid min-w-0 gap-3">
   <p className="unified-source-caption flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3"><span className="inline-flex items-center gap-1.5 font-medium text-ink-2"><AppIcon name="paperclip" size={13}/>{draft.filename}</span><span>{draft.period_label}</span><Badge tone="probation">Chưa đăng</Badge> <a className={textLink} href={draft.download_url}>Xem file HR</a></p>
   {importPreview&&<p className="text-[13px] text-ink-2">Chỉ lưu khi bấm Đăng bảng công.</p>}
   {importPreview?.source.errors.length? <div className="rounded-ctl border border-danger/20 bg-danger-transparent px-3.5 py-2.5 text-sm text-danger" role="alert"><strong className="font-semibold">File còn lỗi, chưa thể đăng</strong><ul className="mt-1 list-disc! pl-5! text-[13px]">{importPreview.source.errors.map((e,i)=><li key={i}>{e}</li>)}</ul></div>:null}
   {importPreview&&draft.preview?.monthly_grid?<MonthGrid month={draft.month} rows={draft.preview.monthly_grid} preview={importPreview} mapping={mapping} busy={busy} onMatch={(code,id)=>{setMapping(m=>({...m,[code]:id}));setReplace(false)}}/>:<BoardViewer item={draft}/>}
   {draft.preview?.attendance_notice&&<p className={cx('unified-input-note',noteClass)}>{draft.preview.attendance_notice}</p>}{draft.file_kind==='image'&&<p className={cx('unified-input-note',noteClass)}>{replacing?'Ảnh cũ xem ở Lịch sử.':'Ảnh đăng nguyên bản cho Team, không tự cập nhật số công.'}</p>}
   {conflicts>0&&<label className="flex items-start gap-2.5 rounded-ctl border border-warning/25 bg-warning-transparent px-3.5 py-2.5 text-[13px] text-ink"><input className="mt-0.5 size-4 shrink-0 accent-primary" type="checkbox" checked={replace} disabled={busy} onChange={e=>setReplace(e.target.checked)}/>Tôi xác nhận thay thế {conflicts} ngày đã có bằng dữ liệu mới. Lịch sử cũ được giữ.</label>}
   <footer className={cx(surface,'sticky bottom-3 z-[4] flex flex-wrap items-center justify-end gap-2 px-4 py-3 shadow-pop max-sm:static max-sm:[&>button]:flex-1')}>{unresolved>0&&<span className="mr-auto inline-flex items-center gap-1.5 text-[13px] font-medium text-warning max-sm:basis-full"><span className="size-1.5 rounded-full bg-warning"/>{unresolved} nhân sự chưa khớp</span>}<Button disabled={busy} onClick={()=>void discard('upload')}>Quay lại</Button><Button variant="primary" disabled={busy||invalid} onClick={()=>void publish()}>{busy?(replacing?'Đang lưu…':'Đang đăng…'):(replacing?'Lưu thay đổi':'Đăng bảng công')}</Button></footer>
  </div>:weekly&&!showWeekImage?(rows.length?<button type="button" className={cx(textLink,'justify-self-start')} onClick={()=>setShowWeekImage(true)}><AppIcon name="documents" size={14}/>Xem ảnh HR đã đăng trước đây</button>:null):loading?<div role="status" aria-label="Đang tải bảng công…" className="grid gap-2"><span className="sr-only">Đang tải bảng công…</span><Skeleton className="h-10 rounded-ctl"/><Skeleton className="h-64 rounded-card"/></div>:selected&&!detail?<p role="status" className="text-sm text-ink-3">Đang mở bảng công…</p>:<div className="grid min-w-0 gap-3">
   {detail?<><h3 className="text-[15px] font-semibold text-ink">Bảng công {teamName} · {detail.period_label}</h3><div className="unified-source-caption flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-ink-3"><span className="tabular-nums">{detail.author} đăng ngày {new Date(detail.published_at!).toLocaleDateString('vi-VN')}{!detail.is_latest?` · Bản cũ ${detail.version}`:''}</span>{canPublish&&detail.file_kind==='image'&&detail.is_latest&&<Button size="sm" icon="upload" disabled={busy} onClick={()=>startUpload(detail)}>Thay ảnh</Button>}{detail.file_available&&(displayed?<button type="button" className={textLink} onClick={()=>setShowSource(v=>!v)}>{showSource?'Ẩn file HR':'Xem file HR'}</button>:<a className={textLink} href={detail.download_url}>{detail.file_kind==='image'?'Tải ảnh gốc':'Tải file gốc'}</a>)}<details className="unified-history group relative ml-auto max-sm:ml-0"><summary className="inline-flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-ctl border border-line-2 bg-surface px-2.5 text-[13px] font-medium text-ink shadow-xs hover:bg-surface-2 group-open:bg-surface-2 [&::-webkit-details-marker]:hidden"><AppIcon name="archive" size={14}/>Lịch sử</summary><div className="absolute top-[calc(100%+6px)] right-0 z-20 grid max-h-72 w-[min(300px,calc(100vw-48px))] animate-pop-in gap-1 overflow-y-auto rounded-xl border border-line bg-surface p-2 shadow-pop max-sm:right-auto max-sm:left-0"><p className="px-1.5 pt-1 pb-1.5 text-xs leading-relaxed text-ink-3">Các lần HR đăng bảng cho Team · {periodLabel}, năm {month.slice(0,4)}. Bản mới nhất được mở mặc định.</p>{rows.map(p=><button type="button" aria-pressed={selected===p.uuid} key={p.uuid} onClick={()=>setSelected(p.uuid)} className={cx('flex cursor-pointer items-center rounded-lg! px-2.5 py-2 text-left text-[13px] tabular-nums',selected===p.uuid?'bg-primary-transparent font-medium text-primary':'text-ink-2 hover:bg-surface-2 hover:text-ink')}>Bản {p.version}{p.is_latest?' · Mới nhất':''}{!p.file_available?' · File hết hạn':''}</button>)}</div></details></div><p className={cx('unified-input-note',noteClass)}>{detail.file_available?`File gốc lưu đến ${new Date(detail.file_expires_at).toLocaleDateString('vi-VN')} · 3 tháng từ ngày đăng.`:'File gốc đã hết hạn (lưu 3 tháng).'}</p></>:weekly?<div className={surface}><EmptyState icon="documents" title="HR chưa đăng ảnh kỳ này" description={<>{teamName} · {periodLabel}<br/>{canPublish?'Bấm Đăng ảnh tuần để chọn ảnh và xem trước.':'Ảnh sẽ xuất hiện khi HR đăng bảng công.'}</>}/></div>:null}
   {weekly&&sourceRows.length?<MonthGrid rows={sourceRows} month={month} mapping={{}}/>:null}
   {/* A month board without an imported grid is only its source file: show it on the web, not just as a download. */}
   {detail&&(weekly||showSource||!displayed)&&<><BoardViewer item={detail} compact/>{displayed&&detail.file_available&&<a className={cx(textLink,'justify-self-start')} href={detail.download_url}><AppIcon name="download" size={14}/>Tải file gốc</a>}</>}
   {detail?.note&&<details className={cx(surface,'group overflow-hidden')}><summary className="flex cursor-pointer list-none items-center gap-1.5 px-4 py-2.5 text-[13px] font-medium text-ink [&::-webkit-details-marker]:hidden"><span className="text-ink-3 transition-transform group-open:rotate-90"><AppIcon name="chevronRight" size={14}/></span>Ghi chú HR</summary><p className="border-t border-line px-4 py-3 text-[13px] whitespace-pre-wrap text-ink-2">{detail.note}</p></details>}

   {weekly&&detail&&<p className={cx('unified-input-note',noteClass)}>Ảnh do HR đăng, hiển thị nguyên bản.</p>}

   <p className="text-right text-xs text-ink-3">Nếu thấy sai, liên hệ HR.</p>
  </div>}
 </section>
}
