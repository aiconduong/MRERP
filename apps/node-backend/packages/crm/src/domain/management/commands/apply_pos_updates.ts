// Port of crm_domain/management/commands/apply_pos_updates.py.
// ADR-0137 (user 04/12/2026: "Duyệt cập nhật"): POS orders already counted that the sale changed on POS afterwards
// (an upsell "Buy 1 = 399" -> "Buy 3 = 449", a cancellation) are counted again from their newest POS version, for one
// Team, from a day of the current month.
//
// The old report row is removed (its amount, person and revision kept in the Audit `pos_counted.recounted`) and the
// newest POS version goes through the POS reader's usual path (ADR-0111): every usual rule decides again (package and
// price, the person by campaign ADR-0133, repeat, blacklist, canceled -> excluded ADR-0134). The order's day is the
// POS creation day, unchanged.
//
// Only orders whose customer phone and creation time are unchanged; a reviewer's decision is never touched; an Order
// already used elsewhere (settlement) is left for a person to look at. By default only the orders whose newest version
// also names another person (the set the user approved); --all takes every changed counted order. Dry run by default;
// --commit writes. Phones and names are never printed.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, localDate, now } from '@mrerp/core'
import {
  ProtectedError, bump, hcmMidnightMs, isDrfValidationError, mostCommon, pyFormatThousands0f,
} from '../../../../../core/src/extra/crm-pos-b-py.js'
import { pyEqual } from '../../../../../core/src/extra/crm-sales-py.js'
import { PyDecimal } from '../../../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyDateFromIso } from '../../../../../core/src/extra/crm-sheet-a-pyio.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { RE_S, isDict, pyStr, pyStrCmp, pyStrip, pyTruthy, pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { instantUs } from '../../ladipage.js'
import * as pos_client from '../../pos_client.js'
import * as pos_orders from '../../pos_orders.js'

export const WINDOW = 20 * 60_000 // timedelta(minutes=20), in milliseconds
export const ACTION = 'pos_counted.recounted'
export const PRICE = new RegExp(`=${RE_S}*([\\p{Nd}.,]+)${RE_S}*([A-Z]{3})`, 'u')

export const help = 'Count again the counted POS orders changed on POS afterwards (ADR-0137); dry run unless --commit.'

export interface Options {
  team: string
  /** --from (dest date_from), YYYY-MM-DD, not before this month */
  date_from: string
  /** also counted orders whose person stays the same */
  all?: boolean
  commit?: boolean
  stdout?: CommandOutput
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000'

/** str(((payload or {}).get('fields') or {}).get('radio', {}).get('ads') or '').strip().upper() */
export function code_of(payload: unknown): string {
  const p: any = pyTruthy(payload) ? payload : {}
  if (!isDict(p)) throw new TypeError("object has no attribute 'get'")
  const fields: any = pyTruthy(p.fields) ? p.fields : {}
  if (!isDict(fields)) throw new TypeError("object has no attribute 'get'")
  const radio: any = Object.prototype.hasOwnProperty.call(fields, 'radio') ? fields.radio : {}
  if (!isDict(radio)) throw new TypeError("object has no attribute 'get'")
  return pyStrip(pyTruthy(radio.ads) ? pyStr(radio.ads) : '').toUpperCase()
}

/** [amount, currency] written in the package choice ('… = 449 THB …'), else [null, '']. */
export function priced(payload: unknown): [PyDecimal | null, string] {
  const p: any = pyTruthy(payload) ? payload : {}
  const fields: any = pyTruthy(p.fields) ? p.fields : {}
  for (const group of Object.values(fields)) {
    for (const value of isDict(group) ? Object.values(group) : [group]) {
      const m = PRICE.exec(pyTruthy(value) ? pyStr(value) : '')
      if (m) {
        try {
          return [PyDecimal.of(m[1].replaceAll(',', '')), m[2]]
        } catch {
          return [null, ''] // ArithmeticError (decimal.InvalidOperation)
        }
      }
    }
  }
  return [null, '']
}

/** The whole payload with the form Ads code left out (only_ads_differs compares the form fields alone). */
export function without_ads(payload: unknown): Record<string, any> {
  const p: Record<string, any> = { ...(pyTruthy(payload) ? payload as any : {}) }
  const fields: Record<string, any> = { ...(pyTruthy(p.fields) ? p.fields : {}) }
  const radio: Record<string, any> = pyTruthy(fields.radio) ? fields.radio : {}
  fields.radio = Object.fromEntries(Object.entries(radio).filter(([k]) => k !== 'ads'))
  p.fields = fields
  return p
}

export function same_customer(old: Record<string, any>, neu: Record<string, any>): boolean {
  const digits = (p: any) => (pyTruthy((pyTruthy(p) ? p : {}).phone_number) ? pyStr(p.phone_number) : '').replace(/\P{Nd}/gu, '')
  return digits(old) === digits(neu) && pyStr(old.inserted_at) === pyStr(neu.inserted_at)
}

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

/** Remove the counted report row of one order and put it back to the POS reader. True when done. */
export async function reset(pk: string, payload: Record<string, any>): Promise<boolean> {
  return atomic(async () => {
    const db = currentDb()
    const row = (await db.query<any>(
      `SELECT uuid::text AS uuid, organization_id, page_id::text AS page_id, display_id, payload, payload_hash, state, reason, review_decision
         FROM crm_domain_webcakewebhookinbox WHERE uuid = $1 FOR UPDATE`, [pk])).rows[0]
    if (!row) throw new Error('WebcakeWebhookInbox matching query does not exist.')
    if (row.state !== 'accepted' || row.review_decision || !same_customer(row.payload, payload)) return false
    const source = (await db.query<any>(
      `SELECT id, source_id::text AS source_id FROM crm_domain_webcakesourceorder
        WHERE organization_id = $1 AND display_id = $2 AND details -> 'page_id' = to_jsonb($3::text)
        ORDER BY id LIMIT 1 FOR UPDATE`, [row.organization_id, row.display_id, row.page_id])).rows[0]
    const report = source ? (await db.query<any>(
      `SELECT r.id, r.amount, r.currency, r.revision, r.date::text AS date, r.order_id::text AS order_id, b.attribution_key
         FROM crm_domain_webcakereportorder r JOIN crm_domain_webcakereportbinding b ON b.id = r.binding_id
        WHERE r.source_id = $1 AND r.state = 'accepted' ORDER BY r.id LIMIT 1 FOR UPDATE OF r`, [source.id])).rows[0] : undefined
    if (!report) return false
    const before = {
      amount: report.amount === null ? 'None' : String(report.amount), currency: report.currency, binding: report.attribution_key,
      revision: report.revision, date: report.date, code: code_of(row.payload), payload_hash: row.payload_hash, reason: row.reason,
    }
    const order: string | null = report.order_id
    await db.query('UPDATE crm_domain_webcakereportorder SET order_id = NULL WHERE id = $1', [report.id])
    if (order) await deleteOrder(order) // PROTECT (settlement, company source) raises: the whole order is left as it was
    await db.query('DELETE FROM crm_domain_webcakereportorder WHERE id = $1', [report.id])
    const { record_publication } = await import('../../report_publication.js')
    const hex = randomUUID().replaceAll('-', '').slice(0, 8)
    await record_publication('webcake', `${source.source_id}:recount-${hex}`, before.date, before.date)
    const at = now().toISOString()
    await db.query(`UPDATE crm_domain_webcakewebhookinbox SET state = 'pending', reason = 'received', next_attempt_at = $2 WHERE uuid = $1`,
      [row.uuid, at])
    const [new_amount, new_currency] = priced(payload)
    await db.query(
      `INSERT INTO crm_domain_audit (uuid, actor_uuid, action, kind, object_uuid, before, after, reason, created_at)
       VALUES ($1, $2, $3, 'webcake', $4, $5, $6, $7, $8)`,
      [randomUUID(), ZERO_UUID, ACTION, row.uuid, JSON.stringify(before), JSON.stringify({
        code: code_of(payload), status: pyTruthy(payload.status) ? pyStr(payload.status) : '',
        package_amount: new_amount === null ? 'None' : new_amount.toString(), package_currency: new_currency,
      }), '04/12/2026 người dùng duyệt: đơn đã tính được POS sửa/hủy, tính lại theo bản POS mới nhất', at])
    return true
  })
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
  if (start < localDate(now()).slice(0, 8) + '01') {
    throw new CommandError('Ngày bắt đầu thuộc tháng đã qua; người dùng chỉ duyệt tính lại tháng hiện tại.')
  }
  const config = await pos_orders.team_config(team)
  if (config === null) throw new CommandError('Team chưa có khóa nhận đơn.')
  const db = currentDb()
  const connection = (await db.query<{ field_map: any }>(
    'SELECT field_map FROM crm_domain_posconnection WHERE team_uuid = $1 ORDER BY team_uuid LIMIT 1', [team])).rows[0]
  const field_map = connection ? connection.field_map : {}
  const first = hcmMidnightMs(start), nowMs = now().getTime()
  const firstUs = BigInt(first) * 1000n
  const picked: [string, string, Record<string, any>][] = []
  const groups = new Map<string, number>(), skipped = new Map<string, number>()
  const money = new Map<string, [PyDecimal, PyDecimal]>()
  const moneyOf = (cur: string) => {
    if (!money.has(cur)) money.set(cur, [PyDecimal.of(0), PyDecimal.of(0)])
    return money.get(cur)!
  }
  const orZero = (d: PyDecimal | null) => (d === null || d.isZero() ? PyDecimal.of(0) : d) // `old or 0`
  const shops = (await db.query<{ shop_id: string; key_id: string }>(
    'SELECT shop_id, key_id::text AS key_id FROM crm_domain_posshop WHERE team_uuid = $1 AND enabled AND key_id IS NOT NULL', [team])).rows
  for (const shop of shops) {
    const key = await pos_client.read_key(shop.key_id)
    if (!key) {
      stdout.write(`Shop ${shop.shop_id}: không đọc được khóa, bỏ qua.`)
      continue
    }
    const newest = new Map<string, Record<string, any>>() // only the small payload is kept (the history worker has 256 MB)
    for (let at = first; at < nowMs; at += WINDOW) {
      for await (const order of pos_client.iter_orders(key, shop.shop_id, at / 1000, Math.min(at + WINDOW, nowMs) / 1000, null)) {
        const oid = pyStr(order.id)
        const moment = pos_orders.created_at(order)
        const [payload, reason] = moment === null || instantUs(moment) < firstUs
          ? [null, 'old'] : await pos_orders.to_payload(order, shop.shop_id, field_map, team)
        if (reason) {
          newest.delete(oid)
          continue
        }
        newest.set(oid, payload!)
      }
    }
    for (const payload of newest.values()) {
      const row = (await db.query<any>(
        `SELECT uuid::text AS uuid, payload, review_decision FROM crm_domain_webcakewebhookinbox
          WHERE team_uuid = $1 AND display_id = $2 AND state = 'accepted' ORDER BY uuid LIMIT 1`, [team, payload.display_id])).rows[0]
      if (!row || pyEqual(without_ads(row.payload), without_ads(payload))) continue // unchanged, or only the person changes (apply_pos_campaigns)
      const canceled = payload.status === (pos_orders.CANCELED ?? 'pos_canceled')
      const moves = code_of(row.payload) !== code_of(payload)
      if (row.review_decision) bump(skipped, 'người duyệt đã quyết')
      else if (!same_customer(row.payload, payload)) bump(skipped, 'đổi số điện thoại hoặc giờ tạo')
      else if (!(moves || o.all)) bump(skipped, 'cùng người (cần --all)')
      else {
        bump(groups, canceled ? 'đã hủy trên POS' : 'đổi gói/tiền')
        const [old, cur] = priced(row.payload)
        const [neu] = priced(payload)
        if (cur && !canceled) {
          const m = moneyOf(cur)
          m[0] = m[0].add(orZero(old))
          m[1] = m[1].add(orZero(neu))
        } else if (cur) {
          const m = moneyOf(cur)
          m[0] = m[0].add(orZero(old))
        }
        picked.push([shop.shop_id, row.uuid, payload])
      }
    }
  }
  for (const [kind, n] of mostCommon(groups)) stdout.write(`${kind}: ${n} đơn`)
  for (const [cur, [old, neu]] of [...money.entries()].sort(([a], [b]) => pyStrCmp(a, b))) {
    stdout.write(`Tiền gói theo bản đã tính → bản POS mới: ${pyFormatThousands0f(old)} → ${pyFormatThousands0f(neu)} ${cur}`)
  }
  for (const [why, n] of mostCommon(skipped)) stdout.write(`Giữ nguyên (${why}): ${n} đơn`)
  stdout.write(`Tổng: ${picked.length} đơn tính lại` + (o.commit ? '' : ' (chạy thử, chưa ghi gì)'))
  if (!o.commit) return
  let done = 0, kept = 0, refused = 0
  for (const [shop_id, pk, payload] of picked) {
    try {
      if (!(await reset(pk, payload))) continue
    } catch (e) {
      if (e instanceof ProtectedError) {
        kept += 1
        continue
      }
      throw e
    }
    try {
      await pos_orders.ingest(config, payload, shop_id)
      done += 1
    } catch (e) {
      if (isDrfValidationError(e)) refused += 1 // the receiving path audits it; the order waits in "Cần kiểm tra"
      else throw e
    }
  }
  stdout.write(`Đã đưa ${done} đơn đi tính lại` + (kept ? `; ${kept} đơn đã dùng ở nơi khác nên giữ nguyên` : '')
    + (refused ? `; ${refused} đơn bị từ chối khi nhận, chờ kiểm tra` : ''))
}
