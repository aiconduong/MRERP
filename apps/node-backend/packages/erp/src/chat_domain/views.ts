// ADR-0194: Tin nhắn. One "conversation" for a private chat (direct) and for groups; the same tables and endpoints.
// Who may read is decided here on every call: a member row for direct / group, the person's current Teams for a Team
// group, a working employment for the company group. Nobody else (CEO and Admin included) reads a conversation.
import { randomUUID } from 'node:crypto'
import { type Ctx, type UploadedFile, type ViewDef, apiError, atomic, currentDb, defineView, drfDateTime, notFound, now, permissionDenied, validationError } from '@mrerp/core'
import { FileNotFoundError, MAX_FILE_SIZE, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { Kind } from '../dashboard_domain/models.js'
import { real_user } from '../identity_domain/view_as.js'
import { get_actor_employee, not_admin_sql } from '../people_domain/access.js'

export const PREFIX = '/api/v1/chat/'
export const PAGE = 50
export const MAX_TEXT = 4000
export const MAX_FILES = 5
export const MAX_GROUP_MEMBERS = 100
export const RECALL_MS = 15 * 60_000
/** Files are kept this long, then only their name stays; text is kept for good. */
export const FILE_RETENTION_MS = 365 * 86_400_000

type Kind4 = 'direct' | 'group' | 'team' | 'company'
const db = () => currentDb()
const bad = (message: string) => apiError(400, message, 'validation_error')
const gone = () => notFound('Không tìm thấy cuộc trò chuyện.')
const WORKING = "e.employment_status IN ('probation', 'official')"
const NAME = "COALESCE(NULLIF(e.display_name, ''), e.employee_code)"
/** People who can be written to: working, and not the Administrator login. */
const REACHABLE = `${WORKING} AND ${not_admin_sql('e')}`
const MY_TEAMS = `SELECT t.uuid FROM people_domain_team t WHERE t.is_active AND t.uuid IN (
  SELECT team_id FROM people_domain_employee WHERE uuid = $1 UNION SELECT team_id FROM people_domain_extrateam WHERE employee_id = $1
  UNION SELECT team_id FROM people_domain_teamleadership WHERE leader_id = $1)`
/** SQL: employees `e` who belong to the Team of conversation `c` (main Team, second Team, or its Leader). */
const IN_TEAM_OF_C = `(e.team_id = c.team_id OR EXISTS (SELECT 1 FROM people_domain_extrateam x WHERE x.employee_id = e.uuid AND x.team_id = c.team_id)
  OR EXISTS (SELECT 1 FROM people_domain_teamleadership l WHERE l.leader_id = e.uuid AND l.team_id = c.team_id))`
/** SQL: employees `e` who may read conversation `c` right now. */
const READERS = `(CASE c.kind WHEN 'company' THEN TRUE WHEN 'team' THEN ${IN_TEAM_OF_C}
  ELSE EXISTS (SELECT 1 FROM chat_domain_member mm WHERE mm.conversation_id = c.uuid AND mm.employee_id = e.uuid) END)`

async function actorOf(ctx: Ctx) {
  const me = await get_actor_employee(ctx.user)
  const real = real_user(ctx)
  // Reading someone's messages through "xem với tư cách" would be reading them as Admin.
  if (real !== ctx.user && real.id !== ctx.user.id) throw permissionDenied('Không mở Tin nhắn khi đang xem với tư cách người khác.')
  if ((ctx.user as any).is_superuser) throw permissionDenied('Tài khoản quản trị không dùng Tin nhắn.')
  return me
}

const myTeams = async (me: string) => (await db().query<{ uuid: string }>(MY_TEAMS, [me])).rows.map(r => r.uuid)

/** Team groups and the company group follow the ERP: made when first needed, joined and left with the Team. */
async function follow_erp(me: string, teams: string[]): Promise<void> {
  const t = now()
  await db().query(`INSERT INTO chat_domain_conversation (uuid, kind, name, created_at, updated_at) VALUES ($1, 'company', 'Toàn công ty', $2, $2) ON CONFLICT DO NOTHING`, [randomUUID(), t])
  for (const team of teams) await db().query(`INSERT INTO chat_domain_conversation (uuid, kind, team_id, created_at, updated_at) VALUES ($1, 'team', $2, $3, $3) ON CONFLICT DO NOTHING`, [randomUUID(), team, t])
  // A newcomer starts from "everything read": years of old messages are not "unread".
  await db().query(
    `INSERT INTO chat_domain_member (conversation_id, employee_id, last_read_id, joined_at)
     SELECT c.uuid, $1, c.last_message_id, $3 FROM chat_domain_conversation c WHERE c.kind = 'company' OR (c.kind = 'team' AND c.team_id = ANY($2::uuid[]))
     ON CONFLICT DO NOTHING`, [me, teams, t])
  await db().query(
    `DELETE FROM chat_domain_member m USING chat_domain_conversation c
     WHERE c.uuid = m.conversation_id AND m.employee_id = $1 AND c.kind = 'team' AND NOT (c.team_id = ANY($2::uuid[]))`, [me, teams])
}

interface Access { uuid: string; kind: Kind4; name: string; team_id: string | null; last_message_id: string; last_read_id: string; muted: boolean; role: string }
/** The conversation, or 404 when this person may not read it (the same answer as "does not exist"). */
async function accessOf(id: string, me: string): Promise<Access> {
  const c = (await db().query<Access & { member: boolean; in_team: boolean }>(
    `SELECT c.uuid, c.kind, c.name, c.team_id, c.last_message_id, COALESCE(m.last_read_id, c.last_message_id) AS last_read_id, COALESCE(m.muted, false) AS muted,
       COALESCE(m.role, 'member') AS role, m.employee_id IS NOT NULL AS member,
       c.kind = 'team' AND c.team_id IN (${MY_TEAMS}) AS in_team
     FROM chat_domain_conversation c LEFT JOIN chat_domain_member m ON m.conversation_id = c.uuid AND m.employee_id = $1 WHERE c.uuid = $2`, [me, id])).rows[0]
  if (!c) throw gone()
  if (c.kind === 'team' ? !c.in_team : c.kind === 'company' ? false : !c.member) throw gone()
  if (!c.member) await db().query('INSERT INTO chat_domain_member (conversation_id, employee_id, last_read_id, joined_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [id, me, c.last_message_id, now()])
  return c
}

// ---------------------------------------------------------------- list
interface ListRow {
  uuid: string; kind: Kind4; name: string; team_name: string | null; muted: boolean; unread: number; members_count: number; updated_at: string
  peer_code: string | null; peer_name: string | null; peer_title: string | null; peer_working: boolean | null
  last_id: string | null; last_body: string | null; last_at: string | null; last_recalled: boolean | null; last_sender_id: string | null; last_sender: string | null; last_files: number | null; last_image: boolean | null
}
const lastWord = (name: string) => name.trim().split(/\s+/).at(-1) ?? name
const preview = (r: { body: string | null; recalled: boolean | null; files: number | null; image: boolean | null }) =>
  r.recalled ? 'Tin nhắn đã thu hồi' : r.body ? r.body : r.files ? (r.image ? 'Ảnh' : 'Tệp đính kèm') : ''

async function listFor(me: string, only?: string) {
  const teams = await myTeams(me)
  if (!only) await follow_erp(me, teams)
  const rows = (await db().query<ListRow>(
    `SELECT c.uuid, c.kind, c.name, t.name AS team_name, m.muted, c.updated_at,
       (SELECT COUNT(*)::int FROM chat_domain_message x WHERE x.conversation_id = c.uuid AND x.id > m.last_read_id AND x.sender_id <> $1 AND x.recalled_at IS NULL) AS unread,
       (SELECT COUNT(*)::int FROM people_domain_employee e WHERE ${REACHABLE} AND ${READERS}) AS members_count,
       p.employee_code AS peer_code, COALESCE(NULLIF(p.display_name, ''), p.employee_code) AS peer_name, p.job_title AS peer_title, p.employment_status IN ('probation', 'official') AS peer_working,
       lm.id AS last_id, lm.body AS last_body, lm.created_at AS last_at, lm.recalled_at IS NOT NULL AS last_recalled, lm.sender_id AS last_sender_id,
       COALESCE(NULLIF(ls.display_name, ''), ls.employee_code) AS last_sender,
       (SELECT COUNT(*)::int FROM chat_domain_attachment a WHERE a.message_id = lm.id) AS last_files,
       EXISTS (SELECT 1 FROM chat_domain_attachment a WHERE a.message_id = lm.id AND a.content_type LIKE 'image/%') AS last_image
     FROM chat_domain_member m JOIN chat_domain_conversation c ON c.uuid = m.conversation_id
     LEFT JOIN people_domain_team t ON t.uuid = c.team_id
     LEFT JOIN chat_domain_member pm ON c.kind = 'direct' AND pm.conversation_id = c.uuid AND pm.employee_id <> $1
     LEFT JOIN people_domain_employee p ON p.uuid = pm.employee_id
     LEFT JOIN chat_domain_message lm ON lm.id = c.last_message_id
     LEFT JOIN people_domain_employee ls ON ls.uuid = lm.sender_id
     WHERE m.employee_id = $1 AND (c.kind <> 'team' OR c.team_id = ANY($2::uuid[])) AND ($3::uuid IS NULL OR c.uuid = $3)
     ORDER BY COALESCE(lm.id, 0) DESC, c.created_at DESC`, [me, teams, only ?? null])).rows
  return rows.map(r => ({
    id: r.uuid, kind: r.kind,
    name: r.kind === 'direct' ? r.peer_name ?? '' : r.kind === 'team' ? r.team_name ?? '' : r.name,
    peer: r.kind === 'direct' && r.peer_code ? { code: r.peer_code, name: r.peer_name!, title: r.peer_title ?? '', working: !!r.peer_working } : null,
    members_count: r.kind === 'direct' ? 2 : Number(r.members_count), muted: r.muted, unread: Number(r.unread), stamp: drfDateTime(r.updated_at),
    last: r.last_id ? { text: preview({ body: r.last_body, recalled: r.last_recalled, files: r.last_files, image: r.last_image }), at: drfDateTime(r.last_at!), sender: lastWord(r.last_sender ?? ''), mine: r.last_sender_id === me } : null,
  }))
}

async function conversations(ctx: Ctx) { return listFor((await actorOf(ctx)).uuid) }

// ---------------------------------------------------------------- messages
interface MessageRow { id: string; sender_id: string; sender_code: string; sender_name: string; body: string; created_at: string; recalled_at: string | null; reply_to_id: string | null; reply_name: string | null; reply_sender_id: string | null; reply_body: string | null; reply_recalled: boolean | null }
interface FileRow { uuid: string; message_id: string; original_name: string; content_type: string; size: number; removed_at: string | null }

async function messagesOut(rows: MessageRow[], me: string) {
  const files = rows.length ? (await db().query<FileRow>(
    'SELECT uuid, message_id, original_name, content_type, size, removed_at FROM chat_domain_attachment WHERE message_id = ANY($1::bigint[]) ORDER BY message_id, position', [rows.map(r => r.id)])).rows : []
  const at = now().getTime()
  return rows.map(r => {
    const recalled = r.recalled_at !== null
    return {
      id: Number(r.id), sender: { code: r.sender_code, name: r.sender_name }, mine: r.sender_id === me, text: recalled ? '' : r.body, at: drfDateTime(r.created_at), edited: false, recalled,
      can_recall: !recalled && r.sender_id === me && at - new Date(r.created_at).getTime() < RECALL_MS,
      reply_to: r.reply_to_id && !recalled ? { id: Number(r.reply_to_id), name: r.reply_sender_id === me ? 'Bạn' : r.reply_name ?? '', text: r.reply_recalled ? 'Tin nhắn đã thu hồi' : r.reply_body || 'Tệp đính kèm' } : null,
      files: recalled ? [] : files.filter(f => f.message_id === r.id).map(f => ({
        name: f.original_name, kind: f.content_type.startsWith('image/') ? 'image' as const : 'file' as const, size: Number(f.size),
        expired: f.removed_at !== null, url: f.removed_at === null ? `${PREFIX}attachments/${f.uuid}/` : '',
      })),
    }
  })
}
const MESSAGE_SELECT = `SELECT g.id, g.sender_id, e.employee_code AS sender_code, ${NAME} AS sender_name, g.body, g.created_at, g.recalled_at, g.reply_to_id,
    COALESCE(NULLIF(re.display_name, ''), re.employee_code) AS reply_name, r.sender_id AS reply_sender_id, r.body AS reply_body, r.recalled_at IS NOT NULL AS reply_recalled
  FROM chat_domain_message g JOIN people_domain_employee e ON e.uuid = g.sender_id
  LEFT JOIN chat_domain_message r ON r.id = g.reply_to_id LEFT JOIN people_domain_employee re ON re.uuid = r.sender_id`

async function thread(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  const before = /^\d{1,15}$/.test(ctx.query.before ?? '') ? ctx.query.before : null
  const rows = (await db().query<MessageRow>(`${MESSAGE_SELECT} WHERE g.conversation_id = $1 AND ($2::bigint IS NULL OR g.id < $2) ORDER BY g.id DESC LIMIT ${PAGE + 1}`, [c.uuid, before])).rows
  return { has_more: rows.length > PAGE, messages: await messagesOut(rows.slice(0, PAGE).reverse(), me.uuid) }
}

async function announce(c: Access, sender: { uuid: string; name: string }, text: string, images: number, files: number) {
  const group = c.kind === 'direct' ? '' : c.kind === 'team' ? (await db().query<{ name: string }>('SELECT name FROM people_domain_team WHERE uuid = $1', [c.team_id])).rows[0]?.name ?? '' : c.name
  const body = text || (files > images ? 'Đã gửi tệp đính kèm' : 'Đã gửi ảnh')
  // One line in the bell (and one buzz on the phone) per conversation until it is opened: the key holds what the
  // person had read, so further messages of the same unread run add nothing.
  await db().query(
    `INSERT INTO dashboard_domain_notification (uuid, kind, title, body, target_type, target_uuid, deduplication_key, read_at, created_at, recipient_id)
     SELECT gen_random_uuid(), $2, $3, $4, 'chat', c.uuid, 'chat:' || c.uuid || ':' || e.uuid || ':' || COALESCE(m.last_read_id, 0), NULL, $5, e.uuid
     FROM chat_domain_conversation c JOIN people_domain_employee e ON ${REACHABLE} AND ${READERS}
     LEFT JOIN chat_domain_member m ON m.conversation_id = c.uuid AND m.employee_id = e.uuid
     WHERE c.uuid = $1 AND e.uuid <> $6 AND NOT COALESCE(m.muted, false)
     ON CONFLICT (deduplication_key) DO NOTHING`,
    [c.uuid, Kind.CHAT, (group ? `${sender.name} · ${group}` : sender.name).slice(0, 200), Array.from(body).slice(0, 200).join(''), now(), sender.uuid])
}

async function send(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), d = ctx.data ?? {}
  const text = typeof d.text === 'string' ? d.text.trim() : ''
  if (text.length > MAX_TEXT) throw bad(`Tin nhắn tối đa ${MAX_TEXT} ký tự.`)
  const uploads: UploadedFile[] = ctx.files.filter(f => f.field === 'attachments')
  if (uploads.length > MAX_FILES) throw validationError({ attachments: `Mỗi tin tối đa ${MAX_FILES} tệp.` })
  if (!text && !uploads.length) throw bad('Tin nhắn chưa có nội dung.')
  const reply = d.reply_to === undefined || d.reply_to === null || d.reply_to === '' ? null : String(d.reply_to)
  if (reply !== null && (!/^\d{1,15}$/.test(reply) || !(await db().query('SELECT 1 FROM chat_domain_message WHERE id = $1 AND conversation_id = $2', [reply, c.uuid])).rows.length)) throw bad('Tin được trả lời không thuộc cuộc trò chuyện này.')
  if (c.kind === 'direct' && !(await db().query(
    `SELECT 1 FROM chat_domain_member m JOIN people_domain_employee e ON e.uuid = m.employee_id WHERE m.conversation_id = $1 AND m.employee_id <> $2 AND ${REACHABLE}`, [c.uuid, me.uuid])).rows.length) throw bad('Người này không còn làm việc.')
  const stored: string[] = []
  let id = ''
  try {
    id = await atomic(async () => {
      const t = now()
      // Team and company groups: everyone who may read it now gets the message as unread, even before first opening Tin nhắn.
      if (c.kind === 'team' || c.kind === 'company') await db().query(
        `INSERT INTO chat_domain_member (conversation_id, employee_id, last_read_id, joined_at)
         SELECT c.uuid, e.uuid, c.last_message_id, $2 FROM chat_domain_conversation c JOIN people_domain_employee e ON ${REACHABLE} AND ${READERS} WHERE c.uuid = $1 ON CONFLICT DO NOTHING`, [c.uuid, t])
      const made = (await db().query<{ id: string }>('INSERT INTO chat_domain_message (conversation_id, sender_id, body, reply_to_id, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id', [c.uuid, me.uuid, text, reply, t])).rows[0].id
      for (const [position, f] of uploads.entries()) {
        const meta = await save_upload(f, 'chat', { max_file_size: MAX_FILE_SIZE, any_type: true })
        stored.push(meta.storage_key)
        await db().query('INSERT INTO chat_domain_attachment (uuid, message_id, original_name, storage_key, content_type, size, position, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
          [randomUUID(), made, meta.original_name, meta.storage_key, meta.content_type, meta.size, position, t])
      }
      await db().query('UPDATE chat_domain_conversation SET last_message_id = GREATEST(last_message_id, $2), updated_at = $3 WHERE uuid = $1', [c.uuid, made, t])
      await db().query('UPDATE chat_domain_member SET last_read_id = GREATEST(last_read_id, $3) WHERE conversation_id = $1 AND employee_id = $2', [c.uuid, me.uuid, made])
      return made
    })
  } catch (e) {
    for (const key of stored) await delete_stored_file(key).catch(() => undefined)
    throw e
  }
  try { await announce(c, { uuid: me.uuid, name: me.display_name || me.employee_code }, text, uploads.filter(f => f.mimetype.startsWith('image/')).length, uploads.length) }
  catch (e) { console.error('chat notification failed', e instanceof Error ? e.message : e) }
  return (await messagesOut((await db().query<MessageRow>(`${MESSAGE_SELECT} WHERE g.id = $1`, [id])).rows, me.uuid))[0]
}

async function recall(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  const m = (await db().query<{ id: string; sender_id: string; created_at: string; recalled_at: string | null }>('SELECT id, sender_id, created_at, recalled_at FROM chat_domain_message WHERE id = $1 AND conversation_id = $2', [ctx.params.message, c.uuid])).rows[0]
  if (!m) throw notFound('Không tìm thấy tin nhắn.')
  if (m.sender_id !== me.uuid) throw permissionDenied('Chỉ người gửi thu hồi được tin của mình.')
  if (m.recalled_at === null) {
    if (now().getTime() - new Date(m.created_at).getTime() >= RECALL_MS) throw bad('Chỉ thu hồi được trong 15 phút sau khi gửi.')
    const keys = await atomic(async () => {
      const t = now()
      await db().query("UPDATE chat_domain_message SET recalled_at = $2, body = '' WHERE id = $1", [m.id, t])
      await db().query('UPDATE chat_domain_conversation SET updated_at = $2 WHERE uuid = $1', [c.uuid, t])
      return (await db().query<{ storage_key: string }>('DELETE FROM chat_domain_attachment WHERE message_id = $1 RETURNING storage_key', [m.id])).rows.map(r => r.storage_key)
    })
    for (const key of keys) if (key) await delete_stored_file(key).catch(e => console.error('chat file not deleted', key, e))
  }
  return (await messagesOut((await db().query<MessageRow>(`${MESSAGE_SELECT} WHERE g.id = $1`, [m.id])).rows, me.uuid))[0]
}

async function read(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  await db().query('UPDATE chat_domain_member SET last_read_id = $3 WHERE conversation_id = $1 AND employee_id = $2', [c.uuid, me.uuid, c.last_message_id])
  await db().query("UPDATE dashboard_domain_notification SET read_at = $3 WHERE recipient_id = $1 AND target_type = 'chat' AND target_uuid = $2 AND read_at IS NULL", [me.uuid, c.uuid, now()])
  return { ok: true }
}

async function mute(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  if (typeof ctx.data?.muted !== 'boolean') throw bad('Thiếu lựa chọn tắt thông báo.')
  await db().query('UPDATE chat_domain_member SET muted = $3 WHERE conversation_id = $1 AND employee_id = $2', [c.uuid, me.uuid, ctx.data.muted])
  return (await listFor(me.uuid, c.uuid))[0]
}

async function members(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  return (await db().query<{ code: string; name: string; title: string; role: string }>(
    `SELECT e.employee_code AS code, ${NAME} AS name, e.job_title AS title, COALESCE(m.role, 'member') AS role
     FROM chat_domain_conversation c JOIN people_domain_employee e ON ${REACHABLE} AND ${READERS}
     LEFT JOIN chat_domain_member m ON m.conversation_id = c.uuid AND m.employee_id = e.uuid
     WHERE c.uuid = $1 ORDER BY (COALESCE(m.role, 'member') = 'owner') DESC, e.employee_code`, [c.uuid])).rows
}

// ---------------------------------------------------------------- starting a conversation
async function people(ctx: Ctx) {
  const me = await actorOf(ctx)
  return (await db().query(`SELECT e.employee_code AS code, ${NAME} AS name, e.job_title AS title FROM people_domain_employee e WHERE ${REACHABLE} AND e.uuid <> $1 ORDER BY e.employee_code`, [me.uuid])).rows
}

async function open(ctx: Ctx) {
  const me = await actorOf(ctx), d = ctx.data ?? {}
  if (!Array.isArray(d.member_codes) || d.member_codes.some((c: unknown) => typeof c !== 'string')) throw bad('Chưa chọn người.')
  const codes = [...new Set(d.member_codes as string[])]
  if (!codes.length) throw bad('Chưa chọn người.')
  if (codes.length + 1 > MAX_GROUP_MEMBERS) throw bad(`Mỗi nhóm tối đa ${MAX_GROUP_MEMBERS} người.`)
  const found = (await db().query<{ uuid: string }>(`SELECT e.uuid FROM people_domain_employee e WHERE ${REACHABLE} AND e.employee_code = ANY($1::text[]) AND e.uuid <> $2`, [codes, me.uuid])).rows.map(r => r.uuid)
  if (found.length !== codes.length) throw bad('Có người không còn làm việc hoặc không tồn tại.')
  const t = now()
  if (found.length === 1) {
    const key = [me.uuid, found[0]].sort().join(':')
    const id = await atomic(async () => {
      await db().query(`INSERT INTO chat_domain_conversation (uuid, kind, direct_key, created_by_id, created_at, updated_at) VALUES ($1, 'direct', $2, $3, $4, $4) ON CONFLICT DO NOTHING`, [randomUUID(), key, me.uuid, t])
      const uuid = (await db().query<{ uuid: string }>('SELECT uuid FROM chat_domain_conversation WHERE direct_key = $1', [key])).rows[0].uuid
      await db().query('INSERT INTO chat_domain_member (conversation_id, employee_id, joined_at) SELECT $1, x, $3 FROM unnest($2::uuid[]) x ON CONFLICT DO NOTHING', [uuid, [me.uuid, found[0]], t])
      return uuid
    })
    return (await listFor(me.uuid, id))[0]
  }
  const name = typeof d.name === 'string' ? d.name.trim() : ''
  if (!name) throw bad('Nhóm cần có tên.')
  if (name.length > 60) throw bad('Tên nhóm tối đa 60 ký tự.')
  const id = randomUUID()
  await atomic(async () => {
    await db().query(`INSERT INTO chat_domain_conversation (uuid, kind, name, created_by_id, created_at, updated_at) VALUES ($1, 'group', $2, $3, $4, $4)`, [id, name, me.uuid, t])
    await db().query(`INSERT INTO chat_domain_member (conversation_id, employee_id, role, joined_at) SELECT $1, x, CASE WHEN x = $3 THEN 'owner' ELSE 'member' END, $4 FROM unnest($2::uuid[]) x`, [id, [me.uuid, ...found], me.uuid, t])
  })
  return (await listFor(me.uuid, id))[0]
}

// ---------------------------------------------------------------- files
async function attachment(ctx: Ctx) {
  const me = await actorOf(ctx)
  const a = (await db().query<{ conversation_id: string; original_name: string; storage_key: string; content_type: string; removed_at: string | null }>(
    `SELECT g.conversation_id, a.original_name, a.storage_key, a.content_type, a.removed_at FROM chat_domain_attachment a JOIN chat_domain_message g ON g.id = a.message_id WHERE a.uuid = $1 AND g.recalled_at IS NULL`,
    [ctx.params.attachment])).rows[0]
  if (!a || a.removed_at !== null) throw notFound('Không tìm thấy tệp.')
  try { await accessOf(a.conversation_id, me.uuid) } catch { throw notFound('Không tìm thấy tệp.') }
  try { return await protected_file_response(a.storage_key, a.original_name, a.content_type) }
  catch (e) { if (e instanceof FileNotFoundError) throw notFound('Không tìm thấy tệp.'); throw e }
}

/** Files older than the retention are removed from the disk; the message keeps the file's name. Called once an hour. */
export async function purge_old_files(): Promise<number> {
  const rows = (await db().query<{ uuid: string; storage_key: string }>(
    `UPDATE chat_domain_attachment SET removed_at = $1 WHERE uuid IN (SELECT uuid FROM chat_domain_attachment WHERE removed_at IS NULL AND created_at < $2 LIMIT 500 FOR UPDATE SKIP LOCKED) RETURNING uuid, storage_key`,
    [now(), new Date(now().getTime() - FILE_RETENTION_MS)])).rows
  for (const r of rows) await delete_stored_file(r.storage_key).catch(e => console.error('chat file not deleted', r.storage_key, e))
  return rows.length
}

export const views: [string, ViewDef][] = [
  ['conversations/', defineView({ get: conversations, post: open })],
  ['conversations/<uuid:conversation>/messages/', defineView({ get: thread, post: send })],
  ['conversations/<uuid:conversation>/messages/<int:message>/recall/', defineView({ post: recall })],
  ['conversations/<uuid:conversation>/read/', defineView({ post: read })],
  ['conversations/<uuid:conversation>/mute/', defineView({ post: mute })],
  ['conversations/<uuid:conversation>/members/', defineView({ get: members })],
  ['people/', defineView({ get: people })],
  ['attachments/<uuid:attachment>/', defineView({ get: attachment })],
]
