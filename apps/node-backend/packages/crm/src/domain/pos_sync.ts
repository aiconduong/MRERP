// crm_domain/pos_sync.py — ADR-0111: the history worker reads the POS orders of each Team's shops, each shop with the
// key that reads it.
//
// - A Team may paste several POS account keys (user 01/12/2026); a shop two keys see is read with one key only.
// - When a key is saved, its orders of the last 30 days are read back by themselves (user 01/12: "tự động đọc bù
//   luôn trong 1 tháng đổ lại"), one day per step so a long month never holds thousands of orders in memory.
// - Then every 10 minutes: from the shop's last read minus 30 minutes up to now, by POS update time, every page.
// - Each order goes through the LadiPage receiving path (ADR-0109); a re-read is the same order.
// - One shop or key failing (key lost the shop, POS down) never stops another shop, key or Team.
// - POS_SYNC_DISABLED=1 stops every read without a new image.
//
// Datetimes are PyDateTime (wall clock + UTC offset); timedeltas are microseconds.
import { ApiError, atomic, currentDb, now as timezoneNow } from '@mrerp/core'
import { type PyDateTime, pyDatetimeFromIso, pyIsoformat, pyLocalize } from '../../../core/src/extra/crm-sales-py.js'
import { pyEnv, pyStrCmp } from '../../../core/src/extra/crm-webcake-a-py.js'
import { zoneDate } from '../../../core/src/extra/crm-facebook-helpers.js'
import { fromDate, instantUs } from './ladipage.js'
import { create, get_or_create } from './models.js'
import * as pos_client from './pos_client.js'
import * as pos_orders from './pos_orders.js'
import { SyncError } from './webcake_sync.js'

const MINUTE = 60_000_000
export const EVERY = 10 * MINUTE
export const OVERLAP = 30 * MINUTE
export const BACK = 30 * 24 * 60 * MINUTE // read back on a new key
export const STEP = 24 * 60 * MINUTE // one day of orders per step while catching up
export const MIN_STEP = 30 * MINUTE // a busy shop (more than 20.000 updates in a window) is read in smaller windows
export const _STEPS = new Map<string, [number, number]>() // shop -> [window that last worked, reads since]: x2 after 6 good reads
export const PAGES_SIZE = 300 // LadiPage pages kept per Team, one row each
export const LOCAL = 'Asia/Ho_Chi_Minh'
export const ORDER_FAILED = 'CRM chưa xử lý được một đơn' // shown as is on the shop (PosKeyDialog)

// ---- datetime helpers (aware datetimes only) ----

/** An aware datetime from a Date (timezone.now()), a Postgres timestamptz text or a PyDateTime. */
export function aware(value: Date | string | PyDateTime): PyDateTime {
  if (value instanceof Date) return fromDate(value)
  if (typeof value === 'string') {
    const parsed = pyDatetimeFromIso(value.trim().replace(' ', 'T'))
    if (parsed === null) throw new Error(`Unparseable timestamp: ${value}`)
    return parsed
  }
  return value
}

const us = (dt: PyDateTime): bigint => {
  if (dt.offset === null) throw new TypeError("can't compare offset-naive and offset-aware datetimes")
  return instantUs(dt)
}

/** dt + timedelta(microseconds=delta), same tzinfo (fixed offsets only: Asia/Ho_Chi_Minh and UTC). */
export function shift(dt: PyDateTime, delta: number): PyDateTime {
  const instant = us(dt) + BigInt(Math.round(delta))
  const wall = instant + BigInt(dt.offset!) * 60_000_000n
  let seconds = wall / 1_000_000n, micro = wall % 1_000_000n
  if (micro < 0n) { micro += 1_000_000n; seconds -= 1n }
  const d = new Date(Number(seconds) * 1000)
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), us: Number(micro), offset: dt.offset }
}

const gt = (a: PyDateTime, b: PyDateTime) => us(a) > us(b)
const lt = (a: PyDateTime, b: PyDateTime) => us(a) < us(b)
/** max(a, b) / min(a, b): the first argument on a tie, like Python. */
const max = (a: PyDateTime, b: PyDateTime) => (lt(a, b) ? b : a)
const min = (a: PyDateTime, b: PyDateTime) => (lt(b, a) ? b : a)
/** dt.timestamp() */
const timestamp = (dt: PyDateTime): number => Number(us(dt)) / 1e6

export function day_start(now: Date | PyDateTime | null = null): PyDateTime {
  const moment = now === null ? fromDate(timezoneNow()) : aware(now)
  const day = zoneDate(new Date(Number(us(moment) / 1000n)), LOCAL)
  return pyLocalize({ y: +day.slice(0, 4), mo: +day.slice(5, 7), d: +day.slice(8, 10), h: 0, mi: 0, s: 0, us: 0, offset: null }, LOCAL)
}

/** Orders created from this moment on count: 30 days before the day the key was saved. */
export function counts_from(key: { counts_from: string | null }, now: Date | PyDateTime | null = null): PyDateTime {
  return key.counts_from ? aware(key.counts_from) : shift(day_start(now), -BACK)
}

const isSyncError = (e: unknown): e is Error => e instanceof (SyncError as any)
const syncError = (code: string): Error => new (SyncError as any)(code)
const str80 = (e: Error) => Array.from(String(e.message)).slice(0, 80).join('')

interface Shop { shop_id: string; team_uuid: string | null; key_id: string | null; cursor_until: string | null; orders_seen: number; [k: string]: any }
interface Key { uuid: string; key_hint: string; counts_from: string | null; [k: string]: any }
interface Connection { team_uuid: string; field_map: any; preview: any; note_fields: any; updated_by: string | null; [k: string]: any }

/** Read one window of one shop. Returns [orders read, orders written, read up to].
 *
 * Every LadiPage page seen in the shop gets one row (its newest order: Ads code, amount) for the LadiPage table, old
 * pages included (user 28/11). Orders created before counts_from are never revenue: POS sends an order again
 * whenever its delivery status changes (real EDU orders of July came back on 28/11). */
export async function read_shop(connection: Connection, shop: Shop, pos_key: Key, key: string, now: PyDateTime | Date, step: number = STEP): Promise<[number, number, PyDateTime]> {
  const moment_now = aware(now)
  const team = String(connection.team_uuid)
  const config = await pos_orders.team_config(team)
  let first = counts_from(pos_key, moment_now)
  const start_of_team = config ? await pos_orders.team_start(config) : null
  if (start_of_team && gt(start_of_team, first)) {
    first = start_of_team // before it the Team's revenue is the accounting Sheet's: never read back past it
  }
  // An order created from `first` on was updated from `first` on: updates before it are never read (Trend's POS
  // updated ~10.000 old orders in half an hour on 16/11, before Trend Ads started on CRM).
  const cursor = max(shop.cursor_until ? aware(shop.cursor_until) : first, first)
  // The 30-minute overlap only matters at the live edge (POS may stamp an update a little late); while catching up
  // it would read every busy half hour twice (Trend: ~10.000 updates in 30 minutes on 16/11).
  const overlap = !lt(cursor, shift(moment_now, -EVERY - OVERLAP)) ? OVERLAP : MINUTE
  const start = shift(cursor, -overlap)
  const until = min(moment_now, shift(cursor, step))
  // At the smallest window a burst of POS updates (thousands of orders changed at once) is read whole, page by page:
  // never stuck on one half hour (Trend, 16/11 02:30).
  const rows = pos_client.iter_orders(key, shop.shop_id, timestamp(start), timestamp(until),
    step <= MIN_STEP ? null : pos_client.MAX_PAGES)
  let read = 0, written = 0
  const names = new Set<string>(connection.note_fields || [])
  const skipped: Record<string, number> = {}
  let pages: any[] = ((connection.preview || []) as any[]).filter(p => !(p.order === 'skipped' && p.shop_id === shop.shop_id))
  // a new order first, then the newest
  const rank = (p: any): [boolean, string] => [!p.old, p.time || '']
  const cmpRank = (a: [boolean, string], b: [boolean, string]) => (a[0] !== b[0] ? (a[0] ? 1 : -1) : pyStrCmp(a[1], b[1]))
  for await (const order of rows) {
    read += 1
    for (const name of Object.keys(pos_orders.note_fields(pos_orders.note_text(order)))) names.add(name)
    const moment = pos_orders.created_at(order)
    const row = await pos_orders.preview_row(order, shop.shop_id, connection.field_map, team)
    if (row.reason) {
      skipped[row.reason] = (skipped[row.reason] ?? 0) + 1
      continue // Webcake orders, orders without a page link: not LadiPage revenue
    }
    row.old = moment === null || lt(moment, first)
    row.key = pos_key.key_hint
    const same = pages.find(p => p.shop_id === row.shop_id && p.page === row.page && p.order !== 'skipped')
    if (!same || cmpRank(rank(row), rank(same)) > 0) {
      pages = pages.filter(p => p !== same)
      pages.unshift(row)
    }
    if (row.old) continue
    if (config === null) throw syncError('team_key_missing')
    const [payload, reason] = await pos_orders.to_payload(order, shop.shop_id, connection.field_map, team)
    if (reason) continue
    try {
      await pos_orders.ingest(config, payload!, shop.shop_id)
      written += 1
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) continue // held or refused by the receiving rules; already audited
      throw e
    }
  }
  connection.note_fields = [...names].sort(pyStrCmp).slice(0, 200)
  const shown = pages.filter(p => p.order !== 'skipped').sort((a, b) => cmpRank(rank(b), rank(a))).slice(0, PAGES_SIZE)
  const summaries = pages.filter(p => p.order === 'skipped')
  if (Object.keys(skipped).length) {
    summaries.push({ shop_id: shop.shop_id, order: 'skipped', time: pyIsoformat(moment_now), reason: 'skipped', skipped })
  }
  connection.preview = [...shown, ...summaries]
  return [read, written, until]
}

/** crm-backend has no egress: the worker lists the shops of a newly saved key and fills shop currencies. */
export async function discover(_now: unknown): Promise<boolean> {
  const db = currentDb()
  const pos_key = (await db.query<Key & { team_uuid: string; key_revision: string }>(
    `SELECT * FROM crm_domain_poskey WHERE NOT key_revision = '' AND NOT key_revision = shops_revision ORDER BY uuid LIMIT 1`)).rows[0]
  if (pos_key) {
    const key = await pos_client.read_key(pos_key.uuid)
    const update: Record<string, unknown> = { shops_revision: pos_key.key_revision, last_error: '' }
    try {
      if (!key) throw syncError('no_key')
      const found = await pos_client.shops(key)
      await atomic(async () => {
        await get_or_create('PosConnection', { team_uuid: pos_key.team_uuid })
        for (const row of found) {
          const q = currentDb()
          const shop = (await q.query<Shop>('SELECT * FROM crm_domain_posshop WHERE shop_id = $1 ORDER BY shop_id LIMIT 1 FOR UPDATE', [row.shop_id])).rows[0]
          // A shop CRM sees for the first time is used at once; the Leader can turn it off (that choice is
          // kept when a key is saved again). A shop another key of the Team already reads keeps that key,
          // so it is never read twice. Shopee/Webcake orders in it are left out anyway.
          if (!shop) {
            await create('PosShop', { shop_id: row.shop_id, name: row.name, team_uuid: pos_key.team_uuid, enabled: true, key_id: pos_key.uuid })
          } else if (shop.team_uuid === null || shop.team_uuid === pos_key.team_uuid) {
            let keyGone = shop.key_id === null
            if (!keyGone) keyGone = !(await q.query('SELECT 1 FROM crm_domain_poskey WHERE uuid = $1 LIMIT 1', [shop.key_id])).rows.length
            if (keyGone) await q.query('UPDATE crm_domain_posshop SET name = $1, key_id = $2 WHERE shop_id = $3', [row.name, pos_key.uuid, shop.shop_id])
            else await q.query('UPDATE crm_domain_posshop SET name = $1 WHERE shop_id = $2', [row.name, shop.shop_id])
          }
        }
      })
      update.shops_seen = found.map(r => r.shop_id)
    } catch (exc) {
      if (!isSyncError(exc)) throw exc
      update.last_error = str80(exc) // the Leader saves the key again to retry
    }
    const cols = Object.keys(update)
    await db.query(`UPDATE crm_domain_poskey SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')} WHERE uuid = $${cols.length + 1}`,
      [...cols.map(c => (c === 'shops_seen' ? JSON.stringify(update[c]) : update[c])), pos_key.uuid])
    return true
  }
  const shop = (await db.query<Shop>(
    `SELECT * FROM crm_domain_posshop WHERE enabled AND team_uuid IS NOT NULL AND key_id IS NOT NULL AND currency = ''
        AND NOT last_error = 'currency_unknown' ORDER BY shop_id LIMIT 1`)).rows[0]
  if (shop) {
    const key = await pos_client.read_key(shop.key_id)
    let currency: string
    try {
      currency = key ? await pos_client.shop_currency(key, shop.shop_id) : ''
    } catch (exc) {
      if (!isSyncError(exc)) throw exc
      currency = ''
    }
    await db.query('UPDATE crm_domain_posshop SET currency = $1, last_error = $2 WHERE shop_id = $3',
      [currency, currency ? '' : 'currency_unknown', shop.shop_id])
    return true
  }
  return false
}

/** One step per call (the worker loops every second). Returns true when something was done. */
export async function auto_pos(now: Date | null = null): Promise<boolean> {
  if (pyEnv('POS_SYNC_DISABLED') === '1') return false
  const moment = fromDate(now ?? timezoneNow())
  const stamp = pyIsoformat(moment)
  if (await discover(moment)) return true
  const db = currentDb()
  const due_before = pyIsoformat(shift(moment, -EVERY))
  // Due: never read, read 10 minutes ago or more, or still catching up the 30 days (one day per step).
  // A shop that just failed (POS down, rate limit) waits the normal 10 minutes even while catching up:
  // it was retried every 2 seconds on 01/12.
  const due = (await db.query<Shop & { key_hint: string }>(
    `SELECT s.*, k.key_hint AS key_hint FROM crm_domain_posshop s JOIN crm_domain_poskey k ON k.uuid = s.key_id
      WHERE s.enabled AND s.team_uuid IS NOT NULL AND s.key_id IS NOT NULL
        AND (s.last_started_at IS NULL OR s.last_started_at <= $1 OR (s.cursor_until < $1 AND s.last_error = ''))
      ORDER BY s.last_started_at ASC NULLS FIRST LIMIT 1`, [due_before])).rows[0]
  if (!due) return false
  await db.query('UPDATE crm_domain_posshop SET last_started_at = $1 WHERE shop_id = $2', [stamp, due.shop_id])
  const [connection] = await get_or_create('PosConnection', { team_uuid: due.team_uuid })
  const key = await pos_client.read_key(due.key_id)
  if (!key) {
    await db.query("UPDATE crm_domain_posshop SET last_error = 'no_key' WHERE shop_id = $1", [due.shop_id])
    return true
  }
  const pos_key = (await db.query<Key>('SELECT * FROM crm_domain_poskey WHERE uuid = $1', [due.key_id])).rows[0]
  const actor = connection.updated_by || due.team_uuid
  await create('Audit', { actor_uuid: actor, action: 'pos_sync.started', kind: 'pos', object_uuid: connection.team_uuid,
    after: { shop_id: due.shop_id, key: due.key_hint } })
  let read = 0, written = 0, until: PyDateTime
  try {
    let [step, good] = _STEPS.get(due.shop_id) ?? [STEP, 0]
    while (true) {
      try {
        ;[read, written, until] = await read_shop(connection, due, pos_key, key, moment, step)
        good += 1
        if (good >= 6 && step < STEP) {
          step = Math.min(STEP, step * 2) // the shop may be quieter now
          good = 0
        }
        _STEPS.set(due.shop_id, [step, good])
        break
      } catch (exc) {
        // Trend's POS updated more than 20.000 orders in one day (01/12): read that day in smaller windows.
        if (!isSyncError(exc) || exc.message !== 'page_limit' || step <= MIN_STEP) throw exc
        step = Math.max(MIN_STEP, step / 4)
        good = 0
        _STEPS.set(due.shop_id, [step, good])
      }
    }
  } catch (exc) {
    if (!isSyncError(exc)) {
      // Never silent: the shop looked fine for three days (15-18/12/2026) while every read failed here.
      await db.query('UPDATE crm_domain_posshop SET last_error = $1 WHERE shop_id = $2', [ORDER_FAILED, due.shop_id])
      throw exc
    }
    await db.query('UPDATE crm_domain_posshop SET last_error = $1 WHERE shop_id = $2', [str80(exc), due.shop_id])
    await create('Audit', { actor_uuid: actor, action: 'pos_sync.finished', kind: 'pos', object_uuid: connection.team_uuid,
      after: { shop_id: due.shop_id, error: str80(exc) } })
    return true
  }
  await atomic(async () => {
    const q = currentDb()
    await q.query('UPDATE crm_domain_posconnection SET note_fields = $1, preview = $2 WHERE team_uuid = $3',
      [JSON.stringify(connection.note_fields), JSON.stringify(connection.preview), connection.team_uuid])
    await q.query(`UPDATE crm_domain_posshop SET last_ok_at = $1, last_error = '', orders_seen = $2, cursor_until = $3 WHERE shop_id = $4`,
      [stamp, due.orders_seen + read, pyIsoformat(until!), due.shop_id])
  })
  await create('Audit', { actor_uuid: actor, action: 'pos_sync.finished', kind: 'pos', object_uuid: connection.team_uuid,
    after: { shop_id: due.shop_id, read, written, until: pyIsoformat(until!) } })
  return true
}
