// Port of leave_domain/access.py: which leave requests a user sees, reviews and edits.
import { currentDb, now } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import { REVIEW_LEADER_LEAVE, REVIEW_TEAM_LEAVE } from './capabilities.js'
import { type Employee } from '../people_domain/models.js'
import { type LeaveRequest, LeaveRequest_Status } from './models.js'
import { hr_followers_for, is_hr_follower, leader_ids_sql } from './routing.js'

type UserArg = Parameters<typeof get_actor_employee>[0]
const hasPerm = (user: UserArg, perm: string): boolean => typeof (user as any)?.hasPerm === 'function' && (user as any).hasPerm(perm)

/** visible_leave_queryset(user) as an SQL condition on leave_domain_leaverequest aliased `lr` (params from $1). */
export interface LeaveQuery { where: string; params: unknown[] }

export async function visible_leave_queryset(user: UserArg): Promise<LeaveQuery> {
  const actor = await get_actor_employee(user)
  const pool = await hr_followers_for(null)
  if (pool.some(f => f.uuid === actor.uuid)) return { where: 'TRUE', params: [] }
  const params: unknown[] = [actor.uuid]
  const scope = ['lr.requester_id = $1', 'lr.hr_follower_id = $1']
  // If only one listed follower is active, their own requests fall back to every other active HCNS person.
  if (pool.length === 1 && (await hr_followers_for(pool[0].uuid)).some(f => f.uuid === actor.uuid)) {
    params.push(pool[0].uuid)
    scope.push(`lr.requester_id = $${params.length}`)
  }
  const usesLeaders = hasPerm(user, REVIEW_TEAM_LEAVE) || hasPerm(user, REVIEW_LEADER_LEAVE)
  if (usesLeaders) params.push(REVIEW_TEAM_LEAVE)
  if (hasPerm(user, REVIEW_TEAM_LEAVE)) {
    scope.push(`(EXISTS (SELECT 1 FROM people_domain_teamleadership tl JOIN people_domain_team t ON t.uuid = tl.team_id
                        WHERE tl.team_id = lr.requester_team_id AND tl.leader_id = $1 AND t.is_active)
        AND EXISTS (SELECT 1 FROM people_domain_employee rq WHERE rq.uuid = lr.requester_id AND rq.team_id = lr.requester_team_id)
        AND NOT (lr.requester_id IN ${leader_ids_sql('$2')})
        AND (lr.assigned_approver_id = $1 OR lr.assigned_approver_id IS NULL))`)
  }
  // ADR-0182: the Trưởng nhóm of a Team with no Leader sees what its people sent them.
  if (actor.rank === 'captain' && actor.team_id) {
    params.push(actor.team_id)
    const team = `$${params.length}`
    scope.push(`(lr.assigned_approver_id = $1 AND lr.requester_team_id = ${team}
        AND EXISTS (SELECT 1 FROM people_domain_employee rq WHERE rq.uuid = lr.requester_id AND rq.team_id = ${team}))`)
  }
  if (hasPerm(user, REVIEW_LEADER_LEAVE)) {
    scope.push(`(lr.requester_id IN ${leader_ids_sql('$2')} AND (lr.assigned_approver_id = $1 OR lr.assigned_approver_id IS NULL))`)
    // ADR-0162: a Team with no Leader sends its requests straight to the CEO.
    scope.push(`(lr.requester_team_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM people_domain_teamleadership tl WHERE tl.team_id = lr.requester_team_id)
        AND (lr.assigned_approver_id = $1 OR lr.assigned_approver_id IS NULL))`)
  }
  return { where: `(${scope.join(' OR ')})`, params }
}

/** Rows of a LeaveQuery (plus an extra condition), ordered like Meta.ordering ['-created_at']. */
export async function leave_requests(q: LeaveQuery, extra = '', extraParams: unknown[] = []): Promise<LeaveRequest[]> {
  const r = await currentDb().query<LeaveRequest>(
    `SELECT lr.* FROM leave_domain_leaverequest lr WHERE ${q.where}${extra ? ` AND (${extra})` : ''} ORDER BY lr.created_at DESC`,
    [...q.params, ...extraParams])
  return r.rows
}

type LeaveLike = Pick<LeaveRequest, 'uuid' | 'requester_id' | 'requester_team_id' | 'assigned_approver_id'> & Partial<LeaveRequest>

export async function can_review_request(user: UserArg, leave_request: LeaveLike): Promise<boolean> {
  const actor = await get_actor_employee(user)
  if (leave_request.requester_id === actor.uuid || (leave_request.assigned_approver_id && leave_request.assigned_approver_id !== actor.uuid)) return false
  const db = currentDb()
  const requester = (await db.query<{ employment_status: string; identity_user_id: number | null; team_id: string | null; is_active: boolean | null }>(
    `SELECT e.employment_status, e.identity_user_id, e.team_id, u.is_active FROM people_domain_employee e
     LEFT JOIN auth_user u ON u.id = e.identity_user_id WHERE e.uuid = $1`, [leave_request.requester_id])).rows[0]
  if (!requester || !['official', 'probation'].includes(requester.employment_status) || !requester.identity_user_id || !requester.is_active) return false
  const isLeader = (await db.query(`SELECT 1 FROM people_domain_employee WHERE uuid = $1 AND uuid IN ${leader_ids_sql('$2')}`,
    [leave_request.requester_id, REVIEW_TEAM_LEAVE])).rows.length > 0
  if (isLeader) return hasPerm(user, REVIEW_LEADER_LEAVE)
  if (hasPerm(user, REVIEW_LEADER_LEAVE) && leave_request.requester_team_id && (await db.query(
    'SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 LIMIT 1', [leave_request.requester_team_id])).rows.length === 0) return true
  if (actor.rank === 'captain' && leave_request.assigned_approver_id === actor.uuid && actor.team_id
      && leave_request.requester_team_id === actor.team_id && requester.team_id === actor.team_id) return true // ADR-0182
  if (!hasPerm(user, REVIEW_TEAM_LEAVE) || leave_request.requester_id === actor.uuid || !leave_request.requester_team_id) return false
  const team = (await db.query<{ is_active: boolean }>('SELECT is_active FROM people_domain_team WHERE uuid = $1', [leave_request.requester_team_id])).rows[0]
  if (!team?.is_active || requester.team_id !== leave_request.requester_team_id) return false
  return (await db.query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2 LIMIT 1',
    [leave_request.requester_team_id, actor.uuid])).rows.length > 0
}

const vnToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(now())
/** Hủy đơn (18/12/2026): the sender, waiting or approved; the approver or the HR follower, approved only. From the first
 *  day of this month on, and a remote day only before it comes. `reviewer` = can_review_request when already known. */
export async function can_cancel_request(user: UserArg, leave_request: LeaveRequest, reviewer?: boolean, followers?: Employee[]): Promise<boolean> {
  const { status, kind, start_date } = leave_request, today = vnToday()
  if (status !== LeaveRequest_Status.PENDING && status !== LeaveRequest_Status.APPROVED) return false
  if (start_date < `${today.slice(0, 7)}-01` || (kind === 'remote' && start_date <= today)) return false
  const actor = await get_actor_employee(user)
  if (leave_request.requester_id === actor.uuid) return true
  if (status !== LeaveRequest_Status.APPROVED) return false
  if (followers ? followers.some(f => f.uuid === actor.uuid) : await is_hr_follower(actor.uuid, leave_request.requester_id)) return true
  return reviewer ?? can_review_request(user, leave_request)
}

export async function can_edit_request(user: UserArg, leave_request: Pick<LeaveRequest, 'requester_id' | 'status'>): Promise<boolean> {
  const actor = await get_actor_employee(user)
  return leave_request.requester_id === actor.uuid && leave_request.status === LeaveRequest_Status.PENDING
}
