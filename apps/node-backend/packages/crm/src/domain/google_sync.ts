// Port of crm_domain/google_sync.py.
// ADR-0096: scheduled Google Ads cost reads, at the same Vietnam-time slots as Facebook.
//
// Each slot reads every readable account of every Team with a Google key once: today, or the last three
// days at the slots that refresh yesterday (Google settles costs late). Ranges stay inside the current
// month and never pass the reader's UTC "today". A failure is recorded and the next slot tries again;
// it never removes earlier rows. Run by `google_sync --loop` in its own service, so the Facebook
// worker is never touched.
import { atomic, currentDb, now as clockNow } from '@mrerp/core'
import { addDays, validZone, zoneDate } from '../../../core/src/extra/crm-facebook-helpers.js'
import type { GoogleAdsAccount, GoogleAdsSync } from './models.js'

export const LOOKBACK_DAYS = 3
export const CLOSED_STATUSES = ['CANCELED', 'CLOSED'] as const

// from .selective_sync import LOCAL, REFRESH_YESTERDAY (and SLOTS behind current_slot); Asia/Ho_Chi_Minh is a fixed +07:00.
import { LOCAL, REFRESH_YESTERDAY, SLOTS } from './selective_sync.js'
export { LOCAL, REFRESH_YESTERDAY }
const LOCAL_OFFSET_MS = 7 * 3600_000

/** Milliseconds since local (Vietnam) midnight, and the local midnight itself (epoch ms). */
function localClock(at: Date): { ms: number; midnight: number } {
  const local = at.getTime() + LOCAL_OFFSET_MS
  const ms = ((local % 86_400_000) + 86_400_000) % 86_400_000
  return { ms, midnight: at.getTime() - ms }
}

/** Start of the slot in progress (aware datetime), or null before the first slot of the day. */
export function slot_at(now: Date): Date | null {
  const { ms, midnight } = localClock(now)
  const started = SLOTS.map(([h, m]) => (h * 60 + m) * 60_000).filter(s => s <= ms)
  return started.length ? new Date(midnight + Math.max(...started)) : null
}

/** slot.astimezone(LOCAL).time() in REFRESH_YESTERDAY (an exact time, seconds and fractions included). */
function refreshesYesterday(slot: Date): boolean {
  const { ms } = localClock(slot)
  return REFRESH_YESTERDAY.some(([h, m]) => (h * 60 + m) * 60_000 === ms)
}

/** Dates to read for this slot, in the account's own time zone, capped at the reader's UTC today. */
export async function window(account: GoogleAdsAccount, now: Date, slot: Date): Promise<[string, string]> {
  const zone = account.timezone && validZone(account.timezone) ? account.timezone : LOCAL
  const own = zoneDate(now, zone), utc = zoneDate(now, 'UTC')
  const end = own < utc ? own : utc
  let start = refreshesYesterday(slot) ? addDays(end, -(LOOKBACK_DAYS - 1)) : end
  const first = end.slice(0, 8) + '01'
  // Plan approved 20/11/2026: an account (a new MCC's, say) whose month start no `ok` read covered yet is read
  // from day 1 of the month, so its costs before it was added are not missing.
  const covered = (await currentDb().query(`SELECT 1 FROM crm_domain_googleadssync WHERE account_id = $1 AND state = 'ok'
    AND date_from <= $2 AND date_to >= $2 LIMIT 1`, [account.uuid, first])).rows.length > 0
  if (!covered) start = first
  return [start > first ? start : first, end]
}

export async function due_accounts(slot: Date | null): Promise<GoogleAdsAccount[]> {
  const params: unknown[] = [[...CLOSED_STATUSES]]
  let notRead = ''
  if (slot) {
    params.push(slot)
    notRead = ` AND NOT EXISTS (SELECT 1 FROM crm_domain_googleadssync s WHERE s.account_id = a.uuid AND s.kind = 'schedule' AND s.slot = $2)`
  }
  return (await currentDb().query<GoogleAdsAccount>(`SELECT a.* FROM crm_domain_googleadsaccount a
    JOIN crm_domain_googleadsconnection c ON c.uuid = a.connection_id
    LEFT JOIN crm_domain_googleadsmcc m ON m.uuid = a.mcc_id
    WHERE NOT a.manager AND a.available AND NOT (c.source_revision = '')
      AND m.removed_at IS NULL
      AND (m.state IS NULL OR m.state NOT IN ('permission', 'not_read_only'))
      AND NOT (a.status = ANY($1::text[]))${notRead}
    ORDER BY c.team_uuid, a.customer_id`, params)).rows
}

/** Reserve this account's slot so two ticks never read it twice (the unique slot constraint). */
export async function claim(account: GoogleAdsAccount, slot: Date, start: string, end: string, now: Date): Promise<GoogleAdsSync | null> {
  try {
    return await atomic(async () => (await currentDb().query<GoogleAdsSync>(`INSERT INTO crm_domain_googleadssync
      (kind, slot, date_from, date_to, state, error_code, operations, rows, started_at, finished_at, account_id)
      VALUES ('schedule', $1, $2, $3, 'running', '', 0, 0, $4, $4, $5) RETURNING *`, [slot, start, end, now, account.uuid])).rows[0])
  } catch (e: any) {
    if (e?.code === '23505') return null
    throw e
  }
}

const tail = (s: string) => s.slice(-4)

/** Read what the current slot still owes. Returns the number of accounts read successfully. */
export async function tick(now: Date | null = null): Promise<number> {
  const { ReaderError, read_costs } = await import('./google_ads.js')
  now = now ?? clockNow()
  const slot = slot_at(now)
  if (slot === null) return 0
  let done = 0
  for (const account of await due_accounts(slot)) {
    const [start, end] = await window(account, now, slot)
    const placeholder = await claim(account, slot, start, end, now)
    if (placeholder === null) continue
    try {
      await read_costs(account, start, end, 'schedule', placeholder)
      done += 1
    } catch (error) {
      if (error instanceof ReaderError) {
        console.warn('google_sync_failed', { account: tail(account.customer_id), code: error.code })
      } else {
        await currentDb().query(`UPDATE crm_domain_googleadssync SET state = 'error', error_code = 'unexpected', finished_at = $2 WHERE id = $1`, [placeholder.id, clockNow()])
        console.error('google_sync_unexpected', (error as Error)?.name)
      }
    }
  }
  return done
}

/** One pass reading every live account from `since` (inside the current month) to today. Returns [ok, failed]. */
export async function backfill(since: string, now: Date | null = null): Promise<[number, number]> {
  const { ReaderError, read_costs } = await import('./google_ads.js')
  now = now ?? clockNow()
  let ok = 0, failed = 0
  for (const account of await due_accounts(null)) {
    const [, end] = await window(account, now, now)
    const first = end.slice(0, 8) + '01'
    const start = since > first ? since : first
    if (start > end) continue
    try {
      await read_costs(account, start, end, 'backfill')
      ok += 1
    } catch (error) {
      if (!(error instanceof ReaderError)) throw error
      failed += 1
      console.warn('google_backfill_failed', { account: tail(account.customer_id), code: error.code })
    }
  }
  return [ok, failed]
}
