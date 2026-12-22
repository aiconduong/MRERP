import { useState } from 'react'
import type { Employee, Team, TeamLeader } from '../types'
import { AppIcon } from '../components/AppIcon'
import { MARKET_LABELS } from '../components/PlatformIcons'
import { initials, matches } from './presentation'
import { badge, btn, card, cx } from '../ui/tw'
import { Avatar } from '../ui/kit'
import { TeamEditor } from './OrganizationViews'

// User 07/12/2026: a Thị trường with several Teams branches into one card per Team (approved mockup so-do-nhanh).
// User 05/12/2026 (ADR-0142, "thể hiện rõ trưởng nhóm, tester, và khối thị trường"): Sơ đồ tổ chức as an indented tree
// Khối/Thị trường → Team (Leader) → Bộ phận → Trưởng nhóm / Chính thức / Thử việc → people. Built only from data the
// server already returns: market (PH/TH/MY), job_title, rank 'captain' (Trưởng nhóm) and employment_status.
// The market of a Team is the market most of its people have; BackOffice is its own block. Team management (gear) and
// the visibility rules are the same as the previous chart (ADR-0129).

type Unit = { key: string; label: string }
const UNITS: Record<string, Unit> = {
  'Test': { key: 'test', label: 'Bộ phận Test R&D' },
  'Ads Facebook': { key: 'fb', label: 'Bộ phận Facebook Ads' },
  'Nhân sự chạy Ads': { key: 'fb', label: 'Bộ phận Facebook Ads' },
  'Ads Google': { key: 'gg', label: 'Bộ phận Google Ads' },
  'Ads TikTok': { key: 'tt', label: 'Bộ phận TikTok Ads' },
  'Ads Shopee': { key: 'sp', label: 'Bộ phận Shopee Ads' },
  'Kế toán': { key: 'kt', label: 'Kế toán' },
  'HCNS': { key: 'hc', label: 'Hành chính - Nhân sự' },
  'Sale': { key: 'sale', label: 'Sale' },
  'Vận hành': { key: 'vh', label: 'Vận hành' },
  'Mua hàng': { key: 'mh', label: 'Mua hàng' },
  'Tech': { key: 'tech', label: 'Tech' },
}
const UNIT_ORDER = ['test', 'fb', 'gg', 'tt', 'sp', 'kt', 'hc', 'sale', 'vh', 'mh', 'tech', 'none']
const NO_UNIT: Unit = { key: 'none', label: 'Chưa có vị trí' }
const BLOCK_ORDER = ['PH', 'TH', 'MY', 'BO', '']
const blockLabel = (key: string) => key === 'BO' ? 'Khối Back Office' : key ? `Thị trường ${MARKET_LABELS[key] ?? key}` : 'Chưa gán thị trường'
const isBackoffice = (team: Team) => team.code.toUpperCase() === 'BACKOFFICE'
const name = (employee: Employee) => employee.display_name || employee.employee_code

function blockOf(team: Team, people: Employee[]) {
  if (isBackoffice(team)) return 'BO'
  const count = new Map<string, number>()
  for (const person of people) if (person.market) count.set(person.market, (count.get(person.market) ?? 0) + 1)
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
}

// One tree line: the elbow joins this row to the vertical rule of its parent list.
const elbow = 'relative before:absolute before:top-[15px] before:-left-[14px] before:h-px before:w-2.5 before:bg-line-2'
const branchList = 'relative ml-[9px] grid grid-cols-[minmax(0,1fr)] gap-0.5 border-l border-line-2 pl-[14px]'

function Person({ employee, selected, onOpen }: { employee: Employee; selected: boolean; onOpen: (employee: Employee) => void }) {
  const away = employee.employment_status === 'paused' ? 'Tạm nghỉ' : employee.employment_status === 'terminated' ? 'Nghỉ việc' : ''
  return <li className={elbow}>
    <button aria-pressed={selected} aria-label={`Mở hồ sơ ${name(employee)} (${employee.employee_code})`} onClick={() => onOpen(employee)}
      className={cx('flex w-full cursor-pointer items-center gap-2 rounded-[8px] border-0 bg-transparent px-1.5 py-1 text-left hover:bg-surface-2', selected && 'bg-primary-transparent')}>
      <Avatar name={initials(employee)} seed={employee.employee_code} size={22}/>
      <span className="min-w-0 truncate text-[13px] text-ink">{name(employee)}</span>
      {away && <b className={cx(badge(employee.employment_status), 'ml-auto shrink-0')}>{away}</b>}
    </button>
  </li>
}

function Group({ label, tone, people, selectedUuid, onOpen }: { label: string; tone: string; people: Employee[]; selectedUuid: string; onOpen: (employee: Employee) => void }) {
  if (!people.length) return null
  return <li className={elbow}>
    <span className="flex h-[30px] items-center gap-1.5 px-1.5">
      <span className={cx('size-1.5 rounded-full', tone)} aria-hidden="true"/>
      <span className="text-[11px] font-semibold tracking-[.06em] text-ink-2 uppercase">{label}</span>
      <small className="text-xs text-ink-3">{people.length}</small>
    </span>
    <ul className={branchList}>{people.map((person) => <Person key={person.uuid} employee={person} selected={selectedUuid === person.uuid} onOpen={onOpen}/>)}</ul>
  </li>
}

function UnitNode({ unit, people, selectedUuid, onOpen }: { unit: Unit; people: Employee[]; selectedUuid: string; onOpen: (employee: Employee) => void }) {
  const [open, setOpen] = useState(true)
  const captains = people.filter((person) => person.rank === 'captain')
  const rest = people.filter((person) => person.rank !== 'captain')
  const official = rest.filter((person) => person.employment_status !== 'probation')
  const probation = rest.filter((person) => person.employment_status === 'probation')
  return <li className={elbow}>
    <button aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-[30px] w-full cursor-pointer items-center gap-1.5 rounded-[8px] border-0 bg-transparent px-1.5 text-left hover:bg-surface-2">
      <span className={cx('grid text-ink-3 transition-transform duration-150', open && 'rotate-90')} aria-hidden="true"><AppIcon name="chevronRight" size={13}/></span>
      <strong className="truncate text-[13px] font-semibold text-ink uppercase tracking-[.02em]">{unit.label}</strong>
      <small className="ml-auto shrink-0 text-xs text-ink-3">{people.length} người</small>
    </button>
    {open && <ul className={branchList}>
      <Group label="Trưởng nhóm" tone="bg-primary" people={captains} selectedUuid={selectedUuid} onOpen={onOpen}/>
      <Group label="Nhân viên chính thức" tone="bg-success" people={official} selectedUuid={selectedUuid} onOpen={onOpen}/>
      <Group label="Nhân viên thử việc" tone="bg-warning" people={probation} selectedUuid={selectedUuid} onOpen={onOpen}/>
    </ul>}
  </li>
}

export function MarketTree({ teams, employees, leaders, search, teamFilter, selectedUuid, currentEmployeeUuid, canManage, onLeadersChanged, onTeamChanged, onSelectEmployee }: {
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
  onSelectEmployee: (employee: Employee) => void
}) {
  const [editing, setEditing] = useState('')
  const ceos = employees.filter((employee) => employee.rank === 'ceo')
  const leaderIds = new Set(Object.values(leaders).flat().map((link) => link.leader))
  const unitsOf = (people: Employee[]) => {
    const units = new Map<string, { unit: Unit; people: Employee[] }>()
    for (const person of people) {
      const unit = UNITS[person.job_title] ?? NO_UNIT
      units.set(unit.key, { unit, people: [...(units.get(unit.key)?.people ?? []), person] })
    }
    const ordered = [...units.values()].sort((a, b) => UNIT_ORDER.indexOf(a.unit.key) - UNIT_ORDER.indexOf(b.unit.key))
    ordered.forEach((item) => item.people.sort((a, b) => name(a).localeCompare(name(b), 'vi')))
    return ordered
  }
  const branches = teams.map((team) => {
    const all = employees.filter((employee) => employee.team === team.uuid)
    const links = leaders[team.uuid] ?? []
    const shown = all.filter((employee) => employee.rank !== 'ceo' && employee.rank !== 'leader' && !leaderIds.has(employee.uuid) && matches(employee, search))
    return { team, all, links, block: blockOf(team, all), units: unitsOf(shown), hits: all.filter((employee) => matches(employee, search)).length }
  }).filter(({ team, all, links, hits }) => (!teamFilter || team.uuid === teamFilter)
    // A Leader's Team list includes Teams whose members they cannot see; show only Teams with people in scope.
    && (canManage || all.length > 0 || links.some((link) => link.leader === currentEmployeeUuid))
    && (!search || hits > 0))
  const loose = canManage && !teamFilter ? employees.filter((employee) => !employee.team && employee.rank !== 'ceo' && matches(employee, search)) : []
  const blocks = BLOCK_ORDER.map((key) => ({ key, items: branches.filter((branch) => branch.block === key) })).filter((block) => block.items.length)
  const people = branches.reduce((sum, branch) => sum + branch.all.length, 0)
  // One bar under a parent, one drop per child: CEO → Thị trường/Khối, and again Thị trường → Team when a block has
  // several Teams (user 07/12/2026: "nhiều team thì phải rẽ nhánh từ thị trường").
  const drop = 'relative pt-6 max-md:pt-0 max-md:before:hidden max-md:after:hidden before:absolute before:top-0 before:right-0 before:left-0 before:border-t before:border-line-2 first:before:left-1/2 last:before:right-1/2 only:before:hidden after:absolute after:top-0 after:left-1/2 after:h-6 after:border-l after:border-line-2'
  const column = cx(drop, 'min-w-[260px] max-w-[360px] flex-1 basis-0 px-1.5 max-md:min-w-0 max-md:max-w-none max-md:basis-auto max-md:px-0')
  const teamColumn = cx(drop, 'w-[300px] shrink-0 px-1.5 max-md:w-auto max-md:px-0')
  const teamCard = ({ team, units, links, all }: typeof branches[number]) => <article key={team.uuid} aria-label={`Team ${team.name}`} className={cx(card, 'overflow-hidden p-2.5')}>
    <div className="flex items-center gap-2 rounded-[8px] bg-primary-transparent px-2 py-1.5">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface text-primary" aria-hidden="true"><AppIcon name="people" size={14}/></span>
      <span className="grid min-w-0 leading-tight">
        <strong className="truncate text-[13px] font-semibold text-ink uppercase">Team {team.name}</strong>
        <small className="flex min-w-0 gap-1 text-xs text-ink-2">{links.length ? <><span className="shrink-0">Leader</span>{links.map((link, index) => {
          const leader = employees.find((employee) => employee.uuid === link.leader)
          const label = `${link.leader_name || link.leader_code}${index < links.length - 1 ? ',' : ''}`
          return leader ? <button key={link.uuid} className="min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-inherit hover:text-primary hover:underline" aria-label={`Mở hồ sơ ${link.leader_name || link.leader_code} (${link.leader_code})`} onClick={() => onSelectEmployee(leader)}>{label}</button>
            : <span key={link.uuid} className="min-w-0 truncate">{label}</span>
        })}</> : 'Chưa có Leader'}</small>
      </span>
      <small className="ml-auto shrink-0 text-xs text-ink-3">{all.length} người</small>
      {canManage && <button className={cx(btn.icon, 'shrink-0')} aria-label={`Quản lý Team ${team.name}`} aria-expanded={editing === team.uuid} onClick={() => setEditing(editing === team.uuid ? '' : team.uuid)}><AppIcon name="settings" size={15}/></button>}
    </div>
    {editing === team.uuid && <div className="mt-1.5 overflow-hidden rounded-[8px] border border-line"><TeamEditor team={team} memberCount={all.length} leaders={links} candidates={employees.filter((employee) => employee.rank === 'leader' && !links.some((link) => link.leader === employee.uuid))} onLeadersChanged={onLeadersChanged} onTeamChanged={onTeamChanged} onClose={() => setEditing('')}/></div>}
    {units.length > 0 ? <ul className={branchList}>{units.map(({ unit, people: members }) => <UnitNode key={unit.key} unit={unit} people={members} selectedUuid={selectedUuid} onOpen={onSelectEmployee}/>)}</ul>
      : all.length === 0 && <p className="px-2 pt-1.5 text-[13px] text-ink-3">Chưa có thành viên.</p>}
  </article>

  if (!branches.length && !loose.length) return <p className="px-3.5 py-10 text-center text-[13px] text-ink-3">{search ? 'Không có ai khớp tìm kiếm.' : 'Chưa có Team.'}</p>
  // The CEO sits inside the scroll area so it stays centred over the whole tree when the Teams are wider than the screen.
  return <section aria-label="Sơ đồ tổ chức" className="overflow-x-auto pb-3"><div className="mx-auto grid w-max min-w-full gap-0 max-md:w-auto">
    <div className="flex justify-center">
      <span className="inline-flex items-center gap-3 rounded-xl bg-ink px-4 py-3 text-white shadow-pop dark:text-canvas">
        <span className="grid size-10 place-items-center rounded-full bg-white/12 ring-1 ring-white/20" aria-hidden="true"><AppIcon name="building" size={18}/></span>
        <span className="grid leading-tight"><strong className="text-sm font-semibold">{ceos.map(name).join(' · ') || 'CEO'}</strong><small className="text-xs opacity-70">CEO · {blocks.length} khối · {branches.length} Team · {people} nhân sự</small></span>
      </span>
    </div>
    <span className="mx-auto h-6 w-px bg-line-2" aria-hidden="true"/>
    <div className="flex w-full items-start justify-center max-md:flex-col max-md:items-stretch max-md:gap-3">
      {blocks.map((block) => {
        const header = <header aria-label={blockLabel(block.key)} className={cx(card, 'mx-auto w-fit min-w-[220px] px-4 py-2.5 text-center max-md:w-auto')}>
          <strong className="block text-sm font-semibold text-ink">{blockLabel(block.key)}</strong>
          <small className="text-xs text-ink-3">{block.items.length} Team · {block.items.reduce((sum, item) => sum + item.all.length, 0)} người</small>
        </header>
        if (block.items.length === 1) return <div key={block.key} className={column}>
          {header}
          <span className="mx-auto block h-4 w-px bg-line-2 max-md:h-2" aria-hidden="true"/>
          {teamCard(block.items[0])}
        </div>
        return <div key={block.key} className={cx(drop, 'shrink-0 px-1.5 max-md:px-0')}>
          {header}
          <span className="mx-auto block h-6 w-px bg-line-2 max-md:h-2" aria-hidden="true"/>
          <div className="flex items-start justify-center max-md:flex-col max-md:items-stretch max-md:gap-2">
            {block.items.map((item) => <div key={item.team.uuid} className={teamColumn}>{teamCard(item)}</div>)}
          </div>
        </div>
      })}
      {loose.length > 0 && <div className={column}>
        <article aria-label="Chưa vào Team" className={cx(card, 'overflow-hidden border-dashed! border-line-2! bg-surface-2 shadow-none')}>
          <header className="border-b border-line px-3.5 py-2.5"><strong className="block text-sm font-semibold text-ink">Chưa vào Team</strong><small className="text-xs text-ink-3">{loose.length} người · gán Team trong hồ sơ</small></header>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-0.5 p-2.5 [&>li]:before:hidden">{loose.map((person) => <Person key={person.uuid} employee={person} selected={selectedUuid === person.uuid} onOpen={onSelectEmployee}/>)}</ul>
        </article>
      </div>}
    </div>
  </div></section>
}
