// ADR 20261226-tin-tu-huy-va-story: messages that go away after a while (set per conversation), and stories that
// everyone working here sees for 24 hours. Both are emptied by the one-minute pass of the ERP server.
import { type Ctx, type ViewDef, currentDb, defineView, drfDateTime, notFound, now, permissionDenied } from '@mrerp/core'
import { FileNotFoundError, type StoredFile, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { MANAGE_JOINED_CHATS } from '../people_domain/capabilities.js'
import { PREFIX, accessOf, actorOf, bad, loud, note, quietly, tell } from './views.js'

const db = () => currentDb()
/** Off, one hour, one day, one week. */
export const VANISH = [0, 3600, 86_400, 604_800]
const VANISH_NAME: Record<number, string> = { 3600: '1 giờ', 86_400: '1 ngày', 604_800: '7 ngày' }
export const STORY_MS = 24 * 3600 * 1000
export const MAX_STORIES = 10
export const MAX_STORY_TEXT = 300
const MAX_STORY_PICTURE = 8 * 1024 * 1024
export const STORY_COLORS = ['teal', 'blue', 'violet', 'rose', 'amber', 'slate']
const WORKING = "e.employment_status IN ('probation', 'official')"
const NAME = "COALESCE(NULLIF(e.display_name, ''), e.employee_code)"

// ---------------------------------------------------------------- messages that go away
async function vanish(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), seconds = ctx.data?.seconds
  if (typeof seconds !== 'number' || !VANISH.includes(seconds)) throw bad('Thời gian tự hủy không hợp lệ.')
  if (c.kind === 'company' && !ctx.user.hasPerm(MANAGE_JOINED_CHATS)) throw permissionDenied('Nhóm này chưa bật được tin tự hủy.')
  const was = (await db().query<{ vanish_seconds: number }>('SELECT vanish_seconds FROM chat_domain_conversation WHERE uuid = $1', [c.uuid])).rows[0].vanish_seconds
  if (was === seconds) return { ok: true }
  await db().query('UPDATE chat_domain_conversation SET vanish_seconds = $2, updated_at = $3 WHERE uuid = $1', [c.uuid, seconds, now()])
  await note(c, me, seconds ? `đã bật tin tự hủy: tin mới tự mất sau ${VANISH_NAME[seconds]}` : 'đã tắt tin tự hủy', true)
  return { ok: true }
}

/** Run by the one-minute pass: what is past its time is emptied for everyone, its files deleted. Returns how many. */
export async function vanish_due(): Promise<number> {
  const rows = (await db().query<{ id: string; conversation_id: string }>(
    `UPDATE chat_domain_message SET vanished = true, recalled_at = COALESCE(recalled_at, $1), body = '', sticker = ''
     WHERE id IN (SELECT id FROM chat_domain_message WHERE expires_at IS NOT NULL AND NOT vanished AND expires_at <= $1 LIMIT 500 FOR UPDATE SKIP LOCKED) RETURNING id, conversation_id`, [now()])).rows
  if (!rows.length) return 0
  const ids = rows.map(r => r.id)
  const files = (await db().query<{ storage_key: string }>('UPDATE chat_domain_attachment SET removed_at = COALESCE(removed_at, $2) WHERE message_id = ANY($1::bigint[]) RETURNING storage_key', [ids, now()])).rows
  for (const f of files) await delete_stored_file(f.storage_key).catch(e => console.error('chat file not deleted', f.storage_key, e))
  for (const table of ['chat_domain_link', 'chat_domain_pin', 'chat_domain_saved', 'chat_domain_reaction', 'chat_domain_mention']) await db().query(`DELETE FROM ${table} WHERE message_id = ANY($1::bigint[])`, [ids])
  for (const conversation of new Set(rows.map(r => r.conversation_id))) await quietly(tell(conversation))
  return rows.length
}

// ---------------------------------------------------------------- stories
interface StoryRow { id: string; employee_id: string; code: string; name: string; body: string; color: string; storage_key: string; created_at: string; expires_at: string; seen: boolean; views: number }
async function stories(ctx: Ctx) {
  const me = await actorOf(ctx)
  const rows = (await db().query<StoryRow>(
    `SELECT s.id, s.employee_id, e.employee_code AS code, ${NAME} AS name, s.body, s.color, s.storage_key, s.created_at, s.expires_at,
       EXISTS (SELECT 1 FROM chat_domain_story_view v WHERE v.story_id = s.id AND v.employee_id = $1) AS seen,
       (SELECT COUNT(*)::int FROM chat_domain_story_view v WHERE v.story_id = s.id AND v.employee_id <> s.employee_id) AS views
     FROM chat_domain_story s JOIN people_domain_employee e ON e.uuid = s.employee_id WHERE s.expires_at > $2 AND ${WORKING} ORDER BY s.created_at`, [me.uuid, now()])).rows
  const mine = rows.filter(r => r.employee_id === me.uuid).map(r => r.id)
  const viewers = mine.length ? (await db().query<{ story_id: string; name: string }>(
    `SELECT v.story_id, ${NAME} AS name FROM chat_domain_story_view v JOIN people_domain_employee e ON e.uuid = v.employee_id WHERE v.story_id = ANY($1::bigint[]) AND v.employee_id <> $2 ORDER BY v.seen_at`, [mine, me.uuid])).rows : []
  const people = new Map<string, { code: string; name: string; mine: boolean; seen: boolean; last: string; items: unknown[] }>()
  for (const r of rows) {
    const own = r.employee_id === me.uuid
    const p = people.get(r.employee_id) ?? { code: r.code, name: r.name, mine: own, seen: true, last: '', items: [] }
    p.items.push({ id: Number(r.id), text: r.body, color: r.color, image: r.storage_key ? `${PREFIX}stories/${r.id}/picture/` : '', at: drfDateTime(r.created_at), seen: own || r.seen,
      // Only who posted it sees who looked.
      views: own ? Number(r.views) : null, viewers: own ? viewers.filter(v => v.story_id === r.id).map(v => v.name) : [] })
    if (!own && !r.seen) p.seen = false
    p.last = drfDateTime(r.created_at) ?? ''; people.set(r.employee_id, p)
  }
  // Mine first, then people with something new, the newest first.
  return [...people.values()].sort((a, b) => Number(b.mine) - Number(a.mine) || Number(a.seen) - Number(b.seen) || b.last.localeCompare(a.last))
}

async function story_new(ctx: Ctx) {
  const me = await actorOf(ctx), d = ctx.data ?? {}
  const text = typeof d.text === 'string' ? d.text.trim() : '', color = typeof d.color === 'string' && STORY_COLORS.includes(d.color) ? d.color : STORY_COLORS[0]
  const picture = ctx.files.find(f => f.field === 'picture')
  if (!text && !picture) throw bad('Story cần có chữ hoặc ảnh.')
  if (Array.from(text).length > MAX_STORY_TEXT) throw bad(`Story tối đa ${MAX_STORY_TEXT} ký tự.`)
  if ((await db().query('SELECT 1 FROM chat_domain_story WHERE employee_id = $1 AND expires_at > $2', [me.uuid, now()])).rows.length >= MAX_STORIES) throw bad(`Mỗi người có tối đa ${MAX_STORIES} story cùng lúc.`)
  let stored: StoredFile | null = null
  if (picture) {
    stored = await save_upload(picture, 'chat', { max_file_size: MAX_STORY_PICTURE })
    if (!/^image\/(png|jpeg|webp)$/.test(stored.content_type)) { await delete_stored_file(stored.storage_key).catch(() => undefined); throw bad('Ảnh story phải là PNG, JPG hoặc WebP.') }
  }
  try {
    await db().query('INSERT INTO chat_domain_story (employee_id, body, color, storage_key, content_type, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [me.uuid, text, color, stored?.storage_key ?? '', stored?.content_type ?? '', now(), new Date(now().getTime() + STORY_MS)])
  } catch (e) { if (stored) await delete_stored_file(stored.storage_key).catch(() => undefined); throw e }
  await quietly(tell(undefined))
  return stories(ctx)
}

const live = async (id: string) => {
  const s = (await db().query<{ id: string; employee_id: string; storage_key: string; content_type: string }>(
    `SELECT s.id, s.employee_id, s.storage_key, s.content_type FROM chat_domain_story s JOIN people_domain_employee e ON e.uuid = s.employee_id WHERE s.id = $1 AND s.expires_at > $2 AND ${WORKING}`, [id, now()])).rows[0]
  if (!s) throw notFound('Story đã hết hạn.')
  return s
}
async function story_seen(ctx: Ctx) {
  const me = await actorOf(ctx), s = await live(ctx.params.story)
  await db().query('INSERT INTO chat_domain_story_view (story_id, employee_id, seen_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [s.id, me.uuid, now()])
  return { ok: true }
}
async function story_remove(ctx: Ctx) {
  const me = await actorOf(ctx), s = await live(ctx.params.story)
  if (s.employee_id !== me.uuid) throw permissionDenied('Chỉ người đăng mới gỡ được story.')
  await db().query('DELETE FROM chat_domain_story WHERE id = $1', [s.id])
  if (s.storage_key) await delete_stored_file(s.storage_key).catch(e => console.error('story picture not deleted', s.storage_key, e))
  await quietly(tell(undefined))
  return stories(ctx)
}
async function story_picture(ctx: Ctx) {
  await actorOf(ctx); const s = await live(ctx.params.story)
  if (!s.storage_key) throw notFound('Story không có ảnh.')
  try { return await protected_file_response(s.storage_key, 'story', s.content_type) }
  catch (e) { if (e instanceof FileNotFoundError) throw notFound('Story không có ảnh.'); throw e }
}
/** Run by the one-minute pass: stories past 24 hours are deleted with their pictures. */
export async function purge_stories(): Promise<number> {
  const rows = (await db().query<{ storage_key: string }>('DELETE FROM chat_domain_story WHERE expires_at <= $1 RETURNING storage_key', [now()])).rows
  for (const r of rows) if (r.storage_key) await delete_stored_file(r.storage_key).catch(e => console.error('story picture not deleted', r.storage_key, e))
  return rows.length
}

const routes: [string, ViewDef][] = [
  ['conversations/<uuid:conversation>/vanish/', loud(defineView({ post: vanish }))],
  ['stories/', defineView({ get: stories, post: story_new })],
  ['stories/<int:story>/seen/', defineView({ post: story_seen })],
  ['stories/<int:story>/remove/', defineView({ post: story_remove })],
  ['stories/<int:story>/picture/', defineView({ get: story_picture })],
]
export const fade: [string, ViewDef][] = routes
