import { useCallback, useEffect, useRef, useState } from "react";
import { request } from "../api";
import type { Page, Session } from "../types";
import { EmployeeRecognition } from "./EmployeeRecognition";
import { AppIcon } from "../components/AppIcon";
import { MonthlyMilestones } from './MonthlyMilestones';
import { cx, field } from "../ui/tw";
import { Avatar, Badge, Button, control, EmptyState, Notice, SearchField, Select, Skeleton, surface } from "../ui/kit";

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
const statusTone: Record<string, string> = { draft: 'probation', finalized: 'official', acknowledged: 'paused', none: 'neutral' };
const initialsOf = (name: string) => (name || '?').split(' ').filter(Boolean).map(part => part[0]).join('').slice(-2).toUpperCase();
const disclosure = 'group border-b border-line py-3 text-[13px]';
const summary = 'flex cursor-pointer list-none items-center gap-2 font-medium text-ink select-none hover:text-primary [&::-webkit-details-marker]:hidden';
const chevron = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="text-ink-3 transition-transform group-open:rotate-90"><path d="m9 6 6 6-6 6"/></svg>;

// Local Tailwind kit pass: same reviews API, permissions, unsaved-change guard and keyboard tabs. The classes
// performance-person, performance-directory, performance-panel (with its header), performance-identity,
// performance-scoreline and review-revision stay for the e2e suites.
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
  const shownScore = selected ? (selected.status==='draft' ? score==='—'?'—':displayNumber(score) : selected.total_score===null?'—':displayNumber(selected.total_score)) : '—';
  const scoreShare = selected ? Number(selected.status==='draft' ? (score==='—' ? 0 : score) : (selected.total_score ?? 0)) : 0;
  const heading = canManage ? 'Đánh giá nhân sự' : company ? 'Kết quả đánh giá' : 'Đánh giá của tôi';
  const viewButton = (on: boolean) => cx('inline-flex h-full cursor-pointer items-center gap-1.5 rounded-md! px-3 text-[13px] font-medium whitespace-nowrap transition-colors', on ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-2 hover:text-ink');
  const tabButton = 'relative -mb-px inline-flex h-11 cursor-pointer items-center border-b-2 border-transparent px-0.5 text-[13px] font-semibold text-ink-3 transition-colors hover:text-ink aria-selected:border-primary aria-selected:text-ink focus-visible:shadow-ring focus-visible:outline-none!';
  return <section className={`performance-desk grid min-w-0 content-start gap-4 ${!overview && selected ? 'has-review' : ''}`} aria-busy={busy || loading}>
    <div className={cx(surface, 'grid gap-3 p-4')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-0.5"><h2 className="text-[17px] font-semibold text-ink">{heading}</h2><p className="text-[13px] text-ink-3">{overview ? 'Kết quả KPI và mốc thưởng của tháng.' : 'Phiếu KPI theo tháng: chấm điểm, chốt và xác nhận.'}</p></div>
        <nav className="inline-flex h-9 items-center gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5" aria-label="Loại đánh giá"><button type="button" className={viewButton(overview)} aria-pressed={overview} onClick={()=>{if(mayLeaveDraft())setOverview(true)}}><AppIcon name="chart" size={15}/>Kết quả tháng</button><button type="button" className={viewButton(!overview)} aria-pressed={!overview} onClick={()=>setOverview(false)}><AppIcon name="goal" size={15}/>Phiếu đánh giá</button></nav>
      </div>
      <div className="performance-filters grid grid-cols-[minmax(180px,1.6fr)_repeat(3,minmax(140px,1fr))] gap-2 max-lg:grid-cols-2 max-sm:grid-cols-1">
        <SearchField aria-label="Tìm nhân sự" placeholder="Tên hoặc mã nhân sự" value={search} onChange={e=>setSearch(e.target.value)}/>
        <Select aria-label="Team" value={teamFilter} onChange={e=>setTeamFilter(e.target.value)} className="w-full"><option value="">Tất cả Team</option>{[...new Set(directory.map(({member})=>member.team_name))].map(t=><option key={t} value={t}>{t || 'Chưa có Team'}</option>)}</Select>
        <input aria-label="Tháng đánh giá" type="month" value={month} disabled={busy} onChange={e=>{if(e.target.value && mayLeaveDraft())setMonth(e.target.value)}} className={cx(control, 'tabular-nums')}/>
        {!overview&&<Select aria-label="Trạng thái" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} className="w-full"><option value="">Tất cả trạng thái</option><option value="none">Chưa tạo</option><option value="draft">Bản nháp</option><option value="finalized">Đã chốt</option><option value="acknowledged">Đã xác nhận</option></Select>}
      </div>
    </div>
    {overview?<MonthlyMilestones key={month} session={session} month={month} search={search} team={teamFilter}/>:<div className={cx('grid min-w-0 items-start gap-4', selected && 'grid-cols-[280px_minmax(0,1fr)] max-[1100px]:grid-cols-[220px_minmax(0,1fr)] max-[900px]:grid-cols-1')}>
    <div ref={directoryElement} tabIndex={-1} className={cx('performance-directory grid min-w-0 gap-3 focus:outline-none!', selected && 'max-[900px]:hidden')}>
      {loading ? <div className={cx(surface, 'grid gap-0 overflow-hidden')} role="status"><span className="sr-only">Đang tải…</span>{[0,1,2,3,4].map(k=><span key={k} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0"><Skeleton className="size-8 rounded-full"/><span className="grid flex-1 gap-1.5"><Skeleton className="h-3 w-2/3"/><Skeleton className="h-2.5 w-1/3"/></span><Skeleton className="h-5 w-10"/></span>)}</div> : <div className={cx(surface, 'performance-people grid content-start overflow-hidden', !selected && 'sm:grid-cols-2 xl:grid-cols-3')}>{visible.map(({member:m,review:r})=>{
        const picked = selected?.employee===m.uuid;
        const status = r ? r.status : 'none';
        return <button key={m.uuid} type="button" data-employee={m.uuid} className={cx('performance-person flex min-h-[62px] w-full cursor-pointer items-center justify-between gap-3 border-b border-line px-4 py-2.5 text-left transition-colors focus-visible:shadow-[inset_0_0_0_2px_var(--color-primary)] focus-visible:outline-none! disabled:cursor-not-allowed disabled:opacity-60', !selected && 'sm:border-r', picked ? 'is-selected bg-primary-transparent' : 'hover:bg-surface-2')} disabled={busy} aria-pressed={picked} aria-label={`${r?.can_edit || (!r && canManage) ? 'Đánh giá' : 'Xem'} ${m.display_name}`} onClick={()=>{if(r){if(selected?.employee!==m.uuid&&mayLeaveDraft())choose(r)}else chooseMember(m)}}>
          <span className="flex min-w-0 items-center gap-2.5"><Avatar name={initialsOf(m.display_name||m.employee_code)} seed={m.employee_code} size={32}/><span className="grid min-w-0"><strong className="truncate text-[13px] font-semibold text-ink">{m.display_name||m.employee_code}</strong><small className="truncate font-mono text-[11px] text-ink-3">{m.employee_code}</small></span></span>
          <span className="grid shrink-0 justify-items-end gap-1"><Badge tone={statusTone[status] ?? 'neutral'} className="h-5! px-1.5! text-[11px]!">{r ? r.status==='draft'?'Nháp':r.status_label : 'Chưa tạo'}</Badge><b className="text-[13px] font-semibold text-ink tabular-nums">{r?.total_score ? displayNumber(r.total_score) : '—'}</b></span>
        </button>})}{!visible.length&&<div className="col-span-full"><EmptyState icon="people" title="Không có nhân sự." description="Thử đổi từ khóa, Team, tháng hoặc trạng thái."/></div>}</div>}
      {!selected && !canManage && !company && session.employee_uuid && session.capabilities?.includes('rewards_domain.view_rewards') && <EmployeeRecognition employee={session.employee_uuid} month={month} canCreate={false}/>}
      {!selected&&error&&<Notice>{error}</Notice>}
    </div>
    {selected && <section className={cx('performance-panel min-w-0 animate-pop-in self-start overflow-hidden', surface)} aria-label="Chi tiết đánh giá" onKeyDown={e=>{if(e.key==='Escape')closePanel()}}>
      <header className="performance-identity flex items-center gap-3 border-b border-line px-5 py-4 max-sm:px-4">
        <Avatar name={initialsOf(selected.employee_name)} seed={selected.employee_code} size={40}/>
        <div className="min-w-0 flex-1"><h3 className="text-lg leading-tight font-semibold break-words text-ink">{selected.employee_name}</h3><p className="mt-0.5 text-xs text-ink-3">{selected.employee_code} · {selected.team_name}</p></div>
        <Badge tone={selected.uuid ? statusTone[selected.status] ?? 'neutral' : 'neutral'} className={`performance-status ${selected.status}`}>{selected.uuid ? selected.status==='draft'?'Nháp':selected.status_label : 'Chưa lưu'}</Badge>
        <Button ref={closeButton} size="sm" variant="ghost" icon="close" aria-label="Đóng phiếu đánh giá" disabled={busy} onClick={closePanel}>Đóng</Button>
      </header>
      <div className="flex gap-6 border-b border-line px-5 max-sm:gap-5 max-sm:px-4" role="tablist" aria-label="Nội dung phiếu">{tabs.map((item,index)=><button key={item.id} type="button" id={`performance-tab-${item.id}`} role="tab" className={tabButton} aria-selected={tab===item.id} aria-controls={`performance-content-${item.id}`} tabIndex={tab===item.id?0:-1} onClick={()=>setTab(item.id)} onKeyDown={e=>{const next=e.key==='ArrowRight'?(index+1)%tabs.length:e.key==='ArrowLeft'?(index+tabs.length-1)%tabs.length:e.key==='Home'?0:e.key==='End'?tabs.length-1:null;if(next!==null){e.preventDefault();setTab(tabs[next].id);document.getElementById(`performance-tab-${tabs[next].id}`)?.focus()}}}>{item.label}</button>)}</div>
      <div className="performance-scoreline flex items-center gap-4 bg-surface-2 px-5 py-3 text-[13px] text-ink-2 max-sm:px-4"><span className="whitespace-nowrap">{selected.status==='draft'?'KPI tạm tính':'KPI'} <strong className="ml-1 text-xl font-semibold text-ink tabular-nums">{shownScore}</strong><span className="performance-score-max text-xs text-ink-3"> / 100</span></span><span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line" aria-hidden="true"><span className="block h-full rounded-full bg-primary transition-[width] duration-500" style={{width:`${Math.max(0,Math.min(100,scoreShare))}%`}}/></span></div>
      {error&&<div className="px-5 pt-3 max-sm:px-4"><Notice>{error}</Notice></div>}
      <section id="performance-content-kpi" role="tabpanel" aria-labelledby="performance-tab-kpi" hidden={tab!=='kpi'} className="px-5 pt-3 pb-5 max-sm:px-4">
        {(selected.uuid || canManage) ? <>
          <div className="mb-2 flex items-center justify-between"><h4 className="text-[13.5px] font-semibold text-ink">KPI</h4>{selected.can_edit&&<Button size="sm" variant={editing?'secondary':'ghost'} icon={editing?'check':'edit'} disabled={busy} aria-pressed={editing} onClick={()=>setEditing(!editing)}>{editing?'Xong':'Sửa'}</Button>}</div>
          {notice&&<div className="mb-2"><Notice tone="info">{notice}</Notice></div>}
          <div className="overflow-x-auto rounded-ctl border border-line"><table className="performance-kpis w-full table-fixed border-separate border-spacing-0 text-[13px] tabular-nums"><thead><tr><th scope="col" className="border-b border-line bg-surface-2 px-3 py-2 text-left text-xs font-medium text-ink-3">Chỉ tiêu</th><th scope="col" className="w-[84px] border-b border-line bg-surface-2 px-2 py-2 text-right text-xs font-medium text-ink-3 max-sm:w-14">Trọng số</th><th scope="col" className="w-[84px] border-b border-line bg-surface-2 px-2 py-2 text-right text-xs font-medium text-ink-3 max-sm:w-14">Đạt</th><th scope="col" className="w-16 border-b border-line bg-surface-2 px-2 py-2 text-right text-xs font-medium text-ink-3 max-sm:w-12">Điểm</th><th scope="col" className="w-11 border-b border-line bg-surface-2 px-1 py-2"><span className="sr-only">Chi tiết</span></th></tr></thead><tbody>{kpis.map((k,i)=><KpiRows key={i} kpi={k} index={i} editing={editing&&selected.can_edit} busy={busy} expanded={expanded.includes(i)} onExpand={()=>setExpanded(expanded.includes(i)?expanded.filter(n=>n!==i):[...expanded,i])} onChange={(field,value)=>updateKPI(i,field,value)} onDelete={()=>{setKpis(kpis.filter((_,n)=>n!==i));setExpanded([])}}/>)}</tbody></table></div>
          {editing&&selected.can_edit&&<div className="mt-2 flex flex-wrap justify-between gap-2"><Button size="sm" variant="ghost" icon="plus" disabled={busy} onClick={()=>setKpis([...kpis,{...blankKPI(),weight:'0'}])}>Thêm KPI</Button><Button size="sm" variant="ghost" icon="archive" disabled={busy} onClick={()=>void copyPrevious()}>Sao chép tháng trước</Button></div>}
          {Math.abs(weight-100)>0.001&&<p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-warning tabular-nums" role="status"><span className="size-1.5 rounded-full bg-warning"/>Trọng số {displayNumber(weight)}% / 100%</p>}
        </> : <EmptyState icon="goal" title="Chưa có KPI trong tháng."/>}
      </section>
      <section id="performance-content-adjustments" role="tabpanel" aria-labelledby="performance-tab-adjustments" hidden={tab!=='adjustments'} className="px-5 pt-3 pb-5 max-sm:px-4">
        <div className="flex items-center justify-between gap-3 border-b border-line py-3"><h4 className="text-[13.5px] font-semibold text-ink">Thưởng / Phạt điểm</h4><Badge>Chưa cấu hình</Badge></div>
        <div className="flex items-center justify-between gap-3 border-b border-line py-3"><h4 className="text-[13.5px] font-semibold text-ink">Tiền</h4><Badge>Chưa cấu hình</Badge></div>
        {session.capabilities?.includes('rewards_domain.view_rewards')&&<EmployeeRecognition key={selected.employee+selected.month} employee={selected.employee} month={selected.month} canCreate={selected.employee!==session.employee_uuid&&!!session.capabilities?.includes('rewards_domain.recognize_scoped')}/>}
      </section>
      <section id="performance-content-summary" role="tabpanel" aria-labelledby="performance-tab-summary" hidden={tab!=='summary'} className="px-5 pt-3 pb-5 max-sm:px-4">
        {(selected.uuid||canManage)&&<label className={cx(field.label, 'mb-3')}>Nhận xét<textarea className={cx(field.textarea, 'min-h-24 resize-y disabled:cursor-not-allowed')} aria-label="Nhận xét tổng kết" maxLength={5000} disabled={!selected.can_edit||busy} value={comment} onChange={e=>setComment(e.target.value)}/></label>}
        {selected.can_edit&&<details className={disclosure}><summary className={summary}>{chevron}Công việc ({tasks.length})</summary><div className="mt-2 grid gap-1 pl-5 text-ink-2">{tasks.length?tasks.map(t=><p key={t.uuid} className="tabular-nums">{t.title} · {t.progress}% · {new Date(t.due_at).toLocaleDateString('vi-VN')}</p>):<p className="text-ink-3">Chưa có công việc.</p>}</div></details>}
        <details className={disclosure}><summary className={summary}>{chevron}Lịch sử các tháng ({history.length})</summary><div className="mt-2 grid gap-1 pl-5 text-ink-2">{history.map(r=><p key={r.uuid} className="tabular-nums">Tháng {r.month} · {r.status_label} · {r.total_score??'—'} điểm</p>)}</div></details>
        {selected.can_acknowledge ? (
          <form className="mt-3 grid gap-3" onSubmit={(e) => { e.preventDefault(); command("acknowledge"); }}>
            <label className={field.label}>
              Phản hồi của tôi
              <textarea className={cx(field.textarea, 'resize-y')} maxLength={5000} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
            </label>
            <div><Button type="submit" variant="primary" icon="check" disabled={busy}>Xác nhận đã đọc</Button></div>
          </form>
        ) : (
          selected.employee_feedback && (
            <p className="preserve-lines mt-3 rounded-ctl bg-surface-2 px-3 py-2.5 text-[13px] whitespace-pre-line text-ink-2">
              Phản hồi: {selected.employee_feedback}
            </p>
          )
        )}
        {selected.can_reopen && (
          <form className="mt-3 grid gap-3 rounded-ctl border border-warning/25 bg-warning-transparent/40 p-3" onSubmit={(e) => { e.preventDefault(); command("reopen"); }}>
            <label className={field.label}>
              Lý do mở lại
              <textarea className={cx(field.textarea, 'resize-y')} required maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <div><Button type="submit" variant="secondary" disabled={busy || !reason.trim()}>Mở lại phiếu</Button></div>
          </form>
        )}
        {selected.revisions.length > 0 && (
          <details className={disclosure}>
            <summary className={summary}>{chevron}Lịch sử chốt và mở lại ({selected.revisions.length})</summary>
            <ol className="mt-3 grid gap-3 border-l border-line pl-4">
              {selected.revisions.map((rev) => (
                <li key={rev.uuid} className="relative"><span className={cx('absolute top-1.5 -left-[21px] size-2.5 rounded-full ring-4 ring-surface', rev.event === "finalized" ? 'bg-success' : 'bg-warning')} aria-hidden="true"/>
                  <article className="review-revision grid gap-1 text-ink-2">
                    <strong className="text-[13px] font-semibold text-ink">
                      {rev.event === "finalized" ? "Chốt đánh giá" : "Mở lại phiếu"}{" "}
                      · {new Date(rev.created_at).toLocaleString("vi-VN")}
                    </strong>
                    <p className="tabular-nums">Điểm: {rev.snapshot.total_score} · {rev.reason}</p>
                    <p>{rev.snapshot.leader_comment}</p>
                    {rev.snapshot.employee_feedback && <p>Phản hồi: {rev.snapshot.employee_feedback}</p>}
                    {rev.snapshot.kpis.map((k, i) => (
                      <p key={i} className="text-xs text-ink-3 tabular-nums">
                        {k.title} · Trọng số {k.weight}% · Hoàn thành{" "}
                        {k.completion}%
                      </p>
                    ))}
                  </article>
                </li>
              ))}
            </ol>
          </details>
        )}
      </section>
      {selected.can_edit&&<footer className="performance-save sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface/95 px-5 py-3 backdrop-blur max-sm:px-4">
        {!canFinalize&&<button type="button" className="mr-auto inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-warning hover:underline disabled:cursor-not-allowed disabled:opacity-50" disabled={busy} onClick={()=>{if(!complete||Math.abs(weight-100)>0.001||kpis.some(k=>!k.title.trim())){setTab('kpi');setEditing(true)}else{setTab('summary');requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('[aria-label="Nhận xét tổng kết"]')?.focus())}}}><span className="size-1.5 rounded-full bg-warning"/>{!complete||Math.abs(weight-100)>0.001||kpis.some(k=>!k.title.trim())?'Hoàn thiện KPI':'Thêm nhận xét'}</button>}
        <div className="flex gap-2"><Button aria-label="Lưu nháp đánh giá" disabled={busy} onClick={()=>void save(false)}>Lưu nháp</Button><Button variant="primary" icon="check" aria-label="Chốt đánh giá" disabled={busy||!canFinalize} onClick={()=>void save(true)}>Chốt</Button></div>
      </footer>}
    </section>}
    </div>}
  </section>;
}

function KpiRows({kpi:k,index:i,editing,busy,expanded,onExpand,onChange,onDelete}: {kpi:KPI;index:number;editing:boolean;busy:boolean;expanded:boolean;onExpand:()=>void;onChange:(field:keyof KPI,value:string|null)=>void;onDelete:()=>void}) {
  const fmt = (value:string) => Number(value).toLocaleString('vi-VN',{maximumFractionDigits:2});
  const hasCompletion = k.completion!==null&&k.completion!=='';
  const cell = 'border-b border-line px-2 py-1.5 text-right align-middle text-ink-2';
  const input = cx(control, 'h-8 px-2 text-[13px] max-sm:px-1');
  const number = cx(input, 'text-right tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none');
  return <>
    <tr className={cx('transition-colors', expanded ? 'bg-surface-2' : 'hover:bg-surface-2')}>
      <td className={cx(cell, 'px-3 text-left break-words text-ink')}>{editing?<input className={input} aria-label={`Tên KPI ${i+1}`} maxLength={180} disabled={busy} value={k.title} onChange={e=>onChange('title',e.target.value)}/>:k.title||<span className="text-ink-3">Chưa đặt tên</span>}</td>
      <td className={cell}>{editing?<input className={number} aria-label={`Trọng số KPI ${i+1}`} type="number" min="0" max="100" step="0.01" disabled={busy} value={k.weight} onChange={e=>onChange('weight',e.target.value)}/>:fmt(k.weight)+'%'}</td>
      <td className={cell}>{editing?<input className={number} aria-label={`Hoàn thành KPI ${i+1}`} type="number" min="0" max="100" step="0.01" disabled={busy} value={k.completion??''} onChange={e=>onChange('completion',e.target.value||null)}/>:hasCompletion?fmt(k.completion!)+'%':'—'}</td>
      <td className={cx(cell, 'font-semibold text-ink')}>{hasCompletion?fmt((Number(k.weight)*Number(k.completion)/100).toFixed(2)):'—'}</td>
      <td className={cx(cell, 'px-1 text-center')}><Button size="xs" square variant="ghost" icon={expanded?'close':'comment'} aria-label={`Chi tiết KPI ${i+1}`} aria-expanded={expanded} onClick={onExpand}/></td>
    </tr>
    {expanded&&<tr><td colSpan={5} className="border-b border-line bg-surface-2 px-3 py-3"><div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1"><label className={field.label}>Mô tả<textarea className={cx(field.textarea, 'min-h-16 resize-y')} disabled={!editing||busy} value={k.description} onChange={e=>onChange('description',e.target.value)}/></label><label className={field.label}>Nhận xét KPI<textarea className={cx(field.textarea, 'min-h-16 resize-y')} disabled={!editing||busy} value={k.comment} onChange={e=>onChange('comment',e.target.value)}/></label>{editing&&<div><Button size="sm" variant="danger-soft" icon="trash" disabled={busy} onClick={onDelete}>Xóa KPI {i+1}</Button></div>}</div></td></tr>}
  </>;
}
