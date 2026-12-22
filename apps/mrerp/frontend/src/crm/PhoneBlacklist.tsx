import {useEffect,useState} from 'react'
import {request} from '../api'
import {Button,SearchField,Select,Skeleton,control} from '../ui/kit'
import {cx} from '../ui/tw'
import {kitRoot} from './ops-ui'

type Entry={phone:string;blocked:boolean}
// ADR-0125 (user 03/12/2026): each Team also has its own list (tab `sdt`), shown here read-only: counts, never numbers.
type TeamList={team_uuid:string;team_name:string;count:number;source:'sheet'|'file';sheet_title:string;read_at:string|null;error:boolean;updated_at:string|null}
type List={version:number;count:number;results:Entry[];teams?:TeamList[]}
const when=(s:string|null)=>s?new Date(s).toLocaleString('vi-VN',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Ho_Chi_Minh'}):''
function TeamLists({rows}:{rows:TeamList[]}){
 return <section className="blacklist-teams grid gap-2 border-t border-line pt-4" aria-label="Danh sách riêng của Team">
  <h3 className="flex flex-wrap items-baseline gap-2 text-[13px] font-semibold text-ink">Danh sách riêng của Team <small className="text-xs font-normal text-ink-3">chỉ chặn đơn của Team đó</small></h3>
  <ul className="grid gap-2">{rows.map(r=><li key={r.team_uuid} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-xl border border-line px-3.5 py-2.5">
   <b className="truncate text-[13px] font-semibold text-ink">{r.team_name||'Team khác'}</b>
   <span className="blacklist-team-count text-[13px] font-medium text-ink tabular-nums">{r.count.toLocaleString('vi-VN')} số đang chặn</span>
   <small className={cx('col-span-2 text-xs',r.error?'bad text-danger':'text-ink-3')}>{r.source==='sheet'?`Đọc từ Sheet${r.sheet_title?` "${r.sheet_title}"`:''}${r.read_at?` · ${when(r.read_at)}`:''}${r.error?' · lần đọc gần nhất lỗi':''}`:`Nạp từ tab sdt · ${when(r.updated_at)}`}</small>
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
 const label='grid gap-1.5 text-[13px] font-medium text-ink'
 return <div {...kitRoot} className="tw ow-panel phone-blacklist grid gap-4 p-6 max-sm:p-4">
  {error&&<div className="crm-error flex flex-wrap items-center justify-between gap-3 rounded-ctl border border-danger/20 bg-danger-transparent px-3.5 py-2.5 text-sm text-danger" role="alert"><span>{error}</span>{!adding&&!confirm&&<Button size="sm" variant="danger-soft" onClick={()=>setRevision(value=>value+1)}>Thử lại</Button>}</div>}
  {adding?<form className="blacklist-add grid gap-4" onSubmit={e=>{e.preventDefault();if(preview)void save(numbers.split(/\r?\n/),true,preview.version);else void check()}}>
   <div className={cx('blacklist-number-field',label)}><label htmlFor="blacklist-new-numbers">Số điện thoại</label><textarea id="blacklist-new-numbers" className={cx(control,'h-auto min-h-[140px] resize-y py-2 font-mono tabular-nums')} autoFocus rows={6} placeholder="Mỗi dòng một số" required value={numbers} disabled={saving} onChange={e=>{setNumbers(e.target.value);setPreview(null)}}/></div>
   <label className={cx('blacklist-file',label)}>Nhập từ file TXT<input className="block w-full cursor-pointer rounded-ctl border border-dashed border-line-2 bg-surface-2 px-3 py-2.5 text-[13px] text-ink-2 file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-surface file:px-2.5 file:py-1 file:text-[13px] file:font-medium file:text-ink file:shadow-xs" type="file" accept=".txt,text/plain" disabled={saving} onChange={async e=>{
    const file=e.target.files?.[0];if(!file)return
    if(file.size>2*1024*1024){setError('File tối đa 2 MB.');return}
    try{setNumbers(await file.text());setPreview(null);setError('')}catch{setError('Không đọc được file. Chọn lại file TXT.')}
   }}/></label>
   {preview&&<p role="status" className={cx('rounded-ctl border px-3 py-2 text-[13px] tabular-nums',preview.invalid_rows.length||preview.valid===0?'border-warning/25 bg-warning-transparent text-warning':'border-success/20 bg-success-transparent text-success')}>{preview.valid} số hợp lệ · {preview.duplicates} trùng · {preview.existing} đã có{preview.invalid_rows.length?` · Dòng lỗi: ${preview.invalid_rows.join(', ')}`:''}</p>}
   <div className="blacklist-form-actions flex flex-wrap justify-end gap-2"><Button disabled={saving} onClick={()=>{setAdding(false);setError('')}}>Hủy</Button><Button type="submit" variant="primary" disabled={saving||!!preview?.invalid_rows.length||preview?.valid===0}>{saving?'Đang xử lý…':preview?'Thêm vào blacklist':'Kiểm tra'}</Button></div>
  </form>:<>
   <div className="blacklist-toolbar flex items-center gap-2"><SearchField wrapperClassName="min-w-0 flex-1" aria-label="Tìm SĐT trong blacklist" placeholder="Tìm số điện thoại…" value={search} disabled={saving} onChange={e=>{setSearch(e.target.value);setPage(1);setConfirm(null)}}/><Button variant="primary" icon="plus" disabled={saving} onClick={()=>{setAdding(true);setNumbers('');setPreview(null);setConfirm(null);setError('')}}>Thêm số</Button></div>
   <div className="blacklist-meta flex flex-wrap items-center justify-between gap-2"><span role="status" className="text-[13px] font-medium text-ink-2 tabular-nums">{loading?'Đang tải…':`${(data?.count||0).toLocaleString('vi-VN')} số ${state==='blocked'?'đang chặn':'đã bỏ chặn'}`}</span><Select aria-label="Trạng thái blacklist" value={state} disabled={saving} onChange={e=>{setState(e.target.value);setPage(1);setConfirm(null)}}><option value="blocked">Đang chặn</option><option value="unblocked">Đã bỏ chặn</option></Select></div>
   <ul className="blacklist-numbers grid overflow-hidden rounded-xl border border-line empty:hidden" aria-label="Danh sách số điện thoại" aria-busy={loading}>
    {loading&&Array.from({length:5},(_,i)=><li key={i} className="border-b border-line px-3.5 py-3 last:border-b-0"><Skeleton className="h-4 w-40"/></li>)}
    {!loading&&data?.results.map(row=><li key={row.phone} className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2 last:border-b-0 hover:bg-surface-2/60">
     <span className="blacklist-phone font-mono text-[13px] whitespace-nowrap text-ink tabular-nums">{row.phone}</span>
     {confirm?.phone===row.phone?<div className="blacklist-confirm flex animate-pop-in flex-wrap items-center gap-2"><span className="text-[13px] text-ink-2">{row.blocked?'Bỏ chặn số này?':'Chặn lại số này?'}</span><Button size="xs" disabled={saving} onClick={()=>setConfirm(null)}>Hủy</Button><Button size="xs" variant={row.blocked?'danger':'primary'} disabled={saving} onClick={()=>void save([row.phone],!row.blocked,data.version)}>{saving?'Đang lưu…':'Xác nhận'}</Button></div>:<Button size="xs" variant="ghost" className="blacklist-row-action" disabled={saving} aria-label={`${row.blocked?'Bỏ chặn':'Chặn lại'} ${row.phone}`} onClick={()=>{setConfirm(row);setError('')}}>{row.blocked?'Bỏ chặn':'Chặn lại'}</Button>}
    </li>)}
   </ul>
   {!loading&&!data?.count&&<p className="blacklist-empty py-6 text-center text-[13px] text-ink-3">{search?'Không tìm thấy số này.':state==='blocked'?'Chưa có số bị chặn.':'Chưa có số được bỏ chặn.'}</p>}
   {!!data?.count&&<footer className="blacklist-pagination flex items-center justify-between gap-3 text-xs text-ink-2"><span className="tabular-nums">{page} / {pages}</span><div className="flex gap-2"><Button size="xs" disabled={loading||saving||page===1} onClick={()=>{setPage(value=>value-1);setConfirm(null)}}>Trước</Button><Button size="xs" disabled={loading||saving||page>=pages} onClick={()=>{setPage(value=>value+1);setConfirm(null)}}>Sau</Button></div></footer>}
   {!!data?.teams?.length&&<TeamLists rows={data.teams}/>}
  </>}
 </div>
}
