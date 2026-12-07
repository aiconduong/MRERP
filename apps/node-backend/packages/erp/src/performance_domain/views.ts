// Port of performance_domain/views.py (ReviewViewSet, ReviewOptionsView, ReviewContextView).
import { visible_tasks } from '../task_domain/access.js'
import type { Ctx, RequestUser, ViewDef } from '@mrerp/core'
import { currentDb, defineView, notFound, pageWindow, permissionDenied, rawResponse, respond } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import { employee_profile } from '../people_domain/models.js'
import { type ReviewQuery, eligible_employees, visible_reviews } from './access.js'
import type { PerformanceKPI, PerformanceReview } from './models.js'
import {
  CommandSerializer, ContextQuerySerializer, CreateReviewSerializer, MonthField_run_validation, type ReviewContext, ReviewSerializer, TaskContextSerializer,
  UUIDField_run_validation, UpdateReviewSerializer,
} from './serializers.js'
import { change_review, create_review } from './services.js'

const DJANGO_404 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>Not Found</title>\n</head>\n<body>\n  <h1>Not Found</h1><p>The requested resource was not found on this server.</p>\n</body>\n</html>\n'
const html404 = () => rawResponse(404, DJANGO_404, 'text/html; charset=utf-8')

function pyUuid(value: string): string | null {
  const hex = value.replace(/urn:/g, '').replace(/uuid:/g, '').replace(/^[{}]+|[{}]+$/g, '').replace(/-/g, '')
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) return null
  const h = hex.toLowerCase()
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

async function context(ctx: Ctx): Promise<ReviewContext> {
  const profile = await employee_profile(ctx.user as any)
  return { request: { user: ctx.user as RequestUser, employee_uuid: profile?.uuid ?? null } }
}

const FROM = 'FROM performance_domain_performancereview r JOIN people_domain_employee re ON re.uuid = r.employee_id'
const ORDER = 'ORDER BY r.month DESC, re.employee_code ASC'

/** ReviewViewSet.get_queryset(): visible_reviews + ?month= / ?employee_uuid= filters (every action). */
async function get_queryset(ctx: Ctx): Promise<ReviewQuery> {
  const q = await visible_reviews(ctx.user)
  const where = [q.where], params = [...q.params]
  const month = ctx.query.month
  if (month) {
    params.push(MonthField_run_validation(month))
    where.push(`r.month = $${params.length}`)
  }
  const employee = ctx.query.employee_uuid
  if (employee) {
    params.push(UUIDField_run_validation(employee))
    where.push(`r.employee_id = $${params.length}`)
  }
  return { where: where.join(' AND '), params }
}

async function get_object(ctx: Ctx): Promise<PerformanceReview> {
  const q = await get_queryset(ctx)
  const pk = pyUuid(ctx.params.pk)
  if (pk === null) throw new Error(`“${ctx.params.pk}” is not a valid UUID.`)
  const row = (await currentDb().query<PerformanceReview>(`SELECT r.* ${FROM} WHERE ${q.where} AND r.uuid = $${q.params.length + 1}`, [...q.params, pk])).rows[0]
  if (!row) throw notFound('No PerformanceReview matches the given query.')
  return row
}

async function review_list(ctx: Ctx) {
  const q = await get_queryset(ctx)
  const db = currentDb()
  const count = (await db.query<{ n: number }>(`SELECT count(*)::int AS n ${FROM} WHERE ${q.where}`, q.params)).rows[0].n
  const page = pageWindow({ absoluteUrl: ctx.absoluteUrl(), query: ctx.query }, count)
  const rows = (await db.query<PerformanceReview>(`SELECT r.* ${FROM} WHERE ${q.where} ${ORDER} LIMIT ${page.limit} OFFSET ${page.offset}`, q.params)).rows
  return page.body(await ReviewSerializer.many(rows, await context(ctx)))
}

async function review_create(ctx: Ctx) {
  const s = CreateReviewSerializer(ctx.data)
  const review = await create_review(ctx.user as RequestUser, s.employee_uuid, s.month)
  return respond(201, await ReviewSerializer(review, await context(ctx)))
}

async function review_retrieve(ctx: Ctx) {
  return ReviewSerializer(await get_object(ctx), await context(ctx))
}

async function review_partial_update(ctx: Ctx) {
  const s = UpdateReviewSerializer(ctx.data)
  const review = await change_review(ctx.user as RequestUser, await get_object(ctx), s)
  return ReviewSerializer(review, await context(ctx))
}

const command = (name: string) => async (ctx: Ctx) => {
  const s = CommandSerializer(ctx.data)
  const review = await change_review(ctx.user as RequestUser, await get_object(ctx), s, name)
  return ReviewSerializer(review, await context(ctx))
}

async function review_kpi_source(ctx: Ctx) {
  const data = ContextQuerySerializer(ctx.query)
  const employee = data.employee_uuid
  if (!(await eligible_employees(ctx.user)).some(e => e.uuid === employee)) {
    throw permissionDenied('Chỉ sao chép KPI của nhân sự trong Team phụ trách.')
  }
  const month = data.month
  // (month.replace(day=1) - timedelta(days=1)).replace(day=1)
  const [y, m] = month.split('-').map(Number)
  const previous_month = m === 1 ? `${String(y - 1).padStart(4, '0')}-12-01` : `${String(y).padStart(4, '0')}-${String(m - 1).padStart(2, '0')}-01`
  const q = await visible_reviews(ctx.user)
  const n = q.params.length
  const previous = (await currentDb().query<PerformanceReview>(
    `SELECT r.* ${FROM} WHERE ${q.where} AND r.employee_id = $${n + 1} AND r.month = $${n + 2} ${ORDER} LIMIT 1`, [...q.params, employee, previous_month])).rows[0]
  const kpis = previous
    ? (await currentDb().query<PerformanceKPI>('SELECT * FROM performance_domain_performancekpi WHERE review_id = $1 ORDER BY position ASC, uuid ASC', [previous.uuid])).rows
    : []
  return { month: previous_month.slice(0, 7), kpis: kpis.map(k => ({ title: k.title, description: k.description, weight: String(k.weight), completion: null, comment: '' })) }
}

/** Detail routes resolve only when the pk matches the router lookup regex [^/.]+. */
const withPk = (fn: (ctx: Ctx) => Promise<unknown>) => async (ctx: Ctx) => (ctx.params.pk === undefined || ctx.params.pk.includes('.') ? html404() : fn(ctx))

export const ReviewViewSet = {
  list: defineView({ get: review_list, post: review_create }),
  kpi_source: defineView({ get: review_kpi_source }),
  detail: defineView({ get: withPk(review_retrieve), patch: withPk(review_partial_update) }),
  finalize: defineView({ post: withPk(command('finalize')) }),
  acknowledge: defineView({ post: withPk(command('acknowledge')) }),
  reopen: defineView({ post: withPk(command('reopen')) }),
} satisfies Record<string, ViewDef>

export const ReviewOptionsView = defineView({
  async get(ctx) {
    return (await eligible_employees(ctx.user)).map(e => ({ uuid: String(e.uuid), display_name: e.display_name, employee_code: e.employee_code, team_name: e.team_name }))
  },
})

export const ReviewContextView = defineView({
  async get(ctx) {
    await get_actor_employee(ctx.user)
    const data = ContextQuerySerializer(ctx.query)
    const employee_id = data.employee_uuid
    if (!(await eligible_employees(ctx.user)).some(e => e.uuid === employee_id)) {
      throw permissionDenied('Chỉ xem tham khảo Task của nhân sự được đánh giá.')
    }
    const [year, month] = data.month.split('-').map(Number)
    const q = await visible_tasks(ctx.user as RequestUser)
    const n = q.params.length
    // due_at__year / due_at__month in the current time zone (Asia/Bangkok, UTC+7 without DST).
    const tasks = (await currentDb().query<{ uuid: string; title: string; due_at: string; progress: number; status: string }>(
      `SELECT t.uuid, t.title, t.due_at, t.progress, t.status FROM task_domain_task t
       WHERE ${q.where} AND t.assignee_id = $${n + 1}
         AND EXTRACT(YEAR FROM (t.due_at AT TIME ZONE 'UTC') + interval '7 hours') = $${n + 2}
         AND EXTRACT(MONTH FROM (t.due_at AT TIME ZONE 'UTC') + interval '7 hours') = $${n + 3}
       ORDER BY t.due_at ASC`, [...q.params, employee_id, year, month])).rows
    return tasks.map(TaskContextSerializer)
  },
})

/** DefaultRouter API root. */
export const APIRootView = defineView({
  get(ctx) {
    return { reviews: `${ctx.secure ? 'https' : 'http'}://${ctx.host}/api/v1/performance/reviews/` }
  },
})
