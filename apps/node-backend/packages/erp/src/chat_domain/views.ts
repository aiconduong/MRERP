// ADR-0194: Tin nhắn. One "conversation" for a private chat (direct) and for groups; the same tables and endpoints.
// Who may read is decided here on every call: a member row for direct / group, the person's current Teams for a Team
// group, a working employment for the company group. Nobody else (CEO and Admin included) reads a conversation.
// ADR 20261225: the Administrator login chats as its own profile like anyone else; it still reads only what it is in.
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { type Ctx, type UploadedFile, type ViewDef, apiError, atomic, currentDb, defineView, drfDateTime, localDate, notFound, now, permissionDenied, rawResponse, runWith, runtime, validationError } from '@mrerp/core'
import { FileNotFoundError, MAX_FILE_SIZE, type StoredFile, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { settings } from '../config/settings.js'
import { Kind } from '../dashboard_domain/models.js'
import { real_user } from '../identity_domain/view_as.js'
import { get_actor_employee } from '../people_domain/access.js'
import { MANAGE_JOINED_CHATS } from '../people_domain/capabilities.js'
import { extras } from './extra.js'
import { cards, first_link } from './link_card.js'
import { listen, listening, ring, start_typing, stop_typing, typing_in } from './live.js'

export const PREFIX = '/api/v1/chat/'
export const PAGE = 50
export const MAX_TEXT = 4000
export const MAX_FILES = 10
/** A short video from a phone fits; the server takes 30 MB a request at most. */
export const MAX_CHAT_FILE = 25 * 1024 * 1024
export const MAX_GROUP_MEMBERS = 100
/** ADR-0196: the feelings a message can get (one per person), and how many conversations one forward reaches. */
export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏']
export const MAX_FORWARD = 10
const STICKER = /^[a-z0-9-]{1,40}$/
/** ADR-0199: the looks a conversation can take ('' is the app's own), and the largest group picture. */
export const COLORS = ['', 'blue', 'violet', 'pink', 'red', 'orange', 'green', 'slate']
export const WALLPAPERS = ['', 'dots', 'grid', 'waves', 'sunrise', 'mint', 'lilac', 'paper', 'night', 'sea', 'hills', 'blossom', 'city', 'space', 'snow', 'tet', 'party', 'love', 'paws', 'doodle']
export const FONTS = ['', 'serif', 'wide', 'mono']
export const MAX_LOGO = 2 * 1024 * 1024
/** People one message can name with @. */
export const MAX_MENTIONS = 20
/** ADR 20261224-tin-nhan-tag-tat-ca: the "code" that names the whole group, and the words it stands for in the text. */
export const TAG_ALL = '*'
export const TAG_ALL_NAME = 'Tất cả'
/** Files are kept this long, then only their name stays; text is kept for good. */
export const FILE_RETENTION_MS = 365 * 86_400_000
/** Đợt 1: someone counts as "in the app" this long after their screen last asked; the app asks at least once a minute. */
export const ONLINE_MS = 150_000
export const MAX_PINS = 3
export const FIND_PAGE = 50
/** Jumping to a message: this many before it, and at most this many from there on. */
export const AROUND_BEFORE = 20
export const AROUND_PAGE = 400

export type Kind4 = 'direct' | 'group' | 'team' | 'company' | 'cloud'
export const CLOUD_NAME = 'Cloud của tôi'
export const MAX_TOP = 5
export const LABELS = ['', 'work', 'customer', 'family', 'friend', 'later']
const db = () => currentDb()
export const bad = (message: string) => apiError(400, message, 'validation_error')
const gone = () => notFound('Không tìm thấy cuộc trò chuyện.')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const WORKING = "e.employment_status IN ('probation', 'official')"
const NAME = "COALESCE(NULLIF(e.display_name, ''), e.employee_code)"
/** People who can be written to: anyone working (the Administrator login too, ADR 20261225). */
const REACHABLE = WORKING
const MY_TEAMS = `SELECT t.uuid FROM people_domain_team t WHERE t.is_active AND t.uuid IN (
  SELECT team_id FROM people_domain_employee WHERE uuid = $1 UNION SELECT team_id FROM people_domain_extrateam WHERE employee_id = $1
  UNION SELECT team_id FROM people_domain_teamleadership WHERE leader_id = $1)`
/** SQL: employees `e` who belong to the Team of conversation `c` (main Team, second Team, or its Leader). */
const IN_TEAM_OF_C = `(e.team_id = c.team_id OR EXISTS (SELECT 1 FROM people_domain_extrateam x WHERE x.employee_id = e.uuid AND x.team_id = c.team_id)
  OR EXISTS (SELECT 1 FROM people_domain_teamleadership l WHERE l.leader_id = e.uuid AND l.team_id = c.team_id))`
/** SQL: employees `e` who may read conversation `c` right now. */
const READERS = `(CASE c.kind WHEN 'company' THEN TRUE WHEN 'team' THEN ${IN_TEAM_OF_C}
  ELSE EXISTS (SELECT 1 FROM chat_domain_member mm WHERE mm.conversation_id = c.uuid AND mm.employee_id = e.uuid) END)`

/** User 26/12/2026: CEO, HCNS, Admin and whoever holds the right do everything in the groups they are in: the company
 *  group's name, picture and look, and a manager's acts in a self-made group. It opens no conversation they are not in. */
const fullOf = (ctx: Ctx) => ctx.user.hasPerm(MANAGE_JOINED_CHATS)

export async function actorOf(ctx: Ctx) {
  const me = await get_actor_employee(ctx.user)
  const real = real_user(ctx)
  // Reading someone's messages through "xem với tư cách" would be reading them as Admin.
  if (real !== ctx.user && real.id !== ctx.user.id) throw permissionDenied('Không mở Tin nhắn khi đang xem với tư cách người khác.')
  return me
}


/** "I am in the app": written at most every 20 seconds per person. */
const here = (me: string) => db().query(
  `INSERT INTO chat_domain_presence (employee_id, seen_at) VALUES ($1, $2)
   ON CONFLICT (employee_id) DO UPDATE SET seen_at = EXCLUDED.seen_at WHERE chat_domain_presence.seen_at < EXCLUDED.seen_at - interval '20 seconds'`, [me, now()])
/** Every open screen of the people in this conversation looks again. */
export async function tell(conversation: string | undefined): Promise<void> {
  if (!conversation || !listening()) return
  ring((await db().query<{ employee_id: string }>('SELECT employee_id FROM chat_domain_member WHERE conversation_id = $1', [conversation])).rows.map(r => r.employee_id))
}
/** Work that goes on after the request has answered keeps the request's database and clock. */
const runAgain = <T>(work: () => Promise<T>): Promise<T> => runWith(runtime(), work)
export const quietly = (work: Promise<unknown>) => work.catch(e => console.error('chat news not told', e instanceof Error ? e.message : e))

export const myTeams = async (me: string) => (await db().query<{ uuid: string }>(MY_TEAMS, [me])).rows.map(r => r.uuid)

/** Team groups and the company group follow the ERP: made when first needed, joined and left with the Team. */
async function follow_erp(me: string, teams: string[]): Promise<void> {
  const t = now()
  await db().query(`INSERT INTO chat_domain_conversation (uuid, kind, name, created_at, updated_at) VALUES ($1, 'company', 'Toàn công ty', $2, $2) ON CONFLICT DO NOTHING`, [randomUUID(), t])
  for (const team of teams) await db().query(`INSERT INTO chat_domain_conversation (uuid, kind, team_id, created_at, updated_at) VALUES ($1, 'team', $2, $3, $3) ON CONFLICT DO NOTHING`, [randomUUID(), team, t])
  await db().query(`INSERT INTO chat_domain_conversation (uuid, kind, name, created_by_id, created_at, updated_at) VALUES ($1, 'cloud', '', $2, $3, $3) ON CONFLICT DO NOTHING`, [randomUUID(), me, t])
  // A newcomer starts from "everything read": years of old messages are not "unread".
  await db().query(
    `INSERT INTO chat_domain_member (conversation_id, employee_id, last_read_id, joined_at)
     SELECT c.uuid, $1, c.last_message_id, $3 FROM chat_domain_conversation c WHERE c.kind = 'company' OR (c.kind = 'team' AND c.team_id = ANY($2::uuid[])) OR (c.kind = 'cloud' AND c.created_by_id = $1)
     ON CONFLICT DO NOTHING`, [me, teams, t])
  await db().query(
    `DELETE FROM chat_domain_member m USING chat_domain_conversation c
     WHERE c.uuid = m.conversation_id AND m.employee_id = $1 AND c.kind = 'team' AND NOT (c.team_id = ANY($2::uuid[]))`, [me, teams])
}

export interface Access { uuid: string; kind: Kind4; name: string; team_id: string | null; last_message_id: string; last_read_id: string; muted: boolean; role: string; logo_key: string; logo_type: string; cleared_id: string }
/** The conversation, or 404 when this person may not read it (the same answer as "does not exist"). */
export async function accessOf(id: string, me: string): Promise<Access> {
  const c = (await db().query<Access & { member: boolean; in_team: boolean }>(
    `SELECT c.uuid, c.kind, c.name, c.team_id, c.logo_key, c.logo_type, c.last_message_id, COALESCE(m.last_read_id, c.last_message_id) AS last_read_id, COALESCE(m.muted, false) AS muted,
       COALESCE(m.role, 'member') AS role, COALESCE(m.cleared_id, 0) AS cleared_id, m.employee_id IS NOT NULL AS member,
       c.kind = 'team' AND c.team_id IN (${MY_TEAMS}) AS in_team
     FROM chat_domain_conversation c LEFT JOIN chat_domain_member m ON m.conversation_id = c.uuid AND m.employee_id = $1 WHERE c.uuid = $2`, [me, id])).rows[0]
  if (!c) throw gone()
  if (c.kind === 'team' ? !c.in_team : c.kind === 'company' ? false : !c.member) throw gone()
  if (!c.member) await db().query('INSERT INTO chat_domain_member (conversation_id, employee_id, last_read_id, joined_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [id, me, c.last_message_id, now()])
  return c
}

// ---------------------------------------------------------------- list
interface ListRow {
  uuid: string; kind: Kind4; name: string; team_name: string | null; team_id: string | null; role: string; logo_key: string; color: string; wallpaper: string; font: string; mentioned: boolean; muted: boolean; hidden: boolean; unread: number; members_count: number; updated_at: string
  peer_seen: string | null; read_mark: string; online: number; pinned_at: string | null; label: string; peer_away: string | null; vanish_seconds: number
  peer_nick: string | null; last_nick: string | null; peer_code: string | null; peer_name: string | null; peer_title: string | null; peer_working: boolean | null
  last_id: string | null; last_body: string | null; last_at: string | null; last_recalled: boolean | null; last_sender_id: string | null; last_sender: string | null; last_files: number | null; last_image: boolean | null; last_sticker: string | null; last_hidden: boolean | null
}
export const lastWord = (name: string) => name.trim().split(/\s+/).at(-1) ?? name
export const preview = (r: { body: string | null; recalled: boolean | null; files: number | null; image: boolean | null; sticker: string | null; hidden: boolean | null }) =>
  r.recalled ? 'Tin nhắn đã thu hồi' : r.hidden ? 'Bạn đã xóa một tin nhắn' : r.sticker ? 'Nhãn dán' : r.body ? r.body : r.files ? (r.image ? 'Ảnh' : 'Tệp đính kèm') : ''

async function listFor(me: string, full: boolean, only?: string) {
  const teams = await myTeams(me)
  if (!only) await follow_erp(me, teams)
  const since = new Date(now().getTime() - ONLINE_MS)
  const rows = (await db().query<ListRow>(
    `SELECT c.uuid, c.kind, c.name, t.name AS team_name, c.team_id, m.role, c.logo_key, c.color, c.wallpaper, c.font, m.muted, m.hidden_id >= c.last_message_id AS hidden, c.updated_at, m.pinned_at, m.label, c.vanish_seconds,
       (SELECT COUNT(*)::int FROM chat_domain_message x WHERE x.conversation_id = c.uuid AND x.id > m.last_read_id AND x.sender_id <> $1 AND x.recalled_at IS NULL) AS unread,
       EXISTS (SELECT 1 FROM chat_domain_mention n JOIN chat_domain_message x ON x.id = n.message_id WHERE n.employee_id = $1 AND x.conversation_id = c.uuid AND x.id > m.last_read_id AND x.recalled_at IS NULL)
         OR EXISTS (SELECT 1 FROM chat_domain_message x WHERE x.conversation_id = c.uuid AND x.id > m.last_read_id AND x.tag_all AND x.sender_id <> $1 AND x.recalled_at IS NULL) AS mentioned,
       (SELECT COUNT(*)::int FROM people_domain_employee e WHERE ${REACHABLE} AND ${READERS}) AS members_count,
       (SELECT COUNT(*)::int FROM people_domain_employee e JOIN chat_domain_presence s ON s.employee_id = e.uuid WHERE ${REACHABLE} AND ${READERS} AND e.uuid <> $1 AND s.seen_at > $4) AS online,
       (SELECT COALESCE(SUM(x.last_read_id), 0) FROM chat_domain_member x WHERE x.conversation_id = c.uuid AND x.employee_id <> $1) AS read_mark, pp.seen_at AS peer_seen,
       CASE WHEN p.uuid IS NULL THEN NULL
         WHEN EXISTS (SELECT 1 FROM leave_domain_leaverequest q WHERE q.requester_id = p.uuid AND q.kind = 'leave' AND q.status = 'approved' AND $5::date BETWEEN q.start_date AND q.end_date) THEN 'leave'
         WHEN EXISTS (SELECT 1 FROM leave_domain_remotegrant w WHERE w.employee_id = p.uuid AND w.date = $5::date) THEN 'remote' ELSE '' END AS peer_away,
       pm.nickname AS peer_nick, lsm.nickname AS last_nick, p.employee_code AS peer_code, COALESCE(NULLIF(p.display_name, ''), p.employee_code) AS peer_name, p.job_title AS peer_title, p.employment_status IN ('probation', 'official') AS peer_working,
       lm.id AS last_id, lm.body AS last_body, lm.created_at AS last_at, lm.recalled_at IS NOT NULL AS last_recalled, lm.sender_id AS last_sender_id,
       COALESCE(NULLIF(ls.display_name, ''), ls.employee_code) AS last_sender,
       (SELECT COUNT(*)::int FROM chat_domain_attachment a WHERE a.message_id = lm.id) AS last_files,
       EXISTS (SELECT 1 FROM chat_domain_attachment a WHERE a.message_id = lm.id AND a.content_type LIKE 'image/%') AS last_image,
       lm.sticker AS last_sticker, EXISTS (SELECT 1 FROM chat_domain_hidden h WHERE h.message_id = lm.id AND h.employee_id = $1) AS last_hidden
     FROM chat_domain_member m JOIN chat_domain_conversation c ON c.uuid = m.conversation_id
     LEFT JOIN people_domain_team t ON t.uuid = c.team_id
     LEFT JOIN chat_domain_member pm ON c.kind = 'direct' AND pm.conversation_id = c.uuid AND pm.employee_id <> $1
     LEFT JOIN people_domain_employee p ON p.uuid = pm.employee_id
     LEFT JOIN chat_domain_presence pp ON pp.employee_id = p.uuid
     LEFT JOIN chat_domain_message lm ON lm.id = c.last_message_id AND lm.id > m.cleared_id AND NOT lm.vanished
     LEFT JOIN people_domain_employee ls ON ls.uuid = lm.sender_id
     LEFT JOIN chat_domain_member lsm ON lsm.conversation_id = c.uuid AND lsm.employee_id = lm.sender_id
     WHERE m.employee_id = $1 AND (c.kind <> 'team' OR c.team_id = ANY($2::uuid[])) AND ($3::uuid IS NULL OR c.uuid = $3)
     ORDER BY c.last_message_id DESC, c.created_at DESC`, [me, teams, only ?? null, since, localDate(now())])).rows
  // Pinned messages, the newest pin first: only what this person can still see.
  const pinned = rows.length ? (await db().query<{ conversation_id: string; id: string; sender_id: string; name: string; body: string; sticker: string; files: number; image: boolean }>(
    `SELECT p.conversation_id, g.id, g.sender_id, ${NAME} AS name, g.body, g.sticker,
       (SELECT COUNT(*)::int FROM chat_domain_attachment a WHERE a.message_id = g.id) AS files, EXISTS (SELECT 1 FROM chat_domain_attachment a WHERE a.message_id = g.id AND a.content_type LIKE 'image/%') AS image
     FROM chat_domain_pin p JOIN chat_domain_message g ON g.id = p.message_id JOIN people_domain_employee e ON e.uuid = g.sender_id
     JOIN chat_domain_member m ON m.conversation_id = p.conversation_id AND m.employee_id = $1
     WHERE p.conversation_id = ANY($2::uuid[]) AND g.recalled_at IS NULL AND g.id > m.cleared_id
       AND NOT EXISTS (SELECT 1 FROM chat_domain_hidden h WHERE h.message_id = g.id AND h.employee_id = $1)
     ORDER BY p.created_at DESC, g.id DESC`, [me, rows.map(r => r.uuid)])).rows : []
  const live = (at: string | null) => !!at && new Date(at).getTime() > since.getTime()
  return rows.map(r => ({
    top: r.pinned_at !== null, label: r.label, /** Tin tự hủy: seconds a new message lives, 0 when off. */ vanish: Number(r.vanish_seconds), can_vanish: r.kind !== 'company' || full,
    typing: typing_in(r.uuid, me), can_pin: may_pin(r, full), online: r.kind === 'direct' ? 0 : Number(r.online),
    pins: pinned.filter(x => x.conversation_id === r.uuid).map(x => ({ id: Number(x.id), name: x.sender_id === me ? 'Bạn' : x.name, text: preview({ body: x.body, recalled: false, files: x.files, image: x.image, sticker: x.sticker, hidden: false }) })),
    // ADR-0201. edit: name, picture. style: colour, wallpaper, font. invite: bring people in. manage: take people out, managers, disband.
    role: r.kind === 'group' ? r.role : 'member', can_manage: r.kind === 'group' && (full || r.role === 'owner'), can_edit: may_edit(r, full), can_style: r.kind !== 'company' || full, can_invite: r.kind === 'group', can_nick: r.kind !== 'cloud', can_leave: r.kind === 'group', can_tag_all: r.kind !== 'direct' && r.kind !== 'cloud',
    logo: r.logo_key ? `${PREFIX}conversations/${r.uuid}/logo/?v=${r.logo_key.slice(-12, -4)}` : '', color: r.color, wallpaper: r.wallpaper, font: r.font,
    id: r.uuid, kind: r.kind,
    name: r.kind === 'cloud' ? CLOUD_NAME : r.kind === 'direct' ? r.peer_nick || (r.peer_name ?? '') : r.name || (r.team_name ?? ''), team_name: r.kind === 'team' ? r.team_name ?? '' : '',
    peer: r.kind === 'direct' && r.peer_code ? { code: r.peer_code, name: r.peer_name!, nick: r.peer_nick ?? '', title: r.peer_title ?? '', working: !!r.peer_working, online: !!r.peer_working && live(r.peer_seen), last_seen: r.peer_working && r.peer_seen ? drfDateTime(r.peer_seen) : null,
      /** Today, from the approved requests in Nghỉ phép: off, or working from home. Never the reason. */ away: r.peer_working ? r.peer_away ?? '' : '' } : null,
    members_count: r.kind === 'cloud' ? 1 : r.kind === 'direct' ? 2 : Number(r.members_count), muted: r.muted, hidden: r.hidden, unread: Number(r.unread), mentioned: r.mentioned, stamp: `${drfDateTime(r.updated_at)}/${r.read_mark}`, // also moves when someone else reads on
    last: r.last_id ? { text: preview({ body: r.last_body, recalled: r.last_recalled, files: r.last_files, image: r.last_image, sticker: r.last_sticker, hidden: r.last_hidden }), at: drfDateTime(r.last_at!), sender: r.last_nick || lastWord(r.last_sender ?? ''), mine: r.last_sender_id === me } : null,
  }))
}

/** Name and picture: anyone in a self-made or a Team group (its name in Tin nhắn only; the Team in the ERP keeps its own). */
const may_edit = (c: { kind: Kind4 }, full = false) => c.kind === 'group' || c.kind === 'team' || (full && c.kind === 'company')
/** Pinning: anyone in the conversation; in the company group only who holds the full right. */
const may_pin = (c: { kind: Kind4 }, full = false) => c.kind !== 'company' || full

async function conversations(ctx: Ctx) { const me = await actorOf(ctx); await here(me.uuid); return listFor(me.uuid, fullOf(ctx)) }

// ---------------------------------------------------------------- messages
interface MessageRow { expires_at: string | null; id: string; sender_id: string; sender_code: string; sender_name: string; sender_nick: string | null; body: string; created_at: string; recalled_at: string | null; reply_to_id: string | null; reply_name: string | null; reply_sender_id: string | null; reply_body: string | null; reply_recalled: boolean | null; sticker: string; forwarded: boolean; reply_sticker: string | null; system: boolean; tag_all: boolean }
interface FileRow { uuid: string; message_id: string; original_name: string; content_type: string; size: number; removed_at: string | null }

async function messagesOut(rows: MessageRow[], me: string) {
  const files = rows.length ? (await db().query<FileRow>(
    'SELECT uuid, message_id, original_name, content_type, size, removed_at FROM chat_domain_attachment WHERE message_id = ANY($1::bigint[]) ORDER BY message_id, position', [rows.map(r => r.id)])).rows : []
  const felt = rows.length ? (await db().query<{ message_id: string; emoji: string; employee_id: string; name: string }>(
    `SELECT x.message_id, x.emoji, x.employee_id, ${NAME} AS name FROM chat_domain_reaction x JOIN people_domain_employee e ON e.uuid = x.employee_id WHERE x.message_id = ANY($1::bigint[]) ORDER BY x.created_at`, [rows.map(r => r.id)])).rows : []
  const named = rows.length ? (await db().query<{ message_id: string; employee_id: string; code: string; name: string }>(
    `SELECT n.message_id, n.employee_id, e.employee_code AS code, ${NAME} AS name FROM chat_domain_mention n JOIN people_domain_employee e ON e.uuid = n.employee_id WHERE n.message_id = ANY($1::bigint[]) ORDER BY e.employee_code`, [rows.map(r => r.id)])).rows : []
  const more = rows.length ? (await db().query<{ message_id: string; pinned: boolean; url: string | null; title: string | null; site: string | null; image: string | null; description: string | null }>(
    `SELECT g.id AS message_id, p.message_id IS NOT NULL AS pinned, l.url, l.title, l.site, l.image, l.description
     FROM chat_domain_message g LEFT JOIN chat_domain_pin p ON p.message_id = g.id LEFT JOIN chat_domain_link l ON l.message_id = g.id
     WHERE g.id = ANY($1::bigint[]) AND (p.message_id IS NOT NULL OR l.message_id IS NOT NULL)`, [rows.map(r => r.id)])).rows : []
  const plus = await extras(rows.map(r => r.id), me)
  return rows.map(r => {
    const recalled = r.recalled_at !== null, mine_felt = felt.filter(f => f.message_id === r.id)
    const extra = more.find(x => x.message_id === r.id), poll = recalled ? undefined : plus.polls.get(r.id)
    return {
      /** Tin tự hủy: when this message goes away for everyone. */ expires_at: r.expires_at && !recalled ? drfDateTime(r.expires_at) : null,
      saved: plus.saved.has(r.id), poll: poll ? { ...poll, can_close: r.sender_id === me && !poll.closed } : null,
      pinned: !recalled && !!extra?.pinned,
      link: !recalled && extra?.url ? { url: extra.url, title: extra.title ?? '', site: extra.site ?? '', image: extra.image ?? '', description: extra.description ?? '' } : null,
      mentions: recalled ? [] : [...r.tag_all ? [{ code: TAG_ALL, name: TAG_ALL_NAME, me: r.sender_id !== me }] : [], ...named.filter(n => n.message_id === r.id).map(n => ({ code: n.code, name: n.name, me: n.employee_id === me }))],
      system: r.system, sticker: recalled ? '' : r.sticker, forwarded: !recalled && r.forwarded,
      reactions: recalled ? [] : REACTIONS.map(emoji => { const who = mine_felt.filter(f => f.emoji === emoji); return { emoji, count: who.length, mine: who.some(f => f.employee_id === me), names: who.map(f => f.name) } }).filter(x => x.count),
      id: Number(r.id), sender: { code: r.sender_code, name: r.sender_name, nick: r.sender_nick ?? '' }, mine: r.sender_id === me, text: recalled ? '' : r.body, at: drfDateTime(r.created_at), edited: false, recalled,
      can_recall: !recalled && !r.system && r.sender_id === me, // any time, like Messenger (user 25/12/2026)
      reply_to: r.reply_to_id && !recalled ? { id: Number(r.reply_to_id), name: r.reply_sender_id === me ? 'Bạn' : r.reply_name ?? '', text: r.reply_recalled ? 'Tin nhắn đã thu hồi' : r.reply_sticker ? 'Nhãn dán' : r.reply_body || 'Tệp đính kèm' } : null,
      files: recalled ? [] : files.filter(f => f.message_id === r.id).map(f => ({
        name: f.original_name, kind: f.content_type.startsWith('image/') ? 'image' as const : f.content_type.startsWith('audio/') ? 'audio' as const : f.content_type.startsWith('video/') ? 'video' as const : 'file' as const, size: Number(f.size),
        expired: f.removed_at !== null, url: f.removed_at === null ? `${PREFIX}attachments/${f.uuid}/` : '',
      })),
    }
  })
}
const MESSAGE_SELECT = `SELECT g.expires_at, g.id, g.sender_id, e.employee_code AS sender_code, ${NAME} AS sender_name, g.body, g.created_at, g.recalled_at, g.reply_to_id, g.sticker, g.forwarded, g.system, g.tag_all, r.sticker AS reply_sticker, sm.nickname AS sender_nick,
    COALESCE(NULLIF(rm.nickname, ''), NULLIF(re.display_name, ''), re.employee_code) AS reply_name, r.sender_id AS reply_sender_id, r.body AS reply_body, r.recalled_at IS NOT NULL AS reply_recalled
  FROM chat_domain_message g JOIN people_domain_employee e ON e.uuid = g.sender_id
  LEFT JOIN chat_domain_member sm ON sm.conversation_id = g.conversation_id AND sm.employee_id = g.sender_id
  LEFT JOIN chat_domain_message r ON r.id = g.reply_to_id LEFT JOIN people_domain_employee re ON re.uuid = r.sender_id
  LEFT JOIN chat_domain_member rm ON rm.conversation_id = r.conversation_id AND rm.employee_id = r.sender_id`

async function thread(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  const before = /^\d{1,15}$/.test(ctx.query.before ?? '') ? ctx.query.before : null
  const around = !before && /^\d{1,15}$/.test(ctx.query.around ?? '') ? ctx.query.around : null
  const MINE = 'NOT g.vanished AND NOT EXISTS (SELECT 1 FROM chat_domain_hidden h WHERE h.message_id = g.id AND h.employee_id = $3)'
  if (around) { // a jump to a message found or pinned: from a little before it up to the newest
    const lead = (await db().query<{ id: string }>(`SELECT g.id FROM chat_domain_message g WHERE g.conversation_id = $1 AND g.id > $4 AND g.id <= $2 AND ${MINE} ORDER BY g.id DESC LIMIT ${AROUND_BEFORE + 2}`, [c.uuid, around, me.uuid, c.cleared_id])).rows
    const from = lead[Math.min(lead.length, AROUND_BEFORE + 1) - 1]?.id ?? around
    const rows = (await db().query<MessageRow>(`${MESSAGE_SELECT} WHERE g.conversation_id = $1 AND g.id > $4 AND g.id >= $2 AND ${MINE} ORDER BY g.id LIMIT ${AROUND_PAGE}`, [c.uuid, from, me.uuid, c.cleared_id])).rows
    return { has_more: lead.length > AROUND_BEFORE + 1, messages: await messagesOut(rows, me.uuid), seen: await seenBy(c, me.uuid, rows[0]?.id) }
  }
  const rows = (await db().query<MessageRow>(`${MESSAGE_SELECT} WHERE g.conversation_id = $1 AND g.id > $4 AND ($2::bigint IS NULL OR g.id < $2)
     AND ${MINE} ORDER BY g.id DESC LIMIT ${PAGE + 1}`, [c.uuid, before, me.uuid, c.cleared_id])).rows
  const page = rows.slice(0, PAGE).reverse()
  return { has_more: rows.length > PAGE, messages: await messagesOut(page, me.uuid), seen: await seenBy(c, me.uuid, page[0]?.id) }
}

/** How far each of the others has read, for those who reached this page: the last message they saw. */
async function seenBy(c: Access, me: string, first: string | undefined) {
  if (first === undefined) return []
  return (await db().query<{ code: string; name: string; upto: string }>(
    `SELECT e.employee_code AS code, COALESCE(NULLIF(m.nickname, ''), ${NAME}) AS name, m.last_read_id AS upto
     FROM chat_domain_conversation c JOIN chat_domain_member m ON m.conversation_id = c.uuid JOIN people_domain_employee e ON e.uuid = m.employee_id AND ${REACHABLE} AND ${READERS}
     WHERE c.uuid = $1 AND m.employee_id <> $2 AND m.last_read_id >= $3 ORDER BY e.employee_code`, [c.uuid, me, first])).rows.map(r => ({ code: r.code, name: r.name, upto: Number(r.upto) }))
}

/** "I am writing here": kept a few seconds in memory, shown to the others in their list. */
async function typing(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  start_typing(c.uuid, { uuid: me.uuid, code: me.employee_code, name: me.display_name || me.employee_code }, () => { void quietly(runAgain(() => tell(c.uuid))) })
  return { ok: true }
}

async function announce(c: Access, sender: { uuid: string; name: string }, text: string, images: number, files: number, sticker = '', named: { message: string; ids: string[]; all?: boolean } = { message: '', ids: [] }) {
  const group = c.kind === 'direct' ? '' : c.kind === 'team' && !c.name ? (await db().query<{ name: string }>('SELECT name FROM people_domain_team WHERE uuid = $1', [c.team_id])).rows[0]?.name ?? '' : c.name
  const body = text || (sticker ? 'Đã gửi nhãn dán' : files > images ? 'Đã gửi tệp đính kèm' : 'Đã gửi ảnh')
  const short = Array.from(body).slice(0, 200).join('')
  // "@Tất cả" takes the place of the ordinary line: told of every such message, but someone who muted the conversation is not.
  if (named.all) await db().query(
    `INSERT INTO dashboard_domain_notification (uuid, kind, title, body, target_type, target_uuid, deduplication_key, read_at, created_at, recipient_id)
     SELECT gen_random_uuid(), $2, $3, $4, 'chat', c.uuid, 'chat-tag:' || $8 || ':' || e.uuid, NULL, $5, e.uuid
     FROM chat_domain_conversation c JOIN people_domain_employee e ON ${REACHABLE} AND ${READERS}
     LEFT JOIN chat_domain_member m ON m.conversation_id = c.uuid AND m.employee_id = e.uuid
     WHERE c.uuid = $1 AND e.uuid <> $6 AND NOT COALESCE(m.muted, false) AND NOT (e.uuid = ANY($7::uuid[]))
     ON CONFLICT (deduplication_key) DO NOTHING`,
    [c.uuid, Kind.CHAT, `${sender.name} đã nhắc cả nhóm · ${group}`.slice(0, 200), short, now(), sender.uuid, named.ids, named.message])
  // One line in the bell (and one buzz on the phone) per conversation until it is opened: the key holds what the
  // person had read, so further messages of the same unread run add nothing.
  else await db().query(
    `INSERT INTO dashboard_domain_notification (uuid, kind, title, body, target_type, target_uuid, deduplication_key, read_at, created_at, recipient_id)
     SELECT gen_random_uuid(), $2, $3, $4, 'chat', c.uuid, 'chat:' || c.uuid || ':' || e.uuid || ':' || COALESCE(m.last_read_id, 0), NULL, $5, e.uuid
     FROM chat_domain_conversation c JOIN people_domain_employee e ON ${REACHABLE} AND ${READERS}
     LEFT JOIN chat_domain_member m ON m.conversation_id = c.uuid AND m.employee_id = e.uuid
     WHERE c.uuid = $1 AND e.uuid <> $6 AND NOT COALESCE(m.muted, false) AND NOT (e.uuid = ANY($7::uuid[]))
     ON CONFLICT (deduplication_key) DO NOTHING`,
    [c.uuid, Kind.CHAT, (group ? `${sender.name} · ${group}` : sender.name).slice(0, 200), short, now(), sender.uuid, named.ids])
  // Someone named with @ is told of every such message, also when this conversation is muted or already waits unread.
  if (named.ids.length) await db().query(
    `INSERT INTO dashboard_domain_notification (uuid, kind, title, body, target_type, target_uuid, deduplication_key, read_at, created_at, recipient_id)
     SELECT gen_random_uuid(), $2, $3, $4, 'chat', $1, 'chat-tag:' || $6 || ':' || x, NULL, $5, x FROM unnest($7::uuid[]) x ON CONFLICT (deduplication_key) DO NOTHING`,
    [c.uuid, Kind.CHAT, `${sender.name} đã nhắc đến bạn${group ? ` · ${group}` : ''}`.slice(0, 200), short, now(), named.message, named.ids])
}

export const one = async (id: string, me: string) => (await messagesOut((await db().query<MessageRow>(`${MESSAGE_SELECT} WHERE g.id = $1`, [id])).rows, me))[0]

/** A private chat with someone who left stays readable, but nothing more is written into it. */
async function writable(c: Access, me: string): Promise<void> {
  if (c.kind === 'direct' && !(await db().query(
    `SELECT 1 FROM chat_domain_member m JOIN people_domain_employee e ON e.uuid = m.employee_id WHERE m.conversation_id = $1 AND m.employee_id <> $2 AND ${REACHABLE}`, [c.uuid, me])).rows.length) throw bad('Người này không còn làm việc.')
}

/** Writes one message whose files are already on the disk; if the write fails the caller removes those files. */
export async function create_message(c: Access, me: { uuid: string; display_name: string; employee_code: string }, o: { text: string; sticker?: string; reply?: string | null; forwarded?: boolean; system?: boolean; quiet?: boolean; mentions?: string[]; tag_all?: boolean; files: StoredFile[] }): Promise<string> {
  const id = await atomic(async () => {
    const t = now()
    // Team and company groups: everyone who may read it now gets the message as unread, even before first opening Tin nhắn.
    if (c.kind === 'team' || c.kind === 'company') await db().query(
      `INSERT INTO chat_domain_member (conversation_id, employee_id, last_read_id, joined_at)
       SELECT c.uuid, e.uuid, c.last_message_id, $2 FROM chat_domain_conversation c JOIN people_domain_employee e ON ${REACHABLE} AND ${READERS} WHERE c.uuid = $1 ON CONFLICT DO NOTHING`, [c.uuid, t])
    const made = (await db().query<{ id: string }>(`INSERT INTO chat_domain_message (conversation_id, sender_id, body, reply_to_id, sticker, forwarded, system, created_at, tag_all, expires_at)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9, CASE WHEN c.vanish_seconds > 0 AND NOT $7 THEN $8::timestamptz + c.vanish_seconds * interval '1 second' END FROM chat_domain_conversation c WHERE c.uuid = $1 RETURNING id`,
      [c.uuid, me.uuid, o.text, o.reply ?? null, o.sticker ?? '', !!o.forwarded, !!o.system, t, !!o.tag_all])).rows[0].id
    for (const [position, f] of o.files.entries()) await db().query(
      'INSERT INTO chat_domain_attachment (uuid, message_id, original_name, storage_key, content_type, size, position, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [randomUUID(), made, f.original_name, f.storage_key, f.content_type, f.size, position, t])
    if (o.mentions?.length) await db().query('INSERT INTO chat_domain_mention (message_id, employee_id) SELECT $1, x FROM unnest($2::uuid[]) x', [made, o.mentions])
    await db().query('UPDATE chat_domain_conversation SET last_message_id = GREATEST(last_message_id, $2), updated_at = $3 WHERE uuid = $1', [c.uuid, made, t])
    await db().query('UPDATE chat_domain_member SET last_read_id = GREATEST(last_read_id, $3) WHERE conversation_id = $1 AND employee_id = $2', [c.uuid, me.uuid, made])
    return made
  })
  stop_typing(c.uuid, me.uuid)
  if (!o.system) card_later(c.uuid, id, o.text)
  await quietly(tell(c.uuid))
  const images = o.files.filter(f => f.content_type.startsWith('image/')).length
  if (!o.quiet) try { await announce(c, { uuid: me.uuid, name: me.display_name || me.employee_code }, o.text, images, o.files.length, o.sticker, { message: id, ids: o.mentions ?? [], all: o.tag_all }) }
  catch (e) { console.error('chat notification failed', e instanceof Error ? e.message : e) }
  return id
}
/** The page a message links to is read after the message is out, so sending never waits for someone else's server. */
function card_later(conversation: string, message: string, text: string): void {
  const link = first_link(text), read = cards.read
  if (!link || !read) return
  const work = runAgain(async () => {
    const card = await read(link).catch(() => null)
    if (!card) return
    const kept = (await db().query(
      `INSERT INTO chat_domain_link (message_id, url, title, site, image, description, created_at)
       SELECT g.id, $2, $3, $4, $5, $6, $7 FROM chat_domain_message g WHERE g.id = $1 AND g.recalled_at IS NULL ON CONFLICT DO NOTHING RETURNING 1`, [message, card.url, card.title, card.site, card.image, card.description, now()])).rows.length
    if (!kept) return
    await db().query('UPDATE chat_domain_conversation SET updated_at = $2 WHERE uuid = $1', [conversation, now()])
    await tell(conversation)
  })
  pending.add(work); void quietly(work).finally(() => pending.delete(work))
}
const pending = new Set<Promise<unknown>>()
/** Tests wait here for the cards being read. */
export const cards_read = () => Promise.allSettled([...pending])
const forget = async (files: StoredFile[]) => { for (const f of files) await delete_stored_file(f.storage_key).catch(() => undefined) }

/** The people a text names: each must read this conversation now, and only those whose "@Tên" is still in the text count. */
async function mentioned(c: Access, me: string, raw: unknown, text: string): Promise<{ ids: string[]; all: boolean }> {
  const given = [...new Set((Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : raw === undefined || raw === null ? [] : [raw]).filter(x => x !== ''))]
  const codes = given.filter(x => x !== TAG_ALL), asked = codes.length < given.length
  if (asked && c.kind === 'direct') throw bad('Tin riêng không có "Tất cả" để nhắc.')
  const all = asked && text.includes(`@${TAG_ALL_NAME}`)
  if (!codes.length) return { ids: [], all }
  if (codes.some(x => typeof x !== 'string') || codes.length > MAX_MENTIONS) throw bad(`Mỗi tin nhắc tên tối đa ${MAX_MENTIONS} người.`)
  const found = (await db().query<{ uuid: string; name: string }>(
    `SELECT e.uuid, ${NAME} AS name FROM chat_domain_conversation c JOIN people_domain_employee e ON ${REACHABLE} AND ${READERS} WHERE c.uuid = $1 AND e.employee_code = ANY($2::text[])`, [c.uuid, codes])).rows
  if (found.length !== codes.length) throw bad('Có người được nhắc không ở trong cuộc trò chuyện này.')
  return { ids: found.filter(p => p.uuid !== me && text.includes(`@${p.name}`)).map(p => p.uuid), all }
}

async function send(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), d = ctx.data ?? {}
  const text = typeof d.text === 'string' ? d.text.trim() : ''
  if (text.length > MAX_TEXT) throw bad(`Tin nhắn tối đa ${MAX_TEXT} ký tự.`)
  const uploads: UploadedFile[] = ctx.files.filter(f => f.field === 'attachments')
  if (uploads.length > MAX_FILES) throw validationError({ attachments: `Mỗi tin tối đa ${MAX_FILES} tệp.` })
  const sticker = d.sticker === undefined || d.sticker === null || d.sticker === '' ? '' : String(d.sticker)
  if (sticker && (!STICKER.test(sticker) || text || uploads.length)) throw bad('Nhãn dán không hợp lệ.')
  if (!text && !uploads.length && !sticker) throw bad('Tin nhắn chưa có nội dung.')
  const reply = d.reply_to === undefined || d.reply_to === null || d.reply_to === '' ? null : String(d.reply_to)
  if (reply !== null && (!/^\d{1,15}$/.test(reply) || !(await db().query('SELECT 1 FROM chat_domain_message WHERE id = $1 AND conversation_id = $2 AND NOT system', [reply, c.uuid])).rows.length)) throw bad('Tin được trả lời không thuộc cuộc trò chuyện này.')
  await writable(c, me.uuid)
  const named = await mentioned(c, me.uuid, d.mentions, text)
  const stored: StoredFile[] = []
  try {
    for (const f of uploads) { const kept = await save_upload(f, 'chat', { max_file_size: MAX_CHAT_FILE, any_type: true }), media = kept.content_type === 'application/octet-stream' ? media_type(f) : null; stored.push(media ? { ...kept, content_type: media } : kept) }
    return await one(await create_message(c, me, { text, sticker, reply, mentions: named.ids, tag_all: named.all, files: stored }), me.uuid)
  } catch (e) { await forget(stored); throw e }
}

/** The message, if this person can see it: in a conversation they read, not recalled, not removed on their side. */
export async function seen(ctx: Ctx, me: string, c: Access) {
  const m = (await db().query<{ id: string; sender_id: string; body: string; sticker: string; created_at: string; recalled_at: string | null; system: boolean }>(
    `SELECT g.id, g.sender_id, g.body, g.sticker, g.created_at, g.recalled_at, g.system FROM chat_domain_message g WHERE g.id = $1 AND g.conversation_id = $2 AND g.id > $4
       AND NOT EXISTS (SELECT 1 FROM chat_domain_hidden h WHERE h.message_id = g.id AND h.employee_id = $3)`, [ctx.params.message, c.uuid, me, c.cleared_id])).rows[0]
  if (!m) throw notFound('Không tìm thấy tin nhắn.')
  return m
}

async function react(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), m = await seen(ctx, me.uuid, c)
  const emoji = ctx.data?.emoji
  if (emoji !== '' && !REACTIONS.includes(emoji)) throw bad('Cảm xúc không hợp lệ.')
  if (m.recalled_at !== null) throw bad('Tin nhắn đã thu hồi.')
  if (m.system) throw bad('Dòng báo của nhóm không thả cảm xúc được.')
  const had = (await db().query<{ emoji: string }>('SELECT emoji FROM chat_domain_reaction WHERE message_id = $1 AND employee_id = $2', [m.id, me.uuid])).rows[0]?.emoji
  // Pressing the feeling already given takes it back.
  if (emoji === '' || emoji === had) await db().query('DELETE FROM chat_domain_reaction WHERE message_id = $1 AND employee_id = $2', [m.id, me.uuid])
  else await db().query('INSERT INTO chat_domain_reaction (message_id, employee_id, emoji, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (message_id, employee_id) DO UPDATE SET emoji = EXCLUDED.emoji, created_at = EXCLUDED.created_at', [m.id, me.uuid, emoji, now()])
  await db().query('UPDATE chat_domain_conversation SET updated_at = $2 WHERE uuid = $1', [c.uuid, now()])
  return one(m.id, me.uuid)
}

/** "Xóa ở phía tôi": gone from this person's screen only. */
async function hide(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), m = await seen(ctx, me.uuid, c)
  await db().query('INSERT INTO chat_domain_hidden (message_id, employee_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [m.id, me.uuid, now()])
  return { ok: true }
}

async function forward(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), m = await seen(ctx, me.uuid, c)
  if (m.recalled_at !== null) throw bad('Tin nhắn đã thu hồi.')
  if (m.system) throw bad('Dòng báo của nhóm không chuyển tiếp được.')
  const to = ctx.data?.to
  if (!Array.isArray(to) || !to.length || to.some((x: unknown) => typeof x !== 'string' || !UUID.test(x))) throw bad('Chưa chọn nơi nhận.')
  const targets = [...new Set(to as string[])]
  if (targets.length > MAX_FORWARD) throw bad(`Mỗi lần chuyển tiếp tới tối đa ${MAX_FORWARD} cuộc trò chuyện.`)
  // Every place is checked before anything is written: all of them, or none.
  const places: Access[] = []
  for (const id of targets) { const place = await accessOf(id, me.uuid); await writable(place, me.uuid); places.push(place) }
  const files = (await db().query<StoredFile>('SELECT original_name, storage_key, content_type, size FROM chat_domain_attachment WHERE message_id = $1 AND removed_at IS NULL ORDER BY position', [m.id])).rows
  if (!m.body && !m.sticker && !files.length) throw bad('Tin này không còn nội dung để chuyển tiếp.')
  const root = settings().MEDIA_ROOT
  for (const place of places) {
    const copies: StoredFile[] = []
    try {
      for (const f of files) { // each place keeps its own copy, so recalling or expiring one never empties another
        const key = `chat/${randomUUID().replace(/-/g, '')}${extname(f.storage_key)}`
        await mkdir(dirname(join(root, key)), { recursive: true }); await copyFile(join(root, f.storage_key), join(root, key))
        copies.push({ original_name: f.original_name, storage_key: key, content_type: f.content_type, size: Number(f.size) })
      }
      await create_message(place, me, { text: m.body, sticker: m.sticker, forwarded: true, files: copies })
    } catch (e) { await forget(copies); throw e }
  }
  return { sent: places.length }
}

async function recall(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  const m = (await db().query<{ id: string; sender_id: string; created_at: string; recalled_at: string | null; system: boolean }>('SELECT id, sender_id, created_at, recalled_at, system FROM chat_domain_message WHERE id = $1 AND conversation_id = $2', [ctx.params.message, c.uuid])).rows[0]
  if (!m) throw notFound('Không tìm thấy tin nhắn.')
  if (m.system) throw bad('Dòng báo của nhóm không thu hồi được.')
  if (m.sender_id !== me.uuid) throw permissionDenied('Chỉ người gửi thu hồi được tin của mình.')
  if (m.recalled_at === null) {
    const keys = await atomic(async () => {
      const t = now()
      await db().query("UPDATE chat_domain_message SET recalled_at = $2, body = '', sticker = '', tag_all = false WHERE id = $1", [m.id, t])
      await db().query('UPDATE chat_domain_conversation SET updated_at = $2 WHERE uuid = $1', [c.uuid, t])
      await db().query('DELETE FROM chat_domain_reaction WHERE message_id = $1', [m.id])
      await db().query('DELETE FROM chat_domain_mention WHERE message_id = $1', [m.id])
      await db().query('DELETE FROM chat_domain_pin WHERE message_id = $1', [m.id])
      await db().query('DELETE FROM chat_domain_link WHERE message_id = $1', [m.id])
      return (await db().query<{ storage_key: string }>('DELETE FROM chat_domain_attachment WHERE message_id = $1 RETURNING storage_key', [m.id])).rows.map(r => r.storage_key)
    })
    for (const key of keys) if (key) await delete_stored_file(key).catch(e => console.error('chat file not deleted', key, e))
  }
  return (await messagesOut((await db().query<MessageRow>(`${MESSAGE_SELECT} WHERE g.id = $1`, [m.id])).rows, me.uuid))[0]
}

/** Kept on top of the conversation for everyone in it; a few at most, the oldest must go first. */
async function pin(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), m = await seen(ctx, me.uuid, c), pinned = ctx.data?.pinned
  if (typeof pinned !== 'boolean') throw bad('Thiếu lựa chọn ghim.')
  if (!may_pin(c, fullOf(ctx))) throw permissionDenied('Nhóm này chỉ quản trị ghim được.')
  if (m.system) throw bad('Dòng báo của nhóm không ghim được.')
  if (pinned && m.recalled_at !== null) throw bad('Tin nhắn đã thu hồi.')
  const changed = await atomic(async () => {
    await db().query('SELECT 1 FROM chat_domain_conversation WHERE uuid = $1 FOR UPDATE', [c.uuid])
    if (!pinned) return (await db().query('DELETE FROM chat_domain_pin WHERE message_id = $1 RETURNING 1', [m.id])).rows.length > 0
    if ((await db().query('SELECT 1 FROM chat_domain_pin WHERE message_id = $1', [m.id])).rows.length) return false
    if ((await db().query('SELECT 1 FROM chat_domain_pin WHERE conversation_id = $1', [c.uuid])).rows.length >= MAX_PINS) throw bad(`Mỗi cuộc trò chuyện ghim tối đa ${MAX_PINS} tin. Hãy bỏ ghim một tin trước.`)
    await db().query('INSERT INTO chat_domain_pin (message_id, conversation_id, pinned_by_id, created_at) VALUES ($1, $2, $3, $4)', [m.id, c.uuid, me.uuid, now()])
    return true
  })
  if (changed) await note(c, me, pinned ? 'đã ghim một tin nhắn' : 'đã bỏ ghim một tin nhắn', true)
  return one(m.id, me.uuid)
}

// ---------------------------------------------------------------- finding words
const VN_FROM = 'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ'
const VN_TO = 'a'.repeat(17) + 'e'.repeat(11) + 'i'.repeat(5) + 'o'.repeat(17) + 'u'.repeat(11) + 'y'.repeat(5) + 'd'
const FOLD_FROM = VN_FROM + VN_FROM.toUpperCase(), FOLD_TO = VN_TO + VN_TO
const FOLD = new Map(Array.from(FOLD_FROM).map((letter, i) => [letter, FOLD_TO[i]]))
/** Capitals and Vietnamese marks aside, letter for letter (so a place in the folded text is the same place in the text). */
export const fold = (text: string) => Array.from(text.normalize('NFC'), letter => FOLD.get(letter) ?? (letter.length === 1 ? letter.toLowerCase() : letter)).join('')
/** The text around the first place the words stand, so a long message still shows them in one line. */
function around_hit(body: string, want: string) {
  const text = body.normalize('NFC'), at = fold(text).indexOf(want)
  return at > 40 ? `…${text.slice(at - 30, at + 170)}` : text.slice(0, 200)
}
/** Messages with these words that this person can still see, the newest first; in one conversation or in all of theirs. */
async function find_messages(me: string, q: unknown, only: string | null) {
  const want = fold(typeof q === 'string' ? q.trim() : '')
  if (want.length < 2 || want.length > 100) return { items: [] }
  const rows = (await db().query<{ id: string; conversation_id: string; body: string; created_at: string; sender_id: string; name: string }>(
    `SELECT g.id, g.conversation_id, g.body, g.created_at, g.sender_id, COALESCE(NULLIF(sm.nickname, ''), ${NAME}) AS name
     FROM chat_domain_member m JOIN chat_domain_conversation c ON c.uuid = m.conversation_id JOIN chat_domain_message g ON g.conversation_id = c.uuid
     JOIN people_domain_employee e ON e.uuid = g.sender_id LEFT JOIN chat_domain_member sm ON sm.conversation_id = c.uuid AND sm.employee_id = g.sender_id
     WHERE m.employee_id = $1 AND ($2::uuid IS NULL OR c.uuid = $2) AND (c.kind <> 'team' OR c.team_id = ANY($3::uuid[]))
       AND g.id > m.cleared_id AND g.recalled_at IS NULL AND NOT g.system AND g.body <> ''
       AND NOT EXISTS (SELECT 1 FROM chat_domain_hidden h WHERE h.message_id = g.id AND h.employee_id = $1)
       AND position($6 IN translate(lower(g.body), $4, $5)) > 0
     ORDER BY g.id DESC LIMIT ${FIND_PAGE}`, [me, only, await myTeams(me), FOLD_FROM, FOLD_TO, want])).rows
  return { items: rows.map(r => ({ conversation: r.conversation_id, id: Number(r.id), name: r.sender_id === me ? 'Bạn' : lastWord(r.name), text: around_hit(r.body, want), at: drfDateTime(r.created_at) })) }
}
async function find(ctx: Ctx) { const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid); return find_messages(me.uuid, ctx.query.q, c.uuid) }
async function find_all(ctx: Ctx) { const me = await actorOf(ctx); return find_messages(me.uuid, ctx.query.q, null) }

/** The held connection news comes over: a line whenever this person's conversations may have changed. */
async function events(ctx: Ctx) {
  const me = await actorOf(ctx)
  return rawResponse(200, listen(me.uuid) as unknown as Buffer, 'text/event-stream; charset=utf-8', { 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' })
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
  return (await listFor(me.uuid, fullOf(ctx), c.uuid))[0]
}

async function members(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  return (await db().query<{ code: string; name: string; title: string; role: string; nick: string }>(
    `SELECT e.employee_code AS code, ${NAME} AS name, e.job_title AS title, COALESCE(m.role, 'member') AS role, COALESCE(m.nickname, '') AS nick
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
      await db().query('UPDATE chat_domain_member SET hidden_id = -1 WHERE conversation_id = $1 AND employee_id = $2', [uuid, me.uuid]) // asked for by name: back in the list
      return uuid
    })
    return (await listFor(me.uuid, fullOf(ctx), id))[0]
  }
  const name = typeof d.name === 'string' ? d.name.trim() : ''
  if (!name) throw bad('Nhóm cần có tên.')
  if (name.length > 60) throw bad('Tên nhóm tối đa 60 ký tự.')
  const id = randomUUID()
  await atomic(async () => {
    await db().query(`INSERT INTO chat_domain_conversation (uuid, kind, name, created_by_id, created_at, updated_at) VALUES ($1, 'group', $2, $3, $4, $4)`, [id, name, me.uuid, t])
    await db().query(`INSERT INTO chat_domain_member (conversation_id, employee_id, role, joined_at) SELECT $1, x, CASE WHEN x = $3 THEN 'owner' ELSE 'member' END, $4 FROM unnest($2::uuid[]) x`, [id, [me.uuid, ...found], me.uuid, t])
  })
  return (await listFor(me.uuid, fullOf(ctx), id))[0]
}

// ---------------------------------------------------------------- group settings (ADR-0199)
/** A line everyone in the conversation sees: "<name> đã đổi tên nhóm…". */
export const note = (c: Access, me: { uuid: string; display_name: string; employee_code: string }, text: string, quiet = false) => create_message(c, me, { text: Array.from(text).slice(0, 300).join(''), system: true, quiet, files: [] })
/** Bell rows of a conversation this person no longer opens would lead nowhere. */
const settle_bell = (conversation: string, employee: string | null) => db().query("UPDATE dashboard_domain_notification SET read_at = $3 WHERE target_type = 'chat' AND target_uuid = $1 AND ($2::uuid IS NULL OR recipient_id = $2) AND read_at IS NULL", [conversation, employee, now()])
const grouped = (c: Access) => { if (c.kind !== 'group') throw bad('Chỉ nhóm tự lập mới sửa được phần này.') }
const editable = (c: Access, full: boolean) => { if (!may_edit(c, full)) throw bad(c.kind === 'direct' ? 'Tin riêng không có tên hay ảnh riêng.' : 'Nhóm Toàn công ty chưa đổi được tên và ảnh.') }
const owned = (c: Access, full: boolean) => { if (c.kind !== 'group') throw bad('Chỉ nhóm tự lập mới sửa được phần này.'); if (!full && c.role !== 'owner') throw permissionDenied('Chỉ quản lý nhóm làm được việc này.') }
const namesOf = async (ids: string[]) => (await db().query<{ name: string }>(`SELECT ${NAME} AS name FROM people_domain_employee e WHERE e.uuid = ANY($1::uuid[]) ORDER BY e.employee_code`, [ids])).rows.map(r => r.name).join(', ')

async function settings_(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), d = ctx.data ?? {}
  const picture = ctx.files.find(f => f.field === 'logo'), drop = d.remove_logo === true || d.remove_logo === 'true'
  const told: string[] = []
  let name: string | null = null
  if (d.name !== undefined) {
    editable(c, fullOf(ctx))
    const wanted: string = typeof d.name === 'string' ? d.name.trim() : ''
    if (!wanted && c.kind !== 'team') throw bad('Nhóm cần có tên.')
    if (wanted.length > 60) throw bad('Tên nhóm tối đa 60 ký tự.')
    if (wanted !== c.name) { name = wanted; told.push(wanted ? `đã đổi tên nhóm thành "${wanted}"` : 'đã đặt lại tên nhóm theo tên Team') }
  }
  const look: Record<string, string> = {}
  for (const [key, allowed] of [['color', COLORS], ['wallpaper', WALLPAPERS], ['font', FONTS]] as const) if (d[key] !== undefined) {
    if (typeof d[key] !== 'string' || !allowed.includes(d[key])) throw bad('Lựa chọn giao diện không hợp lệ.')
    look[key] = d[key]
  }
  if (Object.keys(look).length) {
    if (c.kind === 'company' && !fullOf(ctx)) throw permissionDenied('Nhóm này chưa đổi được giao diện.')
    told.push('đã đổi giao diện cuộc trò chuyện')
  }
  if (picture || drop) editable(c, fullOf(ctx))
  let stored: StoredFile | null = null
  if (picture) {
    stored = await save_upload(picture, 'chat', { max_file_size: MAX_LOGO })
    if (!/^image\/(png|jpeg|webp)$/.test(stored.content_type)) { await delete_stored_file(stored.storage_key).catch(() => undefined); throw bad('Ảnh nhóm phải là PNG, JPG hoặc WebP.') }
    told.push('đã đổi ảnh nhóm')
  } else if (drop && c.logo_key) told.push('đã gỡ ảnh nhóm')
  try {
    await db().query(
      `UPDATE chat_domain_conversation SET name = COALESCE($2, name), color = COALESCE($3, color), wallpaper = COALESCE($4, wallpaper), font = COALESCE($5, font),
         logo_key = CASE WHEN $6::text IS NOT NULL THEN $6 WHEN $8 THEN '' ELSE logo_key END, logo_type = CASE WHEN $6::text IS NOT NULL THEN $7 WHEN $8 THEN '' ELSE logo_type END, updated_at = $9 WHERE uuid = $1`,
      [c.uuid, name, look.color ?? null, look.wallpaper ?? null, look.font ?? null, stored?.storage_key ?? null, stored?.content_type ?? '', drop && !stored, now()])
  } catch (e) { if (stored) await delete_stored_file(stored.storage_key).catch(() => undefined); throw e }
  if ((stored || drop) && c.logo_key) await delete_stored_file(c.logo_key).catch(e => console.error('chat logo not deleted', c.logo_key, e))
  if (told.length) await note({ ...c, name: name ?? c.name }, me, told.join(', '), told.length === 1 && Object.keys(look).length > 0) // new looks alone ring nobody
  return (await listFor(me.uuid, fullOf(ctx), c.uuid))[0]
}

async function logo(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  if (!c.logo_key) throw notFound('Nhóm chưa có ảnh.')
  try { return await protected_file_response(c.logo_key, 'nhom', c.logo_type) }
  catch (e) { if (e instanceof FileNotFoundError) throw notFound('Nhóm chưa có ảnh.'); throw e }
}

async function add_members(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), d = ctx.data ?? {}
  grouped(c) // anyone in the group brings people in (ADR-0201)
  if (!Array.isArray(d.member_codes) || !d.member_codes.length || d.member_codes.some((x: unknown) => typeof x !== 'string')) throw bad('Chưa chọn người.')
  const codes = [...new Set(d.member_codes as string[])]
  const found = (await db().query<{ uuid: string }>(
    `SELECT e.uuid FROM people_domain_employee e WHERE ${REACHABLE} AND e.employee_code = ANY($1::text[])
       AND NOT EXISTS (SELECT 1 FROM chat_domain_member m WHERE m.conversation_id = $2 AND m.employee_id = e.uuid)`, [codes, c.uuid])).rows.map(r => r.uuid)
  if (found.length !== codes.length) throw bad('Có người đã ở trong nhóm, không còn làm việc hoặc không tồn tại.')
  const have = Number((await db().query<{ n: number }>('SELECT COUNT(*)::int AS n FROM chat_domain_member WHERE conversation_id = $1', [c.uuid])).rows[0].n)
  if (have + found.length > MAX_GROUP_MEMBERS) throw bad(`Mỗi nhóm tối đa ${MAX_GROUP_MEMBERS} người.`)
  // A newcomer reads what was said before, and starts from "everything read".
  await db().query('INSERT INTO chat_domain_member (conversation_id, employee_id, last_read_id, joined_at) SELECT $1, x, $3, $4 FROM unnest($2::uuid[]) x ON CONFLICT DO NOTHING', [c.uuid, found, c.last_message_id, now()])
  await note(c, me, `đã thêm ${await namesOf(found)} vào nhóm`)
  return members(ctx)
}

/** One manager's act at a time, and only while still a manager: two who remove each other never leave the group without one. */
const managing = <T>(c: Access, me: string, full: boolean, work: () => Promise<T>) => atomic(async () => {
  await db().query('SELECT 1 FROM chat_domain_conversation WHERE uuid = $1 FOR UPDATE', [c.uuid])
  if (!full && !(await db().query("SELECT 1 FROM chat_domain_member WHERE conversation_id = $1 AND employee_id = $2 AND role = 'owner'", [c.uuid, me])).rows.length) throw permissionDenied('Chỉ quản lý nhóm làm được việc này.')
  return work()
})

/** ADR-0201: a manager makes another member a manager, or takes that back (also from themselves); the last one stays. */
async function member_role(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), manager = ctx.data?.manager
  owned(c, fullOf(ctx))
  if (typeof manager !== 'boolean') throw bad('Thiếu lựa chọn quản lý nhóm.')
  const who = (await db().query<{ uuid: string; name: string }>(
    `SELECT e.uuid, ${NAME} AS name FROM chat_domain_member m JOIN people_domain_employee e ON e.uuid = m.employee_id WHERE m.conversation_id = $1 AND e.employee_code = $2 AND ${REACHABLE}`, [c.uuid, String(ctx.data?.code ?? '')])).rows[0]
  if (!who) throw notFound('Người này không ở trong nhóm.')
  const changed = await managing(c, me.uuid, fullOf(ctx), async () => {
    if (!manager && !(await db().query(`SELECT 1 FROM chat_domain_member m JOIN people_domain_employee e ON e.uuid = m.employee_id WHERE m.conversation_id = $1 AND m.role = 'owner' AND m.employee_id <> $2 AND ${REACHABLE}`, [c.uuid, who.uuid])).rows.length) throw bad('Nhóm cần ít nhất một quản lý. Hãy chỉ định người khác trước.')
    return (await db().query('UPDATE chat_domain_member SET role = $3 WHERE conversation_id = $1 AND employee_id = $2 AND role <> $3 RETURNING 1', [c.uuid, who.uuid, manager ? 'owner' : 'member'])).rows.length > 0
  })
  if (changed) await note(c, me, manager ? `đã chỉ định ${who.name} làm quản lý nhóm` : who.uuid === me.uuid ? 'đã thôi làm quản lý nhóm' : `đã gỡ quyền quản lý nhóm của ${who.name}`)
  return members(ctx)
}

async function remove_member(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  owned(c, fullOf(ctx))
  const who = (await db().query<{ uuid: string }>(
    'SELECT e.uuid FROM chat_domain_member m JOIN people_domain_employee e ON e.uuid = m.employee_id WHERE m.conversation_id = $1 AND e.employee_code = $2', [c.uuid, String(ctx.data?.code ?? '')])).rows[0]
  if (!who) throw notFound('Người này không ở trong nhóm.')
  if (who.uuid === me.uuid) throw bad('Muốn ra khỏi nhóm thì dùng Rời nhóm.')
  const name = await namesOf([who.uuid])
  await managing(c, me.uuid, fullOf(ctx), () => db().query('DELETE FROM chat_domain_member WHERE conversation_id = $1 AND employee_id = $2', [c.uuid, who.uuid]))
  await settle_bell(c.uuid, who.uuid)
  await note(c, me, `đã mời ${name} ra khỏi nhóm`)
  return members(ctx)
}

async function leave(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  if (c.kind !== 'group') throw bad('Chỉ rời được nhóm tự lập.')
  await note(c, me, 'đã rời nhóm')
  await atomic(async () => {
    await db().query('DELETE FROM chat_domain_member WHERE conversation_id = $1 AND employee_id = $2', [c.uuid, me.uuid])
    // The group is never left without someone to manage it: the longest-standing working member takes over.
    if (c.role === 'owner') await db().query(
      `UPDATE chat_domain_member SET role = 'owner' WHERE conversation_id = $1 AND employee_id = (
         SELECT m.employee_id FROM chat_domain_member m JOIN people_domain_employee e ON e.uuid = m.employee_id WHERE m.conversation_id = $1 ORDER BY (${REACHABLE}) DESC, m.joined_at, e.employee_code LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM chat_domain_member o WHERE o.conversation_id = $1 AND o.role = 'owner')`, [c.uuid])
  })
  await settle_bell(c.uuid, me.uuid)
  return { ok: true }
}

/** ADR-0201: a nickname inside one conversation, set by anyone in it for anyone in it; everyone there sees it. '' takes it away. */
async function nickname(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), raw = ctx.data?.nickname
  if (typeof raw !== 'string') throw bad('Thiếu biệt danh.')
  const nick = raw.trim().replace(/\s+/g, ' ')
  if (Array.from(nick).length > 40) throw bad('Biệt danh tối đa 40 ký tự.')
  const who = (await db().query<{ uuid: string; name: string; nickname: string }>(
    `SELECT e.uuid, ${NAME} AS name, COALESCE(m.nickname, '') AS nickname FROM chat_domain_conversation c JOIN people_domain_employee e ON ${READERS} AND (c.kind IN ('direct', 'group') OR ${REACHABLE})
     LEFT JOIN chat_domain_member m ON m.conversation_id = c.uuid AND m.employee_id = e.uuid WHERE c.uuid = $1 AND e.employee_code = $2`, [c.uuid, String(ctx.data?.code ?? '')])).rows[0]
  if (!who) throw notFound('Người này không ở trong cuộc trò chuyện.')
  await writable(c, me.uuid)
  if (who.nickname !== nick) {
    // In a Team or company group someone who has never opened Tin nhắn has no row yet; as in follow_erp, they start from "everything read".
    await db().query(`INSERT INTO chat_domain_member (conversation_id, employee_id, last_read_id, joined_at, nickname) VALUES ($1, $2, $4, $5, $3)
      ON CONFLICT (conversation_id, employee_id) DO UPDATE SET nickname = EXCLUDED.nickname`, [c.uuid, who.uuid, nick, c.last_message_id, now()])
    const mine = who.uuid === me.uuid
    await note(c, me, nick ? (mine ? `đã đặt biệt danh của mình là "${nick}"` : `đã đặt biệt danh cho ${who.name} là "${nick}"`) : mine ? 'đã xóa biệt danh của mình' : `đã xóa biệt danh của ${who.name}`, true)
  }
  return members(ctx)
}

const LINK = /https?:\/\/[^\s<>"'`]+/gi
export const SHARED_PAGE = 30
/** ADR-0201: what was sent here before: photos, files or links, newest first, only what this person can still see. */
async function shared(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), kind = ctx.query.kind
  if (kind !== 'media' && kind !== 'file' && kind !== 'link') throw bad('Chưa chọn loại cần xem.')
  const before = /^\d{1,15}$/.test(ctx.query.before ?? '') ? ctx.query.before : null
  const SEEN = `g.conversation_id = $1 AND g.id > $2 AND ($3::bigint IS NULL OR g.id < $3) AND g.recalled_at IS NULL AND NOT g.system
    AND NOT EXISTS (SELECT 1 FROM chat_domain_hidden h WHERE h.message_id = g.id AND h.employee_id = $4)`
  const seen = [c.uuid, c.cleared_id, before, me.uuid]
  if (kind === 'link') {
    const rows = (await db().query<{ id: string; body: string; created_at: string; sender: string }>(
      `SELECT g.id, g.body, g.created_at, ${NAME} AS sender FROM chat_domain_message g JOIN people_domain_employee e ON e.uuid = g.sender_id WHERE ${SEEN} AND g.body ~* 'https?://' ORDER BY g.id DESC LIMIT ${SHARED_PAGE + 1}`, seen)).rows
    const page = rows.slice(0, SHARED_PAGE)
    return { has_more: rows.length > SHARED_PAGE, next: page.length ? Number(page.at(-1)!.id) : null,
      items: page.flatMap(r => [...new Set((r.body.match(LINK) ?? []).map(u => u.replace(/[.,;:!?)\]]+$/, '')))].map(url => ({ message: Number(r.id), at: drfDateTime(r.created_at), sender: r.sender, url, name: url, size: 0 }))) }
  }
  const image = kind === 'media'
  const ids = (await db().query<{ id: string }>(
    `SELECT g.id FROM chat_domain_message g WHERE ${SEEN} AND EXISTS (SELECT 1 FROM chat_domain_attachment a WHERE a.message_id = g.id AND a.removed_at IS NULL AND (a.content_type LIKE 'image/%') = $5) ORDER BY g.id DESC LIMIT ${SHARED_PAGE + 1}`, [...seen, image])).rows.map(r => r.id)
  const page = ids.slice(0, SHARED_PAGE)
  const rows = page.length ? (await db().query<{ uuid: string; original_name: string; size: number; id: string; created_at: string; sender: string }>(
    `SELECT a.uuid, a.original_name, a.size, g.id, g.created_at, ${NAME} AS sender FROM chat_domain_attachment a JOIN chat_domain_message g ON g.id = a.message_id JOIN people_domain_employee e ON e.uuid = g.sender_id
     WHERE g.id = ANY($1::bigint[]) AND a.removed_at IS NULL AND (a.content_type LIKE 'image/%') = $2 ORDER BY g.id DESC, a.position`, [page, image])).rows : []
  return { has_more: ids.length > SHARED_PAGE, next: page.length ? Number(page.at(-1)) : null,
    items: rows.map(r => ({ message: Number(r.id), at: drfDateTime(r.created_at), sender: r.sender, url: `${PREFIX}attachments/${r.uuid}/`, name: r.original_name, size: Number(r.size) })) }
}

/** "Ẩn": out of this person's list until someone writes again; nothing is deleted. `hidden: false` brings it back. */
async function hide_conversation(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), hidden = ctx.data?.hidden
  if (typeof hidden !== 'boolean') throw bad('Thiếu lựa chọn ẩn.')
  await db().query('UPDATE chat_domain_member SET hidden_id = $3::bigint, last_read_id = GREATEST(last_read_id, $3::bigint) WHERE conversation_id = $1 AND employee_id = $2', [c.uuid, me.uuid, hidden ? c.last_message_id : -1])
  if (hidden) await settle_bell(c.uuid, me.uuid)
  return { ok: true }
}

/** "Xóa lịch sử trò chuyện": everything so far is gone from this person's screen only; new messages show as usual.
 * With `hide` (Xóa in the list) the conversation leaves the list too, until someone writes again. */
async function clear(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  await db().query('UPDATE chat_domain_member SET cleared_id = $3, last_read_id = GREATEST(last_read_id, $3), hidden_id = CASE WHEN $4 THEN $3 ELSE hidden_id END WHERE conversation_id = $1 AND employee_id = $2', [c.uuid, me.uuid, c.last_message_id, ctx.data?.hide === true])
  await settle_bell(c.uuid, me.uuid)
  return { ok: true }
}

/** "Giải tán nhóm": the group, its messages and its files are gone for everyone. Cannot be undone. */
async function disband(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid)
  owned(c, fullOf(ctx))
  const keys = await atomic(async () => {
    const files = (await db().query<{ storage_key: string }>('SELECT a.storage_key FROM chat_domain_attachment a JOIN chat_domain_message g ON g.id = a.message_id WHERE g.conversation_id = $1 AND a.removed_at IS NULL', [c.uuid])).rows.map(x => x.storage_key)
    await settle_bell(c.uuid, null)
    await db().query('DELETE FROM chat_domain_conversation WHERE uuid = $1', [c.uuid])
    return files
  })
  for (const key of [...keys, c.logo_key]) if (key) await delete_stored_file(key).catch(e => console.error('chat file not deleted', key, e))
  return { ok: true }
}

// ---------------------------------------------------------------- files
async function attachment(ctx: Ctx) {
  const me = await actorOf(ctx)
  const a = (await db().query<{ conversation_id: string; original_name: string; storage_key: string; content_type: string; removed_at: string | null }>(
    `SELECT g.conversation_id, a.original_name, a.storage_key, a.content_type, a.removed_at FROM chat_domain_attachment a JOIN chat_domain_message g ON g.id = a.message_id WHERE a.uuid = $1 AND g.recalled_at IS NULL`,
    [ctx.params.attachment])).rows[0]
  if (!a || a.removed_at !== null) throw notFound('Không tìm thấy tệp.')
  try { await accessOf(a.conversation_id, me.uuid) } catch { throw notFound('Không tìm thấy tệp.') }
  try {
    const out = await protected_file_response(a.storage_key, a.original_name, a.content_type)
    return /^(audio|video)\//.test(a.content_type) ? part_of(out, String(ctx.req.headers.range ?? ''), a.content_type) : out
  }
  catch (e) { if (e instanceof FileNotFoundError) throw notFound('Không tìm thấy tệp.'); throw e }
}

/** A phone plays sound and video only from a server that can hand out a part of the file. */
function part_of(out: Awaited<ReturnType<typeof protected_file_response>>, range: string, type: string) {
  const whole = out.body as Buffer, m = /^bytes=(\d*)-(\d*)$/.exec(range), headers = { ...out.headers, 'accept-ranges': 'bytes' }
  if (!m || (!m[1] && !m[2])) return rawResponse(200, whole, type, headers)
  const from = m[1] ? Number(m[1]) : Math.max(0, whole.length - Number(m[2])), to = m[1] && m[2] ? Math.min(Number(m[2]), whole.length - 1) : whole.length - 1
  if (from > to || from >= whole.length) return rawResponse(416, '', type, { 'content-range': `bytes */${whole.length}` })
  return rawResponse(206, whole.subarray(from, to + 1), type, { ...headers, 'content-length': String(to - from + 1), 'content-range': `bytes ${from}-${to}/${whole.length}` })
}

/** Sound and video are told by what the file starts with, never by its name alone; anything else stays a plain download. */
const MEDIA: [RegExp, (b: Buffer) => boolean, string][] = [
  [/\.(webm|weba)$/i, b => b.readUInt32BE(0) === 0x1a45dfa3, 'webm'],
  [/\.(mp4|m4a|m4v|mov)$/i, b => b.subarray(4, 8).toString('latin1') === 'ftyp', 'mp4'],
  [/\.(ogg|oga|opus)$/i, b => b.subarray(0, 4).toString('latin1') === 'OggS', 'ogg'],
  [/\.mp3$/i, b => b.subarray(0, 3).toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0), 'mpeg'],
  [/\.wav$/i, b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WAVE', 'wav'],
]
export function media_type(f: UploadedFile): string | null {
  if (f.data.length < 12) return null
  const found = MEDIA.find(([name, starts]) => name.test(f.filename) && starts(f.data))
  if (!found) return null
  const video = found[2] === 'wav' || found[2] === 'mpeg' || found[2] === 'ogg' ? false : /^video\//.test(f.mimetype ?? '') || /\.(m4v|mov)$/i.test(f.filename) || (!/^audio\//.test(f.mimetype ?? '') && /\.(mp4|webm)$/i.test(f.filename))
  return `${video ? 'video' : 'audio'}/${found[2] === 'mp4' && /\.mov$/i.test(f.filename) ? 'quicktime' : found[2]}`
}

/** Files older than the retention are removed from the disk; the message keeps the file's name. Called once an hour. */
export async function purge_old_files(): Promise<number> {
  const rows = (await db().query<{ uuid: string; storage_key: string }>(
    `UPDATE chat_domain_attachment SET removed_at = $1 WHERE uuid IN (SELECT uuid FROM chat_domain_attachment WHERE removed_at IS NULL AND created_at < $2 LIMIT 500 FOR UPDATE SKIP LOCKED) RETURNING uuid, storage_key`,
    [now(), new Date(now().getTime() - FILE_RETENTION_MS)])).rows
  for (const r of rows) await delete_stored_file(r.storage_key).catch(e => console.error('chat file not deleted', r.storage_key, e))
  return rows.length
}

/** After a change in a conversation, the open screens of the people in it look again. */
export const loud = (def: ViewDef): ViewDef => { const post = def.methods.post
  return post ? { ...def, methods: { ...def.methods, post: async ctx => { const out = await post(ctx); await quietly(tell(ctx.params.conversation)); return out } } } : def }
const routes: [string, ViewDef][] = [
  ['conversations/', defineView({ get: conversations, post: open })],
  ['conversations/<uuid:conversation>/messages/', defineView({ get: thread, post: send })],
  ['conversations/<uuid:conversation>/messages/<int:message>/recall/', defineView({ post: recall })],
  ['conversations/<uuid:conversation>/messages/<int:message>/react/', defineView({ post: react })],
  ['conversations/<uuid:conversation>/messages/<int:message>/hide/', defineView({ post: hide })],
  ['conversations/<uuid:conversation>/messages/<int:message>/forward/', defineView({ post: forward })],
  ['conversations/<uuid:conversation>/messages/<int:message>/pin/', defineView({ post: pin })],
  ['conversations/<uuid:conversation>/typing/', defineView({ post: typing })],
  ['conversations/<uuid:conversation>/find/', defineView({ get: find })],
  ['find/', defineView({ get: find_all })],
  ['events/', defineView({ get: events })],
  ['conversations/<uuid:conversation>/read/', defineView({ post: read })],
  ['conversations/<uuid:conversation>/mute/', defineView({ post: mute })],
  ['conversations/<uuid:conversation>/members/', defineView({ get: members, post: add_members })],
  ['conversations/<uuid:conversation>/members/remove/', defineView({ post: remove_member })],
  ['conversations/<uuid:conversation>/members/role/', defineView({ post: member_role })],
  ['conversations/<uuid:conversation>/members/nickname/', defineView({ post: nickname })],
  ['conversations/<uuid:conversation>/shared/', defineView({ get: shared })],
  ['conversations/<uuid:conversation>/hide/', defineView({ post: hide_conversation })],
  ['conversations/<uuid:conversation>/settings/', defineView({ post: settings_ })],
  ['conversations/<uuid:conversation>/logo/', defineView({ get: logo })],
  ['conversations/<uuid:conversation>/leave/', defineView({ post: leave })],
  ['conversations/<uuid:conversation>/clear/', defineView({ post: clear })],
  ['conversations/<uuid:conversation>/disband/', defineView({ post: disband })],
  ['people/', defineView({ get: people })],
  ['attachments/<uuid:attachment>/', defineView({ get: attachment })],
]
export const views: [string, ViewDef][] = routes.map(([path, def]) => [path, loud(def)])
