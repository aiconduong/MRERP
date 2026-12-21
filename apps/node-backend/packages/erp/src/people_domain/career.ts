// ADR-0168 (user 18/12/2026): "nhật ký sự nghiệp trong hồ sơ nhân sự (từng ở vị trí nào, thị trường nào)".
// Periods the system saw are rebuilt from its own history (audit, Team moves, employment changes) and stored nowhere else;
// the years before it are typed by HR/CEO (people_domain_careerentry). An unknown start day stays empty, never guessed.
import { randomUUID } from 'node:crypto'
import { type Errors, atomic, charField, currentDb, dateField, localDate, notFound, now, permissionDenied, validationError } from '@mrerp/core'
import { can_view_hr_detail, is_full_editor } from './access.js'
import { type ExtraTeamRef, extra_teams_of } from './extra_teams.js'
import { ACCOUNTANT, ADS_FACEBOOK, ADS_GOOGLE, ADS_SHOPEE, ADS_TIKTOK, HR, OPERATIONS, PURCHASING, SALE, TEST } from './job_titles.js'
import { MARKETS } from './markets.js'
import { type Employee, type EmploymentTransition, type UserLike, employee_profile, user_id_of } from './models.js'
import { audit } from './services.js'

export interface CareerPeriod {
  uuid: string | null; source: 'auto' | 'manual'; from: string | null; to: string | null; current: boolean
  job_title: string; second_job_title: string; rank: string; team_name: string; market: string; extra: { team_name: string; market: string }[]; note: string
}
export interface CareerMilestone { date: string; kind: 'joined' | 'official' | 'paused' | 'reactivated' | 'terminated'; note: string }
export interface CareerLog { can_edit: boolean; periods: CareerPeriod[]; milestones: CareerMilestone[]; job_titles?: string[]; team_names?: string[] }
export interface CareerInput { date_from: string | null; date_to: string | null; job_title: string; team_name: string; market: string; note: string }
interface CareerEntry extends CareerInput { uuid: string }

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const ENTRY = `uuid, to_char(date_from, 'YYYY-MM-DD') AS date_from, to_char(date_to, 'YYYY-MM-DD') AS date_to, job_title, team_name, market, note`

/** The person, HR/CEO, and the Leaders of any Team they work in (the second one too). */
export async function can_view_career(user: UserLike, employee: Pick<Employee, 'uuid' | 'team_id'>): Promise<boolean> {
  if (can_view_hr_detail(user as any)) return true
  const actor = await employee_profile(user as any)
  if (!actor) return false
  if (actor.uuid === employee.uuid) return true
  return (await currentDb().query(
    `SELECT 1 FROM people_domain_teamleadership tl WHERE tl.leader_id = $1
       AND (tl.team_id = $2 OR tl.team_id IN (SELECT team_id FROM people_domain_extrateam WHERE employee_id = $3)) LIMIT 1`,
    [actor.uuid, employee.team_id, employee.uuid])).rows.length > 0
}

/** "chỉ HR/CEO sửa" */
export const can_edit_career = (user: UserLike): boolean => is_full_editor(user as any) && can_view_hr_detail(user as any)

// ---------------------------------------------------------------- what the system saw

interface State { job_title: string; second_job_title: string; rank: string; market: string; team: string | null; extra: ExtraTeamRef[] }
type Field = keyof State
interface Change { day: string; at: number; field: Field; from: any; to: any }
const FIELDS: Field[] = ['job_title', 'second_job_title', 'rank', 'market', 'team', 'extra']
const AUDITED: [string, Field][] = [['job_title', 'job_title'], ['second_job_title', 'second_job_title'], ['market', 'market'], ['rank', 'rank'], ['extra_teams', 'extra']]
/** Blank here means "not written down yet", so the first value is not a move. A blank second title means "none". */
const FILLED_LATER = new Set<Field>(['job_title', 'market', 'team'])
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Every recorded change of position, market, rank and Team, oldest first, and the day the profile was made here. */
async function changes_of(employee: Employee): Promise<{ changes: Change[]; created: string | null }> {
  const db = currentDb()
  const events = (await db.query<{ action: string; changes: any; created_at: string }>(
    `SELECT action, changes, created_at FROM people_domain_auditevent WHERE target_uuid = $1
       AND action IN ('people.employee.created', 'people.employee.updated', 'people.access.bundle_changed', 'people.extra_team.changed')
     ORDER BY created_at`, [String(employee.uuid)])).rows
  const moves = (await db.query<{ from_team_id: string | null; to_team_id: string | null; effective_at: string }>(
    'SELECT from_team_id, to_team_id, effective_at FROM people_domain_teammembershiphistory WHERE employee_id = $1 ORDER BY effective_at', [employee.uuid])).rows
  const found: Change[] = []
  let created: string | null = null
  for (const e of events) {
    const when = { day: localDate(e.created_at), at: new Date(e.created_at).getTime() }
    if (e.action === 'people.employee.created') { created ??= when.day; continue }
    const changes = typeof e.changes === 'string' ? JSON.parse(e.changes) : e.changes ?? {}
    for (const [key, field] of AUDITED) {
      const c = changes[key]
      if (c && typeof c === 'object' && 'from' in c && 'to' in c) found.push({ ...when, field, from: c.from ?? '', to: c.to ?? '' })
    }
  }
  for (const m of moves) {
    found.push({ day: localDate(m.effective_at), at: new Date(m.effective_at).getTime(), field: 'team',
      from: m.from_team_id ? String(m.from_team_id) : null, to: m.to_team_id ? String(m.to_team_id) : null })
  }
  found.sort((a, b) => a.at - b.at)
  const seen = new Set<Field>()
  const changes = found.filter(c => {
    const opening = !seen.has(c.field)
    seen.add(c.field)
    return !(opening && FILLED_LATER.has(c.field) && !c.from)
  })
  return { changes, created }
}

async function auto_periods(employee: Employee, left_on: string | null, typed: CareerEntry[]): Promise<CareerPeriod[]> {
  const { changes, created } = await changes_of(employee)
  const state: State = {
    job_title: employee.job_title, second_job_title: employee.second_job_title ?? '', rank: employee.rank, market: employee.market,
    team: employee.team_id ? String(employee.team_id) : null, extra: (await extra_teams_of(employee.uuid)).map(x => ({ team: x.team, market: x.market })),
  }
  // Walk back from today, undoing one day at a time; a day that ends where it began is no period of its own.
  const spans: { from: string | null; to: string | null; state: State }[] = []
  let to: string | null = left_on
  for (const day of [...new Set(changes.map(c => c.day))].sort().reverse()) {
    const after = { ...state }
    for (const c of changes.filter(x => x.day === day).reverse()) (state as any)[c.field] = c.from
    if (FIELDS.every(f => same(after[f], state[f]))) continue
    spans.push({ from: day, to, state: after })
    to = addDays(day, -1)
  }
  // The oldest period began before the first change. Its first day is known only for someone added here around the day they
  // joined, or when HR typed the period before it.
  const before = typed.map(e => e.date_to).filter((d): d is string => !!d && (!to || d < to)).sort().at(-1)
  const joined = employee.joined_on && created && employee.joined_on >= addDays(created, -31) && (!to || employee.joined_on <= to) ? employee.joined_on : null
  spans.push({ from: before ? addDays(before, 1) : joined, to, state: { ...state } })

  const ids = [...new Set(spans.flatMap(s => [s.state.team, ...s.state.extra.map(x => x.team)]).filter(Boolean))]
  const names = new Map((await currentDb().query<{ uuid: string; name: string }>('SELECT uuid, name FROM people_domain_team WHERE uuid = ANY($1::uuid[])', [ids])).rows
    .map(r => [String(r.uuid), r.name]))
  return spans.map((s, i) => ({
    uuid: null, source: 'auto' as const, from: s.from, to: s.to, current: i === 0 && !left_on,
    job_title: s.state.job_title, second_job_title: s.state.second_job_title, rank: s.state.rank,
    team_name: (s.state.team && names.get(s.state.team)) || '', market: s.state.market,
    extra: s.state.extra.map(x => ({ team_name: names.get(x.team) ?? '', market: x.market })), note: '',
  }))
}

const MILESTONE: Record<string, CareerMilestone['kind']> = { paused: 'paused', terminated: 'terminated' }

export async function career_log(user: UserLike, employee: Employee): Promise<CareerLog> {
  const db = currentDb()
  const typed = (await db.query<CareerEntry>(
    `SELECT ${ENTRY} FROM people_domain_careerentry WHERE employee_id = $1 ORDER BY people_domain_careerentry.date_from DESC NULLS LAST, created_at DESC`, [employee.uuid])).rows
  const moves = (await db.query<EmploymentTransition>('SELECT * FROM people_domain_employmenttransition WHERE employee_id = $1 ORDER BY effective_at', [employee.uuid])).rows
  const milestones: CareerMilestone[] = employee.joined_on ? [{ date: employee.joined_on, kind: 'joined', note: '' }] : []
  for (const m of moves) {
    milestones.push({ date: localDate(m.effective_at), kind: MILESTONE[m.to_status] ?? (m.from_status === 'probation' ? 'official' : 'reactivated'), note: m.note })
  }
  const left = employee.employment_status === 'terminated' ? milestones.filter(m => m.kind === 'terminated').at(-1)?.date ?? localDate(employee.updated_at) : null
  const periods: CareerPeriod[] = [
    ...await auto_periods(employee, left, typed),
    ...typed.map(e => ({
      uuid: String(e.uuid), source: 'manual' as const, from: e.date_from, to: e.date_to, current: false,
      job_title: e.job_title, second_job_title: '', rank: '', team_name: e.team_name, market: e.market, extra: [], note: e.note,
    })),
  ]
  if (!can_edit_career(user)) return { can_edit: false, periods, milestones }
  const team_names = (await db.query<{ name: string }>('SELECT name FROM people_domain_team ORDER BY name')).rows.map(r => r.name)
  return { can_edit: true, periods, milestones, job_titles: [ADS_FACEBOOK, ADS_GOOGLE, ADS_TIKTOK, ADS_SHOPEE, TEST, ACCOUNTANT, HR, SALE, OPERATIONS, PURCHASING], team_names }
}

// ---------------------------------------------------------------- what HR/CEO type

export function career_input(data: any): CareerInput {
  const errors: Errors = {}
  const text = (name: string, maxLength: number) => (charField(data, name, errors, { required: false, allowBlank: true, maxLength }) ?? '').trim()
  const day = (name: string) => dateField(data, name, errors, { required: false, allowNull: true }) ?? null
  const out: CareerInput = { date_from: day('from'), date_to: day('to'), job_title: text('job_title', 120), team_name: text('team_name', 120), market: text('market', 8), note: text('note', 300) }
  if (!Object.keys(errors).length) {
    const today = localDate(now())
    if (out.market && !Object.hasOwn(MARKETS, out.market)) errors.market = ['Chọn thị trường: Philippines, Thái Lan hoặc Malaysia.']
    if (out.date_from && out.date_to && out.date_from > out.date_to) errors.to = ['Ngày kết thúc phải sau ngày bắt đầu.']
    if ([out.date_from, out.date_to].some(d => d && d > today)) errors.to = ['Giai đoạn cũ không ở tương lai.']
    if (!out.job_title && !out.team_name && !out.market) errors.job_title = ['Nhập vị trí, thị trường hoặc Team.']
  }
  if (Object.keys(errors).length) throw validationError(errors as Record<string, unknown>)
  return out
}

const COLUMNS = ['date_from', 'date_to', 'job_title', 'team_name', 'market', 'note'] as const
const kept = (e: CareerInput) => Object.fromEntries(COLUMNS.map(c => [c, e[c]]))

function require_edit(actor: UserLike): void {
  if (!can_edit_career(actor)) throw permissionDenied('Chỉ HR/CEO được sửa nhật ký sự nghiệp.')
}

async function lock_entry(employee: Employee, entry: string): Promise<CareerEntry> {
  const row = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(entry)
    ? (await currentDb().query<CareerEntry>(`SELECT ${ENTRY} FROM people_domain_careerentry WHERE uuid = $1 AND employee_id = $2 FOR UPDATE`, [entry, employee.uuid])).rows[0]
    : undefined
  if (!row) throw notFound('Không có giai đoạn này.')
  return row
}

export async function save_career(o: { actor: UserLike; employee: Employee; entry: string | null; data: unknown }): Promise<void> {
  const { actor, employee, entry } = o
  require_edit(actor)
  const input = career_input(o.data)
  await atomic(async () => {
    const db = currentDb()
    const values = COLUMNS.map(c => input[c])
    const before = entry ? await lock_entry(employee, entry) : null
    if (before) {
      await db.query(`UPDATE people_domain_careerentry SET ${COLUMNS.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_at = $7 WHERE uuid = $8`, [...values, now(), before.uuid])
    } else {
      await db.query(
        `INSERT INTO people_domain_careerentry (${COLUMNS.join(', ')}, created_at, updated_at, uuid, employee_id, created_by_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9, $10)`,
        [...values, now(), randomUUID(), employee.uuid, user_id_of(actor)])
    }
    await audit({ actor, action: before ? 'people.career.changed' : 'people.career.added', target: employee, target_type: 'Employee',
      changes: { ...(before ? { from: kept(before) } : {}), to: kept(input) } })
  })
}

export async function remove_career(o: { actor: UserLike; employee: Employee; entry: string }): Promise<void> {
  require_edit(o.actor)
  await atomic(async () => {
    const before = await lock_entry(o.employee, o.entry)
    await currentDb().query('DELETE FROM people_domain_careerentry WHERE uuid = $1', [before.uuid])
    await audit({ actor: o.actor, action: 'people.career.removed', target: o.employee, target_type: 'Employee', changes: { from: kept(before) } })
  })
}
