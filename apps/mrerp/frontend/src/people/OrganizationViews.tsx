import { useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../api'
import type { Employee, Team, TeamLeader } from '../types'
import { AppIcon } from '../components/AppIcon'
import { byRank, initials, matches, rankLabels } from './presentation'

// User 03/12/2026 (ADR-0129, phương án C): Sơ đồ tổ chức is a tree, CEO → Team → people, and replaces the "Team" tab.
// Every person opens their profile (view/edit as the server allows); HR/CEO manage each Team from its node. The data is
// what the server returned for this account, so a Staff sees only their own Team.
export function OrganizationChart({ teams, employees, leaders, search, teamFilter, selectedUuid, currentEmployeeUuid, canManage, onLeadersChanged, onTeamChanged, onSelectEmployee }: {
  teams: Team[]
  employees: Employee[]
  leaders: Record<string, TeamLeader[]>
  search: string
  teamFilter: string
  selectedUuid: string
  currentEmployeeUuid: string
  canManage: boolean
  onLeadersChanged: () => Promise<void>
  onTeamChanged: () => Promise<void>
  onSelectEmployee: (employee: Employee) => Promise<void>
}) {
  const [editing, setEditing] = useState('')
  const ceos = employees.filter((employee) => employee.rank === 'ceo')
  const branches = teams.map((team) => {
    const all = employees.filter((employee) => employee.team === team.uuid)
    const links = leaders[team.uuid] ?? []
    return { team, all, links, members: all.filter((employee) => matches(employee, search)).sort(byRank) }
  }).filter(({ team, all, links, members }) => (!teamFilter || team.uuid === teamFilter)
    // A Leader's Team list includes Teams whose members they cannot see; show only Teams with people in scope.
    && (canManage || all.length > 0 || links.some((link) => link.leader === currentEmployeeUuid))
    && (!search || members.length > 0))
  const loose = canManage && !teamFilter ? employees.filter((employee) => !employee.team && employee.rank !== 'ceo' && matches(employee, search)).sort(byRank) : []
  const people = branches.reduce((sum, branch) => sum + branch.all.length, 0)

  return <section className="pp-tree" aria-label="Sơ đồ tổ chức">
    <div className="pp-tree__root">
      <span className="pp-node pp-node--root">
        <span className="pp-node__mark" aria-hidden="true"><AppIcon name="building" /></span>
        <span className="pp-node__text"><strong>{ceos.map((item) => item.display_name || item.employee_code).join(' · ') || 'CEO'}</strong><small>CEO · {branches.length} Team · {people} nhân sự</small></span>
      </span>
    </div>
    {branches.length === 0 && loose.length === 0 ? <div className="pp-empty">{search ? 'Không có ai khớp tìm kiếm.' : 'Chưa có Team trong phạm vi của bạn.'}</div>
      : <div className="pp-tree__branches" style={{ ['--pp-branches' as string]: branches.length + (loose.length ? 1 : 0) }}>
        {branches.map(({ team, all, links, members }) => <article className="pp-branch" key={team.uuid} aria-label={`Team ${team.name}`}>
          <header className="pp-team-node">
            <span className="pp-node__text"><strong>{team.name}</strong><small>{all.length} người · Leader {links.length ? links.map((link) => link.leader_name || link.leader_code).join(', ') : 'chưa gán'}</small></span>
            {canManage && <button className="pp-icon-btn" aria-label={`Quản lý Team ${team.name}`} aria-expanded={editing === team.uuid} onClick={() => setEditing(editing === team.uuid ? '' : team.uuid)}><AppIcon name="settings" /></button>}
          </header>
          {editing === team.uuid && <TeamEditor team={team} memberCount={all.length} leaders={links} candidates={employees.filter((employee) => employee.rank === 'leader' && !links.some((link) => link.leader === employee.uuid))} onLeadersChanged={onLeadersChanged} onTeamChanged={onTeamChanged} onClose={() => setEditing('')} />}
          {members.length === 0 ? <p className="pp-branch__empty">Chưa có thành viên.</p>
            : <ul className="pp-branch__people">{members.map((employee) => <li key={employee.uuid}><MemberNode employee={employee} selected={selectedUuid === employee.uuid} onOpen={onSelectEmployee} /></li>)}</ul>}
        </article>)}
        {loose.length > 0 && <article className="pp-branch pp-branch--loose" aria-label="Chưa vào Team">
          <header className="pp-team-node"><span className="pp-node__text"><strong>Chưa vào Team</strong><small>{loose.length} người · gán Team trong hồ sơ</small></span></header>
          <ul className="pp-branch__people">{loose.map((employee) => <li key={employee.uuid}><MemberNode employee={employee} selected={selectedUuid === employee.uuid} onOpen={onSelectEmployee} /></li>)}</ul>
        </article>}
      </div>}
  </section>
}

function MemberNode({ employee, selected, onOpen }: { employee: Employee; selected: boolean; onOpen: (employee: Employee) => Promise<void> }) {
  const role = ['leader', 'ceo', 'manager'].includes(employee.rank ?? '') ? rankLabels[employee.rank ?? ''] : employee.job_title || rankLabels[employee.rank ?? 'staff'] || 'Staff'
  const short: Record<string, string> = { probation: 'Thử việc', paused: 'Tạm nghỉ', terminated: 'Nghỉ việc' }
  return <button className="pp-node pp-member" aria-pressed={selected} aria-label={`Mở hồ sơ ${employee.display_name || employee.employee_code} (${employee.employee_code})`} onClick={() => void onOpen(employee)}>
    <span className={`pp-avatar ${employee.rank === 'leader' ? 'pp-avatar--lead' : ''}`}>{initials(employee)}</span>
    <span className="pp-node__text"><strong>{employee.display_name || 'Chưa có họ tên'}</strong><small>{role}</small></span>
    {employee.employment_status && short[employee.employment_status] && <b className={`pp-status pp-status--${employee.employment_status}`}>{short[employee.employment_status]}</b>}
  </button>
}

export function CreateTeamForm({ onDone, onCancel }: { onDone: () => Promise<void>; onCancel: () => void }) {
  const [form, setForm] = useState({ code: '', name: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true); setError('')
    try { await api.createTeam(form); await onDone() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không tạo được Team.') }
    finally { setBusy(false) }
  }
  return <form className="pp-inline-form pp-inline-form--panel" onSubmit={submit} aria-label="Thêm Team">
    <label>Mã Team<input value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })} required autoFocus /></label>
    <label>Tên Team<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required /></label>
    <span className="pp-inline-form__actions"><button type="button" className="secondary-button" onClick={onCancel}>Hủy</button><button className="primary-button" disabled={busy}>{busy ? 'Đang thêm…' : 'Thêm Team'}</button></span>
    {error && <p className="pp-alert" role="alert">{error}</p>}
  </form>
}

function TeamEditor({ team, memberCount, leaders, candidates, onLeadersChanged, onTeamChanged, onClose }: {
  team: Team
  memberCount: number
  leaders: TeamLeader[]
  candidates: Employee[]
  onLeadersChanged: () => Promise<void>
  onTeamChanged: () => Promise<void>
  onClose: () => void
}) {
  const [form, setForm] = useState({ code: team.code, name: team.name })
  const [leader, setLeader] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  async function run(key: string, action: () => Promise<unknown>) {
    setBusy(key); setError('')
    try { await action() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không thể hoàn tất thao tác.') }
    finally { setBusy('') }
  }
  const archivable = memberCount === 0 && leaders.length === 0

  return <div className="pp-editor" role="group" aria-label={`Quản lý Team ${team.name}`}>
    <div className="pp-inline-form pp-inline-form--tight">
      <label>Mã<input aria-label="Mã Team" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })} /></label>
      <label>Tên Team<input aria-label="Tên Team" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
      <span className="pp-inline-form__actions"><button className="secondary-button" disabled={busy !== '' || !form.code.trim() || !form.name.trim() || (form.code === team.code && form.name === team.name)} onClick={() => run('save', async () => { await api.updateTeam(team.uuid, form); await onTeamChanged() })}>Lưu</button></span>
    </div>
    <div className="pp-editor__block">
      <span className="pp-label">Leader</span>
      <span className="pp-tags">{leaders.length === 0 ? <em>Chưa có Leader</em> : leaders.map((link) => <span className="pp-tag" key={link.uuid}>{link.leader_name || link.leader_code}<button aria-label={`Gỡ ${link.leader_name || link.leader_code}`} disabled={busy !== ''} onClick={() => run(`remove-${link.leader}`, async () => { await api.removeLeader(team.uuid, link.leader); await onLeadersChanged() })}><AppIcon name="close" /></button></span>)}</span>
      <span className="pp-inline-row"><select className="pp-select" aria-label={`Chọn Leader cho ${team.name}`} value={leader} onChange={(event) => setLeader(event.target.value)}><option value="">Chọn nhân sự cấp Leader</option>{candidates.map((item) => <option key={item.uuid} value={item.uuid}>{item.display_name || item.employee_code}</option>)}</select><button className="secondary-button" disabled={busy !== '' || !leader} onClick={() => run('add', async () => { await api.addLeader(team.uuid, leader); setLeader(''); await onLeadersChanged() })}>Gán Leader</button></span>
    </div>
    <div className="pp-editor__foot">
      <button className="pp-danger-link" disabled={busy !== '' || !archivable} title={archivable ? undefined : 'Chuyển hết nhân sự và gỡ Leader trước'} onClick={() => { if (window.confirm(`Lưu trữ Team ${team.name}? Team sẽ không còn trong danh sách hoạt động.`)) void run('archive', async () => { await api.archiveTeam(team.uuid); onClose(); await onTeamChanged() }) }}><AppIcon name="archive" />Lưu trữ Team</button>
      <button className="secondary-button" onClick={onClose}>Xong</button>
    </div>
    {!archivable && <small className="pp-editor__note">Chỉ lưu trữ được Team không còn nhân sự và Leader.</small>}
    {error && <p className="pp-alert" role="alert">{error}</p>}
  </div>
}
