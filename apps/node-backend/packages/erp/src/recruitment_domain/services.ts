// Port of recruitment_domain/services.py: hiring requests (draft -> pending -> approved/rejected), openings, the
// candidate pipeline, conversion to a probation employee, CV attachments and the 6-month anonymization.
import { randomUUID } from 'node:crypto'
import {
  ApiError, type RequestUser, type UploadedFile, atomic, currentDb, localDate, now, permissionDenied, validationError,
} from '@mrerp/core'
import { tsKey } from '../../../core/src/extra/crm-facebook-helpers.js'
import { delete_stored_file } from '../config/file_storage.js'
import { py_strip } from '../people_domain/employee_codes.js'
import type { Employee, Team } from '../people_domain/models.js'
import { audit, create_probation_employee } from '../people_domain/services.js'
import { require_team_access } from './access.js'
import { APPROVE_REQUEST, CONVERT_CANDIDATE, CREATE_REQUEST, MANAGE_CANDIDATES, VIEW_COMPANY_RECRUITMENT } from './capabilities.js'
import { notify_recruitment_owners } from './interviews.js'
import { jd_content, select_jd } from './jd.js'
import {
  type Application, type Candidate, type CandidateAttachment, type HiringRequest, HiringRequest_get_status_display, type JDDocument,
  type JobOpening,
} from './models.js'
import { require_static_jd } from './static_jds.js'
import { save_cv } from './uploads.js'

type NotifyFn = (o: {
  recipient: Employee; kind: string; title: string; body: string; target_type: string; target_uuid?: string | null; deduplication_key?: string | null
}) => Promise<unknown>

/** Test seam: dashboard_domain.services.notify (loaded lazily, until that module is ported). */
export const _deps: { notify: NotifyFn | null } = { notify: null }

async function notify(o: Parameters<NotifyFn>[0]): Promise<unknown> {
  if (_deps.notify) return _deps.notify(o)
  const mod: any = await import('../dashboard_domain/services.js' as string)
  return mod.notify(o)
}

export const ALLOWED_TRANSITIONS: Record<string, Set<string>> = {
  new: new Set(['screening', 'rejected']),
  screening: new Set(['interview', 'rejected']),
  interview: new Set(['hired', 'rejected']),
  hired: new Set(),
  rejected: new Set(),
}

// ---------------------------------------------------------------- small helpers

/** Python str[:n] (code points). */
const head = (s: string, n: number) => Array.from(s).slice(0, n).join('')

/** django.utils.text.slugify */
export function slugify(value: unknown): string {
  let s = String(value).normalize('NFKD').replace(/[^\x00-\x7f]/g, '')
  s = s.toLowerCase().replace(/[^\w\s\x1c-\x1f-]/g, '')
  return s.replace(/[-\s\x1c-\x1f]+/g, '-').replace(/^[-_]+|[-_]+$/g, '')
}

/** Model.objects.create(**row) */
async function insert<T>(table: string, row: Record<string, unknown>): Promise<T> {
  const cols = Object.keys(row)
  const r = await currentDb().query<T>(
    `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, cols.map(c => row[c]))
  return r.rows[0]
}

async function one<T>(sql: string, params: unknown[]): Promise<T> {
  const r = await currentDb().query<T>(sql, params)
  if (!r.rows[0]) throw new Error('matching query does not exist.')
  return r.rows[0]
}

const openingRow = (uuid: string) => one<JobOpening>('SELECT * FROM recruitment_domain_jobopening WHERE uuid = $1', [uuid])

async function jdDocument(uuid: string): Promise<JDDocument> {
  return one<JDDocument>(
    'SELECT uuid, title, external_url, category, scope, archived_at, owner_id FROM documents_domain_document WHERE uuid = $1', [uuid])
}

// ---------------------------------------------------------------- services

export async function _create_opening(hiring_request: HiringRequest): Promise<JobOpening> {
  const found = (await currentDb().query<JobOpening>('SELECT * FROM recruitment_domain_jobopening WHERE hiring_request_id = $1', [hiring_request.uuid])).rows[0]
  if (found) return found
  const at = now()
  return insert<JobOpening>('recruitment_domain_jobopening', {
    created_at: at, updated_at: at, uuid: randomUUID(), title: hiring_request.title, status: 'open',
    hiring_request_id: hiring_request.uuid, team_id: hiring_request.team_id, closed_at: null, published_at: null, slug: null,
  })
}

export async function create_hiring_request(o: {
  actor_user: RequestUser; team: Pick<Team, 'uuid'>; title: string; headcount: number; justification?: string; utilization_plan?: string
  jd_document?: string | null; submit?: boolean
}): Promise<HiringRequest> {
  const { actor_user, team, title, headcount } = o
  const justification = o.justification ?? '', utilization_plan = o.utilization_plan ?? ''
  const db = currentDb()
  const actor = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [actor_user.id])).rows[0]
  if (!actor) throw new Error('User has no employee_profile.')
  await require_team_access(actor_user, team.uuid)
  const company_scope = actor_user.hasPerm(VIEW_COMPANY_RECRUITMENT)
  if (!company_scope && !(await db.query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2', [team.uuid, actor.uuid])).rows.length) {
    throw permissionDenied('Leader chỉ được tạo yêu cầu tuyển cho Team mình lãnh đạo.')
  }
  return atomic(async () => {
    const auto_approved = false
    const jd = o.jd_document ? await select_jd(actor_user, o.jd_document) : null
    const at = now()
    const hiring_request = await insert<HiringRequest>('recruitment_domain_hiringrequest', {
      created_at: at, updated_at: at, uuid: randomUUID(), title: jd ? head(jd.title, 160) : title, headcount, justification,
      status: 'draft', review_note: '', reviewed_at: null, requester_id: actor.uuid, reviewer_id: null, team_id: team.uuid, benefits: '',
      deadline: null, description: jd ? await jd_content(jd) : '', employment_type: '', location: '', requirements: '', utilization_plan,
      jd_document_id: jd ? jd.uuid : null, jd_url: jd ? jd.external_url : '',
    })
    await audit({
      actor: actor_user, action: 'recruitment.request.created', target: hiring_request, target_type: 'HiringRequest',
      changes: { team_uuid: String(team.uuid), headcount, auto_approved },
    })
    return o.submit ? edit_request(actor_user, hiring_request, null, true) : hiring_request
  })
}

export async function review_hiring_request(o: { actor_user: RequestUser; hiring_request: HiringRequest; decision: string; note: string }): Promise<HiringRequest> {
  const { actor_user, hiring_request, decision, note } = o
  await require_team_access(actor_user, hiring_request.team_id)
  if (!actor_user.hasPerm(APPROVE_REQUEST)) throw permissionDenied('Bạn không có quyền duyệt yêu cầu tuyển dụng.')
  if (hiring_request.status !== 'pending') throw validationError({ status: 'Chỉ yêu cầu đang chờ mới được duyệt.' })
  if (!['approved', 'rejected'].includes(decision)) throw validationError({ decision: 'Quyết định không hợp lệ.' })
  return atomic(async () => {
    const db = currentDb()
    const locked0 = await one<HiringRequest>('SELECT * FROM recruitment_domain_hiringrequest WHERE uuid = $1 FOR UPDATE', [hiring_request.uuid])
    if (locked0.status !== 'pending') throw validationError({ status: 'Yêu cầu đã được xử lý.' })
    const at = now()
    const locked = (await db.query<HiringRequest>(
      `UPDATE recruitment_domain_hiringrequest SET status = $1, reviewer_id = $2, review_note = $3, reviewed_at = $4, updated_at = $4
       WHERE uuid = $5 RETURNING *`, [decision, actor_user.id, py_strip(note), at, locked0.uuid])).rows[0]
    if (decision === 'approved') {
      await validate_publishable(locked)
      const opening = await _create_opening(locked)
      const slug = `${slugify(locked.title) || 'job'}-${opening.uuid.replace(/-/g, '').slice(0, 12)}`
      await db.query('UPDATE recruitment_domain_jobopening SET slug = $1, published_at = $2, updated_at = $2 WHERE uuid = $3', [slug, now(), opening.uuid])
    }
    const requester = await one<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [locked.requester_id])
    await notify({
      recipient: requester, kind: 'recruitment', title: 'Yêu cầu tuyển dụng đã được xử lý',
      body: `${locked.title}: ${HiringRequest_get_status_display(locked)}`, target_type: 'recruitment', target_uuid: locked.uuid,
    })
    await audit({
      actor: actor_user, action: 'recruitment.request.reviewed', target: locked, target_type: 'HiringRequest',
      changes: { decision, note: py_strip(note) ? 'provided' : 'empty' },
    })
    return locked
  })
}

export async function create_application(o: {
  actor_user: RequestUser; opening: JobOpening; full_name: string; email?: string; phone?: string; source?: string
}): Promise<Application> {
  const { actor_user, opening, full_name } = o
  await require_team_access(actor_user, opening.team_id)
  if (!actor_user.hasPerm(MANAGE_CANDIDATES)) throw permissionDenied('Bạn không có quyền quản lý ứng viên.')
  if (opening.status !== 'open') throw validationError({ opening_uuid: 'Vị trí tuyển dụng đã đóng.' })
  return atomic(async () => {
    const at = now()
    const candidate = await insert<Candidate>('recruitment_domain_candidate', {
      created_at: at, updated_at: at, uuid: randomUUID(), full_name, email: o.email ?? '', phone: o.phone ?? '', source: o.source ?? '', anonymized_at: null,
    })
    const application = await insert<Application>('recruitment_domain_application', {
      created_at: at, updated_at: at, uuid: randomUUID(), stage: 'new', retention_until: null, version: 1, candidate_id: candidate.uuid,
      converted_employee_id: null, created_by_id: actor_user.id, opening_id: opening.uuid, consent_at: null, introduction: '',
      interview_at: null, interviewer_name: '', recruiter_note: '',
    })
    await audit({
      actor: actor_user, action: 'recruitment.application.created', target: application, target_type: 'Application',
      changes: { opening_uuid: String(opening.uuid), candidate_pii: 'stored_not_logged' },
    })
    await notify_recruitment_owners(opening.team_id, 'Hồ sơ ứng tuyển mới', application.uuid)
    return application
  })
}

export async function transition_application(o: { actor_user: RequestUser; application: Application; to_stage: string; note: string }): Promise<Application> {
  const { actor_user, application, to_stage, note } = o
  const opening = await openingRow(application.opening_id)
  await require_team_access(actor_user, opening.team_id)
  if (!actor_user.hasPerm(MANAGE_CANDIDATES)) throw permissionDenied('Bạn không có quyền thay đổi pipeline.')
  if (!(ALLOWED_TRANSITIONS[application.stage] ?? new Set()).has(to_stage)) throw validationError({ stage: 'Chuyển trạng thái pipeline không hợp lệ.' })
  return atomic(async () => {
    const db = currentDb()
    const locked = await one<Application>('SELECT * FROM recruitment_domain_application WHERE uuid = $1 FOR UPDATE', [application.uuid])
    if (!(ALLOWED_TRANSITIONS[locked.stage] ?? new Set()).has(to_stage)) throw validationError({ stage: 'Pipeline đã thay đổi. Hãy tải lại.' })
    const previous = locked.stage
    const at = now()
    const retention_until = to_stage === 'rejected' ? new Date(at.getTime() + 183 * 86_400_000) : null
    const updated = (await db.query<Application>(
      `UPDATE recruitment_domain_application SET stage = $1, version = $2, retention_until = $3, updated_at = $4 WHERE uuid = $5 RETURNING *`,
      [to_stage, locked.version + 1, retention_until, at, locked.uuid])).rows[0]
    await insert('recruitment_domain_applicationtransition', {
      uuid: randomUUID(), from_stage: previous, to_stage, note: py_strip(note), created_at: now(), actor_id: actor_user.id, application_id: updated.uuid,
    })
    await audit({
      actor: actor_user, action: 'recruitment.application.transitioned', target: updated, target_type: 'Application',
      changes: { from: previous, to: to_stage, note: py_strip(note) ? 'provided' : 'empty' },
    })
    return updated
  })
}

export async function convert_application(o: {
  actor_user: RequestUser; application: Application; employee_code: string; create_account: boolean; username?: string
}): Promise<[Employee, string | null]> {
  const { actor_user, application, employee_code, create_account } = o
  const opening = await openingRow(application.opening_id)
  await require_team_access(actor_user, opening.team_id)
  if (!actor_user.hasPerm(CONVERT_CANDIDATE)) throw permissionDenied('Bạn không có quyền chuyển ứng viên thành nhân sự.')
  if (application.stage !== 'hired') throw validationError({ stage: 'Chỉ ứng viên ở trạng thái Đã tuyển mới được chuyển.' })
  if (application.converted_employee_id) throw validationError({ application: 'Ứng viên đã được chuyển thành nhân sự.' })
  return atomic(async () => {
    const db = currentDb()
    const locked = await one<Application>('SELECT * FROM recruitment_domain_application WHERE uuid = $1 FOR UPDATE', [application.uuid])
    if (locked.converted_employee_id || locked.stage !== 'hired') throw validationError({ application: 'Application không còn hợp lệ để chuyển.' })
    const candidate = await one<Candidate>('SELECT * FROM recruitment_domain_candidate WHERE uuid = $1', [locked.candidate_id])
    const lockedOpening = await openingRow(locked.opening_id)
    const [created, temporary_password] = await create_probation_employee({
      actor: actor_user, employee_code, create_account, username: o.username ?? '',
    })
    const employee = (await db.query<Employee>(
      'UPDATE people_domain_employee SET display_name = $1, job_title = $2, team_id = $3, updated_at = $4 WHERE uuid = $5 RETURNING *',
      [candidate.full_name, lockedOpening.title, lockedOpening.team_id, now(), created.uuid])).rows[0]
    // ADR-0161: the opening title is the person's job title, and a job title carries rights.
    const { assert_may_give_roles, sync_role_groups } = await import('../people_domain/roles.js')
    await assert_may_give_roles(actor_user, { ...employee, job_title: '' }, employee)
    await sync_role_groups(employee)
    const updated = (await db.query<Application>(
      'UPDATE recruitment_domain_application SET converted_employee_id = $1, version = $2, updated_at = $3 WHERE uuid = $4 RETURNING *',
      [employee.uuid, locked.version + 1, now(), locked.uuid])).rows[0]
    await audit({
      actor: actor_user, action: 'recruitment.application.converted', target: updated, target_type: 'Application',
      changes: { employee_uuid: String(employee.uuid), account_created: create_account },
    })
    return [employee, temporary_password] as [Employee, string | null]
  })
}

export async function add_application_attachments(o: { actor_user: RequestUser; application: Application; uploaded_files: UploadedFile[] }): Promise<CandidateAttachment[]> {
  const { actor_user, application, uploaded_files } = o
  const opening = await openingRow(application.opening_id)
  await require_team_access(actor_user, opening.team_id)
  if (!actor_user.hasPerm(MANAGE_CANDIDATES)) throw permissionDenied('Bạn không có quyền tải CV.')
  const count = (await currentDb().query<{ n: number }>(
    'SELECT count(*)::int AS n FROM recruitment_domain_candidateattachment WHERE application_id = $1', [application.uuid])).rows[0].n
  if (count + uploaded_files.length > 5) throw validationError({ attachments: 'Mỗi hồ sơ ứng viên có tối đa 5 file.' })
  const created: CandidateAttachment[] = []
  const stored_keys: string[] = []
  try {
    await atomic(async () => {
      for (const uploaded_file of uploaded_files) {
        const metadata = await save_cv(uploaded_file)
        stored_keys.push(metadata.storage_key)
        const at = now()
        created.push(await insert<CandidateAttachment>('recruitment_domain_candidateattachment', {
          created_at: at, updated_at: at, uuid: randomUUID(), ...metadata, application_id: application.uuid, uploaded_by_id: actor_user.id,
        }))
      }
      await audit({ actor: actor_user, action: 'recruitment.attachments.added', target: application, target_type: 'Application', changes: { count: created.length } })
    })
  } catch (e) {
    for (const storage_key of stored_keys) await delete_stored_file(storage_key)
    throw e
  }
  return created
}

export async function anonymize_expired_candidates(): Promise<number> {
  const applications = (await currentDb().query<Application>(
    `SELECT a.* FROM recruitment_domain_application a JOIN recruitment_domain_candidate c ON c.uuid = a.candidate_id
     WHERE a.stage = 'rejected' AND a.retention_until <= $1 AND c.anonymized_at IS NULL ORDER BY a.created_at DESC`, [now()])).rows
  let count = 0
  for (const application of applications) {
    const done = await atomic(async () => {
      const db = currentDb()
      const candidate = await one<Candidate>('SELECT * FROM recruitment_domain_candidate WHERE uuid = $1 FOR UPDATE', [application.candidate_id])
      if (candidate.anonymized_at) return false
      const attachments = (await db.query<CandidateAttachment>(
        'SELECT * FROM recruitment_domain_candidateattachment WHERE application_id = $1 ORDER BY created_at', [application.uuid])).rows
      for (const attachment of attachments) await delete_stored_file(attachment.storage_key)
      await db.query('DELETE FROM recruitment_domain_candidateattachment WHERE application_id = $1', [application.uuid])
      // save(update_fields=[introduction, interview_at, interviewer_name, recruiter_note]): updated_at is not written.
      await db.query(
        `UPDATE recruitment_domain_application SET introduction = '', interview_at = NULL, interviewer_name = '', recruiter_note = '' WHERE uuid = $1`,
        [application.uuid])
      await db.query(`UPDATE recruitment_domain_applicationtransition SET note = '' WHERE application_id = $1`, [application.uuid])
      await db.query(
        `UPDATE recruitment_domain_candidate SET full_name = $1, email = '', phone = '', anonymized_at = $2, updated_at = $2 WHERE uuid = $3`,
        ['Ứng viên đã ẩn danh', now(), candidate.uuid])
      return true
    })
    if (done) count += 1
  }
  return count
}

export async function validate_publishable(item: HiringRequest): Promise<void> {
  // ADR-0153: without a JD the position name is enough; the other fields stay optional and show on the post when filled.
  let required = ['title']
  if (item.jd_document_id && item.jd_url) {
    const doc = await jdDocument(item.jd_document_id)
    if (doc.archived_at || doc.scope !== 'company' || doc.category !== 'JD MRECOM') {
      throw validationError({ jd_document: 'JD đã lưu trữ hoặc thay đổi phạm vi. Chọn lại JD.' })
    }
    require_static_jd(item.jd_url)
    required = ['title']
  }
  const missing: Record<string, string> = {}
  for (const field of required) if (!(item as any)[field]) missing[field] = 'Bắt buộc trước khi gửi duyệt.'
  if (item.deadline && item.deadline < localDate(now())) missing.deadline = 'Hạn nhận hồ sơ phải từ hôm nay trở đi.'
  if (Object.keys(missing).length) throw validationError(missing)
}

const SAVE_COLUMNS = [
  'title', 'headcount', 'justification', 'status', 'review_note', 'reviewed_at', 'requester_id', 'reviewer_id', 'team_id', 'benefits', 'deadline',
  'description', 'employment_type', 'location', 'requirements', 'utilization_plan', 'jd_document_id', 'jd_url',
] as const

/** @transaction.atomic edit_request(user, item, data=None, submit=False) */
export async function edit_request(user: RequestUser, item: HiringRequest, data: Record<string, unknown> | null = null, submit = false): Promise<HiringRequest> {
  return atomic(async () => {
    const db = currentDb()
    await require_team_access(user, item.team_id)
    if (!user.hasPerm(CREATE_REQUEST)) throw permissionDenied('Bạn không có quyền tạo yêu cầu tuyển.')
    const locked = await one<HiringRequest>('SELECT * FROM recruitment_domain_hiringrequest WHERE uuid = $1 FOR UPDATE', [item.uuid])
    if (locked.status !== 'draft') throw validationError({ status: 'Chỉ bản nháp được sửa hoặc gửi duyệt.' })
    for (const [key, value] of Object.entries(data ?? {})) {
      if (key === 'jd_document') {
        const jd = value ? await select_jd(user, value as string) : null
        locked.jd_document_id = jd ? jd.uuid : null
        locked.jd_url = jd ? jd.external_url : ''
        locked.description = jd ? await jd_content(jd) : ''
        continue
      }
      ;(locked as any)[key] = value
    }
    if (locked.jd_document_id) {
      const jd = await jdDocument(locked.jd_document_id)
      locked.title = head(jd.title, 160)
      // The selected source, not a client-authored replacement, supplies the JD.
      if (data && 'jd_document' in data) locked.description = await jd_content(jd)
    }
    if (submit) {
      await validate_publishable(locked)
      locked.status = 'pending'
    }
    const at = now()
    const saved = (await db.query<HiringRequest>(
      `UPDATE recruitment_domain_hiringrequest SET ${SAVE_COLUMNS.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_at = $${SAVE_COLUMNS.length + 1}
       WHERE uuid = $${SAVE_COLUMNS.length + 2} RETURNING *`,
      [...SAVE_COLUMNS.map(c => (locked as any)[c]), at, locked.uuid])).rows[0]
    if (submit) await notify_recruitment_owners(saved.team_id, 'Yêu cầu tuyển cần duyệt', saved.uuid, true)
    await audit({
      actor: user, action: submit ? 'recruitment.request.submitted' : 'recruitment.request.updated', target: saved, target_type: 'HiringRequest',
      changes: { fields: Object.keys(data ?? {}) },
    })
    return saved
  })
}

/** @transaction.atomic close_opening(user, item) */
export async function close_opening(user: RequestUser, item: JobOpening): Promise<JobOpening> {
  return atomic(async () => {
    await require_team_access(user, item.team_id)
    if (!user.hasPerm(MANAGE_CANDIDATES)) throw permissionDenied('Bạn không có quyền đóng tin.')
    const locked = await one<JobOpening>('SELECT * FROM recruitment_domain_jobopening WHERE uuid = $1 FOR UPDATE', [item.uuid])
    const at = now()
    const saved = (await currentDb().query<JobOpening>(
      `UPDATE recruitment_domain_jobopening SET status = 'closed', closed_at = $1, updated_at = $1 WHERE uuid = $2 RETURNING *`, [at, locked.uuid])).rows[0]
    await audit({ actor: user, action: 'recruitment.opening.closed', target: saved, target_type: 'JobOpening', changes: {} })
    return saved
  })
}

/** @transaction.atomic renew_opening(user, item, *, deadline, expected_updated_at) */
export async function renew_opening(user: RequestUser, item: JobOpening, o: { deadline: string; expected_updated_at: string | Date }): Promise<JobOpening> {
  const { deadline, expected_updated_at } = o
  return atomic(async () => {
    const db = currentDb()
    await require_team_access(user, item.team_id)
    if (!user.hasPerm(MANAGE_CANDIDATES)) throw permissionDenied('Bạn không có quyền gia hạn tin.')
    const locked = await one<JobOpening>('SELECT * FROM recruitment_domain_jobopening WHERE uuid = $1 FOR UPDATE', [item.uuid])
    const hiring = await one<HiringRequest>('SELECT * FROM recruitment_domain_hiringrequest WHERE uuid = $1 FOR UPDATE', [locked.hiring_request_id])
    if (tsKey(locked.updated_at) !== tsKey(expected_updated_at)) {
      // APIException("...") with status_code 409: default code "error".
      throw new ApiError(409, 'Tin đã thay đổi. Tải lại rồi thử lại.', 'error')
    }
    if (!locked.slug || !locked.published_at || hiring.status !== 'approved') {
      throw validationError({ opening: 'Chỉ gia hạn tin đã được duyệt và xuất bản.' })
    }
    if (deadline < localDate(now()) || (hiring.deadline && deadline <= hiring.deadline)) {
      throw validationError({ deadline: 'Hạn mới phải từ hôm nay và sau hạn cũ.' })
    }
    const previous = hiring.deadline
    await db.query('UPDATE recruitment_domain_hiringrequest SET deadline = $1, updated_at = $2 WHERE uuid = $3', [deadline, now(), hiring.uuid])
    const saved = (await db.query<JobOpening>(
      `UPDATE recruitment_domain_jobopening SET status = 'open', closed_at = NULL, updated_at = $1 WHERE uuid = $2 RETURNING *`, [now(), locked.uuid])).rows[0]
    await audit({
      actor: user, action: 'recruitment.opening.renewed', target: saved, target_type: 'JobOpening',
      changes: { previous_deadline: previous === null ? 'None' : String(previous), deadline: String(deadline) },
    })
    return saved
  })
}
