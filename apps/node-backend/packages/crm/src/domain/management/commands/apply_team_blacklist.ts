// Port of crm_domain/management/commands/apply_team_blacklist.py.
// ADR-0125 (user 03/12/2026): "hồi tố các đơn đưa vào sai quy tắc blacklist" — "tháng 12 thôi, nhưng phải cập nhật
// blacklist trước"; "Loại hết theo danh sách".
//
// Excludes the accepted orders of one Team, from a day of the current month, whose phone is blocked by the blacklist as
// it is now (the shared file matched by phone_key, plus the Team's own Sheet list). Dry run by default; --commit writes.
// Same steps as webcake_reconcile.drop_cancelled: the report row turns excluded, its Order is deleted (an Order already
// used elsewhere is PROTECTed and is reported, not forced), the inbox row says phone_blacklisted. Phones never printed.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, localDate, now } from '@mrerp/core'
import { PyDecimal } from '../../../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyDateFromIso } from '../../../../../core/src/extra/crm-sheet-a-pyio.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { isDict, pyStr, pyStrCmp, pyTruthy, pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { BlacklistUnavailable, check, normalize_phone } from '../../webcake_blacklist.js'

export const help = "ADR-0125: exclude this month's accepted orders of one Team whose phone is blacklisted (dry run unless --commit)."

export interface Options {
  team: string
  /** --from (dest date_from), YYYY-MM-DD, not before this month */
  date_from: string
  commit?: boolean
  /** Only with the user's own approval. */
  allow_closed_month?: boolean
  stdout?: CommandOutput
}

/** django.db.models.ProtectedError */
export class ProtectedError extends Error {
  constructor() { super('protected'); this.name = 'ProtectedError' }
}

interface Hit { id: number; date: string; amount: string | null; currency: string }

/** Order.delete(): lines cascade; settlements and company sources PROTECT a used order. */
async function deleteOrder(order: string): Promise<void> {
  const db = currentDb()
  const used = await db.query(`SELECT 1 FROM crm_domain_settlement WHERE order_id = $1
    UNION ALL SELECT 1 FROM crm_domain_companyordersource WHERE order_id = $1
    UNION ALL SELECT 1 FROM crm_domain_webcakereportorder WHERE order_id = $1 LIMIT 1`, [order])
  if (used.rows.length) throw new ProtectedError()
  await db.query('DELETE FROM crm_domain_orderline WHERE order_id = $1', [order])
  await db.query('DELETE FROM crm_domain_order WHERE uuid = $1', [order])
}

/** total[currency] += amount or 0, with Python Decimal exponents. */
function addMoney(total: Map<string, PyDecimal>, currency: string, amount: string | null) {
  const value = amount !== null && !PyDecimal.of(amount).isZero() ? PyDecimal.of(amount) : PyDecimal.of(0)
  total.set(currency, (total.get(currency) ?? PyDecimal.of('0')).add(value))
}

export async function handle(o: Options): Promise<void> {
  const stdout = outputWrapper(o.stdout)
  let team: string, start: string
  try {
    team = pyUUID(o.team)
    start = pyDateFromIso(o.date_from)
  } catch {
    throw new CommandError('Team UUID hoặc ngày không hợp lệ.')
  }
  if (start < localDate(now()).slice(0, 8) + '01' && !o.allow_closed_month) {
    throw new CommandError('Ngày bắt đầu thuộc tháng đã qua; người dùng chỉ duyệt hồi tố tháng hiện tại.')
  }
  const hits: Hit[] = []
  try {
    const reports = await currentDb().query<Hit & { details: any }>(
      `SELECT r.id, r.date::text AS date, r.amount, r.currency, s.details
       FROM crm_domain_webcakereportorder r
       JOIN crm_domain_webcakereportbinding b ON b.id = r.binding_id
       JOIN crm_domain_webcakesourceorder s ON s.id = r.source_id
       WHERE r.state = 'accepted' AND b.team_uuid = $1 AND r.date >= $2
       ORDER BY r.date, r.id`, [team, start])
    for (const report of reports.rows) {
      const details = pyTruthy(report.details) ? report.details : {}
      const raw = isDict(details) ? details.phone_number : undefined
      let phone: string
      try {
        phone = normalize_phone(pyTruthy(raw) ? pyStr(raw) : '')
      } catch {
        continue
      }
      if ((await check(phone, team))[1]) hits.push({ id: report.id, date: report.date, amount: report.amount, currency: report.currency })
    }
  } catch (e) {
    if (e instanceof BlacklistUnavailable) throw new CommandError('Chưa đọc được blacklist; không làm gì.')
    throw e
  }
  const days = new Map<string, [number, Map<string, PyDecimal>]>()
  for (const r of hits) {
    const day = days.get(r.date) ?? [0, new Map<string, PyDecimal>()]
    days.set(r.date, day)
    day[0] += 1
    addMoney(day[1], r.currency, r.amount)
  }
  for (const [day, [n, money]] of [...days.entries()].sort(([a], [b]) => pyStrCmp(a, b))) {
    const parts = [...money.entries()].sort(([a], [b]) => pyStrCmp(a, b)).map(([k, v]) => `${v.toString()} ${k}`)
    stdout.write(`${day}: ${n} đơn · ` + parts.join(', '))
  }
  stdout.write(`Tổng: ${hits.length} đơn` + (o.commit ? '' : ' (chạy thử, chưa ghi gì)'))
  if (!o.commit || !hits.length) return
  let done = 0, kept = 0
  const total = new Map<string, PyDecimal>()
  for (const r of hits) {
    try {
      await atomic(async () => {
        const db = currentDb()
        const report = (await db.query<any>(
          `SELECT r.id, r.state, r.order_id::text AS order_id, r.revision, r.amount, r.currency,
                  s.organization_id, s.display_id, s.details
           FROM crm_domain_webcakereportorder r JOIN crm_domain_webcakesourceorder s ON s.id = r.source_id
           WHERE r.id = $1 FOR UPDATE`, [r.id])).rows[0]
        if (!report) throw new Error('WebcakeReportOrder.DoesNotExist')
        if (report.state !== 'accepted') return
        const order: string | null = report.order_id
        await db.query(`UPDATE crm_domain_webcakereportorder SET state = 'excluded', reason = 'phone_blacklisted', order_id = NULL,
          revision = $2, updated_at = $3 WHERE id = $1`, [report.id, report.revision + 1, now().toISOString()])
        if (order) await deleteOrder(order)
        const details = pyTruthy(report.details) ? report.details : {}
        const page = isDict(details) && details.page_id !== undefined ? details.page_id : null
        await db.query(`UPDATE crm_domain_webcakewebhookinbox SET state = 'excluded', reason = 'phone_blacklisted',
          next_attempt_at = NULL, processed_at = $4
          WHERE organization_id = $1 AND display_id = $2 AND page_id = $3::uuid`,
          [report.organization_id, report.display_id, page === null ? null : pyStr(page), now().toISOString()])
        done += 1
        addMoney(total, report.currency, report.amount)
      })
    } catch (e) {
      if (e instanceof ProtectedError) kept += 1 // the Order is already used (settlement, company source): left for a person to look at
      else throw e
    }
  }
  await currentDb().query(
    `INSERT INTO crm_domain_audit (uuid, actor_uuid, action, kind, object_uuid, before, after, reason, created_at)
     VALUES ($1, '00000000-0000-0000-0000-000000000000', 'team_blacklist.retroactive', 'webcake', $2, '{}', $3, $4, $5)`,
    [randomUUID(), team, JSON.stringify({
      team_uuid: team, from: start, orders: done, protected: kept,
      amount: Object.fromEntries([...total.entries()].map(([k, v]) => [k, v.toString()])),
    }), 'ADR-0125 hồi tố tháng hiện tại', now().toISOString()])
  stdout.write(`Đã loại ${done} đơn` + (kept ? `; ${kept} đơn đã được dùng ở nơi khác nên giữ nguyên` : ''))
}
