import {useEffect,useState} from 'react'
import {request} from '../api'

type Entry={phone:string;blocked:boolean}
// ADR-0125 (user 03/12/2026): each Team also has its own list (tab `sdt`), shown here read-only: counts, never numbers.
type TeamList={team_uuid:string;team_name:string;count:number;source:'sheet'|'file';sheet_title:string;read_at:string|null;error:boolean;updated_at:string|null}
type List={version:number;count:number;results:Entry[];teams?:TeamList[]}
const when=(s:string|null)=>s?new Date(s).toLocaleString('vi-VN',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Ho_Chi_Minh'}):''
function TeamLists({rows}:{rows:TeamList[]}){
 return <section className="blacklist-teams" aria-label="Danh sách riêng của Team">
  <h3>Danh sách riêng của Team <small>chỉ chặn đơn của Team đó</small></h3>
  <ul>{rows.map(r=><li key={r.team_uuid}>
   <b>{r.team_name||'Team khác'}</b>
   <span className="blacklist-team-count">{r.count.toLocaleString('vi-VN')} số đang chặn</span>
   <small className={r.error?'bad':''}>{r.source==='sheet'?`Đọc từ Sheet${r.sheet_title?` "${r.sheet_title}"`:''}${r.read_at?` · ${when(r.read_at)}`:''}${r.error?' · lần đọc gần nhất lỗi':''}`:`Nạp từ tab sdt · ${when(r.updated_at)}`}</small>
  </li>)}</ul>
 </section>
}
type Preview={version:number;valid:number;duplicates:number;existing:number;invalid_rows:number[]}

export function PhoneBlacklist(){
 const [state,setState]=useState('blocked'),[search,setSearch]=useState(''),[page,setPage]=useState(1)
 const [data,setData]=useState<List|null>(null),[revision,setRevision]=useState(0),[loading,setLoading]=useState(true)
 const [error,setError]=useState(''),[saving,setSaving]=useState(false),[confirm,setConfirm]=useState<Entry|null>(null)
 const [adding,setAdding]=useState(false),[numbers,setNumbers]=useState(''),[preview,setPreview]=useState<Preview|null>(null)
 useEffect(()=>{
  let live=true;setLoading(true)
  request<List>(`/api/v1/crm/webcake/blacklist/?search=${encodeURIComponent(search)}&page=${page}&state=${state}`)
   .then(result=>{if(live){setData(result);setError('')}})
   .catch(e=>{if(live)setError(e.message)})
   .finally(()=>{if(live)setLoading(false)})
  return()=>{live=false}
 },[state,search,page,revision])
 async function check(){
  setSaving(true);setError('')
  try{setPreview(await request<Preview>('/api/v1/crm/webcake/blacklist/',{method:'POST',body:JSON.stringify({action:'preview',numbers:numbers.split(/\r?\n/)})}))}
  catch(e){setError((e as Error).message)}finally{setSaving(false)}
 }
 async function save(values:string[],blocked:boolean,version:number){
  setSaving(true);setError('')
  try{
   await request('/api/v1/crm/webcake/blacklist/',{method:'POST',body:JSON.stringify({version,numbers:values,blocked,reason:blocked?'Thêm vào blacklist từ Quản lý đơn hàng':'Bỏ chặn từ Quản lý đơn hàng'})})
   setConfirm(null);setAdding(false);setPreview(null);setNumbers('')
   if(data?.results.length===1&&page>1)setPage(page-1)
   setRevision(value=>value+1)
  }catch(e){setError((e as Error).message)}finally{setSaving(false)}
 }
 const pages=Math.max(1,Math.ceil((data?.count||0)/50))
 return <div className="ow-panel phone-blacklist">
  {error&&<div className="crm-error" role="alert">{error}{!adding&&!confirm&&<button onClick={()=>setRevision(value=>value+1)}>Thử lại</button>}</div>}
  {adding?<form className="blacklist-add" onSubmit={e=>{e.preventDefault();if(preview)void save(numbers.split(/\r?\n/),true,preview.version);else void check()}}>
   <div className="blacklist-number-field"><label htmlFor="blacklist-new-numbers">Số điện thoại</label><textarea id="blacklist-new-numbers" autoFocus rows={6} placeholder="Mỗi dòng một số" required value={numbers} disabled={saving} onChange={e=>{setNumbers(e.target.value);setPreview(null)}}/></div>
   <label className="blacklist-file">Nhập từ file TXT<input type="file" accept=".txt,text/plain" disabled={saving} onChange={async e=>{
    const file=e.target.files?.[0];if(!file)return
    if(file.size>2*1024*1024){setError('File tối đa 2 MB.');return}
    try{setNumbers(await file.text());setPreview(null);setError('')}catch{setError('Không đọc được file. Chọn lại file TXT.')}
   }}/></label>
   {preview&&<p role="status">{preview.valid} số hợp lệ · {preview.duplicates} trùng · {preview.existing} đã có{preview.invalid_rows.length?` · Dòng lỗi: ${preview.invalid_rows.join(', ')}`:''}</p>}
   <div className="blacklist-form-actions"><button type="button" disabled={saving} onClick={()=>{setAdding(false);setError('')}}>Hủy</button><button className="crm-primary" disabled={saving||!!preview?.invalid_rows.length||preview?.valid===0}>{saving?'Đang xử lý…':preview?'Thêm vào blacklist':'Kiểm tra'}</button></div>
  </form>:<>
   <div className="blacklist-toolbar"><input type="search" aria-label="Tìm SĐT trong blacklist" placeholder="Tìm số điện thoại…" value={search} disabled={saving} onChange={e=>{setSearch(e.target.value);setPage(1);setConfirm(null)}}/><button className="crm-primary" disabled={saving} onClick={()=>{setAdding(true);setNumbers('');setPreview(null);setConfirm(null);setError('')}}>Thêm số</button></div>
   <div className="blacklist-meta"><span role="status">{loading?'Đang tải…':`${(data?.count||0).toLocaleString('vi-VN')} số ${state==='blocked'?'đang chặn':'đã bỏ chặn'}`}</span><select aria-label="Trạng thái blacklist" value={state} disabled={saving} onChange={e=>{setState(e.target.value);setPage(1);setConfirm(null)}}><option value="blocked">Đang chặn</option><option value="unblocked">Đã bỏ chặn</option></select></div>
   <ul className="blacklist-numbers" aria-label="Danh sách số điện thoại" aria-busy={loading}>
    {!loading&&data?.results.map(row=><li key={row.phone}>
     <span className="blacklist-phone">{row.phone}</span>
     {confirm?.phone===row.phone?<div className="blacklist-confirm"><span>{row.blocked?'Bỏ chặn số này?':'Chặn lại số này?'}</span><button disabled={saving} onClick={()=>setConfirm(null)}>Hủy</button><button className="crm-primary" disabled={saving} onClick={()=>void save([row.phone],!row.blocked,data.version)}>{saving?'Đang lưu…':'Xác nhận'}</button></div>:<button className="blacklist-row-action" disabled={saving} aria-label={`${row.blocked?'Bỏ chặn':'Chặn lại'} ${row.phone}`} onClick={()=>{setConfirm(row);setError('')}}>{row.blocked?'Bỏ chặn':'Chặn lại'}</button>}
    </li>)}
   </ul>
   {!loading&&!data?.count&&<p className="blacklist-empty">{search?'Không tìm thấy số này.':state==='blocked'?'Chưa có số bị chặn.':'Chưa có số được bỏ chặn.'}</p>}
   {!!data?.count&&<footer className="blacklist-pagination"><span>{page} / {pages}</span><div><button disabled={loading||saving||page===1} onClick={()=>{setPage(value=>value-1);setConfirm(null)}}>Trước</button><button disabled={loading||saving||page>=pages} onClick={()=>{setPage(value=>value+1);setConfirm(null)}}>Sau</button></div></footer>}
   {!!data?.teams?.length&&<TeamLists rows={data.teams}/>}
  </>}
 </div>
}
