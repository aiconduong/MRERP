const $=s=>document.querySelector(s);const fmt=n=>new Intl.NumberFormat('vi-VN',{maximumFractionDigits:2}).format(n);const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const names=['Nguyễn Minh Anh','Trần Quốc Bảo','Lê Thu Hà','Phạm Đức Long','Vũ Ngọc Mai','Đỗ Tuấn Kiệt'];
const initial={kpis:[{name:'Sản lượng nội dung',weight:40,value:90},{name:'Chất lượng nội dung',weight:35,value:80},{name:'Tiến độ bàn giao',weight:25,value:100}],adjustments:[{kind:'bonus',reason:'Hỗ trợ chiến dịch',value:3,on:true},{kind:'penalty',reason:'Sai quy trình',value:2,on:true},{kind:'cashBonus',reason:'Thưởng chiến dịch',value:500000,on:true},{kind:'cashPenalty',reason:'Phạt vi phạm',value:100000,on:true}],comment:''};
const records=names.map(()=>structuredClone(initial));let selected=0,layout='a',tab='kpi',editKpi=false,closed=false;
const score=()=>records[selected].kpis.reduce((s,k)=>s+k.weight*k.value/100,0);
const sum=kind=>records[selected].adjustments.filter(a=>a.kind===kind&&a.on).reduce((s,a)=>s+a.value,0);
const total=()=>score()+sum('bonus')-sum('penalty');
const weight=()=>records[selected].kpis.reduce((s,k)=>s+k.weight,0);
function toast(msg){$('#toast').textContent=msg;$('#toast').hidden=false;clearTimeout(window.toastTimer);window.toastTimer=setTimeout(()=>$('#toast').hidden=true,4000)}
function scoreHTML(){return `<span>KPI <strong>${fmt(score())}</strong></span><span class="positive">+${fmt(sum('bonus'))}</span><span class="negative">−${fmt(sum('penalty'))}</span><span class="result">Tổng <strong>${fmt(total())}</strong></span>`}
function renderPeople(){const q=$('#search').value.trim().toLowerCase();$('#people').innerHTML=names.map((name,i)=>`<button class="person ${i===selected&&!closed?'is-active':''}" data-person="${i}" ${!`${name} DEMO00${i+1}`.toLowerCase().includes(q)?'hidden':''}><span><strong>${name}</strong></span><span class="pill ${i>=4?'done':'draft'}">${i>=4?'Đã chốt':'Nháp'}</span><b>${i>=4?[92,87][i-4]:'—'}</b></button>`).join('');$('#empty').hidden=!![...document.querySelectorAll('.person')].find(x=>!x.hidden);}
function render(){
 $('#desk').className=`desk layout-${layout}${closed?' closed':''}`;document.querySelectorAll('[data-layout]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.layout===layout));
 // Move the same review surface into the selected list row for option B.
 $('#desk').append($('#review'));renderPeople();if(layout==='b'&&!closed){const row=document.querySelector(`[data-person="${selected}"]`);row.after($('#review'))}
 const r=records[selected];
 $('#review').innerHTML=`<header class="identity"><div><h2>${names[selected]}</h2><p>DEMO00${selected+1}</p></div><div><button class="text-button" id="close-review">Đóng</button></div></header>
 <nav class="tabs" aria-label="Nội dung phiếu"><button data-tab="kpi" class="${tab==='kpi'?'active':''}">KPI</button><button data-tab="adjustments" class="${tab==='adjustments'?'active':''}">Thưởng / Phạt</button><button data-tab="summary" class="${tab==='summary'?'active':''}">Tổng kết</button></nav>
 <div class="review-body"><div class="score-line">${scoreHTML()}</div>
 <section class="section kpi-section ${layout==='c'&&tab!=='kpi'?'tab-hidden':''}"><div class="section-head"><h3>KPI</h3><button class="text-button" id="edit-kpi">${editKpi?'Xong':'Sửa'}</button></div>
 <table class="kpis"><thead><tr><th>Chỉ tiêu</th><th>Trọng số</th><th>Đạt</th><th>Điểm</th></tr></thead><tbody>${r.kpis.map((k,i)=>`<tr><td>${esc(k.name)}</td><td>${editKpi?`<input type="number" min="0" max="100" step="1" value="${k.weight}" data-kpi="${i}" data-key="weight" aria-label="Trọng số KPI ${i+1}">`:fmt(k.weight)+'%'}</td><td>${editKpi?`<input type="number" min="0" max="100" step="1" value="${k.value}" data-kpi="${i}" data-key="value" aria-label="Hoàn thành KPI ${i+1}">`:fmt(k.value)+'%'}</td><td class="kpi-points" data-index="${i}">${fmt(k.weight*k.value/100)}</td></tr>`).join('')}</tbody></table><p id="weight" class="weight-error" ${weight()===100?'hidden':''}>Trọng số ${fmt(weight())}% / 100%</p></section>
 <section class="section point-section ${layout==='c'&&tab!=='adjustments'?'tab-hidden':''}"><div class="section-head"><h3>Thưởng / Phạt điểm</h3><button class="text-button" data-add="bonus">+ Thêm</button></div><div class="entries">${r.adjustments.map((a,i)=>['bonus','penalty'].includes(a.kind)?`<div class="entry"><label><input type="checkbox" data-adjust="${i}" ${a.on?'checked':''} aria-label="Tính điểm: ${esc(a.reason)}"><span>${esc(a.reason)}</span></label><strong class="${a.kind==='bonus'?'positive':'negative'}">${a.kind==='bonus'?'+':'−'}${fmt(a.value)}</strong><button class="remove" data-remove="${i}" aria-label="Bỏ ${esc(a.reason)}">×</button></div>`:'').join('')}</div></section>
 <details class="section money ${layout==='c'&&tab!=='adjustments'?'tab-hidden':''}" ${layout==='c'?'open':''}><summary><span>Tiền</span><span class="cash-totals"><b class="positive">+${fmt(sum('cashBonus'))}</b> <b class="negative">−${fmt(sum('cashPenalty'))}</b> đ</span></summary><div class="entries">${r.adjustments.filter(a=>a.kind.startsWith('cash')).map(a=>`<div class="entry"><span>${esc(a.reason)}</span><strong class="${a.kind==='cashBonus'?'positive':'negative'}">${fmt(a.value)} đ</strong></div>`).join('')}</div><div class="money-foot"><button class="text-button" data-add="cashBonus">+ Thêm</button></div></details>
 <section class="comment ${layout==='c'&&tab!=='summary'?'tab-hidden':''}"><details ${layout==='c'?'open':''}><summary>Nhận xét</summary><textarea aria-label="Nhận xét" id="comment" rows="2" placeholder="Nhập nhận xét…">${esc(r.comment)}</textarea></details></section></div>
 <footer class="review-footer"><div class="actions"><button class="secondary" id="save">Lưu nháp</button><button class="primary" id="preview" ${weight()!==100?'disabled':''}>Chốt</button></div></footer>`;
}
function refreshScore(){document.querySelector('.score-line').innerHTML=scoreHTML();document.querySelectorAll('.kpi-points').forEach(el=>{const k=records[selected].kpis[Number(el.dataset.index)];el.textContent=fmt(k.weight*k.value/100)});$('#weight').textContent=`Trọng số ${fmt(weight())}% / 100%`;$('#weight').hidden=weight()===100;$('#preview').disabled=weight()!==100;}
document.addEventListener('click',e=>{const b=e.target.closest('button,a');if(!b)return;
 if(b.dataset.layout){layout=b.dataset.layout;closed=false;tab='kpi';editKpi=false;history.replaceState(null,'',`?layout=${layout}`);render()}
 if(b.dataset.person){selected=Number(b.dataset.person);closed=false;editKpi=false;render()}
 if(b.dataset.tab){tab=b.dataset.tab;render()}
 if(b.id==='close-review'){closed=true;render()}
 if(b.id==='edit-kpi'){editKpi=!editKpi;render()}
 if(b.dataset.add){$('#adjust-form').reset();$('#adjust-form').elements.kind.value=b.dataset.add;$('#adjust').showModal()}
 if(b.dataset.remove){records[selected].adjustments.splice(Number(b.dataset.remove),1);render()}
 if(b.dataset.close)document.getElementById(b.dataset.close).close();
 if(['policy-link','policy-button'].includes(b.id)){e.preventDefault();$('#policy').showModal()}
 if(b.id==='save')toast('Đã lưu nháp mẫu.');
 if(b.id==='preview'){$('#confirm-body').innerHTML=`<h3>${names[selected]}</h3><p class="quiet">${esc($('#month').value)}</p><div class="score-line">${scoreHTML()}</div><p style="margin-top:16px">Thưởng: <b>${fmt(sum('cashBonus'))} đ</b><br>Phạt: <b>${fmt(sum('cashPenalty'))} đ</b></p><p>${esc(records[selected].comment)}</p>`;$('#confirm').showModal()}
});
document.addEventListener('input',e=>{if(e.target.id==='search'){render();return}if(e.target.id==='comment')records[selected].comment=e.target.value;if(e.target.dataset.kpi!==undefined){records[selected].kpis[Number(e.target.dataset.kpi)][e.target.dataset.key]=Math.min(100,Math.max(0,Number(e.target.value)||0));refreshScore()}});
document.addEventListener('change',e=>{if(e.target.dataset.adjust!==undefined){records[selected].adjustments[Number(e.target.dataset.adjust)].on=e.target.checked;refreshScore()}if(e.target.id==='month')render()});
$('#adjust-form').addEventListener('submit',e=>{e.preventDefault();const f=e.target.elements;records[selected].adjustments.push({kind:f.kind.value,reason:f.reason.value,value:Number(f.value.value),on:true});$('#adjust').close();render();toast('Đã thêm.')});
const desired=new URLSearchParams(location.search).get('layout');if(['a','b','c'].includes(desired))layout=desired;render();
