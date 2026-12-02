import {Fragment,useEffect,useState} from 'react'
import {request} from '../api'
import './webcake-rejection-log.css'

// ADR-0105: orders that never reached the CRM. "Webcake chưa gửi": numbers Webcake skipped (the page did not send).
// "CRM từ chối": deliveries the CRM refused. Orders the CRM took but held by company rules are in "Đơn cần kiểm tra".
import {historyPath,pullPath,rejectionsPath,workspacesPath,type GapRow,type PullRun,type RejectionLog,type RejectionRow,type Workspace} from './webcake-rejection-api'

const label:Record<RejectionRow['reason'],string>={too_large:'Đơn quá lớn',bad_key:'Sai khóa API',invalid_request:'Nội dung không hợp lệ'}
const kb=(n:number)=>(n/1024).toLocaleString('vi-VN',{maximumFractionDigits:1})
const clock=(s:string|null)=>s?new Date(s).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit'}):'…'
const how=(by:string|null)=>by==='history'?'Lấy đơn lịch sử':'webhook gửi lại'
const known=(r:RejectionRow)=>!!(r.display_id||r.page_id||r.ads_code)
function why(r:RejectionRow,limit:number){
 if(r.reason==='too_large')return `Đơn nặng ${kb(r.size)} KB, CRM chỉ nhận tối đa ${kb(limit)} KB.`
 if(r.reason==='bad_key'){
  const key=r.key_hint?`khóa đuôi …${r.key_hint}`:'khóa không hợp lệ'
  const where=r.key_config?` Khóa này là của “${r.key_config}”.`:' Khóa này không có trong CRM (có thể là khóa cũ đã xóa, hoặc dán nhầm).'
  if(!known(r))return `Lượt gửi chỉ ${r.size} byte, không có trang, mã đơn hay mã Ads, gửi bằng ${key}. CRM không biết của Team nào. Thường gặp khi cài webhook dạng “JSON tự chọn” hoặc bấm “Kiểm tra kết nối” bằng khóa sai.`
  return `Trang gửi bằng ${key}.${where}`
 }
 return `CRM không đọc được đơn này (mã lỗi ${r.code||r.status}).`
}
function todo(r:RejectionRow){
 const who=r.ads_name||r.ads_code||'Leader'
 const page=r.page_name?`trang “${r.page_name}”`:'trang của đơn'
 if(r.reason==='too_large')return 'Kỹ thuật cần nâng giới hạn nhận đơn. Bổ sung đơn này bằng Lấy đơn lịch sử.'
 if(r.reason==='bad_key'){
  if(!known(r))return `Hỏi ai vừa cài hoặc sửa webhook trên Webcake lúc ${clock(r.seen_at)}. Trong mẫu JSON nên có các trường display_id, page_id, location, ads để CRM nhận diện được.`
  return `${who} mở ${page} trên Webcake, thay khóa webhook bằng khóa của Team (lấy ở Cấu hình API).`
 }
 return `${who} mở ${page}, kiểm tra lại webhook; báo kỹ thuật nếu vẫn lỗi.`
}
const today=()=>new Date(Date.now()+7*3600e3).toISOString().slice(0,10)
const Status=({done}:{done:boolean})=>done?<span className="rl-st ok">Đã bổ sung vào CRM</span>:<span className="rl-st miss">Chưa vào CRM</span>
const tone:Record<string,string>={missing:'miss',failed:'miss',pulling:'run',paused:'warn',processing:'run',added:'ok',held:'warn'}
type Stated=Pick<GapRow,'state'|'state_label'|'note'|'recovered_at'>
const gapState=(g:Stated)=>g.state||(g.recovered_at?'added':'missing')
const canPick=(g:Stated)=>['missing','failed'].includes(gapState(g))
const refPick=(r:RejectionRow)=>!!r.display_id&&!r.recovered_at&&!!r.state&&canPick(r)
function GapStatus({g,review}:{g:Stated;review:string}){
 const s=gapState(g),text=g.state_label??(s==='added'?'Đã bổ sung vào CRM':'Chưa vào CRM')
 return <><span className={`rl-st ${tone[s]??'gray'}`}>{text}{g.note?` · ${g.note}`:''}</span>{s==='held'&&<a className="rl-go" href={review}>Mở ↗</a>}</>
}
function gapWhy(g:GapRow){
 const s=gapState(g)
 if(s==='added')return <p><b>Đã bổ sung:</b> đơn đã có trong CRM{g.recovered_at?` lúc ${clock(g.recovered_at)}`:''} qua {how(g.recovered_by)}, không cần làm gì thêm.</p>
 if(s==='held')return <p><b>Đã về CRM, đang giữ:</b> {g.note||'vướng quy định'}. Xử lý ở Đơn cần kiểm tra.</p>
 if(s==='processing')return <p><b>Đã về CRM:</b> đang xét đơn theo quy định, vài phút sau tải lại.</p>
 if(s==='pulling')return <p><b>Đang lấy:</b> CRM đang đọc đơn #{g.display_id} từ Webcake.</p>
 if(s==='paused')return <p><b>Tạm dừng:</b> lượt lấy đơn #{g.display_id} đang dừng. Bấm “Tiếp tục” ở thanh tiến độ để lấy tiếp.</p>
 if(s==='other_team')return <p><b>Không thuộc Team:</b> đơn của trang Team khác dùng chung workspace Webcake.</p>
 if(s==='test')return <p><b>Đơn thử:</b> trang hoặc đơn đã đánh dấu là thử, không tính doanh số.</p>
 if(s==='not_found')return <p><b>Khóa đọc không thấy đơn:</b> đơn #{g.display_id} đã bị xóa trên Webcake, hoặc khóa đọc không có quyền với trang của đơn.</p>
 if(s==='excluded')return <p><b>Đã loại:</b> {g.note}. Không cộng doanh số.</p>
 return <><p><b>Vì sao:</b> Webcake đã tạo đơn #{g.display_id} nhưng trang của đơn không gửi về CRM{s==='failed'&&g.note?` (lần lấy trước: ${g.note})`:''}.</p><p><b>Cần làm:</b> chọn đơn rồi bấm “Lấy về CRM”. Ads gắn lại webhook CRM cho trang của đơn để các đơn sau tự về.</p></>
}

// 23/11: progress of the Team's open pull. Reading goes through every order of the day on Webcake (the total is known
// after the first page); importing judges only the chosen orders, one by one. Pause keeps the place, resume goes on.
function PullProgress({run,day,busy,onControl}:{run:PullRun;day:string;busy:boolean;onControl:(a:'pause'|'resume')=>void}){
 const paused=run.state==='paused',reading=run.phase==='reading',total=run.total??0
 const step=reading?`Bước 1/2 · Đọc đơn trong ngày trên Webcake: ${run.done}/${run.total??'…'} đơn`:`Bước 2/2 · Đưa đơn vào CRM: ${run.done}/${total} đơn`
 const other=run.date!==day?` · lượt của ngày ${run.date.split('-').reverse().join('/')}`:''
 return <div className="rl-progress" role="status" aria-live="polite">
  <div className="rl-progress-text"><b>{paused?'Đã tạm dừng':'Đang lấy'} {run.count} đơn về CRM</b><span>{step}{other}</span></div>
  {reading&&run.total===null?<progress aria-label="Tiến độ lấy đơn"/>:<progress aria-label="Tiến độ lấy đơn" max={Math.max(1,total)} value={Math.min(run.done,total)}/>}
  <button className="rl-pause" disabled={busy} onClick={()=>onControl(paused?'resume':'pause')}>{paused?'Tiếp tục':'Tạm dừng'}</button>
 </div>
}

export function WebcakeRejectionLog({team}:{team:string}){
 const [date,setDate]=useState(today),[loaded,setLoaded]=useState<{key:string;data:RejectionLog|null;error:string}|null>(null)
 const key=team+'|'+date,data=loaded?.key===key?loaded.data:null,error=loaded?.key===key?loaded.error:''
 const [kind,setKind]=useState<'gap'|'ref'>('gap'),[open,setOpen]=useState<string|null>(null),[copied,setCopied]=useState('')
 const [naming,setNaming]=useState<string|null>(null),[named,setNamed]=useState<Workspace|null>(null),[nameError,setNameError]=useState('')
 const [picked,setPicked]=useState<{key:string;ids:string[]}>({key:'',ids:[]}),[version,setVersion]=useState(0),[pullError,setPullError]=useState(''),[pulling,setPulling]=useState(false)
 useEffect(()=>{const c=new AbortController(),k=team+'|'+date;request<RejectionLog>(`${rejectionsPath}?${new URLSearchParams({team,date})}`,{signal:c.signal}).then(d=>setLoaded({key:k,data:d,error:''})).catch(e=>{if(!c.signal.aborted)setLoaded({key:k,data:null,error:e instanceof Error?e.message:'Không tải được nhật ký. Thử lại.'})});return()=>c.abort()},[team,date,version])
 const review=`/crm/orders?${new URLSearchParams({team,view:'review',from:date,to:date})}`
 const gaps=data?.gaps??[]
 const ids=picked.key===key+kind?picked.ids:[],pull=data?.pull
 const open_=kind==='gap'?gaps.map(g=>({id:g.display_id,ok:canPick(g)})).filter(x=>x.ok):(data?.results??[]).filter(refPick).map(r=>({id:r.display_id,ok:true}))
 // Reload only while a pull runs. A late order still being judged ('processing') can wait for a manual reload.
 const busy=!!pull?.active||gaps.some(g=>gapState(g)==='pulling')
 useEffect(()=>{if(!busy)return;const t=setTimeout(()=>setVersion(v=>v+1),5000);return()=>clearTimeout(t)},[busy,data])
 const pick=(id:string,on:boolean)=>setPicked({key:key+kind,ids:on?[...new Set([...ids,id])]:ids.filter(x=>x!==id)})
 const pickAll=(on:boolean)=>setPicked({key:key+kind,ids:on?[...new Set(open_.map(x=>x.id))]:[]})
 const control=async(action:'pause'|'resume')=>{const run=pull?.run;if(!run)return;setPulling(true);setPullError('');try{await request(historyPath,{method:'POST',body:JSON.stringify({team_uuid:team,action,run_uuid:run.uuid})});setVersion(v=>v+1)}catch(e){setPullError(e instanceof Error?e.message:'Chưa thực hiện được. Thử lại.')}finally{setPulling(false)}}
 const pullNow=async()=>{if(!ids.length)return;setPulling(true);setPullError('');try{await request(pullPath,{method:'POST',body:JSON.stringify({team,date,display_ids:ids})});setPicked({key:key+kind,ids:[]});setVersion(v=>v+1)}catch(e){setPullError(e instanceof Error?e.message:'Không lấy được đơn. Thử lại.')}finally{setPulling(false)}}
 const bar=<div className="rl-pick"><label><input type="checkbox" checked={!!open_.length&&ids.length===new Set(open_.map(x=>x.id)).size} disabled={!pull?.configured||!open_.length} onChange={e=>pickAll(e.target.checked)}/> Chọn tất cả chưa vào CRM</label><span>{ids.length} đơn đã chọn</span><span className="rl-spacer"/>
  {!!ids.length&&<button className="rl-clear" onClick={()=>pickAll(false)}>Bỏ chọn</button>}
  <button className="rl-pull" disabled={!ids.length||!pull?.configured||!!pull?.active||!!pull?.paused||pulling} onClick={pullNow}>{pull?.active?'Đang lấy đơn…':pull?.paused?'Đang tạm dừng':ids.length?`Lấy ${ids.length} đơn về CRM`:'Lấy về CRM'}</button></div>
 const progress=pull?.run&&<PullProgress run={pull.run} day={date} busy={pulling} onControl={control}/>
 const copy=(id:string)=>{navigator.clipboard?.writeText(id).catch(()=>undefined);setCopied(id)}
 const toggle=(key:string)=>setOpen(open===key?null:key)
 const space=named&&named.organization_id===data?.workspace?.organization_id?named:data?.workspace
 const saveName=async()=>{if(!space||naming===null)return;setNameError('');try{setNamed(await request<Workspace>(workspacesPath,{method:'PUT',body:JSON.stringify({organization_id:space.organization_id,name:naming})}));setNaming(null)}catch(e){setNameError(e instanceof Error?e.message:'Không lưu được tên.')}}
 return <section className="rl" aria-label="Nhật ký nhận đơn">
  <div className="rl-bar">
   <input type="date" aria-label="Ngày" value={date} max={today()} onChange={e=>{if(e.target.value){setDate(e.target.value);setOpen(null)}}}/>
   <div className="rl-seg" role="group" aria-label="Loại đơn chưa vào CRM">
    <button aria-pressed={kind==='gap'} onClick={()=>{setKind('gap');setOpen(null);setPullError('')}}>Webcake chưa gửi <em>{data?(data.gap_missing??gaps.length):'…'}</em></button>
    <button aria-pressed={kind==='ref'} onClick={()=>{setKind('ref');setOpen(null);setPullError('')}}>CRM từ chối <em>{data?data.rejected:'…'}</em></button>
   </div>
   <span className="rl-spacer"/>
   {data&&<span className="rl-sum">{data.webcake_total?`${data.webcake_total} đơn Webcake · ${data.webcake_received} đã vào CRM · `:`${data.received} đã nhận · `}<a href={review}>{data.held} giữ theo quy định ↗</a></span>}
  </div>
  {error&&<p role="alert" className="crm-error">{error}</p>}
  {data&&pull&&!pull.configured&&<p className="rl-key" role="note"><b>Chưa có khóa đọc Webcake</b> cho workspace {space?.name||space?.organization_id||'của Team'}, nên chưa lấy đơn về được. Người quản trị workspace trên Webcake cấp khóa đọc cho kỹ thuật cài vào CRM.</p>}
  {!data&&!error&&<p role="status">Đang tải nhật ký…</p>}
  {progress}
  {data&&kind==='gap'&&<>
   <p className="rl-hint">Đơn có trên Webcake nhưng trang không gửi về CRM. Chọn đơn rồi bấm “Lấy về CRM”: đơn hợp lệ vào doanh số, đơn vướng quy định sang Đơn cần kiểm tra. Danh sách chung cho cả workspace Webcake.</p>
   {pullError&&<p role="alert" className="crm-error">{pullError}</p>}
   {gaps.length?<div className="table-wrap">
    {bar}
    <table className="rl-table rl-gap">
    <colgroup><col className="c-pick"/><col className="c-num"/><col className="c-gtime"/><col className="c-ads"/><col className="c-gstate"/><col className="c-gact"/></colgroup>
    <thead><tr><th><span className="sr-only">Chọn</span></th><th>Mã đơn Webcake</th><th>Khách đặt trong khoảng</th><th>Nhân sự Ads</th><th>Tình trạng</th><th><span className="sr-only">Thao tác</span></th></tr></thead>
    <tbody>{gaps.map(g=>{const key='g'+g.display_id,expanded=open===key,on=ids.includes(g.display_id);return <Fragment key={key}>
     <tr className={expanded?'rl-open':on?'rl-picked':''}>
      <td>{canPick(g)&&<input type="checkbox" aria-label={`Chọn đơn ${g.display_id}`} checked={on} disabled={!pull?.configured} onChange={e=>pick(g.display_id,e.target.checked)}/>}</td>
      <td className="rl-num">#{g.display_id}</td>
      <td className="rl-time">{clock(g.from)} – {clock(g.to)}</td>
      <td>{g.ads_code?<><b>{g.ads_code}</b><small className="rl-line rl-clip">{g.ads_name||'Chưa có trong ERP'}</small></>:<span className="rl-muted">—</span>}</td>
      <td><GapStatus g={g} review={review}/></td>
      <td className="rl-act"><button className="rl-copy" onClick={()=>copy(g.display_id)}>{copied===g.display_id?'Đã chép':'Chép mã'}</button><button className="rl-toggle" aria-expanded={expanded} aria-label={`Chi tiết đơn ${g.display_id}`} onClick={()=>toggle(key)}>›</button></td>
     </tr>
     {expanded&&<tr className="rl-more"><td/><td colSpan={5}>{gapWhy(g)}</td></tr>}
    </Fragment>})}</tbody></table></div>
   :<div className="wc-empty">Trong ngày này Webcake không bỏ sót đơn nào.</div>}
  </>}
  {data&&kind==='ref'&&pullError&&<p role="alert" className="crm-error">{pullError}</p>}
  {data&&kind==='ref'&&!!data.results.length&&<p className="rl-hint">Đơn có mã đơn Webcake chọn được để “Lấy về CRM”. Lượt gửi không có mã đơn không lấy lại được: cần sửa webhook.</p>}
  {data&&kind==='ref'&&(data.results.length?<div className="table-wrap">{bar}<table className="rl-table rl-ref">
   <colgroup><col className="c-pick"/><col className="c-time"/><col className="c-order"/><col className="c-team"/><col className="c-ads"/><col/><col className="c-why"/><col className="c-state"/><col className="c-more"/></colgroup>
   <thead><tr><th><span className="sr-only">Chọn</span></th><th>Lúc</th><th>Đơn · Page</th><th>Team</th><th>Nhân sự Ads</th><th>Camp</th><th>Lý do</th><th>Tình trạng</th><th><span className="sr-only">Chi tiết</span></th></tr></thead>
   <tbody>{data.results.map(r=>{const key='r'+r.id,expanded=open===key,on=ids.includes(r.display_id);return <Fragment key={key}>
    <tr className={expanded?'rl-open':on?'rl-picked':''}>
     <td>{refPick(r)&&<input type="checkbox" aria-label={`Chọn lượt ${r.display_id}`} checked={on} disabled={!pull?.configured} onChange={e=>pick(r.display_id,e.target.checked)}/>}</td>
     <td className="rl-time">{clock(r.seen_at)}<small className="rl-line">gửi {r.attempts} lần</small></td>
     <td>{r.display_id?<b>#{r.display_id}</b>:<b className="rl-unk">Không có mã đơn</b>}<small className="rl-line rl-clip">{r.page_name||(r.page_id?'Page chưa kết nối':'Nội dung không có trang')}</small></td>
     <td>{r.team_known?<><b>{r.team_name||'Team'}</b><small className="rl-line rl-clip">{r.workspace||space?.name||'Workspace chưa đặt tên'}</small></>:<><b className="rl-unk">Chưa nhận diện</b><small className="rl-line">{r.key_hint?`Khóa lạ …${r.key_hint}`:'Không có khóa'}</small></>}</td>
     <td>{r.ads_code?<><b>{r.ads_code}</b><small className="rl-line rl-clip">{r.ads_name||'Chưa có trong ERP'}</small></>:<span className="rl-muted">—</span>}</td>
     <td>{r.campaign?<span className="rl-clip" title={r.campaign}>{r.campaign}</span>:<span className="rl-muted">—</span>}</td>
     <td><span className="rl-dot" aria-hidden="true"/>{label[r.reason]}</td>
     <td>{r.state&&r.state!=='missing'?<GapStatus g={r} review={review}/>:r.recovered_at?<Status done/>:known(r)?<Status done={false}/>:<span className="rl-st unk">Chưa nhận diện</span>}</td>
     <td className="rl-act"><button className="rl-toggle" aria-expanded={expanded} aria-label={`Chi tiết lượt ${r.display_id||r.id.slice(0,8)}`} onClick={()=>toggle(key)}>›</button></td>
    </tr>
    {expanded&&<tr className="rl-more"><td/><td/><td colSpan={7}>
     <dl className="rl-grid">
      <dt>Thời gian</dt><dd>{clock(r.seen_at)}{r.last_seen_at&&r.attempts>1?` – ${clock(r.last_seen_at)}`:''} · Webcake gửi {r.attempts} lần</dd>
      {r.display_id&&<><dt>Đơn Webcake</dt><dd>#{r.display_id}{r.placed_at?` · khách đặt lúc ${r.placed_at.replace('T',' ').slice(0,19)}`:''}</dd></>}
      {(r.page_name||r.location)&&<><dt>Page</dt><dd>{r.page_name}{r.location&&<span className="rl-mono"> {r.location.replace('https://','')}</span>}</dd></>}
      {r.team_known&&<><dt>Team</dt><dd>{r.team_name} · {r.workspace||space?.name||'Workspace chưa đặt tên'}</dd></>}
      {r.ads_code&&<><dt>Nhân sự Ads</dt><dd>{r.ads_code}{r.ads_name?` · ${r.ads_name}`:''} (mã Ads trong form)</dd></>}
      {r.campaign&&<><dt>Camp</dt><dd>{r.campaign}</dd></>}
      {r.key_hint&&<><dt>Khóa đã dùng</dt><dd>đuôi …{r.key_hint}{r.key_config?` · ${r.key_config}`:' · không có trong CRM'}</dd></>}
      {!!r.fields?.length&&<><dt>Trường đã gửi</dt><dd className="rl-mono">{r.fields.join(', ')}</dd></>}
     </dl>
     <div className="rl-box">
      <p><b>Vì sao:</b> {why(r,data.limit)}</p>
      {r.state&&!['missing','failed'].includes(r.state)?gapWhy({...r,from:null,to:null}):r.recovered_at?<p><b>Đã bổ sung:</b> lúc {clock(r.recovered_at)} qua {how(r.recovered_by)}. Không cần làm gì thêm.</p>:<p><b>Cần làm:</b> {refPick(r)?'chọn lượt này rồi bấm “Lấy về CRM”. ':''}{todo(r)}</p>}
     </div>
    </td></tr>}
   </Fragment>})}</tbody></table></div>
   :<div className="wc-empty">Trong ngày này CRM không từ chối lượt gửi nào.</div>)}
  {data&&space?.organization_id&&<p className="rl-space">Workspace Webcake mã {space.organization_id}: {naming===null
   ?<><b>{space.name||'chưa đặt tên'}</b>{data.can_name_workspace&&<button className="rl-link" onClick={()=>{setNaming(space.name);setNameError('')}}>{space.name?'Đổi tên':'Đặt tên'}</button>}</>
   :<><input aria-label="Tên workspace Webcake" value={naming} maxLength={120} onChange={e=>setNaming(e.target.value)}/><button className="rl-link" onClick={saveName}>Lưu</button><button className="rl-link" onClick={()=>setNaming(null)}>Hủy</button></>}
   {nameError&&<span role="alert" className="crm-error"> {nameError}</span>}</p>}
 </section>
}
