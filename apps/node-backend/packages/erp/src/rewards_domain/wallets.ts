// ADR-0151: two star wallets. The give wallet is monthly_give stars a month (back to full each month), at most
// max_per_gift per gift; the receive wallet is the star ledger (star_balance). HR/CEO edit the settings.
import { randomUUID } from 'node:crypto'
import {
  type Errors, atomic, charField, currentDb, defineView, intField, localDate, notFound, now, respond, uuidField,
  validationError,
} from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import { py_strip } from '../people_domain/employee_codes.js'
import type { Employee } from '../people_domain/models.js'
import { audit, isIntegrityError } from '../people_domain/services.js'
import { require_capability } from '../people_domain/views.js'
import { GRANT_STARS_COMPANY, VIEW_REWARDS } from './capabilities.js'
import type { StarGift, StarSettings } from './models.js'
import { ensure_mapping } from './serializers.js'
import { _deps, star_balance } from './services.js'

const ACTIVE = ['probation', 'official']
const DEFAULTS = { monthly_give: 50, max_per_gift: 5, vnd_per_star: 1000 }

/** Current month "YYYY-MM" in company time. */
export const current_month = (): string => localDate(now()).slice(0, 7)

export async function star_settings(): Promise<Pick<StarSettings, 'monthly_give' | 'max_per_gift' | 'vnd_per_star'>> {
  const row = (await currentDb().query<StarSettings>('SELECT * FROM rewards_domain_starsettings WHERE id = 1')).rows[0]
  return row ? { monthly_give: row.monthly_give, max_per_gift: row.max_per_gift, vnd_per_star: row.vnd_per_star } : { ...DEFAULTS }
}

export async function given_this_month(sender: Pick<Employee, 'uuid'>, month = current_month()): Promise<number> {
  const r = await currentDb().query<{ total: string | number | null }>(
    'SELECT SUM(amount) AS total FROM rewards_domain_stargift WHERE sender_id = $1 AND month = $2', [sender.uuid, month])
  return Number(r.rows[0]?.total ?? 0)
}

/** Stars held by open redemptions (not yet paid, refunded or fulfilled). */
export async function held_stars(employee: Pick<Employee, 'uuid'>): Promise<number> {
  const r = await currentDb().query<{ total: string | number | null }>(
    "SELECT SUM(cost) AS total FROM rewards_domain_rewardredemption WHERE employee_id = $1 AND status IN ('pending', 'approved', 'bill_submitted')",
    [employee.uuid])
  return Number(r.rows[0]?.total ?? 0)
}

/** Approval positions (Yêu cầu chính thức settings) of an employee: payment_accountant confirms the money, chief_accountant views. */
export async function finance_positions(employee: Pick<Employee, 'uuid'>): Promise<Set<string>> {
  const rows = (await currentDb().query<{ position: string }>(
    "SELECT DISTINCT position FROM approval_domain_approvalposition WHERE employee_id = $1 AND position IN ('payment_accountant', 'chief_accountant')",
    [employee.uuid])).rows
  return new Set(rows.map(r => r.position))
}

const raiseIf = (errors: Errors) => { if (Object.keys(errors).length) throw validationError(errors as Record<string, unknown>) }

function GiveInput(raw: unknown): { recipient_uuid: string; amount: number; message: string; request_key: string } {
  const data = ensure_mapping(raw)
  const errors: Errors = {}
  const recipient_uuid = uuidField(data, 'recipient_uuid', errors)
  const amount = intField(data, 'amount', errors, { min: 1, max: 100000 })
  const message = charField(data, 'message', errors, { maxLength: 500, required: false, allowBlank: true })
  const request_key = uuidField(data, 'request_key', errors)
  raiseIf(errors)
  return { recipient_uuid: recipient_uuid!, amount: amount!, message: py_strip(message ?? ''), request_key: request_key! }
}

type GiftRow = StarGift & { sender_name: string; recipient_name: string }

const GIFT_SELECT = `SELECT g.*, s.display_name AS sender_name, r.display_name AS recipient_name FROM rewards_domain_stargift g
  JOIN people_domain_employee s ON s.uuid = g.sender_id JOIN people_domain_employee r ON r.uuid = g.recipient_id`

const GiftSerializer = (g: GiftRow) => ({
  uuid: g.uuid, amount: g.amount, message: g.message, month: g.month, created_at: new Date(g.created_at).toISOString(),
  sender: g.sender_id, sender_name: g.sender_name, recipient: g.recipient_id, recipient_name: g.recipient_name,
})

/** POST rewards/give/: give stars from one's own give wallet. */
export const GiveStarsView = defineView({
  async post(request) {
    const sender = await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    const d = GiveInput(request.data)
    if (d.recipient_uuid === sender.uuid) throw validationError({ recipient_uuid: 'Không tự tặng sao cho mình.' })
    try {
      return await atomic(async () => {
        const db = currentDb()
        // One giver at a time: two gifts sent together cannot both pass the monthly check.
        await db.query('SELECT 1 FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [sender.uuid])
        const old = (await db.query<StarGift>('SELECT * FROM rewards_domain_stargift WHERE request_key = $1', [d.request_key])).rows[0]
        if (old) {
          if (old.sender_id !== sender.uuid || old.recipient_id !== d.recipient_uuid || old.amount !== d.amount) throw validationError('Mã yêu cầu đã được sử dụng.')
          return GiftSerializer((await db.query<GiftRow>(`${GIFT_SELECT} WHERE g.uuid = $1`, [old.uuid])).rows[0])
        }
        const recipient = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [d.recipient_uuid])).rows[0]
        if (!recipient) throw notFound()
        if (!ACTIVE.includes(recipient.employment_status)) throw validationError({ recipient_uuid: 'Người nhận không còn làm việc.' })
        const settings = await star_settings()
        if (d.amount > settings.max_per_gift) throw validationError({ amount: `Mỗi lần tặng tối đa ${settings.max_per_gift} sao.` })
        const month = current_month()
        const used = await given_this_month(sender, month)
        const left = Math.max(0, settings.monthly_give - used)
        if (d.amount > left) throw validationError({ amount: `Ví tặng tháng này còn ${left} sao.` })
        const at = now()
        const ledger = randomUUID()
        const reason = `${sender.display_name || sender.employee_code} tặng${d.message ? `: ${d.message}` : ''}`
        await db.query(
          `INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
           VALUES ($1, $2, 'gift', $3, $4, $5, $6, $7, NULL)`,
          [ledger, d.amount, Array.from(reason).slice(0, 500).join(''), `give:${d.request_key}`, at, request.user.id, recipient.uuid])
        const gift = (await db.query<StarGift>(
          `INSERT INTO rewards_domain_stargift (uuid, created_at, month, amount, message, request_key, sender_id, recipient_id, ledger_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
          [randomUUID(), at, month, d.amount, d.message, d.request_key, sender.uuid, recipient.uuid, ledger])).rows[0]
        await notify([recipient], {
          kind: 'reward',
          title: `${sender.display_name || sender.employee_code} tặng bạn ${d.amount} sao`,
          body: d.message || 'Sao đã vào ví nhận của bạn.',
          target_type: 'star_gift',
          target_uuid: gift.uuid,
          key_prefix: `star_gift:${gift.uuid}`,
        })
        await audit({ actor: request.user, action: 'rewards.stars.given', target: { _model: 'StarGift', pk: gift.uuid } as any, target_type: 'StarGift', changes: { recipient_uuid: recipient.uuid, amount: d.amount } })
        return respond(201, GiftSerializer({ ...gift, sender_name: sender.display_name, recipient_name: recipient.display_name }))
      })
    } catch (exc) {
      if (isIntegrityError(exc)) throw validationError('Mã yêu cầu đã được sử dụng.')
      throw exc
    }
  },
})

async function notify(recipients: Employee[], o: { kind: string; title: string; body: string; target_type: string; target_uuid: string; key_prefix: string }) {
  if (_deps.notify_many) return _deps.notify_many({ recipients, ...o })
  const mod: any = await import('../dashboard_domain/services.js' as string)
  return mod.notify_many({ recipients, ...o })
}
export { notify as notify_employees }

/** GET rewards/wallet/: my receive wallet, give wallet and recent gifts. */
export const WalletView = defineView({
  async get(request) {
    const me = await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    const db = currentDb()
    const settings = await star_settings()
    const month = current_month()
    const used = await given_this_month(me, month)
    const balance = await star_balance(me)
    const sent = (await db.query<GiftRow>(`${GIFT_SELECT} WHERE g.sender_id = $1 ORDER BY g.created_at DESC LIMIT 50`, [me.uuid])).rows
    const received = (await db.query<GiftRow>(`${GIFT_SELECT} WHERE g.recipient_id = $1 ORDER BY g.created_at DESC LIMIT 50`, [me.uuid])).rows
    const positions = await finance_positions(me)
    return {
      // Which money screens this person sees: payer confirms transfers; finance (accountants, HR/CEO) sees every bill.
      can_pay: positions.has('payment_accountant'),
      sees_payments: positions.size > 0 || request.user.hasPerm(GRANT_STARS_COMPANY),
      receive: { balance, held: await held_stars(me), vnd: balance * settings.vnd_per_star },
      give: { month, monthly: settings.monthly_give, used, remaining: Math.max(0, settings.monthly_give - used) },
      max_per_gift: settings.max_per_gift,
      vnd_per_star: settings.vnd_per_star,
      sent: sent.map(GiftSerializer),
      received: received.map(GiftSerializer),
    }
  },
})

/** GET/PUT rewards/star-settings/: HR/CEO change the monthly give wallet, the per-gift cap and the star value. */
export const StarSettingsView = defineView({
  async get(request) {
    await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    return star_settings()
  },
  async put(request) {
    await get_actor_employee(request.user)
    await require_capability(request.user, GRANT_STARS_COMPANY)
    const data = ensure_mapping(request.data)
    const errors: Errors = {}
    const monthly_give = intField(data, 'monthly_give', errors, { min: 0, max: 100000 })
    const max_per_gift = intField(data, 'max_per_gift', errors, { min: 1, max: 100000 })
    const vnd_per_star = intField(data, 'vnd_per_star', errors, { min: 1, max: 100000000 })
    raiseIf(errors)
    return atomic(async () => {
      const before = await star_settings()
      await currentDb().query(
        `INSERT INTO rewards_domain_starsettings (id, monthly_give, max_per_gift, vnd_per_star, updated_at, updated_by_id) VALUES (1, $1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET monthly_give = $1, max_per_gift = $2, vnd_per_star = $3, updated_at = $4, updated_by_id = $5`,
        [monthly_give, max_per_gift, vnd_per_star, now(), request.user.id])
      const after = await star_settings()
      await audit({ actor: request.user, action: 'rewards.star_settings.updated', target: { _model: 'StarSettings', pk: 1 } as any, target_type: 'StarSettings', changes: { before, after } })
      return after
    })
  },
})

/** GET rewards/give-audience/: everyone working, except me (anyone can receive gifted stars). */
export const GiveAudienceView = defineView({
  async get(request) {
    const me = await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    const rows = (await currentDb().query<Employee & { team_name: string | null }>(
      `SELECT e.*, t.name AS team_name FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id
       WHERE e.employment_status IN ('probation', 'official') AND e.uuid <> $1
         AND NOT EXISTS (SELECT 1 FROM auth_user u WHERE u.id = e.identity_user_id AND u.is_superuser)
       ORDER BY e.display_name, e.employee_code`, [me.uuid])).rows
    return rows.map(e => ({ uuid: e.uuid, employee_code: e.employee_code, display_name: e.display_name, team_name: e.team_name }))
  },
})

/** GET rewards/wallets/: HR/CEO see every receive wallet (to adjust it). */
export const WalletsAdminView = defineView({
  async get(request) {
    await get_actor_employee(request.user)
    await require_capability(request.user, GRANT_STARS_COMPANY)
    const month = current_month()
    const rows = (await currentDb().query<{ uuid: string; employee_code: string; display_name: string; team_name: string | null; balance: string | null; given: string | null }>(
      `SELECT e.uuid, e.employee_code, e.display_name, t.name AS team_name,
         (SELECT SUM(amount) FROM rewards_domain_starledgerentry s WHERE s.employee_id = e.uuid) AS balance,
         (SELECT SUM(amount) FROM rewards_domain_stargift g WHERE g.sender_id = e.uuid AND g.month = $1) AS given
       FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id
       WHERE e.employment_status IN ('probation', 'official')
         AND NOT EXISTS (SELECT 1 FROM auth_user u WHERE u.id = e.identity_user_id AND u.is_superuser)
       ORDER BY e.display_name, e.employee_code`, [month])).rows
    return rows.map(r => ({ uuid: r.uuid, employee_code: r.employee_code, display_name: r.display_name, team_name: r.team_name, balance: Number(r.balance ?? 0), given: Number(r.given ?? 0) }))
  },
})
