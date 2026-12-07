// Port of documents_domain/models.py: row shapes of the documents_domain_* tables and model helpers.
import { randomUUID } from 'node:crypto'
import { currentDb, now } from '@mrerp/core'
import type { TimeStampedModel } from '../people_domain/models.js'

export const DEFAULT_FOLDER_UUID = '46072b6e-e720-45c6-b013-99ba27c1695a'

/** documents_domain_documentfolder (Meta.ordering = ["created_at", "uuid"]; unique Lower(name)) */
export interface DocumentFolder extends TimeStampedModel {
  uuid: string
  name: string
  version: number
}
export const FOLDER_ORDERING = 'created_at, uuid'

/** DocumentFolder.objects.get_or_create(pk=DEFAULT_FOLDER_UUID, defaults={"name": "JD tuyển dụng"}) -> pk */
export async function default_document_folder(): Promise<string> {
  const db = currentDb()
  const found = await db.query<{ uuid: string }>('SELECT uuid FROM documents_domain_documentfolder WHERE uuid = $1', [DEFAULT_FOLDER_UUID])
  if (found.rows[0]) return found.rows[0].uuid
  const at = now()
  await db.query(
    `INSERT INTO documents_domain_documentfolder (created_at, updated_at, uuid, name, version) VALUES ($1, $1, $2, $3, 1)
     ON CONFLICT (uuid) DO NOTHING`, [at, DEFAULT_FOLDER_UUID, 'JD tuyển dụng'])
  return DEFAULT_FOLDER_UUID
}

export const Document_Scope = {
  company: 'Toàn công ty',
  teams: 'Team',
  employees: 'Nhân sự cụ thể',
  hr_confidential: 'HR confidential',
} as const

/** documents_domain_document (Meta.ordering = ["-updated_at"]) */
export interface Document extends TimeStampedModel {
  uuid: string
  title: string
  description: string
  external_url: string
  category: string
  folder_id: string
  owner_id: string
  scope: keyof typeof Document_Scope
  archived_at: string | null
  archived_by_id: number | null
}
export const DOCUMENT_ORDERING = 'updated_at DESC'

/** documents_domain_documentversion (Meta.ordering = ["-number"]) */
export interface DocumentVersion extends TimeStampedModel {
  uuid: string
  document_id: string
  number: number
  note: string
  uploaded_by_id: number | null
  uploaded_by_name_snapshot: string
}

/** documents_domain_documentfile (Meta.ordering = ["created_at"]) */
export interface DocumentFile extends TimeStampedModel {
  uuid: string
  version_id: string
  original_name: string
  storage_key: string
  content_type: string
  size: number
}

export const DOCUMENT_SCOPE_CHOICES: [string, string][] = Object.entries(Document_Scope)

export const Document_get_scope_display = (d: Pick<Document, 'scope'>): string => Document_Scope[d.scope] ?? d.scope

/** Document.objects.create(...): Django defaults filled in (folder from default_document_folder()). */
export async function Document_create(o: {
  title: string; owner_id: string; scope: string; description?: string; external_url?: string; category?: string; folder_id?: string | null
}): Promise<Document> {
  const folder_id = o.folder_id ?? await default_document_folder()
  const at = now()
  return (await currentDb().query<Document>(
    `INSERT INTO documents_domain_document (created_at, updated_at, uuid, title, description, category, scope, archived_at, archived_by_id, owner_id, external_url, folder_id)
     VALUES ($1, $1, $2, $3, $4, $5, $6, NULL, NULL, $7, $8, $9) RETURNING *`,
    [at, randomUUID(), o.title, o.description ?? '', o.category ?? '', o.scope, o.owner_id, o.external_url ?? '', folder_id])).rows[0]
}

/** document.audience_teams.set(teams) / audience_employees.set(employees) */
export async function Document_set_audience(document: Pick<Document, 'uuid'>, o: { teams?: string[]; employees?: string[] }): Promise<void> {
  const db = currentDb()
  if (o.teams) {
    await db.query('DELETE FROM documents_domain_document_audience_teams WHERE document_id = $1 AND NOT (team_id = ANY($2::uuid[]))', [document.uuid, o.teams])
    for (const team of o.teams) {
      await db.query('INSERT INTO documents_domain_document_audience_teams (document_id, team_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [document.uuid, team])
    }
  }
  if (o.employees) {
    await db.query('DELETE FROM documents_domain_document_audience_employees WHERE document_id = $1 AND NOT (employee_id = ANY($2::uuid[]))', [document.uuid, o.employees])
    for (const employee of o.employees) {
      await db.query('INSERT INTO documents_domain_document_audience_employees (document_id, employee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [document.uuid, employee])
    }
  }
}

/** document.delete(): Django cascades versions -> files and the M2M rows. */
export async function Document_delete(document: Pick<Document, 'uuid'>): Promise<void> {
  const db = currentDb()
  await db.query('DELETE FROM documents_domain_documentfile WHERE version_id IN (SELECT uuid FROM documents_domain_documentversion WHERE document_id = $1)', [document.uuid])
  await db.query('DELETE FROM documents_domain_documentversion WHERE document_id = $1', [document.uuid])
  await db.query('DELETE FROM documents_domain_document_audience_teams WHERE document_id = $1', [document.uuid])
  await db.query('DELETE FROM documents_domain_document_audience_employees WHERE document_id = $1', [document.uuid])
  await db.query('DELETE FROM documents_domain_document WHERE uuid = $1', [document.uuid])
}
