// ADR-0172: "Báo cáo" — everyone owes their Leader a report each day, week and month, mounted at /api/v1/reports/.
// The writer works on a draft nobody else sees; sending takes a copy, and that copy is all its readers get: the Leader, the
// people the writer added, and the organiser of a Check-in of Lịch that asks for it.
import { randomUUID } from 'node:crypto'
import { type Ctx, type ViewDef, apiError, atomic, currentDb, defineView, drfDateTime, notFound, now } from '@mrerp/core'
import { type Recurrence, addDaysStr, occurrenceDates } from '../calendar_domain/recurrence.js'
import { FileNotFoundError, MAX_FILES_PER_PARENT, type StoredFile, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { notify } from '../dashboard_domain/services.js'
import { ACTIVE_SQL, UUID_RE, person_target } from '../docs_domain/views.js'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { BACK, Calendar, type Member, led_by, member_of, members } from './duty.js'
import { KINDS, type ReportKind, bad, period_end, period_label, period_of, period_start, period_step, today } from './periods.js'
import { role_duty, role_views } from './role.js'
import { type SentTask, snapshot, work_of } from './work.js'

export const PREFIX = '/api/v1/reports/'
const MAX_BODY = 10_000, MAX_ISSUES = 5_000, MAX_ALSO = 50
/** Past periods listed for the writer, and shown as dots to the Leader. */
const HISTORY: Record<ReportKind, number> = { day: 8, week: 5, month: 5 }, DOTS = 6
const REMIND_GAP_MS = 60 * 60_000

const db = () => currentDb()
const NOT_FOUND = 'Không tìm thấy báo cáo'
type Mode = 'list' | 'text'
interface Period { kind: ReportKind; start: string }
interface Sent { mode: Mode; text: string; issues: string; tasks: SentTask[]; next: string[]; files: string[] }
interface Paper extends Period {
  uuid: string; owner_id: string; mode: Mode | null; body: string; issues: string; sent: Sent | null
  first_sent_at: string | null; sent_at: string | null; due_at: string | null; reminded_at: string | null
}
interface FileRow { uuid: string; paper_id: string; original_name: string; storage_key: string; content_type: string; size: number; dropped: boolean }

const PAPER = 'SELECT p.*, p.period_start::text AS start FROM report_domain_paper p'
const me_of = async (ctx: Ctx): Promise<Employee> => get_actor_employee(ctx.user)
/** The system admin, whom nobody leads, gets an empty desk. */
const self = async (e: Employee): Promise<Member> => await member_of(e.uuid)
  ?? { uuid: e.uuid, name: e.display_name || e.employee_code, code: e.employee_code, job_title: e.job_title, status: e.employment_status, since: '9999-12-31', joined: '9999-12-31', to: null, boss_id: null, boss_name: null, boss_code: null }
const person = (m: Pick<Member, 'uuid' | 'name' | 'code' | 'job_title'>) => ({ id: m.uuid, full_name: m.name, username: m.code, position: m.job_title })

// ---------------------------------------------------------------- reading a sent report
async function files_of(ids: string[]): Promise<FileRow[]> {
  return ids.length ? (await db().query<FileRow>('SELECT * FROM report_domain_paperfile WHERE paper_id = ANY($1::uuid[]) ORDER BY created_at, original_name', [ids])).rows : []
}
const file_out = (f: FileRow) => ({ uuid: f.uuid, original_name: f.original_name, content_type: f.content_type, size: Number(f.size), download_url: `${PREFIX}files/${f.uuid}/` })
const sent_out = (p: Paper, files: FileRow[]) => p.sent && { ...p.sent, files: files.filter(f => p.sent!.files.includes(f.uuid)).map(file_out), sent_at: drfDateTime(p.sent_at!) }

async function can_read(me: string, p: Paper): Promise<boolean> {
  if (p.owner_id === me) return true
  if (!p.sent) return false
  if ((await db().query('SELECT 1 FROM report_domain_recipient WHERE paper_id = $1 AND employee_id = $2', [p.uuid, me])).rows.length) return true
  return (await led_by(me)).some(m => m.uuid === p.owner_id) || (await organisers(p.owner_id, p.kind, p.start)).includes(me)
}
async function reached(id: string, me: string): Promise<Paper> {
  const p = UUID_RE.test(id) ? (await db().query<Paper>(`${PAPER} WHERE p.uuid = $1`, [id])).rows[0] : undefined
  if (!p || !(await can_read(me, p))) throw notFound(NOT_FOUND)
  return p
}

// ---------------------------------------------------------------- check-ins of Lịch (ADR-0170)
/** How Lịch repeats something once per period of this kind. */
const FREQ: Record<ReportKind, Recurrence['freq']> = { day: 'daily', week: 'weekly', month: 'monthly' }
interface CheckinRow { uuid: string; title: string; color: string; start_at: string; all_day: boolean; recurrence: Recurrence; organiser_id: string; display_name: string; employee_code: string }
/** Check-ins this person organises or attends that have a turn in the period. */
async function turns_of(who: string, kind: ReportKind, start: string) {
  const end = period_end(kind, start)
  const rows = (await db().query<CheckinRow>(`SELECT ev.uuid, ev.title, t.color, ev.start_at, ev.all_day, ev.recurrence, o.uuid AS organiser_id, o.display_name, o.employee_code
    FROM calendar_domain_event ev JOIN calendar_domain_eventtype t ON t.uuid = ev.type_id AND t.kind = 'checkin'
    JOIN people_domain_employee o ON o.uuid = ev.created_by_id
    WHERE ev.recurrence->>'freq' = $2 AND left(ev.start_at, 10) COLLATE "C" <= $3 AND (o.uuid = $1 OR (${ACTIVE_SQL('o')}
      AND EXISTS (SELECT 1 FROM calendar_domain_attendee x WHERE x.event_id = ev.uuid AND x.employee_id = $1 AND x.status <> 'declined')))
    ORDER BY ev.created_at, ev.uuid`, [who, FREQ[kind], end])).rows
  return rows.map(ev => ({ ev, date: occurrenceDates(ev.start_at.slice(0, 10), ev.recurrence, start, end)[0] })).filter(x => x.date)
}
/** Who receives this person's report because a check-in asks for it. */
const organisers = async (who: string, kind: ReportKind, start: string) => [...new Set((await turns_of(who, kind, start)).map(x => x.ev.organiser_id).filter(id => id !== who))]

async function checkins(me: string, kind: ReportKind, start: string) {
  const due = await turns_of(me, kind, start)
  if (!due.length) return []
  const people = (await db().query<{ event_id: string; id: string; full_name: string; report_id: string | null }>(
    `SELECT x.event_id, e.uuid AS id, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS full_name, p.uuid AS report_id
     FROM calendar_domain_attendee x JOIN people_domain_employee e ON e.uuid = x.employee_id
     LEFT JOIN report_domain_paper p ON p.owner_id = e.uuid AND p.kind = $2 AND p.period_start = $3::date AND p.sent IS NOT NULL
     WHERE x.event_id = ANY($1::uuid[]) AND x.status <> 'declined' AND ${ACTIVE_SQL()} ORDER BY full_name, e.employee_code`, [due.map(x => x.ev.uuid), kind, start])).rows
  return due.map(({ ev, date }) => {
    const is_organiser = ev.organiser_id === me, all = people.filter(p => p.event_id === ev.uuid), mine = all.find(p => p.id === me)?.report_id ?? null
    return {
      event_id: ev.uuid, title: ev.title, color: ev.color, date, time: ev.all_day ? null : ev.start_at.slice(11, 16),
      organiser_id: ev.organiser_id, organiser_name: ev.display_name || ev.employee_code, organiser_code: ev.employee_code,
      is_organiser, sent: !!mine, my_report_id: mine,
      ...(is_organiser ? { people: all.map(p => ({ id: p.id, full_name: p.full_name, report_id: p.report_id })) } : {}),
    }
  })
}

// ---------------------------------------------------------------- the writer's desk
const papers_of = async (owner: string, kind: ReportKind, starts: string[]) => new Map((await db().query<Paper>(
  `${PAPER} WHERE p.owner_id = $1 AND p.kind = $2 AND p.period_start = ANY($3::date[])`, [owner, kind, starts])).rows.map(p => [p.start, p]))
const is_over = (kind: ReportKind, start: string) => start < period_start(kind, today())

async function load_calendar(ids: string[], kind: ReportKind, start: string): Promise<Calendar> {
  const now_start = period_start(kind, today()), back = addDaysStr(today(), -BACK[kind]), ends = [period_end('month', period_start('month', today())), period_end(kind, period_step(kind, now_start, 1)), addDaysStr(today(), 40)]
  return Calendar.load(ids, [start, back, period_start('month', today()), period_start('week', today())].sort()[0], ends.sort().at(-1)!)
}

async function desk(m: Member, { kind, start }: Period) {
  const cal = await load_calendar([m.uuid], kind, start)
  const period = (k: ReportKind, s: string, p?: Paper) => ({
    kind: k, start: s, state: cal.state(m, k, s, p), due_at: cal.due(m, k, s).at, sent_at: p?.sent_at ? drfDateTime(p.sent_at) : null,
    done: p?.sent?.tasks.filter(t => t.done || t.review).length ?? 0, total: p?.sent?.tasks.length ?? 0,
  })
  const past = cal.before(m, kind, HISTORY[kind]), now_of = (k: ReportKind) => period_start(k, today())
  const papers = await papers_of(m.uuid, kind, [start, now_of(kind), ...past]), p = papers.get(start)
  const current = Object.fromEntries(await Promise.all(KINDS.map(async k => [k, period(k, now_of(k), k === kind ? papers.get(now_of(k)) : (await papers_of(m.uuid, k, [now_of(k)])).get(now_of(k)))])))
  const files = p ? await files_of([p.uuid]) : []
  const fixed = (await organisers(m.uuid, kind, start)).filter(id => id !== m.boss_id)
  const added = p ? (await db().query<{ id: string }>('SELECT employee_id AS id FROM report_domain_recipient WHERE paper_id = $1 ORDER BY created_at, employee_id', [p.uuid])).rows.map(r => r.id).filter(id => !fixed.includes(id) && id !== m.boss_id) : []
  const names = await named([...fixed, ...added])
  const mode = p?.mode ?? (await db().query<{ mode: Mode }>('SELECT mode FROM report_domain_preference WHERE employee_id = $1', [m.uuid])).rows[0]?.mode ?? 'list'
  return {
    period: period(kind, start, p), current, history: past.map(s => period(kind, s, papers.get(s))),
    leader: m.boss_id ? { id: m.boss_id, full_name: m.boss_name, username: m.boss_code, position: m.to === 'ceo' ? 'CEO' : 'Leader' } : null,
    also: [...fixed, ...added].flatMap(id => names.get(id) ?? []).map(x => fixed.includes(x.id) ? { ...x, fixed: true } : x),
    ...(await work_of(m, kind, start, cal)), due_date: cal.due(m, kind, start).day, next_date: cal.next(m, kind, start).day,
    mode, text: p?.body ?? '', issues: p?.issues ?? '', files: files.filter(f => !f.dropped).map(file_out), report: p ? sent_out(p, files) : null,
  }
}
async function named(ids: string[]) {
  const rows = ids.length ? (await db().query<Pick<Member, 'uuid' | 'name' | 'code' | 'job_title'>>(
    "SELECT uuid, COALESCE(NULLIF(display_name, ''), employee_code) AS name, employee_code AS code, job_title FROM people_domain_employee WHERE uuid = ANY($1::uuid[])", [ids])).rows : []
  return new Map(rows.map(r => [r.uuid, person(r)]))
}

/** The writer's paper of a period, locked. A period that is over keeps the report as it was sent. */
async function open_paper(m: Member, { kind, start }: Period): Promise<Paper> {
  if (!m.boss_id) throw bad('Bạn không phải gửi báo cáo')
  await db().query('INSERT INTO report_domain_paper (uuid, owner_id, kind, period_start, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$5) ON CONFLICT (owner_id, kind, period_start) DO NOTHING', [randomUUID(), m.uuid, kind, start, now()])
  const p = (await db().query<Paper>(`${PAPER} WHERE p.owner_id = $1 AND p.kind = $2 AND p.period_start = $3 FOR UPDATE`, [m.uuid, kind, start])).rows[0]
  if (p.sent && is_over(kind, start)) throw apiError(409, 'Kỳ này đã gửi và đã đóng', 'conflict')
  return p
}
const text = (v: unknown, label: string, max: number): string => {
  if (typeof v !== 'string' || v.includes('\0')) throw bad(`${label} không hợp lệ`)
  if (v.length > max) throw bad(`${label} quá dài`)
  return v
}

async function mine_save(ctx: Ctx) {
  const m = await self(await me_of(ctx)), at = period_of(ctx.query), d = (ctx.data ?? {}) as Record<string, unknown>
  if (d.mode !== undefined && d.mode !== 'list' && d.mode !== 'text') throw bad('Cách báo cáo không hợp lệ')
  const body = d.text === undefined ? null : text(d.text, 'Nội dung', MAX_BODY), issues = d.issues === undefined ? null : text(d.issues, 'Vấn đề', MAX_ISSUES)
  await atomic(async () => {
    const p = await open_paper(m, at)
    await db().query('UPDATE report_domain_paper SET mode = COALESCE($2, mode), body = COALESCE($3, body), issues = COALESCE($4, issues), updated_at = $5 WHERE uuid = $1', [p.uuid, d.mode ?? null, body, issues, now()])
    if (d.mode) await db().query('INSERT INTO report_domain_preference (employee_id, mode) VALUES ($1, $2) ON CONFLICT (employee_id) DO UPDATE SET mode = excluded.mode', [m.uuid, d.mode])
    if (d.also !== undefined) await save_also(m, p, d.also)
  })
  return desk(m, at)
}
/** People added by the writer. Someone already named may stay after leaving; a new name must be active. */
async function save_also(m: Member, p: Paper, v: unknown): Promise<void> {
  if (!Array.isArray(v) || v.length > MAX_ALSO) throw bad('Người nhận không hợp lệ')
  const old = new Set((await db().query<{ id: string }>('SELECT employee_id AS id FROM report_domain_recipient WHERE paper_id = $1', [p.uuid])).rows.map(r => r.id)), keep = new Set<string>()
  for (const raw of v) {
    const id = typeof raw === 'string' ? raw.toLowerCase() : raw
    keep.add(old.has(id) ? id : (await person_target(id, m.uuid)).uuid)
  }
  keep.delete(m.boss_id!) // the Leader always receives it
  await db().query('DELETE FROM report_domain_recipient WHERE paper_id = $1 AND NOT (employee_id = ANY($2::uuid[]))', [p.uuid, [...keep]])
  for (const id of keep) await db().query('INSERT INTO report_domain_recipient (paper_id, employee_id, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [p.uuid, id, now()])
  if (p.sent) await tell_added(m, p)
}
/** Added people have no list of who owes them a report, so they are told, once per report. The Leader has the list. */
async function tell_added(m: Member, p: Paper): Promise<void> {
  for (const { id } of (await db().query<{ id: string }>('SELECT employee_id AS id FROM report_domain_recipient WHERE paper_id = $1', [p.uuid])).rows) {
    await notify({
      recipient: { uuid: id }, kind: 'report', title: `📊 Báo cáo ${period_label(p.kind, p.start).split(' ')[0]}`, body: `${m.name} gửi bạn báo cáo ${period_label(p.kind, p.start)}`,
      target_type: 'report', target_uuid: p.uuid, deduplication_key: `report:${p.uuid}:${id}`,
    })
  }
}

async function mine_send(ctx: Ctx) {
  const m = await self(await me_of(ctx)), at = period_of(ctx.query), { kind, start } = at
  const gone = await atomic(async () => {
    const p = await open_paper(m, at), cal = await load_calendar([m.uuid], kind, start), { work, next } = await work_of(m, kind, start, cal)
    const mode = p.mode ?? (await db().query<{ mode: Mode }>('SELECT mode FROM report_domain_preference WHERE employee_id = $1', [m.uuid])).rows[0]?.mode ?? 'list', free = mode === 'text'
    const listed = free ? work.filter(t => t.created_by !== m.uuid) : work
    if (free && !p.body.trim()) throw bad('Hãy viết nội dung báo cáo')
    if (!free && !listed.length) throw bad('Chưa có việc nào để gửi')
    const dropped = (await db().query<FileRow>('DELETE FROM report_domain_paperfile WHERE paper_id = $1 AND dropped RETURNING *', [p.uuid])).rows
    const sent: Sent = {
      mode, text: free ? p.body.trim() : '', issues: p.issues.trim(), tasks: snapshot(listed, m.uuid, kind, start), next: free ? [] : next.map(t => t.title),
      files: (await files_of([p.uuid])).map(f => f.uuid),
    }
    await db().query(`UPDATE report_domain_paper SET mode = $2, sent = $3::jsonb, sent_at = $4, first_sent_at = COALESCE(first_sent_at, $4), due_at = COALESCE(due_at, $5::timestamptz), updated_at = $4 WHERE uuid = $1`,
      [p.uuid, mode, JSON.stringify(sent), now(), cal.due(m, kind, start).at])
    await tell_added(m, p)
    return dropped
  })
  for (const f of gone) await delete_stored_file(f.storage_key)
  return desk(m, at)
}

async function mine_attach(ctx: Ctx) {
  const m = await self(await me_of(ctx)), at = period_of(ctx.query), uploads = ctx.files.filter(f => f.field === 'files'), stored: StoredFile[] = []
  if (!uploads.length) throw bad('Chưa chọn tệp')
  try {
    await atomic(async () => {
      const p = await open_paper(m, at)
      if ((await files_of([p.uuid])).filter(f => !f.dropped).length + uploads.length > MAX_FILES_PER_PARENT) throw bad(`Tối đa ${MAX_FILES_PER_PARENT} tệp`)
      for (const f of uploads) stored.push(await save_upload(f, 'reports'))
      const t = now().getTime() // keeps the order they were picked in
      for (const [i, f] of stored.entries()) await db().query('INSERT INTO report_domain_paperfile (uuid, paper_id, original_name, storage_key, content_type, size, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [randomUUID(), p.uuid, f.original_name, f.storage_key, f.content_type, f.size, new Date(t + i)])
    })
  } catch (e) {
    for (const f of stored) await delete_stored_file(f.storage_key)
    throw e
  }
  return desk(m, at)
}
async function mine_detach(ctx: Ctx) {
  const m = await self(await me_of(ctx)), at = period_of(ctx.query)
  const gone = await atomic(async () => {
    const p = await open_paper(m, at), f = (await files_of([p.uuid])).find(x => x.uuid === ctx.params.id && !x.dropped)
    if (!f) throw notFound()
    if (p.sent?.files.includes(f.uuid)) { await db().query('UPDATE report_domain_paperfile SET dropped = true WHERE uuid = $1', [f.uuid]); return null } // its readers keep it until the next sending
    await db().query('DELETE FROM report_domain_paperfile WHERE uuid = $1', [f.uuid])
    return f
  })
  if (gone) await delete_stored_file(gone.storage_key)
  return desk(m, at)
}

// ---------------------------------------------------------------- the Leader's desk
/** Everyone the reader leads, sent or not; then those who only sent them a report of this period. `asked`: at work in the
 *  period, so the Leader may ask for the report even when the setting says nobody owes it (ADR-0175). */
async function team_desk(me: string, { kind, start }: Period) {
  const led = await led_by(me), known = new Set([me, ...led.map(m => m.uuid)])
  const added = (await db().query<{ id: string }>(`SELECT p.owner_id AS id FROM report_domain_paper p JOIN report_domain_recipient r ON r.paper_id = p.uuid AND r.employee_id = $1
    WHERE p.kind = $2 AND p.period_start = $3 AND p.sent IS NOT NULL`, [me, kind, start])).rows.map(r => r.id)
  const asked = (await checkins(me, kind, start)).flatMap(c => c.people ?? []).filter(p => p.report_id).map(p => p.id)
  const guests = await members([...new Set([...added, ...asked])].filter(id => !known.has(id))), all = [...led, ...guests]
  const cal = await load_calendar(all.map(m => m.uuid), kind, start), past = new Map(led.map(m => [m.uuid, cal.before(m, kind, DOTS).reverse()]))
  const papers = (await db().query<Paper>(`${PAPER} WHERE p.kind = $1 AND p.owner_id = ANY($2::uuid[]) AND p.period_start = ANY($3::date[])`, [kind, all.map(m => m.uuid), [...new Set([start, ...[...past.values()].flat()])]])).rows
  const of = new Map(papers.map(p => [`${p.owner_id}|${p.start}`, p])), files = await files_of(papers.filter(p => p.start === start && p.sent).map(p => p.uuid))
  return {
    due_at: cal.common_due(kind, start),
    rows: all.map(m => {
      const p = of.get(`${m.uuid}|${start}`)
      return {
        person: person(m), state: cal.state(m, kind, start, p), asked: cal.asked(m, kind, start), reminded_at: p?.reminded_at ? drfDateTime(p.reminded_at) : null, report: p ? sent_out(p, files.filter(f => f.paper_id === p.uuid)) : null,
        history: (past.get(m.uuid) ?? []).map(s => cal.state(m, kind, s, of.get(`${m.uuid}|${s}`))), ...(past.has(m.uuid) ? {} : { guest: true }),
      }
    }),
  }
}
async function remind(ctx: Ctx) {
  const e = await me_of(ctx), at = period_of(ctx.query), { kind, start } = at, ids = ctx.data?.ids
  if (!Array.isArray(ids)) throw bad('Người nhận không hợp lệ')
  const led = (await led_by(e.uuid)).filter(m => ids.includes(m.uuid)), cal = await load_calendar(led.map(m => m.uuid), kind, start), t = now()
  for (const m of led) {
    const { at: due_at, owed } = cal.due(m, kind, start), deadline = owed ? `, hạn ${due_at.slice(11, 16)} ${due_at.slice(8, 10)}/${due_at.slice(5, 7)}` : ''
    if (!cal.asked(m, kind, start)) continue
    await atomic(async () => {
      const p = (await db().query<{ uuid: string }>(`INSERT INTO report_domain_paper (uuid, owner_id, kind, period_start, reminded_at, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$5,$5)
        ON CONFLICT (owner_id, kind, period_start) DO UPDATE SET reminded_at = excluded.reminded_at
          WHERE report_domain_paper.sent IS NULL AND (report_domain_paper.reminded_at IS NULL OR report_domain_paper.reminded_at <= $6) RETURNING uuid`,
        [randomUUID(), m.uuid, kind, start, t, new Date(t.getTime() - REMIND_GAP_MS)])).rows[0]
      if (!p) return // already sent, or reminded within the hour
      await notify({
        recipient: { uuid: m.uuid }, kind: 'report', title: `⏰ Nhắc gửi báo cáo ${period_label(kind, start).split(' ')[0]}`,
        body: `${e.display_name || e.employee_code} nhắc bạn gửi báo cáo ${period_label(kind, start)}${deadline}`, target_type: 'report', target_uuid: p.uuid,
      })
    })
  }
  return team_desk(e.uuid, at)
}

// ---------------------------------------------------------------- menu, links, files
/** `count`: reports whose deadline is today or has passed in a period still running. `owes` / `leads` / `reads`: whether this person sends
 *  reports, has people who send them theirs, or was only added to some. */
async function due_count(ctx: Ctx) {
  const e = await me_of(ctx), m = await self(e)
  const reads = (await db().query(`SELECT 1 FROM report_domain_recipient r JOIN report_domain_paper p ON p.uuid = r.paper_id AND p.sent IS NOT NULL WHERE r.employee_id = $1
    UNION ALL SELECT 1 FROM calendar_domain_event ev JOIN calendar_domain_eventtype t ON t.uuid = ev.type_id AND t.kind = 'checkin' WHERE ev.created_by_id = $1 LIMIT 1`, [m.uuid])).rows.length > 0
  const leads = (await led_by(m.uuid)).length > 0
  const role = await role_duty(m.uuid)
  if (!m.boss_id) return { ...role, count: 0, owes: false, leads, reads }
  const cal = await load_calendar([m.uuid], 'day', today())
  let count = 0
  for (const k of KINDS) {
    const s = period_start(k, today()), { day, owed } = cal.due(m, k, s)
    if (owed && day <= today() && !(await papers_of(m.uuid, k, [s])).get(s)?.sent) count++
  }
  return { ...role, count: count + role.count, owes: true, leads, reads }
}
/** Where a notification or a check-in leads. */
async function open_link(ctx: Ctx) {
  const e = await me_of(ctx), p = await reached(ctx.params.id, e.uuid)
  return { mine: p.owner_id === e.uuid, kind: p.kind, start: p.start, person_id: p.owner_id }
}
async function file_download(ctx: Ctx) {
  const e = await me_of(ctx), f = (await db().query<FileRow>('SELECT * FROM report_domain_paperfile WHERE uuid = $1', [ctx.params.id])).rows[0]
  if (!f) throw notFound()
  const p = await reached(f.paper_id, e.uuid)
  if (p.owner_id !== e.uuid && !p.sent!.files.includes(f.uuid)) throw notFound()
  try { return await protected_file_response(f.storage_key, f.original_name, f.content_type) } catch (err) {
    if (err instanceof FileNotFoundError) throw notFound()
    throw err
  }
}

export const views: [string, ViewDef][] = [
  ['', defineView({ get: async ctx => { const e = await me_of(ctx), { kind, start } = period_of(ctx.query); return { checkins: await checkins(e.uuid, kind, start) } } })],
  ['due/', defineView({ get: due_count })],
  ['mine/', defineView({ get: async ctx => desk(await self(await me_of(ctx)), period_of(ctx.query)), put: mine_save })],
  ['mine/send/', defineView({ post: mine_send })],
  ['mine/files/', defineView({ post: mine_attach })],
  ['mine/files/<uuid:id>/', defineView({ delete: mine_detach })],
  ['team/', defineView({ get: async ctx => team_desk((await me_of(ctx)).uuid, period_of(ctx.query)) })],
  ['team/remind/', defineView({ post: remind })],
  ['open/<uuid:id>/', defineView({ get: open_link })],
  ['files/<uuid:id>/', defineView({ get: file_download })],
  ...role_views,
]
