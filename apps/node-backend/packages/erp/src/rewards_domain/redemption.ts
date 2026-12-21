// Port of rewards_domain/redemption.py: gift catalog and redemption hold/refund flow; ADR-0151 bill and payment steps.
import { randomUUID } from 'node:crypto'
import {
  type Ctx, type Errors, atomic, boolField, charField, choiceField, currentDb, dateField, defineView, drfDateTime, intField, notFound,
  now, pageWindow, permissionDenied, respond, uuidField, validationError,
} from '@mrerp/core'
import { pyIsoUtc } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { FileNotFoundError, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { get_actor_employee } from '../people_domain/access.js'
import { py_strip } from '../people_domain/employee_codes.js'
import type { Employee } from '../people_domain/models.js'
import { audit, isIntegrityError } from '../people_domain/services.js'
import { require_capability } from '../people_domain/views.js'
import { GRANT_STARS_COMPANY, MANAGE_GIFT_CATALOG, VIEW_REWARDS } from './capabilities.js'
import { type RewardGift, type RewardRedemption, RewardRedemption_Status, choice_display } from './models.js'
import { ensure_mapping } from './serializers.js'
import { star_balance } from './services.js'
import { ensure_allowance } from './wallets.js'
import { finance_positions, notify_employees } from './wallets.js'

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

export function RedemptionSerializer(row: RedemptionRow, bank = true): Record<string, unknown> {
  const out: Record<string, unknown> = {
    uuid: row.uuid, employee: row.employee_id, employee_name: row.employee_name, gift: row.gift_id, gift_title: row.gift_title,
    cost: row.cost, status: row.status, status_label: choice_display(RewardRedemption_Status, row.status), note: row.note,
    created_at: drfDateTime(row.created_at), updated_at: drfDateTime(row.updated_at),
    bill_submitted_at: row.bill_submitted_at ? drfDateTime(row.bill_submitted_at) : null,
    paid_at: row.paid_at ? drfDateTime(row.paid_at) : null,
    pay_note: row.pay_note ?? '',
  }
  // ADR-0151: bank details, bill and QR only for the owner, the accountants and HR/CEO (callers pass bank=false otherwise).
  if (bank) {
    Object.assign(out, {
      bank_name: row.bank_name ?? '', bank_account: row.bank_account ?? '', beneficiary: row.beneficiary ?? '',
      bill_amount_vnd: row.bill_amount_vnd === null || row.bill_amount_vnd === undefined ? null : Number(row.bill_amount_vnd),
      has_bill: !!row.bill_file, bill_name: row.bill_name ?? '', has_qr: !!row.qr_file, qr_name: row.qr_name ?? '',
    })
  }
  return out
}

async function payment_accountants(): Promise<Employee[]> {
  return (await currentDb().query<Employee>(
    `SELECT e.* FROM people_domain_employee e WHERE e.employment_status IN ('probation', 'official')
       AND e.uuid IN (SELECT employee_id FROM approval_domain_approvalposition WHERE position = 'payment_accountant')`)).rows
}

/** Who sees every redemption and its bank details: HR/CEO and the accountants. */
async function sees_all(request: Ctx, employee: Employee): Promise<{ all: boolean; payer: boolean }> {
  const positions = await finance_positions(employee)
  return { all: request.user.hasPerm(GRANT_STARS_COMPANY) || positions.size > 0, payer: positions.has('payment_accountant') }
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

export const DECISION_ACTIONS = ['approve', 'reject', 'cancel', 'fulfill', 'pay'] as const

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
    const mine = !(await sees_all(request, employee)).all || request.query.mine === '1'
    const conds: string[] = []
    const params: unknown[] = []
    if (mine) { params.push(employee.uuid); conds.push(`r.employee_id = $${params.length}`) }
    if (request.query.status) {
      if (!Object.prototype.hasOwnProperty.call(RewardRedemption_Status, request.query.status)) throw validationError('Trạng thái không hợp lệ.')
      params.push(request.query.status); conds.push(`r.status = $${params.length}`)
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    const count = (await db.query<{ n: number }>(`SELECT count(*) AS n FROM rewards_domain_rewardredemption r ${where}`, params)).rows[0].n
    const page = pageWindow({ absoluteUrl: request.absoluteUrl(), query: request.query }, count)
    const rows = (await db.query<RedemptionRow>(`${REDEMPTION_SELECT} ${where} ORDER BY r.created_at DESC LIMIT ${page.limit} OFFSET ${page.offset}`, params)).rows
    return page.body(rows.map(r => RedemptionSerializer(r)))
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
      await ensure_allowance(employee, request.user.id!)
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

// ADR-0151: pending → bill_submitted (employee sends the bill) → paid (payment accountant). approve/fulfill stay for old requests.
const TRANSITIONS: Record<string, [string[], string]> = {
  approve: [['pending'], 'approved'],
  fulfill: [['approved'], 'fulfilled'],
  pay: [['bill_submitted'], 'paid'],
  reject: [['pending', 'bill_submitted'], 'rejected'],
  cancel: [['pending', 'approved', 'bill_submitted'], 'cancelled'],
}

export const RedemptionDecisionView = defineView({
  async post(request) {
    const employee = await actor(request)
    const uuid = request.params.uuid
    const input = DecisionInput(request.data)
    const action = input.action
    const manager = request.user.hasPerm(GRANT_STARS_COMPANY)
    const { all, payer } = await sees_all(request, employee)
    const db = currentDb()
    const reference = (await db.query<RewardRedemption>(
      `SELECT * FROM rewards_domain_rewardredemption WHERE uuid = $1 ${all ? '' : 'AND employee_id = $2'}`, all ? [uuid] : [uuid, employee.uuid])).rows[0]
    if (!reference) throw notFound()
    const own = reference.employee_id === employee.uuid
    if (action === 'cancel' && !own && !manager) throw permissionDenied('Chỉ người đổi quà hoặc HR/CEO được hủy.')
    if ((action === 'approve' || action === 'fulfill') && (!manager || own)) throw permissionDenied('Cần HR/CEO khác duyệt và xác nhận trao quà.')
    if (action === 'pay' && (!payer || own)) throw permissionDenied('Chỉ Kế toán thanh toán (không phải người đổi quà) xác nhận đã chuyển tiền.')
    if (action === 'reject' && (own || !(manager || payer))) throw permissionDenied('Cần Kế toán thanh toán hoặc HR/CEO khác từ chối.')
    return atomic(async () => {
      const q = currentDb()
      await q.query('SELECT 1 FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [reference.employee_id])
      const row = (await q.query<RewardRedemption>('SELECT * FROM rewards_domain_rewardredemption WHERE uuid = $1 FOR UPDATE', [uuid])).rows[0]
      const note = py_strip(input.note ?? '')
      const [from, target] = TRANSITIONS[action]
      if (row.status === target) return RedemptionSerializer(await redemption_row(row.uuid))
      if (!from.includes(row.status)) {
        throw validationError(action === 'cancel' ? 'Chỉ hủy trước khi chuyển tiền hoặc trao quà.' : 'Trạng thái đã thay đổi. Tải lại yêu cầu.')
      }
      if (action === 'reject' && row.status === 'bill_submitted' && !payer) throw permissionDenied('Bill đã gửi: chỉ Kế toán thanh toán từ chối.')
      if (action === 'reject' || action === 'cancel') {
        if (!note) throw validationError('Cần lý do hủy hoặc từ chối.')
        const gift = (await q.query<RewardGift>('SELECT * FROM rewards_domain_rewardgift WHERE uuid = $1 FOR UPDATE', [row.gift_id])).rows[0]
        await q.query('UPDATE rewards_domain_rewardgift SET stock = $2, updated_at = $3 WHERE uuid = $1', [gift.uuid, gift.stock + 1, now()])
        await q.query(
          `INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
           VALUES ($1, $2, 'refund', $3, $4, $5, $6, $7, NULL)`,
          [randomUUID(), row.cost, `Hoàn sao: ${row.gift_title}`, `refund:${row.uuid}`, now(), request.user.id, row.employee_id])
      }
      const saved = action === 'pay'
        ? (await q.query<RewardRedemption>(
          'UPDATE rewards_domain_rewardredemption SET status = $2, pay_note = $3, paid_by_id = $4, paid_at = $5, processed_by_id = $4, updated_at = $5 WHERE uuid = $1 RETURNING *',
          [row.uuid, target, note, request.user.id, now()])).rows[0]
        : (await q.query<RewardRedemption>(
          'UPDATE rewards_domain_rewardredemption SET status = $2, note = $3, processed_by_id = $4, updated_at = $5 WHERE uuid = $1 RETURNING *',
          [row.uuid, target, note, request.user.id, now()])).rows[0]
      await audit({ actor: request.user, action: `rewards.redemption.${target}`, target: saved, target_type: 'RewardRedemption', changes: { note } })
      if (!own && (action === 'pay' || action === 'reject' || action === 'cancel')) {
        const owner = (await q.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [row.employee_id])).rows[0]
        await notify_employees([owner], {
          kind: 'reward',
          title: action === 'pay' ? `Đã chuyển tiền: ${row.gift_title}` : `Đổi quà không được duyệt: ${row.gift_title}`,
          body: action === 'pay' ? (note || 'Kế toán đã chuyển tiền theo bill của bạn.') : `${note} — sao đã hoàn vào ví nhận.`,
          target_type: 'reward_redemption', target_uuid: row.uuid, key_prefix: `redemption:${row.uuid}:${target}`,
        })
      }
      return RedemptionSerializer(await redemption_row(saved.uuid))
    })
  },
})

/** BillInput: multipart text fields of the bill form. */
function BillInput(raw: unknown): { bank_name: string; bank_account: string; beneficiary: string; bill_amount_vnd: number } {
  const data = ensure_mapping(raw)
  const errors: Errors = {}
  const bank_name = charField(data, 'bank_name', errors, { maxLength: 120 })
  const bank_account = charField(data, 'bank_account', errors, { maxLength: 40 })
  const beneficiary = charField(data, 'beneficiary', errors, { maxLength: 120 })
  const bill_amount_vnd = intField(data, 'bill_amount_vnd', errors, { min: 1, max: 1_000_000_000 })
  if (bank_account && !errors.bank_account && !/^[0-9A-Za-z .-]{4,40}$/.test(bank_account.trim())) errors.bank_account = ['Số tài khoản không hợp lệ.']
  raiseIf(errors)
  return { bank_name: py_strip(bank_name!), bank_account: py_strip(bank_account!), beneficiary: py_strip(beneficiary!), bill_amount_vnd: bill_amount_vnd! }
}

const IMAGE_OR_PDF = /\.(jpe?g|png|webp|gif|pdf)$/i

/** POST redemptions/<uuid>/bill/ (multipart): the employee sends the bill photo, bank details and an optional QR. */
export const RedemptionBillView = defineView({
  async post(request) {
    const employee = await actor(request)
    const uuid = request.params.uuid
    const d = BillInput(request.data)
    const bill = request.files.find(f => f.field === 'bill')
    const qr = request.files.find(f => f.field === 'qr')
    for (const f of [bill, qr]) if (f && !IMAGE_OR_PDF.test(f.filename ?? '')) throw validationError({ attachments: 'Chỉ nhận ảnh (jpg, png, webp, gif) hoặc PDF.' })
    const stored: string[] = []
    const replaced: string[] = []
    try {
      const out = await atomic(async () => {
        const db = currentDb()
        const row = (await db.query<RewardRedemption>('SELECT * FROM rewards_domain_rewardredemption WHERE uuid = $1 AND employee_id = $2 FOR UPDATE', [uuid, employee.uuid])).rows[0]
        if (!row) throw notFound()
        if (!['pending', 'approved', 'bill_submitted'].includes(row.status)) throw validationError('Đơn đã kết thúc, không gửi bill được.')
        if (!bill && !row.bill_file) throw validationError({ bill: 'Cần ảnh bill.' })
        const sets: Record<string, unknown> = { ...d }
        if (bill) {
          const meta = await save_upload(bill, 'rewards')
          stored.push(meta.storage_key)
          if (row.bill_file) replaced.push(row.bill_file)
          Object.assign(sets, { bill_file: meta.storage_key, bill_name: Array.from(meta.original_name).slice(0, 200).join(''), bill_type: meta.content_type })
        }
        if (qr) {
          const meta = await save_upload(qr, 'rewards')
          stored.push(meta.storage_key)
          if (row.qr_file) replaced.push(row.qr_file)
          Object.assign(sets, { qr_file: meta.storage_key, qr_name: Array.from(meta.original_name).slice(0, 200).join(''), qr_type: meta.content_type })
        }
        const at = now()
        Object.assign(sets, { status: 'bill_submitted', bill_submitted_at: at, updated_at: at })
        const keys = Object.keys(sets)
        await db.query(`UPDATE rewards_domain_rewardredemption SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE uuid = $1`, [uuid, ...keys.map(k => sets[k])])
        await audit({ actor: request.user, action: 'rewards.redemption.bill_submitted', target: row, target_type: 'RewardRedemption', changes: { bill_amount_vnd: d.bill_amount_vnd, resent: row.status === 'bill_submitted' } })
        await notify_employees((await payment_accountants()).filter(e => e.uuid !== employee.uuid), {
          kind: 'reward',
          title: `${employee.display_name || employee.employee_code} gửi bill đổi quà`,
          body: `${row.gift_title}: ${d.bill_amount_vnd.toLocaleString('vi-VN')}đ — cần chuyển tiền.`,
          target_type: 'reward_redemption', target_uuid: row.uuid, key_prefix: `redemption:${row.uuid}:bill:${randomUUID()}`,
        })
        return RedemptionSerializer(await redemption_row(uuid))
      })
      for (const key of replaced) await delete_stored_file(key)
      return out
    } catch (exc) {
      for (const key of stored) await delete_stored_file(key)
      throw exc
    }
  },
})

/** GET redemptions/<uuid>/file/?kind=bill|qr: the bill or QR, for the owner, the accountants and HR/CEO. */
export const RedemptionFileView = defineView({
  async get(request) {
    const employee = await actor(request)
    const { all } = await sees_all(request, employee)
    const row = (await currentDb().query<RewardRedemption>(
      `SELECT * FROM rewards_domain_rewardredemption WHERE uuid = $1 ${all ? '' : 'AND employee_id = $2'}`, all ? [request.params.uuid] : [request.params.uuid, employee.uuid])).rows[0]
    if (!row) throw notFound()
    const kind = request.query.kind === 'qr' ? 'qr' : 'bill'
    const key = kind === 'qr' ? row.qr_file : row.bill_file
    if (!key) throw notFound()
    try {
      return await protected_file_response(key, (kind === 'qr' ? row.qr_name : row.bill_name) || kind, (kind === 'qr' ? row.qr_type : row.bill_type) || 'application/octet-stream')
    } catch (e) {
      if (e instanceof FileNotFoundError) throw notFound()
      throw e
    }
  },
})

/** ADR-0151: Team star allowances are retired (the table keeps its rows). GET answers empty; POST refuses. */
export const AllowancesView = defineView({
  async get(request) {
    await actor(request)
    return { teams: [], allowances: [], retired: true }
  },
  async post(request) {
    await actor(request, true)
    throw validationError('Hạn mức sao Team đã thay bằng ví tặng (ADR-0151). Chỉnh số sao mỗi tháng ở Cài đặt sao.')
  },
})
