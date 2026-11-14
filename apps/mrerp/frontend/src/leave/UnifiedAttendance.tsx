import { useEffect, useRef, useState } from 'react'
import { request } from '../api'
import type { Session } from '../types'
import { AppIcon } from '../components/AppIcon'
import { BoardViewer } from './TeamAttendance'
import { AttendanceMonth } from './AttendanceMonth'
import type { Sheet } from './StyledSheet'
import './unified-attendance.css'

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
 return <>{saved&&matched?<><strong>{matched.name}</strong><small>{matched.code} · Đã khớp</small></>:<><select aria-label={`Ghép mã ${code}`} disabled={busy||saved} value={matched?.uuid??''} onChange={e=>onMatch?.(code,e.target.value)}><option value="">Chọn nhân sự…</option>{preview.employee_options.map(e=><option value={e.uuid} key={e.uuid} disabled={Object.entries(mapping).some(([source,id])=>source!==code&&id===e.uuid)}>{e.name} · {e.code}</option>)}</select>{compact&&matched&&<div className="unified-match-identity"><strong>{matched.name}</strong><small>{matched.code}</small></div>}</>}{saved&&!matched&&<small>Liên kết thuộc Team khác. Kiểm tra Team hoặc file.</small>}</>
}

function MonthGrid({rows,month,preview,mapping,onMatch,busy=false}:{rows:Row[];month:string;preview?:ImportPreview|null;mapping:Record<string,string>;onMatch?:(code:string,id:string)=>void;busy?:boolean}) {
 const [narrow,setNarrow]=useState(()=>window.matchMedia('(max-width:700px)').matches)
 useEffect(()=>{const media=window.matchMedia('(max-width:700px)');const update=()=>setNarrow(media.matches);media.addEventListener('change',update);return()=>media.removeEventListener('change',update)},[])
 const dayCount=new Date(Number(month.slice(0,4)),Number(month.slice(5,7)),0).getDate()
 const days=Array.from({length:dayCount},(_,i)=>`${month}-${String(i+1).padStart(2,'0')}`)
 return <><p className="unified-scroll-hint">Cuộn ngang để xem đủ ngày và tổng công.</p><div className="unified-month-grid" tabIndex={0} aria-label="Bảng công cả tháng, cuộn ngang để xem các ngày"><table><thead><tr><th scope="col">Nhân sự</th>{preview&&!narrow&&<th scope="col">Khớp nhân sự ERP</th>}{days.map((d,i)=><th className={new Date(`${d}T00:00:00`).getDay()===0?'sunday':''} key={d} scope="col">{i+1}</th>)}<th scope="col">Tổng công</th></tr></thead><tbody>{rows.map(row=>{
  const source=preview?.source.employees.find(e=>e.code===row.code)
  const matched=preview?.employee_options.find(e=>e.uuid===mapping[row.code])
  const dayMap=new Map(row.days.map(d=>[d.date,d.workdays]))
  const match=source&&preview?<EmployeeMatch code={row.code} preview={preview} mapping={mapping} onMatch={onMatch} busy={busy} compact={narrow}/>:null
  return <tr key={row.code} className={preview&&!matched?'unmatched':''}><th scope="row" className={preview&&narrow?'unified-person-mapped':''}><strong>{row.name}</strong><small>{row.code}</small>{narrow&&match&&<div className="unified-mobile-match"><small>Nhân sự ERP</small>{match}</div>}</th>{!narrow&&source&&<td className="unified-match">{match}</td>}{days.map(d=>{const v=dayMap.get(d)??null;return <td className={`${new Date(`${d}T00:00:00`).getDay()===0?'sunday':''} ${v!==null&&Number(v)===0.5?'half-day':''}`} key={d}>{number(v)}</td>})}<td className="total">{number(row.total)}</td></tr>
 })}</tbody></table></div><p className="unified-legend">— Chưa có số công · 0 là số công nguồn · 0,5 Nửa công</p></>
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
 const [fallback,setFallback]=useState<Row[]>([]); const fileInput=useRef<HTMLInputElement>(null)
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
 function changePeriod(next:string) {setPeriod(next);setNotice('');setFile(null);setError('');if(fileInput.current)fileInput.current.value=''}
 function changeMonth(next:string) {if(next){setMonth(next);setNotice('');setFile(null);setError('');if(fileInput.current)fileInput.current.value=''}}
 const displayed=detail?.preview?.monthly_grid
 const imported=new Map(fallback.map(e=>[e.code,e])); const unposted=roster.map(e=>imported.get(e.code)??e)
 const sourceRows=weekly?[]:displayed??(!detail?unposted:[])
 return <section className="unified-attendance" aria-busy={loading||busy}>
  <header className="unified-heading"><div><h2>{mode==='upload'?(replacing?'Thay ảnh bảng công':weekly?'Đăng ảnh tuần':'Nhập Excel tháng'):mode==='preview'?(replacing?'Kiểm tra ảnh mới':'Kiểm tra bảng công'):'Bảng công'}</h2><p>{mode==='list'?'HR đăng bảng theo tuần hoặc cả tháng.':`${teamName} · ${periodLabel}`}</p></div></header>
  {mode==='list'&&<div className="unified-period-toolbar">{teams.length>1||canPublish?<label>Team<select aria-label="Team bảng công" value={team} disabled={busy||loading} onChange={e=>{setTeam(e.target.value);setNotice('')}}>{teams.map(t=><option value={t.uuid} key={t.uuid}>{t.name}</option>)}</select></label>:<div className="unified-team-context"><span>Team</span><strong>{teamName}</strong></div>}<label>Tháng<input aria-label="Tháng bảng công Team" type="month" value={month} required disabled={busy} onChange={e=>changeMonth(e.target.value)}/></label><label>Kỳ xem<select aria-label="Kỳ xem bảng công" value={period} disabled={busy||optionsMonth!==month} onChange={e=>changePeriod(e.target.value)}>{periods.map(p=><option key={p.key} value={p.key}>{p.label}</option>)}</select></label>{canPublish&&weekly&&<button className="primary-button" disabled={!team||busy||loading} onClick={()=>startUpload()}><AppIcon name="plus"/>{weekly?'Đăng ảnh tuần':'Nhập Excel tháng'}</button>}</div>}
  {error&&<div className="alert alert--error" role="alert">{error}</div>}{notice&&<p role="status" className="unified-notice">{notice}</p>}
  {mode==='list'&&!weekly&&<AttendanceMonth key={month} session={session} month={month} team={team}/>}
  {mode==='upload'?<form className="unified-upload" onSubmit={preview}>
   {replacing?<p className="unified-replacement-context">{periodLabel} · {month.slice(0,4)}<br/>Ảnh hiện tại: <strong>{replacing.filename}</strong></p>:<><label>Team<select aria-label="Team đăng bảng công" value={team} disabled={busy} onChange={e=>setTeam(e.target.value)}>{teams.map(t=><option value={t.uuid} key={t.uuid}>{t.name}</option>)}</select></label><label>Tháng<input aria-label="Tháng đăng bảng công" type="month" value={month} required disabled={busy} onChange={e=>changeMonth(e.target.value)}/></label><label>Kỳ đăng<select aria-label="Kỳ đăng bảng công" value={period} disabled={busy||optionsMonth!==month} onChange={e=>changePeriod(e.target.value)}>{periods.map(p=><option key={p.key} value={p.key}>{p.label}</option>)}</select></label></>}
   <div className="unified-file"><label className="unified-file-target"><AppIcon name="paperclip"/><strong>{replacing?'Chọn ảnh mới':weekly?'Chọn ảnh bảng công tuần':'Chọn Excel cả tháng'}</strong><span>{imageInput?'PNG hoặc JPG':'Excel XLSX'} · Tối đa 10 MB</span><input ref={fileInput} aria-label="File bảng công" type="file" accept={imageInput?'.png,.jpg,.jpeg':'.xlsx'} required disabled={busy||optionsMonth!==month} onChange={e=>chooseFile(e.target.files?.[0])}/></label>{file&&<div className="unified-file-selection"><span>{file.name}</span><button type="button" aria-label="Bỏ file đã chọn" disabled={busy} onClick={()=>{setFile(null);if(fileInput.current)fileInput.current.value=''}}><AppIcon name="close"/></button></div>}</div>
   <details className="unified-note"><summary>Thêm ghi chú (tùy chọn)</summary><label>Ghi chú<textarea maxLength={2000} value={note} disabled={busy} onChange={e=>setNote(e.target.value)}/></label></details>
   <p>{replacing?'Ảnh hiện tại vẫn hiển thị cho Team đến khi bạn lưu.':'Kiểm tra đúng Team và kỳ trước khi đăng.'}</p><footer><button className="secondary-button" type="button" disabled={busy} onClick={()=>void discard('list')}>Hủy</button><button className="primary-button" disabled={busy||!file||!team||optionsMonth!==month}>{busy?'Đang đọc file…':'Xem trước'}</button></footer>
   {!replacing&&<div className="unified-input-note"><p>{weekly?'Ảnh tuần hiển thị nguyên bản, không tự cập nhật số công.':'Mẫu Chi Tiet cập nhật công từng nhân sự sau khi kiểm tra và ghép mã. Excel ngoài mẫu chỉ xem file gốc.'}</p></div>}
  </form>:mode==='preview'&&draft?<>
   <p className="unified-source-caption">{draft.filename} · {draft.period_label} · Chưa đăng <a href={draft.download_url}>Xem file HR</a></p>
   {importPreview&&<p>Kiểm tra số công và ghép các dòng chưa khớp. Chỉ lưu khi bấm Đăng bảng công.</p>}
   {importPreview?.source.errors.length? <div className="alert alert--error" role="alert"><strong>File còn lỗi, chưa thể đăng</strong><ul>{importPreview.source.errors.map((e,i)=><li key={i}>{e}</li>)}</ul></div>:null}
   {importPreview&&draft.preview?.monthly_grid?<MonthGrid month={draft.month} rows={draft.preview.monthly_grid} preview={importPreview} mapping={mapping} busy={busy} onMatch={(code,id)=>{setMapping(m=>({...m,[code]:id}));setReplace(false)}}/>:<BoardViewer item={draft}/>}
   {draft.preview?.attendance_notice&&<p className="unified-input-note">{draft.preview.attendance_notice}</p>}{draft.file_kind==='image'&&<p className="unified-input-note">{replacing?'Ảnh mới sẽ là bản hiện tại. Ảnh cũ xem được trong Lịch sử đến khi file hết hạn.':'Ảnh đăng nguyên bản cho Team, không tự cập nhật số công.'}</p>}
   {conflicts>0&&<label className="unified-replace"><input type="checkbox" checked={replace} disabled={busy} onChange={e=>setReplace(e.target.checked)}/>Tôi xác nhận thay thế {conflicts} ngày đã có bằng dữ liệu mới. Lịch sử cũ được giữ.</label>}
   <footer className="unified-confirm">{unresolved>0&&<span>{unresolved} nhân sự chưa khớp</span>}<button className="secondary-button" disabled={busy} onClick={()=>void discard('upload')}>Quay lại</button><button className="primary-button" disabled={busy||invalid} onClick={()=>void publish()}>{busy?(replacing?'Đang lưu…':'Đang đăng…'):(replacing?'Lưu thay đổi':'Đăng bảng công')}</button></footer>
  </>:loading?<p role="status">Đang tải bảng công…</p>:selected&&!detail?<p role="status">Đang mở bảng công…</p>:<>
   {detail?<><h3 className="unified-publication-title">Bảng công {teamName} · {detail.period_label}</h3><div className="unified-source-caption"><span>{detail.author} đăng ngày {new Date(detail.published_at!).toLocaleDateString('vi-VN')}{!detail.is_latest?` · Bản cũ ${detail.version}`:''}</span>{canPublish&&detail.file_kind==='image'&&detail.is_latest&&<button className="secondary-button" disabled={busy} onClick={()=>startUpload(detail)}>Thay ảnh</button>}{detail.file_available&&(displayed?<button className="unified-text-button" onClick={()=>setShowSource(v=>!v)}>{showSource?'Ẩn file HR':'Xem file HR'}</button>:<a href={detail.download_url}>{detail.file_kind==='image'?'Tải ảnh gốc':'Tải file gốc'}</a>)}<details className="unified-history"><summary>Lịch sử</summary><div><p>Các lần HR đăng bảng cho Team · {periodLabel}, năm {month.slice(0,4)}. Bản mới nhất được mở mặc định.</p>{rows.map(p=><button aria-pressed={selected===p.uuid} key={p.uuid} onClick={()=>setSelected(p.uuid)}>Bản {p.version}{p.is_latest?' · Mới nhất':''}{!p.file_available?' · File hết hạn':''}</button>)}</div></details></div><p className="unified-input-note">{detail.file_available?`File gốc lưu đến ${new Date(detail.file_expires_at).toLocaleDateString('vi-VN')} · 3 tháng từ ngày đăng.`:'File gốc đã hết thời gian lưu 3 tháng. Số công đã nhập và lịch sử vẫn được giữ.'}</p></>:weekly?<div className="unified-empty"><h3>HR chưa đăng ảnh kỳ này</h3><p>{teamName} · {periodLabel}</p><p>{canPublish?'Bấm Đăng ảnh tuần để chọn ảnh và xem trước.':'Ảnh sẽ xuất hiện khi HR đăng bảng công.'}</p></div>:null}
   {weekly&&sourceRows.length?<MonthGrid rows={sourceRows} month={month} mapping={{}}/>:null}
   {/* A month board without an imported grid is only its source file: show it on the web, not just as a download. */}
   {detail&&(weekly||showSource||!displayed)&&<><BoardViewer item={detail} compact/>{displayed&&detail.file_available&&<a className="unified-source-download" href={detail.download_url}>Tải file gốc</a>}</>}
   {detail?.note&&<details className="unified-note"><summary>Ghi chú HR</summary><p>{detail.note}</p></details>}

   {weekly&&detail&&<p className="unified-input-note">Ảnh do HR đăng, hiển thị nguyên bản.</p>}

   <p className="unified-footnote">Nếu thấy sai, liên hệ HR.</p>
  </>}
 </section>
}
