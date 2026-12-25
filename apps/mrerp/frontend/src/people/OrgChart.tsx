import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import type { Employee, Team, TeamLeader } from '../types'
import { AppIcon } from '../components/AppIcon'
type IconName = Parameters<typeof AppIcon>[0]['name']
import { MARKET_LABELS } from '../components/PlatformIcons'
import { initials, inTeam, matches, placesOf, titleOf } from './presentation'
import { alert, btn, card, cx, field } from '../ui/tw'
import { Combobox } from '../ui/combobox'
import { Avatar, Select } from '../ui/kit'
import './orgchart.css'

// User 09/12/2026 (ADR-0147): Sơ đồ tổ chức rebuilt.
// - Only people at work (Chính thức, Thử việc); Tạm nghỉ and Nghỉ việc are hidden.
// - Thị trường → Nhóm (Team, or several Teams with the same "Nhóm": Trend Ads + Trend Test = Trend) → khối → people.
//   A Team splits into khối by its "Chia khối" setting: Ads/Test (by job title Test) or Google/Facebook (by Ads Google /
//   Ads Facebook; anyone else, e.g. a tester, is placed by HR or the Leader).
// - Four views of the same tree, like Lark: Sơ đồ dọc, Mindmap ngang, Dàn ý, Lưới thẻ khối. Folding a branch folds it in
//   every view. Connectors only where they carry meaning (CEO → market; the mindmap's branches).
// - The gear of a Team: its Leader changes the logo and the khối of a person; HR/CEO also name, Nhóm, Chia khối,
//   Leaders and archive.

type View = 'tree' | 'mindmap' | 'outline' | 'grid'
const VIEWS: readonly (readonly [View, string, IconName])[] = [['tree', 'Sơ đồ dọc', 'building'], ['mindmap', 'Mindmap ngang', 'share'], ['outline', 'Dàn ý', 'menu'], ['grid', 'Lưới thẻ khối', 'kanban']]
const SPLITS: Record<string, { label: string; blocks: [string, string][] }> = {
  '': { label: 'Không chia', blocks: [] },
  ads_test: { label: 'Ads / Test', blocks: [['ads', 'Ads'], ['test', 'Test']] },
  google_facebook: { label: 'Google / Facebook', blocks: [['google', 'Google'], ['facebook', 'Facebook']] },
}
const MARKET_ORDER = ['PH', 'TH', 'MY', 'BO', '']
const marketLabel = (key: string) => key === 'BO' ? 'Back Office' : key ? MARKET_LABELS[key] ?? key : 'Chưa gán thị trường'
const nameOf = (employee: Employee) => employee.display_name || employee.employee_code
const atWork = (employee: Employee) => !employee.employment_status || employee.employment_status === 'official' || employee.employment_status === 'probation'

// ADR-0168: `also` = people shown here a second time (Kiêm): their second Team, or the khối of their second title.
type Block = { id: string; label: string; team: Team; people: Employee[]; also: Set<string>; unset?: boolean }
type Unit = { id: string; label: string; teams: Team[]; logo: string | null; leaders: TeamLeader[]; blocks: Block[]; count: number; split: boolean }
type Market = { id: string; key: string; label: string; units: Unit[]; count: number }

/** Automatic khối of a person, or the one HR/Leader chose. '' = cannot tell (shown under "Chưa chọn khối"). */
function blockOf(team: Team, employee: Employee) {
  const split = team.block_split ?? ''
  const allowed = SPLITS[split]?.blocks.map(([key]) => key) ?? []
  if (employee.org_block && allowed.includes(employee.org_block)) return employee.org_block
  if (split === 'ads_test') return employee.job_title === 'Test' ? 'test' : 'ads'
  // User 09/12/2026: Thái Lan and Malaysia have exactly two khối, no third one. Anyone the job title does not place
  // (e.g. a tester) is in Facebook until HR or the Leader moves them to Google in the gear.
  if (split === 'google_facebook') return employee.job_title === 'Ads Google' ? 'google' : 'facebook'
  return ''
}

/** The khối a person stands in: both Ads and Test for someone who does both, the main one first. */
function blocksOf(team: Team, employee: Employee) {
  const main = blockOf(team, employee)
  if (team.block_split !== 'ads_test' || !employee.second_job_title) return [main]
  return [main, main === 'test' ? 'ads' : 'test']
}
const alsoIn = (team: Team, people: Employee[]) => people.filter((person) => person.team !== team.uuid).map((person) => person.uuid)

function sortPeople(people: Employee[]) {
  return [...people].sort((a, b) => Number(b.rank === 'captain') - Number(a.rank === 'captain') || nameOf(a).localeCompare(nameOf(b), 'vi'))
}

function teamBlocks(team: Team, people: Employee[]): Block[] {
  const split = team.block_split ?? ''
  if (!split) return [{ id: `b:${team.uuid}`, label: team.name, team, people: sortPeople(people), also: new Set(alsoIn(team, people)) }]
  const blocks: Block[] = SPLITS[split].blocks.map(([key, label]) => ({ id: `b:${team.uuid}:${key}`, label: `${team.name} ${label}`, team, people: sortPeople(people.filter((person) => blocksOf(team, person).includes(key))), also: new Set([...alsoIn(team, people), ...people.filter((person) => blockOf(team, person) !== key).map((person) => person.uuid)]) }))
  const unset = people.filter((person) => !blockOf(team, person))
  if (unset.length) blocks.push({ id: `b:${team.uuid}:unset`, label: 'Chưa chọn khối', team, people: sortPeople(unset), also: new Set(alsoIn(team, unset)), unset: true })
  return blocks
}

export function buildOrg({ teams, employees, leaders, search, teamFilter }: { teams: Team[]; employees: Employee[]; leaders: Record<string, TeamLeader[]>; search: string; teamFilter: string }) {
  const leaderIds = new Set(Object.values(leaders).flat().map((link) => link.leader))
  const working = employees.filter(atWork)
  const units = new Map<string, Unit & { market: string; members: Set<string> }>()
  for (const team of teams) {
    if (teamFilter && team.uuid !== teamFilter) continue
    const members = working.filter((employee) => inTeam(employee, team.uuid))
    const count = new Map<string, number>()
    for (const person of members) { const at = placesOf(person).find((place) => place.team === team.uuid)?.market; if (at) count.set(at, (count.get(at) ?? 0) + 1) }
    const market = team.code.toUpperCase() === 'BACKOFFICE' ? 'BO' : [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
    const people = members.filter((employee) => employee.rank !== 'ceo' && employee.rank !== 'leader' && !leaderIds.has(employee.uuid) && matches(employee, search))
    const group = (team.group_name ?? '').trim()
    const key = `u:${market}:${(group || team.uuid).toLocaleLowerCase('vi')}`
    const unit = units.get(key) ?? { id: key, market, label: group || team.name, teams: [], logo: null, leaders: [], blocks: [], count: 0, split: false, members: new Set<string>() }
    unit.teams.push(team)
    unit.logo = unit.logo ?? team.logo_url ?? null
    unit.leaders.push(...(leaders[team.uuid] ?? []).filter((link) => !unit.leaders.some((item) => item.leader === link.leader)))
    for (const person of members) unit.members.add(person.uuid)
    unit.count = unit.members.size
    unit.blocks.push(...teamBlocks(team, people))
    units.set(key, unit)
  }
  const list = [...units.values()].map((unit) => {
    // Several Teams under one Nhóm: each Team is a khối, whatever its own split (Trend = Trend Ads + Trend Test).
    if (unit.teams.length > 1) unit.blocks = unit.teams.map((team) => { const own = [...new Set(unit.blocks.filter((block) => block.team.uuid === team.uuid).flatMap((block) => block.people))]; return { id: `b:${team.uuid}`, label: team.name, team, people: sortPeople(own), also: new Set(alsoIn(team, own)) } })
    unit.blocks = unit.blocks.filter((block) => block.people.length || (!search && !block.unset && unit.blocks.length > 1))
    unit.split = unit.blocks.length > 1 || unit.blocks.some((block) => block.label !== unit.label)
    return unit
  }).filter((unit) => !search || unit.blocks.some((block) => block.people.length))
  const markets: Market[] = MARKET_ORDER.map((key) => {
    const items = list.filter((unit) => unit.market === key).sort((a, b) => a.label.localeCompare(b.label, 'vi'))
    return { id: `m:${key}`, key, label: marketLabel(key), units: items, count: new Set(items.flatMap((unit) => [...unit.members])).size }
  }).filter((market) => market.units.length)
  // Someone in two markets counts once in the company.
  return { markets, people: new Set(list.flatMap((unit) => [...unit.members])).size, teams: list.reduce((sum, unit) => sum + unit.teams.length, 0) }
}

export function TeamLogo({ src, name, size = 32 }: { src?: string | null; name: string; size?: number }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [src])
  const letters = name.split(/\s+/).filter(Boolean).map((part) => part[0]).join('').slice(0, 2).toUpperCase()
  return src && !broken ? <img src={src} alt="" onError={() => setBroken(true)} className="shrink-0 rounded-lg bg-surface object-cover ring-1 ring-line" style={{ width: size, height: size }}/>
    : <span aria-hidden="true" className="grid shrink-0 place-items-center rounded-lg bg-primary-transparent font-semibold text-primary" style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}>{letters || 'T'}</span>
}

type Ctx = {
  collapsed: Set<string>
  toggle: (id: string) => void
  selectedUuid: string
  onOpen: (employee: Employee) => void
  gear: (team: Team) => ReactNode
  employees: Employee[]
  leadersOf: (team: Team) => TeamLeader[]
}

function Chevron({ open }: { open: boolean }) {
  return <span className={cx('grid text-ink-3 transition-transform duration-150', open && 'rotate-90')} aria-hidden="true"><AppIcon name="chevronRight" size={13}/></span>
}

function PersonRow({ employee, ctx, compact = false, also = false }: { employee: Employee; ctx: Ctx; compact?: boolean; also?: boolean }) {
  const selected = ctx.selectedUuid === employee.uuid
  return <button type="button" aria-pressed={selected} aria-label={`Mở hồ sơ ${nameOf(employee)} (${employee.employee_code})`} onClick={() => ctx.onOpen(employee)}
    className={cx('flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md! px-1.5 text-left transition-colors hover:bg-surface-2', compact ? 'h-7' : 'h-8', selected && 'bg-primary-transparent hover:bg-primary-transparent')}>
    <Avatar name={initials(employee)} seed={employee.employee_code} size={compact ? 20 : 24}/>
    <span className="min-w-0 truncate text-[13px] text-ink">{nameOf(employee)}</span>
    {employee.rank === 'captain' && <span className="shrink-0 rounded bg-primary-transparent px-1.5 text-[10.5px] font-semibold text-primary">Trưởng nhóm</span>}
    {also && <span className="shrink-0 rounded bg-surface-2 px-1.5 text-[10.5px] font-semibold text-ink-2 ring-1 ring-line ring-inset" title={`${employee.team_name ?? ''} · ${titleOf(employee)}`}>Kiêm</span>}
    {employee.employment_status === 'probation' && <span className="ml-auto shrink-0 rounded bg-warning-transparent px-1.5 text-[10.5px] font-semibold text-warning">Thử việc</span>}
  </button>
}

function LeaderLine({ unit, ctx, links = unit.leaders }: { unit: Unit; ctx: Ctx; links?: TeamLeader[] }) {
  // User 09/12/2026: a Team without a Leader shows nothing here (no "Chưa có Leader").
  if (!links.length) return null
  return <small className="flex min-w-0 gap-1 text-xs text-ink-2"><span className="shrink-0 text-ink-3">Leader</span>{links.map((link, index) => {
    const leader = ctx.employees.find((employee) => employee.uuid === link.leader)
    const label = `${link.leader_name || link.leader_code}${index < links.length - 1 ? ',' : ''}`
    return leader ? <button key={link.uuid} type="button" className="min-w-0 cursor-pointer truncate text-left hover:text-primary hover:underline" aria-label={`Mở hồ sơ ${link.leader_name || link.leader_code}`} onClick={() => ctx.onOpen(leader)}>{label}</button>
      : <span key={link.uuid} className="min-w-0 truncate">{label}</span>
  })}</small>
}

function UnitHead({ unit, ctx, toggle = true }: { unit: Unit; ctx: Ctx; toggle?: boolean }) {
  const open = !ctx.collapsed.has(unit.id)
  return <div className="flex items-center gap-2.5">
    <TeamLogo src={unit.logo} name={unit.label} size={34}/>
    <span className="grid min-w-0 flex-1 leading-tight">
      <span className="flex min-w-0 items-center gap-1.5"><strong className="truncate text-[14px] font-semibold text-ink">{unit.label}</strong><small className="shrink-0 text-xs text-ink-3 tabular-nums">{unit.count} người</small></span>
      <LeaderLine unit={unit} ctx={ctx}/>
    </span>
    {unit.teams.length === 1 && ctx.gear(unit.teams[0])}
    {toggle && <button type="button" className={btn.icon} aria-expanded={open} aria-label={`${open ? 'Thu gọn' : 'Mở'} ${unit.label}`} onClick={() => ctx.toggle(unit.id)}><Chevron open={open}/></button>}
  </div>
}

function BlockList({ block, ctx, showHead, compact }: { block: Block; ctx: Ctx; showHead: boolean; compact?: boolean }) {
  const open = !ctx.collapsed.has(block.id)
  return <section aria-label={block.label} className="grid gap-0.5">
    {showHead && <button type="button" aria-expanded={open} onClick={() => ctx.toggle(block.id)} className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md! px-1.5 text-left hover:bg-surface-2">
      <Chevron open={open}/>
      <span className={cx('truncate text-[11.5px] font-semibold tracking-[.05em] uppercase', block.unset ? 'text-warning' : 'text-ink-2')}>{block.label}</span>
      <small className="text-xs text-ink-3 tabular-nums">{block.people.length}</small>
    </button>}
    {(open || !showHead) && (block.people.length ? <div className={cx('grid gap-px', showHead && 'pl-3')}>{block.people.map((person) => <PersonRow key={person.uuid} employee={person} ctx={ctx} also={block.also.has(person.uuid)} compact={compact}/>)}</div>
      : <p className={cx('px-1.5 py-1 text-xs text-ink-3', showHead && 'pl-4')}>Chưa có ai.</p>)}
  </section>
}

function blockGear(unit: Unit, block: Block, ctx: Ctx) {
  return unit.teams.length > 1 ? ctx.gear(block.team) : null
}

/* ── View 1: Sơ đồ dọc. CEO → thị trường → nhóm → khối, each level side by side under its parent (user 09/12/2026:
   "Trend và Sàn phải nằm 2 bên EDU", "chung 1 khung thì là 1 khối"): every khối is its own card. ── */
// One bar under a parent, one drop per child.
const drop = 'relative pt-5 max-md:pt-0 max-md:before:hidden max-md:after:hidden before:absolute before:top-0 before:right-0 before:left-0 before:border-t-[1.5px] before:border-line-2 first:before:left-1/2 last:before:right-1/2 only:before:hidden after:absolute after:top-0 after:left-1/2 after:h-5 after:border-l-[1.5px] after:border-line-2'
const stem = 'mx-auto block h-5 w-[1.5px] bg-line-2 max-md:h-2'
const row = 'flex items-start justify-center max-md:flex-col max-md:items-stretch max-md:gap-2'

/** The first nhóm sits in the middle, the next ones alternate left and right (Sàn | EDU | Trend). */
function centred<T>(items: T[]) {
  const out: T[] = []
  items.forEach((item, index) => { if (index % 2) out.unshift(item); else out.push(item) })
  return out
}

function BlockCard({ unit, block, ctx, title }: { unit: Unit; block: Block; ctx: Ctx; title?: ReactNode }) {
  return <article aria-label={block.label} className={cx(card, 'grid w-[236px] content-start gap-1.5 p-2.5 max-md:w-auto', block.unset && 'border-dashed! border-warning/60! bg-surface-2 shadow-none')}>
    {title ?? <div className="flex items-center gap-1.5 px-1">
      <strong className={cx('min-w-0 flex-1 truncate text-[12.5px] font-semibold tracking-[.03em] uppercase', block.unset ? 'text-warning' : 'text-ink')}>{block.label}</strong>
      <small className="shrink-0 text-xs text-ink-3 tabular-nums">{block.people.length}</small>
      {blockGear(unit, block, ctx)}
    </div>}
    {unit.teams.length > 1 && ctx.leadersOf(block.team).length > 0 && <span className="px-1"><LeaderLine unit={unit} ctx={ctx} links={ctx.leadersOf(block.team)}/></span>}
    <div className="grid gap-px border-t border-line pt-1.5">{block.people.length ? block.people.map((person) => <PersonRow key={person.uuid} employee={person} ctx={ctx} also={block.also.has(person.uuid)} compact/>) : <p className="px-1.5 py-1 text-xs text-ink-3">Chưa có ai.</p>}</div>
  </article>
}

function TreeView({ markets, ctx }: { markets: Market[]; ctx: Ctx }) {
  return <div className={row}>
    {markets.map((market) => {
      const open = !ctx.collapsed.has(market.id)
      return <div key={market.id} className={cx(drop, 'shrink-0 px-3 max-md:px-0')}>
        <button type="button" aria-expanded={open} onClick={() => ctx.toggle(market.id)} className="mx-auto flex w-fit cursor-pointer items-center gap-2 rounded-full! border border-ink bg-ink px-4 py-1.5 text-white shadow-xs hover:bg-ink/90 dark:text-canvas">
          <strong className="text-[13px] font-semibold">{market.label}</strong><small className="text-xs opacity-70 tabular-nums">{market.units.length} nhóm · {market.count} người</small><Chevron open={open}/>
        </button>
        {open && <><span className={stem} aria-hidden="true"/><div className={row}>{centred(market.units).map((unit) => {
          const unitOpen = !ctx.collapsed.has(unit.id)
          // A nhóm without khối is a single card: its head and its people together.
          if (!unit.split) return <div key={unit.id} className={cx(drop, 'shrink-0 px-1.5 max-md:px-0')}>
            <BlockCard unit={unit} block={unit.blocks[0] ?? { id: unit.id, label: unit.label, team: unit.teams[0], people: [], also: new Set<string>() }} ctx={ctx}
              title={<div className="pb-1"><UnitHead unit={unit} ctx={ctx} toggle={false}/></div>}/>
          </div>
          return <div key={unit.id} className={cx(drop, 'shrink-0 px-1.5 max-md:px-0')}>
            <div className={cx(card, 'mx-auto w-fit min-w-[236px] p-2.5 max-md:w-auto')}><UnitHead unit={unit} ctx={ctx}/></div>
            {unitOpen && <><span className={stem} aria-hidden="true"/><div className={row}>{unit.blocks.map((block) => <div key={block.id} className={cx(drop, 'shrink-0 px-1 max-md:px-0')}><BlockCard unit={unit} block={block} ctx={ctx}/></div>)}</div></>}
          </div>
        })}</div></>}
      </div>
    })}
  </div>
}

/* ── View 2: Mindmap ngang. Root on the left, branches to the right; people sit in a list at the end of a khối. ── */
function MindNode({ children, kids }: { children: ReactNode; kids?: ReactNode[] }) {
  return <div className="flex items-center">
    {children}
    {kids && kids.length > 0 && <div className="oc-kids">{kids.map((kid, index) => <div key={index} className="oc-kid">{kid}</div>)}</div>}
  </div>
}
function MindPill({ label, sub, open, onToggle, strong, logo, extra }: { label: string; sub: string; open?: boolean; onToggle?: () => void; strong?: boolean; logo?: ReactNode; extra?: ReactNode }) {
  return <span className={cx('inline-flex shrink-0 items-center gap-2 rounded-xl border px-3 py-1.5', strong ? 'border-ink bg-ink text-white dark:text-canvas' : 'border-line bg-surface shadow-xs')}>
    {logo}
    <span className="grid leading-tight"><b className="text-[13px] font-semibold whitespace-nowrap">{label}</b><small className={cx('text-[11.5px] whitespace-nowrap', strong ? 'opacity-70' : 'text-ink-3')}>{sub}</small></span>
    {extra}
    {onToggle && <button type="button" aria-expanded={open} aria-label={`${open ? 'Thu gọn' : 'Mở'} ${label}`} onClick={onToggle} className={cx('grid size-6 cursor-pointer place-items-center rounded-full!', strong ? 'hover:bg-white/15' : 'hover:bg-surface-2')}><span className={cx('grid transition-transform duration-150', open ? 'rotate-180' : '')}><AppIcon name="chevronRight" size={13}/></span></button>}
  </span>
}
function MindmapView({ markets, ceo, total, ctx }: { markets: Market[]; ceo: string; total: number; ctx: Ctx }) {
  const people = (block: Block) => <div className="grid w-[220px] gap-px rounded-xl border border-line bg-surface p-1.5 shadow-xs">{block.people.length ? block.people.map((person) => <PersonRow key={person.uuid} employee={person} ctx={ctx} also={block.also.has(person.uuid)} compact/>) : <p className="px-1.5 py-1 text-xs text-ink-3">Chưa có ai.</p>}</div>
  const blockNode = (unit: Unit, block: Block) => {
    const open = !ctx.collapsed.has(block.id)
    return <MindNode kids={open ? [people(block)] : []}><MindPill label={block.label} sub={`${block.people.length} người`} open={open} onToggle={() => ctx.toggle(block.id)} extra={blockGear(unit, block, ctx)}/></MindNode>
  }
  const unitNode = (unit: Unit) => {
    const open = !ctx.collapsed.has(unit.id)
    const head = <MindPill label={unit.label} sub={`${unit.count} người${unit.leaders.length ? ` · ${unit.leaders.map((link) => link.leader_name || link.leader_code).join(', ')}` : ''}`} open={open} onToggle={() => ctx.toggle(unit.id)} logo={<TeamLogo src={unit.logo} name={unit.label} size={26}/>} extra={unit.teams.length === 1 ? ctx.gear(unit.teams[0]) : null}/>
    if (!open) return <MindNode>{head}</MindNode>
    return <MindNode kids={unit.split ? unit.blocks.map((block) => blockNode(unit, block)) : [people(unit.blocks[0] ?? { id: '', label: '', team: unit.teams[0], people: [], also: new Set<string>() })]}>{head}</MindNode>
  }
  return <PanScroll><div className="oc-crisp w-max p-2">
    <MindNode kids={markets.map((market) => {
      const open = !ctx.collapsed.has(market.id)
      return <MindNode key={market.id} kids={open ? market.units.map(unitNode) : []}><MindPill label={market.label} sub={`${market.count} người`} open={open} onToggle={() => ctx.toggle(market.id)}/></MindNode>
    })}><MindPill strong label={ceo} sub={`CEO · ${total} nhân sự`}/></MindNode>
  </div></PanScroll>
}

/**
 * User 16/12/2026 ("trên MACOS không có thanh ngang scroll để kéo"): macOS hides scrollbars until you scroll, so a wide
 * chart looked cut off. The wide views get a scrollbar that is always drawn (top and bottom, kept in step) and can be
 * dragged with the mouse on any empty spot; clicks on people and buttons still work.
 */
function PanScroll({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), top = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0), [wide, setWide] = useState(false), [dragging, setDragging] = useState(false)
  const drag = useRef<{ x: number; y: number; left: number; moved: boolean } | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => { setWidth(el.scrollWidth); setWide(el.scrollWidth > el.clientWidth + 1) }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    if (el.firstElementChild) watch.observe(el.firstElementChild)
    return () => watch.disconnect()
  }, [])
  const follow = (from: HTMLDivElement | null, to: HTMLDivElement | null) => { if (from && to && Math.abs(to.scrollLeft - from.scrollLeft) > 1) to.scrollLeft = from.scrollLeft }
  return <div className="grid min-w-0 gap-1">
    {wide && <div ref={top} className="oc-scroll overflow-x-auto overflow-y-hidden" onScroll={() => follow(top.current, box.current)} aria-hidden="true"><div style={{ width, height: 1 }}/></div>}
    <div ref={box} data-testid="oc-pan" onScroll={() => follow(box.current, top.current)}
      className={cx('oc-scroll overflow-x-auto pb-1', wide && (dragging ? 'cursor-grabbing select-none' : 'cursor-grab'))}
      onPointerDown={(event) => {
        if (!wide || event.button !== 0 || event.pointerType !== 'mouse') return
        if ((event.target as Element).closest('button, a, input, select, textarea, label')) return
        drag.current = { x: event.clientX, y: event.clientY, left: box.current!.scrollLeft, moved: false }
        box.current!.setPointerCapture(event.pointerId)
        setDragging(true)
      }}
      onPointerMove={(event) => {
        const d = drag.current
        if (!d) return
        const dx = event.clientX - d.x
        if (Math.abs(dx) > 3) d.moved = true
        box.current!.scrollLeft = d.left - dx
      }}
      onPointerUp={(event) => { if (drag.current) box.current!.releasePointerCapture(event.pointerId); drag.current = null; setDragging(false) }}
      onPointerCancel={() => { drag.current = null; setDragging(false) }}>
      {children}
    </div>
  </div>
}

/* ── View 3: Dàn ý. An indented list, no connectors; folds like the other views. ── */
function OutlineView({ markets, ctx }: { markets: Market[]; ctx: Ctx }) {
  const row = 'flex h-9 w-full cursor-pointer items-center gap-2 rounded-md! px-2 text-left hover:bg-surface-2'
  return <div className="oc-crisp mx-auto grid max-w-3xl gap-2">
    {markets.map((market) => {
      const open = !ctx.collapsed.has(market.id)
      return <section key={market.id} aria-label={market.label} className="rounded-card border bg-surface p-1.5 shadow-xs">
        <button type="button" aria-expanded={open} onClick={() => ctx.toggle(market.id)} className={row}><Chevron open={open}/><strong className="text-[14px] font-semibold text-ink">{market.label}</strong><small className="ml-auto text-xs text-ink-3 tabular-nums">{market.units.length} nhóm · {market.count} người</small></button>
        {open && <div className="ml-4 grid gap-0.5 border-l border-line pl-3">{market.units.map((unit) => {
          const unitOpen = !ctx.collapsed.has(unit.id)
          return <section key={unit.id} aria-label={unit.label} className="py-1">
            <div className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-surface-2">
              <button type="button" aria-expanded={unitOpen} aria-label={`${unitOpen ? 'Thu gọn' : 'Mở'} ${unit.label}`} onClick={() => ctx.toggle(unit.id)} className="grid size-5 cursor-pointer place-items-center"><Chevron open={unitOpen}/></button>
              <TeamLogo src={unit.logo} name={unit.label} size={24}/>
              <strong className="text-[13.5px] font-semibold text-ink">{unit.label}</strong>
              <span className="min-w-0 truncate"><LeaderLine unit={unit} ctx={ctx}/></span>
              <small className="ml-auto shrink-0 text-xs text-ink-3 tabular-nums">{unit.count}</small>
              {unit.teams.length === 1 && ctx.gear(unit.teams[0])}
            </div>
            {unitOpen && <div className="ml-6 grid gap-1 pt-0.5">{unit.blocks.map((block) => <div key={block.id} className="relative">
              {unit.split && <span className="absolute top-0.5 right-0">{blockGear(unit, block, ctx)}</span>}
              <BlockList block={block} ctx={ctx} showHead={unit.split} compact/>
            </div>)}</div>}
          </section>
        })}</div>}
      </section>
    })}
  </div>
}

/* ── View 4: Lưới thẻ khối. One card per khối, grouped by market; no connectors. ── */
function GridView({ markets, ctx }: { markets: Market[]; ctx: Ctx }) {
  return <div className="oc-crisp grid gap-6">
    {markets.map((market) => <section key={market.id} aria-label={market.label} className="grid gap-2.5">
      <h3 className="flex items-baseline gap-2 text-[13px] font-semibold tracking-[.04em] text-ink-2 uppercase">{market.label}<small className="font-normal tracking-normal text-ink-3 normal-case tabular-nums">{market.count} người</small></h3>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3">
        {market.units.flatMap((unit) => unit.blocks.map((block) => {
          const head = block.unset ? `${unit.label} · Chưa chọn khối` : block.label
          return <article key={block.id} aria-label={head} className={cx(card, 'grid content-start gap-2 p-3', block.unset && 'border-dashed! border-warning/50!')}>
            <div className="flex items-center gap-2.5">
              <TeamLogo src={unit.logo} name={unit.label} size={36}/>
              <span className="grid min-w-0 flex-1 leading-tight"><strong className="truncate text-[14px] font-semibold text-ink">{head}</strong><small className="truncate text-xs text-ink-3">{unit.split && unit.label !== head ? `${unit.label} · ` : ''}{block.people.length} người</small></span>
              {ctx.gear(block.team)}
            </div>
            <LeaderLine unit={unit} ctx={ctx} links={unit.teams.length > 1 ? ctx.leadersOf(block.team) : unit.leaders}/>
            <div className="grid max-h-64 gap-px overflow-y-auto border-t border-line pt-1.5">{block.people.length ? block.people.map((person) => <PersonRow key={person.uuid} employee={person} ctx={ctx} also={block.also.has(person.uuid)} compact/>) : <p className="px-1.5 py-1 text-xs text-ink-3">Chưa có ai.</p>}</div>
          </article>
        }))}
      </div>
    </section>)}
  </div>
}

export function OrgChart({ teams, employees, leaders, search, teamFilter, selectedUuid, currentEmployeeUuid, canManage, onLeadersChanged, onTeamChanged, onSelectEmployee }: {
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
  const [view, setView] = useState<View>(() => { const saved = localStorage.getItem('mrerp.org-view'); return VIEWS.some(([key]) => key === saved) ? saved as View : 'tree' })
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<Team | null>(null)
  useEffect(() => { localStorage.setItem('mrerp.org-view', view) }, [view])
  const org = useMemo(() => buildOrg({ teams, employees, leaders, search, teamFilter }), [teams, employees, leaders, search, teamFilter])
  const ceo = employees.filter((employee) => employee.rank === 'ceo' && atWork(employee)).map(nameOf).join(' · ') || 'CEO'
  const leads = (team: Team) => (leaders[team.uuid] ?? []).some((link) => link.leader === currentEmployeeUuid)
  const ctx: Ctx = {
    collapsed, selectedUuid, onOpen: onSelectEmployee, employees, leadersOf: (team) => leaders[team.uuid] ?? [],
    toggle: (id) => setCollapsed((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next }),
    gear: (team) => canManage || leads(team) ? <button type="button" className={cx(btn.icon, 'size-7 shrink-0')} aria-label={`Cài đặt Team ${team.name}`} onClick={() => setEditing(team)}><AppIcon name="settings" size={14}/></button> : null,
  }
  const allIds = useMemo(() => org.markets.flatMap((market) => [market.id, ...market.units.flatMap((unit) => [unit.id, ...unit.blocks.map((block) => block.id)])]), [org])
  const loose = canManage && !teamFilter ? employees.filter((employee) => !employee.team && employee.rank !== 'ceo' && atWork(employee) && matches(employee, search)) : []
  const fresh = editing ? teams.find((team) => team.uuid === editing.uuid) ?? editing : null

  return <section aria-label="Sơ đồ tổ chức" className="grid gap-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div role="tablist" aria-label="Kiểu xem sơ đồ" className="inline-flex h-9 items-center gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5">
        {VIEWS.map(([key, label, icon]) => <button key={key} role="tab" type="button" aria-selected={view === key} onClick={() => setView(key)} className={cx('inline-flex h-full cursor-pointer items-center gap-1.5 rounded-md! px-3 text-[13px] font-medium transition-colors', view === key ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-2 hover:text-ink')}><AppIcon name={icon} size={14}/><span className="max-sm:hidden">{label}</span></button>)}
      </div>
      <span className="flex items-center gap-1 text-xs text-ink-3">
        <span className="tabular-nums">{org.markets.length} thị trường · {org.people} người đang làm</span>
        <button type="button" className={cx(btn.link, 'ml-2 text-xs')} onClick={() => setCollapsed(new Set())}>Mở hết</button>
        <button type="button" className={cx(btn.link, 'text-xs')} onClick={() => setCollapsed(new Set(allIds.filter((id) => id.startsWith('b:'))))}>Gọn khối</button>
      </span>
    </div>

    {!org.markets.length && !loose.length ? <p className="px-3.5 py-10 text-center text-[13px] text-ink-3">{search ? 'Không có ai khớp tìm kiếm.' : 'Chưa có Team.'}</p>
      : view === 'mindmap' ? <MindmapView markets={org.markets} ceo={ceo} total={org.people} ctx={ctx}/>
      : view === 'outline' ? <OutlineView markets={org.markets} ctx={ctx}/>
      : view === 'grid' ? <GridView markets={org.markets} ctx={ctx}/>
      : <PanScroll><div className="mx-auto grid w-max min-w-full max-md:w-auto">
        <div className="flex justify-center"><span className="inline-flex items-center gap-3 rounded-xl bg-ink px-4 py-2.5 text-white shadow-pop dark:text-canvas">
          <span className="grid size-9 place-items-center rounded-full bg-white/12 ring-1 ring-white/20" aria-hidden="true"><AppIcon name="building" size={17}/></span>
          <span className="grid leading-tight"><strong className="text-sm font-semibold">{ceo}</strong><small className="text-xs opacity-70">CEO · {org.teams} Team · {org.people} nhân sự</small></span>
        </span></div>
        <span className="mx-auto h-6 w-[1.5px] bg-line-2 max-md:h-3" aria-hidden="true"/>
        <TreeView markets={org.markets} ctx={ctx}/>
      </div></PanScroll>}

    {loose.length > 0 && <article aria-label="Chưa vào Team" className={cx(card, 'grid gap-1 border-dashed! bg-surface-2 p-3 shadow-none')}>
      <strong className="text-sm font-semibold text-ink">Chưa vào Team <small className="font-normal text-ink-3">· {loose.length} người · gán Team trong hồ sơ</small></strong>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-px">{loose.map((person) => <PersonRow key={person.uuid} employee={person} ctx={ctx} compact/>)}</div>
    </article>}

    {fresh && <TeamSettings team={fresh} canManage={canManage} teams={teams} employees={employees} leaders={leaders[fresh.uuid] ?? []}
      onClose={() => setEditing(null)} onTeamChanged={onTeamChanged} onLeadersChanged={onLeadersChanged}/>}
  </section>
}

function TeamSettings({ team, canManage, teams, employees, leaders, onClose, onTeamChanged, onLeadersChanged }: {
  team: Team; canManage: boolean; teams: Team[]; employees: Employee[]; leaders: TeamLeader[]
  onClose: () => void; onTeamChanged: () => Promise<void>; onLeadersChanged: () => Promise<void>
}) {
  const [form, setForm] = useState({ code: team.code, name: team.name, group_name: team.group_name ?? '', block_split: team.block_split ?? '' })
  const [leader, setLeader] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [blocks, setBlocks] = useState<Record<string, string>>({})
  const fileInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  }, [onClose])
  async function run(key: string, action: () => Promise<unknown>) {
    setBusy(key); setError('')
    try { await action() } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không thể hoàn tất thao tác.') } finally { setBusy('') }
  }
  const members = employees.filter((employee) => employee.team === team.uuid && atWork(employee) && employee.rank !== 'ceo' && employee.rank !== 'leader' && !leaders.some((link) => link.leader === employee.uuid))
  const split = team.block_split ?? ''
  const options = SPLITS[split]?.blocks ?? []
  // People whose khối the job title cannot decide come first; the rest can still be moved.
  const placed = (employee: Employee) => blocks[employee.uuid] ?? employee.org_block ?? ''
  const auto = (employee: Employee) => blockOf({ ...team }, { ...employee, org_block: '' })
  const list = [...members].sort((a, b) => Number(!!auto(a)) - Number(!!auto(b)) || nameOf(a).localeCompare(nameOf(b), 'vi'))
  const groups = [...new Set(teams.map((item) => (item.group_name ?? '').trim()).filter(Boolean))]
  const candidates = employees.filter((employee) => employee.rank === 'leader' && atWork(employee) && !leaders.some((link) => link.leader === employee.uuid))
  const anyone = employees.some((employee) => inTeam(employee, team.uuid))
  const changed = form.code !== team.code || form.name !== team.name || form.group_name !== (team.group_name ?? '') || form.block_split !== split
  const section = 'grid gap-2 border-t border-line pt-3.5'
  const label = (key: string) => key ? options.find(([value]) => value === key)?.[1] ?? key : ''

  return createPortal(<div className="tw fixed inset-0 z-[900] grid place-items-center bg-black/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div role="dialog" aria-modal="true" aria-label={`Cài đặt Team ${team.name}`} className={cx(card, 'grid max-h-[90vh] w-full max-w-[520px] animate-pop-in gap-3.5 overflow-y-auto p-5 shadow-pop')}>
      <header className="flex items-center gap-3">
        <TeamLogo src={team.logo_url} name={team.name} size={44}/>
        <span className="grid min-w-0 flex-1"><strong className="truncate text-[15px] font-semibold text-ink">Cài đặt Team {team.name}</strong><small className="text-xs text-ink-3">{canManage ? 'HR/CEO' : 'Leader của Team'} · {members.length} người đang làm</small></span>
        <button type="button" className={btn.icon} aria-label="Đóng" autoFocus onClick={onClose}><AppIcon name="close" size={15}/></button>
      </header>

      <div className="grid gap-2">
        <span className="text-[13px] font-medium text-ink">Logo Team</span>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileInput} type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" className="sr-only" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void run('logo', async () => { await api.uploadTeamLogo(team.uuid, file); await onTeamChanged() }) }}/>
          <button type="button" className={btn.sm} disabled={busy !== ''} onClick={() => fileInput.current?.click()}><AppIcon name="upload" size={14}/>{busy === 'logo' ? 'Đang tải…' : team.logo_url ? 'Đổi logo' : 'Tải logo lên'}</button>
          {team.logo_url && <button type="button" className={cx(btn.link, 'text-danger!')} disabled={busy !== ''} onClick={() => void run('unlogo', async () => { await api.removeTeamLogo(team.uuid); await onTeamChanged() })}>Gỡ logo</button>}
          <small className="text-xs text-ink-3">PNG, JPG hoặc WebP, tối đa 2 MB. Ảnh vuông đẹp nhất.</small>
        </div>
      </div>

      {canManage && <div className={section}>
        <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
          <label className={field.label}>Mã<input className={cx(field.input, 'h-8')} value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })}/></label>
          <label className={field.label}>Tên Team<input className={cx(field.input, 'h-8')} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })}/></label>
        </div>
        <div className="grid grid-cols-2 gap-2 max-sm:grid-cols-1">
          <label className={field.label}>Nhóm trên sơ đồ<input className={cx(field.input, 'h-8')} list="oc-groups" placeholder="Để trống = tên Team" value={form.group_name} onChange={(event) => setForm({ ...form, group_name: event.target.value })}/><datalist id="oc-groups">{groups.map((item) => <option key={item} value={item}/>)}</datalist></label>
          <label className={field.label}>Chia khối<Select className={cx(field.select, 'h-8')} value={form.block_split} onChange={(event) => setForm({ ...form, block_split: event.target.value as Team['block_split'] & string })}>{Object.entries(SPLITS).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}</Select></label>
        </div>
        <small className="text-xs text-ink-3">Team cùng Nhóm hiện chung một nhánh.</small>
        <button type="button" className={cx(btn.sm, 'justify-self-start')} disabled={busy !== '' || !changed || !form.code.trim() || !form.name.trim()} onClick={() => void run('save', async () => { await api.updateTeam(team.uuid, form); await onTeamChanged() })}>{busy === 'save' ? 'Đang lưu…' : 'Lưu'}</button>
      </div>}

      {options.length > 0 && <div className={section}>
        <span className="text-[13px] font-medium text-ink">Khối của từng người</span>
        <small className="-mt-1 text-xs text-ink-3">"Tự động" theo vị trí ({options.map(([, text]) => text).join(' / ')}). Người không tự xếp được thì chọn ở đây.</small>
        <ul className="grid max-h-72 gap-px overflow-y-auto rounded-lg border border-line p-1">
          {list.map((employee) => <li key={employee.uuid} className="flex items-center gap-2 px-1.5 py-1">
            <Avatar name={initials(employee)} seed={employee.employee_code} size={22}/>
            <span className="grid min-w-0 flex-1 leading-tight"><span className="truncate text-[13px] text-ink">{nameOf(employee)}</span><small className="truncate text-[11px] text-ink-3">{titleOf(employee) || 'Chưa có vị trí'}</small></span>
            <Select aria-label={`Khối của ${nameOf(employee)}`} className={cx(field.select, 'h-7 w-40 text-[12.5px]', !auto(employee) && !placed(employee) && 'border-warning!')} value={placed(employee)} disabled={busy !== ''}
              onChange={(event) => { const value = event.target.value; void run(`block-${employee.uuid}`, async () => { await api.setTeamBlock(team.uuid, employee.uuid, value); setBlocks((current) => ({ ...current, [employee.uuid]: value })); await onTeamChanged() }) }}>
              <option value="">{auto(employee) ? `Tự động (${label(auto(employee))})` : 'Chưa chọn'}</option>
              {options.map(([value, text]) => <option key={value} value={value}>{team.name} {text}</option>)}
            </Select>
          </li>)}
          {!list.length && <li className="px-1.5 py-1 text-xs text-ink-3">Team chưa có ai.</li>}
        </ul>
      </div>}

      {canManage && <div className={section}>
        <span className="text-[13px] font-medium text-ink">Leader</span>
        <span className="flex flex-wrap gap-1.5">{leaders.length === 0 ? <em className="text-[13px] text-ink-3">Chưa có Leader</em> : leaders.map((link) => <span key={link.uuid} className="inline-flex items-center gap-1 rounded bg-primary-transparent py-0.5 pr-1 pl-2 text-xs font-medium text-primary">{link.leader_name || link.leader_code}<button type="button" className="grid size-4 cursor-pointer place-items-center rounded-full! hover:bg-primary/15" aria-label={`Gỡ ${link.leader_name || link.leader_code}`} disabled={busy !== ''} onClick={() => void run(`remove-${link.leader}`, async () => { await api.removeLeader(team.uuid, link.leader); await onLeadersChanged() })}><AppIcon name="close" size={12}/></button></span>)}</span>
        <span className="flex flex-wrap gap-2"><Combobox
          wrapperClassName="min-w-40 flex-1"
          className={cx(field.select, 'h-8 pr-8 pl-9 text-[13px]')}
          aria-label={`Chọn Leader cho ${team.name}`}
          placeholder="Chọn nhân sự cấp Leader"
          display={leader ? (() => { const item = candidates.find((c) => c.uuid === leader); return item ? nameOf(item) : '' })() : ''}
          value={leader || 'none'}
          groups={[{
            label: 'Nhân sự',
            options: [
              { value: 'none', label: 'Chọn nhân sự cấp Leader' },
              ...candidates.map((item) => ({ value: item.uuid, label: nameOf(item), keywords: `${item.employee_code} ${item.team_name ?? ''}` })),
            ],
          }]}
          onValueChange={(val) => setLeader(val === 'none' || !val ? '' : val)}
        /><button type="button" className={btn.sm} disabled={busy !== '' || !leader} onClick={() => void run('add', async () => { await api.addLeader(team.uuid, leader); setLeader(''); await onLeadersChanged() })}>Gán Leader</button></span>
      </div>}

      {canManage && <div className="flex items-center justify-between gap-2 border-t border-line pt-3.5">
        <button type="button" className={cx(btn.link, 'text-danger!')} disabled={busy !== '' || anyone || leaders.length > 0} title={anyone || leaders.length ? 'Chuyển hết nhân sự và gỡ Leader trước' : undefined} onClick={() => { if (window.confirm(`Lưu trữ Team ${team.name}? Team sẽ không còn trong danh sách hoạt động.`)) void run('archive', async () => { await api.archiveTeam(team.uuid); onClose(); await onTeamChanged() }) }}><AppIcon name="archive" size={15}/>Lưu trữ Team</button>
        <button type="button" className={btn.sm} onClick={onClose}>Xong</button>
      </div>}
      {error && <p className={alert.error} role="alert">{error}</p>}
    </div>
  </div>, document.body)
}
