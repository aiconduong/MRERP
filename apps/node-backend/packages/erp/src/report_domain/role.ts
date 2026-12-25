// ADR-0174: Báo cáo Ads / Báo cáo Test, under /api/v1/reports/role/. The daily report of an Ads or Test person is what
// they already post in the Team's chat group: screenshots and a few lines. ADR-0215: only the people at "Gửi cho" read it
// once sent: whoever the writer chose, the Leader included unless taken out (ADR 20261225). Owed every working day, whatever day / week / month says.
import { randomUUID } from 'node:crypto'
import { type Ctx, type ViewDef, apiError, atomic, currentDb, defineView, drfDateTime, notFound, now } from '@mrerp/core'
import { addDaysStr } from '../calendar_domain/recurrence.js'
import { FileNotFoundError, type StoredFile, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { notify } from '../dashboard_domain/services.js'
import { ACTIVE_SQL, UUID_RE, person_target } from '../docs_domain/views.js'
import { get_actor_employee } from '../people_domain/access.js'
import { BACK, Calendar, type Member, led_by, member_of, members } from './duty.js'
import { bad, today } from './periods.js'

export type RoleKind = 'ads' | 'test'
const KINDS: RoleKind[] = ['ads', 'test'], LABEL: Record<RoleKind, string> = { ads: 'Báo cáo Ads', test: 'Báo cáo Test' }
const BASE = '/api/v1/reports/role/', MAX_TEXT = 4000, MAX_PICTURES = 6, MAX_ALSO = 10, HISTORY = 8, REMIND_GAP_MS = 60 * 60_000
const PICTURE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const db = () => currentDb()
const forbidden = () => apiError(403, 'Bạn không viết báo cáo này', 'permission_denied')

interface Sent { text: string; pictures: string[] }
interface Paper { uuid: string; owner_id: string; kind: RoleKind; day: string; body: string; sent: Sent | null; first_sent_at: string | null; sent_at: string | null; due_at: string | null; reminded_at: string | null; skip_leader: boolean }
interface Picture { uuid: string; paper_id: string; storage_key: string; content_type: string }
const PAPER = 'SELECT p.*, p.day::text AS day FROM report_domain_rolepaper p'

// ---------------------------------------------------------------- who writes which report
interface Staff { uuid: string; team_id: string | null; rank: string; job_title: string; second_job_title: string; leads: boolean }
const kind_of = (title: string): RoleKind | null => /^ads(\s|$)/i.test(title.trim()) ? 'ads' : /^test/i.test(title.trim()) ? 'test' : null
/** Leaders and the CEO read; they do not write one. */
const writes = (s: Staff | undefined): RoleKind[] => !s || s.leads || s.rank === 'leader' || s.rank === 'ceo' ? [] : KINDS.filter(k => kind_of(s.job_title) === k || kind_of(s.second_job_title) === k)
const STAFF = `SELECT e.uuid, e.team_id, e.rank, e.job_title, e.second_job_title,
  EXISTS (SELECT 1 FROM people_domain_teamleadership tl JOIN people_domain_team t ON t.uuid = tl.team_id AND t.is_active WHERE tl.leader_id = e.uuid) AS leads
  FROM people_domain_employee e WHERE ${ACTIVE_SQL('e')}`
const staff_of = async (ids: string[]) => new Map(ids.length ? (await db().query<Staff>(`${STAFF} AND e.uuid = ANY($1::uuid[])`, [ids])).rows.map(s => [s.uuid, s]) : [])

/** Which Ads / Test reports each of these people writes. */
export const role_kinds_of = async (ids: string[]) => new Map([...await staff_of(ids)].map(([id, s]) => [id, writes(s)]))

/** Writers who named this person at "Gửi cho" for this kind, and still write it. */
async function named_by(me: string, kind: RoleKind): Promise<string[]> {
  const ids = (await db().query<{ id: string }>('SELECT owner_id AS id FROM report_domain_rolealso WHERE employee_id = $1 AND kind = $2', [me, kind])).rows.map(r => r.id), staff = await staff_of(ids)
  return ids.filter(id => writes(staff.get(id)).includes(kind))
}
/** Whose report of this kind the reader sees: the people they lead, whoever named them, and their own. Not their Team's (ADR-0215). */
async function audience(me: string, kind: RoleKind): Promise<{ ids: string[]; led: string[]; writer: boolean }> {
  const mine = (await staff_of([me])).get(me), led_all = await led_by(me), led_staff = await staff_of(led_all.map(m => m.uuid))
  const led = led_all.map(m => m.uuid).filter(id => writes(led_staff.get(id)).includes(kind)), writer = writes(mine).includes(kind)
  return { ids: [...new Set([...(writer ? [me] : []), ...led, ...await named_by(me, kind)])], led, writer }
}
/** For the menu: the reports this person writes, those their people write, how many of their own are due today, and
 *  `optional`: day / week / month are owed by nobody. */
export async function role_duty(me: string): Promise<{ kinds: RoleKind[]; team_kinds: RoleKind[]; count: number; optional: boolean }> {
  const optional = !((await db().query<{ owed: boolean }>('SELECT owed FROM report_domain_setting WHERE id = 1')).rows[0]?.owed ?? true)
  const kinds = writes((await staff_of([me])).get(me)), led = await staff_of((await led_by(me)).map(m => m.uuid))
  const team_kinds: RoleKind[] = []
  for (const k of KINDS) if ([...led.values()].some(s => writes(s).includes(k)) || (await named_by(me, k)).length) team_kinds.push(k)
  const m = kinds.length ? await member_of(me) : null
  if (!m) return { kinds: [], team_kinds, count: 0, optional }
  const day = today(), cal = await Calendar.load([me], day, day)
  if (cal.duty(m, 'role') === 'off') return { kinds: [], team_kinds, count: 0, optional } // the Leader does not ask for it
  const sent = new Set((await db().query<{ kind: RoleKind }>('SELECT kind FROM report_domain_rolepaper WHERE owner_id = $1 AND day = $2 AND sent IS NOT NULL', [me, day])).rows.map(r => r.kind))
  return { optional, kinds, team_kinds, count: cal.due(m, 'day', day, 'role').owed ? kinds.filter(k => !sent.has(k)).length : 0 }
}

// ---------------------------------------------------------------- request, shapes
function at_of(query: Record<string, unknown>): { kind: RoleKind; day: string } {
  const { kind, date } = query
  if (!KINDS.includes(kind as RoleKind)) throw bad('Loại báo cáo không hợp lệ')
  if (typeof date !== 'string' || !/^(19|20)\d{2}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw bad('Ngày không hợp lệ')
  if (date > today()) throw bad('Chưa tới ngày báo cáo này')
  return { kind: kind as RoleKind, day: date }
}
const me_of = async (ctx: Ctx) => (await get_actor_employee(ctx.user)).uuid
async function writer_of(ctx: Ctx, kind: RoleKind): Promise<Member> {
  const me = await me_of(ctx), m = writes((await staff_of([me])).get(me)).includes(kind) ? await member_of(me) : null
  if (!m?.boss_id) throw forbidden()
  return m
}
const calendar = (ids: string[], day: string) => Calendar.load(ids, [day, addDaysStr(today(), -BACK.day)].sort()[0], today())
const person = (m: Member) => ({ id: m.uuid, full_name: m.name, username: m.code, position: m.job_title })
const picture_out = (uuid: string) => ({ uuid, url: `${BASE}pictures/${uuid}/` })
const report_out = (p: Paper | undefined) => p?.sent ? { text: p.sent.text, pictures: p.sent.pictures.map(picture_out), sent_at: drfDateTime(p.sent_at!) } : null
async function also_of(owner: string, kind: RoleKind) {
  return (await db().query<{ id: string; full_name: string; username: string; position: string }>(`SELECT e.uuid AS id, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS full_name, e.employee_code AS username, e.job_title AS position
    FROM report_domain_rolealso a JOIN people_domain_employee e ON e.uuid = a.employee_id WHERE a.owner_id = $1 AND a.kind = $2 ORDER BY a.created_at, e.employee_code`, [owner, kind])).rows
}
/** Whether this person's reports go to the Leader: always, until the writer takes the Leader out. */
const to_leader = async (owner: string, kind: RoleKind) => (await db().query<{ to_leader: boolean }>('SELECT to_leader FROM report_domain_rolechoice WHERE owner_id = $1 AND kind = $2', [owner, kind])).rows[0]?.to_leader ?? true
const pictures_of = async (paper: string) => (await db().query<Picture>('SELECT * FROM report_domain_rolepicture WHERE paper_id = $1 ORDER BY created_at, uuid', [paper])).rows

// ---------------------------------------------------------------- the writer
async function desk(m: Member, kind: RoleKind, day: string) {
  const cal = await calendar([m.uuid], day), past = cal.before(m, 'day', HISTORY)
  const papers = new Map((await db().query<Paper>(`${PAPER} WHERE p.owner_id = $1 AND p.kind = $2 AND p.day = ANY($3::date[])`, [m.uuid, kind, [day, ...past]])).rows.map(p => [p.day, p])), p = papers.get(day)
  const leader = { id: m.boss_id!, full_name: m.boss_name, username: m.boss_code, position: m.to === 'ceo' ? 'CEO' : 'Leader' }, also = await also_of(m.uuid, kind)
  const lead = p?.sent ? !p.skip_leader : await to_leader(m.uuid, kind)
  const seen = new Map(p?.sent ? (await db().query<{ id: string; seen_at: string }>('SELECT employee_id AS id, seen_at FROM report_domain_roleseen WHERE paper_id = $1', [p.uuid])).rows.map(r => [r.id, r.seen_at]) : [])
  return {
    kind, date: day, state: cal.state(m, 'day', day, p, 'role'), due_at: cal.due(m, 'day', day, 'role').at, sent_at: p?.sent_at ? drfDateTime(p.sent_at) : null,
    leader,
    also, recipients: [...(lead ? [leader] : []), ...also].map(x => ({ ...x, fixed: false, seen_at: seen.has(x.id) ? drfDateTime(seen.get(x.id)!) : null })),
    text: p?.body ?? '', pictures: p ? (await pictures_of(p.uuid)).map(x => picture_out(x.uuid)) : [], report: report_out(p),
    history: past.map(d => ({ date: d, state: cal.state(m, 'day', d, papers.get(d), 'role') })),
  }
}
/** The writer's paper of the day, locked. A day that is over keeps the report as it was sent. */
async function open_paper(m: Member, kind: RoleKind, day: string): Promise<Paper> {
  await db().query('INSERT INTO report_domain_rolepaper (uuid, owner_id, kind, day, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$5) ON CONFLICT (owner_id, kind, day) DO NOTHING', [randomUUID(), m.uuid, kind, day, now()])
  const p = (await db().query<Paper>(`${PAPER} WHERE p.owner_id = $1 AND p.kind = $2 AND p.day = $3 FOR UPDATE`, [m.uuid, kind, day])).rows[0]
  if (p.sent && day < today()) throw apiError(409, 'Ngày này đã gửi và đã đóng', 'conflict')
  return p
}
function text_of(v: unknown): string {
  if (typeof v !== 'string' || v.includes('\0')) throw bad('Nội dung không hợp lệ')
  if (v.length > MAX_TEXT) throw bad('Nội dung quá dài')
  return v
}
async function save(ctx: Ctx) {
  const { kind, day } = at_of(ctx.query), m = await writer_of(ctx, kind), body = text_of(ctx.data?.text)
  await atomic(async () => { const p = await open_paper(m, kind, day); await db().query('UPDATE report_domain_rolepaper SET body = $2, updated_at = $3 WHERE uuid = $1', [p.uuid, body, now()]) })
  return desk(m, kind, day)
}
async function attach(ctx: Ctx) {
  const { kind, day } = at_of(ctx.query), m = await writer_of(ctx, kind), uploads = ctx.files.filter(f => f.field === 'files'), stored: StoredFile[] = []
  if (!uploads.length) throw bad('Chưa chọn ảnh')
  if (uploads.some(f => !PICTURE_TYPES.has((f.mimetype ?? '').split(';')[0].trim().toLowerCase()))) throw bad('Chỉ nhận ảnh JPG, PNG hoặc WebP')
  try {
    await atomic(async () => {
      const p = await open_paper(m, kind, day), fresh = (await pictures_of(p.uuid)).filter(x => !p.sent?.pictures.includes(x.uuid))
      if (fresh.length + uploads.length > MAX_PICTURES) throw bad(`Tối đa ${MAX_PICTURES} ảnh`)
      for (const f of uploads) stored.push(await save_upload(f, 'reports'))
      const t = now().getTime() // keeps the order they were picked in
      for (const [i, f] of stored.entries()) await db().query('INSERT INTO report_domain_rolepicture (uuid, paper_id, storage_key, content_type, size, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [randomUUID(), p.uuid, f.storage_key, f.content_type, f.size, new Date(t + i)])
    })
  } catch (e) {
    for (const f of stored) await delete_stored_file(f.storage_key)
    throw e
  }
  return desk(m, kind, day)
}
/** The people the writer adds at "Gửi cho" for this kind of report; `to_leader` says whether the Leader is among them. Kept
 *  for the following days. Today's report changes hands at once; those of earlier days stay with who received them. */
async function save_also(ctx: Ctx) {
  const kind = ctx.query.kind
  if (!KINDS.includes(kind as RoleKind)) throw bad('Loại báo cáo không hợp lệ')
  const m = await writer_of(ctx, kind as RoleKind), ids = ctx.data?.ids, lead = ctx.data?.to_leader
  if (!Array.isArray(ids) || ids.length > MAX_ALSO || (lead !== undefined && typeof lead !== 'boolean')) throw bad('Người nhận không hợp lệ')
  await atomic(async () => {
    const old = new Set((await db().query<{ id: string }>('SELECT employee_id AS id FROM report_domain_rolealso WHERE owner_id = $1 AND kind = $2 FOR UPDATE', [m.uuid, kind])).rows.map(r => r.id)), keep: string[] = []
    for (const raw of ids) {
      const id = typeof raw === 'string' ? raw.toLowerCase() : raw
      if (id === m.boss_id) throw bad('Leader đã nhận báo cáo này')
      keep.push(old.has(id) ? id : (await person_target(id, m.uuid)).uuid) // someone already named may stay; a new name must be active
    }
    await db().query('DELETE FROM report_domain_rolealso WHERE owner_id = $1 AND kind = $2 AND NOT (employee_id = ANY($3::uuid[]))', [m.uuid, kind, keep])
    if (lead !== undefined) await db().query('INSERT INTO report_domain_rolechoice (owner_id, kind, to_leader) VALUES ($1,$2,$3) ON CONFLICT (owner_id, kind) DO UPDATE SET to_leader = excluded.to_leader', [m.uuid, kind, lead])
    if (!keep.length && !(await to_leader(m.uuid, kind as RoleKind)) && (await db().query('SELECT 1 FROM report_domain_rolepaper WHERE owner_id = $1 AND kind = $2 AND day = $3 AND sent IS NOT NULL', [m.uuid, kind, today()])).rows.length) throw bad('Báo cáo đã gửi cần ít nhất một người nhận')
    if (lead !== undefined) await db().query('UPDATE report_domain_rolepaper SET skip_leader = $4 WHERE owner_id = $1 AND kind = $2 AND day = $3 AND sent IS NOT NULL', [m.uuid, kind, today(), !lead])
    const t = now().getTime()
    for (const [i, id] of keep.entries()) await db().query('INSERT INTO report_domain_rolealso (owner_id, kind, employee_id, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [m.uuid, kind, id, new Date(t + i)])
  })
  return desk(m, kind as RoleKind, today())
}
/** A picture not sent yet goes at once; one the recipients are reading stays until the report is sent again without it. */
async function detach(ctx: Ctx) {
  const me = await me_of(ctx)
  const gone = await atomic(async () => {
    const x = (await db().query<Picture & { owner_id: string; sent: Sent | null }>('SELECT x.*, p.owner_id, p.sent FROM report_domain_rolepicture x JOIN report_domain_rolepaper p ON p.uuid = x.paper_id WHERE x.uuid = $1 FOR UPDATE OF p', [ctx.params.id])).rows[0]
    if (!x || x.owner_id !== me) throw notFound()
    if (x.sent?.pictures.includes(x.uuid)) return null
    await db().query('DELETE FROM report_domain_rolepicture WHERE uuid = $1', [x.uuid])
    return x
  })
  if (gone) await delete_stored_file(gone.storage_key)
  return null
}
/** Sends the text and the pictures named, in that order; pictures left out are deleted. */
async function send(ctx: Ctx) {
  const { kind, day } = at_of(ctx.query), m = await writer_of(ctx, kind), text = text_of(ctx.data?.text).trim(), ids = ctx.data?.pictures
  if (!Array.isArray(ids) || ids.length > MAX_PICTURES || ids.some(id => typeof id !== 'string' || !UUID_RE.test(id)) || new Set(ids).size !== ids.length) throw bad('Ảnh không hợp lệ')
  if (!text && !ids.length) throw bad('Hãy dán ảnh hoặc viết nội dung báo cáo')
  const lead = await to_leader(m.uuid, kind)
  if (!lead && !(await also_of(m.uuid, kind)).length) throw bad('Hãy chọn người nhận báo cáo')
  const gone = await atomic(async () => {
    const p = await open_paper(m, kind, day), all = await pictures_of(p.uuid)
    if (ids.some(id => !all.some(x => x.uuid === id))) throw bad('Ảnh không hợp lệ')
    const left = all.filter(x => !ids.includes(x.uuid))
    if (left.length) await db().query('DELETE FROM report_domain_rolepicture WHERE uuid = ANY($1::uuid[])', [left.map(x => x.uuid)])
    const cal = await calendar([m.uuid], day)
    await db().query('UPDATE report_domain_rolepaper SET body = $2, sent = $3::jsonb, sent_at = $4, first_sent_at = COALESCE(first_sent_at, $4), due_at = COALESCE(due_at, $5::timestamptz), skip_leader = $6, updated_at = $4 WHERE uuid = $1',
      [p.uuid, text, JSON.stringify({ text, pictures: ids } satisfies Sent), now(), cal.due(m, 'day', day, 'role').at, !lead])
    // Added people have no list of who owes them a report, so they are told, once per report.
    if (!p.sent) for (const x of await also_of(m.uuid, kind)) await notify({ recipient: { uuid: x.id }, kind: 'report', title: `📊 ${LABEL[kind]}`,
      body: `${m.name} gửi bạn ${LABEL[kind]} ngày ${day.split('-').reverse().join('/')}`, target_type: 'report', deduplication_key: `rolereport:${p.uuid}:${x.id}` })
    return left
  })
  for (const x of gone) await delete_stored_file(x.storage_key)
  return desk(m, kind, day)
}

// ---------------------------------------------------------------- the Team
async function team(me: string, kind: RoleKind, day: string) {
  const who = await audience(me, kind)
  if (!who.ids.length) throw forbidden()
  const all = await members(who.ids), cal = await calendar(all.map(m => m.uuid), day)
  const papers = new Map((await db().query<Paper>(`${PAPER} WHERE p.kind = $1 AND p.day = $2 AND p.owner_id = ANY($3::uuid[])`, [kind, day, who.ids])).rows.map(p => [p.owner_id, p]))
  const named = new Set(await named_by(me, kind)), withheld = (p: Paper | undefined) => !!p?.sent && p.skip_leader && p.owner_id !== me && !named.has(p.owner_id)
  const read = [...papers.values()].filter(p => p.sent && p.owner_id !== me && !withheld(p)).map(p => p.uuid)
  if (read.length) await db().query('INSERT INTO report_domain_roleseen (paper_id, employee_id, seen_at) SELECT x, $2, $3 FROM unnest($1::uuid[]) x ON CONFLICT DO NOTHING', [read, me, now()])
  return {
    due_at: cal.common_due('day', day),
    rows: all.map(m => { const p = papers.get(m.uuid); return { person: person(m), state: cal.state(m, 'day', day, p, 'role'), asked: cal.asked(m, 'day', day, 'role'), sent_at: p?.sent_at ? drfDateTime(p.sent_at) : null, reminded_at: p?.reminded_at ? drfDateTime(p.reminded_at) : null, report: withheld(p) ? null : report_out(p), ...(withheld(p) ? { withheld: true } : {}) } }),
  }
}
async function remind(ctx: Ctx) {
  const e = await get_actor_employee(ctx.user), { kind, day } = at_of(ctx.query), ids = ctx.data?.ids
  if (!Array.isArray(ids)) throw bad('Người nhận không hợp lệ')
  const who = await audience(e.uuid, kind)
  if (!who.led.length) throw forbidden()
  const led = await members(who.led.filter(id => ids.includes(id))), cal = await calendar(led.map(m => m.uuid), day), t = now()
  for (const m of led) {
    const { at, owed } = cal.due(m, 'day', day, 'role')
    if (!cal.asked(m, 'day', day, 'role')) continue
    await atomic(async () => {
      const p = (await db().query<{ uuid: string }>(`INSERT INTO report_domain_rolepaper (uuid, owner_id, kind, day, reminded_at, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$5,$5)
        ON CONFLICT (owner_id, kind, day) DO UPDATE SET reminded_at = excluded.reminded_at
          WHERE report_domain_rolepaper.sent IS NULL AND (report_domain_rolepaper.reminded_at IS NULL OR report_domain_rolepaper.reminded_at <= $6) RETURNING uuid`,
        [randomUUID(), m.uuid, kind, day, t, new Date(t.getTime() - REMIND_GAP_MS)])).rows[0]
      if (!p) return // already sent, or reminded within the hour
      await notify({ recipient: { uuid: m.uuid }, kind: 'report', title: `⏰ Nhắc gửi ${LABEL[kind]}`,
        body: `${e.display_name || e.employee_code} nhắc bạn gửi ${LABEL[kind]} ngày ${day.split('-').reverse().join('/')}${owed ? `, hạn ${at.slice(11, 16)}` : ''}`, target_type: 'report' })
    })
  }
  return team(e.uuid, kind, day)
}
/** The writer sees every picture of theirs; a reader only those of the report as sent. */
async function picture(ctx: Ctx) {
  const me = await me_of(ctx)
  const x = (await db().query<Picture & { owner_id: string; kind: RoleKind; sent: Sent | null; skip_leader: boolean }>('SELECT x.*, p.owner_id, p.kind, p.sent, p.skip_leader FROM report_domain_rolepicture x JOIN report_domain_rolepaper p ON p.uuid = x.paper_id WHERE x.uuid = $1', [ctx.params.id])).rows[0]
  if (!x || (x.owner_id !== me && !(x.sent?.pictures.includes(x.uuid) && (x.skip_leader ? await named_by(me, x.kind) : (await audience(me, x.kind)).ids).includes(x.owner_id)))) throw notFound()
  try { return await protected_file_response(x.storage_key, `bao-cao-${x.uuid.slice(0, 8)}`, x.content_type) } catch (err) {
    if (err instanceof FileNotFoundError) throw notFound()
    throw err
  }
}

export const role_views: [string, ViewDef][] = [
  ['role/', defineView({ get: async ctx => { const { kind, day } = at_of(ctx.query); return desk(await writer_of(ctx, kind), kind, day) }, put: save })],
  ['role/send/', defineView({ post: send })],
  ['role/also/', defineView({ put: save_also })],
  ['role/pictures/', defineView({ post: attach })],
  ['role/pictures/<uuid:id>/', defineView({ get: picture, delete: detach })],
  ['role/team/', defineView({ get: async ctx => { const { kind, day } = at_of(ctx.query); return team(await me_of(ctx), kind, day) } })],
  ['role/team/remind/', defineView({ post: remind })],
]
