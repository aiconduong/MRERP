// Port of crm_domain/management/commands/apply_pos_marketers.py.
// ADR-0130 (user 03/12/2026: "Làm đi", "không xóa setting hiện tại, coi như là thêm 1 lớp filter"): POS orders read
// before the marketer rule are read again from POS once, for one Team, from a day of the current month.
//
// An order not counted yet (dropped for a missing code, held, waiting) whose POS marketer now gives another Ads code
// goes through the POS reader's usual path again (the newest POS version replaces the older one, ADR-0111), so the
// usual rules decide: a repeat or a blacklisted phone is still dropped, a code nobody holds counts under "Chưa nhận
// diện" (ADR-0128). An order already counted is only listed (old code → new code): counted money never moves
// silently. A reviewer's decision is never touched. Must run where POS can be read (the history worker). Dry run by
// default; --commit writes. Phones and names are never printed.
import { currentDb, localDate, now } from '@mrerp/core'
import { bump, hcmMidnightMs, isDrfValidationError, mostCommon } from '../../../../../core/src/extra/crm-pos-b-py.js'
import { pyDateFromIso } from '../../../../../core/src/extra/crm-sheet-a-pyio.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { isDict, pyStr, pyStrCmp, pyStrip, pyTruthy, pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { instantUs } from '../../ladipage.js'
import * as pos_client from '../../pos_client.js'
import * as pos_orders from '../../pos_orders.js'

export const WINDOW = 20 * 60_000 // timedelta(minutes=20), in milliseconds

export const help = 'Read POS orders again for the marketer rule (ADR-0130); dry run unless --commit.'

export interface Options {
  team: string
  /** --from (dest date_from), YYYY-MM-DD, not before this month */
  date_from: string
  commit?: boolean
  stdout?: CommandOutput
}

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
  const hits: [string, Record<string, any>][] = []
  const counted = new Map<string, number>(), days = new Map<string, number>()
  let decided = 0, missing = 0
  const shops = (await db.query<{ shop_id: string; key_id: string }>(
    'SELECT shop_id, key_id::text AS key_id FROM crm_domain_posshop WHERE team_uuid = $1 AND enabled AND key_id IS NOT NULL', [team])).rows
  for (const shop of shops) {
    const key = await pos_client.read_key(shop.key_id)
    if (!key) {
      stdout.write(`Shop ${shop.shop_id}: không đọc được khóa, bỏ qua.`)
      continue
    }
    // Only the small payload of an order with a marketer code is kept, never the raw POS order: the history
    // worker has 256 MB, and a month of raw Thai orders does not fit.
    const newest = new Map<string, [string, Record<string, any>]>()
    for (let at = first; at < nowMs; at += WINDOW) {
      for await (const order of pos_client.iter_orders(key, shop.shop_id, at / 1000, Math.min(at + WINDOW, nowMs) / 1000, null)) {
        const oid = pyStr(order.id)
        const moment = pos_orders.created_at(order)
        const code = await pos_orders.marketer_code(order)
        if (!code || moment === null || instantUs(moment) < firstUs) {
          newest.delete(oid) // the last version read wins
          continue
        }
        const [payload, reason] = await pos_orders.to_payload(order, shop.shop_id, field_map)
        if (reason || code_of(payload) !== code) {
          newest.delete(oid) // not a LadiPage order, or the form's own Ads field decides
          continue
        }
        newest.set(oid, [code, payload!])
      }
    }
    for (const [code, payload] of newest.values()) {
      const row = (await db.query<any>(
        `SELECT payload, state, review_decision, source_day::text AS source_day FROM crm_domain_webcakewebhookinbox
          WHERE team_uuid = $1 AND display_id = $2 ORDER BY uuid LIMIT 1`, [team, payload.display_id])).rows[0]
      if (!row) {
        missing += 1
        continue
      }
      const old = code_of(row.payload)
      if (old === code) continue
      if (row.state === 'accepted') bump(counted, `${old || 'trống'} → ${code}`)
      else if (row.review_decision) decided += 1
      else {
        hits.push([shop.shop_id, payload])
        bump(days, row.source_day === null ? 'None' : row.source_day)
      }
    }
  }
  for (const [day, n] of [...days.entries()].sort(([a], [b]) => pyStrCmp(a, b))) stdout.write(`${day}: ${n} đơn`)
  if (counted.size) stdout.write('Đã tính, chưa đổi: ' + mostCommon(counted).map(([k, n]) => `${k} ${n}`).join(', '))
  if (decided) stdout.write(`Người duyệt đã quyết, giữ nguyên: ${decided} đơn`)
  if (missing) stdout.write(`Chưa có trong CRM (bộ đọc POS sẽ tự nhận): ${missing} đơn`)
  stdout.write(`Tổng: ${hits.length} đơn` + (o.commit ? '' : ' (chạy thử, chưa ghi gì)'))
  if (!o.commit || !hits.length) return
  let done = 0
  for (const [shop_id, payload] of hits) {
    try {
      await pos_orders.ingest(config, payload, shop_id)
      done += 1
    } catch (e) {
      if (isDrfValidationError(e)) continue // refused by the receiving rules; the receiving path already audits it
      throw e
    }
  }
  stdout.write(`Đã đọc lại ${done} đơn.`)
}
