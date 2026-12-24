import {useEffect, useState} from 'react';
import {request} from '../api';
import type {Session} from '../types';
import {cx, field} from '../ui/tw';
import {Badge, Button, EmptyState, Notice, Select, Skeleton, StatCard, surface, td, th} from '../ui/kit';
type Row={uuid:string|null;employee_uuid:string;employee_code:string;employee_name:string;team_name:string;target:string|null;status:string;version:number;note:string;reason:string;sales:string|null;cpqc:string|null;actual:string|null;rate:string|null;bonus:string|null;provisional:boolean;met:boolean|null;shortfall:string|null;can_decide:boolean;updated_at:string|null;approver:string|null};
const money=(v:string|null)=>v===null?'—':Number(v).toLocaleString('vi-VN',{maximumFractionDigits:0})+' đ';
const labels:Record<string,string>={none:'Chưa đăng ký',pending:'Chờ duyệt',approved:'Đã duyệt',returned:'Cần chọn lại'};
const tones:Record<string,string>={none:'neutral',pending:'probation',approved:'official',returned:'terminated'};
const disclosure='group rounded-card border border-line bg-surface';
const summary='flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-[13.5px] font-semibold text-ink select-none hover:bg-surface-2 [&::-webkit-details-marker]:hidden';
const chevron=<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="text-ink-3 transition-transform group-open:rotate-90"><path d="m9 6 6 6-6 6"/></svg>;

export function MonthlyMilestones({session,month,search='',team=''}:{session:Session;month:string;search?:string;team?:string}){
 const [canRegister,setCanRegister]=useState(false);
 const [rows,setRows]=useState<Row[]>([]),[target,setTarget]=useState(''),[note,setNote]=useState(''),[reason,setReason]=useState(''),[reload,setReload]=useState(0),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[only,setOnly]=useState(false),[selected,setSelected]=useState<string|null>(null),[returning,setReturning]=useState(false);
 useEffect(()=>{let active=true;request<{overview:Row[];can_register:boolean}>(`/api/v1/performance/milestones/?month=${month}`).then(d=>{if(!active)return;setRows(d.overview);setCanRegister(d.can_register);const own=d.overview.find(r=>r.employee_uuid===session.employee_uuid);setTarget(own?.target??'');setNote(own?.note??'');setError('');}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[month,reload,session.employee_uuid]);
 const register=canRegister&&session.capabilities?.includes('performance_domain.view_own_reviews');
 const manage=session.capabilities?.some(c=>['performance_domain.manage_team_reviews','performance_domain.view_company_reviews'].includes(c));
 const own=rows.find(r=>r.employee_uuid===session.employee_uuid);
 const visible=rows.filter(r=>(!team||r.team_name===team)&&(!only||r.status==='pending')&&`${r.employee_name} ${r.employee_code}`.toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi'))).sort((a,b)=>a.actual===null?b.actual===null?a.employee_name.localeCompare(b.employee_name,'vi'):1:b.actual===null?-1:Number(b.actual)-Number(a.actual)||a.employee_name.localeCompare(b.employee_name,'vi'));
 const current=visible.find(r=>r.employee_uuid===selected);
 async function send(method:'POST'|'PATCH',body:object){setBusy(true);setError('');try{await request('/api/v1/performance/milestones/',{method,body:JSON.stringify(body)});setReturning(false);setReason('');setReload(n=>n+1);window.dispatchEvent(new Event('mrerp:notifications-changed'));}catch(e){setError(e instanceof Error?e.message:'Không lưu được KPI.');}finally{setBusy(false);}}
 function registration(){return register&&<div className="monthly-registration grid gap-3 px-4 pb-4">{own?.reason&&<Notice tone="warning">{own.approver}: {own.reason}</Notice>}{(!own||own.status==='none'||own.status==='returned')?<form className="grid gap-3" onSubmit={e=>{e.preventDefault();void send('POST',{month,target:Number(target),note,version:own?.version??0});}}>
   <fieldset className="flex flex-wrap items-end gap-3" disabled={busy||loading||!!error}><label className={field.label}>Mốc của tôi<Select wrapperClassName="w-full" className={cx(field.select,'min-w-44')} required aria-label="Mốc KPI của tôi" value={target} onChange={e=>setTarget(e.target.value)}><option value="">Chọn mốc</option>{[100,130,210,300,400,500,600].map(v=><option key={v} value={v*1000000}>{v} triệu</option>)}</Select></label><Button type="submit" variant="primary" disabled={!target||busy}>Gửi duyệt</Button></fieldset>
   <details className="group"><summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-[13px] font-medium text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">{chevron}Ghi chú</summary><textarea className={cx(field.textarea,'mt-2 max-w-[500px]')} aria-label="Ghi chú cho Leader" maxLength={1000} value={note} disabled={busy} onChange={e=>setNote(e.target.value)}/></details>
  </form>:<p className="text-sm text-ink-2">Mốc của tôi: <b className="font-semibold text-ink tabular-nums">{money(own.target)}</b> · {labels[own.status]}</p>}</div>}
 function details(r:Row){return <div className="grid gap-3">
  <div className="monthly-values grid grid-cols-4 gap-3 max-[700px]:grid-cols-2">{([['Doanh số',r.sales],['CPQC',r.cpqc],['Thực đạt',r.actual],[`Thưởng ${r.rate!==null?Number(r.rate).toLocaleString('vi-VN')+'%':''}`,r.bonus]] as const).map(([label,value],index)=><div key={index} className={cx('grid gap-1 rounded-ctl border border-line p-3',index===2?'bg-primary-transparent':'bg-surface-2')}><span className="text-xs text-ink-3">{label}</span><b className="text-[17px] font-semibold text-ink tabular-nums max-[700px]:text-[15px]">{money(value)}</b></div>)}</div>
  <p className={cx('text-[13px] font-medium',r.status==='approved'&&r.met?'text-success':r.actual!==null&&r.status==='approved'?'text-warning':'text-ink-2')}>{r.actual===null?'Chưa có dữ liệu':r.status==='approved'?(r.met?'Đạt mốc':`Còn thiếu ${money(r.shortfall)}`):'Chưa duyệt mốc'}</p>
  {r.note&&<p className="rounded-ctl bg-surface-2 px-3 py-2 text-[13px] text-ink-2">{r.note}</p>}{r.reason&&<p className="text-[13px] text-ink-2">{r.approver}: {r.reason}</p>}{r.updated_at&&<small className="text-xs text-ink-3 tabular-nums">Cập nhật {new Date(r.updated_at).toLocaleString('vi-VN')}</small>}
  {r.can_decide&&<div className="monthly-decisions flex flex-wrap gap-2 border-t border-line pt-3"><Button size="sm" variant="primary" icon="check" disabled={busy} onClick={()=>void send('PATCH',{uuid:r.uuid,version:r.version,action:'approve'})}>Duyệt mốc</Button><Button size="sm" disabled={busy} aria-expanded={returning} onClick={()=>setReturning(!returning)}>Yêu cầu chọn lại</Button>
   {returning&&<form className="flex basis-full flex-wrap items-end gap-2 animate-pop-in" onSubmit={e=>{e.preventDefault();void send('PATCH',{uuid:r.uuid,version:r.version,action:'return',reason});}}><label className={cx(field.label,'min-w-0 flex-1')}>Lý do<input className={field.input} autoFocus required maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label><Button type="submit" size="md" variant="danger-soft" disabled={busy||!reason.trim()}>Gửi yêu cầu</Button></form>}</div>}
 </div>}
 const rules=<details className={cx(disclosure,'monthly-rules')}><summary className={summary}>{chevron}Cách tính</summary><div className="grid gap-1 border-t border-line px-4 py-3 text-[13px] text-ink-2"><p>Thực đạt = Doanh số − CPQC · Nguồn API trực tiếp.</p><p className="tabular-nums">100 triệu: 3% · 130: 3,5% · 210: 4% · 300: 4,5% · 400: 5% · 500: 6% · 600: 6,5%.</p><p>Dưới 100 triệu: 0.</p></div></details>;
 const pending=rows.filter(r=>r.status==='pending').length;
 const total=rows.reduce((sum,r)=>sum+(r.actual===null?0:Number(r.actual)),0);
 const bonus=rows.reduce((sum,r)=>sum+(r.bonus===null?0:Number(r.bonus)),0);
 return <section className="monthly-overview grid min-w-0 gap-4" aria-label="Kết quả KPI tháng" aria-busy={loading||busy}>
  {error&&<Notice>{error}</Notice>}
  {loading?<div className="grid gap-3" role="status"><span className="sr-only">Đang tải…</span><div className="grid grid-cols-4 gap-3 max-xl:grid-cols-2">{[0,1,2,3].map(k=><Skeleton key={k} className="h-24 rounded-card"/>)}</div><Skeleton className="h-64 rounded-card"/></div>:<>
   {rows.some(r=>r.provisional)&&<p className="monthly-warning inline-flex items-center gap-2 justify-self-start rounded-full bg-warning-transparent px-3 py-1 text-xs font-medium text-warning ring-1 ring-warning/20 ring-inset"><span className="size-1.5 rounded-full bg-warning"/>Tạm tính · Tháng chưa kết thúc hoặc chưa đủ dữ liệu</p>}
   {manage?<>
    <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:gap-2.5">
     <StatCard icon="people" label="Nhân sự có KPI" tone="primary" value={rows.length} hint={`${rows.filter(r=>r.actual!==null).length} người đã có số liệu`}/>
     <StatCard icon="progress" label="Mốc đang chờ" srLabel="mốc chờ quyết định" tone={pending?'warning':'neutral'} value={pending} share={rows.length?pending/rows.length:0} hint={pending?'Cần Leader quyết định':'Không có mốc nào cần duyệt'}/>
     <StatCard icon="trend" label="Tổng thực đạt" tone="success" value={money(String(total))} hint="Doanh số − CPQC cả danh sách"/>
     <StatCard icon="coins" label="Thưởng tạm tính" tone="info" value={money(String(bonus))}/>
    </div>
    <div className={cx(surface,'min-w-0 overflow-hidden')}>
     <div className="monthly-toolbar flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3"><label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium text-ink-2"><input className="size-4 accent-primary" type="checkbox" checked={only} onChange={e=>{setOnly(e.target.checked);setSelected(null);}}/> Chỉ chờ duyệt</label><Button size="sm" variant="ghost" disabled={busy} onClick={()=>setReload(n=>n+1)}>Làm mới</Button></div>
     <div className="monthly-scroll max-h-[60vh]" style={{overflowX:'auto',overflowY:'auto'}}><table className="w-full min-w-[720px] border-separate border-spacing-0"><thead><tr><th scope="col" className={cx(th,'pl-5')}>Nhân sự</th><th scope="col" className={cx(th,'text-right')}>Thực đạt</th><th scope="col" className={cx(th,'text-right')}>Thưởng tạm tính</th><th scope="col" className={cx(th,'text-right')}>Mốc đăng ký</th><th scope="col" className={th}>Trạng thái mốc</th><th scope="col" className={cx(th,'w-16')}><span className="sr-only">Chi tiết</span></th></tr></thead>
      <tbody>{visible.map(r=>{const open=selected===r.employee_uuid;return <tr key={r.employee_uuid} className={cx('transition-colors',open?'bg-primary-transparent':'hover:bg-surface-2')}>
       <td className={cx(td,'pl-5')}><strong className="block text-sm font-semibold text-ink">{r.employee_name}</strong><small className="block text-xs text-ink-3">{r.employee_code} · {r.team_name}</small></td>
       <td className={cx(td,'text-right font-semibold text-ink tabular-nums whitespace-nowrap')}>{money(r.actual)}</td>
       <td className={cx(td,'text-right tabular-nums whitespace-nowrap')}>{money(r.bonus)}<small className="block text-xs text-ink-3">{r.rate!==null?Number(r.rate).toLocaleString('vi-VN')+'%':'—'}</small></td>
       <td className={cx(td,'text-right tabular-nums whitespace-nowrap')}>{money(r.target)}</td>
       <td className={td}><Badge tone={tones[r.status]??'neutral'} className={`monthly-status ${r.status}`}>{labels[r.status]}</Badge></td>
       <td className={cx(td,'pr-4 text-right')}><Button size="xs" variant={open?'secondary':'ghost'} aria-label={`Xem ${r.employee_name}`} aria-expanded={open} disabled={busy} onClick={()=>{setSelected(open?null:r.employee_uuid);setReturning(false);setReason('');}}>Xem</Button></td>
      </tr>})}{!visible.length&&<tr><td colSpan={6}><EmptyState title="Không có nhân sự phù hợp." description="Thử đổi từ khóa, Team hoặc bỏ lọc chờ duyệt."/></td></tr>}</tbody></table></div>
    </div>
    {current&&<section className={cx('monthly-detail grid animate-pop-in gap-3 p-5 max-[700px]:p-4',surface)}><header className="flex items-center justify-between gap-3"><h3 className="text-lg font-semibold text-ink">{current.employee_name}</h3><Button size="sm" icon="close" disabled={busy} onClick={()=>{setSelected(null);setReturning(false);}}>Đóng</Button></header>{details(current)}</section>}
    {register&&<details className={cx(disclosure,'monthly-own')}><summary className={summary}>{chevron}KPI của tôi</summary>{registration()}</details>}
   </>:<>
    {own&&<section className={cx('monthly-detail grid gap-3 p-5 max-[700px]:p-4',surface)}><h3 className="text-lg font-semibold text-ink">{own.employee_name}</h3>{details(own)}</section>}
    {register&&<div className={cx(surface,'pt-4')}>{registration()}</div>}
   </>}
   {rules}
  </>}
 </section>;
}
