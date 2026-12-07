// Port of crm_domain/management/commands/apply_pos_webcake.py.
// ADR-0138 (user 04/12/2026, "CRM đọc từ POS"): once a Team takes the orders Webcake made in POS, read them back from
// --from and send the ones CRM never received through the POS reader's usual path (canceled ones are dropped there as
// pos_canceled, priceless ones wait for the sale's price). Orders CRM already has are never touched.
//
// Must run where POS can be read (the history worker image). Dry run by default; --commit writes. Phones and names are
// never printed.
import { currentDb, now } from '@mrerp/core'
import { bump, hcmMidnightMs, isDrfValidationError, mostCommon } from '../../../../../core/src/extra/crm-pos-b-py.js'
import { pyDateFromIso } from '../../../../../core/src/extra/crm-sheet-a-pyio.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { isDict, pyStr, pyStrCmp, pyTruthy, pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { instantUs } from '../../ladipage.js'
import * as pos_client from '../../pos_client.js'
import * as pos_orders from '../../pos_orders.js'

export const WINDOW = 20 * 60_000 // timedelta(minutes=20), in milliseconds

export const help = 'Read back the Webcake orders in POS of a Team that takes them (ADR-0138); dry run unless --commit.'

export interface Options {
  team: string
  /** --from (dest date_from), YYYY-MM-DD */
  date_from: string
  commit?: boolean
  stdout?: CommandOutput
}

function kindOf(p: Record<string, any>): string {
  if (p.status === pos_orders.CANCELED) return 'đã hủy'
  const fields = pyTruthy(p.fields) ? p.fields : {}
  const radio = pyTruthy(fields.radio) ? fields.radio : {}
  const entries = isDict(radio) ? Object.entries(radio) : []
  return entries.some(([k, v]) => k === 'goi' && pyStr(v).includes('=')) ? 'có giá' : 'chưa có giá'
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
  if (!(await pos_orders.takes_webcake(team))) {
    throw new CommandError('Team chưa tắt "chỉ nhận đơn LadiPage": CRM chưa nhận đơn Webcake trên POS của Team.')
  }
  const config = await pos_orders.team_config(team)
  if (config === null) throw new CommandError('Team chưa có khóa nhận đơn.')
  const db = currentDb()
  const known = new Set((await db.query<{ display_id: string }>(
    'SELECT display_id FROM crm_domain_webcakewebhookinbox WHERE team_uuid = $1', [team])).rows.map(r => r.display_id))
  const connection = (await db.query<{ field_map: any }>(
    'SELECT field_map FROM crm_domain_posconnection WHERE team_uuid = $1', [team])).rows[0]
  if (!connection) throw new Error('PosConnection matching query does not exist.')
  const field_map = pyTruthy(connection.field_map) ? connection.field_map : {}
  const first = hcmMidnightMs(start), nowMs = now().getTime()
  const firstUs = BigInt(first) * 1000n
  const found = new Map<string, [string, Record<string, any>, string]>() // display_id -> (shop, payload, site); the last version read wins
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
        if (!pos_orders.is_webcake(order, pos_orders.note_fields(pos_orders.note_text(order)))) continue
        const [payload, reason] = await pos_orders.to_payload(order, shop.shop_id, field_map, team)
        if (reason || known.has(payload!.display_id)) continue
        const site = (pyTruthy(payload!.location) ? pyStr(payload!.location) : '').split('/').slice(2, 3)
        found.set(payload!.display_id, [shop.shop_id, payload!, site.length ? site[0] : ''])
      }
    }
  }
  const kinds = new Map<string, number>()
  for (const [, p] of found.values()) bump(kinds, kindOf(p))
  stdout.write(`Đơn Webcake trên POS CRM chưa có: ${found.size}`)
  for (const [kind, n] of [...kinds.entries()].sort(([a], [b]) => pyStrCmp(a, b))) stdout.write(`  ${kind}: ${n}`)
  const sites = new Map<string, number>()
  for (const [, , s] of found.values()) bump(sites, s)
  for (const [site, n] of mostCommon(sites)) stdout.write(`  trang ${site}: ${n}`)
  if (!o.commit) {
    stdout.write('(chạy thử, chưa ghi gì)')
    return
  }
  let done = 0
  for (const [shop_id, payload] of found.values()) {
    try {
      await pos_orders.ingest(config, payload, shop_id)
      done += 1
    } catch (e) {
      if (isDrfValidationError(e)) continue // refused by the receiving rules; the receiving path already audits it
      throw e
    }
  }
  stdout.write(`Đã nhận ${done} đơn; bộ xử lý đơn sẽ tính theo luật thường.`)
}
