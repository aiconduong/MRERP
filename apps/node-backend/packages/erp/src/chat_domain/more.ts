// ADR 20261226-tin-nhan-dot-2: a conversation kept on top, a label on it, messages saved for later, ready-made
// answers, polls and reminders. Every call passes the same reading check as the rest of Tin nhắn (accessOf).
import { type Ctx, type ViewDef, atomic, currentDb, defineView, drfDateTime, notFound, now, permissionDenied } from '@mrerp/core'
import { LABELS, MAX_TOP, type Access, accessOf, actorOf, bad, create_message, lastWord, loud, myTeams, one, preview, seen } from './views.js'

const db = () => currentDb()
export const MAX_QUICK = 30
export const MAX_OPTIONS = 10
export const MAX_REMINDERS = 20
const SHORTCUT = /^[\p{L}\p{N}_-]{1,20}$/u
const short = (raw: unknown, most: number) => (typeof raw === 'string' ? raw.trim() : '').slice(0, most + 1)

// ---------------------------------------------------------------- on top, labels
async function top(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), on = ctx.data?.top
  if (typeof on !== 'boolean') throw bad('Thiếu lựa chọn ghim.')
  if (on && (await db().query('SELECT 1 FROM chat_domain_member WHERE employee_id = $1 AND pinned_at IS NOT NULL AND conversation_id <> $2', [me.uuid, c.uuid])).rows.length >= MAX_TOP) throw bad(`Ghim tối đa ${MAX_TOP} cuộc trò chuyện. Hãy bỏ ghim một cuộc trước.`)
  await db().query('UPDATE chat_domain_member SET pinned_at = CASE WHEN $3 THEN COALESCE(pinned_at, $4::timestamptz) ELSE NULL END WHERE conversation_id = $1 AND employee_id = $2', [c.uuid, me.uuid, on, now()])
  return { ok: true }
}
async function label(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), value = ctx.data?.label
  if (typeof value !== 'string' || !LABELS.includes(value)) throw bad('Nhãn không hợp lệ.')
  await db().query('UPDATE chat_domain_member SET label = $3 WHERE conversation_id = $1 AND employee_id = $2', [c.uuid, me.uuid, value])
  return { ok: true }
}

// ---------------------------------------------------------------- saved messages
async function save(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), m = await seen(ctx, me.uuid, c), on = ctx.data?.saved
  if (typeof on !== 'boolean') throw bad('Thiếu lựa chọn lưu.')
  if (m.system || m.recalled_at !== null) throw bad('Tin này không lưu được.')
  if (on) await db().query('INSERT INTO chat_domain_saved (employee_id, message_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [me.uuid, m.id, now()])
  else await db().query('DELETE FROM chat_domain_saved WHERE employee_id = $1 AND message_id = $2', [me.uuid, m.id])
  return one(m.id, me.uuid)
}
/** What I saved and can still read, the newest save first. */
async function saved(ctx: Ctx) {
  const me = await actorOf(ctx)
  const rows = (await db().query<{ id: string; conversation_id: string; body: string; sticker: string; created_at: string; sender_id: string; name: string; files: number; image: boolean }>(
    `SELECT g.id, g.conversation_id, g.body, g.sticker, g.created_at, g.sender_id, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS name,
       (SELECT COUNT(*)::int FROM chat_domain_attachment a WHERE a.message_id = g.id) AS files, EXISTS (SELECT 1 FROM chat_domain_attachment a WHERE a.message_id = g.id AND a.content_type LIKE 'image/%') AS image
     FROM chat_domain_saved s JOIN chat_domain_message g ON g.id = s.message_id JOIN chat_domain_conversation c ON c.uuid = g.conversation_id
     JOIN chat_domain_member m ON m.conversation_id = c.uuid AND m.employee_id = $1 JOIN people_domain_employee e ON e.uuid = g.sender_id
     WHERE s.employee_id = $1 AND (c.kind <> 'team' OR c.team_id = ANY($2::uuid[])) AND g.id > m.cleared_id AND g.recalled_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM chat_domain_hidden h WHERE h.message_id = g.id AND h.employee_id = $1)
     ORDER BY s.created_at DESC, g.id DESC LIMIT 200`, [me.uuid, await myTeams(me.uuid)])).rows
  return { items: rows.map(r => ({ conversation: r.conversation_id, id: Number(r.id), name: r.sender_id === me.uuid ? 'Bạn' : lastWord(r.name), at: drfDateTime(r.created_at),
    text: preview({ body: r.body, recalled: false, files: r.files, image: r.image, sticker: r.sticker, hidden: false }).slice(0, 200) })) }
}

// ---------------------------------------------------------------- ready-made answers
const quickOut = async (me: string) => (await db().query<{ id: string; shortcut: string; body: string }>('SELECT id, shortcut, body FROM chat_domain_quick WHERE employee_id = $1 ORDER BY shortcut', [me])).rows.map(r => ({ id: Number(r.id), shortcut: r.shortcut, text: r.body }))
async function quick(ctx: Ctx) { return quickOut((await actorOf(ctx)).uuid) }
async function quick_write(ctx: Ctx) {
  const me = await actorOf(ctx), d = ctx.data ?? {}, id = /^\d{1,15}$/.test(String(d.id ?? '')) ? String(d.id) : null
  if (d.remove === true) { if (id) await db().query('DELETE FROM chat_domain_quick WHERE id = $1 AND employee_id = $2', [id, me.uuid]); return quickOut(me.uuid) }
  const shortcut = short(d.shortcut, 20).replace(/^\//, '').toLowerCase(), text = short(d.text, 1000)
  if (!SHORTCUT.test(shortcut)) throw bad('Từ gõ tắt gồm 1–20 chữ hoặc số, không có dấu cách.')
  if (!text || text.length > 1000) throw bad('Nội dung từ 1 đến 1000 ký tự.')
  if ((await db().query('SELECT 1 FROM chat_domain_quick WHERE employee_id = $1 AND shortcut = $2 AND ($3::bigint IS NULL OR id <> $3)', [me.uuid, shortcut, id])).rows.length) throw bad(`Đã có tin nhắn nhanh "/${shortcut}".`)
  if (id) await db().query('UPDATE chat_domain_quick SET shortcut = $3, body = $4 WHERE id = $1 AND employee_id = $2', [id, me.uuid, shortcut, text])
  else {
    if ((await db().query('SELECT 1 FROM chat_domain_quick WHERE employee_id = $1', [me.uuid])).rows.length >= MAX_QUICK) throw bad(`Tối đa ${MAX_QUICK} tin nhắn nhanh.`)
    await db().query('INSERT INTO chat_domain_quick (employee_id, shortcut, body, created_at) VALUES ($1, $2, $3, $4)', [me.uuid, shortcut, text, now()])
  }
  return quickOut(me.uuid)
}

// ---------------------------------------------------------------- polls
async function poll_new(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), d = ctx.data ?? {}
  const question = short(d.question, 200), options = Array.isArray(d.options) ? d.options.map((o: unknown) => short(o, 100)).filter(Boolean) : []
  if (!question || question.length > 200) throw bad('Câu hỏi từ 1 đến 200 ký tự.')
  if (options.length < 2 || options.length > MAX_OPTIONS || options.some((o: string) => o.length > 100)) throw bad(`Cần 2 đến ${MAX_OPTIONS} lựa chọn, mỗi lựa chọn tối đa 100 ký tự.`)
  if (new Set(options.map((o: string) => o.toLowerCase())).size !== options.length) throw bad('Các lựa chọn không được trùng nhau.')
  if (c.kind === 'direct' && !(await db().query(
    `SELECT 1 FROM chat_domain_member m JOIN people_domain_employee e ON e.uuid = m.employee_id WHERE m.conversation_id = $1 AND m.employee_id <> $2 AND e.employment_status IN ('probation', 'official')`, [c.uuid, me.uuid])).rows.length) throw bad('Người này không còn làm việc.')
  const id = await atomic(async () => {
    const made = await create_message(c, me, { text: `Bình chọn: ${question}`, files: [] })
    await db().query('INSERT INTO chat_domain_poll (message_id, question, options, multiple) VALUES ($1, $2, $3::jsonb, $4)', [made, question, JSON.stringify(options), d.multiple === true])
    return made
  })
  return one(id, me.uuid)
}
const pollOf = async (id: string) => (await db().query<{ options: string[]; multiple: boolean; closed_at: string | null }>('SELECT options, multiple, closed_at FROM chat_domain_poll WHERE message_id = $1 FOR UPDATE', [id])).rows[0]
const moved = (c: Access) => db().query('UPDATE chat_domain_conversation SET updated_at = $2 WHERE uuid = $1', [c.uuid, now()])
async function vote(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), m = await seen(ctx, me.uuid, c)
  const picked: number[] = Array.isArray(ctx.data?.options) ? [...new Set<number>(ctx.data.options.filter((x: unknown) => Number.isInteger(x)))] : []
  await atomic(async () => {
    const p = m.recalled_at === null ? await pollOf(m.id) : undefined
    if (!p) throw notFound('Không tìm thấy bình chọn.')
    if (p.closed_at !== null) throw bad('Bình chọn đã khóa.')
    if (picked.some(i => i < 0 || i >= p.options.length)) throw bad('Lựa chọn không hợp lệ.')
    if (!p.multiple && picked.length > 1) throw bad('Bình chọn này chỉ chọn một.')
    await db().query('DELETE FROM chat_domain_poll_vote WHERE message_id = $1 AND employee_id = $2', [m.id, me.uuid])
    for (const i of picked) await db().query('INSERT INTO chat_domain_poll_vote (message_id, employee_id, option, created_at) VALUES ($1, $2, $3, $4)', [m.id, me.uuid, i, now()])
    await moved(c)
  })
  return one(m.id, me.uuid)
}
async function poll_close(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), m = await seen(ctx, me.uuid, c)
  await atomic(async () => {
    const p = await pollOf(m.id)
    if (!p) throw notFound('Không tìm thấy bình chọn.')
    if (m.sender_id !== me.uuid) throw permissionDenied('Chỉ người tạo khóa được bình chọn.')
    await db().query('UPDATE chat_domain_poll SET closed_at = COALESCE(closed_at, $2) WHERE message_id = $1', [m.id, now()])
    await moved(c)
  })
  return one(m.id, me.uuid)
}

// ---------------------------------------------------------------- reminders
const remindersOut = async (conversation: string, me: string) => (await db().query<{ id: string; text: string; due_at: string; created_by_id: string; name: string }>(
  `SELECT r.id, r.text, r.due_at, r.created_by_id, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS name FROM chat_domain_reminder r JOIN people_domain_employee e ON e.uuid = r.created_by_id
   WHERE r.conversation_id = $1 AND r.fired_at IS NULL ORDER BY r.due_at, r.id`, [conversation])).rows.map(r => ({ id: Number(r.id), text: r.text, at: drfDateTime(r.due_at), by: r.created_by_id === me ? 'Bạn' : r.name, mine: r.created_by_id === me }))
async function reminders(ctx: Ctx) { const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid); return remindersOut(c.uuid, me.uuid) }
async function reminder_write(ctx: Ctx) {
  const me = await actorOf(ctx), c = await accessOf(ctx.params.conversation, me.uuid), d = ctx.data ?? {}
  if (d.remove !== undefined) {
    if (!(await db().query('DELETE FROM chat_domain_reminder WHERE id = $1 AND conversation_id = $2 AND created_by_id = $3 AND fired_at IS NULL RETURNING 1', [/^\d{1,15}$/.test(String(d.remove)) ? String(d.remove) : '0', c.uuid, me.uuid])).rows.length) throw notFound('Không tìm thấy nhắc hẹn của bạn.')
    return remindersOut(c.uuid, me.uuid)
  }
  const text = short(d.text, 200), due = typeof d.at === 'string' ? new Date(d.at) : new Date(NaN)
  if (!text || text.length > 200) throw bad('Nội dung nhắc từ 1 đến 200 ký tự.')
  if (Number.isNaN(due.getTime()) || due.getTime() <= now().getTime() || due.getTime() > now().getTime() + 366 * 86_400_000) throw bad('Giờ nhắc phải ở phía sau, trong vòng một năm.')
  if ((await db().query('SELECT 1 FROM chat_domain_reminder WHERE conversation_id = $1 AND fired_at IS NULL', [c.uuid])).rows.length >= MAX_REMINDERS) throw bad(`Mỗi cuộc trò chuyện tối đa ${MAX_REMINDERS} nhắc hẹn đang chờ.`)
  await db().query('INSERT INTO chat_domain_reminder (conversation_id, created_by_id, text, due_at, created_at) VALUES ($1, $2, $3, $4, $5)', [c.uuid, me.uuid, text, due, now()])
  return remindersOut(c.uuid, me.uuid)
}
/** Reminders whose time has come are said in their conversation, in the name of who set them. Called once a minute. */
export async function fire_chat_reminders(): Promise<number> {
  const due = (await db().query<{ id: string; conversation_id: string; text: string; created_by_id: string; display_name: string; employee_code: string }>(
    `UPDATE chat_domain_reminder r SET fired_at = $1 FROM people_domain_employee e
     WHERE e.uuid = r.created_by_id AND r.id IN (SELECT id FROM chat_domain_reminder WHERE fired_at IS NULL AND due_at <= $1 ORDER BY due_at LIMIT 50 FOR UPDATE SKIP LOCKED)
     RETURNING r.id, r.conversation_id, r.text, r.created_by_id, e.display_name, e.employee_code`, [now()])).rows
  let said = 0
  for (const r of due) try {
    const c = await accessOf(r.conversation_id, r.created_by_id) // whoever left the conversation no longer speaks in it
    await create_message(c, { uuid: r.created_by_id, display_name: r.display_name, employee_code: r.employee_code }, { text: `⏰ Nhắc hẹn: ${r.text}`, files: [] }); said++
  } catch (e) { console.error('chat reminder not said', r.id, e instanceof Error ? e.message : e) }
  return said
}

const quiet: [string, ViewDef][] = [
  ['saved/', defineView({ get: saved })],
  ['quick/', defineView({ get: quick, post: quick_write })],
]
const routes: [string, ViewDef][] = [
  ['conversations/<uuid:conversation>/top/', defineView({ post: top })],
  ['conversations/<uuid:conversation>/label/', defineView({ post: label })],
  ['conversations/<uuid:conversation>/messages/<int:message>/save/', defineView({ post: save })],
  ['conversations/<uuid:conversation>/polls/', defineView({ post: poll_new })],
  ['conversations/<uuid:conversation>/messages/<int:message>/vote/', defineView({ post: vote })],
  ['conversations/<uuid:conversation>/messages/<int:message>/poll/close/', defineView({ post: poll_close })],
  ['conversations/<uuid:conversation>/reminders/', defineView({ get: reminders, post: reminder_write })],
]
export const views: [string, ViewDef][] = [...quiet, ...routes.map(([path, def]): [string, ViewDef] => [path, loud(def)])]

