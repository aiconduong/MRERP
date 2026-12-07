// crm_domain/management/commands/auto_resolve_company_orders.py
// Company Excel rows already waiting as duplicates: keep only the first order (user decision 18/11/2026).
//
// Same phone + product + day. If CRM already holds an order for that key, every waiting row is
// dropped; otherwise the earliest waiting row (source time, then file row, then UUID) is recorded
// and the rest are dropped. Reads stored rows only and is safe to run again.
import { atomic, currentDb, now } from '@mrerp/core'
import { createAudit } from '../../../../../core/src/extra/crm-facebook-helpers.js'
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { DUPLICATE_REASON, KIND, create_order, duplicate_key } from '../../company_orders.js'

export const help = 'Keep only the first order among waiting company Excel duplicates (--dry-run to count only).'

export interface Options {
  dry_run?: boolean
  stdout?: CommandOutput
}

/** True when an order for this key is already in CRM (company or legacy). */
export async function claimed(key: string, date: string): Promise<boolean> {
  const db = currentDb()
  if ((await db.query("SELECT 1 FROM crm_domain_companyordersource WHERE duplicate_key = $1 AND state = 'accepted' LIMIT 1", [key])).rows.length) return true
  const orders = (await db.query<any>(
    `SELECT o.* FROM crm_domain_order o WHERE o.date = $1
       AND NOT EXISTS (SELECT 1 FROM crm_domain_companyordersource c WHERE c.order_id = o.uuid)`, [date])).rows
  for (const order of orders) {
    const lines = (await db.query<{ product: string }>('SELECT product FROM crm_domain_orderline WHERE order_id = $1', [order.uuid])).rows
    if (lines.some(line => duplicate_key(order.customer_phone, line.product, order.date) === key)) return true
  }
  return false
}

class Rollback extends Error {}

export async function handle(options: Options = {}): Promise<void> {
  const out = outputWrapper(options.stdout)
  const counts = { accepted: 0, excluded: 0 }
  try {
    await atomic(async () => {
      const db = currentDb()
      const lock = await db.query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
      if (!lock.rows.length) throw new Error('WriteLock matching query does not exist.')
      const groups = new Map<string, any[]>()
      const pending = (await db.query<any>(
        `SELECT s.*, b.actor_uuid AS _batch_actor_uuid FROM crm_domain_companyordersource s
           JOIN crm_domain_importbatch b ON b.uuid = s.batch_id
          WHERE s.state = 'pending' FOR UPDATE`)).rows
      for (const item of pending) {
        if (!groups.has(item.duplicate_key)) groups.set(item.duplicate_key, [])
        groups.get(item.duplicate_key)!.push(item)
      }
      const stamp = now()
      for (const [key, items] of groups) {
        const sortKey = (i: any): [string, number, string] => [i.row?.placed_at || '', i.row_number, String(i.uuid)]
        items.sort((a, b) => {
          const x = sortKey(a), y = sortKey(b)
          if (x[0] !== y[0]) return x[0] < y[0] ? -1 : 1
          if (x[1] !== y[1]) return x[1] - y[1]
          return x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0
        })
        const keep = await claimed(key, items[0].date) ? null : items[0]
        for (const item of items) {
          const actor = { employee_uuid: String(item._batch_actor_uuid) }
          let reason: string
          if (item === keep) {
            await create_order(item, actor); reason = 'Tự ghi nhận: đơn đầu tiên của nhóm trùng'
          } else {
            item.state = 'excluded'; reason = DUPLICATE_REASON
          }
          item.reason = reason; item.resolved_at = stamp; item.version += 1
          await db.query('UPDATE crm_domain_companyordersource SET state = $1, order_id = $2, reason = $3, resolved_at = $4, version = $5 WHERE uuid = $6',
            [item.state, item.order_id, item.reason, item.resolved_at, item.version, item.uuid])
          await createAudit({
            actor_uuid: item._batch_actor_uuid, action: 'company_order.' + (item === keep ? 'keep' : 'exclude'), kind: KIND, object_uuid: item.uuid, reason,
            after: { state: item.state, order_uuid: item.order_id ? String(item.order_id) : null, auto: true },
          })
          counts[item === keep ? 'accepted' : 'excluded'] += 1
        }
      }
      out.write(`groups=${groups.size} accepted=${counts.accepted} excluded=${counts.excluded}`)
      if (options.dry_run) {
        out.write('dry run: rolled back')
        throw new Rollback()
      }
    })
  } catch (e) {
    if (!(e instanceof Rollback)) throw e
  }
}
