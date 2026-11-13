// Synthetic prototype only: no credentials, storage, API calls or production imports.
const people=['LINHTX','TRUNGHM','LUYENEDU','DIEPEDU','TRUONGEDU','DATNT'];
const seeds=[
 ['LINHTX','VIT','Easy recipes','MR – EDU 101','USD',82.32],
 ['LINHTX','VIT','Fresh and fried rolls','MR – EDU 101','USD',14.87],
 ['LINHTX','TEST','Jewelry making','MR – EDU 84','USD',12.8],
 ['TRUNGHM','VIT','Start a frozen food business','MR – EDU 101','USD',94.2],
 ['TRUNGHM','TEST','Cooking recipes','MR – EDU 84','USD',9.65],
 ['LUYENEDU','VIT','Halo halo and dessert recipes','MR – EDU 101','USD',70.4],
 ['LUYENEDU','VIT','Fresh fruit tea','MR – EDU 12','VND',580000],
 ['DIEPEDU','VIT','First time jewelry making','MR – EDU 84','USD',58.9],
 ['DIEPEDU','TEST','Bracelets and earrings','MR – EDU 84','USD',0],
 ['TRUONGEDU','VIT','Green juice','MR – EDU 12','VND',720000],
 ['TRUONGEDU','TEST','50 cooking recipes','MR – EDU 12','VND',160000],
 ['DATNT','VIT','Repair refrigerators','MR – EDU 84','USD',38.25]
];
const data=seeds.map((s,i)=>({person:s[0],type:s[1],product:s[2],account:s[3],currency:s[4],id:`DEMO-${1001+i}`,name:`${s[0]} – ${s[1]} – ${s[2]}`,daily:[1,.92,1.12,.85,1.18,1.03,.9].map(n=>Math.round(s[5]*n*100))}));
const $=s=>document.querySelector(s);const fmt=n=>(n/100).toLocaleString('vi-VN',{minimumFractionDigits:2,maximumFractionDigits:2});
let selected='',isEmpty=false,busy=false;
function range(){return [Number($('#from').value.slice(-2)),Number($('#to').value.slice(-2))]}
function amount(r){const[a,b]=range();return r.daily.slice(a-1,b).reduce((x,y)=>x+y,0)}
function filtered(){return (isEmpty?[]:data).filter(r=>($('#role').value!=='staff'||r.person==='LINHTX')&&(!selected||r.person===selected)&&(!$('#account').value||r.account===$('#account').value)&&(!$('#currency').value||r.currency===$('#currency').value)&&(r.name+' '+r.id).toLowerCase().includes($('#search').value.trim().toLowerCase())).sort((a,b)=>$('#sort').value==='name'?a.name.localeCompare(b.name):a.currency.localeCompare(b.currency)||amount(b)-amount(a))}
function render(){
 const focusedPerson=document.activeElement?.dataset.person;
 const activeFilters=[$('#account').value,$('#currency').value].filter(Boolean);$('#filter-label').textContent=activeFilters.length?'Bộ lọc · '+activeFilters.join(' · '):'Bộ lọc';$('#filter-toggle').classList.toggle('filtered',!!activeFilters.length);
 $('#people').innerHTML=['',...people].map(p=>`<button class="person" data-person="${p}" aria-pressed="${selected===p}">${p||'Toàn Team'}<span>${isEmpty?0:data.filter(r=>!p||r.person===p).length}</span></button>`).join('');
 $('#scope').textContent=selected||'Toàn Team EDU';const rows=filtered();$('#count').textContent=`${rows.length} campaign · ${String(range()[0]).padStart(2,'0')}–${String(range()[1]).padStart(2,'0')}/10/2026`;
 const totals={};rows.forEach(r=>totals[r.currency]=(totals[r.currency]||0)+amount(r));
 $('#totals').innerHTML=Object.entries(totals).map(([cur,n])=>`<span class="total-value">${fmt(n)} <small>${cur}</small></span>`).join('')||(isEmpty?['USD','VND'].filter(c=>!$('#currency').value||$('#currency').value===c).map(c=>`<span class="total-value">0,00 <small>${c}</small></span>`).join(''):'<span class="muted">Không có kết quả theo bộ lọc</span>');
 $('#rows').innerHTML=rows.map(r=>`<tr><td><button class="campaign" data-id="${r.id}">${r.name}</button><span class="product">${r.type==='TEST'?'Test':'Ads'} · ${r.id}</span></td><td class="employee">${r.person}</td><td class="account">${r.account}</td><td class="money"><strong>${fmt(amount(r))}</strong><small>${r.currency}</small></td></tr>`).join('');
 $('#empty').hidden=!!rows.length;$('#empty h3').textContent=isEmpty?'Không có dòng chi phí trong kỳ':'Không có campaign phù hợp';$('#empty p').textContent=isEmpty?'Lần lấy mô phỏng hoàn tất. Chi phí nguồn bằng 0.':'Thử tìm tên khác hoặc bỏ bớt bộ lọc.';
 if(focusedPerson!==undefined)document.querySelector(`[data-person="${focusedPerson}"]`)?.focus({preventScroll:true});
}
function feedback(message,success=false){$('#feedback').hidden=false;$('#feedback').className='feedback'+(success?' success':'');$('#feedback').textContent=message}
function roleAccountOptions(){const own=$('#role').value==='staff';const names=[...new Set(data.filter(r=>!own||r.person==='LINHTX').map(r=>r.account))];$('#account').innerHTML='<option value="">Tất cả tài khoản</option>'+names.map(n=>`<option>${n}</option>`).join('');$('#connection-summary').textContent=`Nguồn mẫu: ${names.length} tài khoản quảng cáo`;$('.filter-scope').textContent=own?'Chỉ campaign của LINHTX':'Chỉ campaign thuộc Team EDU'}
$('#people').onclick=e=>{const b=e.target.closest('[data-person]');if(b&&!busy){selected=b.dataset.person;render()}};
$('#filter-toggle').onclick=()=>{const panel=$('#more-filters');panel.hidden=!panel.hidden;$('#filter-toggle').setAttribute('aria-expanded',String(!panel.hidden))};
$('#clear-extra').onclick=()=>{$('#account').value='';$('#currency').value='';$('#sort').value='desc';render()};
['search','account','currency','sort'].forEach(id=>$('#'+id).addEventListener(id==='search'?'input':'change',render));
['from','to'].forEach(id=>$('#'+id).addEventListener('change',()=>{const[a,b]=range();if(!a||!b||$('#from').value<'2026-10-01'||$('#to').value>'2026-10-07'||a>b){feedback('Mockup hỗ trợ 01–07/10/2026. Chọn ngày bắt đầu không sau ngày kết thúc.');$('#'+id).value=id==='from'?'2026-10-01':'2026-10-07'}else $('#feedback').hidden=true;render()}));
$('#reset').onclick=()=>{selected=$('#role').value==='staff'?'LINHTX':'';['search','account','currency'].forEach(id=>$('#'+id).value='');render()};
$('#refresh').onclick=()=>{if(busy)return;busy=true;$('#role').disabled=true;$('#refresh').disabled=true;$('#refresh').textContent='Đang lấy mới…';$('.ledger').classList.add('busy');$('.ledger').setAttribute('aria-busy','true');$('#feedback').hidden=true;setTimeout(()=>{busy=false;$('#role').disabled=false;$('#refresh').disabled=false;$('#refresh').textContent='Reset trạng thái';$('.ledger').classList.remove('busy');$('.ledger').removeAttribute('aria-busy');if($('#scenario').value==='error'){feedback('Chưa lấy được dữ liệu mới. Đang giữ bản mẫu trước đó; hãy bấm Reset trạng thái để thử lại.');return}isEmpty=$('#scenario').value==='empty';render();$('#freshness').textContent='Bản mẫu · Reset lúc '+new Date().toLocaleTimeString('vi-VN');feedback('Reset mô phỏng hoàn tất. Không gọi Facebook; không xóa lịch sử hoặc sửa quảng cáo.',true)},900)};
$('#rows').onclick=e=>{const b=e.target.closest('[data-id]');if(!b)return;const r=data.find(d=>d.id===b.dataset.id);const[a,z]=range();const days=r.daily.slice(a-1,z),max=Math.max(...days,1);$('#detail-body').innerHTML=`<h2 id="detail-title" class="detail-name">${r.name}</h2><p class="id">Mã campaign: ${r.id} · Dữ liệu minh họa</p><dl><dt>Nhân sự</dt><dd>${r.person} · Team EDU<small>Liên kết theo ID campaign</small></dd><dt>Sản phẩm</dt><dd>${r.product}</dd><dt>Phân loại</dt><dd>${r.type==='TEST'?'Test':'Ads'}</dd><dt>Tài khoản</dt><dd>${r.account}</dd><dt>Múi giờ</dt><dd>Asia/Manila · UTC+8</dd></dl><div class="detail-sum"><span>Đã chi tiêu · ${a}–${z}/10</span><strong>${fmt(amount(r))} <small>${r.currency}</small></strong></div><h3 class="daily-title">Chi phí từng ngày</h3>${days.map((n,i)=>`<div class="daily-row"><span>${String(a+i).padStart(2,'0')}/10</span><div class="bar"><i style="width:${n/max*100}%"></i></div><b>${fmt(n)}</b></div>`).join('')}<p class="detail-note">Đây là chi phí nguồn theo tiền tệ tài khoản. Chưa áp dụng tỷ giá hoặc điều chỉnh để tính CPQC trên bảng Thống kê.</p>`;$('#detail').showModal()};
$('#close').onclick=()=>$('#detail').close();$('#detail').onclick=e=>{if(e.target===$('#detail')&&e.clientX<$('#detail').getBoundingClientRect().left)$('#detail').close()};
function clearToken(){$('#token').value='';$('#token').type='password';$('#show-token').textContent='Hiện';$('#show-token').setAttribute('aria-pressed','false')}
$('#role').onchange=()=>{const role=$('#role').value;selected=role==='staff'?'LINHTX':'';$('#account').value='';$('#currency').value='';$('#search').value='';$('.people').hidden=role==='staff';$('#connection-toggle').hidden=role==='staff';$('#connection-panel').hidden=true;$('#connection-toggle').setAttribute('aria-expanded','false');$('#connection-toggle').textContent='Kết nối Facebook';$('#page-title').textContent=role==='staff'?'Campaign của tôi':'Campaign của Team';$('.persona').textContent=role==='staff'?'LINHTX · Team EDU':role==='ceo'?'CEO · Bản xem Team EDU':'Leader · Team EDU';$('#connection-result').hidden=true;clearToken();$('#feedback').hidden=true;render()};
$('#connection-toggle').onclick=()=>{const p=$('#connection-panel');p.hidden=!p.hidden;$('#connection-toggle').setAttribute('aria-expanded',String(!p.hidden));$('#connection-toggle').textContent=p.hidden?'Kết nối Facebook':'Đóng kết nối';if(p.hidden)clearToken()};
$('#show-token').onclick=()=>{const visible=$('#token').type==='password';$('#token').type=visible?'text':'password';$('#show-token').textContent=visible?'Ẩn':'Hiện';$('#show-token').setAttribute('aria-pressed',String(visible))};
$('#connection-form').onsubmit=e=>{e.preventDefault();const id=$('#account-id').value.trim().replace(/^act_/,'');const accounts={'900000000001':'MR – EDU 101','900000000002':'MR – EDU 84','900000000003':'MR – EDU 12'};const name=accounts[id];clearToken();$('#connection-result').hidden=false;if(!name){$('#connection-result').textContent='ID chưa có trong dữ liệu mẫu. Dùng 900000000001, 900000000002 hoặc 900000000003.';return}$('#connection-result').textContent='Kết nối mô phỏng: '+name+' · Token đã được xóa khỏi ô nhập. Bấm Reset trạng thái để thử lấy dữ liệu.';$('#connection-summary').textContent='Nguồn đang chọn: '+name+' · ID mẫu '+id;$('#account').value=name;render()};
$('#role').addEventListener('change',()=>{roleAccountOptions();render()});
render();
