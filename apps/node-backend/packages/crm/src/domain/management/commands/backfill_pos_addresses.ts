// Node only (user 08/12/2026, "điền địa chỉ cho đơn cũ tháng 12"): orders received before the POS address was kept.
// Re-reads the POS (GET only) and adds `address` to the stored delivery where it has none. Nothing else changes:
// payload_hash, state, money and the person stay. Dry run unless apply; prints counts, and the filled receipt ids
// (no customer data) so the fill can be undone with `payload - 'address'`.
// `customer_address` of counted Orders is then filled by backfill_webcake_addresses.
import { currentDb } from '@mrerp/core'
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import * as ladipage from '../../ladipage.js'
import * as pos_client from '../../pos_client.js'
import * as pos_orders from '../../pos_orders.js'

export const help = 'Add the POS shipping address to received orders that have none (dry run unless apply).'

export interface Options {
  apply?: boolean
  since?: string
  stdout?: CommandOutput
}

const WINDOW = 3600 // seconds; read page by page with no page cap, so a busy hour is never cut

export async function handle({ apply = false, since = '2026-12-01', stdout }: Options = {}): Promise<void> {
  const out = outputWrapper(stdout)
  const db = currentDb()
  const from = Math.floor(Date.parse(`${since}T00:00:00+07:00`) / 1000)
  const until = Math.floor(Date.now() / 1000)
  const waiting = (await db.query<{ uuid: string; team: string; display: string }>(
    `SELECT uuid, team_uuid::text AS team, display_id AS display FROM crm_domain_webcakewebhookinbox
      WHERE source_day >= $1 AND payload->>'source_platform' = 'ladipage' AND coalesce(payload->>'address', '') = ''`, [since])).rows
  const wanted = new Map<string, string[]>() // team|display -> receipt ids
  for (const r of waiting) wanted.set(`${r.team}|${r.display}`, [...(wanted.get(`${r.team}|${r.display}`) ?? []), r.uuid])
  const teams = new Set(waiting.map(r => r.team))
  const shops = (await db.query<{ shop_id: string; team: string; key_id: string; field_map: any }>(
    `SELECT s.shop_id, s.team_uuid::text AS team, s.key_id, c.field_map FROM crm_domain_posshop s
       LEFT JOIN crm_domain_posconnection c ON c.team_uuid = s.team_uuid
      WHERE s.enabled AND s.team_uuid IS NOT NULL AND s.key_id IS NOT NULL ORDER BY s.shop_id`)).rows.filter(s => teams.has(s.team))
  const found = new Map<string, string>() // receipt id -> address
  let read = 0, failed = 0
  for (const shop of shops) {
    const key = await pos_client.read_key(shop.key_id)
    if (!key) { failed++; out.write(`shop ${shop.shop_id}: no_key`); continue }
    try {
      for (let start = from; start < until; start += WINDOW) {
        for await (const order of pos_client.iter_orders(key, shop.shop_id, start, Math.min(until, start + WINDOW), null)) {
          read++
          const number = ladipage.order_number('pos', String(shop.shop_id), String(order.system_id || order.id), '')
          const ids = wanted.get(`${shop.team}|${BigInt(number).toString()}`)
          if (!ids) continue
          const [payload] = await pos_orders.to_payload(order, shop.shop_id, shop.field_map, shop.team)
          if (payload?.address) for (const id of ids) found.set(id, payload.address)
        }
      }
    } catch (e: any) {
      failed++
      out.write(`shop ${shop.shop_id}: stopped (${String(e?.message).slice(0, 60)})`)
    }
  }
  out.write(`without_address=${waiting.length} shops=${shops.length} shops_failed=${failed} pos_orders_read=${read} fillable=${found.size}`)
  if (!apply) { out.write('dry run: nothing written'); return }
  let filled = 0
  for (const [id, address] of found) {
    const r = await db.query(
      `UPDATE crm_domain_webcakewebhookinbox SET payload = payload || jsonb_build_object('address', $1::text)
        WHERE uuid = $2 AND coalesce(payload->>'address', '') = ''`, [address, id])
    if (r.rowCount) { filled++; out.write(`id ${id}`) }
  }
  out.write(`filled=${filled}`)
}
