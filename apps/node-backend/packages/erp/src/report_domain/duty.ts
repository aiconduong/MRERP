// Who owes a report to whom, and by when. Leaders are found as for leave (ADR-0162): the Leader of the main Team; Leaders
// themselves, Teams without a Leader and people without a Team answer to the CEO. The CEO and the system admin owe nothing.
import { currentDb, now } from '@mrerp/core'
import { addDaysStr } from '../calendar_domain/recurrence.js'
import { ACTIVE_SQL } from '../docs_domain/views.js'
import { companyEffect } from '../leave_domain/company_days.js'
import { type ClosedDays, load_closed_days, weekday } from '../leave_domain/closed_days.js'
import { type ReportKind, period_end, period_start, period_step, today } from './periods.js'

export interface Member {
  uuid: string; name: string; code: string; job_title: string; status: string
  /** First day this person can owe a report. */
  since: string
  /** First day at work, whether or not reports counted by then. */
  joined: string
  team_id: string | null; to: 'team' | 'ceo' | null; boss_id: string | null; boss_name: string | null; boss_code: string | null
}
const NAME = (a: string) => `COALESCE(NULLIF(${a}.display_name, ''), ${a}.employee_code)`
const MEMBERS = `SELECT m.*, ${NAME('b')} AS boss_name, b.employee_code AS boss_code FROM (
  SELECT e.uuid, ${NAME('e')} AS name, e.employee_code AS code, e.job_title, e.employment_status AS status, e.team_id,
    to_char(GREATEST((SELECT start_on FROM report_domain_setting), e.joined_on, (e.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date), 'YYYY-MM-DD') AS since,
    to_char(GREATEST(e.joined_on, (e.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date), 'YYYY-MM-DD') AS joined,
    CASE WHEN e.rank = 'ceo' THEN NULL WHEN l.uuid IS NOT NULL THEN 'team' WHEN c.uuid IS NOT NULL THEN 'ceo' END AS "to",
    CASE WHEN e.rank <> 'ceo' THEN COALESCE(l.uuid, c.uuid) END AS boss_id
  FROM people_domain_employee e
  LEFT JOIN LATERAL (SELECT x.uuid FROM people_domain_teamleadership tl JOIN people_domain_team tm ON tm.uuid = tl.team_id AND tm.is_active JOIN people_domain_employee x ON x.uuid = tl.leader_id
    WHERE tl.team_id = e.team_id AND ${ACTIVE_SQL('x')} AND e.rank <> 'leader'
      AND NOT EXISTS (SELECT 1 FROM people_domain_teamleadership own JOIN people_domain_team ot ON ot.uuid = own.team_id WHERE own.leader_id = e.uuid AND ot.is_active)
    ORDER BY x.employee_code LIMIT 1) l ON true
  LEFT JOIN LATERAL (SELECT x.uuid FROM people_domain_employee x WHERE x.rank = 'ceo' AND ${ACTIVE_SQL('x')} ORDER BY x.employee_code LIMIT 1) c ON true
  WHERE ${ACTIVE_SQL()}) m LEFT JOIN people_domain_employee b ON b.uuid = m.boss_id`

/** Null for the system admin, who is nobody's staff. */
export const member_of = async (uuid: string): Promise<Member | null> => (await currentDb().query<Member>(`${MEMBERS} WHERE m.uuid = $1`, [uuid])).rows[0] ?? null
export const members = async (ids: string[]): Promise<Member[]> => ids.length ? (await currentDb().query<Member>(`${MEMBERS} WHERE m.uuid = ANY($1::uuid[]) ORDER BY m.code`, [ids])).rows : []
/** Everyone whose reports come to this person. Every Leader of a Team, and every CEO, reads. */
export const led_by = async (boss: string): Promise<Member[]> => (await currentDb().query<Member>(`${MEMBERS} WHERE m.uuid <> $1 AND (
  (m."to" = 'team' AND EXISTS (SELECT 1 FROM people_domain_teamleadership tl WHERE tl.team_id = m.team_id AND tl.leader_id = $1))
  OR (m."to" = 'ceo' AND EXISTS (SELECT 1 FROM people_domain_employee x WHERE x.uuid = $1 AND x.rank = 'ceo' AND ${ACTIVE_SQL('x')}))) ORDER BY m.code`, [boss])).rows

// ---------------------------------------------------------------- deadlines
/** `off`: away the whole period. `none`: at work, but reports were not asked for yet (or never, from a CEO). */
export type DeskState = 'due' | 'missing' | 'sent' | 'late' | 'off' | 'none'
export interface PaperDates { first_sent_at: string | Date | null; due_at: string | Date | null }
/** `boss_id` is null for who owes nothing. */
export type Who = Pick<Member, 'uuid' | 'status' | 'since' | 'boss_id' | 'to' | 'team_id'>
/** What a Leader may ask of somebody. `role`: the Ads / Test report their position writes. */
export type Duty = 'checkin' | ReportKind | 'role'
export const DUTIES: Duty[] = ['checkin', 'day', 'week', 'month', 'role']
/** Whose settings a person follows: their Team's, or those the CEO makes for the people who answer to the CEO. */
export const scope_of = (p: Pick<Member, 'to' | 'team_id'>) => p.to === 'ceo' ? 'ceo' : p.team_id ?? ''
interface Leave { employee_id: string; start_date: string; end_date: string; start_period: string; end_period: string }
/** How far back the working days before today are looked for (a Tết break included). */
export const BACK: Record<ReportKind, number> = { day: 60, week: 70, month: 220 }

export class Calendar {
  /** `asks`: whether day / week / month reports are owed at all (ADR-0174 made them optional). */
  private constructor(private days: ClosedDays, private leaves: Leave[], private shift_end: string, private asks: boolean, private set: Map<string, { is_on: boolean; since: string }>, private chosen: Set<string>) {}
  static async load(people: string[], from: string, to: string): Promise<Calendar> {
    const db = currentDb()
    const leaves = (await db.query<Leave>(`SELECT requester_id AS employee_id, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date, start_period, end_period
      FROM leave_domain_leaverequest WHERE requester_id = ANY($1::uuid[]) AND status = 'approved' AND kind = 'leave' AND start_date <= $3 AND end_date >= $2`, [people, from, to])).rows
    const office = (await db.query<{ work_end: string }>('SELECT work_end FROM clock_domain_office WHERE id = 1')).rows[0]
    const asks = (await db.query<{ owed: boolean }>('SELECT owed FROM report_domain_setting WHERE id = 1')).rows[0]?.owed ?? true
    const set = (await db.query<{ employee_id: string; duty: Duty; is_on: boolean; since: string }>("SELECT employee_id, duty, is_on, to_char(since, 'YYYY-MM-DD') AS since FROM report_domain_duty WHERE employee_id = ANY($1::uuid[])", [people])).rows
    const chosen = (await db.query<{ scope: string; kind: string }>('SELECT scope, kind FROM report_domain_rule WHERE chosen')).rows
    return new Calendar(await load_closed_days(from, to), leaves, office?.work_end?.slice(0, 5) || '17:30', asks, new Map(set.map(r => [`${r.employee_id}|${r.duty}`, r])), new Set(chosen.map(r => `${r.scope}|${r.kind}`)))
  }
  /** 'on': must be sent. 'off': not asked of this person. 'free': nobody chose yet, so it may be sent and is owed by nobody. */
  duty(p: Pick<Member, 'uuid' | 'to' | 'team_id'>, duty: Duty): 'on' | 'off' | 'free' {
    const row = this.set.get(`${p.uuid}|${duty}`)
    if (row) return row.is_on ? 'on' : 'off'
    if (duty === 'role') return 'on'
    if (duty === 'checkin' || this.chosen.has(`${scope_of(p)}|${duty}`)) return 'off'
    return this.asks ? 'on' : 'free'
  }
  private asked_since = (p: Who, duty: Duty) => this.set.get(`${p.uuid}|${duty}`)?.since ?? ''
  /** Nobody expects this person at work: Sunday, holiday or a company day. */
  closed(p: Who, date: string): boolean {
    return weekday(date) === 0 || this.days.holidays.has(date) || companyEffect(this.days.company, date, weekday(date), p.status, p.uuid) !== null
  }
  /** Closed, or on approved leave the whole day (two half days count). */
  off(p: Who, date: string): boolean {
    if (this.closed(p, date)) return true
    const on = this.leaves.filter(l => l.employee_id === p.uuid && l.start_date <= date && l.end_date >= date)
    return on.some(l => !(l.start_date === date && l.start_period === 'pm')) && on.some(l => !(l.end_date === date && l.end_period === 'am'))
  }
  /** Last day worked in the period; null when none is. */
  private last_day(kind: ReportKind, start: string, off: (date: string) => boolean): string | null {
    for (let d = period_end(kind, start); d >= start; d = addDaysStr(d, -1)) if (!off(d)) return d
    return null
  }
  private at = (date: string) => `${date}T${this.shift_end}:00+07:00`
  /** `day`: where the work of the period falls due. `owed`: false when the person works no day of it or was not there yet. */
  due(p: Who, kind: ReportKind, start: string, duty: Duty = kind): { day: string; at: string; owed: boolean; away: boolean } {
    const worked = this.last_day(kind, start, d => this.off(p, d)), day = worked ?? this.last_day(kind, start, d => this.closed(p, d)) ?? period_end(kind, start)
    return { day, at: this.at(day), owed: this.duty(p, duty) === 'on' && !!p.boss_id && !!worked && worked >= p.since && worked >= this.asked_since(p, duty), away: !worked }
  }
  /** ADR-0175: the Leader may ask for this report, owed or not: the person works in the period. The running period may be
   *  asked for before reports begin to count; earlier ones may not. */
  asked(p: Who & Pick<Member, 'joined'>, kind: ReportKind, start: string, duty: Duty = kind): boolean {
    if (this.duty(p, duty) === 'off') return false
    const worked = this.last_day(kind, start, d => this.off(p, d))
    return !!p.boss_id && !!worked && worked >= (start >= period_start(kind, today()) ? p.joined : p.since)
  }
  /** The deadline of everyone who is at work to the end. */
  common_due = (kind: ReportKind, start: string) => this.at(this.last_day(kind, start, this.days.closed) ?? period_end(kind, start))
  /** `duty`: what is owed, when it is not the day / week / month report itself. */
  state(p: Who, kind: ReportKind, start: string, paper?: PaperDates, duty: Duty = kind): DeskState {
    if (paper?.first_sent_at) return new Date(paper.first_sent_at) > new Date(paper.due_at!) ? 'late' : 'sent'
    const { at, owed, away } = this.due(p, kind, start, duty)
    return !owed ? away ? 'off' : 'none' : now() > new Date(at) ? 'missing' : 'due'
  }
  /** Earlier periods this person was expected in, newest first. Days the company is closed are left out, leave is kept. */
  before(p: Who, kind: ReportKind, count: number): string[] {
    const out: string[] = [], first = addDaysStr(today(), -BACK[kind])
    for (let s = period_step(kind, period_start(kind, today()), -1); out.length < count && s >= first; s = period_step(kind, s, -1)) {
      if (this.due(p, kind, s).day < p.since) break
      if (kind !== 'day' || !this.closed(p, s)) out.push(s)
    }
    return out
  }
  /** Where the plan goes: the next day worked, the next week or month. */
  next(p: Who, kind: ReportKind, start: string): { start: string; end: string; day: string } {
    let s = period_step(kind, start, 1)
    if (kind === 'day') for (let i = 0; i < 40 && this.off(p, s); i++) s = addDaysStr(s, 1)
    return { start: s, end: period_end(kind, s), day: this.due(p, kind, s).day }
  }
}
