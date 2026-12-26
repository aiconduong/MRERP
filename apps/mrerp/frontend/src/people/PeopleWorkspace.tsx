import { jobsOf, type Job } from './jobs'
import { FilterChips, FilterTabs } from '../ui/FilterCards'
import { SourceLogo } from '../components/PlatformIcons'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../api'
import type { Employee, Session, Team, TeamLeader } from '../types'
import { CreateEmployeeModal } from './CreateEmployeeModal'
import { EmployeeDrawer } from './EmployeeDrawer'
import { CreateTeamForm } from './OrganizationViews'
import { OrgChart } from './OrgChart'
import { ProfileApprovals } from './ProfileApprovals'
import { byRank, initials, inTeam, marketsOf, matches, placesOf, teamMarkets, titleOf } from './presentation'
import { AppIcon } from '../components/AppIcon'
import { cx } from '../ui/tw'
import { Combobox } from '../ui/combobox'
import { Avatar, AvatarStack, Badge, Button, EmptyState, Notice, PageHeader, SearchField, Segmented, Skeleton, SortHeader, surface, td, th, toast, type Sort } from '../ui/kit'

type View = 'directory' | 'chart' | 'approvals'
type Status = 'all' | 'official' | 'probation' | 'away' | 'fresh'
type SortKey = 'name' | 'joined' | 'status'

// User 03/12/2026 (ADR-0129, phương án C): Nhân sự keeps "Danh bạ" (grouped by Team) and "Sơ đồ tổ chức" (a tree:
// CEO → Team → people). The old "Team" tab moved into the chart, "Nhật ký" was removed, the profile opens as a dialog.
// Everyone sees what the server returns for their account; a Staff gets only their own Team.
export function PeopleWorkspace({ session, onOpenWall }: { session: Session; /** ADR-0195 */ onOpenWall?: (who: string) => void }) {
  const capabilities = useMemo(() => new Set(session.capabilities ?? []), [session.capabilities])
  const canCreate = capabilities.has('people_domain.add_employee')
  const canEdit = capabilities.has('people_domain.change_employee')
  const canPromote = capabilities.has('people_domain.promote_employee')
  const canManage = capabilities.has('people_domain.manage_organization') && capabilities.has('people_domain.manage_membership')
  const canManageMembership = capabilities.has('people_domain.manage_membership')
  const canImportExport = capabilities.has('people_domain.import_export_employee')
  // Prototype Phòng ban: display-only grouping. HR/CEO manage it; Leaders only see the grouping; Staff never ask.
  const [employees, setEmployees] = useState<Employee[]>([])
  const [teams, setTeams] = useState<Team[]>([])
  const [leaders, setLeaders] = useState<Record<string, TeamLeader[]>>({})
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Employee | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [creatingTeam, setCreatingTeam] = useState(false)
  const [view, setView] = useState<View>('directory')
  const [toApprove, setToApprove] = useState(0) // profiles waiting for HCNS
  useEffect(() => { if (session.approves_profiles) api.profileApprovals().then(rows => setToApprove(rows.filter(row => row.state === 'waiting').length)).catch(() => undefined) }, [session.approves_profiles])
  const [search, setSearch] = useState('')
  const [teamFilter, setTeamFilter] = useState('')
  const [status, setStatus] = useState<Status>('all')
  const [job, setJob] = useState<Job>('all')
  const [error, setError] = useState('')
  const [sort, setSort] = useState<Sort<SortKey>>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const fileInput = useRef<HTMLInputElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  // Counts every open, close and save, so an answer that arrives late never reopens or overwrites a newer profile.
  const opening = useRef(0)
  const [revision, setRevision] = useState(0)
  const closeEmployee = useCallback(() => { opening.current += 1; setSelected(null) }, [])

  const loadLeaders = useCallback(async (items: Team[]) => {
    const entries = await Promise.all(items.map(async (team) => [team.uuid, await api.teamLeaders(team.uuid)] as const))
    setLeaders(Object.fromEntries(entries))
  }, [])

  const load = useCallback(async () => {
    setError('')
    try {
      const [people, teamItems] = await Promise.all([api.allEmployees(), api.allTeams()])
      setEmployees(people)
      setTeams(teamItems)
      await loadLeaders(teamItems)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không tải được dữ liệu nhân sự.')
    } finally {
      setLoading(false)
    }
  }, [loadLeaders])

  useEffect(() => { void load() }, [load])

  // "/" jumps to search, as in most admin tools; ignored while typing in a field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.key !== '/' || event.metaKey || event.ctrlKey || target?.closest('input, textarea, select, [contenteditable=true]')) return
      event.preventDefault(); searchInput.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  async function openEmployee(employee: Employee) {
    // User 18/12/2026 ("hiện ra rất chậm"): the list row already carries the whole profile (same server projection), so
    // the sheet opens at once; the server's copy replaces it when it differs.
    const turn = ++opening.current
    setError('')
    setSelected(employee)
    try {
      const fresh = await api.employee(employee.uuid)
      if (turn !== opening.current || JSON.stringify(fresh) === JSON.stringify(employee)) return
      setSelected(fresh)
      setRevision((value) => value + 1) // the form starts again from the newer data
    } catch (reason) {
      if (turn !== opening.current) return
      const message = reason instanceof Error ? reason.message : 'Không mở được hồ sơ.'
      if ([401, 403, 404].includes((reason as { status?: number }).status ?? 0)) { closeEmployee(); setError(message) }
      toast(message, 'danger')
    }
  }

  async function importCsv(file?: File) {
    if (!file) return
    setError('')
    try { const result = await api.importEmployees(file); await load(); toast(`Đã tạo ${result.created} hồ sơ thử việc. Không tài khoản nào được tự động tạo.`) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không nhập được CSV.') }
    finally { if (fileInput.current) fileInput.current.value = '' }
  }

  async function exportCsv() {
    setError('')
    try {
      const blob = await api.exportEmployees()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a'); link.href = url; link.download = 'mrerp-employees.csv'; link.click()
      URL.revokeObjectURL(url)
      toast('Đã xuất danh bạ ra CSV.')
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không xuất được CSV.') }
  }

  const term = search.trim().toLocaleLowerCase('vi')
  const today = useMemo(() => new Date(), [])
  const isNew = (item: Employee) => !!item.joined_on && (today.getTime() - new Date(item.joined_on).getTime()) / 86400000 <= 30
  const statusOrder: Record<string, number> = { probation: 0, official: 1, paused: 2, terminated: 3 }
  const compare = (a: Employee, b: Employee) => {
    if (!sort) return byRank(a, b)
    const sign = sort.dir === 'asc' ? 1 : -1
    if (sort.key === 'joined') return sign * ((a.joined_on ?? '9999').localeCompare(b.joined_on ?? '9999')) || byRank(a, b)
    if (sort.key === 'status') return sign * ((statusOrder[a.employment_status ?? ''] ?? 9) - (statusOrder[b.employment_status ?? ''] ?? 9)) || byRank(a, b)
    return sign * (a.display_name || a.employee_code).localeCompare(b.display_name || b.employee_code, 'vi')
  }
  // User 24/12/2026: status, position, Team and search are one filter. Each one counts the people it would list with the
  // other choices as they are, so a number is always the number of rows one gets by pressing it.
  const isStatus = (item: Employee, key: Status) => key === 'all' || (key === 'fresh' ? isNew(item) : key === 'away' ? !['official', 'probation'].includes(item.employment_status ?? '') : item.employment_status === key)
  const isJob = (item: Employee, key: Job) => key === 'all' || jobsOf(item).includes(key)
  const found = employees.filter((item) => matches(item, term)), placed = found.filter((item) => !teamFilter || inTeam(item, teamFilter))
  const shown = placed.filter((item) => isStatus(item, status) && isJob(item, job))
  const statusTabs = ([['all', 'Tất cả'], ['official', 'Chính thức'], ['probation', 'Thử việc'], ['fresh', 'Mới vào 30 ngày'], ['away', 'Tạm nghỉ, đã nghỉ']] as [Status, string][])
    .map(([key, label]) => ({ key, label, count: placed.filter((item) => isJob(item, job) && isStatus(item, key)).length }))
  const jobChips = ([['google', 'Ads Google', <SourceLogo kind="google" size={16}/>], ['facebook', 'Ads Facebook', <SourceLogo kind="facebook" size={16}/>], ['test', 'Tester', <AppIcon name="zoom" size={15}/>], ['other', 'Vị trí khác', <AppIcon name="people" size={15}/>]] as [Job, string, ReactNode][])
    .map(([key, label, icon]) => ({ key, label, icon, count: placed.filter((item) => isStatus(item, status) && isJob(item, key)).length }))
  const inTeamCount = (uuid: string) => found.filter((item) => inTeam(item, uuid) && isStatus(item, status) && isJob(item, job)).length
  const groups = [
    ...teams.filter((team) => !teamFilter || team.uuid === teamFilter).map((team) => ({ key: team.uuid, team, people: shown.filter((item) => inTeam(item, team.uuid)).sort(compare) })),
    { key: 'none', team: null as Team | null, people: shown.filter((item) => !placesOf(item).some((place) => teams.some((team) => team.uuid === place.team))).sort(compare) },
  ].filter((group) => group.people.length > 0)
  const leaderLinks = (uuid: string) => leaders[uuid] ?? []
  const leaderNames = (uuid: string) => leaderLinks(uuid).map((link) => link.leader_name || link.leader_code).join(', ')
  const filtered = !!(term || teamFilter || status !== 'all' || job !== 'all')
  const clearFilters = () => { setSearch(''); setTeamFilter(''); setStatus('all'); setJob('all') }
  const toggleGroup = (key: string) => setCollapsed((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next })

  const roleOf = (employee: Employee) => ['leader', 'ceo', 'manager'].includes(employee.rank ?? '') ? ({ leader: 'Leader', ceo: 'CEO', manager: 'Manager' } as Record<string, string>)[employee.rank ?? ''] : titleOf(employee)
  const dateText = (value?: string | null) => value ? new Date(value).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''

  return <section className="tw grid gap-5 pb-12">
    <PageHeader title="Nhân sự" crumbs={['MRERP', 'Con người']}
      actions={<>
        {canManage && <Button variant="secondary" icon="plus" aria-expanded={creatingTeam} onClick={() => { setCreatingTeam((value) => !value); setView('chart') }}>Thêm Team</Button>}
        {canCreate && <Button variant="primary" icon="plus" onClick={() => setShowCreate(true)}>Thêm nhân sự</Button>}
      </>}/>

    {error && <Notice onClose={() => setError('')}>{error}</Notice>}
    {creatingTeam && <div className="animate-pop-in"><CreateTeamForm onDone={async () => { setCreatingTeam(false); await load() }} onCancel={() => setCreatingTeam(false)} /></div>}

    <div className={cx(surface, 'min-w-0 overflow-hidden')}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0 max-w-full overflow-x-auto [scrollbar-width:none] [&_button]:whitespace-nowrap max-sm:[&_button]:px-2.5 max-sm:[&_[role=tab]_svg]:hidden">
          <Segmented label="Các chế độ xem Nhân sự" value={view} onChange={setView} options={[['directory', 'Danh bạ', 'people'], ['chart', 'Sơ đồ tổ chức', 'building'], ...(session.approves_profiles ? [['approvals', toApprove ? `Duyệt hồ sơ (${toApprove})` : 'Duyệt hồ sơ', 'check'] as const] : [])]}/>
        </div>
        {view === 'directory' && canImportExport && <div className="flex items-center gap-2">
          <input ref={fileInput} className="visually-hidden" type="file" accept=".csv,text/csv" onChange={(event) => void importCsv(event.target.files?.[0])} />
          <Button size="sm" icon="upload" onClick={() => fileInput.current?.click()}>Nhập CSV</Button>
          <Button size="sm" icon="download" onClick={exportCsv}>Xuất CSV</Button>
        </div>}
      </div>

      {view === 'directory' && <div className="border-b border-line"><FilterTabs label="Lọc theo trạng thái" options={statusTabs} value={status} loading={loading} onPick={setStatus}/></div>}
      {view === 'approvals' && <ProfileApprovals onCount={setToApprove}/>}
      {view !== 'approvals' && <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <SearchField ref={searchInput} wrapperClassName="w-72 max-sm:w-full" aria-label="Tìm nhân sự" placeholder="Tìm theo tên, mã hoặc vị trí" shortcut="/" value={search} onChange={(event) => setSearch(event.target.value)}/>
        {teams.length > 1 && <Combobox
          aria-label="Lọc theo Team"
          placeholder="Tất cả Team"
          display={teamFilter ? (() => { const t = teams.find((item) => item.uuid === teamFilter); return t ? `${t.name} (${inTeamCount(t.uuid)})` : '' })() : ''}
          className="w-44"
          value={teamFilter || 'all'}
          groups={[{
            label: 'Team',
            options: [
              { value: 'all', label: 'Tất cả Team' },
              ...teams.map((team) => ({ value: team.uuid, label: `${team.name} (${inTeamCount(team.uuid)})`, keywords: team.code })),
            ],
          }]}
          onValueChange={(val) => setTeamFilter(val === 'all' || !val ? '' : val)}
        />}
        {view === 'directory' && <div className="min-w-0 max-sm:w-full"><FilterChips label="Lọc theo vị trí" options={jobChips} value={job} none="all" loading={loading} onPick={setJob}/></div>}
        {filtered && <Button variant="ghost" size="sm" icon="close" onClick={clearFilters}>Xóa lọc</Button>}
      </div>}

      {view === 'directory' && <section aria-label="Danh bạ" aria-busy={loading} className="min-h-80 overflow-auto md:max-h-[calc(100vh-300px)]">
        <table className="w-full border-separate md:min-w-[860px] border-spacing-0">
          <thead><tr>
            <SortHeader label="Nhân sự" column="name" sort={sort} onSort={setSort} className="w-[30%] pl-5"/>
            <th scope="col" className={cx(th, 'max-md:hidden')}>Vị trí</th>
            <th scope="col" className={cx(th, 'max-lg:hidden')}>Thị trường · Mã Ads</th>
            <SortHeader label="Ngày vào" column="joined" sort={sort} onSort={setSort} className="max-md:hidden"/>
            <th scope="col" className={cx(th, 'max-md:hidden')}>Tài khoản</th>
            <SortHeader label="Trạng thái" column="status" sort={sort} onSort={setSort}/>
            <th scope="col" className={cx(th, 'w-12 max-md:hidden')}><span className="sr-only">Mở</span></th>
          </tr></thead>
          {loading ? <tbody>{Array.from({ length: 8 }, (_, index) => <tr key={index}>
              <td className={cx(td, 'pl-5')}><span className="flex items-center gap-3"><Skeleton className="size-8 rounded-full"/><span className="grid gap-1.5"><Skeleton className="h-3 w-36"/><Skeleton className="h-2.5 w-16"/></span></span></td>
              {['w-24', 'w-28', 'w-20', 'w-16', 'w-20', ''].map((width, cell) => <td key={cell} className={td}>{width && <Skeleton className={cx('h-3', width)}/>}</td>)}
            </tr>)}</tbody>
            : groups.length === 0 ? <tbody><tr><td colSpan={7}><EmptyState title={filtered ? 'Không có nhân sự phù hợp' : 'Chưa có nhân sự'} description={filtered ? 'Thử đổi từ khóa, Team hoặc trạng thái đang lọc.' : 'Thêm người đầu tiên để bắt đầu danh bạ.'}
                action={filtered ? <Button size="sm" onClick={clearFilters}>Xóa bộ lọc</Button> : canCreate ? <Button size="sm" variant="primary" icon="plus" onClick={() => setShowCreate(true)}>Thêm nhân sự</Button> : undefined}/></td></tr></tbody>
            : groups.map(({ key, team, people }) => {
              const open = !collapsed.has(key)
              const links = team ? leaderLinks(team.uuid) : []
              return <tbody key={key} role="group" aria-label={team ? `Team ${team.name}` : 'Chưa vào Team'}>
                <tr><td colSpan={7} className="sticky top-10 z-[1] border-b border-line bg-surface px-5 py-2">
                  <div className="flex items-center gap-3">
                    <button type="button" aria-expanded={open} aria-label={`${open ? 'Thu gọn' : 'Mở'} ${team ? team.name : 'Chưa vào Team'}`} onClick={() => toggleGroup(key)} className="grid size-6 cursor-pointer place-items-center rounded-md! text-ink-3 hover:bg-surface-2 hover:text-ink"><span className={cx('transition-transform duration-150', open && 'rotate-90')}><AppIcon name="chevronRight" size={14}/></span></button>
                    <strong className="text-[13px] font-semibold text-ink">{team ? team.name : 'Chưa vào Team'}</strong>
                    <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-2 tabular-nums ring-1 ring-line ring-inset">{people.length}</span>
                    {team && <span className="ml-auto flex items-center gap-2 text-xs text-ink-3">{links.length > 0 && <AvatarStack people={links.map((link) => ({ name: (link.leader_name || link.leader_code || '?').split(' ').map((part) => part[0]).join('').slice(-2).toUpperCase(), seed: link.leader_code || link.leader_name || '' }))}/>}<span className="max-sm:hidden">Leader {leaderNames(team.uuid) || 'chưa gán'}</span></span>}
                  </div>
                </td></tr>
                {open && people.map((employee) => {
                  const picked = selected?.uuid === employee.uuid
                  const also = !!team && employee.team !== team.uuid // their main Team lists them too
                  // User 18/12/2026 ("bấm không hiện"): the row itself takes the press. A press area stretched from the button shrank
                  // while pressed (skins.css moves a pressed button by 1px), so a press beside the name was lost.
                  return <tr key={employee.uuid} onClick={() => openEmployee(employee)} className={cx('group relative cursor-pointer transition-colors duration-100 hover:bg-surface-2', picked && 'bg-primary-transparent hover:bg-primary-transparent')}>
                    <td className={cx(td, 'pl-5 max-md:pl-4')}>
                      <button type="button" aria-pressed={picked} className="flex min-w-0 cursor-pointer items-center gap-3 text-left outline-none after:pointer-events-none after:absolute after:inset-0 after:content-[''] focus-visible:after:shadow-[inset_0_0_0_2px_var(--color-primary)]">
                        <Avatar name={initials(employee)} seed={employee.employee_code} size={34}/>
                        <span className="grid min-w-0">
                          <span className="flex items-center gap-1.5"><strong className="truncate text-sm font-semibold text-ink">{employee.display_name || 'Chưa có họ tên'}</strong>{isNew(employee) && <span className="rounded bg-primary-transparent px-1.5 text-[10px] font-semibold tracking-wide text-primary uppercase">Mới</span>}{also && <span className="rounded bg-surface-2 px-1.5 text-[10.5px] font-semibold text-ink-2 ring-1 ring-line ring-inset" title={`Team chính: ${employee.team_name}`}>Kiêm</span>}</span>
                          <small className="font-mono text-xs text-ink-3">{employee.employee_code}</small>
                        </span>
                      </button>
                    </td>
                    <td className={cx(td, 'max-md:hidden')}>{roleOf(employee) ? <span className={cx('truncate', ['leader', 'ceo', 'manager'].includes(employee.rank ?? '') && 'font-medium text-ink')}>{roleOf(employee)}</span> : <span className="text-ink-3">—</span>}</td>
                    <td className={cx(td, 'max-lg:hidden')}>{marketsOf(employee).length || employee.ads_code ? <span className="flex items-center gap-1.5">{marketsOf(employee).length > 0 && <span>{marketsOf(employee).join(' + ')}</span>}{employee.ads_code && <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-ink ring-1 ring-line ring-inset">{employee.ads_code}</code>}</span> : <span className="text-ink-3">—</span>}</td>
                    <td className={cx(td, 'tabular-nums max-md:hidden')}>{dateText(employee.joined_on) || <span className="text-ink-3">—</span>}</td>
                    <td className={cx(td, 'max-md:hidden')}>{employee.has_account === false ? <span className="text-ink-3">Chưa cấp</span> : employee.account_active === false ? <Badge tone="locked">Đã khóa</Badge> : <span className="inline-flex items-center gap-1.5 text-ink-2"><span className="size-1.5 rounded-full bg-success"/>Hoạt động</span>}</td>
                    <td className={td}><span className="flex items-center gap-2"><Badge tone={employee.employment_status ?? 'neutral'}>{employee.employment_status_label ?? 'Trong phạm vi'}</Badge>{employee.can_promote && <span className="text-xs font-medium text-primary max-sm:hidden">Duyệt</span>}</span></td>
                    <td className={cx(td, 'pr-4 text-right max-md:hidden')}><span className="inline-grid size-7 place-items-center rounded-md text-ink-3 transition-colors group-hover:bg-surface group-hover:text-ink group-hover:shadow-xs"><AppIcon name="chevronRight" size={16}/></span></td>
                  </tr>
                })}
              </tbody>
            })}
        </table>
      </section>}
      {view === 'directory' && !loading && <footer className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs text-ink-3"><span>Hiển thị <b className="font-semibold text-ink-2 tabular-nums">{shown.length}</b> / {employees.length} hồ sơ</span><span className="max-sm:hidden">Bấm <kbd className="rounded border border-line bg-surface-2 px-1 font-sans">/</kbd> để tìm nhanh</span></footer>}

      {view === 'chart' && <div className="p-4">{loading ? <div className="grid gap-3 p-6"><Skeleton className="mx-auto h-9 w-40 rounded-full"/><div className="grid grid-cols-3 gap-3 max-md:grid-cols-1">{[0, 1, 2].map((item) => <Skeleton key={item} className="h-40 rounded-xl"/>)}</div></div>
        // ADR-0147 (09/12/2026): Thị trường → Nhóm → khối → people, four views; replaces the ADR-0142 market tree.
        : <OrgChart teams={teams} employees={employees} leaders={leaders} search={term} teamFilter={teamFilter} selectedUuid={selected?.uuid ?? ''} currentEmployeeUuid={session.employee_uuid ?? ''} canManage={canManage} onLeadersChanged={() => loadLeaders(teams)} onTeamChanged={load} onSelectEmployee={(employee) => void openEmployee(employee)} />}</div>}
    </div>

    {showCreate && <CreateEmployeeModal teams={teams} onClose={() => setShowCreate(false)} onCreated={async (employee) => { setShowCreate(false); await load(); setSelected(employee); toast('Đã tạo hồ sơ nhân sự.') }} />}
    {selected && <EmployeeDrawer key={`${selected.uuid}:${revision}`} employee={selected} teams={teams} teamMarket={teamMarkets(employees)} canEdit={canEdit} canPromote={canPromote} canManageMembership={canManageMembership} onOpenWall={onOpenWall && selected.employee_code ? () => { closeEmployee(); onOpenWall(selected.uuid) } : undefined} onClose={closeEmployee} onChanged={async () => { const turn = ++opening.current; const refreshed = await api.employee(selected.uuid); if (turn === opening.current) setSelected(refreshed); await load() }} />}
  </section>
}
