import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import type { Employee, Session, Team, TeamLeader } from '../types'
import { CreateEmployeeModal } from './CreateEmployeeModal'
import { EmployeeDrawer } from './EmployeeDrawer'
import { CreateTeamForm, OrganizationChart } from './OrganizationViews'
import { byRank, initials, matches } from './presentation'
import { AppIcon } from '../components/AppIcon'
import './people.css'

type View = 'directory' | 'chart'
type Status = '' | 'official' | 'probation'

// User 03/12/2026 (ADR-0129, phương án C): Nhân sự keeps "Danh bạ" (grouped by Team) and "Sơ đồ tổ chức" (a tree:
// CEO → Team → people). The old "Team" tab moved into the chart, "Nhật ký" was removed, the profile opens as a dialog.
// Everyone sees what the server returns for their account; a Staff gets only their own Team.
export function PeopleWorkspace({ session }: { session: Session }) {
  const capabilities = useMemo(() => new Set(session.capabilities ?? []), [session.capabilities])
  const canCreate = capabilities.has('people_domain.add_employee')
  const canEdit = capabilities.has('people_domain.change_employee')
  const canPromote = capabilities.has('people_domain.promote_employee')
  const canManage = capabilities.has('people_domain.manage_organization') && capabilities.has('people_domain.manage_membership')
  const canManageMembership = capabilities.has('people_domain.manage_membership')
  const canImportExport = capabilities.has('people_domain.import_export_employee')
  const [employees, setEmployees] = useState<Employee[]>([])
  const [teams, setTeams] = useState<Team[]>([])
  const [leaders, setLeaders] = useState<Record<string, TeamLeader[]>>({})
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Employee | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [creatingTeam, setCreatingTeam] = useState(false)
  const [view, setView] = useState<View>('directory')
  const [search, setSearch] = useState('')
  const [teamFilter, setTeamFilter] = useState('')
  const [status, setStatus] = useState<Status>('')
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const closeEmployee = useCallback(() => setSelected(null), [])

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

  async function openEmployee(employee: Employee) {
    setError('')
    try { setSelected(await api.employee(employee.uuid)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không mở được hồ sơ.') }
  }

  async function importCsv(file?: File) {
    if (!file) return
    setError('')
    try { const result = await api.importEmployees(file); await load(); window.alert(`Đã tạo ${result.created} hồ sơ thử việc. Không tài khoản nào được tự động tạo.`) }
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
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không xuất được CSV.') }
  }

  const term = search.trim().toLocaleLowerCase('vi')
  const counts = useMemo(() => ({
    all: employees.length,
    official: employees.filter((item) => item.employment_status === 'official').length,
    probation: employees.filter((item) => item.employment_status === 'probation').length,
  }), [employees])
  const shown = employees.filter((item) => matches(item, term) && (!teamFilter || item.team === teamFilter) && (!status || item.employment_status === status))
  const groups = [
    ...teams.map((team) => ({ key: team.uuid, team, people: shown.filter((item) => item.team === team.uuid).sort(byRank) })),
    { key: 'none', team: null as Team | null, people: shown.filter((item) => !item.team || !teams.some((team) => team.uuid === item.team)).sort(byRank) },
  ].filter((group) => group.people.length > 0)
  const leaderNames = (uuid: string) => (leaders[uuid] ?? []).map((link) => link.leader_name || link.leader_code).join(', ')
  const kpis: [Status, string, number][] = [['', 'hồ sơ', counts.all], ['official', 'chính thức', counts.official], ['probation', 'thử việc', counts.probation]]

  return <section className="pp">
    <header className="pp-head">
      <div className="pp-head__title">
        <h1>Nhân sự</h1>
        <div className="pp-kpis" role="group" aria-label="Lọc theo trạng thái">
          {kpis.map(([key, label, value]) => <button key={label} type="button" aria-pressed={status === key} onClick={() => { setStatus(key); setView('directory') }}><b>{loading ? '–' : value}</b>{label}</button>)}
          <span><b>{loading ? '–' : teams.length}</b>Team</span>
        </div>
      </div>
      <div className="pp-head__tools">
        <label className="pp-search"><AppIcon name="search" /><input aria-label="Tìm nhân sự" placeholder="Tìm theo tên hoặc mã" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        {teams.length > 1 && <select className="pp-select" aria-label="Lọc theo Team" value={teamFilter} onChange={(event) => setTeamFilter(event.target.value)}><option value="">Tất cả Team</option>{teams.map((team) => <option key={team.uuid} value={team.uuid}>{team.name}</option>)}</select>}
        {canManage && <button className="secondary-button pp-btn" aria-expanded={creatingTeam} onClick={() => { setCreatingTeam((value) => !value); setView('chart') }}><AppIcon name="plus" />Thêm Team</button>}
        {canCreate && <button className="primary-button pp-btn" onClick={() => setShowCreate(true)}><AppIcon name="plus" />Thêm nhân sự</button>}
      </div>
    </header>

    <div className="pp-bar">
      <div className="pp-tabs" role="tablist" aria-label="Các chế độ xem Nhân sự">
        <button role="tab" aria-selected={view === 'directory'} onClick={() => setView('directory')}>Danh bạ</button>
        <button role="tab" aria-selected={view === 'chart'} onClick={() => setView('chart')}>Sơ đồ tổ chức</button>
      </div>
      {view === 'directory' && canImportExport && <div className="pp-csv">
        <input ref={fileInput} className="visually-hidden" type="file" accept=".csv,text/csv" onChange={(event) => void importCsv(event.target.files?.[0])} />
        <button className="secondary-button" onClick={() => fileInput.current?.click()}>Nhập CSV</button>
        <button className="secondary-button" onClick={exportCsv}>Xuất CSV</button>
      </div>}
    </div>

    {error && <div className="pp-alert" role="alert">{error}</div>}
    {creatingTeam && <CreateTeamForm onDone={async () => { setCreatingTeam(false); await load() }} onCancel={() => setCreatingTeam(false)} />}

    {view === 'directory' && <>
      {/* User 04/12/2026: no "chờ xác nhận chính thức" box here; each profile still has its confirm button. */}
      <section className="pp-dir" aria-label="Danh bạ" aria-busy={loading}>
        {loading ? <div className="pp-empty">Đang tải danh bạ…</div> : groups.length === 0 ? <div className="pp-empty">Không có nhân sự phù hợp.</div>
          : groups.map(({ key, team, people }) => <div className="pp-group" key={key} role="group" aria-label={team ? `Team ${team.name}` : 'Chưa vào Team'}>
            <div className="pp-group__head"><strong>{team ? team.name : 'Chưa vào Team'}</strong><small>{people.length} người{team ? ` · Leader ${leaderNames(team.uuid) || 'chưa gán'}` : ''}</small></div>
            {people.map((employee) => <button key={employee.uuid} className={`pp-row ${employee.can_promote ? 'pp-row--action' : ''}`} aria-pressed={selected?.uuid === employee.uuid} onClick={() => openEmployee(employee)}>
              <span className="pp-person"><span className={`pp-avatar ${employee.rank === 'leader' ? 'pp-avatar--lead' : ''}`}>{initials(employee)}</span><span><strong>{employee.display_name || 'Chưa có họ tên'}</strong><small>{employee.employee_code}</small></span></span>
              <span className="pp-cell">{['leader', 'ceo', 'manager'].includes(employee.rank ?? '') ? ({ leader: 'Leader', ceo: 'CEO', manager: 'Manager' } as Record<string, string>)[employee.rank ?? ''] : employee.job_title || 'Chưa có vị trí'}</span>
              <span><b className={`pp-status pp-status--${employee.employment_status ?? 'neutral'}`}>{employee.employment_status_label ?? 'Trong phạm vi'}</b></span>
              <span className="pp-go">{employee.can_promote ? 'Duyệt' : ''}<AppIcon name="chevronRight" /></span>
            </button>)}
          </div>)}
      </section>
    </>}

    {view === 'chart' && (loading ? <div className="pp-empty pp-empty--panel">Đang dựng sơ đồ…</div>
      : <OrganizationChart teams={teams} employees={employees} leaders={leaders} search={term} teamFilter={teamFilter} selectedUuid={selected?.uuid ?? ''} currentEmployeeUuid={session.employee_uuid ?? ''} canManage={canManage} onLeadersChanged={() => loadLeaders(teams)} onTeamChanged={load} onSelectEmployee={openEmployee} />)}

    {showCreate && <CreateEmployeeModal teams={teams} onClose={() => setShowCreate(false)} onCreated={async (employee) => { setShowCreate(false); await load(); setSelected(employee) }} />}
    {selected && <EmployeeDrawer employee={selected} teams={teams} canEdit={canEdit} canPromote={canPromote} canManageMembership={canManageMembership} onClose={closeEmployee} onChanged={async () => { const refreshed = await api.employee(selected.uuid); setSelected(refreshed); await load() }} />}
  </section>
}
