import {useEffect,useState} from 'react'
import {request} from '../api'

type Count={code:string;label:string;count:number}
type Run={uuid:string;state:string;error_code:string;date_from:string;until:string;expected:number|null;scanned:number;processed:number;counts:Count[];can_import:boolean;results:{reason:string;page_name?:string;display_id?:string;date?:string;employee?:string}[];result_count:number}
const url='/api/v1/crm/webcake/manage/history/'
const states:Record<string,string>={queued:'Chờ kiểm tra',scanning:'Đang đọc Webcake',ready:'Đã kiểm tra',importing:'Đang nhập đơn',paused:'Đã tạm dừng',done:'Đã hoàn tất đối chiếu',failed:'Chưa hoàn tất'}
const errors:Record<string,string>={history_connection_missing:'Chưa kết nối quyền đọc lịch sử Webcake.',auth_required:'Phiên đọc Webcake đã hết hạn. Cần kết nối lại.',permission_denied:'Không còn quyền chạy tác vụ cho Team.',configuration_changed:'Kết nối đã thay đổi. Chạy kiểm tra mới.',source_changed_during_scan:'Nguồn thay đổi trong khi đọc. Chạy kiểm tra mới.',duplicate_page:'Nguồn trả trang trùng. Chạy kiểm tra mới.',upstream_unavailable:'Webcake tạm thời không phản hồi. Có thể tiếp tục.',history_unavailable:'Chưa đọc được dữ liệu. Có thể tiếp tục.'}
export function WebcakeHistoryPanel({team,onClose}:{team:string;onClose:()=>void}){
 const [data,setData]=useState<{configured:boolean;run:Run|null}|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const [revision,setRevision]=useState(0)
 useEffect(()=>{let active=true;const c=new AbortController();let timer:ReturnType<typeof setTimeout>
  async function load(){try{const r=await request<{configured:boolean;run:Run|null}>(url+'?'+new URLSearchParams({team}),{signal:c.signal});if(!active)return;setData(r);setError('');if(r.run&&['queued','scanning','importing'].includes(r.run.state))timer=setTimeout(load,3000)}catch(e){if(active)setError(e instanceof Error?e.message:'Không tải được đối chiếu.')}}
  void load();return()=>{active=false;c.abort();clearTimeout(timer)}
 },[team,revision])
 async function act(action:'scan'|'import'|'resume'|'pause'){if(busy)return;setBusy(true);setError('');try{const run=await request<Run>(url,{method:'POST',body:JSON.stringify({team_uuid:team,action,...(action==='scan'?{}:{run_uuid:data?.run?.uuid})})});setData({configured:true,run});setRevision(v=>v+1)}catch(e){setError(e instanceof Error?e.message:'Chưa thực hiện được.')}finally{setBusy(false)}}
 const run=data?.run,running=run&&['queued','scanning','importing'].includes(run.state),paused=run?.state==='paused'
 const pending=run?.results.filter(r=>!['existing','imported','ready'].includes(r.reason))??[]
 return <section className="wc-history" aria-label="Lấy đơn lịch sử">
  <header className="wc-heading"><h2>Lấy đơn lịch sử</h2><button onClick={onClose}>Đóng</button></header>
  {error&&<p className="crm-error" role="alert">{error} <button onClick={()=>setRevision(v=>v+1)}>Thử lại</button></p>}
  {!data&&!error&&<p role="status">Đang tải…</p>}
  {data&&!data.configured&&<p>Chưa kết nối quyền đọc lịch sử cho Team. API nhận đơn mới không có quyền đọc đơn cũ.</p>}
  {data?.configured&&<div className="wc-actions"><button disabled={busy||!!running||paused} onClick={()=>act('scan')}>Kiểm tra tháng này</button>{run?.can_import&&<button className="crm-primary" disabled={busy} onClick={()=>act('import')}>Nhập đơn còn thiếu</button>}{run?.state==='failed'&&!['configuration_changed','source_changed_during_scan','duplicate_page','auth_required','permission_denied'].includes(run.error_code)&&<button disabled={busy} onClick={()=>act('resume')}>Tiếp tục</button>}{running&&<button disabled={busy} onClick={()=>act('pause')}>Tạm dừng</button>}{paused&&<button className="crm-primary" disabled={busy} onClick={()=>act('resume')}>Tiếp tục</button>}</div>}
  {run&&<>
   <p role="status"><strong>{states[run.state]??run.state}</strong> · {new Date(run.date_from+'T00:00:00').toLocaleDateString('vi-VN')} – {new Date(run.until).toLocaleDateString('vi-VN')}{(running||paused)&&` · ${run.state==='importing'||(paused&&run.processed>0)?`đã nhập ${run.processed}`:`đã đọc ${run.scanned}/${run.expected??'…'}`} đơn`}</p>
   {(running||paused)&&(run.state==='importing'?<progress aria-label="Tiến độ nhập đơn" max={Math.max(1,run.result_count)} value={run.processed}/>:run.expected===null&&!paused?<progress aria-label="Tiến độ đọc đơn"/>:<progress aria-label="Tiến độ đọc đơn" max={Math.max(1,run.expected??1)} value={run.scanned}/>)}
   {run.error_code&&<p className="crm-error" role="alert">{errors[run.error_code]??'Lượt đối chiếu chưa hoàn tất; số cũ được giữ nguyên.'}</p>}
   {run.counts.length>0&&<dl className="wc-history-counts">{run.counts.map(c=><div key={c.code}><dt>{c.label}</dt><dd>{c.count}</dd></div>)}</dl>}
   {!!pending.length&&<details><summary>Cần kiểm tra ({pending.length}{run.result_count>200?' · 200 dòng đầu':''})</summary><div className="table-wrap"><table><thead><tr><th>Page / đơn</th><th>Ngày</th><th>Nhân sự</th><th>Lý do</th></tr></thead><tbody>{pending.map((r,i)=><tr key={i}><td>{r.page_name||'Page chưa gắn Team'}{r.display_id&&<small>#{r.display_id}</small>}</td><td>{r.date??'—'}</td><td>{r.employee||'—'}</td><td>{run.counts.find(c=>c.code===r.reason)?.label??r.reason}</td></tr>)}</tbody></table></div></details>}
   <p className="wc-history-note">Chỉ gồm workspace đã kết nối. Đơn thử, khoản trùng Sheet và đơn chưa đủ thông tin chưa được cộng.</p>
  </>}
 </section>
}
