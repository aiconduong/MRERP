// ADR-0146: "Ghi chú" copied from work.mrecom.vn (routes/notes.js), same behaviour and permissions. Users are ERP
// employees (uuid). Deliberate differences (fail-closed, ADR-0146): only active, non-admin employees can be shared with
// (never yourself); a note can only sit in a folder its owner owns, or a folder shared with the creator with "edit";
// note HTML is cleaned of scripts/handlers on save; no SSE push and no public link.
import { randomUUID } from 'node:crypto'
import { type Ctx, type ViewDef, apiError, atomic, currentDb, defineView, drfDateTime, notFound, now, permissionDenied } from '@mrerp/core'
import { notify } from '../dashboard_domain/services.js'
import { get_actor_employee, not_admin_sql } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'

export const PREFIX = '/api/v1/notes/'
export const MAX_CONTENT = 15 * 1024 * 1024
const NOTIFY_NOTE = 'note'
const NOTIFY_FOLDER = 'note_folder'

const db = () => currentDb()
const bad = (message: string) => apiError(400, message, 'validation_error')
const denied = (message = 'Không có quyền') => permissionDenied(message)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEX_RE = /^#[0-9a-f]{6}$/i

const ACTIVE_SQL = (a = 'e') => `${a}.employment_status IN ('probation', 'official') AND ${not_admin_sql(a)}`

async function actor_of(ctx: Ctx): Promise<Employee> {
  return get_actor_employee(ctx.user)
}
const name_of = (e: Employee) => e.display_name || e.employee_code

/** Remove script/style/embed blocks, on* handlers and javascript: links (same cleaning as work.mrecom's public share). */
export function sanitize(html: string): string {
  if (!html) return ''
  return html
    .replace(/<\s*(script|style|object|embed|form|link|meta|base|iframe)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*\/?\s*(script|style|object|embed|form|link|meta|base|iframe)[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["']?)\s*(javascript|vbscript):[^"'>\s]*/gi, '$1=$2#')
}

// ---------------------------------------------------------------- input helpers
function text(v: unknown, max: number, label: string): string {
  if (v === undefined || v === null) return ''
  if (typeof v !== 'string') throw bad(`${label} không hợp lệ`)
  if (v.length > max) throw bad(`${label} quá dài`)
  return v
}
function color(v: unknown, fallback: string): string {
  if (v === undefined || v === null || v === '') return fallback
  if (typeof v !== 'string' || !HEX_RE.test(v)) throw bad('Màu không hợp lệ')
  return v.toLowerCase()
}
const flag = (v: unknown) => v === true || v === 1 || v === '1' || v === 'true'
function category(v: unknown, fallback: string): string {
  if (v === undefined || v === null || v === '') return fallback
  if (v !== 'personal' && v !== 'work') throw bad('Loại thư mục không hợp lệ')
  return v
}
function permission(v: unknown): 'view' | 'edit' {
  if (v === undefined || v === null || v === '') return 'view'
  if (v !== 'view' && v !== 'edit') throw bad('Quyền không hợp lệ')
  return v
}
function uuid_or_null(v: unknown, label: string): string | null {
  if (v === undefined || v === null || v === '') return null
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw bad(`${label} không hợp lệ`)
  return v.toLowerCase()
}

// ---------------------------------------------------------------- rows
interface FolderRow { uuid: string; name: string; icon: string; color: string; category: string; owner_id: string; created_at: string; updated_at: string }
interface NoteRow {
  uuid: string; title: string; content: string; color: string; is_pinned: boolean; is_archived: boolean
  folder_id: string | null; owner_id: string; created_at: string; updated_at: string
}

const folder_out = (f: FolderRow, extra: Record<string, unknown>) => ({
  id: f.uuid, name: f.name, icon: f.icon, color: f.color, category: f.category, user_id: f.owner_id,
  created_at: drfDateTime(f.created_at), updated_at: drfDateTime(f.updated_at), ...extra,
})
const note_out = (n: NoteRow, extra: Record<string, unknown>) => ({
  id: n.uuid, title: n.title, content: n.content, color: n.color, is_pinned: n.is_pinned ? 1 : 0, is_archived: n.is_archived ? 1 : 0,
  folder_id: n.folder_id, user_id: n.owner_id, created_at: drfDateTime(n.created_at), updated_at: drfDateTime(n.updated_at), ...extra,
})

async function shares_of(table: 'notes_domain_noteshare' | 'notes_domain_foldershare', col: 'note_id' | 'folder_id', id: string) {
  const r = await db().query<any>(
    `SELECT s.uuid, s.shared_with_id, s.permission, s.created_at, e.display_name, e.employee_code
     FROM ${table} s JOIN people_domain_employee e ON e.uuid = s.shared_with_id WHERE s.${col} = $1 ORDER BY s.created_at, s.uuid`, [id])
  return r.rows.map(s => ({
    id: s.uuid, shared_with: s.shared_with_id, permission: s.permission, full_name: s.display_name, username: s.employee_code,
    avatar: null, created_at: drfDateTime(s.created_at),
  }))
}
const note_shares = (id: string) => shares_of('notes_domain_noteshare', 'note_id', id)
const folder_shares = (id: string) => shares_of('notes_domain_foldershare', 'folder_id', id)

async function folder_row(uuid: string): Promise<FolderRow | undefined> {
  return (await db().query<FolderRow>('SELECT * FROM notes_domain_folder WHERE uuid = $1', [uuid])).rows[0]
}
async function note_row(uuid: string): Promise<NoteRow | undefined> {
  return (await db().query<NoteRow>('SELECT * FROM notes_domain_note WHERE uuid = $1', [uuid])).rows[0]
}

/** null = no access; otherwise 'owner' | 'edit' | 'view' (direct share wins over folder share, like work.mrecom). */
async function access(n: NoteRow, me: string): Promise<'owner' | 'edit' | 'view' | null> {
  if (n.owner_id === me) return 'owner'
  const d = (await db().query<{ permission: string }>('SELECT permission FROM notes_domain_noteshare WHERE note_id = $1 AND shared_with_id = $2', [n.uuid, me])).rows[0]
  const f = n.folder_id
    ? (await db().query<{ permission: string }>('SELECT permission FROM notes_domain_foldershare WHERE folder_id = $1 AND shared_with_id = $2', [n.folder_id, me])).rows[0]
    : undefined
  const p = d?.permission || f?.permission
  if (!p) return null
  return p === 'edit' ? 'edit' : 'view'
}

/** The share target: an active, non-admin employee other than the actor. */
async function share_target(v: unknown, me: string): Promise<{ uuid: string }> {
  const id = uuid_or_null(v, 'Người được chia sẻ')
  if (!id) throw bad('Thiếu user_id')
  if (id === me) throw bad('Không thể chia sẻ với chính mình')
  const r = await db().query<{ uuid: string }>(`SELECT e.uuid FROM people_domain_employee e WHERE e.uuid = $1 AND ${ACTIVE_SQL()}`, [id])
  if (!r.rows[0]) throw bad('Nhân sự không hợp lệ hoặc đã nghỉ')
  return r.rows[0]
}

// ---------------------------------------------------------------- people
async function people(ctx: Ctx) {
  await actor_of(ctx)
  const r = await db().query<any>(
    `SELECT e.uuid, e.display_name, e.employee_code, e.job_title FROM people_domain_employee e
     WHERE ${ACTIVE_SQL()} ORDER BY e.display_name, e.employee_code`)
  return r.rows.map(e => ({ id: e.uuid, user_id: e.uuid, full_name: e.display_name, username: e.employee_code, position: e.job_title, avatar: null }))
}

// ---------------------------------------------------------------- folders
async function folder_list(ctx: Ctx) {
  const me = (await actor_of(ctx)).uuid
  const own = (await db().query<FolderRow>('SELECT * FROM notes_domain_folder WHERE owner_id = $1 ORDER BY created_at, uuid', [me])).rows
  const shared = (await db().query<FolderRow & { my_permission: string }>(
    `SELECT f.*, s.permission AS my_permission FROM notes_domain_folder f JOIN notes_domain_foldershare s ON s.folder_id = f.uuid
     WHERE s.shared_with_id = $1 ORDER BY f.created_at, f.uuid`, [me])).rows
  const out: unknown[] = []
  for (const f of own) out.push(folder_out(f, { is_owner: 1, shares: await folder_shares(f.uuid) }))
  for (const f of shared) out.push(folder_out(f, { is_owner: 0, my_permission: f.my_permission }))
  return out
}

async function folder_create(ctx: Ctx) {
  const me = (await actor_of(ctx)).uuid
  const d = ctx.data ?? {}
  const name = typeof d.name === 'string' ? d.name.trim() : ''
  if (!name) throw bad('Tên thư mục không được để trống')
  if (name.length > 120) throw bad('Tên thư mục quá dài')
  const icon = text(d.icon, 16, 'Icon') || '📁'
  const t = now()
  const uuid = randomUUID()
  await db().query(
    `INSERT INTO notes_domain_folder (uuid, name, icon, color, category, owner_id, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$7)`,
    [uuid, name, icon, color(d.color, '#6366f1'), category(d.category, 'personal'), me, t])
  return folder_out((await folder_row(uuid))!, { is_owner: 1, shares: [] })
}

async function own_folder(ctx: Ctx, me: string): Promise<FolderRow> {
  const f = await folder_row(ctx.params.id)
  if (!f || f.owner_id !== me) throw notFound('Không tìm thấy')
  return f
}

async function folder_update(ctx: Ctx) {
  const me = (await actor_of(ctx)).uuid
  const f = await own_folder(ctx, me)
  const d = ctx.data ?? {}
  let name = f.name
  if (d.name !== undefined && d.name !== null) {
    name = typeof d.name === 'string' ? d.name.trim() : ''
    if (!name) throw bad('Tên thư mục không được để trống')
    if (name.length > 120) throw bad('Tên thư mục quá dài')
  }
  const icon = d.icon !== undefined && d.icon !== null ? (text(d.icon, 16, 'Icon') || f.icon) : f.icon
  await db().query('UPDATE notes_domain_folder SET name=$2, icon=$3, color=$4, category=$5, updated_at=$6 WHERE uuid=$1',
    [f.uuid, name, icon, color(d.color, f.color), category(d.category, f.category), now()])
  return folder_out((await folder_row(f.uuid))!, { is_owner: 1, shares: await folder_shares(f.uuid) })
}

async function folder_delete(ctx: Ctx) {
  const me = (await actor_of(ctx)).uuid
  const f = await own_folder(ctx, me)
  await db().query('DELETE FROM notes_domain_folder WHERE uuid = $1', [f.uuid])
  return { message: 'Đã xóa' }
}

async function folder_share(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const f = await folder_row(ctx.params.id)
  if (!f) throw notFound('Không tìm thấy')
  if (f.owner_id !== actor.uuid) throw denied()
  const d = ctx.data ?? {}
  const target = await share_target(d.user_id, actor.uuid)
  await db().query(
    `INSERT INTO notes_domain_foldershare (uuid, folder_id, shared_with_id, permission, created_at) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (folder_id, shared_with_id) DO UPDATE SET permission = excluded.permission`,
    [randomUUID(), f.uuid, target.uuid, permission(d.permission), now()])
  await notify({
    recipient: target as Employee, kind: 'document', title: '📁 Thư mục ghi chú được chia sẻ',
    body: `${name_of(actor)} đã chia sẻ thư mục "${f.name}" với bạn`, target_type: NOTIFY_FOLDER, target_uuid: f.uuid,
  })
  return { ok: true, shares: await folder_shares(f.uuid) }
}

async function folder_unshare(ctx: Ctx) {
  const me = (await actor_of(ctx)).uuid
  const f = await folder_row(ctx.params.id)
  if (!f) throw notFound('Không tìm thấy')
  if (f.owner_id !== me) throw denied()
  await db().query('DELETE FROM notes_domain_foldershare WHERE folder_id = $1 AND shared_with_id = $2', [f.uuid, ctx.params.user_id])
  return { ok: true, shares: await folder_shares(f.uuid) }
}

// ---------------------------------------------------------------- notes
async function note_list(ctx: Ctx) {
  const me = (await actor_of(ctx)).uuid
  const arc = ctx.query.archived === '1'
  if (ctx.query.filter === 'shared') {
    const direct = (await db().query<NoteRow & { my_permission: string }>(
      `SELECT n.*, s.permission AS my_permission FROM notes_domain_note n JOIN notes_domain_noteshare s ON s.note_id = n.uuid
       WHERE s.shared_with_id = $1 AND n.is_archived = $2 ORDER BY n.updated_at DESC, n.uuid`, [me, arc])).rows
    const via = (await db().query<NoteRow & { my_permission: string }>(
      `SELECT n.*, s.permission AS my_permission FROM notes_domain_note n JOIN notes_domain_foldershare s ON s.folder_id = n.folder_id
       WHERE s.shared_with_id = $1 AND n.owner_id <> $1 AND n.is_archived = $2
         AND NOT EXISTS (SELECT 1 FROM notes_domain_noteshare x WHERE x.note_id = n.uuid AND x.shared_with_id = $1)
       ORDER BY n.updated_at DESC, n.uuid`, [me, arc])).rows
    return [...direct, ...via].map(n => note_out(n, { is_owner: 0, my_permission: n.my_permission }))
  }
  const params: unknown[] = [me, arc]
  let where = 'owner_id = $1 AND is_archived = $2'
  if (ctx.query.folder_id) {
    const fid = uuid_or_null(ctx.query.folder_id, 'Thư mục')
    params.push(fid)
    where += ` AND folder_id = $${params.length}`
  }
  const r = await db().query<NoteRow>(`SELECT * FROM notes_domain_note WHERE ${where} ORDER BY is_pinned DESC, updated_at DESC, uuid`, params)
  return r.rows.map(n => note_out(n, { is_owner: 1 }))
}

async function load_note(ctx: Ctx): Promise<NoteRow> {
  const n = await note_row(ctx.params.id)
  if (!n) throw notFound('Không tìm thấy')
  return n
}

async function note_retrieve(ctx: Ctx) {
  const me = (await actor_of(ctx)).uuid
  const n = await load_note(ctx)
  const a = await access(n, me)
  if (!a) throw denied()
  return note_out(n, { is_owner: a === 'owner' ? 1 : 0, my_permission: a === 'owner' ? undefined : a, shares: await note_shares(n.uuid) })
}

/** A note may only sit in a folder its owner owns; when creating, also in a folder shared with the creator with "edit". */
async function check_folder(folder_id: string | null, owner: string, creating: boolean): Promise<string | null> {
  if (!folder_id) return null
  const f = await folder_row(folder_id)
  if (f && f.owner_id === owner) return f.uuid
  if (f && creating) {
    const s = (await db().query<{ permission: string }>('SELECT permission FROM notes_domain_foldershare WHERE folder_id = $1 AND shared_with_id = $2', [f.uuid, owner])).rows[0]
    if (s?.permission === 'edit') return f.uuid
  }
  throw bad('Thư mục không hợp lệ')
}

async function note_create(ctx: Ctx) {
  const me = (await actor_of(ctx)).uuid
  const d = ctx.data ?? {}
  const folder_id = await check_folder(uuid_or_null(d.folder_id, 'Thư mục'), me, true)
  const t = now()
  const uuid = randomUUID()
  await db().query(
    `INSERT INTO notes_domain_note (uuid, title, content, color, is_pinned, is_archived, folder_id, owner_id, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,false,$6,$7,$8,$8)`,
    [uuid, text(d.title, 300, 'Tiêu đề').trim(), sanitize(text(d.content, MAX_CONTENT, 'Nội dung')), color(d.color, '#ffffff'), flag(d.is_pinned), folder_id, me, t])
  return note_out((await note_row(uuid))!, { is_owner: 1, shares: [] })
}

async function note_update(ctx: Ctx) {
  const me = (await actor_of(ctx)).uuid
  const n = await load_note(ctx)
  const a = await access(n, me)
  if (!a) throw denied()
  if (a === 'view') throw denied('Không có quyền chỉnh sửa')
  const d = ctx.data ?? {}
  let folder_id = n.folder_id
  if (d.folder_id !== undefined) {
    const want = uuid_or_null(d.folder_id, 'Thư mục')
    folder_id = want === n.folder_id ? n.folder_id : await check_folder(want, n.owner_id, false)
  }
  await db().query(
    `UPDATE notes_domain_note SET title=$2, content=$3, color=$4, is_pinned=$5, is_archived=$6, folder_id=$7, updated_at=$8 WHERE uuid=$1`,
    [n.uuid,
      d.title !== undefined && d.title !== null ? text(d.title, 300, 'Tiêu đề') : n.title,
      d.content !== undefined && d.content !== null ? sanitize(text(d.content, MAX_CONTENT, 'Nội dung')) : n.content,
      d.color !== undefined && d.color !== null ? color(d.color, n.color) : n.color,
      d.is_pinned !== undefined ? flag(d.is_pinned) : n.is_pinned,
      d.is_archived !== undefined ? flag(d.is_archived) : n.is_archived,
      folder_id, now()])
  return note_out((await note_row(n.uuid))!, { is_owner: a === 'owner' ? 1 : 0, shares: await note_shares(n.uuid) })
}

async function note_delete(ctx: Ctx) {
  const me = (await actor_of(ctx)).uuid
  const n = await load_note(ctx)
  if (n.owner_id !== me) throw notFound('Không tìm thấy')
  await db().query('DELETE FROM notes_domain_note WHERE uuid = $1', [n.uuid])
  return { message: 'Đã xóa' }
}

async function note_share(ctx: Ctx) {
  const actor = await actor_of(ctx)
  const n = await load_note(ctx)
  if (n.owner_id !== actor.uuid) throw denied()
  const d = ctx.data ?? {}
  const target = await share_target(d.user_id, actor.uuid)
  await atomic(async () => {
    await db().query(
      `INSERT INTO notes_domain_noteshare (uuid, note_id, shared_with_id, permission, created_at) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (note_id, shared_with_id) DO UPDATE SET permission = excluded.permission`,
      [randomUUID(), n.uuid, target.uuid, permission(d.permission), now()])
    await notify({
      recipient: target as Employee, kind: 'document', title: '📝 Ghi chú được chia sẻ',
      body: `${name_of(actor)} đã chia sẻ ghi chú "${n.title.trim() || 'Ghi chú không có tiêu đề'}" với bạn`,
      target_type: NOTIFY_NOTE, target_uuid: n.uuid,
    })
  })
  return { ok: true, shares: await note_shares(n.uuid) }
}

async function note_unshare(ctx: Ctx) {
  const me = (await actor_of(ctx)).uuid
  const n = await load_note(ctx)
  if (n.owner_id !== me) throw denied()
  await db().query('DELETE FROM notes_domain_noteshare WHERE note_id = $1 AND shared_with_id = $2', [n.uuid, ctx.params.user_id])
  return { ok: true, shares: await note_shares(n.uuid) }
}

// ---------------------------------------------------------------- routes
export const PeopleView = defineView({ get: people })
export const FolderListView = defineView({ get: folder_list, post: folder_create })
export const FolderDetailView = defineView({ put: folder_update, delete: folder_delete })
export const FolderShareView = defineView({ post: folder_share })
export const FolderShareDetailView = defineView({ delete: folder_unshare })
export const NoteListView = defineView({ get: note_list, post: note_create })
export const NoteDetailView = defineView({ get: note_retrieve, put: note_update, delete: note_delete })
export const NoteShareView = defineView({ post: note_share })
export const NoteShareDetailView = defineView({ delete: note_unshare })

export const views: [string, ViewDef][] = [
  ['people/', PeopleView],
  ['folders/', FolderListView],
  ['folders/<uuid:id>/', FolderDetailView],
  ['folders/<uuid:id>/share/', FolderShareView],
  ['folders/<uuid:id>/share/<uuid:user_id>/', FolderShareDetailView],
  ['', NoteListView],
  ['<uuid:id>/', NoteDetailView],
  ['<uuid:id>/share/', NoteShareView],
  ['<uuid:id>/share/<uuid:user_id>/', NoteShareDetailView],
]
