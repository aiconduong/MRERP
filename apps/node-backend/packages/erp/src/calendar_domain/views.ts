// Port of work.mrecom.vn backend/routes/calendar.js (ADR-0145). Same rules: everyone creates; the list shows only events
// I created or am invited to; creator or admin (CEO rank, superuser, HR capability) edits/deletes/attaches; only
// attendees respond. Files are stored in MEDIA_ROOT and downloaded through an authenticated route (contract diff 2).
import { randomUUID } from 'node:crypto'
import { type Ctx, type RequestUser, atomic, currentDb, drfDateTime, notFound, permissionDenied, validationError } from '@mrerp/core'
import { FileNotFoundError, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { notify } from '../dashboard_domain/services.js'
import { reachable_document } from '../docs_domain/views.js'
import { type Employee, getActorEmployee } from '../platform/identity.js'
import { clip, fmtVN, normalizeRange } from './store.js'
import { type Recurrence, addDaysStr, daysBetween, occurrenceDates, parseRecurrence } from './recurrence.js'

export const PREFIX = '/api/v1/calendar/'
export const HR_CAPABILITY = 'people_domain.view_hr_detail'
export const MAX_FILES = 10
export const MAX_FILE_SIZE = 25 * 1024 * 1024

const db = () => currentDb()
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const asUuid = (v: unknown): string | null => (typeof v === 'string' && UUID_RE.test(v.trim()) ? v.trim().toLowerCase() : null)

interface Actor { user: RequestUser; employee: Employee; admin: boolean }

/** isAdmin / canManageTypes: CEO rank, superuser or HR capability. */
export function isCalendarAdmin(user: RequestUser, employee: Employee): boolean {
  return employee.rank === 'ceo' || !!(user as any).is_superuser || user.hasPerm(HR_CAPABILITY)
}

async function actorOf(ctx: Ctx): Promise<Actor> {
  const employee = await getActorEmployee(ctx)
  return { user: ctx.user, employee, admin: isCalendarAdmin(ctx.user, employee) }
}

interface EventRow {
  uuid: string; title: string; description: string | null; type_id: string | null; start_at: string; end_at: string
  all_day: boolean; location: string | null; meeting_link: string | null; reminder_minutes: number; reminder_sent: boolean
  created_by_id: string; type_name: string | null; type_color: string | null; type_kind: string | null; creator_name: string | null
  recurrence: Recurrence | null
}
interface AttachmentRow {
  uuid: string; event_id: string; kind: string; title: string | null; url: string | null; file_path: string | null
  mime_type: string | null; size: string | number | null; document_id: string | null
}
interface Attendee { user_id: string; status: string; full_name: string; avatar: null }

const EVENT_SELECT = `
  SELECT ev.*, t.name AS type_name, t.color AS type_color, t.kind AS type_kind, e.display_name AS creator_name
  FROM calendar_domain_event ev
  LEFT JOIN calendar_domain_eventtype t ON t.uuid = ev.type_id
  LEFT JOIN people_domain_employee e ON e.uuid = ev.created_by_id`

const nameOf = (employee: Employee) => employee.display_name || employee.employee_code || 'Ai đó'

async function attendeesOf(ids: string[]): Promise<Record<string, Attendee[]>> {
  const map: Record<string, Attendee[]> = {}
  if (!ids.length) return map
  const rows = (await db().query<{ event_id: string; user_id: string; status: string; full_name: string }>(
    `SELECT a.event_id, a.employee_id AS user_id, a.status, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS full_name
     FROM calendar_domain_attendee a JOIN people_domain_employee e ON e.uuid = a.employee_id
     WHERE a.event_id = ANY($1::uuid[]) ORDER BY a.created_at, a.uuid`, [ids])).rows
  for (const r of rows) (map[r.event_id] ||= []).push({ user_id: r.user_id, status: r.status, full_name: r.full_name, avatar: null })
  return map
}

function attachmentJson(a: AttachmentRow) {
  return {
    id: a.uuid,
    kind: a.kind,
    title: a.title,
    url: a.kind === 'file' ? `${PREFIX}attachments/${a.uuid}/download/` : a.url,
    mime_type: a.mime_type,
    size: a.size == null ? null : Number(a.size),
    document_id: a.document_id,
  }
}

function decorate(ev: EventRow, actor: Actor, attendees: Attendee[], attachments: AttachmentRow[]) {
  const me = actor.employee.uuid
  const mine = attendees.find(a => a.user_id === me)
  const owner = ev.created_by_id === me
  return {
    id: ev.uuid,
    title: ev.title,
    description: ev.description,
    type_id: ev.type_id,
    type_name: ev.type_name,
    type_color: ev.type_color,
    type_kind: ev.type_kind,
    start_at: ev.start_at,
    end_at: ev.end_at,
    all_day: ev.all_day ? 1 : 0,
    location: ev.location,
    meeting_link: ev.meeting_link,
    reminder_minutes: ev.reminder_minutes,
    created_by: ev.created_by_id,
    creator_name: ev.creator_name,
    creator_avatar: null,
    attendees,
    attachments: attachments.map(attachmentJson),
    attachment_count: attachments.length,
    is_owner: owner ? 1 : 0,
    can_edit: owner || actor.admin ? 1 : 0,
    my_status: owner ? 'accepted' : (mine?.status ?? null),
    recurrence: ev.recurrence ?? null,
  }
}

async function eventRow(id: string): Promise<EventRow | undefined> {
  return (await db().query<EventRow>(`${EVENT_SELECT} WHERE ev.uuid = $1`, [id])).rows[0]
}

async function canSee(ev: Pick<EventRow, 'uuid' | 'created_by_id'>, actor: Actor): Promise<boolean> {
  if (ev.created_by_id === actor.employee.uuid || actor.admin) return true
  const r = await db().query('SELECT 1 FROM calendar_domain_attendee WHERE event_id = $1 AND employee_id = $2', [ev.uuid, actor.employee.uuid])
  return r.rows.length > 0
}

async function loadEvent(id: string, actor: Actor) {
  const ev = await eventRow(id)
  if (!ev) return null
  const attachments = (await db().query<AttachmentRow>(
    'SELECT * FROM calendar_domain_attachment WHERE event_id = $1 ORDER BY created_at, uuid', [id])).rows
  return decorate(ev, actor, (await attendeesOf([id]))[id] ?? [], attachments)
}

/** cleanUrl: drop script/data URLs, add https:// to bare hosts. */
export function cleanUrl(u: unknown): string | null {
  const s = String(u || '').trim()
  if (!s || /^(javascript|data|vbscript):/i.test(s)) return null
  return /^(https?:\/\/|\/)/i.test(s) ? s : `https://${s}`
}

/** In-app link of a document (documents workspace). */
const documentLink = (uuid: string) => `/?workspace=documents&doc=${uuid}`

async function addExtraAttachments(eventId: string, actor: Actor, list: unknown): Promise<void> {
  if (!Array.isArray(list)) return
  const ins = (kind: string, title: string, url: string, documentId: string | null) => db().query(
    `INSERT INTO calendar_domain_attachment (uuid, event_id, kind, title, url, file_path, mime_type, size, document_id, created_by_id, created_at)
     VALUES ($1, $2, $3, $4, $5, NULL, NULL, NULL, $6, $7, clock_timestamp())`,
    [randomUUID(), eventId, kind, title, url, documentId, actor.employee.uuid])
  for (const a of list.slice(0, 30)) {
    if (!a || typeof a !== 'object') continue
    if (a.kind === 'doc') {
      const docId = asUuid(a.document_id)
      if (!docId) continue
      // Only documents the actor reaches in Tài liệu (ADR-0152, docs_domain access rules).
      const doc = await reachable_document(actor.employee, docId)
      if (doc) await ins('doc', clip(doc.title || 'Tài liệu', 200), documentLink(doc.uuid), doc.uuid)
    } else if (a.kind === 'link') {
      const url = cleanUrl(a.url)
      if (url) await ins('link', clip(String(a.title || url), 200), url, null)
    }
  }
}

interface Fields {
  title: string; allDay: boolean; typeId: string | null; rem: number; description: string | null
  location: string | null; meeting_link: string | null; start_at: string; end_at: string; recurrence: Recurrence | null
}
interface Existing {
  title: string; all_day: boolean; start_at: string; end_at: string; type_id: string | null; reminder_minutes: number
  description: string | null; location: string | null; meeting_link: string | null
  recurrence?: Recurrence | null
}

/** writeFields(body, existing): same validation and messages as work.mrecom. */
async function writeFields(body: any, existing: Existing): Promise<Fields | { error: string }> {
  const title = body.title !== undefined ? String(body.title).trim() : existing.title
  if (!title) return { error: 'Nhập tiêu đề sự kiện' }
  const allDay = body.all_day !== undefined ? !!body.all_day : existing.all_day
  const range = (body.start_at !== undefined || body.end_at !== undefined || body.all_day !== undefined)
    ? normalizeRange(body.start_at ?? existing.start_at, body.end_at ?? existing.end_at, allDay)
    : { start_at: existing.start_at, end_at: existing.end_at }
  if (range.error !== undefined) return { error: range.error }
  let typeId: string | null = body.type_id !== undefined ? (body.type_id ? asUuid(String(body.type_id)) : null) : existing.type_id
  const type = typeId ? (await db().query<{ kind: string | null }>('SELECT kind FROM calendar_domain_eventtype WHERE uuid = $1', [typeId])).rows[0] : undefined
  if (!type) typeId = null
  let rem = existing.reminder_minutes
  if (body.reminder_minutes !== undefined) {
    const n = Number(body.reminder_minutes)
    rem = n > 0 ? Math.min(Math.floor(n), 2147483647) : 0
  }
  let recurrence: Recurrence | null = existing.recurrence ?? null
  if (body.recurrence !== undefined || (recurrence && range.start_at !== existing.start_at)) {
    const rr = parseRecurrence(body.recurrence !== undefined ? body.recurrence : recurrence, range.start_at.slice(0, 10))
    if (rr && 'error' in rr) return { error: rr.error }
    recurrence = rr
  }
  // ADR-0170: each turn of a check-in is one report period, so it always repeats by day, week or month.
  if (type?.kind === 'checkin' && (!recurrence || recurrence.freq === 'days')) return { error: 'Check-in phải lặp lại theo ngày, tuần hoặc tháng' }
  const description = body.description !== undefined ? (body.description ? String(body.description) : null) : existing.description
  return {
    title: clip(title, 200), allDay, typeId, rem, description,
    location: body.location !== undefined ? (clip(String(body.location || '').trim(), 300) || null) : existing.location,
    meeting_link: body.meeting_link !== undefined ? (cleanUrl(body.meeting_link) || null) : existing.meeting_link,
    start_at: range.start_at, end_at: range.end_at, recurrence,
  }
}

/** Invitable: probation/official employees whose login is not a superuser (Administrator never appears). */
const INVITABLE = `e.employment_status IN ('probation', 'official')
  AND NOT EXISTS (SELECT 1 FROM auth_user au WHERE au.id = e.identity_user_id AND au.is_superuser)`

async function setAttendees(eventId: string, creatorId: string, ids: unknown) {
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(asUuid).filter((v): v is string => !!v && v !== creatorId))]
  const have = (await db().query<{ id: string }>(
    'SELECT employee_id AS id FROM calendar_domain_attendee WHERE event_id = $1 ORDER BY created_at, uuid', [eventId])).rows.map(r => r.id)
  // New invitees must be invitable; people already invited may stay.
  const valid = new Set((await db().query<{ uuid: string }>(
    `SELECT e.uuid FROM people_domain_employee e WHERE e.uuid = ANY($1::uuid[]) AND ${INVITABLE}`, [wanted])).rows.map(r => r.uuid))
  const want = wanted.filter(id => valid.has(id) || have.includes(id))
  const added = want.filter(id => !have.includes(id))
  const removed = have.filter(id => !want.includes(id))
  for (const id of added) {
    await db().query(
      `INSERT INTO calendar_domain_attendee (uuid, event_id, employee_id, status, created_at) VALUES ($1, $2, $3, 'pending', clock_timestamp())
       ON CONFLICT (event_id, employee_id) DO NOTHING`, [randomUUID(), eventId, id])
  }
  if (removed.length) await db().query('DELETE FROM calendar_domain_attendee WHERE event_id = $1 AND employee_id = ANY($2::uuid[])', [eventId, removed])
  return { added, removed, kept: have.filter(id => want.includes(id)) }
}

async function send(recipient: string, title: string, body: string, eventId: string | null) {
  await notify({ recipient: { uuid: recipient }, kind: 'calendar', title: clip(title, 180), body, target_type: 'calendar', target_uuid: eventId })
}

const fail = (message: string) => validationError(message)

// ---------------------------------------------------------------- types
interface TypeRow { uuid: string; name: string; color: string; sort_order: number; created_by_id: string | null; created_at: string; kind: string | null }
const typeJson = (t: TypeRow) => ({ id: t.uuid, name: t.name, color: t.color, sort_order: t.sort_order, kind: t.kind, created_by: t.created_by_id, created_at: drfDateTime(t.created_at) })
const COLOR_RE = /^#[0-9a-fA-F]{6}$/

async function typesList(ctx: Ctx) {
  await actorOf(ctx)
  const rows = (await db().query<TypeRow>('SELECT * FROM calendar_domain_eventtype ORDER BY sort_order, created_at, uuid')).rows
  return rows.map(typeJson)
}

async function typesCreate(ctx: Ctx) {
  const actor = await actorOf(ctx)
  if (!actor.admin) throw permissionDenied('Không có quyền thêm loại lịch')
  const b = ctx.data ?? {}
  const name = String(b.name || '').trim()
  if (!name) throw fail('Nhập tên loại lịch')
  const color = typeof b.color === 'string' && COLOR_RE.test(b.color) ? b.color : '#0F766E'
  const max = Number((await db().query<{ m: number }>('SELECT COALESCE(MAX(sort_order), 0)::int AS m FROM calendar_domain_eventtype')).rows[0].m)
  const r = await db().query<TypeRow>(
    'INSERT INTO calendar_domain_eventtype (uuid, name, color, sort_order, created_by_id, created_at) VALUES ($1, $2, $3, $4, $5, now()) RETURNING *',
    [randomUUID(), clip(name, 60), color, max + 1, actor.employee.uuid])
  return typeJson(r.rows[0])
}

async function typesUpdate(ctx: Ctx) {
  const actor = await actorOf(ctx)
  if (!actor.admin) throw permissionDenied('Không có quyền sửa loại lịch')
  const t = (await db().query<TypeRow>('SELECT * FROM calendar_domain_eventtype WHERE uuid = $1', [ctx.params.id])).rows[0]
  if (!t) throw notFound('Không tìm thấy')
  const b = ctx.data ?? {}
  const name = b.name !== undefined ? String(b.name).trim() : t.name
  if (!name) throw fail('Tên loại lịch không được trống')
  const color = typeof b.color === 'string' && COLOR_RE.test(b.color) ? b.color : t.color
  const r = await db().query<TypeRow>('UPDATE calendar_domain_eventtype SET name = $1, color = $2 WHERE uuid = $3 RETURNING *', [clip(name, 60), color, t.uuid])
  return typeJson(r.rows[0])
}

async function typesDelete(ctx: Ctx) {
  const actor = await actorOf(ctx)
  if (!actor.admin) throw permissionDenied('Không có quyền xoá loại lịch')
  if ((await db().query("SELECT 1 FROM calendar_domain_eventtype WHERE uuid = $1 AND kind = 'checkin'", [ctx.params.id])).rows.length) throw fail('Loại Check-in đi cùng Báo cáo, không xoá được')
  const used = Number((await db().query<{ c: number }>('SELECT count(*)::int AS c FROM calendar_domain_event WHERE type_id = $1', [ctx.params.id])).rows[0].c)
  await db().query('DELETE FROM calendar_domain_eventtype WHERE uuid = $1', [ctx.params.id]) // events keep type_id NULL (ON DELETE SET NULL)
  return { ok: true, affected_events: used }
}

// ---------------------------------------------------------------- people
async function people(ctx: Ctx) {
  await actorOf(ctx)
  const q = String(ctx.query.q || '').trim().toLowerCase()
  const rows = (await db().query<{ id: string; full_name: string; position: string; department_name: string | null }>(
    `SELECT e.uuid AS id, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS full_name, e.job_title AS position, tm.name AS department_name
     FROM people_domain_employee e LEFT JOIN people_domain_team tm ON tm.uuid = e.team_id
     WHERE ${INVITABLE} ORDER BY full_name, e.employee_code`)).rows
  const out = rows.map(r => ({ id: r.id, full_name: r.full_name, avatar: null, position: r.position || null, department_name: r.department_name }))
  return q ? out.filter(r => `${r.full_name} ${r.position || ''} ${r.department_name || ''}`.toLowerCase().includes(q)) : out
}

// ---------------------------------------------------------------- events
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

async function eventsList(ctx: Ctx) {
  const actor = await actorOf(ctx)
  const from = String(ctx.query.from || '').slice(0, 10), to = String(ctx.query.to || '').slice(0, 10)
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) throw fail('Thiếu from/to (YYYY-MM-DD)')
  const me = actor.employee.uuid
  const rows = (await db().query<EventRow>(`${EVENT_SELECT}
    WHERE ev.start_at COLLATE "C" <= $1
      AND (ev.end_at COLLATE "C" >= $2 OR (ev.recurrence IS NOT NULL AND COALESCE(ev.recurrence->>'until', '9999-12-31') COLLATE "C" >= $4))
      AND (ev.created_by_id = $3 OR EXISTS (SELECT 1 FROM calendar_domain_attendee a WHERE a.event_id = ev.uuid AND a.employee_id = $3))
    ORDER BY ev.start_at COLLATE "C", ev.created_at, ev.uuid LIMIT 3000`, [`${to}T23:59`, `${from}T00:00`, me, from])).rows
  const ids = rows.map(r => r.uuid)
  const att = await attendeesOf(ids)
  const counts: Record<string, number> = {}
  if (ids.length) {
    const r = await db().query<{ event_id: string; c: number }>(
      'SELECT event_id, count(*)::int AS c FROM calendar_domain_attachment WHERE event_id = ANY($1::uuid[]) GROUP BY event_id', [ids])
    r.rows.forEach(x => { counts[x.event_id] = Number(x.c) })
  }
  const out: ReturnType<typeof decorate>[] = []
  for (const ev of rows) {
    const d = decorate(ev, actor, att[ev.uuid] ?? [], [])
    d.attachment_count = counts[ev.uuid] ?? 0
    if (!ev.recurrence) { out.push(d); continue }
    // A repeating event is listed once per repeat in the range; each copy keeps the id of the series.
    const sd = ev.start_at.slice(0, 10), span = daysBetween(sd, ev.end_at.slice(0, 10))
    for (const day of occurrenceDates(sd, ev.recurrence, addDaysStr(from, -span), to)) {
      out.push({ ...d, start_at: day + ev.start_at.slice(10), end_at: addDaysStr(day, span) + ev.end_at.slice(10) })
    }
  }
  return out.sort((a, b) => (a.start_at < b.start_at ? -1 : a.start_at > b.start_at ? 1 : 0)).slice(0, 5000)
}

async function eventsCreate(ctx: Ctx) {
  const actor = await actorOf(ctx)
  const b = ctx.data ?? {}
  const f = await writeFields(b, {
    title: '', all_day: false, start_at: '', end_at: '', type_id: null, reminder_minutes: 15, description: null, location: null, meeting_link: null,
  })
  if ('error' in f) throw fail(f.error)
  const id = randomUUID()
  await atomic(async () => {
    await db().query(
      `INSERT INTO calendar_domain_event (uuid, title, description, type_id, start_at, end_at, all_day, location, meeting_link, reminder_minutes,
         reminder_sent, created_by_id, created_at, updated_at, recurrence)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, false, $11, now(), now(), $12::jsonb)`,
      [id, f.title, f.description, f.typeId, f.start_at, f.end_at, f.allDay, f.location, f.meeting_link, f.rem, actor.employee.uuid,
        f.recurrence ? JSON.stringify(f.recurrence) : null])
    await setAttendees(id, actor.employee.uuid, b.attendee_ids)
    await addExtraAttachments(id, actor, b.attachments_add)
  })
  const who = nameOf(actor.employee)
  const invited = (await db().query<{ id: string }>('SELECT employee_id AS id FROM calendar_domain_attendee WHERE event_id = $1 ORDER BY created_at, uuid', [id])).rows
  for (const r of invited) await send(r.id, `${who} mời bạn tham dự: ${f.title}`, fmtVN(f.start_at, f.allDay), id)
  return loadEvent(id, actor)
}

async function eventsRetrieve(ctx: Ctx) {
  const actor = await actorOf(ctx)
  const ev = await eventRow(ctx.params.id)
  if (!ev) throw notFound('Không tìm thấy sự kiện')
  if (!(await canSee(ev, actor))) throw permissionDenied('Bạn không có quyền xem sự kiện này')
  return loadEvent(ev.uuid, actor)
}

async function eventsUpdate(ctx: Ctx) {
  const actor = await actorOf(ctx)
  const ex = await eventRow(ctx.params.id)
  if (!ex) throw notFound('Không tìm thấy sự kiện')
  if (ex.created_by_id !== actor.employee.uuid && !actor.admin) throw permissionDenied('Chỉ người tạo mới sửa được sự kiện')
  const b = ctx.data ?? {}
  const f = await writeFields(b, ex)
  if ('error' in f) throw fail(f.error)
  const timeChanged = f.start_at !== ex.start_at || f.end_at !== ex.end_at || JSON.stringify(f.recurrence ?? null) !== JSON.stringify(ex.recurrence ?? null)
  const remChanged = f.rem !== ex.reminder_minutes
  let diff: { added: string[]; removed: string[]; kept: string[] } = { added: [], removed: [], kept: [] }
  const removedFiles: string[] = []
  await atomic(async () => {
    await db().query(
      `UPDATE calendar_domain_event SET title = $1, description = $2, type_id = $3, start_at = $4, end_at = $5, all_day = $6, location = $7,
         meeting_link = $8, reminder_minutes = $9, reminder_sent = CASE WHEN $10::boolean THEN false ELSE reminder_sent END,
         reminded_through = CASE WHEN $10::boolean THEN NULL ELSE reminded_through END, recurrence = $12::jsonb, updated_at = now()
       WHERE uuid = $11`,
      [f.title, f.description, f.typeId, f.start_at, f.end_at, f.allDay, f.location, f.meeting_link, f.rem, timeChanged || remChanged, ex.uuid,
        f.recurrence ? JSON.stringify(f.recurrence) : null])
    if (Array.isArray(b.attendee_ids)) diff = await setAttendees(ex.uuid, ex.created_by_id, b.attendee_ids)
    if (Array.isArray(b.removed_attachment_ids)) {
      for (const aid of b.removed_attachment_ids.map(asUuid).filter(Boolean) as string[]) {
        const a = (await db().query<AttachmentRow>(
          'DELETE FROM calendar_domain_attachment WHERE uuid = $1 AND event_id = $2 RETURNING *', [aid, ex.uuid])).rows[0]
        if (a?.kind === 'file' && a.file_path) removedFiles.push(a.file_path)
      }
    }
    await addExtraAttachments(ex.uuid, actor, b.attachments_add)
  })
  for (const key of removedFiles) await delete_stored_file(key)
  const who = nameOf(actor.employee)
  for (const uid of diff.added) await send(uid, `${who} mời bạn tham dự: ${f.title}`, fmtVN(f.start_at, f.allDay), ex.uuid)
  if (timeChanged) for (const uid of diff.kept) await send(uid, `${who} đã đổi lịch: ${f.title}`, `Thời gian mới: ${fmtVN(f.start_at, f.allDay)}`, ex.uuid)
  for (const uid of diff.removed) await send(uid, `${who} đã gỡ bạn khỏi sự kiện: ${f.title}`, fmtVN(ex.start_at, ex.all_day), null)
  return loadEvent(ex.uuid, actor)
}

async function eventsDelete(ctx: Ctx) {
  const actor = await actorOf(ctx)
  const ex = await eventRow(ctx.params.id)
  if (!ex) throw notFound('Không tìm thấy sự kiện')
  if (ex.created_by_id !== actor.employee.uuid && !actor.admin) throw permissionDenied('Chỉ người tạo mới xoá được sự kiện')
  const att = (await db().query<{ id: string }>('SELECT employee_id AS id FROM calendar_domain_attendee WHERE event_id = $1 ORDER BY created_at, uuid', [ex.uuid])).rows
  const files = (await db().query<{ file_path: string | null }>(
    "SELECT file_path FROM calendar_domain_attachment WHERE event_id = $1 AND kind = 'file'", [ex.uuid])).rows
  await db().query('DELETE FROM calendar_domain_event WHERE uuid = $1', [ex.uuid])
  for (const f of files) if (f.file_path) await delete_stored_file(f.file_path)
  const who = nameOf(actor.employee)
  for (const r of att) await send(r.id, `${who} đã huỷ sự kiện: ${ex.title}`, fmtVN(ex.start_at, ex.all_day), null)
  return { ok: true }
}

async function eventsRespond(ctx: Ctx) {
  const actor = await actorOf(ctx)
  const raw = (ctx.data ?? {}).status
  const status = ['accepted', 'declined', 'pending'].includes(raw) ? raw as string : null
  if (!status) throw fail('Trạng thái không hợp lệ')
  const ev = await eventRow(ctx.params.id)
  if (!ev) throw notFound('Không tìm thấy sự kiện')
  const r = await db().query(
    'UPDATE calendar_domain_attendee SET status = $1 WHERE event_id = $2 AND employee_id = $3 AND status <> $1',
    [status, ev.uuid, actor.employee.uuid])
  if (!r.rowCount) {
    const invited = (await db().query('SELECT 1 FROM calendar_domain_attendee WHERE event_id = $1 AND employee_id = $2', [ev.uuid, actor.employee.uuid])).rows.length
    if (!invited) throw permissionDenied('Bạn không nằm trong danh sách mời')
    return loadEvent(ev.uuid, actor)
  }
  if (status !== 'pending') {
    await send(ev.created_by_id, `${nameOf(actor.employee)} ${status === 'accepted' ? 'sẽ tham dự' : 'từ chối tham dự'}: ${ev.title}`,
      fmtVN(ev.start_at, ev.all_day), ev.uuid)
  }
  return loadEvent(ev.uuid, actor)
}

async function eventsAttach(ctx: Ctx) {
  const actor = await actorOf(ctx)
  const ev = await eventRow(ctx.params.id)
  if (!ev) throw notFound('Không tìm thấy sự kiện')
  if (ev.created_by_id !== actor.employee.uuid && !actor.admin) throw permissionDenied('Chỉ người tạo mới đính kèm được')
  const uploads = ctx.files.filter(f => f.field === 'files')
  if (uploads.length > MAX_FILES) throw validationError({ files: `Tối đa ${MAX_FILES} tệp mỗi lần.` })
  const stored: string[] = []
  try {
    await atomic(async () => {
      for (const upload of uploads) {
        // Any file type (work.mrecom accepted all); unknown types are served only as downloads.
        const meta = await save_upload(upload, 'calendar', { max_file_size: MAX_FILE_SIZE, any_type: true })
        stored.push(meta.storage_key)
        await db().query(
          `INSERT INTO calendar_domain_attachment (uuid, event_id, kind, title, url, file_path, mime_type, size, document_id, created_by_id, created_at)
           VALUES ($1, $2, 'file', $3, NULL, $4, $5, $6, NULL, $7, clock_timestamp())`,
          [randomUUID(), ev.uuid, clip(meta.original_name, 200), meta.storage_key, clip(meta.content_type, 120), meta.size, actor.employee.uuid])
      }
    })
  } catch (e) {
    for (const key of stored) await delete_stored_file(key)
    throw e
  }
  return loadEvent(ev.uuid, actor)
}

async function attachmentDownload(ctx: Ctx) {
  const actor = await actorOf(ctx)
  const a = (await db().query<AttachmentRow & { created_by_id: string }>(
    "SELECT a.*, ev.created_by_id FROM calendar_domain_attachment a JOIN calendar_domain_event ev ON ev.uuid = a.event_id WHERE a.uuid = $1 AND a.kind = 'file'",
    [ctx.params.id])).rows[0]
  if (!a || !a.file_path) throw notFound('Không tìm thấy tệp')
  if (!(await canSee({ uuid: a.event_id, created_by_id: a.created_by_id }, actor))) throw permissionDenied('Bạn không có quyền xem sự kiện này')
  try {
    return await protected_file_response(a.file_path, a.title || 'tep', a.mime_type || 'application/octet-stream')
  } catch (e) {
    if (e instanceof FileNotFoundError) throw notFound('Không tìm thấy tệp')
    throw e
  }
}

export const views = {
  typesList, typesCreate, typesUpdate, typesDelete, people, eventsList, eventsCreate, eventsRetrieve, eventsUpdate, eventsDelete,
  eventsRespond, eventsAttach, attachmentDownload,
}
