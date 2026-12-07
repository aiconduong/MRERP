// Port of rewards_domain/services.py
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, localDate, now, permissionDenied, validationError } from '@mrerp/core'
import type { RequestUser } from '@mrerp/core'
import { py_strip } from '../people_domain/employee_codes.js'
import { type Employee, require_employee_profile } from '../people_domain/models.js'
import { audit, isIntegrityError } from '../people_domain/services.js'
import { can_grant_stars, can_recognize } from './access.js'
import { GRANT_STARS_COMPANY, GRANT_STARS_SCOPED } from './capabilities.js'
import type { Recognition, StarLedgerEntry, TeamStarAllowance } from './models.js'

/** Test seam: dashboard_domain.services.notify_many (lazy import, as dashboard_domain may not be ported yet). */
export const _deps: { notify_many: ((o: Record<string, any>) => Promise<unknown>) | null } = { notify_many: null }

async function notify_many(o: Record<string, any>): Promise<unknown> {
  if (_deps.notify_many) return _deps.notify_many(o)
  const mod: any = await import('../dashboard_domain/services.js' as string)
  return mod.notify_many(o)
}

const ACTIVE = ['probation', 'official']

export async function create_recognition(o: { actor_user: RequestUser; recipients: Employee[]; category: string; message: string }): Promise<Recognition> {
  const { actor_user, recipients, category, message } = o
  const actor = await require_employee_profile(actor_user)
  if (!recipients.length) throw validationError({ recipient_uuids: 'Chọn ít nhất một người nhận.' })
  for (const target of recipients) {
    if (!ACTIVE.includes(target.employment_status) || !(await can_recognize(actor_user, target))) {
      throw permissionDenied('Bạn chỉ được ghi nhận người khác trong scope được cấp.')
    }
  }
  return atomic(async () => {
    const db = currentDb()
    const at = now()
    const recognition = (await db.query<Recognition>(
      `INSERT INTO rewards_domain_recognition (created_at, updated_at, uuid, category, message, moderated_at, moderated_by_id, sender_id)
       VALUES ($1, $1, $2, $3, $4, NULL, NULL, $5) RETURNING *`, [at, randomUUID(), category, message, actor.uuid])).rows[0]
    for (const r of recipients) {
      await db.query('INSERT INTO rewards_domain_recognition_recipients (recognition_id, employee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [recognition.uuid, r.uuid])
    }
    await notify_many({
      recipients,
      kind: 'recognition',
      title: `${actor.display_name || actor.employee_code} đã ghi nhận bạn`,
      body: `${category}: ${Array.from(message).slice(0, 240).join('')}`,
      target_type: 'recognition',
      target_uuid: recognition.uuid,
      key_prefix: `recognition:${recognition.uuid}`,
    })
    await audit({
      actor: actor_user,
      action: 'rewards.recognition.created',
      target: recognition,
      target_type: 'Recognition',
      changes: { recipient_count: recipients.length, category },
    })
    return recognition
  })
}

export async function star_balance(employee: Pick<Employee, 'uuid'>): Promise<number> {
  const r = await currentDb().query<{ total: number | null }>('SELECT SUM(amount) AS total FROM rewards_domain_starledgerentry WHERE employee_id = $1', [employee.uuid])
  return r.rows[0]?.total ?? 0
}

async function by_key(key: string): Promise<StarLedgerEntry | undefined> {
  return (await currentDb().query<StarLedgerEntry>('SELECT * FROM rewards_domain_starledgerentry WHERE idempotency_key = $1 ORDER BY created_at DESC LIMIT 1', [key])).rows[0]
}

export async function create_star_entry(o: { actor_user: RequestUser; employee: Employee; amount: number; reason: string; idempotency_key?: string | null }): Promise<StarLedgerEntry> {
  const { actor_user, employee, amount, reason } = o
  if (!actor_user.hasPerm(GRANT_STARS_SCOPED) || !(await can_grant_stars(actor_user, employee))) {
    throw permissionDenied('Bạn chỉ được cấp hoặc điều chỉnh sao trong scope được cấp.')
  }
  if (!ACTIVE.includes(employee.employment_status)) throw validationError('Nhân sự không còn đủ điều kiện nhận sao.')
  if (amount < 0 && !actor_user.hasPerm(GRANT_STARS_COMPANY)) throw permissionDenied('Chỉ HR/CEO được điều chỉnh giảm sao.')
  if (amount === 0 || Math.abs(amount) > 1_000_000) throw validationError({ amount: 'Số sao phải khác 0 và nằm trong giới hạn kỹ thuật.' })
  if (!py_strip(reason)) throw validationError({ reason: 'Lý do là bắt buộc.' })
  const normalized_key = o.idempotency_key || null
  const same = (e: StarLedgerEntry) => e.actor_id === actor_user.id && e.employee_id === employee.uuid && e.amount === amount && e.reason === py_strip(reason)
  if (normalized_key) {
    const existing = await by_key(normalized_key)
    if (existing) {
      if (same(existing)) return existing
      throw validationError({ idempotency_key: 'Khóa này đã được dùng cho giao dịch khác.' })
    }
  }
  try {
    return await atomic(async () => {
      const db = currentDb()
      await db.query('SELECT 1 FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [employee.uuid])
      if (normalized_key) {
        const old = await by_key(normalized_key)
        if (old) {
          if (same(old)) return old
          throw validationError('Mã giao dịch đã dùng.')
        }
      }
      let allowance: TeamStarAllowance | null = null
      if (!actor_user.hasPerm(GRANT_STARS_COMPANY)) {
        const month = localDate(now()).slice(0, 8) + '01'
        allowance = (await db.query<TeamStarAllowance>(
          'SELECT * FROM rewards_domain_teamstarallowance WHERE team_id = $1 AND month = $2 ORDER BY id LIMIT 1 FOR UPDATE', [employee.team_id, month])).rows[0] ?? null
        if (!allowance) throw validationError('Team chưa được HR/CEO thiết lập hạn mức sao tháng này.')
        const used = (await db.query<{ total: number | null }>('SELECT SUM(amount) AS total FROM rewards_domain_starledgerentry WHERE allowance_id = $1', [allowance.id])).rows[0]?.total ?? 0
        if (used + amount > allowance.limit) throw validationError('Vượt hạn mức cấp sao của Team trong tháng.')
      }
      const current = await star_balance(employee)
      if (current + amount < 0) throw validationError({ amount: 'Điều chỉnh không được làm số dư âm.' })
      const entry = (await db.query<StarLedgerEntry>(
        `INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [randomUUID(), amount, amount > 0 ? 'grant' : 'adjustment', py_strip(reason), normalized_key, now(), actor_user.id, employee.uuid, allowance?.id ?? null])).rows[0]
      await audit({
        actor: actor_user,
        action: 'rewards.stars.recorded',
        target: entry,
        target_type: 'StarLedgerEntry',
        changes: { employee_uuid: employee.uuid, amount, reason: 'provided' },
      })
      return entry
    })
  } catch (exc) {
    if (isIntegrityError(exc)) throw validationError({ idempotency_key: 'Giao dịch trùng đã được xử lý.' })
    throw exc
  }
}

export interface LeaderboardRow {
  rank: number
  employee_uuid: string
  display_name: string
  employee_code: string
  team_name: string | null
  stars: number
}

export async function leaderboard(period: string): Promise<LeaderboardRow[]> {
  const today = localDate(now())
  const [y, m] = today.split('-').map(Number)
  let start_date: string
  if (period === 'month') start_date = `${today.slice(0, 7)}-01`
  else if (period === 'quarter') start_date = `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')}-01`
  else if (period === 'year') start_date = `${y}-01-01`
  else throw validationError({ period: 'Chọn month, quarter hoặc year.' })
  // timezone.make_aware(datetime.combine(start_date, time.min)) in Asia/Bangkok (+07:00).
  const start = `${start_date}T00:00:00+07:00`
  const rows = (await currentDb().query<{ employee_id: string; display_name: string; employee_code: string; team_name: string | null; stars: number }>(
    `SELECT s.employee_id, e.display_name, e.employee_code, t.name AS team_name, SUM(s.amount) AS stars
     FROM rewards_domain_starledgerentry s
     JOIN people_domain_employee e ON e.uuid = s.employee_id
     LEFT JOIN people_domain_team t ON t.uuid = e.team_id
     WHERE s.created_at >= $1 AND s.entry_type IN ('grant', 'adjustment')
     GROUP BY s.employee_id, e.display_name, e.employee_code, t.name
     ORDER BY stars DESC, e.employee_code ASC`, [start])).rows
  return rows.filter(row => row.stars > 0).map((row, i) => ({
    rank: i + 1,
    employee_uuid: row.employee_id,
    display_name: row.display_name,
    employee_code: row.employee_code,
    team_name: row.team_name,
    stars: row.stars,
  }))
}
