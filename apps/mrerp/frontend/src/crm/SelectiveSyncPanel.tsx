import {currentMonthAllowed} from './current-month'
import {useCallback,useEffect,useRef,useState, type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {request} from '../api'
import {CampaignSchedule} from './CampaignSchedule'
import {money} from './crm-api'
import './selective-sync.css'

type Batch={uuid:string;status:string;expected:number;published:number;fetched:number;from:string;to:string;error?:string;error_code?:string;retry_at?:string|null;selective?:boolean;can_cancel?:boolean;can_publish?:boolean}
type Source={uuid:string;name:string;priority:boolean;fresh:boolean;date:string|null;fetched_at:string|null;state:string;error_code:string;retry_at:string|null}
type Run={uuid:string;created_at:string;status:string;accounts:number;published:number;kind:string;elapsed_seconds?:number;priority_seconds?:number;collection_seconds:number;publication_seconds:number;other_elapsed_seconds?:number;rows:number;reader_requests:number;pages:number;from:string;to:string}
type Schedule={mode:string;enabled:boolean;state:string;error_code?:string;next_run_at:string|null;collection?:Batch|null;selective?:{fresh_count:number;checked:number;expected:number;priority_checked:number;priority_expected:number;yesterday_checked:number;accounts:Source[];history:Run[];measurement_note:string}}
type Check={status:string;source:string;assigned:string;unassigned:string;excluded:string;report:string;difference:string;coverage_complete:boolean;from:string;to:string;issues:string[];note:string}
const base='/api/v1/crm/campaigns/';
const when=(v:string|null)=>v?new Date(v).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'—';
const duration=(v?:number)=>v==null?'—':v<60?`${Math.round(v)} giây`:`${(v/60).toFixed(1)} phút`;
export function SelectiveSyncPanel({team,from,to,actionsTarget,onRefresh,onData,loading,deferPolling=false,lastUpdated}:{team:string;from:string;to:string;actionsTarget:HTMLElement|null;onRefresh:()=>void;onData:()=>void;loading:boolean;deferPolling?:boolean;lastUpdated?:ReactNode}){
 const [schedule,S]=useState<Schedule|null>(null),[batch,B]=useState<Batch|null>(null),[error,E]=useState(''),[busy,U]=useState(false),[opened,O]=useState(false),[check,C]=useState<Check|null>(null),[filter,F]=useState('all');
 const dialog=useRef<HTMLDialogElement>(null),opener=useRef<HTMLElement|null>(null),scope=useRef(''),pending=useRef<{scope:string;id:number}|null>(null),sequence=useRef(0);
 const [scheduleLoaded,loadSchedule]=useState(false);
 useEffect(()=>{scope.current=`${team}/${from}/${to}/${opened}`;return()=>{scope.current='';sequence.current++;pending.current=null}},[team,from,to,opened]);
 const refresh=useCallback(async(force=false)=>{
  if(!team)return;
  const captured=`${team}/${from}/${to}/${opened}`;
  if(!force&&pending.current?.scope===captured)return;
  const id=++sequence.current;pending.current={scope:captured,id};
  try{
   const params=new URLSearchParams({team});if(!opened)params.set('compact','1');
   const [s,b]=await Promise.all([request<Schedule>(`${base}schedule/?${params}`),request<{collection:Batch|null}>(`${base}collections/?${new URLSearchParams({team,from,to})}`)]);
   if(scope.current!==captured||sequence.current!==id)return;
   S(s);B(b.collection);E('');
  }catch(e){if(scope.current===captured&&sequence.current===id)E(e instanceof Error?e.message:'Không đọc được đồng bộ')}
  finally{if(pending.current?.id===id)pending.current=null}
 },[team,from,to,opened]);
 useEffect(()=>{S(null);B(null);C(null)},[team,from,to]);
 useEffect(()=>{if(deferPolling&&!opened)return;void refresh();const timer=setInterval(()=>{if(!document.hidden)void refresh()},opened?10000:30000);const focus=()=>void refresh();window.addEventListener('focus',focus);return()=>{clearInterval(timer);window.removeEventListener('focus',focus)}},[refresh,opened,deferPolling]);
 const closed=!currentMonthAllowed(from,to);
 const active=batch&&['collecting','ready','paused','blocked'].includes(batch.status),data=schedule?.selective;
 function open(){opener.current=document.activeElement as HTMLElement;O(true);dialog.current?.showModal()}
 function close(){dialog.current?.close();O(false);opener.current?.focus()}
 async function act(action:string){if(busy)return;if(['start','full','resume','publish'].includes(action)&&!currentMonthAllowed(from,to)){E('Chỉ cập nhật tháng hiện tại');return;}U(true);E('');try{
  if(action==='start'||action==='full')await request(`${base}collections/`,{method:'POST',body:JSON.stringify({team,from,to,refresh:true})});
  else if(action==='check'){C(await request<Check>(`${base}schedule/?${new URLSearchParams({team,from,to,check:'1'})}`));}
  else if(batch)await request(`${base}collections/${batch.uuid}/action/`,{method:'POST',body:JSON.stringify({action})});
  await refresh(true);
 }catch(e){E(e instanceof Error?e.message:'Không thực hiện được')}finally{U(false)}}
 const title=batch?.status==='paused'?'Đã tạm dừng':batch?.status==='blocked'||schedule?.state==='error'?'Cần kiểm tra':active?'Đang cập nhật':batch?.status==='complete'?'Đã lấy xong':batch?.status==='partial'?'Còn tài khoản chưa cập nhật':'Chờ lượt tiếp theo';
 const primaryAction=batch?.status==='collecting'?'pause':batch&&['paused','blocked'].includes(batch.status)?'resume':'start';
 const primaryLabel=primaryAction==='pause'?'Tạm dừng':primaryAction==='resume'?'Tiếp tục':batch?.status==='ready'?'Đang công bố…':'Đồng bộ Facebook';
 return <>{actionsTarget&&createPortal(<><button className="crm-primary" disabled={(closed&&primaryAction!=='pause')||!team||!schedule||busy||batch?.status==='ready'} aria-busy={busy} title={primaryAction==='pause'?'Tạm dừng lượt lấy hiện tại':`Lấy CPQC ${from} – ${to}`} onClick={()=>act(primaryAction)}>{busy?'Đang xử lý…':primaryLabel}</button><button disabled={!team} onClick={open}>Chi tiết đồng bộ</button></>,actionsTarget)}
 {closed&&<p className="crm-sales-source">Chỉ cập nhật tháng hiện tại</p>}{error&&!opened&&<p role="alert" className="crm-sales-source">{error}</p>}<dialog className="crm-sync-drawer" ref={dialog} aria-labelledby="crm-sync-title" onCancel={()=>{O(false);opener.current?.focus()}}><header><div><h2 id="crm-sync-title">Đồng bộ CPQC</h2><small>Kỳ đã chọn: {from} – {to} · Giờ Việt Nam</small>{lastUpdated}</div><button onClick={close}>Đóng</button></header><div className="crm-sync-body">
 <section aria-live="polite"><strong className="crm-sync-title">{title}</strong><p>{active?`Đã lấy ${batch.fetched}/${batch.expected} · Đã cập nhật ${batch.published}/${batch.expected}`:data?`${data.fresh_count}/${data.expected} nguồn mới ở mốc gần nhất`:batch?`${batch.published}/${batch.expected} nguồn đã công bố`:'Chưa có lượt lấy'}</p><progress aria-label="Nguồn đã cập nhật" max={(active?batch.expected:data?.expected)||1} value={active?batch.published:data?.fresh_count??0}/><small>{data?`Ưu tiên mốc này ${data.priority_checked}/${data.priority_expected} · ${data.expected-data.fresh_count} nguồn dùng bản cũ`:'Lượt lấy đầy đủ'}</small>{batch&&<small>Kỳ đang lấy: {batch.from} – {batch.to}</small>}{active&&(batch.from!==from||batch.to!==to)&&<small>Đợt hiện tại khác kỳ đã chọn. Chờ hoàn tất trước khi lấy kỳ này.</small>}{batch?.retry_at&&<small>Chờ nguồn đến {when(batch.retry_at)}</small>}</section>
 {error&&<p role="alert">{error}</p>}{(batch?.error||schedule?.error_code)&&<p role="alert">{batch?.error||`Chưa hoàn tất: ${schedule?.error_code}`}</p>}
 <div className="crm-sync-action">{batch?.status==='collecting'&&<button disabled={busy} onClick={()=>act('pause')}>Tạm dừng</button>}{batch&&['paused','blocked'].includes(batch.status)&&<button disabled={closed||busy} onClick={()=>act('resume')}>Tiếp tục</button>}{batch?.status==='ready'&&!batch.selective&&batch.can_publish!==false&&<button disabled={closed||busy} onClick={()=>act('publish')}>Công bố</button>}</div>
 <details><summary>Nguồn dữ liệu <span>{data?`Hôm nay ${data.checked}/${data.expected}`:''}</span></summary>{data?<><label>Lọc<select value={filter} onChange={e=>F(e.target.value)}><option value="all">Tất cả</option><option value="old">Bản cũ so với mốc gần nhất</option><option value="priority">Ưu tiên</option><option value="error">Có lỗi</option></select></label><div className="crm-sync-scroll" tabIndex={0}><table><thead><tr><th>Nguồn</th><th>Dữ liệu / Lấy lúc</th><th>Trạng thái</th></tr></thead><tbody>{data.accounts.filter(a=>filter==='all'||filter==='old'&&!a.fresh||filter==='priority'&&a.priority||filter==='error'&&a.error_code).map(a=><tr key={a.uuid}><td>{a.name}<small>{a.priority?'Ưu tiên':'Luân phiên'}</small></td><td>{a.date||'—'}<small>{when(a.fetched_at)}</small></td><td>{a.error_code?'Lỗi nguồn':a.fresh?'Đã cập nhật':'Bản cũ'}{a.retry_at&&<small>{when(a.retry_at)}</small>}</td></tr>)}</tbody></table></div></>:<p>Bật lịch chọn lọc để xem độ mới từng nguồn.</p>}{active&&batch.can_cancel!==false&&<button disabled={busy} onClick={()=>act('cancel')}>Kết thúc đợt hiện tại</button>}</details>
 <details><summary>Đối chiếu tiền <span>{check?(check.status==='matched'?'Khớp snapshot':check.status==='mismatch'?'Có lệch':'Chưa đủ'): 'Chưa kiểm tra'}</span></summary><p>{from} – {to}</p><div className="crm-sync-action"><button disabled={busy} onClick={()=>act('check')}>Kiểm tra bản đã lưu</button><button disabled={closed||busy||!!active} onClick={()=>act('full')}>Lấy đầy đủ kỳ này</button></div>{check&&<><dl>{[['Nguồn quy đổi',check.source],['Đã phân bổ',check.assigned],['Chưa phân bổ',check.unassigned],['Loại theo quy tắc',check.excluded],['CPQC báo cáo',check.report],['Chênh lệch',check.difference]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{money(v)}</dd></div>)}</dl><p>{check.note}</p>{!check.coverage_complete&&<p>Chưa đủ tài khoản/ngày. Không coi chênh lệch 0 là đã đủ nguồn.</p>}{check.issues.length>0&&<p>Thiếu quy tắc/tiền tệ hoặc bản nguồn đang thay đổi. Kiểm tra lại trước khi chốt.</p>}</>}</details>
 <details><summary>Thời gian các lượt</summary>{data?.history.length?<><p>{data.measurement_note}</p><div className="crm-sync-scroll" tabIndex={0}><table><thead><tr><th>Lượt</th><th>Đã công bố</th><th>Ưu tiên / Tổng</th><th>Thu thập</th></tr></thead><tbody>{data.history.map(r=><tr key={r.uuid}><td>{when(r.created_at)}<small>{r.from} – {r.to}</small></td><td>{r.published}/{r.accounts}<small>{r.status}</small></td><td>{duration(r.priority_seconds)}<small>{duration(r.elapsed_seconds)}</small><small>Công bố: {duration(r.publication_seconds)}</small><small>Chờ/khác: {duration(r.other_elapsed_seconds)}</small></td><td>{duration(r.collection_seconds)}<small>{r.reader_requests} lượt gọi reader · {r.pages} trang · {r.rows} dòng</small></td></tr>)}</tbody></table></div><p>Chờ/khác là thời gian ngoài xử lý. Các pha có thể chồng nhau; chưa đo đủ hiển thị —. Nghiệm thu sau 3 ngày / 15 mốc.</p></>:<p>Chưa có lượt đo thực tế.</p>}</details>
 <details><summary>Báo cáo và cấu hình</summary><div className="crm-sync-action"><button disabled={loading||!team} onClick={onRefresh}>{loading?'Đang tải…':'Làm mới báo cáo'}</button><button onClick={()=>{close();onData()}}>Cấu hình dữ liệu</button></div></details>
 <details onToggle={e=>{if(e.currentTarget.open)loadSchedule(true)}}><summary>Lịch chạy <span>{schedule?.mode==='selective'?'03 · 07:30 · 08 · 09 · 10 · 11 · 13:30 · 14 · 15 · 16 · 17 · 20 · 23:50':''}</span></summary><p>Lịch tự động chỉ cập nhật tháng hiện tại. Nút Đồng bộ Facebook chỉ lấy kỳ đã chọn.</p>{scheduleLoaded&&<CampaignSchedule team={team}/>}<button disabled={busy} onClick={()=>void refresh()}>Cập nhật trạng thái lịch</button></details>
 </div></dialog></>;
}
