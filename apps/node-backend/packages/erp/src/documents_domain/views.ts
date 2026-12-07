// Port of documents_domain/views.py (DocumentFolderViewSet, DocumentAudienceOptionsView, DocumentViewSet,
// DocumentFileDownloadView). Same paths (see urls.ts), JSON, status codes and messages as Django.
import { type Ctx, type RequestUser, type ViewDef, currentDb, defineView, notFound, pageWindow, permissionDenied, rawResponse, respond, validationError } from '@mrerp/core'
import { protected_file_response } from '../config/file_storage.js'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee, Team } from '../people_domain/models.js'
import { require_capability } from '../people_domain/views.js'
import { type Query, visible_documents, visible_folders } from './access.js'
import { MANAGE_ALL_DOCUMENTS, UPLOAD_DOCUMENTS, VIEW_DOCUMENTS } from './capabilities.js'
import type { Document, DocumentFile, DocumentFolder } from './models.js'
import {
  DocumentCreateSerializer, DocumentFolderCreateSerializer, DocumentFolderRenameSerializer, DocumentFolderSerializer, DocumentSerializer,
  DocumentVersionCreateSerializer, DocumentVersionSerializer, type SerializerContext, folder_uuid_run_validation,
} from './serializers.js'
import { add_document_version, archive_document, create_document, restore_document, save_folder } from './services.js'

type User = RequestUser
const db = () => currentDb()
const user_of = (ctx: Ctx): User => ctx.user
const context = (ctx: Ctx): SerializerContext => ({ request: { user: ctx.user } })
const pageRequest = (ctx: Ctx) => ({ absoluteUrl: ctx.absoluteUrl(), query: ctx.query })

const DJANGO_404 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>Not Found</title>\n</head>\n<body>\n  <h1>Not Found</h1><p>The requested resource was not found on this server.</p>\n</body>\n</html>\n'
const html404 = () => rawResponse(404, DJANGO_404, 'text/html; charset=utf-8')
/** DefaultRouter lookup regex [^/.]+: a pk with a dot does not resolve (Django HTML 404). */
const withPk = (fn: (ctx: Ctx) => Promise<unknown>) => async (ctx: Ctx) => (ctx.params.pk === undefined || ctx.params.pk.includes('.') ? html404() : fn(ctx))

const UUID_RE = /^(?:urn:uuid:)?\{?([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})\}?$/i
function pyUuid(value: string): string | null {
  const m = UUID_RE.exec(value.trim())
  return m ? m.slice(1).join('-').toLowerCase() : null
}

const shift = (where: string, by: number) => (by ? where.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + by}`) : where)
const and = (a: Query, b: Query): Query => ({ where: `(${a.where}) AND (${shift(b.where, a.params.length)})`, params: [...a.params, ...b.params] })

// ---------------------------------------------------------------- DocumentFolderViewSet
/** get_queryset(): visible folders annotated with document_count, ordered by created_at, uuid. */
async function folder_queryset(ctx: Ctx): Promise<{ sql: string; params: unknown[] }> {
  const user = user_of(ctx)
  await get_actor_employee(user)
  await require_capability(user, VIEW_DOCUMENTS)
  const archived = ctx.query.include_archived === 'true'
  const documents = await visible_documents(user, { include_archived: archived })
  const folders = await visible_folders(user, { include_archived: archived })
  const count = `(SELECT count(DISTINCT dd.uuid)::int FROM documents_domain_document dd WHERE dd.folder_id = f.uuid
    AND dd.uuid IN (SELECT d.uuid FROM documents_domain_document d WHERE ${shift(documents.where, folders.params.length)}))`
  return { sql: `SELECT f.*, ${count} AS document_count FROM documents_domain_documentfolder f WHERE ${folders.where}`, params: [...folders.params, ...documents.params] }
}

async function folder_from(ctx: Ctx, pk: string): Promise<DocumentFolder> {
  const q = await folder_queryset(ctx)
  const value = pyUuid(pk)
  if (value === null) throw notFound()
  const row = (await db().query<DocumentFolder>(`${q.sql} AND f.uuid = $${q.params.length + 1}`, [...q.params, value])).rows[0]
  if (!row) throw notFound('No DocumentFolder matches the given query.')
  return row
}

export const DocumentFolderViewSet = {
  list: defineView({
    async get(ctx) {
      const q = await folder_queryset(ctx)
      const count = Number((await db().query<{ n: number }>(`SELECT count(*)::int AS n FROM (${q.sql}) x`, q.params)).rows[0].n)
      const page = pageWindow(pageRequest(ctx), count)
      const rows = (await db().query<DocumentFolder>(`${q.sql} ORDER BY f.created_at, f.uuid LIMIT ${page.limit} OFFSET ${page.offset}`, q.params)).rows
      return page.body(rows.map(DocumentFolderSerializer))
    },
    async post(ctx) {
      const user = user_of(ctx)
      await get_actor_employee(user)
      await require_capability(user, VIEW_DOCUMENTS)
      await require_capability(user, MANAGE_ALL_DOCUMENTS)
      const v = DocumentFolderCreateSerializer.validate(ctx.data)
      const folder = await save_folder({ actor_user: user, name: v.name })
      return respond(201, DocumentFolderSerializer(folder))
    },
  }),
  detail: defineView({
    get: withPk(async ctx => DocumentFolderSerializer(await folder_from(ctx, ctx.params.pk))),
    patch: withPk(async ctx => {
      const user = user_of(ctx)
      await get_actor_employee(user)
      await require_capability(user, MANAGE_ALL_DOCUMENTS)
      const folder = await folder_from(ctx, ctx.params.pk)
      const v = DocumentFolderRenameSerializer.validate(ctx.data)
      await save_folder({ actor_user: user, folder, name: v.name, expected_version: v.expected_version })
      const q = await folder_queryset(ctx)
      const row = (await db().query<DocumentFolder>(`${q.sql} AND f.uuid = $${q.params.length + 1}`, [...q.params, folder.uuid])).rows[0]
      if (!row) throw new Error('DocumentFolder matching query does not exist.')
      return DocumentFolderSerializer(row)
    }),
  }),
} satisfies Record<string, ViewDef>

// ---------------------------------------------------------------- helpers
export function _json_list(value: unknown, field_name: string): unknown[] {
  if (value === null || value === undefined || value === '') return []
  if (Array.isArray(value)) return value
  let parsed: unknown
  try {
    if (typeof value !== 'string') throw new TypeError('the JSON object must be str')
    parsed = JSON.parse(value)
  } catch {
    throw validationError({ [field_name]: 'Danh sách UUID không hợp lệ.' })
  }
  if (!Array.isArray(parsed)) throw validationError({ [field_name]: 'Danh sách UUID không hợp lệ.' })
  return parsed
}

/** Scope audience choices so the UI cannot suggest invalid targets. */
export const DocumentAudienceOptionsView = defineView({
  async get(ctx) {
    const user = user_of(ctx)
    const actor = await get_actor_employee(user)
    await require_capability(user, UPLOAD_DOCUMENTS)
    let teams_sql = 'SELECT t.uuid, t.code, t.name FROM people_domain_team t WHERE t.is_active'
    let employees_where = "e.employment_status IN ('probation', 'official')"
    const params: unknown[] = []
    if (!user.hasPerm(MANAGE_ALL_DOCUMENTS)) {
      params.push(actor.uuid)
      const led = 'SELECT tl.team_id FROM people_domain_teamleadership tl WHERE tl.leader_id = $1'
      teams_sql += ` AND t.uuid IN (${led})`
      employees_where = `e.team_id IN (${led}) AND ${employees_where}`
    }
    const teams = (await db().query<{ uuid: string; code: string; name: string }>(`${teams_sql} ORDER BY t.name`, params)).rows
    const employees = (await db().query<{ uuid: string; employee_code: string; display_name: string; team_name: string | null }>(
      `SELECT e.uuid, e.employee_code, e.display_name, t.name AS team_name FROM people_domain_employee e
       LEFT JOIN people_domain_team t ON t.uuid = e.team_id WHERE ${employees_where} ORDER BY e.display_name, e.employee_code`, params)).rows
    return {
      teams: teams.map(team => ({ uuid: String(team.uuid), code: team.code, name: team.name })),
      employees: employees.map(e => ({ uuid: String(e.uuid), employee_code: e.employee_code, display_name: e.display_name, team_name: e.team_name ?? null })),
    }
  },
})

// ---------------------------------------------------------------- DocumentViewSet
const DOCS = 'documents_domain_document'

async function document_queryset(ctx: Ctx): Promise<Query> {
  const user = user_of(ctx)
  await get_actor_employee(user)
  await require_capability(user, VIEW_DOCUMENTS)
  const include_archived = ctx.query.include_archived === 'true'
  let documents = await visible_documents(user, { include_archived })
  const raw = ctx.query.folder_uuid
  if (raw) {
    const folder_uuid = folder_uuid_run_validation(raw)
    const folders = await visible_folders(user, { include_archived })
    const folder = (await db().query<DocumentFolder>(
      `SELECT f.* FROM documents_domain_documentfolder f WHERE (${folders.where}) AND f.uuid = $${folders.params.length + 1}`, [...folders.params, folder_uuid])).rows[0]
    if (!folder) throw notFound('No DocumentFolder matches the given query.')
    documents = and(documents, { where: 'd.folder_id = $1', params: [folder.uuid] })
  }
  return documents
}

async function document_object(ctx: Ctx): Promise<Document> {
  const q = await document_queryset(ctx)
  const value = pyUuid(ctx.params.pk)
  if (value === null) throw notFound()
  const row = (await db().query<Document>(`SELECT d.* FROM ${DOCS} d WHERE (${q.where}) AND d.uuid = $${q.params.length + 1}`, [...q.params, value])).rows[0]
  if (!row) throw notFound('No Document matches the given query.')
  return row
}

const data_get = (ctx: Ctx, key: string, fallback: unknown = '') => {
  const d = ctx.data
  return d && typeof d === 'object' && Object.prototype.hasOwnProperty.call(d, key) ? d[key] : fallback
}

export const DocumentViewSet = {
  list: defineView({
    async get(ctx) {
      const q = await document_queryset(ctx)
      const count = Number((await db().query<{ n: number }>(`SELECT count(*)::int AS n FROM ${DOCS} d WHERE ${q.where}`, q.params)).rows[0].n)
      const page = pageWindow(pageRequest(ctx), count)
      const rows = (await db().query<Document>(`SELECT d.* FROM ${DOCS} d WHERE ${q.where} ORDER BY d.updated_at DESC LIMIT ${page.limit} OFFSET ${page.offset}`, q.params)).rows
      const results = []
      for (const row of rows) results.push(await DocumentSerializer(row, context(ctx)))
      return page.body(results)
    },
    async post(ctx) {
      const user = user_of(ctx)
      await get_actor_employee(user)
      await require_capability(user, UPLOAD_DOCUMENTS)
      const data: Record<string, unknown> = {
        title: data_get(ctx, 'title'),
        description: data_get(ctx, 'description'),
        external_url: data_get(ctx, 'external_url'),
        category: data_get(ctx, 'category'),
        scope: data_get(ctx, 'scope'),
        team_uuids: _json_list(data_get(ctx, 'team_uuids', null), 'team_uuids'),
        employee_uuids: _json_list(data_get(ctx, 'employee_uuids', null), 'employee_uuids'),
        note: data_get(ctx, 'note'),
      }
      const attachments = ctx.files.filter(f => f.field === 'attachments')
      if (ctx.data && typeof ctx.data === 'object' && 'folder_uuid' in ctx.data) {
        data.folder_uuid = ctx.data.folder_uuid
      }
      const values: Record<string, any> = { ...DocumentCreateSerializer.validate(data) }
      const folder_uuid = values.folder_uuid ?? null
      delete values.folder_uuid
      let folder: DocumentFolder | null = null
      if (folder_uuid) {
        const folders = await visible_folders(user)
        folder = (await db().query<DocumentFolder>(
          `SELECT f.* FROM documents_domain_documentfolder f WHERE (${folders.where}) AND f.uuid = $${folders.params.length + 1}`, [...folders.params, folder_uuid])).rows[0] ?? null
        if (!folder) throw notFound('No DocumentFolder matches the given query.')
      }
      const requested_team_uuids: string[] = values.team_uuids
      const requested_employee_uuids: string[] = values.employee_uuids
      delete values.team_uuids
      delete values.employee_uuids
      const teams = (await db().query<Team>('SELECT * FROM people_domain_team WHERE uuid = ANY($1::uuid[]) AND is_active ORDER BY name', [requested_team_uuids])).rows
      const employees = (await db().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = ANY($1::uuid[]) ORDER BY employee_code', [requested_employee_uuids])).rows
      if (teams.length !== new Set(requested_team_uuids).size) throw validationError({ team_uuids: 'Có Team không tồn tại hoặc đã ngừng hoạt động.' })
      if (employees.length !== new Set(requested_employee_uuids).size) throw validationError({ employee_uuids: 'Có nhân sự không tồn tại.' })
      const document = await create_document({
        actor_user: user, teams, employees, uploaded_files: attachments, folder,
        title: values.title, description: values.description, category: values.category, scope: values.scope, note: values.note, external_url: values.external_url,
      })
      return respond(201, await DocumentSerializer(document, context(ctx)))
    },
  }),
  detail: defineView({
    get: withPk(async ctx => DocumentSerializer(await document_object(ctx), context(ctx))),
  }),
  /** Deprecated: link-only documents never accept a new file version (ADR-0046). */
  versions: defineView({
    post: withPk(async ctx => {
      const document = await document_object(ctx)
      const v = DocumentVersionCreateSerializer.validate({ note: data_get(ctx, 'note') })
      const version = await add_document_version({ actor_user: user_of(ctx), document, uploaded_files: ctx.files.filter(f => f.field === 'attachments'), ...v })
      return respond(201, await DocumentVersionSerializer(version))
    }),
  }),
  archive: defineView({
    post: withPk(async ctx => {
      const document = await document_object(ctx)
      return DocumentSerializer(await archive_document({ actor_user: user_of(ctx), document }), context(ctx))
    }),
  }),
  restore: defineView({
    post: withPk(async ctx => {
      const user = user_of(ctx)
      await require_capability(user, VIEW_DOCUMENTS)
      const q = await visible_documents(user, { include_archived: true })
      const value = pyUuid(ctx.params.pk)
      // django.shortcuts.get_object_or_404: an invalid UUID raises django ValidationError (not handled by DRF -> 500).
      if (value === null) throw new Error(`“${ctx.params.pk}” is not a valid UUID.`)
      const document = (await db().query<Document>(`SELECT d.* FROM ${DOCS} d WHERE (${q.where}) AND d.uuid = $${q.params.length + 1}`, [...q.params, value])).rows[0]
      if (!document) throw notFound('No Document matches the given query.')
      return DocumentSerializer(await restore_document({ actor_user: user, document }), context(ctx))
    }),
  }),
} satisfies Record<string, ViewDef>

// ---------------------------------------------------------------- download
export const DocumentFileDownloadView = defineView({
  async get(ctx) {
    const user = user_of(ctx)
    await get_actor_employee(user)
    await require_capability(user, VIEW_DOCUMENTS)
    const file = (await db().query<DocumentFile & { document_id: string }>(
      `SELECT f.*, v.document_id FROM documents_domain_documentfile f JOIN documents_domain_documentversion v ON v.uuid = f.version_id WHERE f.uuid = $1`,
      [ctx.params.file_uuid])).rows[0]
    if (!file) throw notFound('No DocumentFile matches the given query.')
    const q = await visible_documents(user)
    const visible = await db().query(`SELECT 1 FROM ${DOCS} d WHERE (${q.where}) AND d.uuid = $${q.params.length + 1} LIMIT 1`, [...q.params, file.document_id])
    if (!visible.rows.length) throw permissionDenied('Bạn không có quyền tải tài liệu này.')
    return protected_file_response(file.storage_key, file.original_name, file.content_type)
  },
})

/** DefaultRouter API root of this urlconf (include("") at api/v1/documents/). */
export const DocumentsRoot = defineView({
  get(ctx) {
    const base = `${ctx.secure ? 'https' : 'http'}://${ctx.host}/api/v1/documents/`
    return { documents: `${base}documents/`, folders: `${base}folders/` }
  },
})
