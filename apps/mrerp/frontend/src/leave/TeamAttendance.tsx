import { useEffect, useRef, useState } from 'react'
import { request } from '../api'
import { ActualAttendance } from './ActualAttendance'
import type { Session } from '../types'
import { AppIcon } from '../components/AppIcon'
import './team-attendance.css'
import { StyledSheet, type Sheet } from './StyledSheet'

type TeamOption = {uuid:string; name:string; code:string}
type Publication = {uuid:string;team_uuid:string;team_name:string;month:string;title:string;note:string;filename:string;file_kind:'image'|'sheet';size:number;version:number;published_at:string|null;author:string;is_latest:boolean;file_available?:boolean;preview_url:string;download_url:string;preview?:{sheets?:Sheet[];limited?:boolean;notice?:string}}
const base='/api/v1/leave/team-boards/'
const currentMonth=()=>new Date().toLocaleDateString('sv-SE').slice(0,7)

export function BoardViewer({item,compact=false}:{item:Publication;compact?:boolean}) {
 const [zoom,setZoom]=useState(100)
 const [sheetIndex,setSheetIndex]=useState(0)
 const [failed,setFailed]=useState(false)
 const viewer=useRef<HTMLDivElement>(null)
 const sheets=item.preview?.sheets??[]
 const sheet=sheets[sheetIndex]
 if(item.file_available===false)return <div className="team-board-viewer" role="status"><p className="team-board-source-note"><strong>File gốc đã hết thời gian lưu 3 tháng.</strong><br/>Không còn ảnh hoặc Excel gốc để mở. Số công đã nhập và lịch sử vẫn được giữ.</p></div>
 return <div className={`team-board-viewer ${compact?'team-board-viewer--compact':''}`} ref={viewer}>
  <div className="team-board-viewer-toolbar"><strong>{item.filename}</strong><div>{<><button aria-label="Thu nhỏ bảng công" disabled={zoom<=50} onClick={()=>setZoom(Math.max(50,zoom-25))}>−</button><span>{zoom}%</span><button aria-label="Phóng to bảng công" disabled={zoom>=250} onClick={()=>setZoom(Math.min(250,zoom+25))}>+</button></>}{document.fullscreenEnabled&&<button aria-label="Xem bảng công toàn màn hình" onClick={()=>void viewer.current?.requestFullscreen().catch(()=>setFailed(true))}><AppIcon name="external"/>Toàn màn hình</button>}</div></div>
  {failed&&<p role="alert">Không mở được bản xem trước. Hãy tải file gốc để xem.</p>}
  {item.file_kind==='image'?<div className="team-board-image"><img alt={`Bảng công ${item.team_name}, tháng ${item.month}`} src={item.preview_url} style={{width:`${zoom}%`}} onError={()=>setFailed(true)}/></div>:<>
   {sheets.length>1&&<label className="team-board-sheet-picker">Sheet<select aria-label="Sheet bảng công" value={sheetIndex} onChange={e=>setSheetIndex(Number(e.target.value))}>{sheets.map((s,i)=><option value={i} key={s.name}>{s.name}</option>)}</select></label>}
   {!compact&&<p className="team-board-source-note">{item.preview?.notice}</p>}
   {(sheet?.truncated||item.preview?.limited)&&<p className="team-board-source-note">Xem trước tối đa 5 sheet, 20.000 dòng và 40 cột mỗi sheet. Tải file gốc để xem đầy đủ.</p>}
   {sheet&&<StyledSheet key={sheet.name} sheet={sheet} zoom={zoom}/>}
  </>}
  {compact&&document.fullscreenEnabled&&<button className="staff-board-expand" onClick={()=>void viewer.current?.requestFullscreen().catch(()=>setFailed(true))}><AppIcon name="external"/>Mở lớn</button>}
 </div>
}

export function TeamAttendance({compact=false,session}:{compact?:boolean;session?:Session}) {
 const [teams,setTeams]=useState<TeamOption[]>([])
 const [canPublish,setCanPublish]=useState(false)
 const [team,setTeam]=useState('')
 const [month,setMonth]=useState(currentMonth)
 const [rows,setRows]=useState<Publication[]>([])
 const [selected,setSelected]=useState('')
 const [detail,setDetail]=useState<Publication|null>(null)
 const [mode,setMode]=useState<'list'|'upload'|'preview'>('list')
 const [file,setFile]=useState<File|null>(null)
 const [localImage,setLocalImage]=useState('')
 const [title,setTitle]=useState('')
 const [note,setNote]=useState('')
 const [draft,setDraft]=useState<Publication|null>(null)
 const [busy,setBusy]=useState(false)
 const [loading,setLoading]=useState(true)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 const [refresh,setRefresh]=useState(0)
 useEffect(()=>{let active=true;request<{teams:TeamOption[];can_publish:boolean}>(base+'options/').then(data=>{if(active){setTeams(data.teams);setCanPublish(data.can_publish);setTeam(data.teams[0]?.uuid??'');if(!data.teams.length)setLoading(false)}}).catch(e=>{if(active){setError(e.message);setLoading(false)}});return()=>{active=false}},[])
 useEffect(()=>{if(!team)return;let active=true;setLoading(true);setError('');setRows([]);setSelected('');setDetail(null);request<Publication[]>(`${base}?month=${month}&team_uuid=${team}`).then(data=>{if(active){setRows(data);setSelected(data[0]?.uuid??'')}}).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[team,month,refresh])
 useEffect(()=>{setDetail(null);if(!selected)return;let active=true;request<Publication>(base+selected+'/').then(data=>{if(active)setDetail(data)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[selected])
 useEffect(()=>{if(!file||!file.type.startsWith('image/')){setLocalImage('');return}const url=URL.createObjectURL(file);setLocalImage(url);return()=>URL.revokeObjectURL(url)},[file])
 useEffect(()=>{if(!draft)return;const handler=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',handler);return()=>window.removeEventListener('beforeunload',handler)},[draft])
 async function preview(event:React.FormEvent) {
  event.preventDefault();if(!file)return
  setBusy(true);setError('');setNotice('')
  const data=new FormData();data.append('team_uuid',team);data.append('month',month);data.append('title',title);data.append('note',note);data.append('file',file)
  try{const item=await request<Publication>(base+'upload-preview/',{method:'POST',body:data});setDraft(item);setMode('preview')}
  catch(e){setError(e instanceof Error?e.message:'Không xem trước được file.')}
  finally{setBusy(false)}
 }
 async function discard(next:'list'|'upload') {
  setBusy(true);setError('')
  try{if(draft)await request(base+draft.uuid+'/',{method:'DELETE'});setDraft(null);setMode(next);if(next==='list')setFile(null)}
  catch(e){setError(e instanceof Error?e.message:'Không hủy được bản xem trước.')}
  finally{setBusy(false)}
 }
 async function publish() {
  if(!draft)return;setBusy(true);setError('')
  try{const item=await request<Publication>(base+draft.uuid+'/publish/',{method:'POST'});setDraft(null);setMode('list');setFile(null);setNotice(`Đã đăng bản ${item.version} cho ${item.team_name}, tháng ${item.month}.`);setRefresh(value=>value+1)}
  catch(e){setError(e instanceof Error?e.message:'Không đăng được bảng công.')}
  finally{setBusy(false)}
 }
 function chooseFile(value?:File) {
  if(!value)return
  if(!/\.(png|jpe?g|xlsx)$/i.test(value.name)||value.size>10*1024*1024||!value.size){setError('Chọn PNG, JPG hoặc XLSX lớn hơn 0 byte, tối đa 10 MB.');setFile(null);return}
  setError('');setFile(value)
 }
 const item=mode==='preview'?draft:detail
 if(compact) return <section className="team-attendance team-attendance--staff" aria-busy={loading}>
  <header className="staff-board-heading"><div><h2>Bảng công tháng {Number(month.slice(5))}</h2><p>{teams.find(t=>t.uuid===team)?.name??'Team của tôi'}</p></div><div className="staff-board-controls"><input aria-label="Tháng bảng công Team" type="month" required value={month} onChange={e=>{if(e.target.value)setMonth(e.target.value)}}/><details className="staff-board-options"><summary aria-label="Tùy chọn bảng công">⋯</summary><div className="staff-board-options-panel"><strong>Tùy chọn bảng công</strong>{teams.length>1&&<label>Team<select aria-label="Team bảng công" value={team} onChange={e=>setTeam(e.target.value)}>{teams.map(t=><option key={t.uuid} value={t.uuid}>{t.name}</option>)}</select></label>}{detail&&<><a href={detail.download_url}>Tải file gốc</a><p>{detail.note||'HR không có ghi chú thêm.'}</p></>}<strong>Bản HR đã gửi</strong><div className="team-attendance-history">{rows.map(row=><button key={row.uuid} aria-pressed={selected===row.uuid} onClick={()=>setSelected(row.uuid)}><span>Bản {row.version}{row.is_latest?' · Mới nhất':''}</span><span>{row.published_at?new Date(row.published_at).toLocaleDateString('vi-VN'):''}</span></button>)}</div></div></details></div></header>
  {session?.capabilities?.includes('leave_domain.view_own_actual_attendance')&&<details className="staff-own-attendance"><summary>Công của tôi đã cập nhật</summary><ActualAttendance key={month} session={session} initialMonth={month} ownOnly/></details>}
  {error&&<div className="alert alert--error" role="alert">{error}</div>}
  {loading?<p role="status">Đang tải bảng công…</p>:!teams.length?<div className="empty-state">Bạn chưa có Team được phép xem bảng công.</div>:!rows.length?<div className="empty-state"><strong>HR chưa gửi bảng công tháng này</strong><p>Chọn tháng khác để xem bảng đã gửi.</p></div>:detail?<><p className="staff-board-caption">{detail.author} đăng {detail.published_at?new Date(detail.published_at).toLocaleDateString('vi-VN'):''} · {detail.is_latest?'Bản mới nhất':`Bản cũ ${detail.version}`}</p><BoardViewer key={detail.uuid} item={detail} compact/></>:<p role="status">Đang mở bảng công…</p>}
 </section>
 return <section className="team-attendance" aria-busy={loading||busy}>
  <header className="team-attendance-heading"><div><h2>{mode==='upload'?'Đăng bảng công':mode==='preview'?'Xem trước bảng công':'Bảng công Team'}</h2><p>{mode==='upload'?'Chọn Team và tháng trước khi tải file.':mode==='preview'?`${draft?.team_name} · Tháng ${draft?.month}`:'Xem nguyên bảng do HR đăng cho Team của bạn.'}</p></div>{mode==='list'&&canPublish&&<button className="primary-button" disabled={!teams.length||busy} onClick={()=>{setTitle(`Bảng công tháng ${month} – ${teams.find(t=>t.uuid===team)?.name??''}`);setNote('');setFile(null);setNotice('');setMode('upload')}}><AppIcon name="plus"/>Đăng bảng công</button>}</header>
  {error&&<div className="alert alert--error" role="alert">{error}</div>}{notice&&<p className="team-board-notice" role="status">{notice}</p>}
  {mode==='list'&&<div className="team-attendance-filters"><label>Team<select aria-label="Team bảng công" value={team} disabled={busy||teams.length<2} onChange={e=>{setTeam(e.target.value);setNotice('')}}>{teams.map(t=><option key={t.uuid} value={t.uuid}>{t.name}</option>)}</select></label><label>Tháng<input aria-label="Tháng bảng công Team" type="month" required value={month} disabled={busy} onChange={e=>{if(e.target.value){setMonth(e.target.value);setNotice('')}}}/></label></div>}
  {mode==='upload'?<form className="team-attendance-upload" onSubmit={preview}><div className="team-attendance-fields"><div className="team-attendance-filters"><label>Team<select aria-label="Team bảng công" value={team} disabled={busy||teams.length<2} onChange={e=>{setTeam(e.target.value);setNotice('')}}>{teams.map(t=><option key={t.uuid} value={t.uuid}>{t.name}</option>)}</select></label><label>Tháng<input aria-label="Tháng bảng công Team" type="month" required value={month} disabled={busy} onChange={e=>{if(e.target.value){setMonth(e.target.value);setNotice('')}}}/></label></div><label>Tên bảng<input aria-label="Tên bảng công" required maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/></label><label>Ghi chú<textarea aria-label="Ghi chú bảng công" maxLength={2000} value={note} onChange={e=>setNote(e.target.value)}/></label><p>Toàn bộ thành viên Team đã chọn sẽ xem được bảng sau khi đăng. Hãy kiểm tra file chỉ chứa thông tin cần gửi cho Team đó.</p></div><div><label className="team-attendance-drop"><AppIcon name="paperclip"/><strong>Tải ảnh hoặc Excel</strong><span>PNG, JPG hoặc XLSX · Tối đa 10 MB</span><input aria-label="File bảng công Team" type="file" accept=".png,.jpg,.jpeg,.xlsx" required disabled={busy} onChange={e=>chooseFile(e.target.files?.[0])}/></label>{file&&<p className="team-attendance-filename">{file.name} · {(file.size/1024).toFixed(0)} KB</p>}{localImage&&<img className="team-attendance-local-preview" src={localImage} alt="Ảnh bảng công vừa chọn"/>}{file&&!localImage&&<p>Excel sẽ được xem trước khi bấm nút bên dưới.</p>}</div><footer><button type="button" className="secondary-button" disabled={busy} onClick={()=>void discard('list')}>Hủy</button><button className="primary-button" disabled={busy||!file||!team}>{busy?'Đang tải…':'Xem trước'}</button></footer></form>:mode==='preview'&&draft?<div className="team-attendance-layout"><BoardViewer key={draft.uuid} item={draft}/><aside className="team-attendance-information"><h3>Thông tin bảng công</h3><dl><dt>Team</dt><dd>{draft.team_name}</dd><dt>Kỳ</dt><dd>{draft.month}</dd><dt>Người đăng</dt><dd>{draft.author}</dd><dt>Trạng thái</dt><dd>Chưa đăng</dd></dl><p>Kiểm tra đúng Team, tháng và nội dung trước khi đăng. Bảng này không tự tính công hoặc lương.</p>{draft.note&&<p className="preserve-lines">{draft.note}</p>}<a href={draft.download_url}>Tải file gốc để kiểm tra</a><div className="team-attendance-preview-actions"><button className="secondary-button" disabled={busy} onClick={()=>void discard('upload')}>Quay lại chỉnh sửa</button><button className="primary-button" disabled={busy} onClick={()=>void publish()}>{busy?'Đang đăng…':'Đăng bảng công'}</button></div></aside></div>:loading?<p role="status">Đang tải bảng công…</p>:!teams.length?<p className="empty-state">Bạn chưa có Team được phép xem bảng công.</p>:!rows.length?<div className="empty-state"><strong>Chưa có bảng công trong tháng này</strong><p>{canPublish?'Chọn Đăng bảng công để gửi bảng cho Team.':'HR chưa đăng bảng công cho Team và tháng đã chọn.'}</p></div>:<div className="team-attendance-layout"><div>{item?<><header className="team-attendance-document-heading"><div><h3>{item.title}</h3><p>{item.author} · {item.published_at?new Date(item.published_at).toLocaleString('vi-VN'):''} · Bản {item.version}{item.is_latest?' · Hiện tại':' · Bản cũ'}</p></div><a className="secondary-button" href={item.download_url}>Tải file gốc</a></header><BoardViewer key={item.uuid} item={item}/></>:<p role="status">Đang mở bảng công…</p>}</div><aside className="team-attendance-information"><h3>Ghi chú từ HR</h3><p className="preserve-lines">{item?.note||'Không có ghi chú.'}</p><h3>Lịch sử phiên bản</h3><div className="team-attendance-history">{rows.map(row=><button key={row.uuid} aria-pressed={selected===row.uuid} className={selected===row.uuid?'selected':''} onClick={()=>setSelected(row.uuid)}><strong>Bản {row.version}{row.is_latest?' · Hiện tại':''}</strong><span>{row.published_at?new Date(row.published_at).toLocaleDateString('vi-VN'):''}</span></button>)}</div><p className="team-board-source-note">Bảng chung của Team. Ký hiệu và kết quả giữ theo file HR; không thay công dự kiến hoặc công từng ngày.</p></aside></div>}
 </section>
}
