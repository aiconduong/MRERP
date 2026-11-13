'use strict';
const $=id=>document.getElementById(id);
const teams={sun:'Team Ánh Dương',sea:'Team Đại Dương',star:'Team Sao Mai'};
const names=['Nguyễn Hải Yến','Trần Minh Anh','Lê Quang Hưng','Phạm Thu Hà','Đỗ Hoàng Nam','Vũ Ngọc Lan','Nguyễn Bảo Ngọc','Lê Đức Anh','Trần Thùy Linh','Phạm Quốc Bảo','Đặng Thanh Tâm','Hoàng Minh Đức','Bùi Phương Thảo','Ngô Tuấn Kiệt','Võ Mai Chi','Dương Trung Kiên','Đinh Khánh Ly','Hồ Gia Huy'];
const people=names.map((name,index)=>({id:String(index+1),name,index,code:`MAU${String(index+1).padStart(3,'0')}`,team:['sun','sea','star'][Math.floor(index/6)]}));
const labels={cp:'CPQC',rev:'Doanh thu',orders:'Số đơn',ratio:'%CPQC'};
const state={period:'10',team:'sun',employee:'all',metric:'cp',size:innerWidth<700?3:7,start:1};
let detailPerson=null,detailTrigger=null;
const nf=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:0});
const pf=new Intl.NumberFormat('vi-VN',{minimumFractionDigits:2,maximumFractionDigits:2});
const rangeText=()=>`01–30/${state.period}/2026`;
const date=d=>`${String(d).padStart(2,'0')}/${state.period}`;
const dayData=(person,day)=>{const seed=person.index*47+day*31+Number(state.period)*17;const orders=34+(seed*13%119);const rev=orders*(325000+seed*37%125000);return {cp:Math.round(rev*(.24+(seed%18)/100)/1000)*1000,rev,orders};};
const add=(a,b)=>({cp:a.cp+b.cp,rev:a.rev+b.rev,orders:a.orders+b.orders});
const sum=list=>list.reduce(add,{cp:0,rev:0,orders:0});
const total=person=>sum(Array.from({length:30},(_,i)=>dayData(person,i+1)));
const format=(data,key=state.metric)=>key==='ratio'?(data.rev?`${pf.format(data.cp/data.rev*100)}%`:'—'):nf.format(data[key]);
const selected=()=>people.filter(p=>(state.team==='all'||p.team===state.team)&&(state.employee==='all'||p.id===state.employee));
const visibleDays=()=>Array.from({length:Math.min(30,state.start+state.size-1)-state.start+1},(_,i)=>state.start+i);
function element(tag,text='',className='',attrs={}){const node=document.createElement(tag);node.textContent=text;node.className=className;for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);return node;}
function populatePeople(){
  $('employee').replaceChildren(new Option('Tất cả nhân sự','all'));
  people.filter(p=>state.team==='all'||p.team===state.team).forEach(p=>$('employee').add(new Option(`${p.name} · ${p.code}`,p.id)));
  $('employee').value=state.employee;
}
function render(){
  const list=selected(),days=visibleDays();
  document.querySelectorAll('[data-metric]').forEach(tab=>{const active=tab.dataset.metric===state.metric;tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1;});
  $('report-panel').setAttribute('aria-labelledby',`tab-${state.metric}`);
  $('unit').textContent=state.metric==='ratio'?'Tỷ lệ CPQC / Doanh thu':state.metric==='orders'?'Đơn vị: đơn':'Đơn vị: VND';
  const table=$('ledger');table.replaceChildren();table.classList.toggle('full-period',state.size===30);
  table.append(element('caption',`${labels[state.metric]} theo nhân sự và ngày, tổng kỳ ${rangeText()}`,'sr-only'));
  const cols=element('colgroup');['person-col','sum-col',...days.map(()=>'day-col')].forEach(cls=>cols.append(element('col','',cls)));table.append(cols);
  const head=element('thead'),h=element('tr');h.append(element('th','Nhân sự','pin-person',{scope:'col'}),element('th','Tổng kỳ','pin-total',{scope:'col',title:rangeText()}));days.forEach(d=>h.append(element('th',date(d),'',{scope:'col'})));head.append(h);table.append(head);
  const body=element('tbody');const aggregate=element('tr','','aggregate');const summaryLabel=element('th','Tổng cộng','pin-person',{scope:'row'});summaryLabel.append(element('small',`${list.length} người`));aggregate.append(summaryLabel,element('td',format(sum(list.map(total))),'pin-total'));days.forEach(d=>aggregate.append(element('td',format(sum(list.map(p=>dayData(p,d)))))));body.append(aggregate);
  list.forEach(person=>{
    const row=element('tr','','staff-row'),nameCell=element('th','','pin-person',{scope:'row'}),button=element('button',person.name,'person-button',{'aria-haspopup':'dialog'});
    button.addEventListener('click',()=>openDetail(person,button));nameCell.append(button,element('span',state.team==='all'?`${person.code} · ${teams[person.team]}`:person.code,'employee-code'));row.append(nameCell,element('td',format(total(person)),'pin-total'));days.forEach(d=>row.append(element('td',format(dayData(person,d)))));body.append(row);
  });table.append(body);
  $('window').replaceChildren();for(let start=1;start<=30;start+=state.size)$('window').add(new Option(`${date(start)} – ${date(Math.min(30,start+state.size-1))}`,String(start)));$('window').value=String(state.start);
  $('prev').disabled=state.start===1;$('next').disabled=days.at(-1)===30;
  $('count').textContent=`${list.length} nhân sự · ${labels[state.metric]}`;
  $('period-note').textContent=`Tổng kỳ ${rangeText()}`;
  $('announcement').textContent=`${labels[state.metric]}, ${list.length} nhân sự, ngày ${date(days[0])} đến ${date(days.at(-1))}. Tổng kỳ giữ đủ 30 ngày.`;
  $('table-scroll').scrollTop=0;$('table-scroll').scrollLeft=0;
  const query=new URLSearchParams({period:state.period,team:state.team,employee:state.employee,metric:state.metric,days:String(state.size),start:String(state.start)});history.replaceState(null,'',`?${query}`);
}
function openDetail(person,trigger){detailPerson=person;detailTrigger=trigger;$('all-days').checked=false;renderDetail();$('detail').showModal();$('close-detail').focus();}
function closeDetail(){if($('detail').open)$('detail').close();if(detailTrigger?.isConnected)detailTrigger.focus();detailPerson=null;}
function renderDetail(){
  if(!detailPerson)return;
  const person=detailPerson,days=$('all-days').checked?Array.from({length:30},(_,i)=>i+1):visibleDays();
  $('detail-title').textContent=person.name;$('detail-subtitle').textContent=`${person.code} · ${teams[person.team]}`;$('detail-period').textContent=`${date(days[0])} – ${date(days.at(-1))}/2026`;
  const table=$('detail-table');table.replaceChildren();table.append(element('caption',`Bốn chỉ số theo ngày của ${person.name}`,'sr-only'));
  const head=element('thead'),header=element('tr');['Ngày',...Object.values(labels)].forEach(text=>header.append(element('th',text,'',{scope:'col'})));head.append(header);table.append(head);
  const body=element('tbody'),summary=element('tr','','detail-total');summary.append(element('th','Tổng kỳ','',{scope:'row',title:rangeText()}));Object.keys(labels).forEach(key=>summary.append(element('td',format(total(person),key))));body.append(summary);
  days.forEach(day=>{const row=element('tr');row.append(element('th',date(day),'',{scope:'row'}));Object.keys(labels).forEach(key=>row.append(element('td',format(dayData(person,day),key))));body.append(row);});table.append(body);document.querySelector('.detail-scroll').scrollTop=0;
}
function fullScreen(on){$('workspace').classList.toggle('expanded',on);$('fullscreen').setAttribute('aria-pressed',String(on));$('fullscreen').querySelector('span').textContent=on?'Thu gọn':'Toàn màn hình';document.body.style.overflow=on?'hidden':'';}
const query=new URLSearchParams(location.search);
if(['10','11'].includes(query.get('period')))state.period=query.get('period');
if(query.get('team')==='all'||Object.hasOwn(teams,query.get('team')))state.team=query.get('team');
if(Object.hasOwn(labels,query.get('metric')))state.metric=query.get('metric');
if([3,7,30].includes(Number(query.get('days'))))state.size=Number(query.get('days'));
if(people.some(p=>p.id===query.get('employee')&&(state.team==='all'||p.team===state.team)))state.employee=query.get('employee');
if(Number(query.get('start'))>=1&&Number(query.get('start'))<=30)state.start=1+Math.floor((Number(query.get('start'))-1)/state.size)*state.size;
$('period').value=state.period;$('team').value=state.team;$('view').value=String(state.size);populatePeople();render();
$('period').addEventListener('change',()=>{state.period=$('period').value;state.start=1;render();});
$('team').addEventListener('change',()=>{state.team=$('team').value;state.employee='all';populatePeople();render();});
$('employee').addEventListener('change',()=>{state.employee=$('employee').value;render();});
$('view').addEventListener('change',()=>{state.size=Number($('view').value);state.start=1;render();});
$('window').addEventListener('change',()=>{state.start=Number($('window').value);render();});
$('prev').addEventListener('click',()=>{state.start=Math.max(1,state.start-state.size);render();});
$('next').addEventListener('click',()=>{state.start=Math.min(30,state.start+state.size);render();});
$('metrics').addEventListener('click',event=>{const tab=event.target.closest('[data-metric]');if(tab){state.metric=tab.dataset.metric;render();}});
$('metrics').addEventListener('keydown',event=>{const keys=Object.keys(labels),index=keys.indexOf(state.metric);let next;if(event.key==='ArrowRight')next=(index+1)%keys.length;else if(event.key==='ArrowLeft')next=(index+keys.length-1)%keys.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=keys.length-1;else return;event.preventDefault();state.metric=keys[next];render();$(`tab-${state.metric}`).focus();});
$('fullscreen').addEventListener('click',()=>fullScreen(!$('workspace').classList.contains('expanded')));
$('close-detail').addEventListener('click',closeDetail);$('done').addEventListener('click',closeDetail);$('all-days').addEventListener('change',renderDetail);
$('detail').addEventListener('cancel',event=>{event.preventDefault();closeDetail();});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!$('detail').open&&$('workspace').classList.contains('expanded')){fullScreen(false);$('fullscreen').focus();}});
