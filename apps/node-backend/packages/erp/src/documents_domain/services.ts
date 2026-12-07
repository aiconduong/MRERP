// Port of documents_domain/services.py: link-only documents (ADR-0046), folders, archive/restore and retention purge.
import { randomUUID } from 'node:crypto'
import { ApiError, type RequestUser, type UploadedFile, atomic, currentDb, now, permissionDenied, validationError } from '@mrerp/core'
import { py_strip } from '../people_domain/employee_codes.js'
import { user_id_of } from '../people_domain/models.js'
import { delete_stored_file } from '../config/file_storage.js'
import { get_actor_employee } from '../people_domain/access.js'
import { type Employee, type Team, require_employee_profile } from '../people_domain/models.js'
import { audit, isIntegrityError } from '../people_domain/services.js'
import { can_manage_document } from './access.js'
import { MANAGE_ALL_DOCUMENTS } from './capabilities.js'
import { type Document, type DocumentFolder, Document_create, Document_delete, Document_set_audience } from './models.js'
import { external_url_run_validation, validate_external_url } from './serializers.js'

type User = RequestUser
const db = () => currentDb()

export async function _validate_audience(o: { actor_user: User; scope: string; teams: Team[]; employees: Employee[] }): Promise<void> {
  const { actor_user, scope, teams, employees } = o
  const actor = await require_employee_profile(actor_user)
  const manage_all = actor_user.hasPerm(MANAGE_ALL_DOCUMENTS)
  const led = async () => new Set((await db().query<{ team_id: string }>('SELECT team_id FROM people_domain_teamleadership WHERE leader_id = $1', [actor.uuid])).rows.map(r => r.team_id))
  if (scope === 'company' || scope === 'hr_confidential') {
    if (!manage_all) throw permissionDenied('Chỉ HR/CEO được phát hành tài liệu phạm vi này.')
    if (teams.length || employees.length) throw validationError({ audience: 'Phạm vi company/HR confidential không kết hợp audience khác.' })
    return
  }
  if (scope === 'teams') {
    if (!teams.length) throw validationError({ team_uuids: 'Chọn ít nhất một Team.' })
    if (!manage_all) {
      const ids = await led()
      if (teams.some(team => !ids.has(team.uuid))) throw permissionDenied('Leader chỉ được phát hành cho Team mình lãnh đạo.')
    }
    if (employees.length) throw validationError({ employee_uuids: 'Audience Team không kết hợp Employee.' })
    return
  }
  if (scope === 'employees') {
    if (!employees.length) throw validationError({ employee_uuids: 'Chọn ít nhất một nhân sự.' })
    if (!manage_all) {
      const ids = await led()
      if (employees.some(employee => !ids.has(employee.team_id as string))) throw permissionDenied('Leader chỉ được phát hành cho nhân sự trong Team mình lãnh đạo.')
    }
    if (teams.length) throw validationError({ team_uuids: 'Audience Employee không kết hợp Team.' })
    return
  }
  throw validationError({ scope: 'Phạm vi tài liệu không hợp lệ.' })
}

export async function create_document(o: {
  actor_user: User; title: string; description: string; category: string; scope: string; teams: Team[]; employees: Employee[]
  uploaded_files: UploadedFile[]; note?: string; external_url?: string; folder?: DocumentFolder | null
}): Promise<Document> {
  for (const k of ['description', 'category'] as const) {
    if (o[k] === undefined) throw new TypeError(`create_document() missing 1 required keyword-only argument: '${k}'`)
  }
  const external_url = o.external_url ?? ''
  const folder = o.folder ?? null
  if (o.uploaded_files.length || !external_url) throw validationError({ external_url: 'Tài liệu chỉ lưu liên kết HTTPS, không nhận file.' })
  external_url_run_validation(external_url)
  validate_external_url(external_url)
  await _validate_audience({ actor_user: o.actor_user, scope: o.scope, teams: o.teams, employees: o.employees })
  const owner = await require_employee_profile(o.actor_user)
  return atomic(async () => {
    const document = await Document_create({
      title: o.title, description: o.description, external_url, category: o.category, owner_id: owner.uuid, scope: o.scope,
      ...(folder !== null ? { folder_id: folder.uuid } : {}),
    })
    await Document_set_audience(document, { teams: o.teams.map(t => t.uuid), employees: o.employees.map(e => e.uuid) })
    await audit({
      actor: o.actor_user, action: 'documents.document.created', target: document, target_type: 'Document',
      changes: { scope: o.scope, version: null, file_count: 0 },
    })
    return document
  })
}

/** class FolderConflict(APIException): 409 "folder_conflict". */
export const FolderConflict = (detail = 'Thư mục đã thay đổi. Tải lại trước khi đổi tên.') => new ApiError(409, detail, 'folder_conflict')

export async function save_folder(o: { actor_user: User; name: string; folder?: DocumentFolder | null; expected_version?: number | null }): Promise<DocumentFolder> {
  const { actor_user } = o
  await get_actor_employee(actor_user)
  if (!actor_user.hasPerm(MANAGE_ALL_DOCUMENTS)) throw permissionDenied('Bạn không có quyền quản lý thư mục.')
  const name = py_strip(o.name)
  if (!name || Array.from(name).length > 120) throw validationError({ name: 'Tên thư mục cần từ 1 đến 120 ký tự.' })
  try {
    return await atomic(async () => {
      const at = now()
      if (o.folder == null) {
        const folder = (await db().query<DocumentFolder>(
          'INSERT INTO documents_domain_documentfolder (created_at, updated_at, uuid, name, version) VALUES ($1, $1, $2, $3, 1) RETURNING *',
          [at, randomUUID(), name])).rows[0]
        await audit({ actor: actor_user, action: 'documents.folder.created', target: folder, target_type: 'DocumentFolder', changes: { name } })
        return folder
      }
      const locked = (await db().query<DocumentFolder>('SELECT * FROM documents_domain_documentfolder WHERE uuid = $1 FOR UPDATE', [o.folder.uuid])).rows[0]
      if (!locked) throw new Error('DocumentFolder matching query does not exist.')
      if ((o.expected_version ?? null) !== locked.version) throw FolderConflict()
      const old_name = locked.name
      const folder = (await db().query<DocumentFolder>(
        'UPDATE documents_domain_documentfolder SET name = $1, version = $2, updated_at = $3 WHERE uuid = $4 RETURNING *',
        [name, locked.version + 1, at, locked.uuid])).rows[0]
      await audit({ actor: actor_user, action: 'documents.folder.renamed', target: folder, target_type: 'DocumentFolder', changes: { before: old_name, after: name } })
      return folder
    })
  } catch (e) {
    if (isIntegrityError(e)) throw validationError({ name: 'Tên thư mục đã tồn tại.' })
    throw e
  }
}

export async function add_document_version(_o: { actor_user: User; document: Document; uploaded_files: UploadedFile[]; note?: string }): Promise<never> {
  throw validationError({ document: 'Tài liệu chỉ lưu liên kết, không nhận phiên bản file.' })
}

export async function archive_document(o: { actor_user: User; document: Document }): Promise<Document> {
  const { actor_user, document } = o
  if (!(await can_manage_document(actor_user, document))) throw permissionDenied('Bạn không có quyền lưu trữ tài liệu này.')
  if (document.archived_at) return document
  const at = now()
  const saved = (await db().query<Document>(
    'UPDATE documents_domain_document SET archived_at = $1, archived_by_id = $2, updated_at = $1 WHERE uuid = $3 RETURNING *',
    [at, user_id_of(actor_user), document.uuid])).rows[0]
  await audit({ actor: actor_user, action: 'documents.document.archived', target: saved, target_type: 'Document', changes: { retention_days: 30 } })
  return saved
}

export async function restore_document(o: { actor_user: User; document: Document }): Promise<Document> {
  const { actor_user, document } = o
  if (!(await can_manage_document(actor_user, document))) throw permissionDenied('Bạn không có quyền khôi phục tài liệu này.')
  if (!document.archived_at) return document
  const saved = (await db().query<Document>(
    'UPDATE documents_domain_document SET archived_at = NULL, archived_by_id = NULL, updated_at = $1 WHERE uuid = $2 RETURNING *',
    [now(), document.uuid])).rows[0]
  await audit({ actor: actor_user, action: 'documents.document.restored', target: saved, target_type: 'Document' })
  return saved
}

export async function purge_expired_documents(): Promise<number> {
  const cutoff = new Date(now().getTime() - 30 * 86400 * 1000)
  const documents = (await db().query<Document>('SELECT * FROM documents_domain_document WHERE archived_at < $1 ORDER BY updated_at DESC', [cutoff])).rows
  for (const document of documents) {
    const files = (await db().query<{ storage_key: string }>(
      `SELECT f.storage_key FROM documents_domain_documentfile f JOIN documents_domain_documentversion v ON v.uuid = f.version_id
       WHERE v.document_id = $1 ORDER BY v.number DESC, f.created_at`, [document.uuid])).rows
    for (const file of files) await delete_stored_file(file.storage_key)
    await atomic(() => Document_delete(document))
  }
  return documents.length
}
