// Port of leave_domain/views.py: LeaveRequestViewSet (list/retrieve/create/partial_update, approver-options, calendar,
// review) and AttendanceViewSet (company projection, adjust). urls.ts mounts them on the DefaultRouter paths.
import { ApiError, type Ctx, type ViewDef, currentDb, defineView, notFound, pageWindow, permissionDenied, respond } from '@mrerp/core'
import { pyUuid } from '../../../core/src/extra/crm-sales-py.js'
import { get_actor_employee } from '../people_domain/access.js'
import { require_capability } from '../people_domain/views.js'
import { type LeaveQuery, visible_leave_queryset } from './access.js'
import { withPk } from './actual_attendance.js'
import { cancel_effect, cancel_leave_request } from './cancel.js'
import { ADJUST_COMPANY_ATTENDANCE, SUBMIT_LEAVE, VIEW_COMPANY_ATTENDANCE, VIEW_OWN_LEAVE } from './capabilities.js'
import type { LeaveRequest } from './models.js'
import {
  AttendanceAdjustmentSerializer, AttendanceRowSerializer, LeaveRequestCreateSerializer, LeaveRequestSerializer,
  LeaveRequestUpdateSerializer, LeaveReviewSerializer,
} from './serializers.js'
import { adjust_attendance, attendance_projection, create_leave_request, month_bounds, refuse_own_attendance, review_leave_request, update_leave_request } from './services.js'

// ---------------------------------------------------------------- LeaveRequestViewSet

/** get_queryset(): VIEW_OWN_LEAVE, then visible_leave_queryset(user). */
async function get_queryset(ctx: Ctx): Promise<LeaveQuery> {
  await require_capability(ctx.user, VIEW_OWN_LEAVE)
  return visible_leave_queryset(ctx.user)
}

const shift = (sql: string, by: number) => sql.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + by}`)

/** GenericAPIView.get_object() with DRF get_object_or_404 (invalid UUID -> plain 404). */
async function get_object(ctx: Ctx): Promise<LeaveRequest> {
  const q = await get_queryset(ctx)
  let pk: string
  try { pk = pyUuid(String(ctx.params.pk)) } catch { throw notFound() }
  const r = await currentDb().query<LeaveRequest>(
    `SELECT lr.* FROM leave_domain_leaverequest lr WHERE ${q.where} AND lr.uuid = $${q.params.length + 1}`, [...q.params, pk])
  if (!r.rows[0]) throw new ApiError(404, 'No LeaveRequest matches the given query.', 'not_found')
  return r.rows[0]
}

const serialize = (ctx: Ctx, lr: LeaveRequest) => LeaveRequestSerializer(lr, { user: ctx.user })

async function approver_options(ctx: Ctx) {
  await require_capability(ctx.user, SUBMIT_LEAVE)
  const { approval_options } = await import('./routing.js')
  const [route, candidates] = await approval_options(ctx.user)
  const { hr_follower_options } = await import('./routing.js')
  const hr = await hr_follower_options(ctx.user)
  const { get_actor_employee, headed_team_ids } = await import('../people_domain/access.js')
  const me = await get_actor_employee(ctx.user)
  return {
    route,
    // ADR-0182: a Trưởng nhóm who decides requests holds no review right, so the screen is told here
    reviews_team: me.rank === 'captain' && (await headed_team_ids(me.uuid)).length > 0,
    approvers: candidates.map(item => ({ uuid: String(item.uuid), employee_code: item.employee_code, display_name: item.display_name })),
    default_approver_uuid: candidates.length ? String(candidates[0].uuid) : null,
    hr_followers: hr.map(item => ({ uuid: String(item.uuid), employee_code: item.employee_code, display_name: item.display_name })),
    default_hr_follower_uuid: hr.length ? String(hr[0].uuid) : null,
  }
}

async function calendar(ctx: Ctx) {
  const [start, end] = month_bounds(ctx.query.month ?? '')
  const q = await get_queryset(ctx)
  const n = q.params.length
  const rows = (await currentDb().query<LeaveRequest & { name: string; employee_code: string; team_name: string | null }>(
    `SELECT lr.*, rq.display_name AS name, rq.employee_code, t.name AS team_name
     FROM leave_domain_leaverequest lr JOIN people_domain_employee rq ON rq.uuid = lr.requester_id
     LEFT JOIN people_domain_team t ON t.uuid = lr.requester_team_id
     WHERE ${q.where} AND lr.status = 'approved' AND lr.kind = 'leave' AND lr.start_date <= $${n + 1} AND lr.end_date >= $${n + 2}
     ORDER BY lr.created_at DESC`, [...q.params, end, start])).rows
  // A dedicated projection deliberately excludes leave reasons and review notes.
  return rows.map(item => ({
    uuid: String(item.uuid), name: item.name, employee_code: item.employee_code,
    team_name: item.requester_team_id ? item.team_name : null,
    start_date: item.start_date, end_date: item.end_date, start_period: item.start_period, end_period: item.end_period,
  }))
}

async function list(ctx: Ctx) {
  const q = await get_queryset(ctx)
  const db = currentDb()
  const count = Number((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM leave_domain_leaverequest lr WHERE ${q.where}`, q.params)).rows[0].n)
  const page = pageWindow({ absoluteUrl: ctx.absoluteUrl(), query: ctx.query }, count)
  const n = q.params.length
  const rows = (await db.query<LeaveRequest>(
    `SELECT lr.* FROM leave_domain_leaverequest lr WHERE ${q.where} ORDER BY lr.created_at DESC LIMIT $${n + 1} OFFSET $${n + 2}`,
    [...q.params, page.limit, page.offset])).rows
  const { hr_followers_for } = await import('./routing.js')
  const followers = await hr_followers_for(null)
  const results = []
  for (const lr of rows) results.push(await LeaveRequestSerializer(lr, { user: ctx.user, followers }))
  return page.body(results)
}

async function create(ctx: Ctx) {
  await require_capability(ctx.user, SUBMIT_LEAVE)
  const data = LeaveRequestCreateSerializer(ctx.data)
  const leave_request = await create_leave_request({ actor: ctx.user, ...data })
  return respond(201, await serialize(ctx, leave_request))
}

async function retrieve(ctx: Ctx) {
  return serialize(ctx, await get_object(ctx))
}

async function partial_update(ctx: Ctx) {
  const leave_request = await get_object(ctx)
  const data = LeaveRequestUpdateSerializer(ctx.data)
  const updated = await update_leave_request({ actor: ctx.user, leave_request, ...data })
  return serialize(ctx, updated)
}

async function review(ctx: Ctx) {
  const leave_request = await get_object(ctx)
  const data = LeaveReviewSerializer(ctx.data)
  const updated = await review_leave_request({ actor: ctx.user, leave_request, ...data })
  return serialize(ctx, updated)
}

export const LeaveRequestViewSet = {
  list: defineView({ get: list, post: create }),
  approver_options: defineView({ get: approver_options }),
  calendar: defineView({ get: calendar }),
  detail: defineView({ get: withPk(retrieve), patch: withPk(partial_update) }),
  review: defineView({ post: withPk(review) }),
  // Hủy đơn: GET = what it would change, POST {note, expected_version}
  cancel: defineView({ get: withPk(async (ctx: Ctx) => cancel_effect(ctx, await get_object(ctx))), post: withPk(async (ctx: Ctx) => serialize(ctx, await cancel_leave_request(ctx, await get_object(ctx)))) }),
} satisfies Record<string, ViewDef>

export { shift as _shift }

// ---------------------------------------------------------------- AttendanceViewSet

export const AttendanceViewSet = {
  list: defineView({
    async get(ctx) {
      await get_actor_employee(ctx.user)
      if (!ctx.user.hasPerm(VIEW_COMPANY_ATTENDANCE)) throw permissionDenied('Bạn không có capability xem bảng công toàn công ty.')
      const rows = await attendance_projection(ctx.query.month ?? '')
      return rows.map(AttendanceRowSerializer)
    },
  }),
  adjust: defineView({
    async post(ctx) {
      await get_actor_employee(ctx.user)
      if (!ctx.user.hasPerm(ADJUST_COMPANY_ATTENDANCE)) throw permissionDenied('Bạn không có capability điều chỉnh bảng công.')
      const data = AttendanceAdjustmentSerializer(ctx.data)
      await refuse_own_attendance(ctx.user, data.employee_uuid)
      const row = await adjust_attendance({ actor: ctx.user, ...data })
      return AttendanceRowSerializer(row)
    },
  }),
} satisfies Record<string, ViewDef>
