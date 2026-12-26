// ADR-0159 (replaces the two wallets of ADR-0151): one star wallet, one balance, like a bank account.
// Balance = the star ledger (star_balance). Opening the wallet adds opening_stars once; every later month adds
// monthly_give. Giving moves stars from my balance to the recipient (any number up to the balance, user 25/12/2026; max_per_gift is no longer used); redeeming holds
// stars from the same balance. HR/CEO edit the settings.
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
import { can_manage_funds, is_fund_keeper } from './funds.js'
import type { StarGift, StarSettings } from './models.js'
import { ensure_mapping } from './serializers.js'
import { _deps, star_balance } from './services.js'

const ACTIVE = ['probation', 'official']
const DEFAULTS = { monthly_give: 50, max_per_gift: 5, vnd_per_star: 1000, opening_stars: 100 }

/** Current month "YYYY-MM" in company time. */
export const current_month = (): string => localDate(now()).slice(0, 7)

type Settings = Pick<StarSettings, 'monthly_give' | 'max_per_gift' | 'vnd_per_star' | 'opening_stars'>

export async function star_settings(): Promise<Settings> {
  const row = (await currentDb().query<StarSettings>('SELECT * FROM rewards_domain_starsettings WHERE id = 1')).rows[0]
  return row
    ? { monthly_give: row.monthly_give, max_per_gift: row.max_per_gift, vnd_per_star: row.vnd_per_star, opening_stars: row.opening_stars ?? DEFAULTS.opening_stars }
    : { ...DEFAULTS }
}

/** "YYYY-MM" months strictly after `from`, up to and including `to`. */
export function months_after(from: string, to: string): string[] {
  const out: string[] = []
  let [y, m] = from.split('-').map(Number)
  for (;;) {
    m += 1
    if (m > 12) { m = 1; y += 1 }
    const key = `${y}-${String(m).padStart(2, '0')}`
    if (key > to) return out
    out.push(key)
  }
}

/**
 * Opening stars once and the monthly stars of every month after the opening month, for a person working
 * (Thử việc / Chính thức). Safe to call any number of times and at the same time: each entry has its own
 * idempotency key. actor_id is the login that triggered it (the ledger needs one).
 */
export async function ensure_allowance(employee: Pick<Employee, 'uuid' | 'employment_status'>, actor_id: number, settings?: Settings): Promise<void> {
  if (!ACTIVE.includes(employee.employment_status)) return
  const db = currentDb()
  const s = settings ?? await star_settings()
  const month = current_month()
  const at = now()
  await db.query(
    'INSERT INTO rewards_domain_starwallet (employee_id, opened_month, opened_at) VALUES ($1, $2, $3) ON CONFLICT (employee_id) DO NOTHING',
    [employee.uuid, month, at])
  const opened = (await db.query<{ opened_month: string }>('SELECT opened_month FROM rewards_domain_starwallet WHERE employee_id = $1', [employee.uuid])).rows[0].opened_month
  const add = async (amount: number, entry_type: string, reason: string, key: string) => {
    if (amount <= 0) return
    await db.query(
      `INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL) ON CONFLICT (idempotency_key) DO NOTHING`,
      [randomUUID(), amount, entry_type, reason, key, at, actor_id, employee.uuid])
  }
  await add(s.opening_stars, 'opening', 'Sao mở ví', `opening:${employee.uuid}`)
  for (const m of months_after(opened, month)) await add(s.monthly_give, 'allowance', `Sao tháng ${m.slice(5)}/${m.slice(0, 4)}`, `allowance:${employee.uuid}:${m}`)
}

/** ensure_allowance for everyone working (deploy command and the HR wallets list). */
export async function ensure_allowance_all(actor_id: number): Promise<number> {
  // 18/12/2026: the same entries as ensure_allowance for each person (same idempotency keys), in three statements
  // instead of ~4 per person: the HR/CEO wallet list runs this on every open.
  const db = currentDb()
  const s = await star_settings()
  const month = current_month()
  const at = now()
  const WORKING = "e.employment_status IN ('probation', 'official')"
  const people = (await db.query<{ n: number }>(
    `WITH opened AS (INSERT INTO rewards_domain_starwallet (employee_id, opened_month, opened_at)
       SELECT e.uuid, $1, $2 FROM people_domain_employee e WHERE ${WORKING} ON CONFLICT (employee_id) DO NOTHING RETURNING 1)
     SELECT count(*)::int AS n FROM people_domain_employee e WHERE ${WORKING}`, [month, at])).rows[0].n
  if (s.opening_stars > 0) {
    await db.query(
      `INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
       SELECT gen_random_uuid(), $1, 'opening', 'Sao mở ví', 'opening:' || e.uuid::text, $2, $3, e.uuid, NULL
         FROM people_domain_employee e WHERE ${WORKING} ON CONFLICT (idempotency_key) DO NOTHING`, [s.opening_stars, at, actor_id])
  }
  if (s.monthly_give > 0) {
    await db.query(
      `INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
       SELECT gen_random_uuid(), $1, 'allowance', 'Sao tháng ' || to_char(g.m, 'MM/YYYY'),
              'allowance:' || e.uuid::text || ':' || to_char(g.m, 'YYYY-MM'), $2, $3, e.uuid, NULL
         FROM people_domain_employee e JOIN rewards_domain_starwallet w ON w.employee_id = e.uuid
         CROSS JOIN LATERAL generate_series(to_date(w.opened_month, 'YYYY-MM') + interval '1 month', to_date($4, 'YYYY-MM'), interval '1 month') AS g(m)
        WHERE ${WORKING} ON CONFLICT (idempotency_key) DO NOTHING`, [s.monthly_give, at, actor_id, month])
  }
  return people
}

/** First day of next month "YYYY-MM-01": when the next monthly stars arrive. */
export const next_allowance_on = (): string => `${months_after(current_month(), '9999-12')[0]}-01`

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

const SHOW_AS = ['name', 'nick', 'anon'] as const
type ShowAs = typeof SHOW_AS[number]

/**
 * User 26/12/2026: the giver chooses the name everybody sees: their own (when nothing is sent), a nickname they type, or none.
 * `reason`: a short "vì điều gì" picked on the form.
 */
function GiveInput(raw: unknown): { recipient_uuid: string; amount: number; message: string; request_key: string; show_as: ShowAs; nickname: string; reason: string } {
  const data = ensure_mapping(raw)
  const errors: Errors = {}
  const recipient_uuid = uuidField(data, 'recipient_uuid', errors)
  const amount = intField(data, 'amount', errors, { min: 1, max: 100000 })
  const message = charField(data, 'message', errors, { maxLength: 500, required: false, allowBlank: true })
  const request_key = uuidField(data, 'request_key', errors)
  const show_as = (charField(data, 'show_as', errors, { maxLength: 8, required: false, allowBlank: true }) || 'name') as ShowAs
  if (!SHOW_AS.includes(show_as)) errors.show_as = ['Cách hiện tên không hợp lệ.']
  const nickname = py_strip(charField(data, 'nickname', errors, { maxLength: 30, required: false, allowBlank: true }) ?? '')
  if (show_as === 'nick' && !nickname) errors.nickname = ['Hãy nhập biệt danh.']
  const reason = py_strip(charField(data, 'reason', errors, { maxLength: 40, required: false, allowBlank: true }) ?? '')
  raiseIf(errors)
  return { recipient_uuid: recipient_uuid!, amount: amount!, message: py_strip(message ?? ''), request_key: request_key!, show_as, nickname: show_as === 'nick' ? nickname : '', reason }
}

type GiftRow = StarGift & { sender_name: string; recipient_name: string }

/** The name a gift shows for its giver; '' when the giver stays unnamed. `g` is the gift, `s` the giver. */
export const FROM_NAME_SQL = `CASE g.show_as WHEN 'name' THEN COALESCE(NULLIF(s.display_name, ''), s.employee_code) WHEN 'nick' THEN g.nickname ELSE '' END`
const from_name = (g: Pick<StarGift, 'show_as' | 'nickname'>, sender: string) => g.show_as === 'name' ? sender : g.show_as === 'nick' ? g.nickname : ''

const GIFT_SELECT = `SELECT g.*, s.display_name AS sender_name, r.display_name AS recipient_name FROM rewards_domain_stargift g
  JOIN people_domain_employee s ON s.uuid = g.sender_id JOIN people_domain_employee r ON r.uuid = g.recipient_id`

/** A gift I sent. */
const GiftSerializer = (g: GiftRow) => ({
  uuid: g.uuid, amount: g.amount, message: g.message, month: g.month, created_at: new Date(g.created_at).toISOString(),
  sender: g.sender_id, sender_name: g.sender_name, recipient: g.recipient_id, recipient_name: g.recipient_name,
  show_as: g.show_as, nickname: g.nickname, reason: g.reason,
})

/** A gift I received: only the name the giver chose to show goes out (user 26/12/2026), never who it really was. */
const ReceivedGiftSerializer = (g: GiftRow) => {
  const { sender: _sender, sender_name: _sender_name, show_as: _show_as, nickname: _nickname, ...rest } = GiftSerializer(g)
  return { ...rest, from_name: from_name(g, g.sender_name) }
}

/** POST rewards/give/: move stars from my balance to a colleague. */
export const GiveStarsView = defineView({
  async post(request) {
    const sender = await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    const d = GiveInput(request.data)
    if (d.recipient_uuid === sender.uuid) throw validationError({ recipient_uuid: 'Không tự tặng sao cho mình.' })
    try {
      return await atomic(async () => {
        const db = currentDb()
        // One giver at a time: two gifts sent together cannot both pass the balance check.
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
        const month = current_month()
        await ensure_allowance(sender, request.user.id!, settings)
        const left = Math.max(0, await star_balance(sender))
        if (d.amount > left) throw validationError({ amount: `Ví của bạn còn ${left} sao.` })
        const at = now()
        const ledger = randomUUID()
        // The receiver reads this line in "Lịch sử sao": it carries the name the giver chose, not the real one.
        const reason = `${from_name(d, sender.display_name || sender.employee_code) || 'Ẩn danh'} tặng${d.message ? `: ${d.message}` : ''}`
        await db.query(
          `INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
           VALUES ($1, $2, 'gift_sent', $3, $4, $5, $6, $7, NULL)`,
          [randomUUID(), -d.amount, Array.from(`Tặng ${recipient.display_name || recipient.employee_code}${d.message ? `: ${d.message}` : ''}`).slice(0, 500).join(''), `give-sent:${d.request_key}`, at, request.user.id, sender.uuid])
        await db.query(
          `INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
           VALUES ($1, $2, 'gift', $3, $4, $5, $6, $7, NULL)`,
          [ledger, d.amount, Array.from(reason).slice(0, 500).join(''), `give:${d.request_key}`, at, request.user.id, recipient.uuid])
        const gift = (await db.query<StarGift>(
          `INSERT INTO rewards_domain_stargift (uuid, created_at, month, amount, message, request_key, sender_id, recipient_id, ledger_id, show_as, nickname, reason)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
          [randomUUID(), at, month, d.amount, d.message, d.request_key, sender.uuid, recipient.uuid, ledger, d.show_as, d.nickname, d.reason])).rows[0]
        await notify([recipient], {
          kind: 'reward',
          title: `Bạn được tặng ${d.amount} sao`,
          body: d.message || 'Sao đã vào ví của bạn.',
          target_type: 'star_gift',
          target_uuid: gift.uuid,
          key_prefix: `star_gift:${gift.uuid}`,
        })
        await audit({ actor: request.user, action: 'rewards.stars.given', target: { _model: 'StarGift', pk: gift.uuid } as any, target_type: 'StarGift', changes: { recipient_uuid: recipient.uuid, amount: d.amount, show_as: d.show_as } })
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

/** GET rewards/wallet/: my one wallet (balance, held, money value) and recent gifts. */
export const WalletView = defineView({
  async get(request) {
    const me = await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    const db = currentDb()
    const settings = await star_settings()
    const month = current_month()
    await atomic(() => ensure_allowance(me, request.user.id!, settings))
    const used = await given_this_month(me, month)
    const balance = await star_balance(me)
    const held = await held_stars(me)
    const sent = (await db.query<GiftRow>(`${GIFT_SELECT} WHERE g.sender_id = $1 ORDER BY g.created_at DESC LIMIT 50`, [me.uuid])).rows
    const received = (await db.query<GiftRow>(`${GIFT_SELECT} WHERE g.recipient_id = $1 ORDER BY g.created_at DESC LIMIT 50`, [me.uuid])).rows
    const positions = await finance_positions(me)
    const manages_funds = await can_manage_funds(me)
    return {
      // Which money screens this person sees: payer confirms transfers; finance (accountants, HR/CEO) sees every bill.
      can_pay: positions.has('payment_accountant'),
      sees_payments: positions.size > 0 || request.user.hasPerm(GRANT_STARS_COMPANY),
      sees_funds: manages_funds || await is_fund_keeper(me, 'rewards'), // ADR-0169/0186: shows the Quỹ tab; funds/ checks again
      manages_funds,
      wallet: { balance, held, vnd: balance * settings.vnd_per_star, monthly: settings.monthly_give, opening: settings.opening_stars, next_on: next_allowance_on(), given_this_month: used },
      // Older screens during the switch: the same one balance under the old names.
      receive: { balance, held, vnd: balance * settings.vnd_per_star },
      give: { month, monthly: settings.monthly_give, used, remaining: Math.max(0, balance) },
      max_per_gift: settings.max_per_gift,
      vnd_per_star: settings.vnd_per_star,
      // The gift I save stars for; gone when the gift is closed or deleted.
      wish: (await db.query<{ gift_id: string }>('SELECT w.gift_id FROM rewards_domain_wish w JOIN rewards_domain_rewardgift g ON g.uuid = w.gift_id AND g.active WHERE w.employee_id = $1', [me.uuid])).rows[0]?.gift_id ?? null,
      sent: sent.map(GiftSerializer),
      received: received.map(ReceivedGiftSerializer),
    }
  },
})

/**
 * GET rewards/waiting-gifts/: gifts I have not opened yet, oldest first. A gift waits while its notification is unread, so
 * `uuid` is that notification: reading it (dashboard/notifications/<uuid>/read/) opens the gift. `from_name` is the name the
 * giver chose to show, '' when unnamed.
 */
export const WaitingGiftsView = defineView({
  async get(request) {
    const me = await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    return (await currentDb().query<{ uuid: string; amount: number; message: string; from_name: string; reason: string }>(
      `SELECT n.uuid, g.amount, g.message, ${FROM_NAME_SQL} AS from_name, g.reason FROM dashboard_domain_notification n JOIN rewards_domain_stargift g ON g.uuid = n.target_uuid
       JOIN people_domain_employee s ON s.uuid = g.sender_id
       WHERE n.recipient_id = $1 AND n.target_type = 'star_gift' AND n.read_at IS NULL AND g.recipient_id = $1 ORDER BY g.created_at LIMIT 50`, [me.uuid])).rows
  },
})

/** GET/PUT rewards/star-settings/: HR/CEO change the opening stars, the monthly stars, the per-gift cap and the star value. */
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
    const max_per_gift = data.max_per_gift === undefined ? undefined : intField(data, 'max_per_gift', errors, { min: 1, max: 100000 })
    const vnd_per_star = intField(data, 'vnd_per_star', errors, { min: 1, max: 100000000 })
    const opening_given = data.opening_stars !== undefined && data.opening_stars !== null
    const opening_stars = opening_given ? intField(data, 'opening_stars', errors, { min: 0, max: 100000 }) : undefined
    raiseIf(errors)
    return atomic(async () => {
      const before = await star_settings()
      await currentDb().query(
        `INSERT INTO rewards_domain_starsettings (id, monthly_give, max_per_gift, vnd_per_star, opening_stars, updated_at, updated_by_id) VALUES (1, $1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE SET monthly_give = $1, max_per_gift = $2, vnd_per_star = $3, opening_stars = $4, updated_at = $5, updated_by_id = $6`,
        [monthly_give, max_per_gift ?? before.max_per_gift, vnd_per_star, opening_stars ?? before.opening_stars, now(), request.user.id])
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

/** GET rewards/wallets/: HR/CEO see every wallet (to adjust it). */
export const WalletsAdminView = defineView({
  async get(request) {
    await get_actor_employee(request.user)
    await require_capability(request.user, GRANT_STARS_COMPANY)
    await atomic(() => ensure_allowance_all(request.user.id!))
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
