// Port of rewards_domain/redemption.py: gift catalog, redemption hold/refund flow and Team star allowances.
import { randomUUID } from 'node:crypto'
import {
  type Ctx, type Errors, atomic, boolField, charField, choiceField, currentDb, dateField, defineView, drfDateTime, intField, notFound,
  now, pageWindow, permissionDenied, respond, uuidField, validationError,
} from '@mrerp/core'
import { pyIsoUtc } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { get_actor_employee } from '../people_domain/access.js'
import { py_strip } from '../people_domain/employee_codes.js'
import type { Employee, Team } from '../people_domain/models.js'
import { audit, isIntegrityError } from '../people_domain/services.js'
import { require_capability } from '../people_domain/views.js'
import { GRANT_STARS_COMPANY, MANAGE_GIFT_CATALOG, VIEW_REWARDS } from './capabilities.js'
import { type RewardGift, type RewardRedemption, RewardRedemption_Status, type TeamStarAllowance, choice_display } from './models.js'
import { ensure_mapping } from './serializers.js'
import { star_balance } from './services.js'

export async function actor(request: Ctx, management = false): Promise<Employee> {
  const employee = await get_actor_employee(request.user)
  await require_capability(request.user, management ? GRANT_STARS_COMPANY : VIEW_REWARDS)
  return employee
}

const raiseIf = (errors: Errors) => { if (Object.keys(errors).length) throw validationError(errors as Record<string, unknown>) }

// ---------------------------------------------------------------- serializers

const GIFT_FIELDS = ['title', 'description', 'category', 'cost', 'stock', 'active'] as const
type GiftInput = Partial<Pick<RewardGift, (typeof GIFT_FIELDS)[number]>>

/** GiftSerializer (output). */
export function GiftSerializer(gift: RewardGift): Record<string, unknown> {
  return {
    uuid: gift.uuid, title: gift.title, description: gift.description, category: gift.category, cost: gift.cost,
    stock: gift.stock, active: gift.active, updated_at: drfDateTime(gift.updated_at),
  }
}

/** GiftSerializer / GiftPatchSerializer input fields in Meta.fields order (partial for PATCH). */
function validate_gift(data: Record<string, any>, errors: Errors, partial: boolean): GiftInput {
  const out: GiftInput = {}
  const title = charField(data, 'title', errors, { maxLength: 180, partial })
  if (title !== undefined && title !== null) out.title = title
  const description = charField(data, 'description', errors, { maxLength: 3000, allowBlank: true, required: false, partial })
  if (description !== undefined && description !== null) out.description = description
  const category = charField(data, 'category', errors, { maxLength: 80, partial })
  if (category !== undefined && category !== null) out.category = category
  const cost = intField(data, 'cost', errors, { min: 1, max: 1000000, partial })
  if (cost !== undefined && cost !== null) out.cost = cost
  const stock = intField(data, 'stock', errors, { min: 0, max: 1000000, partial })
  if (stock !== undefined && stock !== null) out.stock = stock
  const active = boolField(data, 'active', errors, { required: false, partial })
  if (active !== undefined && active !== null) out.active = active
  return out
}

/** RedemptionSerializer row: redemption joined with employee.display_name. */
export type RedemptionRow = RewardRedemption & { employee_name: string }

const REDEMPTION_SELECT = `SELECT r.*, e.display_name AS employee_name FROM rewards_domain_rewardredemption r
  JOIN people_domain_employee e ON e.uuid = r.employee_id`

async function redemption_row(uuid: string): Promise<RedemptionRow> {
  return (await currentDb().query<RedemptionRow>(`${REDEMPTION_SELECT} WHERE r.uuid = $1`, [uuid])).rows[0]
}

export function RedemptionSerializer(row: RedemptionRow): Record<string, unknown> {
  return {
    uuid: row.uuid, employee: row.employee_id, employee_name: row.employee_name, gift: row.gift_id, gift_title: row.gift_title,
    cost: row.cost, status: row.status, status_label: choice_display(RewardRedemption_Status, row.status), note: row.note,
    created_at: drfDateTime(row.created_at), updated_at: drfDateTime(row.updated_at),
  }
}

/** RedeemInput */
export function RedeemInput(raw: unknown): { gift_uuid: string; request_key: string; expected_cost: number } {
  const data = ensure_mapping(raw)
  const errors: Errors = {}
  const gift_uuid = uuidField(data, 'gift_uuid', errors)
  const request_key = uuidField(data, 'request_key', errors)
  const expected_cost = intField(data, 'expected_cost', errors, { min: 1 })
  raiseIf(errors)
  return { gift_uuid: gift_uuid!, request_key: request_key!, expected_cost: expected_cost! }
}

export const DECISION_ACTIONS = ['approve', 'reject', 'cancel', 'fulfill'] as const

/** DecisionInput */
export function DecisionInput(raw: unknown): { action: (typeof DECISION_ACTIONS)[number]; note?: string } {
  const data = ensure_mapping(raw)
  const errors: Errors = {}
  const action = choiceField(data, 'action', errors, DECISION_ACTIONS)
  const note = charField(data, 'note', errors, { maxLength: 500, required: false, allowBlank: true })
  raiseIf(errors)
  const out: { action: (typeof DECISION_ACTIONS)[number]; note?: string } = { action: action! }
  if (note !== undefined && note !== null) out.note = note
  return out
}

/** AllowanceInput */
export function AllowanceInput(raw: unknown): { team_uuid: string; month: string; limit: number } {
  const data = ensure_mapping(raw)
  const errors: Errors = {}
  const team_uuid = uuidField(data, 'team_uuid', errors)
  const month = dateField(data, 'month', errors)
  if (month && !errors.month && !month.endsWith('-01')) errors.month = ['Tháng phải là ngày đầu tháng.']
  const limit = intField(data, 'limit', errors, { min: 0, max: 1000000 })
  raiseIf(errors)
  return { team_uuid: team_uuid!, month: month!, limit: limit! }
}

// ---------------------------------------------------------------- views

export const GiftsView = defineView({
  async get(request) {
    await actor(request)
    const onlyActive = !request.user.hasPerm(MANAGE_GIFT_CATALOG)
    const rows = (await currentDb().query<RewardGift>(
      `SELECT * FROM rewards_domain_rewardgift ${onlyActive ? 'WHERE active' : ''} ORDER BY cost ASC, title ASC`)).rows
    return rows.map(GiftSerializer)
  },
  async post(request) {
    await actor(request)
    await require_capability(request.user, MANAGE_GIFT_CATALOG)
    const errors: Errors = {}
    const d = validate_gift(ensure_mapping(request.data), errors, false)
    raiseIf(errors)
    const gift = await atomic(async () => {
      const at = now()
      const g = (await currentDb().query<RewardGift>(
        `INSERT INTO rewards_domain_rewardgift (created_at, updated_at, uuid, title, description, category, cost, stock, active)
         VALUES ($1, $1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [at, randomUUID(), d.title, d.description ?? '', d.category, d.cost, d.stock, d.active ?? false])).rows[0]
      await audit({ actor: request.user, action: 'rewards.gift.created', target: g, target_type: 'RewardGift', changes: { title: g.title } })
      return g
    })
    return respond(201, GiftSerializer(gift))
  },
})

/** str(datetime) of an aware UTC datetime: "YYYY-MM-DD HH:MM:SS[.ffffff]+00:00" (a CharField renders updated_at so). */
const py_str_utc = (value: Date | string) => pyIsoUtc(value).replace('T', ' ')

export const GiftDetailView = defineView({
  async patch(request) {
    await actor(request)
    await require_capability(request.user, MANAGE_GIFT_CATALOG)
    const uuid = request.params.uuid
    const data = request.data
    return atomic(async () => {
      const db = currentDb()
      const gift = (await db.query<RewardGift>('SELECT * FROM rewards_domain_rewardgift WHERE uuid = $1 FOR UPDATE', [uuid])).rows[0]
      if (!gift) throw notFound()
      const sent = data !== null && typeof data === 'object' && !Array.isArray(data) ? data.updated_at : undefined
      if (sent !== GiftSerializer(gift).updated_at) throw validationError('Quà đã thay đổi. Tải lại trước khi chỉnh sửa.')
      const errors: Errors = {}
      const mapping = ensure_mapping(data)
      const validated = validate_gift(mapping, errors, true)
      charField(mapping, 'updated_at', errors, { partial: true })
      raiseIf(errors)
      const fields = Object.keys(validated) as (keyof GiftInput)[]
      const at = now()
      const sets = fields.map((f, i) => `${f} = $${i + 3}`)
      const saved = (await db.query<RewardGift>(
        `UPDATE rewards_domain_rewardgift SET ${[...sets, 'updated_at = $2'].join(', ')} WHERE uuid = $1 RETURNING *`,
        [uuid, at, ...fields.map(f => validated[f])])).rows[0]
      await audit({ actor: request.user, action: 'rewards.gift.updated', target: saved, target_type: 'RewardGift', changes: { fields } })
      // GiftPatchSerializer.data: updated_at is a CharField there, so it renders str(instance.updated_at) (UTC).
      return { ...GiftSerializer(saved), updated_at: py_str_utc(at) }
    })
  },
})

/** RedemptionsView.handle_exception: an IntegrityError becomes a ValidationError. */
const integrity = <T>(fn: (ctx: Ctx) => Promise<T>) => async (ctx: Ctx): Promise<T> => {
  try {
    return await fn(ctx)
  } catch (exc) {
    if (isIntegrityError(exc)) throw validationError('Mã yêu cầu đã được sử dụng. Tải lại yêu cầu đổi thưởng.')
    throw exc
  }
}

export const RedemptionsView = defineView({
  get: integrity(async request => {
    const employee = await actor(request)
    const db = currentDb()
    const mine = !request.user.hasPerm(GRANT_STARS_COMPANY)
    const where = mine ? 'WHERE r.employee_id = $1' : ''
    const params = mine ? [employee.uuid] : []
    const count = (await db.query<{ n: number }>(`SELECT count(*) AS n FROM rewards_domain_rewardredemption r ${where}`, params)).rows[0].n
    const page = pageWindow({ absoluteUrl: request.absoluteUrl(), query: request.query }, count)
    const rows = (await db.query<RedemptionRow>(`${REDEMPTION_SELECT} ${where} ORDER BY r.created_at DESC LIMIT ${page.limit} OFFSET ${page.offset}`, params)).rows
    return page.body(rows.map(RedemptionSerializer))
  }),
  post: integrity(async request => {
    const employee = await actor(request)
    const d = RedeemInput(request.data)
    return atomic(async () => {
      const db = currentDb()
      await db.query('SELECT 1 FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [employee.uuid])
      const old = (await db.query<RewardRedemption>('SELECT * FROM rewards_domain_rewardredemption WHERE request_key = $1 ORDER BY created_at DESC LIMIT 1', [d.request_key])).rows[0]
      if (old) {
        if (old.employee_id !== employee.uuid || old.gift_id !== d.gift_uuid || old.cost !== d.expected_cost) throw validationError('Mã yêu cầu đã được sử dụng.')
        return RedemptionSerializer(await redemption_row(old.uuid))
      }
      const gift = (await db.query<RewardGift>('SELECT * FROM rewards_domain_rewardgift WHERE uuid = $1 AND active FOR UPDATE', [d.gift_uuid])).rows[0]
      if (!gift) throw notFound()
      if (gift.cost !== d.expected_cost) throw validationError('Mức sao đã thay đổi. Tải lại danh mục trước khi đổi.')
      if (gift.stock < 1 || (await star_balance(employee)) < gift.cost) throw validationError('Quà hết số lượng hoặc bạn chưa đủ sao khả dụng.')
      const at = now()
      const redemption = (await db.query<RewardRedemption>(
        `INSERT INTO rewards_domain_rewardredemption (created_at, updated_at, uuid, gift_title, cost, status, request_key, note, employee_id, gift_id, processed_by_id)
         VALUES ($1, $1, $2, $3, $4, 'pending', $5, '', $6, $7, NULL) RETURNING *`,
        [at, randomUUID(), gift.title, gift.cost, d.request_key, employee.uuid, gift.uuid])).rows[0]
      await db.query('UPDATE rewards_domain_rewardgift SET stock = $2, updated_at = $3 WHERE uuid = $1', [gift.uuid, gift.stock - 1, now()])
      await db.query(
        `INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
         VALUES ($1, $2, 'hold', $3, $4, $5, $6, $7, NULL)`,
        [randomUUID(), -gift.cost, `Giữ sao: ${gift.title}`, `redeem:${redemption.uuid}`, now(), request.user.id, employee.uuid])
      await audit({ actor: request.user, action: 'rewards.redemption.requested', target: redemption, target_type: 'RewardRedemption', changes: { cost: gift.cost } })
      return respond(201, RedemptionSerializer({ ...redemption, employee_name: employee.display_name }))
    })
  }),
})

const TRANSITIONS: Record<string, [string, string]> = { approve: ['pending', 'approved'], fulfill: ['approved', 'fulfilled'], reject: ['pending', 'rejected'] }

export const RedemptionDecisionView = defineView({
  async post(request) {
    const employee = await actor(request)
    const uuid = request.params.uuid
    const input = DecisionInput(request.data)
    const action = input.action
    const manager = request.user.hasPerm(GRANT_STARS_COMPANY)
    const db = currentDb()
    const reference = (await db.query<RewardRedemption>(
      `SELECT * FROM rewards_domain_rewardredemption WHERE uuid = $1 ${manager ? '' : 'AND employee_id = $2'}`, manager ? [uuid] : [uuid, employee.uuid])).rows[0]
    if (!reference) throw notFound()
    if (action !== 'cancel' && (!manager || reference.employee_id === employee.uuid)) throw permissionDenied('Cần HR/CEO khác duyệt và xác nhận trao quà.')
    return atomic(async () => {
      const q = currentDb()
      await q.query('SELECT 1 FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [reference.employee_id])
      const row = (await q.query<RewardRedemption>('SELECT * FROM rewards_domain_rewardredemption WHERE uuid = $1 FOR UPDATE', [uuid])).rows[0]
      const note = py_strip(input.note ?? '')
      const target = action === 'cancel' ? 'cancelled' : TRANSITIONS[action][1]
      if (row.status === target) return RedemptionSerializer(await redemption_row(row.uuid))
      if (action === 'cancel') {
        if (!['pending', 'approved'].includes(row.status)) throw validationError('Chỉ hủy trước khi trao quà.')
      } else if (row.status !== TRANSITIONS[action][0]) {
        throw validationError('Trạng thái đã thay đổi. Tải lại yêu cầu.')
      }
      if (action === 'reject' || action === 'cancel') {
        if (!note) throw validationError('Cần lý do hủy hoặc từ chối.')
        const gift = (await q.query<RewardGift>('SELECT * FROM rewards_domain_rewardgift WHERE uuid = $1 FOR UPDATE', [row.gift_id])).rows[0]
        await q.query('UPDATE rewards_domain_rewardgift SET stock = $2, updated_at = $3 WHERE uuid = $1', [gift.uuid, gift.stock + 1, now()])
        await q.query(
          `INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
           VALUES ($1, $2, 'refund', $3, $4, $5, $6, $7, NULL)`,
          [randomUUID(), row.cost, `Hoàn sao: ${row.gift_title}`, `refund:${row.uuid}`, now(), request.user.id, row.employee_id])
      }
      const saved = (await q.query<RewardRedemption>(
        'UPDATE rewards_domain_rewardredemption SET status = $2, note = $3, processed_by_id = $4, updated_at = $5 WHERE uuid = $1 RETURNING *',
        [row.uuid, target, note, request.user.id, now()])).rows[0]
      await audit({ actor: request.user, action: `rewards.redemption.${target}`, target: saved, target_type: 'RewardRedemption', changes: { note } })
      return RedemptionSerializer(await redemption_row(saved.uuid))
    })
  },
})

export const AllowancesView = defineView({
  async get(request) {
    const employee = await actor(request)
    const db = currentDb()
    const company = request.user.hasPerm(GRANT_STARS_COMPANY)
    const teams = (await db.query<Team>(company
      ? 'SELECT * FROM people_domain_team ORDER BY name'
      : 'SELECT * FROM people_domain_team WHERE uuid IN (SELECT team_id FROM people_domain_teamleadership WHERE leader_id = $1) ORDER BY name',
    company ? [] : [employee.uuid])).rows
    const rows = (await db.query<TeamStarAllowance & { team_name: string; used: number | null }>(
      `SELECT a.*, t.name AS team_name, SUM(s.amount) AS used FROM rewards_domain_teamstarallowance a
       JOIN people_domain_team t ON t.uuid = a.team_id
       LEFT JOIN rewards_domain_starledgerentry s ON s.allowance_id = a.id
       WHERE a.team_id = ANY($1::uuid[])
       GROUP BY a.id, t.name ORDER BY a.id`, [teams.map(t => t.uuid)])).rows
    return {
      teams: teams.map(t => ({ uuid: t.uuid, name: t.name })),
      allowances: rows.map(a => ({ team_uuid: a.team_id, team_name: a.team_name, month: a.month, limit: a.limit, used: a.used ?? 0 })),
    }
  },
  async post(request) {
    await actor(request, true)
    const d = AllowanceInput(request.data)
    return atomic(async () => {
      const db = currentDb()
      const team = (await db.query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1 FOR UPDATE', [d.team_uuid])).rows[0]
      if (!team) throw notFound()
      // TeamStarAllowance.objects.get_or_create(team=team, month=...)
      let found = (await db.query<TeamStarAllowance>('SELECT * FROM rewards_domain_teamstarallowance WHERE team_id = $1 AND month = $2', [team.uuid, d.month])).rows[0]
      if (!found) {
        found = (await db.query<TeamStarAllowance>('INSERT INTO rewards_domain_teamstarallowance (month, "limit", team_id) VALUES ($1, 0, $2) RETURNING *', [d.month, team.uuid])).rows[0]
      }
      const row = (await db.query<TeamStarAllowance>('SELECT * FROM rewards_domain_teamstarallowance WHERE id = $1 FOR UPDATE', [found.id])).rows[0]
      const used = (await db.query<{ value: number | null }>('SELECT SUM(amount) AS value FROM rewards_domain_starledgerentry WHERE allowance_id = $1', [row.id])).rows[0]?.value ?? 0
      if (d.limit < used) throw validationError('Hạn mức không được thấp hơn số đã cấp.')
      await db.query('UPDATE rewards_domain_teamstarallowance SET "limit" = $2 WHERE id = $1', [row.id, d.limit])
      await audit({ actor: request.user, action: 'rewards.allowance.updated', target: team, target_type: 'Team', changes: { month: d.month, limit: d.limit } })
      return { limit: d.limit, used }
    })
  },
})
