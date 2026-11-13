import React,{useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import '../../src/index.css';import '../../src/App.css';import '../../src/crm/crm-app.css';import '../../src/crm/crm-live.css';import '../../src/crm/crm-report-table.css';
import {CRMAdsLedger} from '../../src/crm/CRMAdsLedger';
import {context,makeReport,setTraceReport} from '../crm-statistics/fixture';
import './style.css';

const stages=[{name:'Đang lấy ưu tiên',priority:8,checked:86,caption:'8 nguồn ưu tiên còn đang lấy',time:'15:01'},
 {name:'Ưu tiên đã xong',priority:16,checked:94,caption:'Còn 32 nguồn chưa kiểm tra hôm nay',time:'15:03'},
 {name:'Phát sinh trở lại',priority:17,checked:95,caption:'Nguồn 017 phát sinh lại · Đã chuyển sang ưu tiên',time:'15:04'},
 {name:'Chờ hạn mức',priority:17,checked:94,caption:'Nguồn 095 đang chờ · Các nguồn khác tiếp tục',time:'15:05'},
 {name:'Phát hiện chênh lệch',priority:17,checked:126,caption:'Đã lấy đủ · Còn chênh lệch cần kiểm tra',time:'15:18'},
 {name:'Đối chiếu đạt',priority:17,checked:126,caption:'Đã đối chiếu đủ 126 nguồn cấu hình',time:'15:20'}];
const fmt=(n:number)=>new Intl.NumberFormat('vi-VN').format(n)+' đ';
function Demo(){
 const [stage,S]=useState(1),[paused,P]=useState(false),[month,M]=useState('2026-10'),[employee,E]=useState(''),[search,Q]=useState(''),[notice,N]=useState(''),[filter,F]=useState('all'),[full,U]=useState(false);
 const [enabled,H]=useState(true),[times,T]=useState(['08:00','11:00','15:00','17:00','20:00']);
 const drawer=useRef<HTMLDialogElement>(null),returnFocus=useRef<HTMLElement|null>(null),surface=useRef<HTMLElement>(null);
 const step=stages[stage],checked=step.checked,done=stage===5,mismatch=stage===4;
 const report=useMemo(()=>{
   const r=makeReport(month,'edu',employee,'all','partial');
   // Synthetic incremental costs; all aggregates derived from exactly the displayed daily cells.
   const factor=stage===0?1:stage===1?1.01:1.02;
   for(const row of r.groups.employee_date) row.ad_cost=String(Math.round(Number(row.ad_cost)*factor));
   if(stage===5){const recovered=r.groups.employee_date.filter(d=>d.key==='edu/demo-0').at(-1);if(recovered)recovered.ad_cost=String(Number(recovered.ad_cost)+262500);}
   for(const person of r.groups.employee_uuid) person.ad_cost=String(r.groups.employee_date.filter(d=>d.key===person.key).reduce((a,d)=>a+Number(d.ad_cost),0));
   for(const day of r.groups.date) day.ad_cost=String(r.groups.employee_date.filter(d=>d.date===day.key).reduce((a,d)=>a+Number(d.ad_cost),0));
   r.metrics.ad_cost=String(r.groups.employee_date.reduce((a,d)=>a+Number(d.ad_cost),0));r.metrics.ratio_applicable=false;
   for(const rows of Object.values(r.groups)) for(const row of rows) row.ratio_applicable=false;
   r.definitions='MOCKUP · Số tiền minh họa, không phải CPQC thực tế. Phiên mô phỏng ngày 31/10, độc lập bộ lọc bảng.';
   return r;
 },[month,employee,stage]);setTraceReport(report);
 const total=Number(report.metrics.ad_cost),unallocated=0,excluded=total?52500:0,gap=mismatch&&(!employee||employee==='demo-0')?262500:0;
 const refs=Array.from({length:126},(_,i)=>{const id=i+1;const priority=id<17||(id===17&&stage>=2);const fresh=stage===0?(id<=8||(id>=17&&id<=94)):id<=checked;return {id,priority,fresh,state:id===95&&stage===3?'Chờ đến 15:08':fresh?'Đã cập nhật':'Bản cũ'};}).filter(r=>filter==='all'||filter==='old'&&!r.fresh||filter==='priority'&&r.priority||filter==='wait'&&r.state.startsWith('Chờ'));
 function open(){returnFocus.current=document.activeElement as HTMLElement;drawer.current?.showModal()}
 function close(){drawer.current?.close();returnFocus.current?.focus()}
 function reset(){S(0);P(false);N('Đã bắt đầu lượt mô phỏng. Bấm “Bước tiếp” để xem tiến trình.');open()}
 const ledger=<CRMAdsLedger report={report} context={context} from={month+'-01'} to={month+'-'+new Date(Number(month.slice(0,4)),Number(month.slice(5)),0).getDate()} sample={true} onEmployee={()=>{}} density="compact"/>;
 if(new URLSearchParams(location.search).has('baseline'))return <div className="crm-app"><div className="cp-baseline crm-sales-grouped">{ledger}</div></div>;
 return <div className="crm-app cp-demo">
 <aside className="cp-simulator" aria-label="Điều khiển mockup"><strong>MOCKUP · DỮ LIỆU MINH HỌA</strong><div><label>Tình huống <select value={stage} onChange={e=>{S(Number(e.target.value));P(false)}}>{stages.map((s,i)=><option key={s.name} value={i}>{s.name}</option>)}</select></label><button disabled={paused||done} onClick={()=>S(s=>Math.min(5,s+1))}>Bước tiếp</button></div></aside>
 <main ref={surface} className={full?'cp-main cp-expanded':'cp-main'}><header className="cp-heading"><div><h1>Thống kê</h1><span>CPQC Facebook</span></div><button onClick={()=>U(!full)}>{full?'Thu gọn':'Toàn màn hình'}</button></header>
 <div className="cp-toolbar"><label>Tháng<input type="month" value={month} onChange={e=>{if(e.target.value)M(e.target.value)}}/></label><label>Team<select aria-label="Team"><option>EDU</option></select></label><label>Nhân sự<input placeholder="Tìm tên hoặc mã…" value={search} onChange={e=>Q(e.target.value)}/></label><label className="cp-person"><span className="sr-only">Chọn nhân sự</span><select aria-label="Chọn nhân sự" value={employee} onChange={e=>E(e.target.value)}><option value="">Tất cả nhân sự</option>{context.employees.filter(e=>e.team_uuid==='edu'&&`${e.name} ${e.code}`.toLowerCase().includes(search.toLowerCase())).map(e=><option key={e.uuid} value={e.uuid}>{e.name}</option>)}</select></label><div className="cp-actions"><button onClick={()=>N('Đã đọc lại bản đang hiển thị · Không lấy nguồn mới (mô phỏng).')}>Làm mới</button><button className="cp-primary" onClick={reset}>Lấy dữ liệu mới</button></div></div>
 <div className="cp-status" aria-live="polite"><div><strong>{paused?'Đã tạm dừng':'Lượt 15:00'} · Ưu tiên {step.priority}/{stage>=2?17:16}</strong><span>{step.caption}</span><small>{done?'Phạm vi đã đối chiếu: hôm nay và hôm qua · Mô phỏng':'Đang hiển thị số mới + bản cũ · Chưa đối chiếu đầy đủ'}</small></div><button onClick={open}>Chi tiết đồng bộ</button></div>
 {notice&&<p className="cp-notice" role="status">{notice}</p>}
 <div className="cp-table crm-sales-grouped">{ledger}</div></main>
 <dialog ref={drawer} className="cp-drawer" aria-labelledby="sync-title" onCancel={()=>returnFocus.current?.focus()}>
 <header><div><h2 id="sync-title">Đồng bộ CPQC</h2><span>EDU · 31/10 · Mô phỏng</span></div><button onClick={close} aria-label="Đóng chi tiết">Đóng</button></header>
 <div className="cp-drawer-body">
 <section className="cp-simple-status" aria-live="polite"><div><strong>{done?'Đã đối chiếu':mismatch?'Cần kiểm tra':paused?'Đã tạm dừng':'Đang cập nhật'}</strong><span>Lượt 15:00</span></div><p>{checked}/126 nguồn đã kiểm tra</p><progress max={126} value={checked} aria-label="Số nguồn đã kiểm tra"/><small>{done?'Đủ nguồn cấu hình':mismatch?`Lệch ${fmt(gap)} · Nguồn 017`:stage===3?'Nguồn 095 chờ hạn mức; phần còn lại tiếp tục.':`Ưu tiên ${step.priority}/${stage>=2?17:16} · Còn ${126-checked} nguồn dùng bản cũ`}</small></section>
 <div className="cp-drawer-actions">{!done&&!mismatch&&<button onClick={()=>P(!paused)}>{paused?'Tiếp tục':'Tạm dừng'}</button>}{mismatch&&<button className="cp-primary" onClick={()=>{S(5);N('Đã lấy lại nguồn trong mockup.')}}>Lấy lại nguồn lệch</button>}</div>
 <details className="cp-source-details"><summary>Nguồn dữ liệu <span>{checked}/126</span></summary> <label className="cp-source-filter">Nguồn<select value={filter} onChange={e=>F(e.target.value)}><option value="all">Tất cả (126)</option><option value="priority">Ưu tiên</option><option value="old">Đang dùng bản cũ</option><option value="wait">Đang chờ</option></select></label>
 <div className="cp-sources" tabIndex={0} role="region" aria-label="Danh sách nguồn"><table><thead><tr><th>Nguồn</th><th>Dữ liệu đến</th><th>Lấy lúc</th><th>Trạng thái</th></tr></thead><tbody>{refs.map(r=><tr key={r.id}><th>Nguồn {String(r.id).padStart(3,'0')}<small>{r.priority?'Ưu tiên':'Luân phiên'}</small></th><td>{r.fresh?'31/10':'30/10'}</td><td>{r.fresh?step.time:'08:07'}</td><td>{r.state}</td></tr>)}</tbody></table>{!refs.length&&<p>Không có nguồn trong nhóm này.</p>}</div>
 </details><details><summary>Đối chiếu tiền <span>{done?'Đạt':mismatch?'Cần kiểm tra':'Chưa đủ'}</span></summary><p className="cp-muted">Theo bộ lọc bảng · VND · Minh họa</p><button onClick={()=>{S(4);P(false)}}>Đối chiếu toàn bộ</button><dl className="cp-money">{[['Nguồn sau quy đổi',total+gap+excluded],['Tổng Thống kê',total],['Đã phân bổ',total-unallocated],['Chưa phân bổ',unallocated],['Loại theo quy tắc',excluded],['Chênh lệch',gap]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{fmt(Number(v))}</dd></div>)}</dl>{mismatch?<div className="cp-discrepancy"><strong>Nguồn 017 · 31/10 · {fmt(gap)}</strong><p>Campaign mới đã có ở nguồn, chưa vào bản báo cáo mô phỏng.</p><button onClick={()=>{S(5);N('Mô phỏng: lấy lại Nguồn 017, đối chiếu đạt. Không sửa dữ liệu thật.')}}>Mô phỏng lấy lại nguồn này</button></div>:<p>{done?'Thống kê khớp Ads cùng phiên bản mô phỏng.':'Chênh lệch 0 ở phần đã có chưa chứng minh đủ tất cả nguồn.'}</p>}</details>
 <details><summary>Thời gian các lượt</summary><p className="cp-muted">Số minh họa, không phải kết quả đo thật.</p><table className="cp-timings"><thead><tr><th>Giai đoạn</th><th>Thời gian</th></tr></thead><tbody>{[['Đến khi ưu tiên công bố','3 phút'],['Chờ hàng đợi','1 phút'],['Lấy nguồn','12 phút'],['Chờ hạn mức / retry','6 phút'],['Công bố','1 phút'],['Tổng lượt đối chiếu','20 phút']].map(([a,b])=><tr key={a}><td>{a}</td><td>{b}</td></tr>)}</tbody></table><p>Đo thật sau triển khai: 3 ngày / 15 mốc; tách lượt lỗi và máy tắt.</p></details>
 <details><summary>Lịch chạy <span>08 · 11 · 15 · 17 · 20h</span></summary><label className="cp-enable"><input type="checkbox" checked={enabled} onChange={e=>H(e.target.checked)}/>Bật tự động · Giờ Việt Nam</label><div className="cp-time-inputs">{times.map((t,i)=><label key={i}>Mốc {i+1}<input type="time" value={t} onChange={e=>T(a=>a.map((v,j)=>j===i?e.target.value:v))}/></label>)}</div><p>08:00 / 20:00: hôm nay + hôm qua. Các mốc còn lại: hôm nay.</p><button onClick={()=>N('Đã lưu lịch trong mockup. Lịch thật không thay đổi.')}>Lưu mô phỏng</button></details>
 </div><footer>MOCKUP · Không gọi Facebook · Không lưu vào ERP</footer></dialog></div>;
}
createRoot(document.getElementById('root')!).render(<Demo/>);
