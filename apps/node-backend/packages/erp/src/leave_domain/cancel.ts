// Hủy đơn (mockup approved 18/12/2026). Who may cancel is can_cancel_request (access.ts). Cancelling only changes the
// request: Bảng công, Lịch sử and phép read approved requests, so they follow at once. GET tells what it would change.
import { type Ctx, atomic, currentDb, now, permissionDenied, validationError } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { audit } from '../people_domain/services.js'
import { can_cancel_request } from './access.js'
import { type LeaveRequest, LeaveRequest_Status, kindOf } from './models.js'
import { hr_followers_for } from './routing.js'

const dashboard = async (): Promise<any> => import('../dashboard_domain/services.js' as string)
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const span = (lr: LeaveRequest) => kindOf(lr).minutes ? `${ddmm(lr.start_date)} · ${kindOf(lr).minutes} ${lr.late_minutes} phút` : `${lr.start_date} – ${lr.end_date}`
const REFUSED = 'Đơn này không hủy được. Đơn của tháng trước hoặc ngày remote đã tới thì nhờ HCNS sửa Bảng công.'

/** {refund: n} days of phép come back, {unpermitted: true} the day turns không phép, null nothing to tell. */
export async function cancel_effect(ctx: Ctx, lr: LeaveRequest) {
  if (!(await can_cancel_request(ctx.user, lr))) throw permissionDenied(REFUSED)
  const { cancelEffect } = await import('../clock_domain/views.js')
  return { effect: lr.status === LeaveRequest_Status.APPROVED ? await cancelEffect(lr) : null }
}

export async function cancel_leave_request(ctx: Ctx, lr: LeaveRequest): Promise<LeaveRequest> {
  const me = await get_actor_employee(ctx.user), own = lr.requester_id === me.uuid, note = String(ctx.data?.note ?? '').trim()
  if (!(await can_cancel_request(ctx.user, lr))) throw permissionDenied(REFUSED)
  if (!own && !note) throw validationError({ note: 'Ghi lý do hủy.' })
  if ([...note].length > 300) throw validationError({ note: 'Lý do tối đa 300 ký tự.' })
  return atomic(async () => {
    const db = currentDb()
    const locked = (await db.query<LeaveRequest>('SELECT * FROM leave_domain_leaverequest WHERE uuid = $1 FOR UPDATE', [lr.uuid])).rows[0]
    if (locked.version !== Number(ctx.data?.expected_version)) throw validationError({ expected_version: 'Đơn đã thay đổi. Hãy tải lại trước khi hủy.' })
    if (!(await can_cancel_request(ctx.user, locked))) throw permissionDenied(REFUSED)
    const updated = (await db.query<LeaveRequest>(
      `UPDATE leave_domain_leaverequest SET status = 'cancelled', cancelled_by_id = $2, cancelled_at = $3, cancel_note = $4, version = $5, updated_at = $3 WHERE uuid = $1 RETURNING *`,
      [locked.uuid, me.uuid, now(), note, locked.version + 1])).rows[0]
    // the day the Leader opened stays open: it can be confirmed again, or taken back by the Leader
    if (locked.kind === 'remote') await db.query('UPDATE leave_domain_remotegrant SET request_id = NULL WHERE request_id = $1', [locked.uuid])
    await audit({ actor: ctx.user, action: 'leave.request.cancelled', target: { ...updated, __class__: 'LeaveRequest' }, changes: { from: locked.status, to: 'cancelled', own, note: note ? 'provided' : 'empty' } })
    // a waiting request the sender takes back needs nobody; otherwise the other side is told (never the canceller)
    const followerIds = own && locked.status === LeaveRequest_Status.APPROVED ? (await hr_followers_for(locked.requester_id)).map(f => f.uuid) : []
    const to = own ? (locked.status === LeaveRequest_Status.APPROVED ? [locked.assigned_approver_id, ...followerIds] : []) : [locked.requester_id]
    const ids = [...new Set(to.filter((id): id is string => !!id && id !== me.uuid))]
    const recipients = ids.length ? (await db.query<Employee>("SELECT * FROM people_domain_employee WHERE uuid = ANY($1) AND employment_status IN ('official', 'probation')", [ids])).rows : []
    const { notify_many } = await dashboard()
    if (recipients.length) await notify_many({ recipients, kind: 'leave', title: `${kindOf(updated).reviewed} đã hủy`, body: `${me.display_name || me.employee_code}: ${own ? span(updated) : note}`,
      target_type: 'leave', target_uuid: updated.uuid, key_prefix: `leave-cancelled:${updated.uuid}` })
    return updated
  })
}
