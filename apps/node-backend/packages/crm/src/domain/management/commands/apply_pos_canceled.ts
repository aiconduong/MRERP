// Port of crm_domain/management/commands/apply_pos_canceled.py.
// ADR-0134 (user 04/12/2026, "Đồng ý, làm đi"): POS orders CRM still holds (not counted, no reviewer decision) are read
// again from POS once, for one Team.
//
// - Canceled on POS since: the newest POS version goes through the POS reader's usual path and is dropped as
//   "Tự loại: POS đã huỷ đơn" (pos_canceled).
// - Priced on POS since (the sale set the price): the usual path counts it by the usual rules.
// - Still new on POS: left waiting.
//
// Counted orders are never touched. Must run where POS can be read (the history worker image). Dry run by default;
// --commit writes. Phones and names are never printed.
import { currentDb, now } from '@mrerp/core'
import { hcmMidnightMs, isDrfValidationError } from '../../../../../core/src/extra/crm-pos-b-py.js'
import { pyDateFromIso } from '../../../../../core/src/extra/crm-sheet-a-pyio.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { isDict, pyStr, pyTruthy, pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { instantUs } from '../../ladipage.js'
import * as pos_client from '../../pos_client.js'
import * as pos_orders from '../../pos_orders.js'

export const WINDOW = 20 * 60_000 // timedelta(minutes=20), in milliseconds

export const help = 'Read held POS orders again: drop the ones canceled on POS (ADR-0134); dry run unless --commit.'

export interface Options {
  team: string
  /** --from (dest date_from), YYYY-MM-DD: the oldest held order day */
  date_from: string
  commit?: boolean
  stdout?: CommandOutput
}

export function kind(payload: Record<string, any>): 'canceled' | 'priced' | 'waiting' {
  if (payload.status === pos_orders.CANCELED) return 'canceled'
  const fields = pyTruthy(payload.fields) ? payload.fields : {}
  const radio = pyTruthy(fields.radio) ? fields.radio : {}
  const entries = isDict(radio) ? Object.entries(radio) : []
  return entries.some(([k, v]) => k === 'goi' && pyStr(v).includes('=')) ? 'priced' : 'waiting'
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
  const config = await pos_orders.team_config(team)
  if (config === null) throw new CommandError('Team chưa có khóa nhận đơn.')
  const db = currentDb()
  const held = new Set<string>()
  for (const r of (await db.query<{ display_id: string; review_decision: string }>(
    `SELECT display_id, review_decision FROM crm_domain_webcakewebhookinbox WHERE team_uuid = $1 AND state = 'pending'`, [team])).rows) {
    if (!r.review_decision) held.add(r.display_id)
  }
  const connection = (await db.query<{ field_map: any }>(
    'SELECT field_map FROM crm_domain_posconnection WHERE team_uuid = $1 ORDER BY team_uuid LIMIT 1', [team])).rows[0]
  const field_map = connection ? connection.field_map : {}
  const first = hcmMidnightMs(start), nowMs = now().getTime()
  const firstUs = BigInt(first) * 1000n
  const newest = new Map<string, [string, Record<string, any>]>() // display_id -> (shop, payload); only held orders are kept
  const shops = (await db.query<{ shop_id: string; key_id: string }>(
    'SELECT shop_id, key_id::text AS key_id FROM crm_domain_posshop WHERE team_uuid = $1 AND enabled AND key_id IS NOT NULL', [team])).rows
  for (const shop of shops) {
    const key = await pos_client.read_key(shop.key_id)
    if (!key) {
      stdout.write(`Shop ${shop.shop_id}: không đọc được khóa, bỏ qua.`)
      continue
    }
    for (let at = first; at < nowMs; at += WINDOW) {
      for await (const order of pos_client.iter_orders(key, shop.shop_id, at / 1000, Math.min(at + WINDOW, nowMs) / 1000, null)) {
        const moment = pos_orders.created_at(order)
        if (moment === null || instantUs(moment) < firstUs) continue
        const [payload, reason] = await pos_orders.to_payload(order, shop.shop_id, field_map, team)
        if (!reason && held.has(payload!.display_id)) {
          newest.set(payload!.display_id, [shop.shop_id, payload!]) // the last version read wins
        }
      }
    }
  }
  const kinds = { canceled: 0, priced: 0, waiting: 0 }
  for (const [, p] of newest.values()) kinds[kind(p)] += 1
  stdout.write(`Đơn đang chờ: ${held.size}`)
  stdout.write(`Đã hủy trên POS: ${kinds.canceled}`)
  stdout.write(`Đã có giá, tính lại theo luật thường: ${kinds.priced}`)
  stdout.write(`POS còn mới, để nguyên: ${kinds.waiting}`)
  stdout.write(`Không thấy trên POS từ ngày ${start}: ${held.size - newest.size}` + (o.commit ? '' : ' (chạy thử, chưa ghi gì)'))
  if (!o.commit) return
  let done = 0
  for (const [shop_id, payload] of newest.values()) {
    if (kind(payload) === 'waiting') continue
    try {
      await pos_orders.ingest(config, payload, shop_id)
      done += 1
    } catch (e) {
      if (isDrfValidationError(e)) continue // refused by the receiving rules; the receiving path already audits it
      throw e
    }
  }
  stdout.write(`Đã đọc lại ${done} đơn; bộ xử lý đơn sẽ loại đơn hủy và tính đơn có giá.`)
}
