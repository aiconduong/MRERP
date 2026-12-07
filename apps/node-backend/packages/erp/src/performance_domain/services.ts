// Port of performance_domain/services.py.
import { randomUUID } from 'node:crypto'
import { ApiError, atomic, currentDb, now, permissionDenied, validationError } from '@mrerp/core'
import type { RequestUser } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyDiv } from '../../../core/src/extra/crm-cpqc-py.js'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { audit } from '../people_domain/services.js'
import { OWN, REOPEN, can_manage, eligible_employees } from './access.js'
import type { PerformanceKPI, PerformanceReview } from './models.js'
import type { KPIData } from './serializers.js'

/** class Conflict(APIException): 409 "conflict". */
export const Conflict = (detail = 'Phiếu đã thay đổi. Hãy tải lại trước khi lưu.') => new ApiError(409, detail, 'conflict')

const isIntegrityError = (e: unknown): boolean => typeof (e as any)?.code === 'string' && (e as any).code.startsWith('23')
/** Python str.strip() */
const py_strip = (s: string) => s.replace(/^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/gu, '')

class EmployeeDoesNotExist extends Error {}

export async function create_review(user: RequestUser, employee_uuid: string, month: string): Promise<PerformanceReview> {
  const actor = await get_actor_employee(user)
  try {
    return await atomic(async () => {
      const db = currentDb()
      const employee = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [employee_uuid])).rows[0]
      if (!employee) throw new EmployeeDoesNotExist()
      if (!(await eligible_employees(user)).some(e => e.uuid === employee.uuid)) {
        throw permissionDenied('Chỉ đánh giá nhân sự đang làm việc trong Team mình lãnh đạo.')
      }
      const at = now()
      const review = (await db.query<PerformanceReview>(
        `INSERT INTO performance_domain_performancereview (created_at, updated_at, uuid, month, status, total_score, leader_comment, employee_feedback,
           finalized_at, acknowledged_at, version, employee_id, leader_id, team_id)
         VALUES ($1, $1, $2, $3, 'draft', NULL, '', '', NULL, NULL, 1, $4, $5, $6) RETURNING *`,
        [at, randomUUID(), month, employee.uuid, actor.uuid, employee.team_id])).rows[0]
      await audit({ actor: user, action: 'performance.review.created', target: review, target_type: 'PerformanceReview', changes: { month: String(month) } })
      return review
    })
  } catch (e) {
    if (e instanceof EmployeeDoesNotExist) throw permissionDenied('Nhân sự không nằm trong phạm vi đánh giá.')
    if (isIntegrityError(e)) throw Conflict('Nhân sự đã có phiếu đánh giá trong tháng này.')
    throw e
  }
}

async function kpis_of(review: Pick<PerformanceReview, 'uuid'>): Promise<PerformanceKPI[]> {
  return (await currentDb().query<PerformanceKPI>(
    'SELECT * FROM performance_domain_performancekpi WHERE review_id = $1 ORDER BY position ASC, uuid ASC', [review.uuid])).rows
}

export async function snapshot(review: PerformanceReview) {
  return {
    version: review.version,
    month: String(review.month),
    total_score: review.total_score !== null && review.total_score !== undefined ? String(review.total_score) : null,
    leader_comment: review.leader_comment,
    employee_feedback: review.employee_feedback,
    leader_uuid: String(review.leader_id),
    team_uuid: String(review.team_id),
    kpis: (await kpis_of(review)).map(k => ({
      title: k.title, description: k.description, weight: String(k.weight), completion: k.completion !== null ? String(k.completion) : null, comment: k.comment,
    })),
  }
}

async function add_revision(review: PerformanceReview, user: RequestUser, event: string, reason: string) {
  await currentDb().query(
    `INSERT INTO performance_domain_performancereviewrevision (uuid, event, reason, snapshot, created_at, actor_id, review_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [randomUUID(), event, reason, JSON.stringify(await snapshot(review)), now(), user.id, review.uuid])
}

const TITLES: Record<string, string> = {
  finalize: 'Đánh giá tháng đã chốt', reopen: 'Đánh giá được mở lại', acknowledge: 'Nhân sự đã xác nhận đánh giá',
}

/** @transaction.atomic change_review(user, review, data, command="update") */
export async function change_review(user: RequestUser, review: Pick<PerformanceReview, 'uuid'>, data: Record<string, any>, command = 'update'): Promise<PerformanceReview> {
  return atomic(async () => {
    const db = currentDb()
    const actor = await get_actor_employee(user)
    const locked = (await db.query<PerformanceReview>('SELECT * FROM performance_domain_performancereview WHERE uuid = $1 FOR UPDATE', [review.uuid])).rows[0]
    if (!locked) throw new Error('PerformanceReview matching query does not exist.')
    if ((command === 'update' || command === 'finalize') && !(await can_manage(user, locked))) {
      throw permissionDenied('Bạn không có quyền chấm phiếu này.')
    }
    if (command === 'reopen' && !user.hasPerm(REOPEN)) throw permissionDenied('Chỉ HR/CEO được mở lại phiếu.')
    if (command === 'acknowledge' && (!user.hasPerm(OWN) || locked.employee_id !== actor.uuid)) throw permissionDenied('Chỉ được xác nhận phiếu của mình.')
    if (data.version !== locked.version) throw Conflict()
    const at = now()
    if (command === 'update' || command === 'finalize') {
      if (locked.status !== 'draft') throw validationError('Phiếu đã chốt, cần HR/CEO mở lại.')
      if (command === 'update') {
        if ('leader_comment' in data) locked.leader_comment = data.leader_comment
        if ('kpis' in data) {
          await db.query('DELETE FROM performance_domain_performancekpi WHERE review_id = $1', [locked.uuid])
          const items = data.kpis as KPIData[]
          for (let i = 0; i < items.length; i++) {
            const item = items[i]
            await db.query(
              `INSERT INTO performance_domain_performancekpi (uuid, position, title, description, weight, completion, comment, review_id)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
              [randomUUID(), i, item.title, item.description ?? '', item.weight, item.completion ?? null, item.comment ?? '', locked.uuid])
          }
        }
      } else {
        const kpis = await kpis_of(locked)
        const weights = kpis.reduce((sum, k) => sum.add(PyDecimal.of(k.weight)), PyDecimal.of(0))
        if (!kpis.length || !weights.eq(100) || kpis.some(k => k.completion === null) || !py_strip(locked.leader_comment)) {
          throw validationError('Cần KPI có tổng trọng số 100, đầy đủ mức hoàn thành và nhận xét tổng kết.')
        }
        const total = kpis.reduce((sum, k) => sum.add(PyDecimal.of(k.weight).mul(PyDecimal.of(k.completion!))), PyDecimal.of(0))
        locked.total_score = pyDiv(total, PyDecimal.of(100)).quantize('0.01', 'ROUND_HALF_UP').toString()
        locked.status = 'finalized'
        locked.finalized_at = at.toISOString()
      }
      locked.leader_id = actor.uuid
    } else if (command === 'reopen') {
      if (locked.status === 'draft' || !py_strip(data.reason ?? '')) throw validationError('Chỉ mở lại phiếu đã chốt và phải nhập lý do.')
      await add_revision(locked, user, 'reopened', data.reason)
      locked.status = 'draft'
      locked.total_score = null
      locked.employee_feedback = ''
      locked.finalized_at = null
      locked.acknowledged_at = null
    } else if (command === 'acknowledge') {
      if (locked.status !== 'finalized') throw validationError('Chỉ xác nhận phiếu đã chốt, chưa xác nhận.')
      locked.employee_feedback = data.employee_feedback ?? ''
      locked.status = 'acknowledged'
      locked.acknowledged_at = at.toISOString()
    }
    locked.version += 1
    const saved = (await db.query<PerformanceReview>(
      `UPDATE performance_domain_performancereview SET status = $1, total_score = $2, leader_comment = $3, employee_feedback = $4,
         finalized_at = $5, acknowledged_at = $6, version = $7, leader_id = $8, updated_at = $9 WHERE uuid = $10 RETURNING *`,
      [locked.status, locked.total_score, locked.leader_comment, locked.employee_feedback, locked.finalized_at, locked.acknowledged_at,
        locked.version, locked.leader_id, now(), locked.uuid])).rows[0]
    if (command === 'finalize') await add_revision(saved, user, 'finalized', '')
    if (command === 'finalize' || command === 'reopen' || command === 'acknowledge') {
      const { notify } = await import('../dashboard_domain/services.js')
      const recipient = command === 'acknowledge' ? saved.leader_id : saved.employee_id
      await notify({
        recipient: { uuid: recipient }, kind: 'performance', title: TITLES[command], body: String(saved.month), target_type: 'performance',
        target_uuid: saved.uuid, deduplication_key: `performance:${saved.uuid}:${command}:${saved.version}`,
      })
    }
    await audit({ actor: user, action: `performance.review.${command}`, target: saved, target_type: 'PerformanceReview', changes: { version: saved.version } })
    return saved
  })
}
