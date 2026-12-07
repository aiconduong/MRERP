// Port of documents_domain/serializers.py.
// Output serializers are async functions returning the DRF representation (same keys, same order).
// Input serializers are objects with validate(data) -> validated_data (throws the DRF 400 like is_valid(raise_exception=True)).
import { type Errors, type RequestUser, charField, choiceField, currentDb, drfDateTime, intField, listField, uuidField, validationError } from '@mrerp/core'
import { urlField, urlsplit } from '../../../core/src/extra/erp-task-documents-pydatetime.js'
import { require_employee_profile } from '../people_domain/models.js'
import { can_manage_document } from './access.js'
import { type Document, type DocumentFile, type DocumentFolder, type DocumentVersion, Document_Scope, Document_get_scope_display } from './models.js'

export interface SerializerContext { request?: { user: RequestUser } | null }

const db = () => currentDb()
const str = (v: unknown) => (v == null ? null : String(v))

function fail(errors: Errors) {
  if (Object.keys(errors).length) throw validationError(errors)
}
function put<T>(out: Record<string, unknown>, key: string, value: T | undefined) {
  if (value !== undefined) out[key] = value
}

// ---------------------------------------------------------------- folders
/** DocumentFolderSerializer: document_count is the annotation, or the field default 0 when not annotated. */
export function DocumentFolderSerializer(folder: DocumentFolder & { document_count?: number }) {
  return { uuid: str(folder.uuid), name: folder.name, version: folder.version, document_count: folder.document_count === undefined ? 0 : Number(folder.document_count) }
}

export const DocumentFolderCreateSerializer = {
  validate(data: any): { name: string } {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'name', charField(data, 'name', errors, { maxLength: 120 }))
    fail(errors)
    return out as { name: string }
  },
}

export const DocumentFolderRenameSerializer = {
  validate(data: any): { name: string; expected_version: number } {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'name', charField(data, 'name', errors, { maxLength: 120 }))
    put(out, 'expected_version', intField(data, 'expected_version', errors, { min: 1 }))
    fail(errors)
    return out as { name: string; expected_version: number }
  },
}

// ---------------------------------------------------------------- files / versions / documents
export function DocumentFileSerializer(file: DocumentFile) {
  return {
    uuid: str(file.uuid),
    original_name: file.original_name,
    content_type: file.content_type,
    size: Number(file.size),
    download_url: `/api/v1/documents/files/${file.uuid}/download/`,
    created_at: drfDateTime(file.created_at),
  }
}

export async function DocumentVersionSerializer(version: DocumentVersion) {
  const files = (await db().query<DocumentFile>('SELECT * FROM documents_domain_documentfile WHERE version_id = $1 ORDER BY created_at', [version.uuid])).rows
  let uploaded_by_name = ''
  if (version.uploaded_by_name_snapshot) uploaded_by_name = version.uploaded_by_name_snapshot
  else if (version.uploaded_by_id != null) uploaded_by_name = (await require_employee_profile(version.uploaded_by_id)).display_name
  return {
    uuid: str(version.uuid),
    number: version.number,
    note: version.note,
    uploaded_by_name,
    files: files.map(DocumentFileSerializer),
    created_at: drfDateTime(version.created_at),
  }
}

export async function DocumentSerializer(document: Document, context: SerializerContext = {}) {
  const folder = (await db().query<{ name: string }>('SELECT name FROM documents_domain_documentfolder WHERE uuid = $1', [document.folder_id])).rows[0]
  const owner = (await db().query<{ display_name: string }>('SELECT display_name FROM people_domain_employee WHERE uuid = $1', [document.owner_id])).rows[0]
  const teams = (await db().query<{ uuid: string; name: string }>(
    `SELECT t.uuid, t.name FROM people_domain_team t JOIN documents_domain_document_audience_teams a ON a.team_id = t.uuid
     WHERE a.document_id = $1 ORDER BY t.name`, [document.uuid])).rows
  const employees = (await db().query<{ uuid: string; display_name: string }>(
    `SELECT e.uuid, e.display_name FROM people_domain_employee e JOIN documents_domain_document_audience_employees a ON a.employee_id = e.uuid
     WHERE a.document_id = $1 ORDER BY e.employee_code`, [document.uuid])).rows
  const versions = (await db().query<DocumentVersion>('SELECT * FROM documents_domain_documentversion WHERE document_id = $1 ORDER BY number DESC', [document.uuid])).rows
  const version_data = []
  for (const v of versions) version_data.push(await DocumentVersionSerializer(v))
  const request = context.request ?? null
  return {
    uuid: str(document.uuid),
    title: document.title,
    description: document.description,
    external_url: document.external_url,
    category: document.category,
    folder: str(document.folder_id),
    folder_name: folder?.name ?? null,
    owner: str(document.owner_id),
    owner_name: owner?.display_name ?? null,
    scope: document.scope,
    scope_label: Document_get_scope_display(document),
    audience_teams: teams.map(t => str(t.uuid)),
    audience_team_names: teams.map(t => t.name),
    audience_employees: employees.map(e => str(e.uuid)),
    audience_employee_names: employees.map(e => e.display_name),
    versions: version_data,
    can_manage: request ? await can_manage_document(request.user, document) : false,
    is_archived: document.archived_at != null,
    archived_at: drfDateTime(document.archived_at),
    created_at: drfDateTime(document.created_at),
    updated_at: drfDateTime(document.updated_at),
  }
}

// ---------------------------------------------------------------- input serializers
const uuidList = (data: any, name: string, errors: Errors) =>
  listField<string>(data, name, errors, (v, i, errs) => {
    const e: Errors = {}
    const r = uuidField({ v }, 'v', e)
    if (e.v) errs[String(i)] = e.v
    return r ?? undefined
  }, { required: false, default: [] })

/** DocumentCreateSerializer.validate_external_url */
export function validate_external_url(value: string): string {
  const parsed = urlsplit(value)
  if (value && (parsed.scheme !== 'https' || parsed.username || parsed.password)) {
    throw validationError(['Chỉ nhận liên kết HTTPS không chứa thông tin đăng nhập.'])
  }
  return value
}

/** DocumentCreateSerializer().fields['external_url'].run_validation(value) */
export function external_url_run_validation(value: unknown): string {
  const errors: Errors = {}
  const v = urlField({ external_url: value }, 'external_url', errors, { maxLength: 2048 })
  if (errors.external_url) throw validationError(errors.external_url as string[])
  return v as string
}

/** DocumentCreateSerializer().fields['folder_uuid'].run_validation(value) */
export function folder_uuid_run_validation(value: unknown): string {
  const errors: Errors = {}
  const v = uuidField({ folder_uuid: value }, 'folder_uuid', errors)
  if (errors.folder_uuid) throw validationError(errors.folder_uuid as string[])
  return v as string
}

export interface DocumentCreateData {
  folder_uuid?: string; external_url: string; title: string; description?: string; category?: string; scope: string
  team_uuids: string[]; employee_uuids: string[]; note?: string
}

export const DocumentCreateSerializer = {
  validate(data: any): DocumentCreateData {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'folder_uuid', uuidField(data, 'folder_uuid', errors, { required: false }))
    let url = urlField(data, 'external_url', errors, { maxLength: 2048 })
    if (url !== undefined && url !== null) {
      try { url = validate_external_url(url) } catch (e: any) { errors.external_url = e.data; url = undefined }
    }
    put(out, 'external_url', url)
    put(out, 'title', charField(data, 'title', errors, { minLength: 1, maxLength: 180 }))
    put(out, 'description', charField(data, 'description', errors, { required: false, allowBlank: true, maxLength: 5000 }))
    put(out, 'category', charField(data, 'category', errors, { required: false, allowBlank: true, maxLength: 80 }))
    put(out, 'scope', choiceField(data, 'scope', errors, Object.keys(Document_Scope)))
    put(out, 'team_uuids', uuidList(data, 'team_uuids', errors))
    put(out, 'employee_uuids', uuidList(data, 'employee_uuids', errors))
    put(out, 'note', charField(data, 'note', errors, { required: false, allowBlank: true, maxLength: 500 }))
    fail(errors)
    return out as unknown as DocumentCreateData
  },
}

export const DocumentVersionCreateSerializer = {
  validate(data: any): { note?: string } {
    const errors: Errors = {}, out: Record<string, unknown> = {}
    put(out, 'note', charField(data, 'note', errors, { required: false, allowBlank: true, maxLength: 500 }))
    fail(errors)
    return out as { note?: string }
  },
}

/** Schema-only serializers (drf_spectacular request bodies); kept for completeness. */
export const DocumentMultipartCreateSerializer = {
  fields: ['folder_uuid', 'external_url', 'title', 'description', 'category', 'scope', 'team_uuids', 'employee_uuids', 'note'],
}
export const DocumentVersionMultipartSerializer = { fields: ['note', 'attachments'] }

export function DocumentAudienceTeamSerializer(t: { uuid: string; code: string; name: string }) {
  return { uuid: str(t.uuid), code: t.code, name: t.name }
}
export function DocumentAudienceEmployeeSerializer(e: { uuid: string; employee_code: string; display_name: string; team_name: string | null }) {
  return { uuid: str(e.uuid), employee_code: e.employee_code, display_name: e.display_name, team_name: e.team_name }
}
export function DocumentAudienceOptionsSerializer(o: { teams: Parameters<typeof DocumentAudienceTeamSerializer>[0][]; employees: Parameters<typeof DocumentAudienceEmployeeSerializer>[0][] }) {
  return { teams: o.teams.map(DocumentAudienceTeamSerializer), employees: o.employees.map(DocumentAudienceEmployeeSerializer) }
}
