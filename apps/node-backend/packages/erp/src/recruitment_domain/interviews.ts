// Port of recruitment_domain/interviews.py: interview schedule/notes with optimistic version, and the recruitment
// notifications to the people who may act on them.
import {
  ApiError, type Errors, type RequestUser, atomic, authUser, charField, currentDb, intField, now, permissionDenied, validationError,
} from '@mrerp/core'
import { py_strip } from '../people_domain/employee_codes.js'
import type { Employee } from '../people_domain/models.js'
import { audit } from '../people_domain/services.js'
import { require_team_access } from './access.js'
import { APPROVE_REQUEST, MANAGE_CANDIDATES } from './capabilities.js'
import type { Application, JobOpening } from './models.js'
import { dateTimeField, requireMapping } from './serializers.js'

type NotifyManyFn = (o: {
  recipients: Employee[]; kind: string; title: string; body: string; target_type: string; target_uuid?: string | null; key_prefix?: string | null
}) => Promise<unknown>

/** Test seam: dashboard_domain.services.notify_many (loaded lazily, until that module is ported). */
export const _deps: { notify_many: NotifyManyFn | null } = { notify_many: null }

async function notify_many(o: Parameters<NotifyManyFn>[0]): Promise<unknown> {
  if (_deps.notify_many) return _deps.notify_many(o)
  const mod: any = await import('../dashboard_domain/services.js' as string)
  return mod.notify_many(o)
}

export interface InterviewData { version: number; interview_at: string | null; interviewer_name: string; recruiter_note: string }

export const InterviewSerializer = {
  validate(raw: unknown): InterviewData {
    const data = requireMapping(raw)
    const errors: Errors = {}
    const out = {
      version: intField(data, 'version', errors, { min: 1 }) as number,
      interview_at: dateTimeField(data, 'interview_at', errors, { required: true, allowNull: true }) as string | null,
      interviewer_name: charField(data, 'interviewer_name', errors, { maxLength: 160, allowBlank: true }) as string,
      recruiter_note: charField(data, 'recruiter_note', errors, { maxLength: 2000, allowBlank: true }) as string,
    }
    if (Object.keys(errors).length) throw validationError(errors)
    if (out.interview_at && !py_strip(out.interviewer_name)) {
      throw validationError({ interviewer_name: 'Nhập tên người phụ trách phỏng vấn.' })
    }
    return out
  },
}

/** class InterviewConflict(APIException): status 409, default code "error". */
export const InterviewConflict = () => new ApiError(409, 'Hồ sơ đã thay đổi. Tải lại trước khi lưu.', 'error')

/** @transaction.atomic update_interview(user, application, data) */
export async function update_interview(user: RequestUser, application: Application, data: InterviewData): Promise<Application> {
  return atomic(async () => {
    const db = currentDb()
    const opening = (await db.query<JobOpening>('SELECT * FROM recruitment_domain_jobopening WHERE uuid = $1', [application.opening_id])).rows[0]
    await require_team_access(user, opening.team_id)
    if (!user.hasPerm(MANAGE_CANDIDATES)) throw permissionDenied('Bạn không có quyền quản lý ứng viên.')
    const locked = (await db.query<Application>('SELECT * FROM recruitment_domain_application WHERE uuid = $1 FOR UPDATE', [application.uuid])).rows[0]
    if (locked.version !== data.version) throw InterviewConflict()
    const candidate = (await db.query<{ anonymized_at: string | null }>('SELECT anonymized_at FROM recruitment_domain_candidate WHERE uuid = $1', [locked.candidate_id])).rows[0]
    if (candidate.anonymized_at || ['hired', 'rejected'].includes(locked.stage)) {
      throw validationError('Hồ sơ đã kết thúc; không sửa lịch phỏng vấn/ghi chú.')
    }
    const updated = (await db.query<Application>(
      `UPDATE recruitment_domain_application SET interview_at = $1, interviewer_name = $2, recruiter_note = $3, version = $4, updated_at = $5
       WHERE uuid = $6 RETURNING *`,
      [data.interview_at, data.interviewer_name, data.recruiter_note, locked.version + 1, now(), locked.uuid])).rows[0]
    await audit({
      actor: user, action: 'recruitment.application.interview_updated', target: updated, target_type: 'Application',
      changes: { version: updated.version, scheduled: !!updated.interview_at, note: updated.recruiter_note ? 'provided' : 'empty' },
    })
    return updated
  })
}

export async function notify_recruitment_owners(team_id: string, title: string, target: string, approval = false): Promise<void> {
  const capability = approval ? APPROVE_REQUEST : MANAGE_CANDIDATES
  const db = currentDb()
  const employees = (await db.query<Employee>(
    `SELECT e.* FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id
     WHERE e.employment_status IN ('probation', 'official') AND u.is_active ORDER BY e.employee_code`)).rows
  const leaders = new Set((await db.query<{ leader_id: string }>(
    'SELECT leader_id FROM people_domain_teamleadership WHERE team_id = $1', [team_id])).rows.map(r => r.leader_id))
  const recipients: Employee[] = []
  for (const e of employees) {
    const userRow = (await db.query('SELECT * FROM auth_user WHERE id = $1', [e.identity_user_id])).rows[0]
    const user = await authUser(db, userRow)
    if (user.hasPerm(capability) && (leaders.has(e.uuid) || user.hasPerm('recruitment_domain.view_company_recruitment'))) recipients.push(e)
  }
  await notify_many({
    recipients, kind: 'recruitment', title, body: 'Mở Tuyển dụng để xử lý trong phạm vi được cấp quyền.',
    target_type: 'recruitment', target_uuid: target, key_prefix: `recruitment:${title}:${target}`,
  })
}
