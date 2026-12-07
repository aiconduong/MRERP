// crm_domain/current_month.py — write-side month boundary; historical report reads are unrestricted.
// Dates are ISO 'YYYY-MM-DD' strings.
import { atomic, currentDb, now as tzNow, validationError } from '@mrerp/core'
import { pyDateFromIso } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { create, get_or_create } from './models.js'

export const LOCAL = 'Asia/Ho_Chi_Minh'
export const CODE = 'period_closed'
export const MESSAGE = 'Chỉ cập nhật tháng hiện tại'

const pad = (n: number) => String(n).padStart(2, '0')
/** Asia/Ho_Chi_Minh is +07:00 all year. */
function localDate(at: Date): { y: number; m: number; d: number } {
  const t = new Date(at.getTime() + 7 * 3600_000)
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
}
const iso = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** (first day of the current month, today) in Asia/Ho_Chi_Minh. */
export function bounds(now: Date | null = null): [string, string] {
  const t = localDate(now ?? tzNow())
  return [iso(t.y, t.m, 1), iso(t.y, t.m, t.d)]
}

export function allowed(start: unknown, end: unknown, now: Date | null = null): boolean {
  const [first, today] = bounds(now)
  const s = pyDateFromIso(String(start)), e = pyDateFromIso(String(end))
  return first <= s && s <= e && e.slice(0, 7) === today.slice(0, 7)
}

export function require_current(start: unknown, end: unknown): void {
  if (!allowed(start, end)) throw validationError({ code: CODE, detail: MESSAGE })
}

/** Cancels collections and fails jobs outside the current month; clears schedule pointers to them. */
export async function stop_closed(): Promise<{ collections: number; jobs: number }> {
  return atomic(async () => {
    const db = currentDb()
    await get_or_create('WriteLock', { id: 1 })
    await db.query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
    const [first, today] = bounds()
    const y = +today.slice(0, 4), m = +today.slice(5, 7)
    const last = iso(y, m, lastDay(y, m))
    const outside = `(date_from < '${first}'::date OR date_to > '${last}'::date OR date_from > '${last}'::date OR date_to < '${first}'::date)`
    const batches = (await db.query<{ uuid: string; actor_uuid: string }>(
      `SELECT uuid, actor_uuid FROM crm_domain_campaigncollection WHERE ${outside} AND NOT (status IN ('complete', 'cancelled', 'expired')) FOR UPDATE`)).rows
    const ids = batches.map(b => b.uuid)
    for (const b of batches) {
      // b.save(): every field, updated_at refreshed (auto_now).
      await db.query(`UPDATE crm_domain_campaigncollection SET status = 'cancelled', error_code = $2, retry_at = NULL, lease_id = NULL, lease_until = NULL, updated_at = $3 WHERE uuid = $1`, [b.uuid, CODE, tzNow()])
      await create('Audit', { actor_uuid: b.actor_uuid, action: 'campaign.period_closed', kind: 'campaign', object_uuid: b.uuid, reason: MESSAGE })
    }
    let count = (await db.query(
      `UPDATE crm_domain_campaignreset SET status = 'failed', error_code = $1, finished_at = $2
        WHERE status IN ('queued', 'running', 'ready', 'held')
          AND (${outside} OR uuid IN (SELECT job_id FROM crm_domain_campaigncollectionitem WHERE job_id IS NOT NULL AND collection_id = ANY($3::uuid[])))`,
      [CODE, tzNow(), ids])).rowCount
    count += (await db.query(
      `UPDATE crm_domain_facebookfetch SET status = 'failed', error_code = $1, finished_at = $2 WHERE ${outside} AND status IN ('queued', 'running')`,
      [CODE, tzNow()])).rowCount
    const schedules = (await db.query<any>('SELECT * FROM crm_domain_campaignschedule FOR UPDATE')).rows
    for (const s of schedules) {
      const changed: string[] = []
      for (const attr of ['collection', 'deferred_collection']) {
        const id = s[attr + '_id']
        if (!id) continue
        const b = (await db.query<{ date_from: string; date_to: string }>('SELECT date_from, date_to FROM crm_domain_campaigncollection WHERE uuid = $1', [id])).rows[0]
        if (b && !allowed(b.date_from, b.date_to)) { s[attr + '_id'] = null; changed.push(attr + '_id') }
      }
      if (s.priority_from && (!s.priority_to || !allowed(s.priority_from, s.priority_to))) {
        s.priority_from = s.priority_to = null
        changed.push('priority_from', 'priority_to')
      }
      if (changed.length) {
        s.state = s.enabled ? 'waiting' : 'disabled'
        s.error_code = ''
        s.next_run_at = s.enabled ? tzNow() : null
        const fields = [...changed, 'state', 'error_code', 'next_run_at']
        await db.query(`UPDATE crm_domain_campaignschedule SET ${fields.map((f, i) => `${f} = $${i + 2}`).join(', ')} WHERE connection_id = $1`,
          [s.connection_id, ...fields.map(f => s[f])])
      }
    }
    return { collections: ids.length, jobs: count }
  })
}
