'use strict';
const teams={sun:'Team Ánh Dương',sea:'Team Đại Dương',star:'Team Sao Mai'};
const names=['Nguyễn Hải Yến','Trần Minh Anh','Lê Quang Hưng','Phạm Thu Hà','Đỗ Hoàng Nam','Vũ Ngọc Lan','Nguyễn Bảo Ngọc','Lê Đức Anh','Trần Thùy Linh','Phạm Quốc Bảo','Đặng Thanh Tâm','Hoàng Minh Đức','Bùi Phương Thảo','Ngô Tuấn Kiệt','Võ Mai Chi','Dương Trung Kiên','Đinh Khánh Ly','Hồ Gia Huy'];
const people=names.map((name,i)=>({id:String(i+1),name,code:`MAU${String(i+1).padStart(3,'0')}`,team:['sun','sea','star'][Math.floor(i/6)],index:i}));
const byId=id=>document.getElementById(id);
const controls={month:byId('month'),team:byId('team'),employee:byId('employee'),view:byId('view'),window:byId('window')};
const state={month:'2026-10',team:'sun',employee:'all',size:window.innerWidth<700?3:7,start:1,density:'compact',marked:null};
const number=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:0});
const percent=new Intl.NumberFormat('vi-VN',{minimumFractionDigits:2,maximumFractionDigits:2});
const daysInMonth=()=>30; // Both demo months contain 30 authored days.
const formatDay=day=>`${String(day).padStart(2,'0')}/${state.month.slice(5)}`;
const dayData=(person,day)=>{
  const seed=person.index*47+day*31+Number(state.month.slice(5))*17;
  const orders=34+(seed*13%119);
  const rev=orders*(325000+seed*37%125000);
  const cp=Math.round(rev*(.24+(seed%18)/100)/1000)*1000;
  return {cp,rev,orders};
};
const add=(a,b)=>({cp:a.cp+b.cp,rev:a.rev+b.rev,orders:a.orders+b.orders});
const zero=()=>({cp:0,rev:0,orders:0});
const totalFor=(person)=>Array.from({length:daysInMonth()},(_,i)=>dayData(person,i+1)).reduce(add,zero());
function employeeOptions(){
  controls.employee.replaceChildren(new Option('Tất cả nhân sự','all'));
  people.filter(p=>state.team==='all'||p.team===state.team).forEach(p=>controls.employee.add(new Option(`${p.name} · ${p.code}`,p.id)));
  controls.employee.value=state.employee;
}
function cell(tag,text,className,attrs={}){
  const node=document.createElement(tag);node.textContent=text;node.className=className||'';
  Object.entries(attrs).forEach(([key,value])=>node.setAttribute(key,String(value)));
  return node;
}
const metrics=[['cp','CPQC'],['rev','Doanh thu'],['orders','Số đơn'],['ratio','%CPQC']];
function display(data,key){return key==='ratio'?(data.rev?`${percent.format(data.cp/data.rev*100)}%`:'Chưa có dữ liệu'):number.format(data[key]);}
const ratioLevel=data=>{
  if(!data.rev)return {tone:'none',label:'Chưa có dữ liệu'};
  const rounded=Math.round(data.cp/data.rev*10000)/100;
  return rounded<=30?{tone:'good',label:'Đến 30%'}:rounded<=33?{tone:'watch',label:'Trên 30% đến 33%'}:{tone:'high',label:'Trên 33%'};
};
function inspectRatio(td,data,context){
  document.querySelectorAll('.spotlit-cell').forEach(node=>node.classList.remove('spotlit-cell'));
  td.classList.add('spotlit-cell');
  if(context.person){state.marked=context.person.id;renderMark();}
  byId('focus-note').textContent=`${context.label} · ${ratioLevel(data).label} · ${number.format(data.cp)} ÷ ${number.format(data.rev)} = ${display(data,'ratio')}`;
}
function dataCell(data,key,className,context){
  const td=cell('td',key==='ratio'?'':display(data,key),className);
  if(key!=='ratio')return td;
  const level=ratioLevel(data);td.classList.add('ratio-cell',`level-${level.tone}`);
  const label=`${context.label}: %CPQC ${display(data,key)}, ${level.label}`;
  const button=cell('button',display(data,key),'ratio-value',{'aria-label':label,title:label});
  button.type='button';button.addEventListener('click',()=>inspectRatio(td,data,context));td.append(button);
  return td;
}
function render(){
  const full=state.size===30;
  const last=Math.min(daysInMonth(),state.start+state.size-1);
  const days=Array.from({length:last-state.start+1},(_,i)=>state.start+i);
  const selected=people.filter(p=>(state.team==='all'||p.team===state.team)&&(state.employee==='all'||p.id===state.employee));
  const table=byId('ledger');
  table.classList.toggle('full-month',full);
  table.classList.toggle('three-days',state.size===3);
  byId('workspace').classList.toggle('comfortable',state.density==='comfortable');
  table.replaceChildren();
  const caption=cell('caption',`Bốn chỉ số cùng hiển thị cho từng nhân sự và ngày. Tổng kỳ 01–30/${state.month.slice(5)}.`,'sr-only');table.append(caption);
  const cols=document.createElement('colgroup');
  ['person-col','metric-col','sum-col',...days.map(()=> 'day-col')].forEach(cls=>{const col=document.createElement('col');col.className=cls;cols.append(col);});table.append(cols);
  const head=document.createElement('thead');const tr=document.createElement('tr');
  tr.append(cell('th','Nhân sự','pin-person',{scope:'col'}),cell('th','Chỉ số','pin-metric',{scope:'col'}));
  const totalHead=cell('th','Tổng kỳ','pin-sum',{scope:'col'});totalHead.append(cell('small',`01–30/${state.month.slice(5)}`));tr.append(totalHead);
  days.forEach(day=>{const weekday=new Date(`${state.month}-${String(day).padStart(2,'0')}T12:00:00`).getDay();const dateHead=cell('th',formatDay(day),weekday===0||weekday===6?'weekend':'',{scope:'col'});dateHead.append(cell('small',weekday===0?'CN':`Thứ ${weekday+1}`));tr.append(dateHead);});head.append(tr);table.append(head);
  const summary=document.createElement('tbody');summary.className='total-group';
  const grand=selected.map(totalFor).reduce(add,zero());
  metrics.forEach(([key,label],metric)=>{
    const row=document.createElement('tr');row.style.setProperty('--index',metric);row.className=`metric-${key}`;
    if(metric===0){const identity=cell('th','','person-cell',{rowspan:4,scope:'rowgroup'});identity.append(cell('strong','Tổng cộng'),cell('small',`${selected.length} nhân sự`),cell('small',state.team==='all'?'3 Team':teams[state.team]));row.append(identity);}
    row.append(cell('th',label,'metric-cell',{scope:'row'}),dataCell(grand,key,'total-cell',{label:'Tổng cộng · Kỳ 30 ngày'}));
    days.forEach(day=>row.append(dataCell(selected.map(p=>dayData(p,day)).reduce(add,zero()),key,'number',{label:`Tổng cộng · ${formatDay(day)}`})));
    summary.append(row);
  });table.append(summary);
  selected.forEach(person=>{
    const block=document.createElement('tbody');block.className='person-group';block.dataset.person=person.id;
    const total=totalFor(person);
    metrics.forEach(([key,label],metric)=>{
      const row=document.createElement('tr');row.className=`metric-${key}${metric===3?' ratio group-end':''}`;
      if(metric===0){const identity=cell('th','','person-cell',{rowspan:4,scope:'rowgroup'});const mark=cell('button',person.name,'person-button',{'aria-pressed':'false',title:'Đánh dấu cả 4 dòng của nhân sự'});mark.type='button';mark.addEventListener('click',()=>{state.marked=state.marked===person.id?null:person.id;renderMark();});identity.append(mark,cell('small',`${person.code} · Facebook`),cell('span',teams[person.team],'platform'));row.append(identity);}
      row.append(cell('th',label,'metric-cell',{scope:'row'}),dataCell(total,key,'total-cell',{person,label:`${person.name} · Kỳ 30 ngày`}));
      days.forEach(day=>row.append(dataCell(dayData(person,day),key,'number',{person,day,label:`${person.name} · ${formatDay(day)}`})));
      block.append(row);
    });table.append(block);
  });
  controls.window.replaceChildren();
  for(let start=1;start<=daysInMonth();start+=state.size){const end=Math.min(daysInMonth(),start+state.size-1);controls.window.add(new Option(`${formatDay(start)} – ${formatDay(end)}`,String(start)));}
  controls.window.value=String(state.start);
  byId('prev').disabled=state.start===1;byId('next').disabled=last===daysInMonth();
  byId('range-note').textContent=full?(innerWidth<700?'30 ngày · Cuộn ngang, tên nhân sự giữ cố định.':'30 ngày · Cuộn ngang, tổng kỳ giữ cố định.'):innerWidth<700?'Cuộn ngang trong bảng để xem ngày.':'Xem gộp 4 chỉ số · Tổng kỳ không đổi khi chuyển ngày';
  byId('row-count').textContent=`${selected.length} nhân sự · ${selected.length*4} dòng chỉ số`;
  byId('total-note').textContent=`Tổng kỳ 01–30/${state.month.slice(5)}`;
  if(!selected.some(person=>person.id===state.marked))state.marked=null;
  renderMark();
  const scroll=byId('table-scroll');scroll.scrollTop=0;scroll.scrollLeft=0;
  scroll.classList.remove('changed');void scroll.offsetWidth;scroll.classList.add('changed');
  const query=new URLSearchParams({month:state.month,team:state.team,employee:state.employee,days:String(state.size),start:String(state.start),density:state.density});
  history.replaceState(null,'',`?${query}`);
}
function renderMark(){
  document.querySelectorAll('.person-group').forEach(block=>{const on=block.dataset.person===state.marked;block.classList.toggle('is-selected',on);block.querySelector('.person-button').setAttribute('aria-pressed',String(on));});
  const person=people.find(person=>person.id===state.marked);
  byId('focus-note').textContent=person?`Đang đánh dấu ${person.name} · Bấm lại để bỏ`:'Bấm tên để đánh dấu 4 dòng của nhân sự';
}
function setFullscreen(on){
  byId('workspace').classList.toggle('expanded',on);
  byId('fullscreen').setAttribute('aria-pressed',String(on));
  byId('fullscreen').querySelector('span').textContent=on?'Thoát toàn màn hình':'Toàn màn hình';
  document.body.style.overflow=on?'hidden':'';
}
const query=new URLSearchParams(location.search);
if(['2026-10','2026-11'].includes(query.get('month')))state.month=query.get('month');
if(query.get('team')==='all'||query.get('team') in teams)state.team=query.get('team');
if([3,7,30].includes(Number(query.get('days'))))state.size=Number(query.get('days'));
if(query.get('density')==='comfortable')state.density='comfortable';
byId('density').value=state.density;
const requestedEmployee=people.find(p=>p.id===query.get('employee')&&(state.team==='all'||p.team===state.team));
if(requestedEmployee)state.employee=requestedEmployee.id;
const requestedStart=Number(query.get('start'));
if(requestedStart>=1&&requestedStart<=30)state.start=1+Math.floor((requestedStart-1)/state.size)*state.size;
Object.entries(controls).forEach(([key,control])=>{if(key in state)control.value=String(state[key]);});controls.view.value=String(state.size);
employeeOptions();render();
controls.month.addEventListener('change',()=>{state.month=controls.month.value;state.start=1;render();});
byId('density').addEventListener('change',()=>{state.density=byId('density').value;render();});
controls.team.addEventListener('change',()=>{state.team=controls.team.value;state.employee='all';employeeOptions();render();});
controls.employee.addEventListener('change',()=>{state.employee=controls.employee.value;render();});
controls.view.addEventListener('change',()=>{state.size=Number(controls.view.value);state.start=1;render();});
controls.window.addEventListener('change',()=>{state.start=Number(controls.window.value);render();});
byId('prev').addEventListener('click',()=>{state.start=Math.max(1,state.start-state.size);render();});
byId('next').addEventListener('click',()=>{state.start=Math.min(30,state.start+state.size);render();});
byId('fullscreen').addEventListener('click',()=>setFullscreen(!byId('workspace').classList.contains('expanded')));
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&byId('workspace').classList.contains('expanded')){setFullscreen(false);byId('fullscreen').focus();}});
