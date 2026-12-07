// Port of documents_domain/access.py. Querysets are SQL conditions ({where, params}, params from $1) on
// documents_domain_document aliased d, or documents_domain_documentfolder aliased f; TRUE means every row.
import { type RequestUser, currentDb, permissionDenied } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { MANAGE_ALL_DOCUMENTS, VIEW_COMPANY_DOCUMENTS, VIEW_DOCUMENTS, VIEW_HR_CONFIDENTIAL } from './capabilities.js'
import type { Document } from './models.js'

export interface Query { where: string; params: unknown[] }

type User = RequestUser

/** TeamLeadership.objects.filter(leader=actor).values_list("team_id", flat=True) */
export async function led_team_ids(actor: Pick<Employee, 'uuid'>): Promise<string[]> {
  const r = await currentDb().query<{ team_id: string }>('SELECT team_id FROM people_domain_teamleadership WHERE leader_id = $1', [actor.uuid])
  return r.rows.map(x => x.team_id)
}

export async function visible_documents(user: User, o: { include_archived?: boolean } = {}): Promise<Query> {
  const include_archived = o.include_archived ?? false
  const actor = await get_actor_employee(user)
  if (user.hasPerm(VIEW_COMPANY_DOCUMENTS)) return include_archived ? { where: 'TRUE', params: [] } : { where: 'd.archived_at IS NULL', params: [] }
  const params: unknown[] = [actor.uuid]
  const scope = [
    "d.scope = 'company'",
    'd.uuid IN (SELECT ae.document_id FROM documents_domain_document_audience_employees ae WHERE ae.employee_id = $1)',
  ]
  if (actor.team_id) {
    params.push(actor.team_id)
    scope.push(`d.uuid IN (SELECT tm.document_id FROM documents_domain_document_audience_teams tm WHERE tm.team_id = $${params.length})`)
  }
  if (user.hasPerm(VIEW_HR_CONFIDENTIAL)) scope.push("d.scope = 'hr_confidential'")
  scope.push('d.owner_id = $1')
  let where = `(${scope.join(' OR ')})`
  if (include_archived) {
    if (user.hasPerm(MANAGE_ALL_DOCUMENTS)) return { where, params }
    where += ' AND (d.archived_at IS NULL OR d.owner_id = $1)'
  } else {
    where += ' AND d.archived_at IS NULL'
  }
  return { where, params }
}

export async function can_manage_document(user: User, document: Pick<Document, 'owner_id'>): Promise<boolean> {
  const actor = await get_actor_employee(user)
  return user.hasPerm(MANAGE_ALL_DOCUMENTS) || document.owner_id === actor.uuid
}

export async function visible_folders(user: User, o: { include_archived?: boolean } = {}): Promise<Query> {
  await get_actor_employee(user)
  if (!user.hasPerm(VIEW_DOCUMENTS)) throw permissionDenied('Bạn không có quyền xem tài liệu.')
  if (user.hasPerm(MANAGE_ALL_DOCUMENTS)) return { where: 'TRUE', params: [] }
  const docs = await visible_documents(user, o)
  return { where: `f.uuid IN (SELECT d.folder_id FROM documents_domain_document d WHERE ${docs.where})`, params: docs.params }
}
