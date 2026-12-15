// ADR-0152: "Tài liệu" copied from work.mrecom.vn (routes/documents.js, routes/doc-folders.js), mounted at /api/v1/docs/.
// Users are ERP employees (uuid); work's departments are ERP Teams. Deliberate differences (fail-closed, ADR-0152):
// - only active, non-admin employees and active Teams can be shared with (never yourself);
// - a folder share or a Team share of a folder also opens the documents inside it (work only listed the folder);
// - categories are edited, shared and deleted only by their creator or CEO/HR (work let anyone edit or delete);
// - a document can only be put in its owner's own folders; bulk actions act on the actor's own documents only;
// - rich text is cleaned of scripts/handlers on save; a Google Sheet document only stores a docs.google.com link;
// - no public link for people outside the company and no image upload endpoint (images stay inside the HTML, like Ghi chú).
import { randomUUID } from 'node:crypto'
import { type Ctx, type ViewDef, apiError, atomic, currentDb, defineView, drfDateTime, notFound, now, permissionDenied } from '@mrerp/core'
import { notify } from '../dashboard_domain/services.js'
import { get_actor_employee, not_admin_sql } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { sanitize } from '../notes_domain/views.js'

export const PREFIX = '/api/v1/docs/'
export const MAX_CONTENT = 15 * 1024 * 1024
export const HR_CAPABILITY = 'people_domain.view_hr_detail'
export const COMPANY_NOTIFY_GAP_MS = 10 * 60 * 1000

const db = () => currentDb()
const bad = (message: string) => apiError(400, message, 'validation_error')
const denied = (message = 'Không có quyền') => permissionDenied(message)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEX_RE = /^#[0-9a-f]{6}$/i
const SHEET_RE = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)/

const ACTIVE_SQL = (a = 'e') => `${a}.employment_status IN ('probation', 'official') AND ${not_admin_sql(a)}`

interface Actor { emp: Employee; me: string; team: string | null; admin: boolean }

async function actor_of(ctx: Ctx): Promise<Actor> {
  const emp = await get_actor_employee(ctx.user)
  const admin = emp.rank === 'ceo' || !!(ctx.user as any).is_superuser || ctx.user.hasPerm(HR_CAPABILITY)
  return { emp, me: emp.uuid, team: emp.team_id ?? null, admin }
}
const name_of = (e: Employee) => e.display_name || e.employee_code

// ---------------------------------------------------------------- input helpers
function text(v: unknown, max: number, label: string): string {
  if (v === undefined || v === null) return ''
  if (typeof v !== 'string') throw bad(`${label} không hợp lệ`)
  if (v.length > max) throw bad(`${label} quá dài`)
  return v
}
function required_name(v: unknown, max: number, label: string): string {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s) throw bad(`${label} không được để trống`)
  if (s.length > max) throw bad(`${label} quá dài`)
  return s
}
function color(v: unknown, fallback: string): string {
  if (v === undefined || v === null || v === '') return fallback
  if (typeof v !== 'string' || !HEX_RE.test(v)) throw bad('Màu không hợp lệ')
  return v.toLowerCase()
}
function permission(v: unknown): 'view' | 'edit' {
  if (v === undefined || v === null || v === '') return 'view'
  if (v !== 'view' && v !== 'edit') throw bad('Quyền không hợp lệ')
  return v
}
function visibility(v: unknown): 'private' | 'shared' | 'public' {
  if (v !== 'private' && v !== 'shared' && v !== 'public') throw bad('Quyền truy cập không hợp lệ')
  return v
}
function doc_type(v: unknown): 'richtext' | 'gsheet' {
  return v === 'gsheet' ? 'gsheet' : 'richtext'
}
function uuid_or_null(v: unknown, label: string): string | null {
  if (v === undefined || v === null || v === '') return null
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw bad(`${label} không hợp lệ`)
  return v.toLowerCase()
}

/** Google Sheet document content: {"sheetId","url","history":[{url,sheetId,changedAt}]} with docs.google.com links only. */
export function clean_gsheet(raw: unknown): string {
  let parsed: any = {}
  if (typeof raw === 'string' && raw.trim()) {
    try { parsed = JSON.parse(raw) } catch { throw bad('Nội dung Google Sheet không hợp lệ') }
  }
  const one = (u: unknown) => {
    if (typeof u !== 'string' || !u) return null
    const m = u.trim().match(SHEET_RE)
    if (!m) throw bad('URL không hợp lệ. Dán URL có dạng https://docs.google.com/spreadsheets/d/...')
    return { url: u.trim().slice(0, 1000), sheetId: m[1] }
  }
  const cur = one(parsed?.url)
  const history = (Array.isArray(parsed?.history) ? parsed.history : []).slice(-50).flatMap((h: any) => {
    const x = one(h?.url)
    return x ? [{ ...x, changedAt: typeof h.changedAt === 'string' ? h.changedAt.slice(0, 40) : null }] : []
  })
  return JSON.stringify({ sheetId: cur?.sheetId ?? null, url: cur?.url ?? null, history })
}
function clean_content(type: 'richtext' | 'gsheet', raw: unknown): string {
  return type === 'gsheet' ? clean_gsheet(raw) : sanitize(text(raw, MAX_CONTENT, 'Nội dung'))
}

// ---------------------------------------------------------------- access
/**
 * SQL for "the actor reaches document d", with $me and $team as the given placeholders: owner, company-public,
 * a direct share, a Team share, or the folder (shared with the actor or the actor's Team, or public).
 */
function reach_sql(me: string, team: string): string {
  return `(d.owner_id = ${me} OR d.visibility = 'public'
    OR EXISTS (SELECT 1 FROM docs_domain_documentshare s WHERE s.document_id = d.uuid AND s.shared_with_id = ${me})
    OR EXISTS (SELECT 1 FROM docs_domain_documentteamshare t WHERE t.document_id = d.uuid AND t.team_id = ${team})
    OR (d.folder_id IS NOT NULL AND (
      EXISTS (SELECT 1 FROM docs_domain_folder f WHERE f.uuid = d.folder_id AND f.visibility = 'public')
      OR EXISTS (SELECT 1 FROM docs_domain_foldershare s WHERE s.folder_id = d.folder_id AND s.shared_with_id = ${me})
      OR EXISTS (SELECT 1 FROM docs_domain_folderteamshare t WHERE t.folder_id = d.folder_id AND t.team_id = ${team}))))`
}
/** 'owner' | 'edit' | 'view' for the actor on document d (only meaningful when reach_sql holds). */
function perm_sql(me: string): string {
  return `CASE WHEN d.owner_id = ${me} THEN 'owner'
    WHEN EXISTS (SELECT 1 FROM docs_domain_documentshare s WHERE s.document_id = d.uuid AND s.shared_with_id = ${me} AND s.permission = 'edit')
      OR EXISTS (SELECT 1 FROM docs_domain_foldershare s WHERE s.folder_id = d.folder_id AND s.shared_with_id = ${me} AND s.permission = 'edit')
    THEN 'edit' ELSE 'view' END`
}
function folder_reach_sql(me: string, team: string): string {
  return `(f.owner_id = ${me} OR f.visibility = 'public'
    OR EXISTS (SELECT 1 FROM docs_domain_foldershare s WHERE s.folder_id = f.uuid AND s.shared_with_id = ${me})
    OR EXISTS (SELECT 1 FROM docs_domain_folderteamshare t WHERE t.folder_id = f.uuid AND t.team_id = ${team}))`
}
function category_reach_sql(me: string, team: string): string {
  return `(c.owner_id = ${me}
    OR (NOT EXISTS (SELECT 1 FROM docs_domain_categoryshare s WHERE s.category_id = c.uuid)
        AND NOT EXISTS (SELECT 1 FROM docs_domain_categoryteamshare t WHERE t.category_id = c.uuid))
    OR EXISTS (SELECT 1 FROM docs_domain_categoryshare s WHERE s.category_id = c.uuid AND s.shared_with_id = ${me})
    OR EXISTS (SELECT 1 FROM docs_domain_categoryteamshare t WHERE t.category_id = c.uuid AND t.team_id = ${team}))`
}

/** The share target: an active, non-admin employee other than the actor. */
async function person_target(v: unknown, me: string): Promise<{ uuid: string }> {
  const id = uuid_or_null(v, 'Người được chia sẻ')
  if (!id) throw bad('Thiếu user_id')
  if (id === me) throw bad('Không thể chia sẻ với chính mình')
  const r = await db().query<{ uuid: string }>(`SELECT e.uuid FROM people_domain_employee e WHERE e.uuid = $1 AND ${ACTIVE_SQL()}`, [id])
  if (!r.rows[0]) throw bad('Nhân sự không hợp lệ hoặc đã nghỉ')
  return r.rows[0]
}
async function team_target(v: unknown): Promise<{ uuid: string; name: string }> {
  const id = uuid_or_null(v, 'Team')
  if (!id) throw bad('Thiếu team_id')
  const r = await db().query<{ uuid: string; name: string }>('SELECT uuid, name FROM people_domain_team WHERE uuid = $1 AND is_active', [id])
  if (!r.rows[0]) throw notFound('Không tìm thấy Team')
  return r.rows[0]
}

// ---------------------------------------------------------------- people and teams
async function people(ctx: Ctx) {
  await actor_of(ctx)
  const r = await db().query<any>(
    `SELECT e.uuid, e.display_name, e.employee_code, e.job_title, t.name AS team_name FROM people_domain_employee e
     LEFT JOIN people_domain_team t ON t.uuid = e.team_id WHERE ${ACTIVE_SQL()} ORDER BY e.display_name, e.employee_code`)
  return r.rows.map(e => ({ id: e.uuid, full_name: e.display_name, username: e.employee_code, position: e.job_title, team_name: e.team_name }))
}
async function teams(ctx: Ctx) {
  await actor_of(ctx)
  const r = await db().query<any>('SELECT uuid, name FROM people_domain_team WHERE is_active ORDER BY name')
  return r.rows.map(t => ({ id: t.uuid, name: t.name }))
}

async function person_shares(table: string, col: string, id: string) {
  const r = await db().query<any>(
    `SELECT s.shared_with_id, ${table === 'docs_domain_categoryshare' ? "'view'" : 's.permission'} AS permission, e.display_name, e.employee_code FROM ${table} s
     JOIN people_domain_employee e ON e.uuid = s.shared_with_id WHERE s.${col} = $1 ORDER BY s.created_at, e.display_name`, [id])
  return r.rows.map(s => ({ shared_with: s.shared_with_id, permission: s.permission ?? 'view', full_name: s.display_name, username: s.employee_code }))
}
async function team_shares(table: string, col: string, id: string) {
  const r = await db().query<any>(
    `SELECT s.team_id, t.name FROM ${table} s JOIN people_domain_team t ON t.uuid = s.team_id WHERE s.${col} = $1 ORDER BY s.created_at, t.name`, [id])
  return r.rows.map(s => ({ team_id: s.team_id, team_name: s.name }))
}

// ---------------------------------------------------------------- categories
interface CategoryRow { uuid: string; name: string; icon: string; color: string; owner_id: string; created_at: string }
const category_out = (c: CategoryRow, extra: Record<string, unknown> = {}) => ({
  id: c.uuid, name: c.name, icon: c.icon, color: c.color, created_by: c.owner_id, created_at: drfDateTime(c.created_at), ...extra,
})

async function category_list(ctx: Ctx) {
  const a = await actor_of(ctx)
  const where = a.admin ? 'TRUE' : category_reach_sql('$1', '$2')
  const r = await db().query<CategoryRow & { doc_count: string; is_restricted: boolean }>(
    `SELECT c.*,
       (SELECT count(*) FROM docs_domain_document d WHERE d.category_id = c.uuid AND NOT d.is_archived AND ${reach_sql('$1', '$2')}) AS doc_count,
       (EXISTS (SELECT 1 FROM docs_domain_categoryshare s WHERE s.category_id = c.uuid)
        OR EXISTS (SELECT 1 FROM docs_domain_categoryteamshare t WHERE t.category_id = c.uuid)) AS is_restricted
     FROM docs_domain_category c WHERE ${where} ORDER BY c.name, c.uuid`, [a.me, a.team])
  return r.rows.map(c => category_out(c, {
    doc_count: Number(c.doc_count), is_restricted: c.is_restricted ? 1 : 0, is_owner: c.owner_id === a.me ? 1 : 0,
    can_manage: c.owner_id === a.me || a.admin ? 1 : 0,
  }))
}

async function category_row(id: string): Promise<CategoryRow> {
  const c = (await db().query<CategoryRow>('SELECT * FROM docs_domain_category WHERE uuid = $1', [id])).rows[0]
  if (!c) throw notFound('Không tìm thấy danh mục')
  return c
}
async function managed_category(ctx: Ctx, a: Actor): Promise<CategoryRow> {
  const c = await category_row(ctx.params.id)
  if (c.owner_id !== a.me && !a.admin) throw denied()
  return c
}
async function category_detail(c: CategoryRow, a: Actor) {
  return category_out(c, {
    is_owner: c.owner_id === a.me ? 1 : 0, can_manage: c.owner_id === a.me || a.admin ? 1 : 0,
    shares: await person_shares('docs_domain_categoryshare', 'category_id', c.uuid),
    team_shares: await team_shares('docs_domain_categoryteamshare', 'category_id', c.uuid),
  })
}

async function category_retrieve(ctx: Ctx) {
  const a = await actor_of(ctx)
  return category_detail(await managed_category(ctx, a), a)
}
async function category_create(ctx: Ctx) {
  const a = await actor_of(ctx)
  const d = ctx.data ?? {}
  const uuid = randomUUID()
  await db().query('INSERT INTO docs_domain_category (uuid, name, icon, color, owner_id, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
    [uuid, required_name(d.name, 120, 'Tên danh mục'), text(d.icon, 40, 'Icon') || '📁', color(d.color, '#3b82f6'), a.me, now()])
  return category_detail(await category_row(uuid), a)
}
async function category_update(ctx: Ctx) {
  const a = await actor_of(ctx)
  const c = await managed_category(ctx, a)
  const d = ctx.data ?? {}
  await db().query('UPDATE docs_domain_category SET name=$2, icon=$3, color=$4 WHERE uuid=$1', [c.uuid,
    d.name !== undefined && d.name !== null ? required_name(d.name, 120, 'Tên danh mục') : c.name,
    d.icon !== undefined && d.icon !== null ? (text(d.icon, 40, 'Icon') || c.icon) : c.icon,
    color(d.color, c.color)])
  return category_detail(await category_row(c.uuid), a)
}
async function category_delete(ctx: Ctx) {
  const a = await actor_of(ctx)
  const c = await managed_category(ctx, a)
  await db().query('DELETE FROM docs_domain_category WHERE uuid = $1', [c.uuid])
  return { ok: true }
}
async function category_share(ctx: Ctx) {
  const a = await actor_of(ctx)
  const c = await managed_category(ctx, a)
  const t = await person_target(ctx.data?.user_id, a.me)
  await db().query(`INSERT INTO docs_domain_categoryshare (category_id, shared_with_id, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [c.uuid, t.uuid, now()])
  return category_detail(c, a)
}
async function category_unshare(ctx: Ctx) {
  const a = await actor_of(ctx)
  const c = await managed_category(ctx, a)
  await db().query('DELETE FROM docs_domain_categoryshare WHERE category_id = $1 AND shared_with_id = $2', [c.uuid, ctx.params.user_id])
  return category_detail(c, a)
}
async function category_share_team(ctx: Ctx) {
  const a = await actor_of(ctx)
  const c = await managed_category(ctx, a)
  const t = await team_target(ctx.data?.team_id)
  await db().query(`INSERT INTO docs_domain_categoryteamshare (category_id, team_id, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [c.uuid, t.uuid, now()])
  return category_detail(c, a)
}
async function category_unshare_team(ctx: Ctx) {
  const a = await actor_of(ctx)
  const c = await managed_category(ctx, a)
  await db().query('DELETE FROM docs_domain_categoryteamshare WHERE category_id = $1 AND team_id = $2', [c.uuid, ctx.params.team_id])
  return category_detail(c, a)
}

// ---------------------------------------------------------------- folders
interface FolderRow { uuid: string; name: string; visibility: string; owner_id: string; created_at: string; updated_at: string }
async function folder_row(id: string): Promise<FolderRow | undefined> {
  return (await db().query<FolderRow>('SELECT * FROM docs_domain_folder WHERE uuid = $1', [id])).rows[0]
}
async function own_folder(ctx: Ctx, a: Actor): Promise<FolderRow> {
  const f = await folder_row(ctx.params.id)
  if (!f) throw notFound('Không tìm thấy thư mục')
  if (f.owner_id !== a.me) throw denied()
  return f
}
/** After a share is removed: back to private when nothing is shared any more (work's rule). */
async function settle_folder(id: string) {
  await db().query(`UPDATE docs_domain_folder f SET visibility = 'private', updated_at = $2 WHERE f.uuid = $1 AND f.visibility = 'shared'
    AND NOT EXISTS (SELECT 1 FROM docs_domain_foldershare s WHERE s.folder_id = f.uuid)
    AND NOT EXISTS (SELECT 1 FROM docs_domain_folderteamshare t WHERE t.folder_id = f.uuid)`, [id, now()])
}
async function folder_detail(id: string, a: Actor) {
  const r = await db().query<FolderRow & { author_name: string; my_permission: string | null }>(
    `SELECT f.*, e.display_name AS author_name, s.permission AS my_permission FROM docs_domain_folder f
     JOIN people_domain_employee e ON e.uuid = f.owner_id
     LEFT JOIN docs_domain_foldershare s ON s.folder_id = f.uuid AND s.shared_with_id = $2
     WHERE f.uuid = $1 AND ${folder_reach_sql('$2', '$3')}`, [id, a.me, a.team])
  const f = r.rows[0]
  if (!f) throw notFound('Không tìm thấy thư mục')
  const owner = f.owner_id === a.me
  return {
    id: f.uuid, name: f.name, visibility: f.visibility, created_by: f.owner_id, author_name: f.author_name,
    is_owner: owner ? 1 : 0, share_permission: owner ? null : (f.my_permission ?? 'view'),
    created_at: drfDateTime(f.created_at), updated_at: drfDateTime(f.updated_at),
    ...(owner ? {
      shares: await person_shares('docs_domain_foldershare', 'folder_id', f.uuid),
      team_shares: await team_shares('docs_domain_folderteamshare', 'folder_id', f.uuid),
    } : {}),
  }
}

async function folder_list(ctx: Ctx) {
  const a = await actor_of(ctx)
  const r = await db().query<FolderRow & { author_name: string; my_permission: string | null; doc_count: string }>(
    `SELECT f.*, e.display_name AS author_name, s.permission AS my_permission,
       (SELECT count(*) FROM docs_domain_document d WHERE d.folder_id = f.uuid AND NOT d.is_archived) AS doc_count
     FROM docs_domain_folder f JOIN people_domain_employee e ON e.uuid = f.owner_id
     LEFT JOIN docs_domain_foldershare s ON s.folder_id = f.uuid AND s.shared_with_id = $1
     WHERE ${folder_reach_sql('$1', '$2')} ORDER BY f.name, f.uuid`, [a.me, a.team])
  return r.rows.map(f => ({
    id: f.uuid, name: f.name, visibility: f.visibility, created_by: f.owner_id, author_name: f.author_name,
    is_owner: f.owner_id === a.me ? 1 : 0, share_permission: f.owner_id === a.me ? null : (f.my_permission ?? 'view'),
    doc_count: Number(f.doc_count), created_at: drfDateTime(f.created_at), updated_at: drfDateTime(f.updated_at),
  }))
}
async function folder_create(ctx: Ctx) {
  const a = await actor_of(ctx)
  const uuid = randomUUID()
  const t = now()
  await db().query(`INSERT INTO docs_domain_folder (uuid, name, visibility, owner_id, created_at, updated_at) VALUES ($1,$2,'private',$3,$4,$4)`,
    [uuid, required_name(ctx.data?.name, 160, 'Tên thư mục'), a.me, t])
  return folder_detail(uuid, a)
}
async function folder_retrieve(ctx: Ctx) {
  const a = await actor_of(ctx)
  return folder_detail(ctx.params.id, a)
}
async function folder_update(ctx: Ctx) {
  const a = await actor_of(ctx)
  const f = await own_folder(ctx, a)
  const d = ctx.data ?? {}
  const vis = d.visibility !== undefined && d.visibility !== null ? visibility(d.visibility) : f.visibility
  await db().query('UPDATE docs_domain_folder SET name=$2, visibility=$3, updated_at=$4 WHERE uuid=$1', [f.uuid,
    d.name !== undefined && d.name !== null ? required_name(d.name, 160, 'Tên thư mục') : f.name, vis, now()])
  return folder_detail(f.uuid, a)
}
async function folder_delete(ctx: Ctx) {
  const a = await actor_of(ctx)
  const f = await own_folder(ctx, a)
  // Documents stay, outside any folder (ON DELETE SET NULL), as in work.mrecom.
  await db().query('DELETE FROM docs_domain_folder WHERE uuid = $1', [f.uuid])
  return { ok: true }
}
async function folder_share(ctx: Ctx) {
  const a = await actor_of(ctx)
  const f = await own_folder(ctx, a)
  const t = await person_target(ctx.data?.user_id, a.me)
  await atomic(async () => {
    await db().query(`INSERT INTO docs_domain_foldershare (folder_id, shared_with_id, permission, created_at) VALUES ($1,$2,$3,$4)
      ON CONFLICT (folder_id, shared_with_id) DO UPDATE SET permission = excluded.permission`, [f.uuid, t.uuid, permission(ctx.data?.permission), now()])
    await db().query(`UPDATE docs_domain_folder SET visibility = 'shared', updated_at = $2 WHERE uuid = $1 AND visibility = 'private'`, [f.uuid, now()])
    await notify({
      recipient: t as Employee, kind: 'document', title: '📁 Thư mục tài liệu được chia sẻ',
      body: `${name_of(a.emp)} đã chia sẻ thư mục "${f.name}" với bạn`, target_type: 'doc_folder', target_uuid: f.uuid,
    })
  })
  return folder_detail(f.uuid, a)
}
async function folder_unshare(ctx: Ctx) {
  const a = await actor_of(ctx)
  const f = await own_folder(ctx, a)
  await db().query('DELETE FROM docs_domain_foldershare WHERE folder_id = $1 AND shared_with_id = $2', [f.uuid, ctx.params.user_id])
  await settle_folder(f.uuid)
  return folder_detail(f.uuid, a)
}
async function folder_share_team(ctx: Ctx) {
  const a = await actor_of(ctx)
  const f = await own_folder(ctx, a)
  const t = await team_target(ctx.data?.team_id)
  await db().query(`INSERT INTO docs_domain_folderteamshare (folder_id, team_id, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [f.uuid, t.uuid, now()])
  await db().query(`UPDATE docs_domain_folder SET visibility = 'shared', updated_at = $2 WHERE uuid = $1 AND visibility = 'private'`, [f.uuid, now()])
  return folder_detail(f.uuid, a)
}
async function folder_unshare_team(ctx: Ctx) {
  const a = await actor_of(ctx)
  const f = await own_folder(ctx, a)
  await db().query('DELETE FROM docs_domain_folderteamshare WHERE folder_id = $1 AND team_id = $2', [f.uuid, ctx.params.team_id])
  await settle_folder(f.uuid)
  return folder_detail(f.uuid, a)
}

// ---------------------------------------------------------------- documents
interface DocRow {
  uuid: string; title: string; content: string; doc_type: string; visibility: string; is_archived: boolean
  category_id: string | null; folder_id: string | null; owner_id: string; company_notified_at: string | null
  created_at: string; updated_at: string
}
const DOC_SELECT = (perm: string) => `SELECT d.*, c.name AS category_name, c.icon AS category_icon, c.color AS category_color,
  fo.name AS folder_name, e.display_name AS author_name, ${perm} AS my_permission
  FROM docs_domain_document d
  JOIN people_domain_employee e ON e.uuid = d.owner_id
  LEFT JOIN docs_domain_category c ON c.uuid = d.category_id
  LEFT JOIN docs_domain_folder fo ON fo.uuid = d.folder_id`

function doc_out(d: any, o: { full?: boolean } = {}) {
  const owner = d.my_permission === 'owner'
  return {
    id: d.uuid, title: d.title, doc_type: d.doc_type, visibility: d.visibility, is_archived: d.is_archived ? 1 : 0,
    category_id: d.category_id, category_name: d.category_name ?? null, category_icon: d.category_icon ?? null, category_color: d.category_color ?? null,
    folder_id: d.folder_id, folder_name: d.folder_name ?? null, created_by: d.owner_id, author_name: d.author_name,
    is_owner: owner ? 1 : 0, share_permission: owner ? null : d.my_permission,
    created_at: drfDateTime(d.created_at), updated_at: drfDateTime(d.updated_at),
    // The list carries a plain-text preview instead of the whole HTML.
    ...(o.full ? { content: d.content } : { preview: preview(d.doc_type, d.content) }),
  }
}
function preview(type: string, content: string): string {
  if (type === 'gsheet') {
    try { const m = JSON.parse(content || '{}'); return m.url ? String(m.url).replace(/^https?:\/\//, '') : '' } catch { return '' }
  }
  return (content || '').slice(0, 4000).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)
}

async function doc_full(id: string, a: Actor) {
  const r = await db().query<any>(`${DOC_SELECT(perm_sql('$2'))} WHERE d.uuid = $1 AND ${reach_sql('$2', '$3')}`, [id, a.me, a.team])
  const d = r.rows[0]
  if (!d) throw notFound('Không tìm thấy tài liệu')
  const out: Record<string, unknown> = doc_out(d, { full: true })
  if (d.owner_id === a.me) {
    out.shares = await person_shares('docs_domain_documentshare', 'document_id', d.uuid)
    out.team_shares = await team_shares('docs_domain_documentteamshare', 'document_id', d.uuid)
  }
  return out
}
async function doc_row(id: string): Promise<DocRow> {
  const d = (await db().query<DocRow>('SELECT * FROM docs_domain_document WHERE uuid = $1', [id])).rows[0]
  if (!d) throw notFound('Không tìm thấy tài liệu')
  return d
}
async function own_doc(ctx: Ctx, a: Actor): Promise<DocRow> {
  const d = await doc_row(ctx.params.id)
  if (d.owner_id !== a.me) throw denied()
  return d
}

/** Tells every active employee (except the actor) once per 10 minutes that a document is now company-public. */
async function notify_company(doc_id: string, title: string, a: Actor) {
  const d = (await db().query<{ company_notified_at: string | null; is_archived: boolean }>(
    'SELECT company_notified_at, is_archived FROM docs_domain_document WHERE uuid = $1', [doc_id])).rows[0]
  if (!d || d.is_archived) return
  if (d.company_notified_at && Date.now() - new Date(d.company_notified_at).getTime() < COMPANY_NOTIFY_GAP_MS) return
  const people = (await db().query<Employee>(`SELECT e.* FROM people_domain_employee e WHERE ${ACTIVE_SQL()} AND e.uuid <> $1`, [a.me])).rows
  for (const p of people) {
    await notify({
      recipient: p, kind: 'document', title: '📄 Tài liệu mới chia sẻ toàn công ty',
      body: `${name_of(a.emp)} đã chia sẻ "${title || 'Tài liệu'}" cho toàn công ty`, target_type: 'doc', target_uuid: doc_id,
    })
  }
  await db().query('UPDATE docs_domain_document SET company_notified_at = $2 WHERE uuid = $1', [doc_id, now()])
}

async function settle_doc(id: string) {
  await db().query(`UPDATE docs_domain_document d SET visibility = 'private', updated_at = $2 WHERE d.uuid = $1 AND d.visibility = 'shared'
    AND NOT EXISTS (SELECT 1 FROM docs_domain_documentshare s WHERE s.document_id = d.uuid)
    AND NOT EXISTS (SELECT 1 FROM docs_domain_documentteamshare t WHERE t.document_id = d.uuid)`, [id, now()])
}

/** A document may only be put in a folder its owner owns. */
async function check_folder(v: unknown, owner: string): Promise<string | null> {
  const id = uuid_or_null(v, 'Thư mục')
  if (!id) return null
  const f = await folder_row(id)
  if (!f || f.owner_id !== owner) throw bad('Thư mục không hợp lệ')
  return f.uuid
}
/** A document's category must be one its owner can see (or any for CEO/HR). */
async function check_category(v: unknown, a: Actor): Promise<string | null> {
  const id = uuid_or_null(v, 'Danh mục')
  if (!id) return null
  const where = a.admin ? 'TRUE' : category_reach_sql('$2', '$3')
  const c = (await db().query<{ uuid: string }>(`SELECT c.uuid FROM docs_domain_category c WHERE c.uuid = $1 AND ${where}`, [id, a.me, a.team])).rows[0]
  if (!c) throw bad('Danh mục không hợp lệ')
  return c.uuid
}

async function doc_list(ctx: Ctx) {
  const a = await actor_of(ctx)
  const q = ctx.query
  const filter = typeof q.filter === 'string' ? q.filter : 'all'
  const own = filter === 'archived' || filter === 'mine'
  const params: unknown[] = own ? [a.me] : [a.me, a.team]
  const parts: string[] = []
  if (filter === 'archived') parts.push('d.owner_id = $1 AND d.is_archived')
  else if (filter === 'mine') parts.push('d.owner_id = $1 AND NOT d.is_archived')
  else if (filter === 'shared') parts.push(`d.owner_id <> $1 AND NOT d.is_archived AND ${reach_sql('$1', '$2')}`)
  else parts.push(`NOT d.is_archived AND ${reach_sql('$1', '$2')}`)
  if (q.folder_id) { params.push(uuid_or_null(q.folder_id, 'Thư mục')); parts.push(`d.folder_id = $${params.length}`) }
  else if (q.category_id) { params.push(uuid_or_null(q.category_id, 'Danh mục')); parts.push(`d.category_id = $${params.length}`) }
  if (typeof q.search === 'string' && q.search.trim()) {
    params.push(`%${q.search.trim().slice(0, 200).replace(/[\\%_]/g, m => '\\' + m)}%`)
    parts.push(`d.title ILIKE $${params.length}`)
  }
  const r = await db().query<any>(`${DOC_SELECT(perm_sql('$1'))} WHERE ${parts.join(' AND ')} ORDER BY d.updated_at DESC, d.uuid LIMIT 2000`, params)
  return r.rows.map(d => doc_out(d))
}

async function doc_create(ctx: Ctx) {
  const a = await actor_of(ctx)
  const d = ctx.data ?? {}
  const type = doc_type(d.doc_type)
  const vis = d.visibility === undefined || d.visibility === null ? 'private' : visibility(d.visibility)
  if (vis === 'shared') throw bad('Chia sẻ có chọn lọc cần mời người hoặc Team')
  const uuid = randomUUID()
  const t = now()
  const title = text(d.title, 300, 'Tiêu đề').trim() || (type === 'gsheet' ? 'Google Sheet' : 'Tài liệu mới')
  await db().query(
    `INSERT INTO docs_domain_document (uuid, title, content, doc_type, visibility, is_archived, category_id, folder_id, owner_id, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,false,$6,$7,$8,$9,$9)`,
    [uuid, title, clean_content(type, d.content), type, vis, await check_category(d.category_id, a), await check_folder(d.folder_id, a.me), a.me, t])
  if (vis === 'public') await notify_company(uuid, title, a)
  return doc_full(uuid, a)
}

async function doc_retrieve(ctx: Ctx) {
  const a = await actor_of(ctx)
  return doc_full(ctx.params.id, a)
}

async function doc_update(ctx: Ctx) {
  const a = await actor_of(ctx)
  const full = await doc_full(ctx.params.id, a) // 404 when out of reach
  const d0 = await doc_row(ctx.params.id)
  const owner = d0.owner_id === a.me
  if (!owner && full.share_permission !== 'edit') throw denied('Không có quyền chỉnh sửa')
  const d = ctx.data ?? {}
  // Only the owner changes type, category, folder, visibility and archive state.
  const current: Record<string, unknown> = {
    doc_type: d0.doc_type, category_id: d0.category_id, folder_id: d0.folder_id, visibility: d0.visibility, is_archived: d0.is_archived,
  }
  const same = (k: string) => (d[k] ?? null) === (current[k] ?? null) || (k === 'is_archived' && !!d[k] === !!current[k])
  const ownerOnly = Object.keys(current).filter(k => d[k] !== undefined && !same(k))
  if (!owner && ownerOnly.length) throw denied('Chỉ chủ sở hữu được đổi mục này')
  const type = owner && d.doc_type !== undefined ? doc_type(d.doc_type) : d0.doc_type as 'richtext' | 'gsheet'
  const typeChanged = type !== d0.doc_type
  const content = d.content !== undefined && d.content !== null ? clean_content(type, d.content) : (typeChanged ? clean_content(type, '') : d0.content)
  const vis = d.visibility !== undefined && d.visibility !== null ? visibility(d.visibility) : d0.visibility
  if (vis === 'shared' && d0.visibility !== 'shared') {
    const n = (await db().query<{ n: string }>(`SELECT (SELECT count(*) FROM docs_domain_documentshare WHERE document_id = $1)
      + (SELECT count(*) FROM docs_domain_documentteamshare WHERE document_id = $1) AS n`, [d0.uuid])).rows[0]
    if (Number(n.n) === 0) throw bad('Chia sẻ có chọn lọc cần mời người hoặc Team')
  }
  const title = d.title !== undefined && d.title !== null ? text(d.title, 300, 'Tiêu đề') : d0.title
  await db().query(
    `UPDATE docs_domain_document SET title=$2, content=$3, doc_type=$4, visibility=$5, is_archived=$6, category_id=$7, folder_id=$8, updated_at=$9 WHERE uuid=$1`,
    [d0.uuid, title, content, type, vis,
      d.is_archived !== undefined ? (d.is_archived === true || d.is_archived === 1 || d.is_archived === '1') : d0.is_archived,
      d.category_id !== undefined ? await check_category(d.category_id, a) : d0.category_id,
      d.folder_id !== undefined ? (uuid_or_null(d.folder_id, 'Thư mục') === d0.folder_id ? d0.folder_id : await check_folder(d.folder_id, d0.owner_id)) : d0.folder_id,
      now()])
  if (vis === 'public' && d0.visibility !== 'public') await notify_company(d0.uuid, title, a)
  return doc_full(d0.uuid, a)
}

async function doc_delete(ctx: Ctx) {
  const a = await actor_of(ctx)
  const d = await doc_row(ctx.params.id)
  if (d.owner_id !== a.me) throw denied('Không có quyền xoá')
  await db().query('DELETE FROM docs_domain_document WHERE uuid = $1', [d.uuid])
  return { ok: true }
}

async function doc_share(ctx: Ctx) {
  const a = await actor_of(ctx)
  const d = await own_doc(ctx, a)
  const t = await person_target(ctx.data?.user_id, a.me)
  const existed = (await db().query('SELECT 1 FROM docs_domain_documentshare WHERE document_id = $1 AND shared_with_id = $2', [d.uuid, t.uuid])).rows.length > 0
  await atomic(async () => {
    await db().query(`INSERT INTO docs_domain_documentshare (document_id, shared_with_id, permission, created_at) VALUES ($1,$2,$3,$4)
      ON CONFLICT (document_id, shared_with_id) DO UPDATE SET permission = excluded.permission`, [d.uuid, t.uuid, permission(ctx.data?.permission), now()])
    await db().query(`UPDATE docs_domain_document SET visibility = 'shared', updated_at = $2 WHERE uuid = $1 AND visibility = 'private'`, [d.uuid, now()])
    if (!existed) {
      await notify({
        recipient: t as Employee, kind: 'document', title: '📄 Tài liệu được chia sẻ',
        body: `${name_of(a.emp)} đã chia sẻ tài liệu "${d.title.trim() || 'Tài liệu'}" với bạn`, target_type: 'doc', target_uuid: d.uuid,
      })
    }
  })
  return doc_full(d.uuid, a)
}
async function doc_unshare(ctx: Ctx) {
  const a = await actor_of(ctx)
  const d = await own_doc(ctx, a)
  await db().query('DELETE FROM docs_domain_documentshare WHERE document_id = $1 AND shared_with_id = $2', [d.uuid, ctx.params.user_id])
  await settle_doc(d.uuid)
  return doc_full(d.uuid, a)
}
async function doc_share_team(ctx: Ctx) {
  const a = await actor_of(ctx)
  const d = await own_doc(ctx, a)
  const t = await team_target(ctx.data?.team_id)
  await db().query(`INSERT INTO docs_domain_documentteamshare (document_id, team_id, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [d.uuid, t.uuid, now()])
  await db().query(`UPDATE docs_domain_document SET visibility = 'shared', updated_at = $2 WHERE uuid = $1 AND visibility = 'private'`, [d.uuid, now()])
  return doc_full(d.uuid, a)
}
async function doc_unshare_team(ctx: Ctx) {
  const a = await actor_of(ctx)
  const d = await own_doc(ctx, a)
  await db().query('DELETE FROM docs_domain_documentteamshare WHERE document_id = $1 AND team_id = $2', [d.uuid, ctx.params.team_id])
  await settle_doc(d.uuid)
  return doc_full(d.uuid, a)
}

/** POST bulk: {ids, action: archive|unarchive|delete|share, value: {user_ids, team_ids, permission}}; own documents only. */
async function doc_bulk(ctx: Ctx) {
  const a = await actor_of(ctx)
  const d = ctx.data ?? {}
  const ids = [...new Set((Array.isArray(d.ids) ? d.ids : []).filter((x: unknown) => typeof x === 'string' && UUID_RE.test(x)).map((x: string) => x.toLowerCase()))].slice(0, 500) as string[]
  if (!ids.length) throw bad('Chưa chọn tài liệu')
  const action = d.action
  if (!['archive', 'unarchive', 'delete', 'share'].includes(action)) throw bad('Thao tác không hợp lệ')
  const users: { uuid: string }[] = []
  const teamsIn: { uuid: string }[] = []
  const perm = permission(d.value?.permission)
  if (action === 'share') {
    for (const u of (Array.isArray(d.value?.user_ids) ? d.value.user_ids : []).slice(0, 200)) users.push(await person_target(u, a.me))
    for (const t of (Array.isArray(d.value?.team_ids) ? d.value.team_ids : []).slice(0, 50)) teamsIn.push(await team_target(t))
    if (!users.length && !teamsIn.length) throw bad('Chọn người hoặc Team để chia sẻ')
  }
  let ok = 0
  const failed: { id: string; title?: string; reason: string }[] = []
  await atomic(async () => {
    for (const id of ids) {
      const doc = (await db().query<DocRow>('SELECT * FROM docs_domain_document WHERE uuid = $1', [id])).rows[0]
      if (!doc) { failed.push({ id, reason: 'Không tìm thấy' }); continue }
      if (doc.owner_id !== a.me) { failed.push({ id, title: doc.title, reason: 'Không phải chủ sở hữu' }); continue }
      const t = now()
      if (action === 'archive' || action === 'unarchive') {
        await db().query('UPDATE docs_domain_document SET is_archived = $2, updated_at = $3 WHERE uuid = $1', [id, action === 'archive', t])
      } else if (action === 'delete') {
        await db().query('DELETE FROM docs_domain_document WHERE uuid = $1', [id])
      } else {
        for (const u of users) {
          await db().query(`INSERT INTO docs_domain_documentshare (document_id, shared_with_id, permission, created_at) VALUES ($1,$2,$3,$4)
            ON CONFLICT (document_id, shared_with_id) DO UPDATE SET permission = excluded.permission`, [id, u.uuid, perm, t])
        }
        for (const tm of teamsIn) {
          await db().query('INSERT INTO docs_domain_documentteamshare (document_id, team_id, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id, tm.uuid, t])
        }
        await db().query(`UPDATE docs_domain_document SET visibility = 'shared', updated_at = $2 WHERE uuid = $1 AND visibility = 'private'`, [id, t])
      }
      ok++
    }
  })
  return { ok, failed }
}

/** Calendar "Từ Tài liệu" (ADR-0152): the document if the employee reaches it, else undefined. */
export async function reachable_document(employee: { uuid: string; team_id?: string | null }, id: string): Promise<{ uuid: string; title: string } | undefined> {
  if (!UUID_RE.test(id)) return undefined
  return (await db().query<{ uuid: string; title: string }>(
    `SELECT d.uuid, d.title FROM docs_domain_document d WHERE d.uuid = $1 AND ${reach_sql('$2', '$3')}`,
    [id.toLowerCase(), employee.uuid, employee.team_id ?? null])).rows[0]
}

// ---------------------------------------------------------------- routes
export const views: [string, ViewDef][] = [
  ['people/', defineView({ get: people })],
  ['teams/', defineView({ get: teams })],
  ['categories/', defineView({ get: category_list, post: category_create })],
  ['categories/<uuid:id>/', defineView({ get: category_retrieve, put: category_update, delete: category_delete })],
  ['categories/<uuid:id>/share/', defineView({ post: category_share })],
  ['categories/<uuid:id>/share/<uuid:user_id>/', defineView({ delete: category_unshare })],
  ['categories/<uuid:id>/share-team/', defineView({ post: category_share_team })],
  ['categories/<uuid:id>/share-team/<uuid:team_id>/', defineView({ delete: category_unshare_team })],
  ['folders/', defineView({ get: folder_list, post: folder_create })],
  ['folders/<uuid:id>/', defineView({ get: folder_retrieve, put: folder_update, delete: folder_delete })],
  ['folders/<uuid:id>/share/', defineView({ post: folder_share })],
  ['folders/<uuid:id>/share/<uuid:user_id>/', defineView({ delete: folder_unshare })],
  ['folders/<uuid:id>/share-team/', defineView({ post: folder_share_team })],
  ['folders/<uuid:id>/share-team/<uuid:team_id>/', defineView({ delete: folder_unshare_team })],
  ['bulk/', defineView({ post: doc_bulk })],
  ['', defineView({ get: doc_list, post: doc_create })],
  ['<uuid:id>/', defineView({ get: doc_retrieve, put: doc_update, delete: doc_delete })],
  ['<uuid:id>/share/', defineView({ post: doc_share })],
  ['<uuid:id>/share/<uuid:user_id>/', defineView({ delete: doc_unshare })],
  ['<uuid:id>/share-team/', defineView({ post: doc_share_team })],
  ['<uuid:id>/share-team/<uuid:team_id>/', defineView({ delete: doc_unshare_team })],
]
