import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import './recruitment-tw.css'
import { HiringEditor } from './HiringEditor'
import { api, request } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { HiringRequest, JobOpening, RecruitmentApplication, Session } from '../types'
import { Avatar, Badge, Button, EmptyState, Notice, PageHeader, SearchField, Select, Skeleton, StatCard, control, surface } from '../ui/kit'
import { cx } from '../ui/tw'

type RecruitmentView = 'pipeline' | 'requests' | 'openings'
const stages: Array<{ key: RecruitmentApplication['stage']; label: string }> = [
  { key: 'new', label: 'Mới' }, { key: 'screening', label: 'Sàng lọc' }, { key: 'interview', label: 'Phỏng vấn' },
  { key: 'hired', label: 'Đã tuyển' }, { key: 'rejected', label: 'Từ chối' },
]
const nextStages: Record<RecruitmentApplication['stage'], RecruitmentApplication['stage'][]> = {
  new: ['screening', 'rejected'], screening: ['interview', 'rejected'], interview: ['hired', 'rejected'],
  hired: [], rejected: [],
}
const STAGE_TONE: Record<string, { dot: string; badge: string }> = {
  new: { dot: 'bg-info', badge: 'paused' }, screening: { dot: 'bg-warning', badge: 'probation' }, interview: { dot: 'bg-primary', badge: 'primary' },
  hired: { dot: 'bg-success', badge: 'official' }, rejected: { dot: 'bg-danger', badge: 'terminated' },
}
const REQUEST_TONE: Record<string, string> = { draft: 'neutral', pending: 'probation', approved: 'official', rejected: 'terminated' }
const OPENING_TONE: Record<string, string> = { open: 'official', closed: 'neutral', expired: 'terminated', internal: 'paused' }

function shortDate(value: string) { return new Intl.DateTimeFormat('vi-VN').format(new Date(value)) }
const initialsOf = (name: string) => name.split(' ').filter(Boolean).slice(-2).map(part => part[0]).join('').toUpperCase()
const label = 'grid min-w-0 content-start gap-1.5 text-[13px] font-medium text-ink'
const textarea = 'min-h-20 w-full rounded-ctl! border border-line-2! bg-surface px-3 py-2 text-sm text-ink shadow-xs outline-none! placeholder:text-ink-3 focus:border-primary! focus:shadow-ring resize-y'
const summary = 'flex cursor-pointer list-none items-center gap-1.5 py-1 text-[13px] font-medium text-ink-2 select-none hover:text-ink [&::-webkit-details-marker]:hidden'

function InspectorBlock({ title, children, as: Tag = 'section', onSubmit }: { title: string; children: ReactNode; as?: 'section' | 'form'; onSubmit?: (event: React.FormEvent) => void }) {
  return <Tag className="grid gap-3 border-t border-line px-5 py-4" onSubmit={onSubmit}>
    <h4 className="text-xs font-semibold tracking-wide text-ink-3 uppercase">{title}</h4>
    {children}
  </Tag>
}

export function RecruitmentWorkspace({ session }: { session: Session }) {
  const capabilities = useMemo(() => new Set(session.capabilities ?? []), [session.capabilities])
  const canCreateRequest = capabilities.has('recruitment_domain.create_hiring_request')
  const canApprove = capabilities.has('recruitment_domain.approve_hiring_request')
  const canManage = capabilities.has('recruitment_domain.manage_candidates')
  const [renewing, setRenewing] = useState<string | null>(null)
  const [renewDeadline, setRenewDeadline] = useState('')
  const [view, setView] = useState<RecruitmentView>('pipeline')
  const [showCandidateForm, setShowCandidateForm] = useState(false)
  const [mobileStage, setMobileStage] = useState<RecruitmentApplication['stage']>('new')
  const [requests, setRequests] = useState<HiringRequest[]>([])
  const [openings, setOpenings] = useState<JobOpening[]>([])
  const [applications, setApplications] = useState<RecruitmentApplication[]>([])
  const [teams, setTeams] = useState<Array<{ uuid: string; code: string; name: string }>>([])
  const [selected, setSelected] = useState<RecruitmentApplication | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<HiringRequest | null | undefined>(undefined)
  const [candidateForm, setCandidateForm] = useState({ opening_uuid: '', full_name: '', email: '', phone: '', source: '' })
  const [search, setSearch] = useState('')
  const [teamFilter, setTeamFilter] = useState('')
  const [stateFilter, setStateFilter] = useState('')
  const [openingFilter, setOpeningFilter] = useState('')
  const [interview, setInterview] = useState({interview_at:'',interviewer_name:'',recruiter_note:''})
  const [stageNote, setStageNote] = useState('')
  const [conversion, setConversion] = useState({ employee_code: '', create_account: false, username: '' })
  const [candidateFiles, setCandidateFiles] = useState<File[]>([])
  const [temporaryCredential, setTemporaryCredential] = useState<{ applicationUuid: string; password: string } | null>(null)
  const inspectorRef = useRef<HTMLElement | null>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const restoreFocusRef = useRef(false)
  const workspaceRef = useRef<HTMLElement | null>(null)
  const selectedUuid = selected?.uuid

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [requestPage, openingPage, applicationPage, options] = await Promise.all([
        api.recruitmentRequests(), api.recruitmentOpenings(), api.recruitmentApplications(), canCreateRequest ? api.recruitmentOptions() : Promise.resolve({ teams: [] }),
      ])
      setRequests(requestPage.results)
      setOpenings(openingPage.results)
      setApplications(applicationPage.results)
      setTeams(options.teams)
      setSelected((current) => current ? applicationPage.results.find((item) => item.uuid === current.uuid) ?? null : null)
      setCandidateForm((current) => ({ ...current, opening_uuid: current.opening_uuid || openingPage.results[0]?.uuid || '' }))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không tải được Tuyển dụng.')
    } finally {
      setLoading(false)
    }
  }, [canCreateRequest])

  useEffect(() => {
    const timeout = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timeout)
  }, [load])

  useEffect(() => {
    if (selectedUuid) inspectorRef.current?.focus()
    else if (restoreFocusRef.current) {
      restoreFocusRef.current = false
      const origin = returnFocusRef.current
      const fallback = Array.from(workspaceRef.current?.querySelectorAll<HTMLElement>('.pipeline-stage-picker select, .recruitment-board') ?? []).find(element => element.getClientRects().length)
      if (origin?.isConnected && origin.getClientRects().length) origin.focus()
      else fallback?.focus()
    }
  }, [selectedUuid])

  async function run(action: () => Promise<unknown>, fallback: string) {
    setBusy(true); setError('')
    try { await action(); await load() }
    catch (reason) { setError(reason instanceof Error ? reason.message : fallback) }
    finally { setBusy(false) }
  }

  async function createCandidate(event: React.FormEvent) {
    event.preventDefault()
    await run(async () => {
      await api.createRecruitmentApplication(candidateForm)
      setCandidateForm({ opening_uuid: openingFilter || openings[0]?.uuid || '', full_name: '', email: '', phone: '', source: '' }); setShowCandidateForm(false)
    }, 'Không thêm được ứng viên.')
  }

  async function transition(stage: RecruitmentApplication['stage']) {
    if (!selected) return
    if(interviewDirty()){setError('Lưu lịch/ghi chú trước khi chuyển pipeline.');return}
    await run(async () => { await api.transitionRecruitmentApplication(selected.uuid, stage, stageNote); setStageNote('') }, 'Không chuyển được pipeline.')
  }

  async function uploadCandidateFiles() {
    if (!selected || candidateFiles.length === 0) return
    await run(async () => { await api.uploadCandidateAttachments(selected.uuid, candidateFiles); setCandidateFiles([]) }, 'Không tải được file ứng viên.')
  }

  async function convert(event: React.FormEvent) {
    event.preventDefault()
    if (!selected) return
    const applicationUuid = selected.uuid
    await run(async () => {
      const result = await api.convertRecruitmentApplication(applicationUuid, conversion)
      setConversion({ employee_code: '', create_account: false, username: '' })
      setTemporaryCredential(result.temporary_password ? { applicationUuid, password: result.temporary_password } : null)
    }, 'Không chuyển được ứng viên thành nhân sự.')
  }

  function openCandidate(application: RecruitmentApplication) {
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if(selected && interviewDirty() && !window.confirm('Bỏ thay đổi lịch phỏng vấn/ghi chú chưa lưu?'))return;
    setInterview({interview_at:localDateTime(application.interview_at),interviewer_name:application.interviewer_name??'',recruiter_note:application.recruiter_note??''});
    setSelected(application)
    setStageNote('')
    setCandidateFiles([])
    setConversion({ employee_code: '', create_account: false, username: '' })
    setTemporaryCredential(null)
  }

  function interviewDirty() {return !!selected&&(interview.interview_at!==localDateTime(selected.interview_at)||interview.interviewer_name!==(selected.interviewer_name??'')||interview.recruiter_note!==(selected.recruiter_note??''))}
  function localDateTime(value?:string|null) {if(!value)return '';const d=new Date(value);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}T${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`}
  async function saveInterview(e:React.FormEvent) {e.preventDefault();if(!selected)return;await run(async()=>{const updated=await request<RecruitmentApplication>(`/api/v1/recruitment/applications/${selected.uuid}/interview/`,{method:'POST',body:JSON.stringify({...interview,interview_at:interview.interview_at?new Date(interview.interview_at).toISOString():null,version:selected.version})});setSelected(updated)},'Không lưu được lịch phỏng vấn/ghi chú.')}
  function closeCandidate() {
    if(interviewDirty()&&!window.confirm('Bỏ thay đổi lịch phỏng vấn/ghi chú chưa lưu?'))return;

    restoreFocusRef.current = true
    setSelected(null)
    setStageNote('')
    setCandidateFiles([])
    setConversion({ employee_code: '', create_account: false, username: '' })
    setTemporaryCredential(null)
  }

  const match=(text:string,team:string,state:string)=>text.toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi'))&&(!teamFilter||team===teamFilter)&&(!stateFilter||state===stateFilter);
  const visibleRequests=requests.filter(r=>match(r.title,r.team_name,r.status));
  const visibleOpenings=openings.filter(o=>match(o.title,o.team_name,openingState(o)));
  const visibleApplications=applications.filter(a=>match(`${a.candidate_name} ${a.opening_title} ${a.candidate_email??''} ${a.candidate_phone??''}`,a.team_name,stateFilter || 'active')&&(!openingFilter||a.opening===openingFilter)&&(stateFilter ? a.stage===stateFilter : !['hired','rejected'].includes(a.stage)));
  function openingState(o:JobOpening): 'open'|'closed'|'expired'|'internal' {return o.status==='closed'?'closed':o.hiring_request_deadline&&o.hiring_request_deadline<new Date().toLocaleDateString('sv-SE')?'expired':o.slug?'open':'internal'}
  const pending = requests.filter((item) => item.status === 'pending').length
  const boardStages = stateFilter ? stages.filter(stage => stage.key === stateFilter) : stages.slice(0, 3)
  const pickView = (next: RecruitmentView) => { setView(next); setStateFilter(''); setSearch('') }
  const teamNames = [...new Set([...requests.map(r=>r.team_name),...openings.map(o=>o.team_name)])]
  const active = applications.filter(a => !['hired', 'rejected'].includes(a.stage))
  const interviewing = applications.filter(a => a.stage === 'interview').length
  const hired = applications.filter(a => a.stage === 'hired').length
  const openCount = openings.filter(o => openingState(o) === 'open').length
  const mobileKey = boardStages.some(s=>s.key===mobileStage) ? mobileStage : boardStages[0]?.key

  return <section ref={workspaceRef} className="tw grid gap-5 pb-12" aria-busy={loading || busy}>
    <PageHeader title="Tuyển dụng" crumbs={['MRERP', 'Con người']}
      actions={<>
        {canCreateRequest && <Button icon="plus" onClick={() => {pickView('requests'); setEditing(null)}}>Tạo tin tuyển</Button>}
        {view === 'pipeline' && canManage && <Button variant="primary" icon="plus" aria-expanded={showCandidateForm} onClick={() => setShowCandidateForm(!showCandidateForm)}>Thêm ứng viên</Button>}
      </>}/>

    <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:gap-2.5">
      <StatCard icon="people" label="Đang xử lý" tone="primary" loading={loading} value={active.length} hint={`${applications.length} hồ sơ trong phạm vi`}/>
      <StatCard icon="comment" label="Phỏng vấn" tone="info" loading={loading} value={interviewing} share={active.length ? interviewing / active.length : 0} hint="Ứng viên ở vòng phỏng vấn"/>
      <StatCard icon="check" label="Trúng tuyển" tone="success" loading={loading} value={hired} hint="Đã chuyển hoặc chờ tạo nhân sự"/>
      <StatCard icon="recruitment" label="Tin đang mở" tone={pending ? 'warning' : 'neutral'} loading={loading} value={openCount} hint={pending ? `${pending} yêu cầu chờ duyệt` : 'Không có yêu cầu chờ duyệt'}/>
    </div>

    <div className={cx(surface, 'min-w-0 overflow-hidden')}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-b border-line px-4 pt-1">
        <div role="tablist" aria-label="Tuyển dụng" className="-mb-px flex gap-1">
          {([['pipeline', 'Ứng viên'], ['openings', 'Tin tuyển']] as const).map(([key, text]) => { const on = key === 'pipeline' ? view === 'pipeline' : view !== 'pipeline'
            return <button key={key} type="button" role="tab" aria-selected={on} onClick={() => pickView(key)}
              className={cx('inline-flex h-11 cursor-pointer items-center gap-2 border-b-2 px-3 text-sm font-medium whitespace-nowrap transition-colors', on ? 'border-primary text-ink' : 'border-transparent text-ink-2 hover:text-ink')}>
              {text}{key === 'openings' && pending > 0 && <b className="rounded-full bg-warning-transparent px-2 py-0.5 text-[11px] font-semibold text-warning">{pending} chờ duyệt</b>}</button> })}
        </div>
        {view !== 'pipeline' && <nav aria-label="Quản lý tin tuyển" className="mb-2 inline-flex h-8 items-center gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5">
          {([['openings', 'Tin đã duyệt'], ['requests', 'Bản nháp & chờ duyệt']] as const).map(([key, text]) => <button key={key} type="button" aria-pressed={view === key} onClick={() => pickView(key)}
            className={cx('inline-flex h-full cursor-pointer items-center rounded-md! px-3 text-[13px] font-medium transition-colors', view === key ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-2 hover:text-ink')}>{text}</button>)}
        </nav>}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/50 px-4 py-3">
        <SearchField wrapperClassName="w-72 max-sm:w-full" aria-label="Tìm kiếm" placeholder={view === 'pipeline' ? 'Tìm ứng viên...' : 'Tìm tin tuyển...'} value={search} onChange={e=>setSearch(e.target.value)}/>
        {view === 'pipeline' && <Select aria-label="Vị trí" className="max-w-56" value={openingFilter} onChange={e=>setOpeningFilter(e.target.value)}><option value="">Tất cả vị trí</option>{openings.map(o=><option key={o.uuid} value={o.uuid}>{o.title}</option>)}</Select>}
        {teamNames.length > 1 && <Select aria-label="Team" value={teamFilter} onChange={e=>setTeamFilter(e.target.value)}><option value="">Tất cả Team được xem</option>{teamNames.map(t=><option key={t}>{t}</option>)}</Select>}
        <Select aria-label="Trạng thái" value={stateFilter} onChange={e=>{setStateFilter(e.target.value);if(view==='pipeline' && e.target.value)setMobileStage(e.target.value as RecruitmentApplication['stage'])}}><option value="">{view === 'pipeline' ? 'Đang xử lý' : 'Tất cả trạng thái'}</option>{(view==='pipeline'?stages.slice(3):view==='requests'?[{key:'draft',label:'Bản nháp'},{key:'pending',label:'Chờ duyệt'},{key:'approved',label:'Đã duyệt'},{key:'rejected',label:'Từ chối'}]:[{key:'open',label:'Đang mở'},{key:'expired',label:'Hết hạn'},{key:'closed',label:'Đã đóng'},{key:'internal',label:'Nội bộ'}]).map(s=><option key={s.key} value={s.key}>{s.label}</option>)}</Select>
        {(search || teamFilter || stateFilter || openingFilter) && <Button variant="ghost" size="sm" icon="close" onClick={() => { setSearch(''); setTeamFilter(''); setStateFilter(''); setOpeningFilter('') }}>Xóa lọc</Button>}
      </div>
      {error && <div className="px-4 pt-4"><Notice onClose={() => setError('')}>{error}</Notice></div>}

      {loading ? <div role="status" className="grid grid-cols-3 gap-3 p-4 max-md:grid-cols-1"><span className="sr-only">Đang tải Tuyển dụng…</span>{[0, 1, 2].map(i => <div key={i} className="grid gap-2.5 rounded-card bg-surface-2 p-3"><Skeleton className="h-4 w-24"/>{[0, 1, 2].map(j => <Skeleton key={j} className="h-[76px] rounded-lg"/>)}</div>)}</div>
      : view === 'requests' ? <div className="grid items-start gap-4 p-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        {canCreateRequest && <div className="min-w-0">{editing === undefined ? <div className="grid justify-items-start gap-3 rounded-card border border-dashed border-line-2 bg-surface-2/50 p-5"><span className="grid size-10 place-items-center rounded-xl bg-primary-transparent text-primary"><AppIcon name="recruitment" size={20}/></span><p className="text-[13px] text-ink-2">Chọn một JD đã có bản tĩnh trong Tài liệu, nhập số lượng rồi gửi HR duyệt.</p><Button variant="primary" icon="plus" onClick={()=>setEditing(null)}>Tạo yêu cầu tuyển</Button></div> : <HiringEditor key={editing?.uuid ?? 'new'} teams={teams} item={editing} done={load} cancel={()=>setEditing(undefined)}/>}</div>}
        <section className={cx('min-w-0 overflow-hidden rounded-card border border-line', !canCreateRequest && 'lg:col-span-2')}>
          <header className="flex items-center justify-between gap-3 border-b border-line bg-surface-2 px-4 py-2.5"><h3 className="text-sm font-semibold text-ink">Lịch sử yêu cầu</h3><span className="text-xs text-ink-3 tabular-nums">{requests.length} yêu cầu</span></header>
          {requests.length === 0 ? <EmptyState icon="recruitment" title="Chưa có yêu cầu tuyển"/> : visibleRequests.map((item) => <article key={item.uuid} className="recruitment-request-row grid gap-2.5 border-b border-line px-4 py-3.5 last:border-b-0">
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
              <div className="grid min-w-0 gap-1"><span className="flex flex-wrap items-center gap-2"><Badge tone={REQUEST_TONE[item.status] ?? 'neutral'}>{item.status_label}</Badge><strong className="text-sm font-semibold text-ink">{item.title}</strong></span><small className="text-xs text-ink-3">{item.team_name} · <span className="tabular-nums">{item.headcount}</span> người · {item.requester_name}</small></div>
              <time className="text-xs text-ink-3 tabular-nums">{shortDate(item.created_at)}</time>
            </div>
            {item.justification && <p className="text-[13px] text-ink-2">{item.justification}</p>}
            <div className="grid gap-0.5">
              {item.utilization_plan && <details className="group"><summary className={summary}><span className="transition-transform group-open:rotate-90"><AppIcon name="chevronRight" size={14}/></span>Kế hoạch sử dụng nhân sự</summary><p className="mt-1 mb-2 rounded-lg bg-surface-2 px-3 py-2 text-[13px] whitespace-pre-line text-ink-2">{item.utilization_plan}</p></details>}
              <details className="group"><summary className={summary}><span className="transition-transform group-open:rotate-90"><AppIcon name="chevronRight" size={14}/></span>Nội dung tin tuyển</summary>
                <div className="mt-1 mb-2 grid gap-2 rounded-lg bg-surface-2 px-3 py-2.5 text-[13px] text-ink-2"><p>{item.location} · {item.employment_type} · Hạn: {item.deadline || 'Chưa đặt'}</p>{item.jd_url && <p><a className="font-medium text-primary hover:underline" href={item.jd_url} target="_blank" rel="noopener noreferrer">Xem JD gốc trên Lark</a></p>}<h4 className="font-semibold text-ink">Mô tả công việc</h4><p className="whitespace-pre-line">{item.description}</p><h4 className="font-semibold text-ink">Yêu cầu</h4><p className="whitespace-pre-line">{item.requirements}</p><h4 className="font-semibold text-ink">Quyền lợi</h4><p className="whitespace-pre-line">{item.benefits}</p></div></details>
            </div>
            {((item.status === 'draft' && canCreateRequest) || (canApprove && item.status === 'pending')) && <div className="flex flex-wrap justify-end gap-2">
              {item.status === 'draft' && canCreateRequest && <Button size="sm" icon="edit" onClick={()=>setEditing(item)}>Sửa bản nháp</Button>}
              {canApprove && item.status === 'pending' && <><Button size="sm" variant="danger-soft" disabled={busy} onClick={() => void run(() => api.reviewRecruitmentRequest(item.uuid, 'rejected'), 'Không từ chối được yêu cầu.')}>Từ chối</Button><Button size="sm" variant="primary" icon="check" disabled={busy} onClick={() => void run(() => api.reviewRecruitmentRequest(item.uuid, 'approved'), 'Không duyệt được yêu cầu.')}>Duyệt</Button></>}
            </div>}
          </article>)}
        </section>
      </div>
      : view === 'openings' ? <section className="min-w-0">
        <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"><h3 className="text-sm font-semibold text-ink">Tin tuyển dụng</h3><a className="inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline" href="/careers" target="_blank" rel="noreferrer">Mở trang tuyển dụng<AppIcon name="external" size={14}/></a></header>
        {openings.length === 0 && <div className="border-t border-line"><EmptyState icon="recruitment" title="Chưa có vị trí được duyệt."/></div>}
        {visibleOpenings.map(o=>{ const state = openingState(o); return <article className="recruitment-request-row grid gap-3 border-t border-line px-4 py-3.5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center" key={o.uuid}>
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-transparent text-primary"><AppIcon name="recruitment" size={18}/></span>
            <div className="grid min-w-0 gap-0.5"><strong className="truncate text-sm font-semibold text-ink">{o.title}</strong><small className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">{o.team_name} · <Badge tone={OPENING_TONE[state]}>{{open:'Đang mở',closed:'Đã đóng',expired:'Hết hạn',internal:'Nội bộ'}[state]}</Badge>{o.hiring_request_deadline ? <span className="tabular-nums">Hạn: {shortDate(o.hiring_request_deadline)}</span> : ''}</small>
              {o.public_available && <a className="inline-flex w-max items-center gap-1 text-[13px] font-medium text-primary hover:underline" href={`/careers/${o.slug}`} target="_blank" rel="noopener noreferrer">Xem tin tuyển dụng<AppIcon name="external" size={13}/></a>}</div>
          </div>
          {canManage && <div className="grid justify-items-end gap-2 max-md:justify-items-start">
            <div className="flex flex-wrap gap-2">{o.status === 'open' && <Button size="sm" disabled={busy} onClick={()=>void run(()=>request(`/api/v1/recruitment/openings/${o.uuid}/close/`,{method:'POST'}),'Không đóng được tin.')}>Đóng tin</Button>}
              {o.slug && o.published_at && <Button size="sm" icon={renewing === o.uuid ? 'close' : 'calendar'} disabled={busy} onClick={()=>{setRenewing(renewing === o.uuid ? null : o.uuid);setRenewDeadline('')}}>{renewing === o.uuid ? 'Hủy gia hạn' : 'Gia hạn'}</Button>}</div>
            {renewing === o.uuid && <form className="flex animate-pop-in flex-wrap items-end gap-2 rounded-card bg-surface-2 p-3 ring-1 ring-line ring-inset" onSubmit={e=>{e.preventDefault();void run(async()=>{await request(`/api/v1/recruitment/openings/${o.uuid}/renew/`,{method:'POST',body:JSON.stringify({deadline:renewDeadline,expected_updated_at:o.updated_at})});setRenewing(null)},'Không gia hạn được tin.')}}><label className={label}>Hạn nhận hồ sơ mới<input className={cx(control, 'tabular-nums')} aria-label={`Hạn mới ${o.title}`} type="date" required min={new Date().toLocaleDateString('sv-SE')} value={renewDeadline} onChange={e=>setRenewDeadline(e.target.value)} /></label><Button type="submit" variant="primary" disabled={busy || !renewDeadline}>Gia hạn và mở tuyển</Button></form>}
          </div>}
        </article>})}
      </section>
      : <div className="grid gap-4 p-4">
        {canManage && showCandidateForm && <form className="candidate-quick-create grid animate-pop-in gap-3 rounded-card border border-line bg-surface-2/60 p-4 md:grid-cols-2 xl:grid-cols-5" onSubmit={createCandidate}>
          <div className="grid gap-0.5 md:col-span-2 xl:col-span-5"><strong className="text-sm font-semibold text-ink">Thêm ứng viên</strong></div>
          <label className={label}>Vị trí tuyển<select className={cx(control, 'cursor-pointer')} required value={candidateForm.opening_uuid} onChange={(event) => setCandidateForm({ ...candidateForm, opening_uuid: event.target.value })}><option value="">Chọn vị trí</option>{openings.filter(o=>o.status==='open').map((opening) => <option key={opening.uuid} value={opening.uuid}>{opening.title} · {opening.team_name}</option>)}</select></label>
          <label className={label}>Họ tên ứng viên<input className={control} required placeholder="Nguyễn Văn A" value={candidateForm.full_name} onChange={(event) => setCandidateForm({ ...candidateForm, full_name: event.target.value })} /></label>
          <label className={label}>Email ứng viên<input className={control} type="email" placeholder="email@congty.vn" value={candidateForm.email} onChange={(event) => setCandidateForm({ ...candidateForm, email: event.target.value })} /></label>
          <label className={label}>Số điện thoại ứng viên<input className={control} placeholder="Số điện thoại" value={candidateForm.phone} onChange={(event) => setCandidateForm({ ...candidateForm, phone: event.target.value })} /></label>
          <label className={label}>Nguồn ứng viên<input className={control} placeholder="Nguồn ứng viên" value={candidateForm.source} onChange={(event) => setCandidateForm({ ...candidateForm, source: event.target.value })} /></label>
          <div className="flex justify-end gap-2 md:col-span-2 xl:col-span-5"><Button size="sm" onClick={() => setShowCandidateForm(false)}>Hủy</Button><Button type="submit" size="sm" variant="primary" icon="plus" disabled={busy || openings.length === 0}>Thêm</Button></div>
        </form>}
        {!visibleApplications.length&&<p role="status" className="flex items-center gap-2 rounded-ctl bg-surface-2 px-3.5 py-2.5 text-[13px] text-ink-2 ring-1 ring-line ring-inset"><AppIcon name="search" size={15}/>Không có ứng viên phù hợp bộ lọc.</p>}
        <div className={cx('grid min-w-0 items-start gap-4', selected && 'lg:grid-cols-[minmax(0,1fr)_380px]')}>
          <label className={cx('pipeline-stage-picker grid gap-1.5 text-[13px] font-medium text-ink sm:hidden', selected && 'max-lg:hidden')}>Giai đoạn<select className={cx(control, 'cursor-pointer')} aria-label="Giai đoạn" value={mobileStage} onChange={(event) => setMobileStage(event.target.value as RecruitmentApplication['stage'])}>{boardStages.map((stage) => <option key={stage.key} value={stage.key}>{stage.label} · {visibleApplications.filter((item) => item.stage === stage.key).length}</option>)}</select></label>
          <div className={cx('recruitment-board grid min-w-0 gap-3 rounded-card outline-none focus-visible:shadow-ring', stateFilter ? 'grid-cols-1' : 'md:grid-cols-3', selected && 'max-lg:hidden')} role="region" tabIndex={0} aria-label="Pipeline ứng viên theo giai đoạn">
            {boardStages.map((stage) => { const items = visibleApplications.filter((item) => item.stage === stage.key); return <section className={cx(`pipeline-column pipeline-column--${stage.key}`, 'min-w-0 overflow-hidden rounded-card border border-line bg-surface-2/70', mobileKey === stage.key ? 'mobile-active' : 'max-sm:hidden')} key={stage.key}>
              <header className="flex h-11 items-center justify-between gap-2 border-b border-line px-3"><h3 className="flex items-center gap-2 text-[13px] font-semibold text-ink"><i className={cx('size-2 rounded-full', STAGE_TONE[stage.key].dot)} aria-hidden="true"/>{stage.label}</h3><span className="grid h-5 min-w-5 place-items-center rounded-full bg-surface px-1.5 text-[11px] font-semibold text-ink-2 ring-1 ring-line tabular-nums">{items.length}</span></header>
              <div className="grid min-h-[340px] content-start gap-2 p-2 max-sm:min-h-[200px]">{items.length === 0 ? <p className="px-2 py-8 text-center text-xs text-ink-3">Chưa có ứng viên</p> : items.map((item) => { const on = selected?.uuid === item.uuid
                return <button key={item.uuid} type="button" className={cx('candidate-card grid w-full cursor-pointer gap-2 rounded-lg border bg-surface p-3 text-left shadow-xs transition-[border-color,box-shadow,transform] duration-150 outline-none hover:-translate-y-px hover:border-line-2 hover:shadow-card focus-visible:shadow-ring', on ? 'selected border-primary ring-1 ring-primary' : 'border-line')} aria-expanded={on} aria-controls="candidate-inspector" onClick={() => openCandidate(item)}>
                  <span className="flex min-w-0 items-center gap-2.5"><Avatar name={initialsOf(item.candidate_name)} seed={item.candidate_name} size={32}/><span className="grid min-w-0"><strong className="truncate text-[13px] font-semibold text-ink">{item.candidate_name}</strong><span className="truncate text-xs text-ink-3">{item.opening_title}</span></span></span>
                  <span className="flex flex-wrap items-center justify-between gap-2"><small className="truncate text-[11px] text-ink-3">{item.candidate_source || 'Chưa có nguồn'}</small>{item.interview_at && <span className="inline-flex items-center gap-1 rounded-md bg-primary-transparent px-1.5 py-0.5 text-[11px] font-medium text-primary tabular-nums"><AppIcon name="leave" size={12}/>{new Date(item.interview_at).toLocaleString('vi-VN', {day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</span>}</span>
                </button> })}</div>
            </section> })}
          </div>
          {selected && <aside className="candidate-inspector block min-w-0 animate-slide-in overflow-hidden rounded-card border border-line bg-surface shadow-card outline-none focus-visible:shadow-ring lg:sticky lg:top-4 lg:max-h-[calc(100vh-120px)] lg:overflow-y-auto" id="candidate-inspector" ref={inspectorRef} role="dialog" aria-modal="false" aria-label={`Chi tiết ứng viên ${selected.candidate_name}`} tabIndex={-1} onKeyDown={(event) => { if (event.key === 'Escape') closeCandidate() }}>
            <header className="relative overflow-hidden px-5 pt-5 pb-4">
              <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_srgb,var(--color-primary)_16%,transparent),transparent_65%)]" aria-hidden="true"/>
              <button type="button" className="absolute top-3 right-3 z-10 grid size-8 cursor-pointer place-items-center rounded-ctl! text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Đóng chi tiết ứng viên" onClick={closeCandidate}><AppIcon name="close" size={16}/></button>
              <div className="relative flex items-center gap-3 pr-8"><Avatar name={initialsOf(selected.candidate_name)} seed={selected.candidate_name} size={48}/><div className="grid min-w-0 gap-0.5"><h3 className="text-lg leading-snug font-semibold text-ink [overflow-wrap:anywhere]">{selected.candidate_name}</h3><p className="text-[13px] text-ink-3">{selected.opening_title} · {selected.team_name}</p></div></div>
              {selected.introduction && <p className="relative mt-3 text-[13px] whitespace-pre-line text-ink-2">{selected.introduction}</p>}
              <dl className="relative mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line text-xs">
                <div className="grid gap-0.5 bg-surface px-3 py-2"><dt className="text-ink-3">Trạng thái</dt><dd><Badge tone={STAGE_TONE[selected.stage]?.badge}>{selected.stage_label}</Badge></dd></div>
                <div className="grid gap-0.5 bg-surface px-3 py-2"><dt className="text-ink-3">Nguồn</dt><dd className="truncate font-medium text-ink">{selected.candidate_source || 'Chưa có'}</dd></div>
                {selected.candidate_email !== undefined && <><div className="grid gap-0.5 bg-surface px-3 py-2"><dt className="text-ink-3">Email</dt><dd className="font-medium text-ink [overflow-wrap:anywhere]">{selected.candidate_email || 'Chưa có'}</dd></div><div className="grid gap-0.5 bg-surface px-3 py-2"><dt className="text-ink-3">Điện thoại</dt><dd className="font-medium text-ink tabular-nums">{selected.candidate_phone || 'Chưa có'}</dd></div></>}
              </dl>
            </header>
            {selected.can_manage && nextStages[selected.stage].length > 0 && <InspectorBlock title="Chuyển pipeline"><input className={control} aria-label="Ghi chú chuyển pipeline" placeholder="Ghi chú tùy chọn" value={stageNote} onChange={(event) => setStageNote(event.target.value)} /><div className="grid grid-cols-2 gap-2">{nextStages[selected.stage].map((stage) => <Button key={stage} variant={stage === 'rejected' ? 'danger-soft' : 'primary'} icon={stage === 'rejected' ? 'close' : 'chevronRight'} disabled={busy} onClick={() => void transition(stage)}>{stages.find((item) => item.key === stage)?.label}</Button>)}</div></InspectorBlock>}
            {selected.can_manage && <InspectorBlock title="CV & hồ sơ">
              {selected.attachments?.length ? <div className="grid gap-1.5">{selected.attachments.map((file) => <a key={file.uuid} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-[13px] font-medium text-ink hover:border-line-2 hover:bg-surface-2" href={file.download_url} target="_blank" rel="noopener noreferrer"><span className="text-ink-3"><AppIcon name="paperclip" size={14}/></span><span className="min-w-0 truncate">{file.original_name}</span></a>)}</div> : null}
              <details className="group"><summary className={summary}><span className="transition-transform group-open:rotate-90"><AppIcon name="chevronRight" size={14}/></span>Thêm CV / hồ sơ</summary>
                <div className="mt-2 grid gap-2"><input aria-label="File ứng viên" type="file" accept=".pdf,.doc,.docx" multiple className="block w-full text-[13px] text-ink-2 file:mr-3 file:h-8 file:cursor-pointer file:rounded-ctl file:border file:border-line-2 file:bg-surface file:px-3 file:text-[13px] file:font-medium file:text-ink" onChange={(event) => setCandidateFiles(Array.from(event.target.files ?? []))} /><Button size="sm" icon="upload" className="justify-self-start" disabled={busy || candidateFiles.length === 0} onClick={() => void uploadCandidateFiles()}>Tải {candidateFiles.length || ''} file</Button></div></details>
            </InspectorBlock>}
            {selected.can_manage && !['hired','rejected'].includes(selected.stage) && <InspectorBlock as="form" title="Lịch phỏng vấn & ghi chú" onSubmit={saveInterview}>
              <label className={label}>Thời gian phỏng vấn<input className={cx(control, 'tabular-nums')} type="datetime-local" value={interview.interview_at} onChange={e=>setInterview({...interview,interview_at:e.target.value})}/></label>
              <small className="-mt-1.5 text-xs text-ink-3">Theo múi giờ thiết bị: {Intl.DateTimeFormat().resolvedOptions().timeZone}</small>
              <label className={label}>Người phụ trách (tên)<input className={control} maxLength={160} required={!!interview.interview_at} value={interview.interviewer_name} onChange={e=>setInterview({...interview,interviewer_name:e.target.value})}/></label>
              <label className={label}>Ghi chú nội bộ<textarea className={textarea} aria-label="Ghi chú nội bộ" maxLength={2000} value={interview.recruiter_note} onChange={e=>setInterview({...interview,recruiter_note:e.target.value})}/></label>
              <Button type="submit" className="justify-self-start" icon="check" disabled={busy}>Lưu lịch & ghi chú</Button>
            </InspectorBlock>}
            {selected.can_manage&&['hired','rejected'].includes(selected.stage)&&<InspectorBlock title="Lịch & ghi chú đã lưu"><p className="text-[13px] text-ink-2 tabular-nums">{selected.interview_at?new Date(selected.interview_at).toLocaleString('vi-VN'):'Chưa đặt lịch'} · {selected.interviewer_name}</p>{selected.recruiter_note && <p className="rounded-lg bg-surface-2 px-3 py-2 text-[13px] whitespace-pre-line text-ink-2">{selected.recruiter_note}</p>}</InspectorBlock>}
            {!!selected.transitions.length&&<details className="group border-t border-line px-5 py-3"><summary className={summary}><span className="transition-transform group-open:rotate-90"><AppIcon name="chevronRight" size={14}/></span>Lịch sử xử lý ({selected.transitions.length})</summary>
              <ol className="mt-2 grid gap-2.5 border-l border-line pl-4">{selected.transitions.map(t=><li key={t.uuid} className="relative grid gap-0.5 text-[13px]"><span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-surface bg-primary"/><strong className="font-semibold text-ink">{t.to_label}</strong><small className="text-xs text-ink-3 tabular-nums">{shortDate(t.created_at)}</small>{t.note && <p className="text-ink-2">{t.note}</p>}</li>)}</ol></details>}

            {temporaryCredential?.applicationUuid === selected.uuid && <div className="mx-5 my-4 grid gap-2 rounded-card border border-warning/30 bg-warning-transparent p-3.5" role="status"><strong className="text-[13px] font-semibold text-ink">Mật khẩu tạm thời</strong><code className="font-mono text-base font-semibold text-ink">{temporaryCredential.password}</code><p className="text-xs text-ink-2">Chỉ hiển thị trong phiên này. Hãy chuyển qua kênh an toàn.</p><Button size="sm" className="justify-self-start" onClick={() => setTemporaryCredential(null)}>Đã lưu</Button></div>}
            {selected.can_convert && <InspectorBlock as="form" title="Chuyển thành Employee" onSubmit={convert}>
              <input className={control} required placeholder="Mã nhân sự, VD: MRE001" value={conversion.employee_code} onChange={(event) => setConversion({ ...conversion, employee_code: event.target.value, username: event.target.value.trim().toUpperCase() })} />
              <label className="flex cursor-pointer items-center gap-2.5 text-[13px] font-medium text-ink"><input type="checkbox" className="size-4 accent-primary" checked={conversion.create_account} onChange={(event) => setConversion({ ...conversion, create_account: event.target.checked })} />Tạo account ngay</label>
              {conversion.create_account && <input className={control} placeholder="Tên đăng nhập theo mã nhân sự" value={conversion.employee_code.trim().toUpperCase()} readOnly />}
              <Button type="submit" variant="primary" icon="people" disabled={busy}>Tạo nhân sự thử việc</Button>
            </InspectorBlock>}
            {!selected.can_manage && <p className="flex items-center gap-2 border-t border-line px-5 py-4 text-[13px] text-ink-3"><AppIcon name="lock" size={15}/>Bạn chưa được cấp quyền xem liên hệ và CV.</p>}
          </aside>}
        </div>
      </div>}
    </div>
  </section>
}
