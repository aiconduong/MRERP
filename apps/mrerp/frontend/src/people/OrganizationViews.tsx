import { useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../api'
import type { Employee, Team, TeamLeader } from '../types'
import { AppIcon } from '../components/AppIcon'
import { byRank, initials, matches, rankLabels } from './presentation'
import { alert, badge, btn, card, cx, field } from '../ui/tw'
import { Combobox } from '../ui/combobox'
import { Avatar, AvatarStack, EmptyState } from '../ui/kit'

// User 03/12/2026 (ADR-0129, phương án C): Sơ đồ tổ chức is a tree, CEO → Team → people, and replaces the "Team" tab.
// Every person opens their profile (view/edit as the server allows); HR/CEO manage each Team from its node. The data is
// what the server returned for this account, so a Staff sees only their own Team.
// Prototype: "Nhóm theo phòng ban" (off by default) only regroups the same Team cards under display-only departments.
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

  // A real tree: CEO on top, one connector bar, one branch per Team (scrolls sideways when there are many Teams).
  const branch = 'relative flex-none w-[268px] px-2 pt-6 before:absolute before:top-0 before:right-0 before:left-0 before:border-t before:border-line-2 first:before:left-1/2 last:before:right-1/2 only:before:hidden after:absolute after:top-0 after:left-1/2 after:h-6 after:border-l after:border-line-2'
  const initialsOf = (name: string) => name.split(' ').map((part) => part[0]).join('').slice(-2).toUpperCase()
  return <section aria-label="Sơ đồ tổ chức" className="grid gap-0">
    <div className="flex justify-center">
      <span className="inline-flex items-center gap-3 rounded-xl bg-ink px-4 py-3 text-white shadow-pop dark:text-canvas">
        <span className="grid size-10 place-items-center rounded-full bg-white/12 ring-1 ring-white/20" aria-hidden="true"><AppIcon name="building" size={18}/></span>
        <span className="grid leading-tight"><strong className="text-sm font-semibold">{ceos.map((item) => item.display_name || item.employee_code).join(' · ') || 'CEO'}</strong><small className="text-xs opacity-70">CEO · {branches.length} Team · {people} nhân sự</small></span>
      </span>
    </div>
    {branches.length === 0 && loose.length === 0 ? <EmptyState icon="building" title={search ? 'Không có ai khớp tìm kiếm' : 'Chưa có Team trong phạm vi của bạn'}/>
      : <>
        <span className="mx-auto h-6 w-px bg-line-2" aria-hidden="true"/>
        <div className="overflow-x-auto pb-3"><div className="mx-auto flex w-max min-w-full justify-center">
          {branches.map(({ team, all, links, members }) => {
    const official = all.filter((item) => item.employment_status === 'official').length
    const probation = all.filter((item) => item.employment_status === 'probation').length
    return <div key={team.uuid} className={branch}><article aria-label={`Team ${team.name}`} className={cx(card, 'overflow-hidden')}>
    <header className="grid gap-2.5 border-b border-line px-3.5 pt-3 pb-3">
      <span className="flex items-start justify-between gap-2">
        <span className="grid min-w-0"><strong className="truncate text-sm font-semibold text-ink">{team.name}</strong><small className="text-xs text-ink-3">{all.length} người · Leader {links.length ? links.map((link) => link.leader_name || link.leader_code).join(', ') : 'chưa gán'}</small></span>
        <span className="flex items-center gap-1.5">{links.length > 0 && <AvatarStack people={links.map((link) => ({ name: initialsOf(link.leader_name || link.leader_code || '?'), seed: link.leader_code || link.leader_name || '' }))}/>}
        {canManage && <button className={btn.icon} aria-label={`Quản lý Team ${team.name}`} aria-expanded={editing === team.uuid} onClick={() => setEditing(editing === team.uuid ? '' : team.uuid)}><AppIcon name="settings" size={15}/></button>}</span>
      </span>
      {all.length > 0 && <span className="flex h-1.5 overflow-hidden rounded-full bg-surface-2" title={`${official} chính thức · ${probation} thử việc`} aria-hidden="true"><span className="bg-success" style={{ width: `${official / all.length * 100}%` }}/><span className="bg-warning" style={{ width: `${probation / all.length * 100}%` }}/></span>}
    </header>
    {editing === team.uuid && <TeamEditor team={team} memberCount={all.length} leaders={links} candidates={employees.filter((employee) => employee.rank === 'leader' && !links.some((link) => link.leader === employee.uuid))} onLeadersChanged={onLeadersChanged} onTeamChanged={onTeamChanged} onClose={() => setEditing('')} />}
    {members.length === 0 ? <p className="px-3.5 py-4 text-[13px] text-ink-3">Chưa có thành viên.</p>
      : <ul className="grid max-h-[420px] gap-0.5 overflow-y-auto p-1.5">{members.map((employee) => <li key={employee.uuid}><MemberNode employee={employee} selected={selectedUuid === employee.uuid} onOpen={onSelectEmployee} /></li>)}</ul>}
    </article></div>
          })}
          {loose.length > 0 && <div className={branch}><article aria-label="Chưa vào Team" className={cx('rounded-[12px] border border-line bg-surface shadow-card', 'overflow-hidden border-dashed! border-line-2! bg-surface-2 shadow-none')}>
    <header className="border-b border-line px-3.5 py-3"><span className="grid"><strong className="text-sm font-semibold text-ink">Chưa vào Team</strong><small className="text-xs text-ink-3">{loose.length} người · gán Team trong hồ sơ</small></span></header>
    <ul className="grid max-h-[420px] gap-0.5 overflow-y-auto p-1.5">{loose.map((employee) => <li key={employee.uuid}><MemberNode employee={employee} selected={selectedUuid === employee.uuid} onOpen={onSelectEmployee} /></li>)}</ul>
  </article></div>}
        </div></div></>}
  </section>
}

function MemberNode({ employee, selected, onOpen }: { employee: Employee; selected: boolean; onOpen: (employee: Employee) => Promise<void> }) {
  const role = ['leader', 'ceo', 'manager'].includes(employee.rank ?? '') ? rankLabels[employee.rank ?? ''] : employee.job_title || rankLabels[employee.rank ?? 'staff'] || 'Staff'
  const short: Record<string, string> = { probation: 'Thử việc', paused: 'Tạm nghỉ', terminated: 'Nghỉ việc' }
  const lead = ['leader', 'ceo', 'manager'].includes(employee.rank ?? '')
  return <button aria-pressed={selected} aria-label={`Mở hồ sơ ${employee.display_name || employee.employee_code} (${employee.employee_code})`} onClick={() => void onOpen(employee)} className={cx('flex w-full cursor-pointer items-center gap-2.5 rounded-lg! px-2 py-1.5 text-left transition-colors hover:bg-surface-2', selected && 'bg-primary-transparent hover:bg-primary-transparent')}>
    <span className="relative"><Avatar name={initials(employee)} seed={employee.employee_code} size={30}/>{lead && <span className="absolute -right-0.5 -bottom-0.5 grid size-3.5 place-items-center rounded-full bg-primary text-white ring-2 ring-surface" aria-hidden="true"><AppIcon name="star" size={8}/></span>}</span>
    <span className="grid min-w-0 flex-1"><strong className={cx('truncate text-[13px] text-ink', lead ? 'font-semibold' : 'font-medium')}>{employee.display_name || 'Chưa có họ tên'}</strong><small className="truncate text-xs text-ink-3">{role}</small></span>
    {employee.employment_status && short[employee.employment_status] && <b className={badge(employee.employment_status)}>{short[employee.employment_status]}</b>}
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
  return <form className={cx(card, 'flex flex-wrap items-end gap-3 p-4')} onSubmit={submit} aria-label="Thêm Team">
    <label className={cx(field.label, 'w-40')}>Mã Team<input className={field.input} value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })} required autoFocus /></label>
    <label className={cx(field.label, 'min-w-56 flex-1')}>Tên Team<input className={field.input} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required /></label>
    <span className="flex gap-2"><button type="button" className={btn.light} onClick={onCancel}>Hủy</button><button className={btn.primary} disabled={busy}>{busy ? 'Đang thêm…' : 'Thêm Team'}</button></span>
    {error && <p className={cx(alert.error, 'basis-full')} role="alert">{error}</p>}
  </form>
}

export function TeamEditor({ team, memberCount, leaders, candidates, onLeadersChanged, onTeamChanged, onClose }: {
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

  return <div role="group" aria-label={`Quản lý Team ${team.name}`} className="grid gap-3 border-b border-line bg-surface-2 p-3.5">
    <div className="grid grid-cols-[80px_minmax(0,1fr)] items-end gap-2">
      <label className={field.label}>Mã<input className={cx(field.input, 'h-8')} aria-label="Mã Team" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })} /></label>
      <label className={field.label}>Tên Team<input className={cx(field.input, 'h-8')} aria-label="Tên Team" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
      <button className={cx(btn.sm, 'col-span-2 justify-self-start')} disabled={busy !== '' || !form.code.trim() || !form.name.trim() || (form.code === team.code && form.name === team.name)} onClick={() => run('save', async () => { await api.updateTeam(team.uuid, form); await onTeamChanged() })}>Lưu</button>
    </div>
    <div className="grid gap-1.5">
      <span className="text-[13px] font-medium text-ink">Leader</span>
      <span className="flex flex-wrap gap-1.5">{leaders.length === 0 ? <em className="text-[13px] text-ink-3">Chưa có Leader</em> : leaders.map((link) => <span key={link.uuid} className="inline-flex items-center gap-1 rounded bg-primary-transparent py-0.5 pr-1 pl-2 text-xs font-medium text-primary">{link.leader_name || link.leader_code}<button className="grid size-4 cursor-pointer place-items-center rounded-full! hover:bg-primary/15" aria-label={`Gỡ ${link.leader_name || link.leader_code}`} disabled={busy !== ''} onClick={() => run(`remove-${link.leader}`, async () => { await api.removeLeader(team.uuid, link.leader); await onLeadersChanged() })}><AppIcon name="close" size={12}/></button></span>)}</span>
      <span className="flex flex-wrap gap-2"><Combobox
        wrapperClassName="min-w-40 flex-1"
        className={cx(field.select, 'h-8 pr-8 pl-9 text-[13px]')}
        aria-label={`Chọn Leader cho ${team.name}`}
        placeholder="Chọn nhân sự cấp Leader"
        display={leader ? (() => { const item = candidates.find((c) => c.uuid === leader); return item ? (item.display_name || item.employee_code) : '' })() : ''}
        value={leader || 'none'}
        groups={[{
          label: 'Nhân sự',
          options: [
            { value: 'none', label: 'Chọn nhân sự cấp Leader' },
            ...candidates.map((item) => ({ value: item.uuid, label: item.display_name || item.employee_code, keywords: `${item.employee_code} ${item.team_name ?? ''}` })),
          ],
        }]}
        onValueChange={(val) => setLeader(val === 'none' || !val ? '' : val)}
      /><button className={btn.sm} disabled={busy !== '' || !leader} onClick={() => run('add', async () => { await api.addLeader(team.uuid, leader); setLeader(''); await onLeadersChanged() })}>Gán Leader</button></span>
    </div>
    <div className="flex items-center justify-between gap-2">
      <button className={cx(btn.link, 'text-danger!')} disabled={busy !== '' || !archivable} title={archivable ? undefined : 'Chuyển hết nhân sự và gỡ Leader trước'} onClick={() => { if (window.confirm(`Lưu trữ Team ${team.name}? Team sẽ không còn trong danh sách hoạt động.`)) void run('archive', async () => { await api.archiveTeam(team.uuid); onClose(); await onTeamChanged() }) }}><AppIcon name="archive" size={15}/>Lưu trữ Team</button>
      <button className={btn.sm} onClick={onClose}>Xong</button>
    </div>
    {!archivable && <small className={field.hint}>Chỉ lưu trữ được Team không còn nhân sự và Leader.</small>}
    {error && <p className={alert.error} role="alert">{error}</p>}
  </div>
}
