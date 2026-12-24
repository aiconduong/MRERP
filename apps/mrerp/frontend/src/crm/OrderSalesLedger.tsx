import { Select } from '../ui/kit'
import { oncePerPerson } from './people'
import {Fragment,useEffect,useState} from 'react'
import {request} from '../api'
import {crm,type CRMContext} from './crm-api'
import {SalesAmount,type SalesGroup} from './ComboPrice'
import {monthPeriod} from './sales-period'
import './orders-workspace.css'

export function OrderSalesLedger({context}:{context:CRMContext}){
 const initial=new URLSearchParams(location.search)
 const [month,setMonth]=useState((initial.get('from')||initial.get('to')||new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Ho_Chi_Minh'})).slice(0,7))
 const [range,setRange]=useState(()=>initial.get('from')||initial.get('to')?{from:initial.get('from')||'',to:initial.get('to')||''}:monthPeriod(month))
 const [team,setTeam]=useState(initial.get('team')||''),[employee,setEmployee]=useState(initial.get('employee')||'')
 const [sales,setSales]=useState<Record<string,SalesGroup[]>>({}),[busy,setBusy]=useState(true),[error,setError]=useState(''),[revision,setRevision]=useState(0)
 // Retain order filters when opening statistics from the order list.
 const [extra]=useState(()=>Object.fromEntries(['search','source','product','status'].map(k=>[k,initial.get(k)||''])))
 const period=range, query=new URLSearchParams({...extra,...period,team,employee,page_size:'1'}).toString()
 useEffect(()=>{let live=true;setBusy(true);setError('');setSales({});crm.records('orders',query).then(r=>{if(live)setSales(r.sales||{})}).catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setBusy(false)});return()=>{live=false}},[query,revision,context])
 useEffect(()=>{let live=true,running=false,last='';async function check(){if(running||document.hidden)return;running=true;try{const r=await request<{version:string}>('/api/v1/crm/webcake/version/');if(live){if(last&&last!==r.version)setRevision(v=>v+1);last=r.version}}catch{/* Existing totals remain; explicit refresh reports failures. */}finally{running=false}}void check();const timer=setInterval(check,5000);window.addEventListener('focus',check);return()=>{live=false;clearInterval(timer);window.removeEventListener('focus',check)}},[])
 function href(person:string,day?:string){return '/crm/orders?'+new URLSearchParams({...extra,team,employee:person==='all'?employee:person==='None'?'unassigned':person,...(day?{from:day,to:day}:period),trace:'orders'}).toString()}
 const dates=(sales.date||[]).map(g=>g.key).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
 const first=Date.parse((period.from||dates[0]||monthPeriod(month).from)+'T00:00:00Z'),last=Date.parse((period.to||dates[dates.length-1]||monthPeriod(month).to)+'T00:00:00Z')
 const days=Array.from({length:Math.max(0,Math.floor((last-first)/86400000)+1)},(_,i)=>new Date(first+i*86400000).toISOString().slice(0,10))
 const daily=sales.employee_day||[],people=sales.employee||[],total=sales.total?.[0]
 const byDay=new Map(daily.map(g=>[`${g.employee_uuid??'None'}:${g.date}`,g]))
 const currencies=new Set(people.flatMap(p=>Object.keys(p.currencies)))
 const rankCurrency=currencies.size===1?[...currencies][0]:null
 function scaled(value:string){const [a,b='']=value.split('.');return BigInt(a)*1000000n+BigInt(b.padEnd(6,'0').slice(0,6))}
 const sorted=[...people].sort((a,b)=>{if(rankCurrency){const x=scaled(a.currencies[rankCurrency]||'0'),y=scaled(b.currencies[rankCurrency]||'0');if(x!==y)return x>y?-1:1}return a.name.localeCompare(b.name,'vi')})
 function pair(p:SalesGroup,all=false){return <Fragment key={p.key}>{['sales','count'].map((metric,i)=><tr key={metric} className={all?'os-total':''}>{i===0&&<th rowSpan={2} className="os-person">{p.name}</th>}<td>{i===0?'Doanh số':'Số đơn'}</td><td className="os-period"><a href={href(p.key)} aria-label={`Xem đơn cả kỳ của ${p.name}`}>{i===0?<SalesAmount row={p}/>:p.count}</a></td>{days.map(day=>{const g=all?sales.date?.find(x=>x.key===day):byDay.get(`${p.key}:${day}`);return <td key={day}>{g?<a href={href(p.key,day)} aria-label={`Xem ${metric==='sales'?'doanh số':'số đơn'} ${p.name} ngày ${day}`}>{i===0?<SalesAmount row={g}/>:g.count}</a>:'—'}</td>})}</tr>)}</Fragment>}
 return <section className="order-sales"><nav className="crm-report-tabs" aria-label="Loại báo cáo"><a href="/crm/reports?tab=orders" aria-current="page">Doanh số đơn hàng</a><a href="/crm/reports?tab=sales">Theo dõi bán hàng / CPQC</a></nav><div className="os-toolbar"><label>Tháng<input type="month" required value={month} onChange={e=>{if(e.target.value){setMonth(e.target.value);setRange(monthPeriod(e.target.value))}}}/></label><label>Team<Select wrapperClassName="w-full" value={team} onChange={e=>{setTeam(e.target.value);setEmployee('')}}><option value="">Tất cả được xem</option>{context.teams.map(t=><option key={t.uuid} value={t.uuid}>{t.name}</option>)}</Select></label><label>Nhân sự<Select wrapperClassName="w-full" value={employee} onChange={e=>setEmployee(e.target.value)}><option value="">Tất cả được xem</option>{context.role!=='ads'&&<option value="unassigned">Chưa phân công</option>}{oncePerPerson(context.employees.filter(e=>!team||e.team_uuid===team)).map(e=><option key={e.uuid} value={e.uuid}>{e.name}</option>)}</Select></label><button disabled={busy} onClick={()=>setRevision(v=>v+1)}>Làm mới</button><a href={href('all')}>Xem đơn nguồn ↗</a></div><p className="muted">{period.from?period.from.split('-').reverse().join('/'):'Từ đầu dữ liệu'} – {period.to?period.to.split('-').reverse().join('/'):'Đến cuối dữ liệu'} · Doanh số theo nguyên tệ · Gồm tiền hàng + ship{Object.values(extra).some(Boolean)?' · Giữ bộ lọc từ danh sách đơn':''}</p>{error?<div role="alert">{error}<button onClick={()=>setRevision(v=>v+1)}>Thử lại</button></div>:busy?<p role="status">Đang tải thống kê đơn hàng…</p>:!total?<p>Chưa có đơn đã ghi nhận trong kỳ này.</p>:<div className="table-wrap os-ledger" tabIndex={0} role="region" aria-label="Doanh số và số đơn theo ngày"><table><thead><tr><th>Nhân sự</th><th>Chỉ số</th><th>Tổng kỳ</th>{days.map(d=><th key={d}>{d.slice(8)}/{d.slice(5,7)}</th>)}</tr></thead><tbody>{pair({...total,name:'Tổng cộng'},true)}{sorted.map(p=>pair(p))}</tbody></table></div>}</section>
}
