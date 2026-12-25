import { useEffect, useRef, useState } from 'react'
import { request } from '../api'
import { ActualAttendance } from './ActualAttendance'
import type { Session } from '../types'
import { AppIcon } from '../components/AppIcon'
import { cx } from '../ui/tw'
import { Combobox } from '../ui/combobox'
import { Badge, Button, buttonClass, EmptyState, Notice, Select, Skeleton, surface } from '../ui/kit'
import { CountChip, dropZone, fieldLabel, input, textarea } from './ui'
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
 if(item.file_available===false)return <div className={cx(surface,'team-board-viewer px-5 py-4')} role="status"><p className="team-board-source-note text-[13px] leading-relaxed text-ink-2"><strong className="font-semibold text-ink">File gốc đã hết hạn (lưu 3 tháng).</strong></p></div>
 const tool='inline-flex h-8 min-w-8 cursor-pointer items-center justify-center gap-1.5 rounded-md! px-2 text-[13px] font-medium text-ink-2 hover:enabled:bg-surface hover:enabled:text-ink disabled:cursor-not-allowed disabled:opacity-40 focus-visible:shadow-ring focus-visible:outline-none'
 return <div className={cx('team-board-viewer min-w-0 overflow-hidden rounded-card border border-line bg-surface shadow-card [&:fullscreen]:overflow-auto [&:fullscreen]:rounded-none [&:fullscreen]:p-4',compact&&'[&:not(:fullscreen)>.team-board-viewer-toolbar]:hidden [&:fullscreen_.staff-board-expand]:hidden')} ref={viewer}>
  <div className="team-board-viewer-toolbar flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-2 px-3 py-2 text-[13px]"><strong className="inline-flex min-w-0 items-center gap-2 font-medium [overflow-wrap:anywhere] text-ink"><span className="text-ink-3"><AppIcon name={item.file_kind==='image'?'documents':'chart'} size={15}/></span>{item.filename}</strong><div className="flex items-center gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5">{<><button type="button" className={tool} aria-label="Thu nhỏ bảng công" disabled={zoom<=50} onClick={()=>setZoom(Math.max(50,zoom-25))}>−</button><span className="w-12 text-center text-xs font-medium text-ink tabular-nums">{zoom}%</span><button type="button" className={tool} aria-label="Phóng to bảng công" disabled={zoom>=250} onClick={()=>setZoom(Math.min(250,zoom+25))}>+</button></>}{document.fullscreenEnabled&&<button type="button" className={cx(tool,'border-l border-line rounded-l-none!')} aria-label="Xem bảng công toàn màn hình" onClick={()=>void viewer.current?.requestFullscreen().catch(()=>setFailed(true))}><AppIcon name="external" size={15}/>Toàn màn hình</button>}</div></div>
  {failed&&<div className="p-3"><Notice>Không mở được bản xem trước. Hãy tải file gốc để xem.</Notice></div>}
  {item.file_kind==='image'?<div className={cx('team-board-image max-h-[650px] overflow-auto bg-surface-2',compact?'p-3':'p-4 max-sm:p-2')}><img className="mx-auto block h-auto max-w-none rounded-sm shadow-card" alt={`Bảng công ${item.team_name}, tháng ${item.month}`} src={item.preview_url} style={{width:`${zoom}%`}} onError={()=>setFailed(true)}/></div>:<>
   {sheets.length>1&&<label className="team-board-sheet-picker m-3 flex max-w-xs items-center gap-2 text-[13px] font-medium text-ink-2">Sheet<Select aria-label="Sheet bảng công" value={sheetIndex} onChange={e=>setSheetIndex(Number(e.target.value))} className="h-8">{sheets.map((s,i)=><option value={i} key={s.name}>{s.name}</option>)}</Select></label>}
   {!compact&&item.preview?.notice&&<p className="team-board-source-note mx-3 my-2.5 text-xs leading-relaxed text-ink-3">{item.preview?.notice}</p>}
   {(sheet?.truncated||item.preview?.limited)&&<p className="team-board-source-note mx-3 my-2.5 text-xs leading-relaxed text-ink-3">Xem trước tối đa 5 sheet, 20.000 dòng và 40 cột mỗi sheet. Tải file gốc để xem đầy đủ.</p>}
   {sheet&&<StyledSheet key={sheet.name} sheet={sheet} zoom={zoom}/>}
  </>}
  {compact&&document.fullscreenEnabled&&<button type="button" className="staff-board-expand flex w-full cursor-pointer items-center justify-center gap-2 border-0 border-t border-line bg-surface px-3 py-2.5 text-[13px] font-medium text-ink-2 hover:bg-surface-2 hover:text-ink" onClick={()=>void viewer.current?.requestFullscreen().catch(()=>setFailed(true))}><AppIcon name="external" size={15}/>Mở lớn</button>}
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
 const teamName=teams.find(t=>t.uuid===team)?.name??'Team của tôi'
 const dateText=(value:string|null)=>value?new Date(value).toLocaleDateString('vi-VN'):''
 if(compact) return <section className="tw grid min-w-0 gap-4" aria-busy={loading}>
  <header className="flex flex-wrap items-end justify-between gap-3"><div className="grid gap-0.5"><h2 className="text-lg font-semibold text-ink">Bảng công tháng {Number(month.slice(5))}</h2><p className="text-[13px] text-ink-3">{teamName}</p></div><div className="flex min-w-0 items-center gap-2 max-sm:w-full"><input className={cx(input,'w-44 tabular-nums max-sm:flex-1')} aria-label="Tháng bảng công Team" type="month" required value={month} onChange={e=>{if(e.target.value)setMonth(e.target.value)}}/><details className="group relative"><summary aria-label="Tùy chọn bảng công" className={cx(buttonClass('secondary','md',true),'list-none [&::-webkit-details-marker]:hidden')}><AppIcon name="more" size={16}/></summary><div className="absolute top-[calc(100%+6px)] right-0 z-20 grid w-72 max-w-[calc(100vw-48px)] animate-pop-in gap-3 rounded-xl border border-line bg-surface p-4 text-[13px] shadow-pop"><strong className="font-semibold text-ink">Tùy chọn bảng công</strong>{teams.length>1&&<label className={fieldLabel}>Team<Combobox aria-label="Team bảng công" value={team} groups={[{label:'Team',options:teams.map(t=>({value:t.uuid,label:t.name,keywords:t.code}))}]} onValueChange={val=>setTeam(val)}/></label>}{detail&&<><a className="font-medium text-primary hover:underline" href={detail.download_url}>Tải file gốc</a><p className="text-ink-3">{detail.note||'HR không có ghi chú thêm.'}</p></>}<strong className="font-semibold text-ink">Bản HR đã gửi</strong><div className="grid max-h-64 gap-1 overflow-auto">{rows.map(row=><button type="button" key={row.uuid} aria-pressed={selected===row.uuid} onClick={()=>setSelected(row.uuid)} className={cx('flex cursor-pointer items-center justify-between gap-2 rounded-lg! px-2.5 py-2 text-left text-[13px] tabular-nums',selected===row.uuid?'bg-primary-transparent text-primary':'text-ink-2 hover:bg-surface-2')}><span>Bản {row.version}{row.is_latest?' · Mới nhất':''}</span><span className="text-xs text-ink-3">{dateText(row.published_at)}</span></button>)}</div></div></details></div></header>
  {session?.capabilities?.includes('leave_domain.view_own_actual_attendance')&&<details className={cx(surface,'group overflow-hidden')}><summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden"><span className="text-ink-3 transition-transform group-open:rotate-90"><AppIcon name="chevronRight" size={14}/></span>Công của tôi đã cập nhật</summary><div className="border-t border-line p-4"><ActualAttendance key={month} session={session} initialMonth={month} ownOnly/></div></details>}
  {error&&<Notice>{error}</Notice>}
  {loading?<div role="status" aria-label="Đang tải bảng công…"><Skeleton className="h-80 rounded-card"/></div>:!teams.length?<div className={surface}><EmptyState icon="lock" title="Bạn chưa có Team được phép xem bảng công."/></div>:!rows.length?<div className={surface}><EmptyState icon="documents" title="HR chưa gửi bảng công tháng này" description="Chọn tháng khác để xem bảng đã gửi."/></div>:detail?<><p className="text-xs text-ink-3">{detail.author} đăng {dateText(detail.published_at)} · {detail.is_latest?'Bản mới nhất':`Bản cũ ${detail.version}`}</p><BoardViewer key={detail.uuid} item={detail} compact/></>:<p role="status" className="text-sm text-ink-3">Đang mở bảng công…</p>}
 </section>
 const filters=<div className="flex flex-wrap items-end gap-3"><label className={fieldLabel}>Team<Combobox wrapperClassName="w-64 max-sm:w-full" aria-label="Team bảng công" value={team} disabled={busy||teams.length<2} groups={[{label:'Team',options:teams.map(t=>({value:t.uuid,label:t.name,keywords:t.code}))}]} onValueChange={val=>{setTeam(val);setNotice('')}}/></label><label className={fieldLabel}>Tháng<input className={cx(input,'w-48 tabular-nums max-sm:w-full')} aria-label="Tháng bảng công Team" type="month" required value={month} disabled={busy} onChange={e=>{if(e.target.value){setMonth(e.target.value);setNotice('')}}}/></label></div>
 const history=<div className="grid gap-1">{rows.map(row=><button type="button" key={row.uuid} aria-pressed={selected===row.uuid} onClick={()=>setSelected(row.uuid)} className={cx('flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-lg! border px-3 py-2 text-left text-[13px] tabular-nums',selected===row.uuid?'border-primary/40 bg-primary-transparent text-primary':'border-line text-ink-2 hover:bg-surface-2')}><strong className="font-medium">Bản {row.version}{row.is_latest?' · Hiện tại':''}</strong><span className="text-xs text-ink-3">{dateText(row.published_at)}</span></button>)}</div>
 return <section className="tw grid min-w-0 gap-4" aria-busy={loading||busy}>
  <header className="flex flex-wrap items-end justify-between gap-3"><div className="grid gap-0.5"><h2 className="text-lg font-semibold text-ink">{mode==='upload'?'Đăng bảng công':mode==='preview'?'Xem trước bảng công':'Bảng công Team'}</h2><p className="text-[13px] text-ink-3">{mode==='upload'?'Chọn Team và tháng trước khi tải file.':mode==='preview'?`${draft?.team_name} · Tháng ${draft?.month}`:'Xem nguyên bảng do HR đăng cho Team của bạn.'}</p></div>{mode==='list'&&canPublish&&<Button variant="primary" icon="plus" disabled={!teams.length||busy} onClick={()=>{setTitle(`Bảng công tháng ${month} – ${teams.find(t=>t.uuid===team)?.name??''}`);setNote('');setFile(null);setNotice('');setMode('upload')}}>Đăng bảng công</Button>}</header>
  {error&&<Notice>{error}</Notice>}{notice&&<Notice tone="success">{notice}</Notice>}
  {mode==='list'&&filters}
  {mode==='upload'?<form className="grid gap-4 lg:grid-cols-[minmax(260px,.8fr)_minmax(0,1.2fr)]" onSubmit={preview}><div className={cx(surface,'grid content-start gap-3.5 p-4')}>{filters}<label className={fieldLabel}>Tên bảng<input className={input} aria-label="Tên bảng công" required maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/></label><label className={fieldLabel}>Ghi chú<textarea className={textarea} aria-label="Ghi chú bảng công" maxLength={2000} value={note} onChange={e=>setNote(e.target.value)}/></label><p className="text-xs leading-relaxed text-ink-3">Toàn bộ thành viên Team đã chọn sẽ xem được bảng sau khi đăng. Hãy kiểm tra file chỉ chứa thông tin cần gửi cho Team đó.</p></div><div className="grid content-start gap-3"><label className={dropZone}><span className="grid size-10 place-items-center rounded-full bg-surface text-primary shadow-xs ring-1 ring-line"><AppIcon name="upload" size={18}/></span><strong className="text-sm font-semibold text-ink">Tải ảnh hoặc Excel</strong><span className="text-xs text-ink-3">PNG, JPG hoặc XLSX · Tối đa 10 MB</span><input aria-label="File bảng công Team" type="file" accept=".png,.jpg,.jpeg,.xlsx" required disabled={busy} onChange={e=>chooseFile(e.target.files?.[0])}/></label>{file&&<p className="text-[13px] [overflow-wrap:anywhere] text-ink-2 tabular-nums">{file.name} · {(file.size/1024).toFixed(0)} KB</p>}{localImage&&<img className="block max-h-72 w-full rounded-ctl bg-surface-2 object-contain p-3 ring-1 ring-line" src={localImage} alt="Ảnh bảng công vừa chọn"/>}{file&&!localImage&&<p className="text-xs text-ink-3">Excel sẽ được xem trước khi bấm nút bên dưới.</p>}</div><footer className="col-span-full flex justify-end gap-2 border-t border-line pt-3 max-sm:[&>button]:flex-1"><Button disabled={busy} onClick={()=>void discard('list')}>Hủy</Button><Button type="submit" variant="primary" disabled={busy||!file||!team}>{busy?'Đang tải…':'Xem trước'}</Button></footer></form>
  :mode==='preview'&&draft?<div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]"><BoardViewer key={draft.uuid} item={draft}/><aside className={cx(surface,'grid min-w-0 gap-3 p-4 text-[13px]')}><h3 className="text-[15px] font-semibold text-ink">Thông tin bảng công</h3><dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2"><dt className="text-ink-3">Team</dt><dd className="m-0 text-right [overflow-wrap:anywhere] text-ink">{draft.team_name}</dd><dt className="text-ink-3">Kỳ</dt><dd className="m-0 text-right text-ink tabular-nums">{draft.month}</dd><dt className="text-ink-3">Người đăng</dt><dd className="m-0 text-right text-ink">{draft.author}</dd><dt className="text-ink-3">Trạng thái</dt><dd className="m-0 text-right"><Badge tone="probation">Chưa đăng</Badge></dd></dl><p className="text-xs leading-relaxed text-ink-3">Kiểm tra Team và tháng trước khi đăng.</p>{draft.note&&<p className="whitespace-pre-wrap text-ink-2">{draft.note}</p>}<a className="font-medium text-primary hover:underline" href={draft.download_url}>Tải file gốc để kiểm tra</a><div className="flex flex-wrap gap-2 border-t border-line pt-3"><Button size="sm" disabled={busy} onClick={()=>void discard('upload')}>Quay lại chỉnh sửa</Button><Button size="sm" variant="primary" disabled={busy} onClick={()=>void publish()}>{busy?'Đang đăng…':'Đăng bảng công'}</Button></div></aside></div>
  :loading?<p role="status" className="text-sm text-ink-3">Đang tải bảng công…</p>:!teams.length?<div className={surface}><EmptyState icon="lock" title="Bạn chưa có Team được phép xem bảng công."/></div>:!rows.length?<div className={surface}><EmptyState icon="documents" title="Chưa có bảng công trong tháng này" description={canPublish?'Chọn Đăng bảng công để gửi bảng cho Team.':'HR chưa đăng bảng công cho Team và tháng đã chọn.'}/></div>
  :<div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]"><div className="grid min-w-0 gap-3">{item?<><header className="flex flex-wrap items-end justify-between gap-3"><div className="grid min-w-0 gap-0.5"><h3 className="text-[15px] font-semibold [overflow-wrap:anywhere] text-ink">{item.title}</h3><p className="text-xs text-ink-3 tabular-nums">{item.author} · {item.published_at?new Date(item.published_at).toLocaleString('vi-VN'):''} · Bản {item.version}{item.is_latest?' · Hiện tại':' · Bản cũ'}</p></div><a className={buttonClass('secondary','sm')} href={item.download_url}><AppIcon name="download" size={15}/>Tải file gốc</a></header><BoardViewer key={item.uuid} item={item}/></>:<p role="status" className="text-sm text-ink-3">Đang mở bảng công…</p>}</div><aside className={cx(surface,'grid min-w-0 gap-3 p-4 text-[13px]')}><h3 className="text-[15px] font-semibold text-ink">Ghi chú từ HR</h3><p className="whitespace-pre-wrap text-ink-2">{item?.note||'Không có ghi chú.'}</p><h3 className="flex items-center gap-2 border-t border-line pt-3 text-[15px] font-semibold text-ink">Lịch sử phiên bản <CountChip>{rows.length}</CountChip></h3>{history}</aside></div>}
 </section>
}
