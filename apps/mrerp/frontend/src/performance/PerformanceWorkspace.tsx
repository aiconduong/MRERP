import { useCallback, useEffect, useRef, useState } from "react";
import { request } from "../api";
import type { Page, Session } from "../types";
import "../hr-expansion.css";
import "./performance-drawer.css";
import { EmployeeRecognition } from "./EmployeeRecognition";
import { AppIcon } from "../components/AppIcon";
import { MonthlyMilestones } from './MonthlyMilestones';

type KPI = {
  title: string;
  description: string;
  weight: string;
  completion: string | null;
  comment: string;
};
type Review = {
  uuid: string;
  employee: string;
  employee_name: string;
  employee_code: string;
  team_name: string;
  leader_name: string;
  month: string;
  status: string;
  status_label: string;
  total_score: string | null;
  leader_comment: string;
  employee_feedback: string;
  version: number;
  kpis: KPI[];
  can_edit: boolean;
  can_reopen: boolean;
  can_acknowledge: boolean;
  revisions: Array<{
    uuid: string;
    event: string;
    reason: string;
    snapshot: {
      total_score: string | null;
      leader_comment: string;
      employee_feedback: string;
      kpis: KPI[];
    };
    created_at: string;
  }>;
};
type Member = {
  uuid: string;
  display_name: string;
  employee_code: string;
  team_name: string;
};
type ContextTask = {
  uuid: string;
  title: string;
  due_at: string;
  progress: number;
  status: string;
};
const blankKPI = (): KPI => ({
  title: "",
  description: "",
  weight: "100",
  completion: null,
  comment: "",
});
export function PerformanceWorkspace({ session }: { session: Session }) {
  const [month, setMonth] = useState(
    new Date().toLocaleDateString("sv-SE").slice(0, 7),
  );
  const [reviews, setReviews] = useState<Review[]>([]);
  const [overview, setOverview] = useState(true);
  const [members, setMembers] = useState<Member[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [expanded, setExpanded] = useState<number[]>([]);
  const [tab, setTab] = useState<'kpi' | 'adjustments' | 'summary'>('kpi');
  const [editing, setEditing] = useState(false);
  const [search, setSearch] = useState("");
  const [teamFilter, setTeamFilter] = useState("");
  const [selected, setSelected] = useState<Review | null>(null);
  const [kpis, setKpis] = useState<KPI[]>([]);
  const [comment, setComment] = useState("");
  const [feedback, setFeedback] = useState("");
  const [reason, setReason] = useState("");
  const [history, setHistory] = useState<Review[]>([]);
  const [notice, setNotice] = useState("");
  const [tasks, setTasks] = useState<ContextTask[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const canManage = session.capabilities?.includes(
    "performance_domain.manage_team_reviews",
  );
  const company = session.capabilities?.includes(
    "performance_domain.view_company_reviews",
  );
  const directoryElement = useRef<HTMLDivElement | null>(null);
  const closeButton = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { if (selected) closeButton.current?.focus(); }, [selected?.employee]);
  const loadSequence = useRef(0);
  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    try {
      let url: string | null = `/api/v1/performance/reviews/?month=${month}`;
      const rows: Review[] = [];
      while (url) {
        const u: URL = new URL(url, location.origin);
        const p: Page<Review> = await request<Page<Review>>(
          u.pathname + u.search,
        );
        rows.push(...p.results);
        url = p.next;
      }
      const options = await request<Member[]>(company && !canManage ? "/api/v1/rewards/audience-options/" : "/api/v1/performance/options/");
      if (sequence !== loadSequence.current) return;
      setReviews(rows);
      setMembers(options);

    } catch (e) {
      if (sequence === loadSequence.current) setError(e instanceof Error ? e.message : "Không tải được đánh giá.");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [month, company, canManage]);
  useEffect(() => {
    setSelected(null);
    setReviews([]);
    setMembers([]);
    void load();
    return () => { loadSequence.current += 1; };
  }, [load]);
  function choose(r: Review) {
    setExpanded([]);
    setTab('kpi');
    setEditing(r.can_edit && !r.uuid);
    setSelected(r);
    setKpis(r.kpis);
    setComment(r.leader_comment);
    setFeedback(r.employee_feedback);
    setReason("");
    setTasks([]);
    setError("");
    setNotice("");
  }
  const dirty = !!selected && ((selected.can_edit && (comment !== selected.leader_comment || JSON.stringify(kpis) !== JSON.stringify(selected.kpis))) || feedback !== selected.employee_feedback || !!reason.trim());
  function mayLeaveDraft() {
    return !dirty || window.confirm("Bạn có thay đổi chưa lưu. Bỏ thay đổi và chuyển sang lựa chọn khác?");
  }
  useEffect(() => {
    if (!dirty) return;
    const preventLoss = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", preventLoss);
    return () => window.removeEventListener("beforeunload", preventLoss);
  }, [dirty]);
  function chooseMember(member: Member) {
    if (selected?.employee === member.uuid || !mayLeaveDraft()) return;
    const existing = reviews.find(r => r.employee === member.uuid);
    if (existing) { choose(existing); return; }
    choose({ uuid: "", employee: member.uuid, employee_name: member.display_name,
      employee_code: member.employee_code, team_name: member.team_name,
      leader_name: session.display_name ?? "", month, status: "draft", status_label: "Chưa lưu",
      total_score: null, leader_comment: "", employee_feedback: "", version: 1,
      kpis: canManage ? [blankKPI()] : [], can_edit: !!canManage, can_reopen: false, can_acknowledge: false, revisions: [] });
  }
  useEffect(() => {
    let live = true;
    if (selected?.can_edit) {
      request<ContextTask[]>(
        `/api/v1/performance/context/?employee_uuid=${selected.employee}&month=${selected.month}`,
      )
        .then((rows) => {
          if (live) setTasks(rows);
        })
        .catch(() => {
          if (live)
            setError(
              "Không tải được Task tham khảo; dữ liệu KPI vẫn sử dụng được.",
            );
        });
    }
    return () => {
      live = false;
    };
  }, [selected?.uuid, selected?.employee, selected?.month, selected?.can_edit]);
  useEffect(()=>{
    let live=true;
    setHistory([]);
    if(selected?.uuid) (async()=>{
      let url:string|null=`/api/v1/performance/reviews/?employee_uuid=${selected.employee}`;
      const rows:Review[]=[];
      while(url){const u:URL=new URL(url,location.origin);const page:Page<Review>=await request<Page<Review>>(u.pathname+u.search);rows.push(...page.results);url=page.next}
      if(live)setHistory(rows);
    })().catch(()=>{if(live)setError('Không tải được lịch sử các tháng.')});
    return()=>{live=false};
  },[selected?.employee,selected?.uuid,selected?.version]);
  async function copyPrevious() {
    if(!selected || !selected.can_edit || !mayLeaveDraft())return;
    setBusy(true);setError('');
    try {
      const source=await request<{month:string;kpis:KPI[]}>(`/api/v1/performance/reviews/kpi-source/?employee_uuid=${selected.employee}&month=${month}`);
      if(!source.kpis.length){setNotice(`Tháng ${source.month} chưa có KPI để sao chép.`);return}
      setKpis(source.kpis);setComment('');setExpanded([]);setEditing(true);setNotice(`Đã sao chép KPI tháng ${source.month}. Chưa lưu.`);
    }catch(e){setError(e instanceof Error?e.message:'Không sao chép được KPI.')}finally{setBusy(false)}
  }
  async function run(action: () => Promise<Review>) {
    setBusy(true);
    setError("");
    try {
      const r = await action();
      await load();
      choose(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không lưu được phiếu.");
    } finally {
      setBusy(false);
    }
  }
  async function save(finalize = false) {
    if (!selected) return;
    await run(async () => {
      let current = selected;
      if (!current.uuid) {
        current = await request<Review>("/api/v1/performance/reviews/", {
          method: "POST", body: JSON.stringify({ employee_uuid: selected.employee, month }),
        });
        setSelected(current);
      }
      let r = await request<Review>(
        `/api/v1/performance/reviews/${current.uuid}/`,
        {
          method: "PATCH",
          body: JSON.stringify({
            version: current.version,
            leader_comment: comment,
            kpis,
          }),
        },
      );
      choose(r);
      if (finalize)
        r = await request<Review>(
          `/api/v1/performance/reviews/${r.uuid}/finalize/`,
          { method: "POST", body: JSON.stringify({ version: r.version }) },
        );
      return r;
    });
  }
  function command(name: "acknowledge" | "reopen") {
    if (!selected) return;
    void run(() =>
      request<Review>(`/api/v1/performance/reviews/${selected.uuid}/${name}/`, {
        method: "POST",
        body: JSON.stringify({
          version: selected.version,
          employee_feedback: feedback,
          reason,
        }),
      }),
    );
  }
  const weight = kpis.reduce((sum, k) => sum + Number(k.weight || 0), 0);
  const complete = kpis.length > 0 && kpis.every(k => k.completion !== null && k.completion !== '' && Number.isFinite(Number(k.completion)) && Number(k.completion) >= 0 && Number(k.completion) <= 100 && k.weight.trim() !== '' && Number.isFinite(Number(k.weight)) && Number(k.weight) >= 0 && Number(k.weight) <= 100);
  const score = complete ? kpis.reduce((sum, k) => sum + Number(k.weight) * Number(k.completion) / 100, 0).toFixed(2) : '—';
  const directory = canManage || company ? [...members.map(m => ({ member: m, review: reviews.find(r => r.employee === m.uuid) })), ...reviews.filter(r => !members.some(m => m.uuid === r.employee)).map(r => ({ member: { uuid: r.employee, display_name: r.employee_name, employee_code: r.employee_code, team_name: r.team_name }, review: r }))] : reviews.map(r => ({ member: { uuid: r.employee, display_name: r.employee_name, employee_code: r.employee_code, team_name: r.team_name }, review: r }));
  const visible = directory.filter(({member:m,review:r}) => (!teamFilter || m.team_name === teamFilter) && (!statusFilter || (r?.status ?? 'none') === statusFilter) && `${m.display_name} ${m.employee_code}`.toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi')));
  function updateKPI(i: number, field: keyof KPI, value: string | null) { setKpis(rows => rows.map((row, index) => index === i ? {...row, [field]:value} : row)); }
  function closePanel() { if (!busy && mayLeaveDraft()) { setSelected(null); requestAnimationFrame(() => { const button = Array.from(directoryElement.current?.querySelectorAll<HTMLButtonElement>('button[data-employee]') ?? []).find(node => node.dataset.employee === selected?.employee); (button ?? directoryElement.current)?.focus(); }); } }
  const tabs = [{id: 'kpi', label: 'KPI'}, {id: 'adjustments', label: 'Thưởng / Phạt'}, {id: 'summary', label: 'Tổng kết'}] as const;
  const canFinalize = complete && Math.abs(weight - 100) < 0.001 && !!comment.trim() && kpis.every(k => !!k.title.trim());
  const displayNumber = (value: string | number) => Number(value).toLocaleString('vi-VN', {maximumFractionDigits: 2});
  return <section className={`performance-desk ${!overview && selected ? 'has-review' : ''}`} aria-busy={busy || loading}>
    <header className="performance-heading"><h2>{canManage ? 'Đánh giá nhân sự' : company ? 'Kết quả đánh giá' : 'Đánh giá của tôi'}</h2>
      <div className="performance-filters">
        <input aria-label="Tìm nhân sự" type="search" placeholder="Tên hoặc mã nhân sự" value={search} onChange={e=>setSearch(e.target.value)}/>
        <select aria-label="Team" value={teamFilter} onChange={e=>setTeamFilter(e.target.value)}><option value="">Tất cả Team</option>{[...new Set(directory.map(({member})=>member.team_name))].map(t=><option key={t} value={t}>{t || 'Chưa có Team'}</option>)}</select>
        <input aria-label="Tháng đánh giá" type="month" value={month} disabled={busy} onChange={e=>{if(e.target.value && mayLeaveDraft())setMonth(e.target.value)}}/>
        {!overview&&<select aria-label="Trạng thái" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="">Tất cả trạng thái</option><option value="none">Chưa tạo</option><option value="draft">Bản nháp</option><option value="finalized">Đã chốt</option><option value="acknowledged">Đã xác nhận</option></select>}
      </div>
    </header>
    <nav className="performance-view-tabs" aria-label="Loại đánh giá"><button aria-pressed={overview} onClick={()=>{if(mayLeaveDraft())setOverview(true)}}>Kết quả tháng</button><button aria-pressed={!overview} onClick={()=>setOverview(false)}>Phiếu đánh giá</button></nav>
    {overview?<MonthlyMilestones key={month} session={session} month={month} search={search} team={teamFilter}/>:<>
    <div ref={directoryElement} tabIndex={-1} className="performance-directory">
      {loading ? <p role="status">Đang tải…</p> : <div className="performance-people">{visible.map(({member:m,review:r})=><button key={m.uuid} data-employee={m.uuid} className={`performance-person ${selected?.employee===m.uuid?'is-selected':''}`} disabled={busy} aria-pressed={selected?.employee===m.uuid} aria-label={`${r?.can_edit || (!r && canManage) ? 'Đánh giá' : 'Xem'} ${m.display_name}`} onClick={()=>{if(r){if(selected?.employee!==m.uuid&&mayLeaveDraft())choose(r)}else chooseMember(m)}}>
        <span><strong>{m.display_name||m.employee_code}</strong><small>{m.employee_code}</small></span><span className="performance-person-result"><small>{r ? r.status==='draft'?'Nháp':r.status_label : 'Chưa tạo'}</small><b>{r?.total_score ? displayNumber(r.total_score) : '—'}</b></span>
      </button>)}{!visible.length&&<p className="performance-note">Không có nhân sự.</p>}</div>}
      {!selected && !canManage && !company && session.employee_uuid && session.capabilities?.includes('rewards_domain.view_rewards') && <EmployeeRecognition employee={session.employee_uuid} month={month} canCreate={false}/>}
      {!selected&&error&&<p role="alert" className="alert alert--error">{error}</p>}
    </div>
    {selected && <section className="performance-panel" aria-label="Chi tiết đánh giá" onKeyDown={e=>{if(e.key==='Escape')closePanel()}}>
      <header className="performance-identity"><div><h3>{selected.employee_name}</h3><p>{selected.employee_code} · {selected.team_name}</p></div><span className={`performance-status ${selected.status}`}>{selected.uuid ? selected.status==='draft'?'Nháp':selected.status_label : 'Chưa lưu'}</span><button ref={closeButton} className="performance-text-button" aria-label="Đóng phiếu đánh giá" disabled={busy} onClick={closePanel}>Đóng</button></header>
      <div className="performance-tabs" role="tablist" aria-label="Nội dung phiếu">{tabs.map((item,index)=><button key={item.id} id={`performance-tab-${item.id}`} role="tab" aria-selected={tab===item.id} aria-controls={`performance-content-${item.id}`} tabIndex={tab===item.id?0:-1} onClick={()=>setTab(item.id)} onKeyDown={e=>{const next=e.key==='ArrowRight'?(index+1)%tabs.length:e.key==='ArrowLeft'?(index+tabs.length-1)%tabs.length:e.key==='Home'?0:e.key==='End'?tabs.length-1:null;if(next!==null){e.preventDefault();setTab(tabs[next].id);document.getElementById(`performance-tab-${tabs[next].id}`)?.focus()}}}>{item.label}</button>)}</div>
      <div className="performance-scoreline"><span>{selected.status==='draft'?'KPI tạm tính':'KPI'} <strong>{selected.status==='draft' ? score==='—'?'—':displayNumber(score) : selected.total_score===null?'—':displayNumber(selected.total_score)}</strong><span className="performance-score-max"> / 100</span></span></div>
      {error&&<p role="alert" className="alert alert--error">{error}</p>}
      <section id="performance-content-kpi" role="tabpanel" aria-labelledby="performance-tab-kpi" hidden={tab!=='kpi'}>
        {(selected.uuid || canManage) ? <>
          <div className="performance-section-heading"><h4>KPI</h4>{selected.can_edit&&<button className="performance-text-button" disabled={busy} aria-pressed={editing} onClick={()=>setEditing(!editing)}>{editing?'Xong':'Sửa'}</button>}</div>
          {notice&&<p role="status" className="performance-note">{notice}</p>}
          <table className="performance-kpis"><thead><tr><th>Chỉ tiêu</th><th>Trọng số</th><th>Đạt</th><th>Điểm</th><th><span className="performance-sr-only">Chi tiết</span></th></tr></thead><tbody>{kpis.map((k,i)=><KpiRows key={i} kpi={k} index={i} editing={editing&&selected.can_edit} busy={busy} expanded={expanded.includes(i)} onExpand={()=>setExpanded(expanded.includes(i)?expanded.filter(n=>n!==i):[...expanded,i])} onChange={(field,value)=>updateKPI(i,field,value)} onDelete={()=>{setKpis(kpis.filter((_,n)=>n!==i));setExpanded([])}}/>)}</tbody></table>
          {editing&&selected.can_edit&&<div className="performance-kpi-tools"><button className="performance-text-button" disabled={busy} onClick={()=>setKpis([...kpis,{...blankKPI(),weight:'0'}])}>+ Thêm KPI</button><button className="performance-text-button" disabled={busy} onClick={()=>void copyPrevious()}>Sao chép tháng trước</button></div>}
          {Math.abs(weight-100)>0.001&&<p className="performance-note" role="status">Trọng số {displayNumber(weight)}% / 100%</p>}

        </> : <p className="performance-note">Chưa có KPI trong tháng.</p>}
      </section>
      <section id="performance-content-adjustments" role="tabpanel" aria-labelledby="performance-tab-adjustments" hidden={tab!=='adjustments'}>
        <div className="performance-pending"><h4>Thưởng / Phạt điểm</h4><span>Chưa cấu hình</span></div>
        <div className="performance-pending"><h4>Tiền</h4><span>Chưa cấu hình</span></div>
        {session.capabilities?.includes('rewards_domain.view_rewards')&&<EmployeeRecognition key={selected.employee+selected.month} employee={selected.employee} month={selected.month} canCreate={selected.employee!==session.employee_uuid&&!!session.capabilities?.includes('rewards_domain.recognize_scoped')}/>}
      </section>
      <section id="performance-content-summary" role="tabpanel" aria-labelledby="performance-tab-summary" hidden={tab!=='summary'}>
        {(selected.uuid||canManage)&&<label className="performance-comment">Nhận xét<textarea aria-label="Nhận xét tổng kết" maxLength={5000} disabled={!selected.can_edit||busy} value={comment} onChange={e=>setComment(e.target.value)}/></label>}
          {selected.can_edit&&<details><summary>Công việc ({tasks.length})</summary>{tasks.length?tasks.map(t=><p key={t.uuid}>{t.title} · {t.progress}% · {new Date(t.due_at).toLocaleDateString('vi-VN')}</p>):<p>Chưa có công việc.</p>}</details>}
        <details><summary>Lịch sử các tháng ({history.length})</summary>{history.map(r=><p key={r.uuid}>Tháng {r.month} · {r.status_label} · {r.total_score??'—'} điểm</p>)}</details>
            {selected.can_acknowledge ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  command("acknowledge");
                }}
              >
                <label>
                  Phản hồi của tôi
                  <textarea
                    maxLength={5000}
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                  />
                </label>
                <button className="primary-button" disabled={busy}>
                  Xác nhận đã đọc
                </button>
              </form>
            ) : (
              selected.employee_feedback && (
                <p className="preserve-lines">
                  Phản hồi: {selected.employee_feedback}
                </p>
              )
            )}
            {selected.can_reopen && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  command("reopen");
                }}
              >
                <label>
                  Lý do mở lại
                  <textarea
                    required
                    maxLength={1000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <button
                  className="secondary-button"
                  disabled={busy || !reason.trim()}
                >
                  Mở lại phiếu
                </button>
              </form>
            )}
            {selected.revisions.length > 0 && (
              <details>
                <summary>
                  Lịch sử chốt và mở lại ({selected.revisions.length})
                </summary>
                {selected.revisions.map((rev) => (
                  <article className="review-revision" key={rev.uuid}>
                    <strong>
                      {rev.event === "finalized"
                        ? "Chốt đánh giá"
                        : "Mở lại phiếu"}{" "}
                      · {new Date(rev.created_at).toLocaleString("vi-VN")}
                    </strong>
                    <p>
                      Điểm: {rev.snapshot.total_score} · {rev.reason}
                    </p>
                    <p>{rev.snapshot.leader_comment}</p>
                    {rev.snapshot.employee_feedback && (
                      <p>Phản hồi: {rev.snapshot.employee_feedback}</p>
                    )}
                    {rev.snapshot.kpis.map((k, i) => (
                      <p key={i}>
                        {k.title} · Trọng số {k.weight}% · Hoàn thành{" "}
                        {k.completion}%
                      </p>
                    ))}
                  </article>
                ))}
              </details>
            )}

      </section>
      {selected.can_edit&&<footer className="performance-save">
        {!canFinalize&&<button className="performance-text-button performance-incomplete" disabled={busy} onClick={()=>{if(!complete||Math.abs(weight-100)>0.001||kpis.some(k=>!k.title.trim())){setTab('kpi');setEditing(true)}else{setTab('summary');requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('[aria-label="Nhận xét tổng kết"]')?.focus())}}}>{!complete||Math.abs(weight-100)>0.001||kpis.some(k=>!k.title.trim())?'Hoàn thiện KPI':'Thêm nhận xét'}</button>}
        <div><button className="secondary-button" aria-label="Lưu nháp đánh giá" disabled={busy} onClick={()=>void save(false)}>Lưu nháp</button><button className="primary-button" aria-label="Chốt đánh giá" disabled={busy||!canFinalize} onClick={()=>void save(true)}>Chốt</button></div>
      </footer>}
    </section>}
    </>}
  </section>;
}

function KpiRows({kpi:k,index:i,editing,busy,expanded,onExpand,onChange,onDelete}: {kpi:KPI;index:number;editing:boolean;busy:boolean;expanded:boolean;onExpand:()=>void;onChange:(field:keyof KPI,value:string|null)=>void;onDelete:()=>void}) {
  const fmt = (value:string) => Number(value).toLocaleString('vi-VN',{maximumFractionDigits:2});
  const hasCompletion = k.completion!==null&&k.completion!=='';
  return <>
    <tr>
      <td>{editing?<input aria-label={`Tên KPI ${i+1}`} maxLength={180} disabled={busy} value={k.title} onChange={e=>onChange('title',e.target.value)}/>:k.title||'Chưa đặt tên'}</td>
      <td>{editing?<input aria-label={`Trọng số KPI ${i+1}`} type="number" min="0" max="100" step="0.01" disabled={busy} value={k.weight} onChange={e=>onChange('weight',e.target.value)}/>:fmt(k.weight)+'%'}</td>
      <td>{editing?<input aria-label={`Hoàn thành KPI ${i+1}`} type="number" min="0" max="100" step="0.01" disabled={busy} value={k.completion??''} onChange={e=>onChange('completion',e.target.value||null)}/>:hasCompletion?fmt(k.completion!)+'%':'—'}</td>
      <td>{hasCompletion?fmt((Number(k.weight)*Number(k.completion)/100).toFixed(2)):'—'}</td>
      <td><button className="performance-detail-button" aria-label={`Chi tiết KPI ${i+1}`} aria-expanded={expanded} onClick={onExpand}><AppIcon name={expanded?'close':'comment'}/></button></td>
    </tr>
    {expanded&&<tr><td colSpan={5}><div className="performance-kpi-detail"><label>Mô tả<textarea disabled={!editing||busy} value={k.description} onChange={e=>onChange('description',e.target.value)}/></label><label>Nhận xét KPI<textarea disabled={!editing||busy} value={k.comment} onChange={e=>onChange('comment',e.target.value)}/></label>{editing&&<button className="performance-text-button" disabled={busy} onClick={onDelete}>Xóa KPI {i+1}</button>}</div></td></tr>}
  </>;
}
