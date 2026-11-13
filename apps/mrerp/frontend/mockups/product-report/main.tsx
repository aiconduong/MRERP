import React, {Fragment, useMemo, useRef, useState, type CSSProperties} from 'react'
import {createRoot} from 'react-dom/client'
import '../../src/index.css'
import '../../src/crm/crm-app.css'
import {CRMAdsLedger} from '../../src/crm/CRMAdsLedger'
import {CRMProductCosts} from '../../src/crm/CRMProductCosts'
import type {ReportMetrics} from '../../src/crm/crm-api'
import {advertisingFor,context,fixture,orderFixture,unknownProduct,people,products,reportFor,sum,type Row} from './fixture'
import './style.css'

// This entry is isolated from app bootstrap, credentials, real sources and mutations.
window.fetch=async()=>{throw new Error('Mockup không gọi API thật.')}
const format=(n:unknown)=>n==null?'—':Number(n).toLocaleString('vi-VN',{maximumFractionDigits:0})
const labelDate=(s:string)=>`${s.slice(8)}/${s.slice(5,7)}`
const metrics=[['ad_cost','CPQC'],['value','Doanh số'],['count','Số đơn'],['ratio','%CPQC']] as const
type Metric=typeof metrics[number][0]
type Detail={name:string;date:string;metric:Metric;rows:Row[]; person?:string}
function ProductLedger({rows,month,open,onAdvertising}:{rows:Row[];month:string;open:(d:Detail)=>void;onAdvertising:(product:string,date:string)=>void}){
  const [windowSize,W]=useState('all'),[start,S]=useState(0)
  const daysInMonth=new Date(Number(month.slice(0,4)),Number(month.slice(5)),0).getDate()
  const size=windowSize==='all'?daysInMonth:Number(windowSize)
  const dates=Array.from({length:daysInMonth},(_,i)=>`${month}-${String(i+1).padStart(2,'0')}`)
  const days=dates.slice(start,start+size)
  const names=products.filter(p=>rows.some(r=>r.product===p)).sort((a,b)=>Number(sum(rows.filter(r=>r.product===b)).value)-Number(sum(rows.filter(r=>r.product===a)).value))
  if(rows.some(r=>r.product===unknownProduct))names.push(unknownProduct)
  function cells(data:ReportMetrics,key:Metric,name:string,date:string,total=false,aggregate=false){
    const ratio=key==='ratio'&&data.ad_cost!=null&&data.value!=null&&Number(data.value)>0?Number(data.ad_cost)/Number(data.value)*100:null
    const text=key==='ratio'?(ratio==null?'—':ratio.toLocaleString('vi-VN',{minimumFractionDigits:2,maximumFractionDigits:2})+'%'):format(data[key])
    const cls=`${total?'ads-period-total':'ads-day-value'} ${key==='ratio'?`ads-ratio ${ratio==null?'':ratio<=30?'ads-blue':ratio<=33?'ads-amber':'ads-red'}`:''}`
    return <td className={cls}>{text==='—'||(aggregate&&key!=='value'&&key!=='count')?<span title={text==='—'?'Chưa có dữ liệu':undefined}>{text}</span>:<button className="ads-cost-trace" aria-label={`${name} · ${date?labelDate(date):'Tổng kỳ'} · ${metrics.find(m=>m[0]===key)?.[1]}`} onClick={()=>key==='ad_cost'?onAdvertising(name,date):open({name,date,metric:key,rows:rows.filter(r=>(aggregate||r.product===name)&&(!date||r.date===date))})}>{text}</button>}</td>
  }
  function group(name:string,subset:Row[],aggregate=false){return <tbody key={name} className={aggregate?'ads-aggregate':'ads-person-group'}>{metrics.map(([key,label],i)=><tr key={key} className={`ads-metric-${key}`} style={{'--ads-index':i} as CSSProperties}>{i===0&&<th className="ads-person" scope="rowgroup" rowSpan={4}>{name}</th>}<th className="ads-metric" scope="row">{label}</th>{cells(sum(subset),key,name,'',true,aggregate)}{days.map(date=><Fragment key={date}>{cells(sum(subset.filter(r=>r.date===date)),key,name,date,false,aggregate)}</Fragment>)}</tr>)}</tbody>}
  return <div className="crm-ads-report" style={{'--ads-days':days.length} as CSSProperties}>
    <div className="ads-window-tools"><button aria-label="Khoảng ngày trước" disabled={!start} onClick={()=>S(Math.max(0,start-size))}>Trước</button><label><span className="sr-only">Khoảng ngày đang xem</span><select aria-label="Khoảng ngày đang xem" value={start} onChange={e=>S(Number(e.target.value))}>{Array.from({length:Math.ceil(daysInMonth/size)},(_,i)=><option key={i} value={i*size}>{labelDate(dates[i*size])} – {labelDate(dates[Math.min(daysInMonth-1,(i+1)*size-1)])}</option>)}</select></label><button aria-label="Khoảng ngày tiếp theo" disabled={start+size>=daysInMonth} onClick={()=>S(start+size)}>Sau</button><label><span className="sr-only">Hiển thị ngày</span><select aria-label="Hiển thị ngày" value={windowSize} onChange={e=>{W(e.target.value);S(0)}}><option value="all">Cả tháng ({daysInMonth} ngày)</option><option value="7">7 ngày</option><option value="3">3 ngày</option></select></label></div>
    <div className="table-wrap ads-ledger" role="region" aria-label="Bảng sản phẩm theo ngày" tabIndex={0}><table><caption className="sr-only">Sản phẩm, tổng kỳ và tất cả ngày trong tháng. Mỗi sản phẩm có CPQC, doanh số, số đơn và tỷ lệ CPQC. Dữ liệu minh họa.</caption><colgroup><col className="ads-person-col"/><col className="ads-metric-col"/><col className="ads-total-col"/>{days.map(d=><col key={d}/>)}</colgroup><thead><tr><th className="ads-person" scope="col">Sản phẩm</th><th className="ads-metric" scope="col">Chỉ số</th><th className="ads-period-total" scope="col">Tổng kỳ<small>{labelDate(dates[0])}–{labelDate(dates.at(-1)!)}</small></th>{days.map(d=><th key={d} scope="col">{labelDate(d)}<small>{new Intl.DateTimeFormat('vi-VN',{weekday:'short',timeZone:'UTC'}).format(new Date(d+'T00:00:00Z'))}</small></th>)}</tr></thead>{group('Tổng các sản phẩm',rows,true)}{names.map(name=>group(name,rows.filter(r=>r.product===name)))}</table></div>
    {!names.length&&<p className="pr-empty" role="status">Chưa có dữ liệu sản phẩm trong bộ lọc này.</p>}
    <div className="ads-report-footer"><span>{names.length} sản phẩm</span><span>VND</span></div>
  </div>
}

function App(){
  const [view,V]=useState('product'),[month,M]=useState('2026-11'),[team,T]=useState('edu'),[person,P]=useState(''),[product,SP]=useState(''),[query,Q]=useState(''),[state,ST]=useState('partial'),[filters,F]=useState(false),[full,U]=useState(false),[adScope,AS]=useState({product:'',date:''}),[detail,D]=useState<Detail|null>(null)
  const dialog=useRef<HTMLDialogElement>(null),opener=useRef<HTMLElement|null>(null)
  const [assignments,setAssignments]=useState<Record<string,string>>({}),[editing,setEditing]=useState(''),[searchProduct,setSearchProduct]=useState(''),[chosen,setChosen]=useState(''),[notice,setNotice]=useState(''),[page,setPage]=useState(0)
  const orders=useMemo(()=>orderFixture(month,state).map(o=>({...o,product:assignments[month+'/'+o.id]??o.product})),[month,state,assignments])
  const all=useMemo(()=>fixture(month,state,orders),[month,state,orders])
  const rows=all.filter(r=>team==='edu'&&(!person||r.person===person)&&(!product||r.product===product)&&(!query||r.product.toLowerCase().includes(query.toLowerCase())))
  const adRows=rows.filter(r=>(!adScope.product||r.product===adScope.product)&&(!adScope.date||r.date===adScope.date))
  const report=reportFor(rows)
  const detailOrders=orders.filter(o=>detail&&team==='edu'&&(!person||o.person===person)&&(!product||o.product===product)&&(!query||o.product.toLowerCase().includes(query.toLowerCase()))&&(!detail.date||o.date===detail.date)&&(detail.person?o.person===detail.person:detail.name==='Tổng các sản phẩm'||o.product===detail.name))
  function applyProduct(){if(!products.includes(chosen))return;setAssignments(old=>({...old,[month+'/'+editing]:chosen}));setNotice('Đã chuyển #'+editing+' sang '+chosen+'. Tổng số đơn và doanh số không đổi.');setEditing('')}
  function open(d:Detail){setPage(0);setEditing('');setNotice('');opener.current=document.activeElement as HTMLElement;D(d);dialog.current?.showModal()}
  function close(){dialog.current?.close();opener.current?.focus()}
  function changeView(value:string){V(value);AS({product:'',date:''})}
  return <div className="crm-app pr-mockup">
    <header className="product-bar"><a href="#" className="brand" aria-label="MRECRM mockup"><img src="/brand/mr-ecom-logo.png" width="34" height="34" alt=""/><strong>MRECRM</strong></a><span className="pr-demo">MOCKUP · DỮ LIỆU MINH HỌA</span></header>
    <div className="shell"><aside className="sidebar"><nav aria-label="CRM"><span>Quản lý đơn hàng</span><a href="#advertising" className={view==='advertising'?'selected':undefined} onClick={e=>{e.preventDefault();changeView('advertising')}}>Quảng cáo</a><a href="#reports" className={view!=='advertising'?'selected':undefined} onClick={()=>changeView('product')}>Thống kê</a><span>Đối soát COD</span></nav></aside>
    <main id="reports"><nav className="pr-mobile-nav" aria-label="Điều hướng CRM"><button aria-current={view!=='advertising'?'page':undefined} onClick={()=>changeView('product')}>Thống kê</button><button aria-current={view==='advertising'?'page':undefined} onClick={()=>changeView('advertising')}>Quảng cáo</button></nav><div className="pr-heading"><h1>{view==='advertising'?'Quảng cáo':'Thống kê'}</h1><label className="pr-scenario">Dữ liệu mẫu<select aria-label="Trạng thái dữ liệu mẫu" value={state} onChange={e=>ST(e.target.value)}><option value="partial">Đến ngày 10</option><option value="full">Đủ tháng</option><option value="empty">Chưa có dữ liệu</option></select></label></div>
      {view!=='advertising'&&<nav className="pr-tabs" aria-label="Báo cáo"><button aria-current={['employee','advertising'].includes(view)?'page':undefined} onClick={()=>changeView('employee')}>Tổng hợp MKT</button><button aria-current={view==='product'?'page':undefined} onClick={()=>changeView('product')}>Tổng hợp sản phẩm</button><button aria-current={view==='ranking'?'page':undefined} onClick={()=>changeView('ranking')}>Xếp hạng &amp; hiệu suất</button></nav>}
      <section className={`crm-sales-grouped pr-surface ${full?'pr-fullscreen':''}`} aria-label="Báo cáo chi phí" onKeyDown={e=>{if(e.key==='Escape')U(false)}}>
        <div className="pr-toolbar"><label>Kỳ báo cáo<input type="month" aria-label="Kỳ báo cáo" value={month} onChange={e=>{if(e.target.value){M(e.target.value);AS({product:'',date:''})}}}/></label><label>Team<select aria-label="Team" value={team} onChange={e=>{T(e.target.value);P('')}}><option value="edu">EDU</option><option value="trend">Trend</option></select></label><label className="pr-person">Nhân sự<select aria-label="Nhân sự" value={person} onChange={e=>P(e.target.value)}><option value="">Tất cả nhân sự</option>{team==='edu'&&people.map(p=><option key={p}>{p}</option>)}</select></label><button aria-expanded={filters} onClick={()=>F(!filters)}>Bộ lọc{product||query?' · 1':''}</button><button className="pr-full" aria-pressed={full} onClick={()=>U(!full)}>{full?'Thu nhỏ':'Toàn màn hình'}</button></div>
        {filters&&<div className="pr-filters"><label>Sản phẩm<select aria-label="Lọc sản phẩm" value={product} onChange={e=>SP(e.target.value)}><option value="">Tất cả sản phẩm</option>{[...products,unknownProduct].map(p=><option key={p}>{p}</option>)}</select></label><label>Tìm sản phẩm<input aria-label="Tìm sản phẩm" placeholder="Tên sản phẩm…" value={query} onChange={e=>Q(e.target.value)}/></label><button onClick={()=>{SP('');Q('');P('');AS({product:'',date:''})}}>Đặt lại</button></div>}
        {view==='product'&&<ProductLedger key={month} rows={rows} month={month} open={open} onAdvertising={(p,date)=>{AS({product:p,date});V('advertising')}}/>}
        {view==='advertising'&&<>{adScope.product&&<div className="pr-scope"><span>{adScope.product}{adScope.date?' · '+labelDate(adScope.date):''}</span><button onClick={()=>AS({product:'',date:''})}>Bỏ lọc</button><button onClick={()=>changeView('product')}>Về sản phẩm</button></div>}<CRMProductCosts key={`${month}/${person}/${product}/${query}/${adScope.product}/${adScope.date}`} data={advertisingFor(adRows)} density="compact"/></>}
        {view==='ranking'&&<div className="pr-ranking"><table><caption className="sr-only">Xếp hạng doanh số minh họa</caption><thead><tr><th>Hạng</th><th>Nhân sự</th><th className="number">Doanh số (VND)</th><th className="number">CPQC (VND)</th></tr></thead><tbody>{[...report.groups.employee_uuid].sort((a,b)=>Number(b.value)-Number(a.value)).map((r,i)=><tr key={r.key}><td>{i+1}</td><th scope="row">{people[Number(r.key.split('-').at(-1))]}</th><td className="number">{format(r.value)}</td><td className="number">{format(r.ad_cost)}</td></tr>)}</tbody></table></div>}
        {view==='employee'&&<CRMAdsLedger key={`${month}/${team}/${person}/${state}/${product}/${query}`} context={context} report={report} from={month+'-01'} to={month+'-'+new Date(Number(month.slice(0,4)),Number(month.slice(5)),0).getDate()} sample={true} onEmployee={()=>{}} density="compact" sort="revenue" onOrders={cell=>open({name:cell.label,person:people[Number(cell.employee.split('-').at(-1))],date:cell.date,metric:'value',rows:rows.filter(r=>(!cell.date||r.date===cell.date)&&r.person===people[Number(cell.employee.split('-').at(-1))])})}/>}
      </section>
    </main></div>
    <dialog ref={dialog} className="pr-dialog pr-orders-dialog" aria-labelledby="pr-detail-title" onCancel={()=>opener.current?.focus()}>
      <header><div><h2 id="pr-detail-title">{detail?.metric==='ratio'?'Tỷ lệ CPQC':'Đơn nguồn'}</h2><p>{detail?.name} · {detail?.date?labelDate(detail.date):'Tổng kỳ'}</p></div><button onClick={close}>Đóng</button></header>
      {detail&&<><div className="pr-detail-total"><span>{detailOrders.length} đơn</span><strong>{format(detailOrders.reduce((n,o)=>n+(o.amount+o.shipping)*398,0))} đ</strong></div>
      {detail.metric==='ratio'&&<p className="pr-ratio-detail">CPQC: {format(sum(detail.rows).ad_cost)} đ</p>}
      <div role="status" className="pr-mapping-status">{notice}</div>
      <div className="pr-detail-scroll"><table className="pr-orders-table"><thead><tr><th>Đơn / Ngày</th><th>Ads</th><th>Sản phẩm báo cáo</th><th>Combo khách chọn</th><th className="number">Tiền hàng</th><th className="number">Ship</th><th className="number">Doanh số VND</th></tr></thead><tbody>
      {detailOrders.slice(page*20,page*20+20).map(o=><tr key={o.id}><td><strong>#{o.id}</strong><small>{labelDate(o.date)}</small></td><td>{o.person}</td><td>{o.product===unknownProduct?<><span className="pr-unassigned">{unknownProduct}</span>{editing===o.id?<div className="pr-assign"><label>Tìm sản phẩm<input autoFocus aria-label="Tìm sản phẩm cho đơn" value={searchProduct} onChange={e=>{setSearchProduct(e.target.value);setChosen('')}}/></label><select aria-label="Sản phẩm báo cáo cho đơn" value={chosen} onChange={e=>setChosen(e.target.value)}><option value="">Chọn sản phẩm…</option>{products.filter(p=>p.toLowerCase().includes(searchProduct.toLowerCase())).map(p=><option key={p}>{p}</option>)}</select><div><button disabled={!chosen} onClick={applyProduct}>Áp dụng</button><button onClick={()=>setEditing('')}>Hủy</button></div></div>:<button onClick={()=>{setEditing(o.id);setSearchProduct('');setChosen('')}}>Chọn sản phẩm</button>}</>:o.product}</td><td>{o.combo}</td><td className="number">{format(o.amount)} PHP</td><td className="number">{format(o.shipping)} PHP</td><td className="number">{format((o.amount+o.shipping)*398)}</td></tr>)}
      </tbody></table>{!detailOrders.length&&<p className="pr-empty">Không còn đơn trong nhóm này.</p>}</div>
      <div className="pr-order-pages"><button disabled={!page} onClick={()=>setPage(page-1)}>Trước</button><span>{page+1} / {Math.max(1,Math.ceil(detailOrders.length/20))}</span><button disabled={(page+1)*20>=detailOrders.length} onClick={()=>setPage(page+1)}>Sau</button></div>
      <footer>MOCKUP · DỮ LIỆU MINH HỌA · 1 PHP = 398 VND</footer></>}
    </dialog>
  </div>
}
createRoot(document.getElementById('root')!).render(<App/> )
