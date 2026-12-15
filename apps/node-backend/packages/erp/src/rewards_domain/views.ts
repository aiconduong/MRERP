// Port of rewards_domain/views.py: recognitions (router viewset), audience options, star grants, own balance/history
// and the star leaderboard. urls.ts mounts them under api/v1/rewards/.
import { type Ctx, type Errors, currentDb, defineView, notFound, pageWindow, permissionDenied, respond, uuidField, validationError } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { require_capability } from '../people_domain/views.js'
import { can_recognize } from './access.js'
import { GRANT_STARS_COMPANY, GRANT_STARS_SCOPED, RECOGNIZE_COMPANY, RECOGNIZE_SCOPED, VIEW_REWARDS } from './capabilities.js'
import type { Recognition } from './models.js'
import {
  RecognitionCreateSerializer, RecognitionSerializer, STAR_ENTRY_SELECT, StarEntryCreateSerializer, type StarEntryRow, StarEntrySerializer,
  star_entry_row,
} from './serializers.js'
import { create_recognition, create_star_entry, leaderboard, star_balance } from './services.js'

async function get_employee_or_404(pk: string): Promise<Employee> {
  const e = (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [pk])).rows[0]
  if (!e) throw notFound()
  return e
}

/** datetime.strptime(value, '%Y-%m') -> [year, month] or null (ValueError). */
function strptime_year_month(value: string): [number, number] | null {
  const m = /^(\d{4})-(1[0-2]|0[1-9]|[1-9])$/.exec(value)
  if (!m || Number(m[1]) < 1) return null
  return [Number(m[1]), Number(m[2])]
}

// ---------------------------------------------------------------- RecognitionViewSet

/** RecognitionViewSet.get_queryset as SQL over rewards_domain_recognition aliased r. */
async function recognition_queryset(request: Ctx): Promise<{ where: string; params: unknown[] }> {
  await get_actor_employee(request.user)
  await require_capability(request.user, VIEW_REWARDS)
  const where = ['r.moderated_at IS NULL']
  const params: unknown[] = []
  if (request.query.employee_uuid) {
    const errors: Errors = {}
    const value = uuidField({ v: request.query.employee_uuid }, 'v', errors)
    if (errors.v) throw validationError(errors.v as string[])
    const employee = await get_employee_or_404(value!)
    if (employee.uuid !== (await get_actor_employee(request.user)).uuid && !(await can_recognize(request.user, employee))) {
      throw permissionDenied('Ngoài phạm vi nhân sự.')
    }
    params.push(employee.uuid)
    where.push(`EXISTS (SELECT 1 FROM rewards_domain_recognition_recipients rr WHERE rr.recognition_id = r.uuid AND rr.employee_id = $${params.length})`)
  }
  if (request.query.month) {
    const month = strptime_year_month(request.query.month)
    if (!month) throw validationError('Tháng không hợp lệ.')
    params.push(month[0], month[1])
    where.push(`EXTRACT(YEAR FROM r.created_at AT TIME ZONE 'Asia/Bangkok') = $${params.length - 1}`)
    where.push(`EXTRACT(MONTH FROM r.created_at AT TIME ZONE 'Asia/Bangkok') = $${params.length}`)
  }
  return { where: where.join(' AND '), params }
}

export const RecognitionViewSet = {
  /** recognitions/: list (paginated, -created_at) and create. */
  list: defineView({
    async get(request) {
      const { where, params } = await recognition_queryset(request)
      const db = currentDb()
      const count = (await db.query<{ n: number }>(`SELECT count(*) AS n FROM rewards_domain_recognition r WHERE ${where}`, params)).rows[0].n
      const page = pageWindow({ absoluteUrl: request.absoluteUrl(), query: request.query }, count)
      const rows = (await db.query<Recognition>(
        `SELECT r.* FROM rewards_domain_recognition r WHERE ${where} ORDER BY r.created_at DESC LIMIT ${page.limit} OFFSET ${page.offset}`, params)).rows
      return page.body(await RecognitionSerializer(rows))
    },
    async post(request) {
      await get_actor_employee(request.user)
      await require_capability(request.user, RECOGNIZE_SCOPED)
      const data = RecognitionCreateSerializer.validate(request.data)
      const recipient_uuids = data.recipient_uuids
      const recipients = (await currentDb().query<Employee>(
        'SELECT * FROM people_domain_employee WHERE uuid = ANY($1::uuid[]) ORDER BY employee_code', [recipient_uuids])).rows
      if (recipients.length !== new Set(recipient_uuids).size) throw validationError({ recipient_uuids: 'Có người nhận không tồn tại.' })
      const recognition = await create_recognition({ actor_user: request.user, recipients, category: data.category, message: data.message })
      return respond(201, (await RecognitionSerializer([recognition]))[0])
    },
  }),
}

/** DefaultRouter API root (api/v1/rewards/). */
export const RewardsRootView = defineView({
  get(ctx) {
    return { recognitions: `${ctx.secure ? 'https' : 'http'}://${ctx.host}/api/v1/rewards/recognitions/` }
  },
})

// ---------------------------------------------------------------- other views

export const RewardAudienceView = defineView({
  async get(request) {
    const actor = await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    const company = request.user.hasPerm(RECOGNIZE_COMPANY) || request.user.hasPerm(GRANT_STARS_COMPANY)
    const rows = (await currentDb().query<Employee & { team_name: string | null }>(
      `SELECT e.*, t.name AS team_name FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id
       WHERE e.employment_status IN ('probation', 'official') AND e.uuid <> $1
       ${company ? '' : 'AND e.team_id IN (SELECT team_id FROM people_domain_teamleadership WHERE leader_id = $1)'}
       ORDER BY e.employee_code`, [actor.uuid])).rows
    return rows.map(e => ({ uuid: e.uuid, employee_code: e.employee_code, display_name: e.display_name, team_name: e.team_id ? e.team_name : null }))
  },
})

export const StarGrantView = defineView({
  async post(request) {
    await get_actor_employee(request.user)
    await require_capability(request.user, GRANT_STARS_SCOPED)
    const { employee_uuid, ...rest } = StarEntryCreateSerializer.validate(request.data)
    const employee = await get_employee_or_404(employee_uuid)
    const entry = await create_star_entry({ actor_user: request.user, employee, ...rest })
    return respond(201, StarEntrySerializer(await star_entry_row(entry.uuid)))
  },
})

export const MyStarBalanceView = defineView({
  async get(request) {
    const actor = await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    const db = currentDb()
    const ledger = (await db.query<StarEntryRow>(`${STAR_ENTRY_SELECT} WHERE s.employee_id = $1 ORDER BY s.created_at DESC LIMIT 100`, [actor.uuid])).rows
    const held = (await db.query<{ total: number | null }>(
      "SELECT SUM(cost) AS total FROM rewards_domain_rewardredemption WHERE employee_id = $1 AND status IN ('pending', 'approved', 'bill_submitted')", [actor.uuid])).rows[0]?.total ?? 0
    return { balance: await star_balance(actor), held, ledger: ledger.map(StarEntrySerializer) }
  },
})

export const MyStarHistoryView = defineView({
  async get(request) {
    const actor = await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    const db = currentDb()
    const count = (await db.query<{ n: number }>('SELECT count(*) AS n FROM rewards_domain_starledgerentry WHERE employee_id = $1', [actor.uuid])).rows[0].n
    const page = pageWindow({ absoluteUrl: request.absoluteUrl(), query: request.query }, count, 25)
    const rows = (await db.query<StarEntryRow>(
      `${STAR_ENTRY_SELECT} WHERE s.employee_id = $1 ORDER BY s.created_at DESC, s.uuid DESC LIMIT ${page.limit} OFFSET ${page.offset}`, [actor.uuid])).rows
    return page.body(rows.map(StarEntrySerializer))
  },
})

export const LeaderboardView = defineView({
  async get(request) {
    await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    return leaderboard(request.query.period ?? 'month')
  },
})
