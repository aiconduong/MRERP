// crm_domain/webcake_reconcile.py — ADR-0098: hourly Webcake API reconciliation, so nobody has to check orders by hand.
//
// Webcake sometimes never sends the webhook of an order, and staff later cancel or mark orders on Webcake.
// Every hour this reuses the explicit history run (same checks, same identity locks) over yesterday and
// today: orders CRM never received are imported and then go through the normal webhook rules (form Ads
// code, duplicates, blacklist, fake phones). Days still covered by the Sheet history are skipped by the run.
//
// Cancelled/returned orders: Webcake statuses 4, 5, 6 and 15 are reported in the Audit of each run. They
// only drop an already recorded order when WEBCAKE_RECONCILE_DROP_STATUSES lists them, after the meaning
// of each status has been checked against the Sheet.
import { atomic, currentDb, now as tzNow } from '@mrerp/core'
import { addDaysIso } from '../../../core/src/extra/crm-sheet-b-pytime.js'
import { isDict, pyEnv, pyGet, pyStr, pyStrip, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { type When, addUsTo, isoOf, localDateOf, whenUs } from '../../../core/src/extra/crm-webcake-c-time.js'
import { ascii_digits } from './combo_price_v1.js'
import { create, save } from './models.js'

export const EVERY = 60 * 60_000_000 // timedelta(minutes=60), microseconds
export const SETTLE = 5 * 60_000_000 // leave the newest orders to their webhook
export const STARTED = 'webcake_reconcile.started'
export const REVIEW_STATUSES = [4, 5, 6, 15] as const

/** django.db.models.ProtectedError: Order.delete() of an Order a settlement or company source still uses. */
export class ProtectedError extends Error {
  constructor() { super('protected'); this.name = 'ProtectedError' }
}

export function enabled(): boolean {
  return (pyEnv('WEBCAKE_AUTO_RECONCILE') ?? '0') === '1'
}

const DIGITS = /^\p{Nd}+$/u

export function drop_statuses(): Set<number> {
  const out = new Set<number>()
  for (const v of (pyEnv('WEBCAKE_RECONCILE_DROP_STATUSES') ?? '').split(',')) {
    const s = pyStrip(v)
    if (DIGITS.test(s)) out.add(Number(ascii_digits(s)))
  }
  return out
}

/** Path(settings.WEBCAKE_HISTORY_CONFIG).read_text() + json.loads; any failure reads as no operator file. */
async function operator_connections(): Promise<Record<string, any>[]> {
  try {
    const { read_json_file } = await import('./webcake_sync.js')
    const root = read_json_file(pyEnv('WEBCAKE_HISTORY_CONFIG') ?? '/run/webcake-history/config.json')
    if (!isDict(root)) return [] // AttributeError
    const list = Object.prototype.hasOwnProperty.call(root, 'connections') ? root.connections : []
    const items: unknown[] = Array.isArray(list) ? list : typeof list === 'string' ? [...list] : isDict(list) ? Object.keys(list) : null as any
    if (items === null) return [] // TypeError: not iterable
    const found: Record<string, any>[] = []
    for (const c of items) {
      if (!isDict(c)) return [] // AttributeError
      if (pyGet(c, 'enabled') === true && pyTruthy(pyGet(c, 'team_uuid'))) found.push(c)
    }
    return found
  } catch (e: any) {
    if (['OSError', 'ValueError', 'TypeError', 'AttributeError', 'KeyError'].includes(e?.name)) return []
    throw e
  }
}

/** Teams to reconcile: every Team that turned on "Tự đọc đơn" on screen (ADR-0108), plus the operator file. */
export async function connections(): Promise<Record<string, any>[]> {
  const found = await operator_connections()
  const listed = new Set(found.map(c => pyStr(c.team_uuid)))
  const sweeps = (await currentDb().query<{ team_uuid: string }>(
    'SELECT team_uuid::text AS team_uuid FROM crm_domain_webcakeworkspacesweep WHERE enabled')).rows
  for (const { team_uuid: team } of sweeps) {
    if (!listed.has(team)) found.push({ team_uuid: team, enabled: true })
  }
  return found
}

/** The automation identity already configured for the Team's Webcake pages. */
export async function team_actor(team: unknown): Promise<string | null> {
  const { config } = await import('./webcake_test.js' as string)
  const { page_configs } = await import('./webcake_webhook.js' as string)
  try {
    for (const c of await page_configs(await config())) {
      if (pyStr(pyGet(c, 'team_uuid')) === pyStr(team) && pyTruthy(pyGet(c, 'actor_uuid'))) return c.actor_uuid
    }
  } catch {
    return null // no configuration means no automatic run
  }
  return null
}

export async function auto_runs(team: unknown): Promise<string[]> {
  return (await currentDb().query<{ object_uuid: string }>(
    `SELECT object_uuid::text AS object_uuid FROM crm_domain_audit WHERE action = $1 AND after -> 'team_uuid' = $2::jsonb`,
    [STARTED, JSON.stringify(pyStr(team))])).rows.map(r => r.object_uuid)
}

/** Order.delete(): lines cascade; settlements and company sources PROTECT a used order. */
async function delete_order(order: string): Promise<void> {
  const db = currentDb()
  const used = await db.query(`SELECT 1 FROM crm_domain_settlement WHERE order_id = $1
    UNION ALL SELECT 1 FROM crm_domain_companyordersource WHERE order_id = $1
    UNION ALL SELECT 1 FROM crm_domain_webcakereportorder WHERE order_id = $1 LIMIT 1`, [order])
  if (used.rows.length) throw new ProtectedError()
  await db.query('DELETE FROM crm_domain_orderline WHERE order_id = $1', [order])
  await db.query('DELETE FROM crm_domain_order WHERE uuid = $1', [order])
}

/** Report (and, when configured, drop) recorded orders whose Webcake status is now cancelled-like. */
export async function drop_cancelled(run: Record<string, any>): Promise<Record<string, any>[]> {
  const wanted = drop_statuses(), found: Record<string, any>[] = []
  const db = currentDb()
  for (const row of run.rows as any[]) {
    const details = pyTruthy(pyGet(row, 'details')) ? row.details : {}
    const status = pyGet(details, 'status')
    if (!(REVIEW_STATUSES as readonly unknown[]).includes(status)) continue
    const source = (await db.query<any>(
      `SELECT id FROM crm_domain_webcakesourceorder WHERE organization_id = $1 AND display_id = $2 AND details -> 'page_id' = $3::jsonb ORDER BY id LIMIT 1`,
      [run.organization_id, row.display_id, JSON.stringify(row.page_id)])).rows[0]
    const report = source ? (await db.query<any>(
      `SELECT id FROM crm_domain_webcakereportorder WHERE source_id = $1 AND state = 'accepted' ORDER BY id LIMIT 1`, [source.id])).rows[0] : null
    if (!report) continue
    found.push({ display_id: row.display_id, status, dropped: wanted.has(status) })
    if (!wanted.has(status)) continue
    await atomic(async () => {
      const q = currentDb()
      const locked = (await q.query<any>('SELECT * FROM crm_domain_webcakereportorder WHERE id = $1 FOR UPDATE', [report.id])).rows[0]
      if (!locked) throw Object.assign(new Error('WebcakeReportOrder.DoesNotExist'), { name: 'DoesNotExist' })
      const order: string | null = locked.order_id
      locked.state = 'excluded'; locked.reason = 'source_status_cancelled'; locked.order_id = null
      locked.revision += 1
      await save('WebcakeReportOrder', locked)
      if (order) await delete_order(order) // PROTECT on settlements/company sources keeps a used order
      await q.query(
        `UPDATE crm_domain_webcakewebhookinbox SET state = 'excluded', reason = 'source_status_cancelled', next_attempt_at = NULL, processed_at = $4
          WHERE organization_id = $1 AND page_id = $2::uuid AND display_id = $3`,
        [run.organization_id, row.page_id, row.display_id, tzNow()])
    })
  }
  return found
}

/** One step for every enabled Team: promote a finished scan to import, or start the hourly run. */
export async function auto_reconcile(now: When | null = null): Promise<boolean> {
  if (!enabled()) return false
  const { OPEN, ZONE, history_config, revision } = await import('./webcake_history.js')
  const { SyncError } = await import('./webcake_sync.js')
  const at: When = now ?? tzNow()
  let worked = false
  const db = currentDb()
  for (const conn of await connections()) {
    const team = pyStr(conn.team_uuid)
    const mine = await auto_runs(team)
    const ready = (await db.query<any>(
      `SELECT * FROM crm_domain_webcakehistoryrun WHERE team_uuid::text = $1 AND state = 'ready' AND uuid::text = ANY($2::text[])`, [team, mine])).rows
    for (const run of ready) {
      const found = await drop_cancelled(run)
      run.state = 'importing'
      await save('WebcakeHistoryRun', run, { update_fields: ['state', 'updated_at'] })
      await create('Audit', { actor_uuid: run.actor_uuid, action: 'webcake_reconcile.import', kind: 'webcake_history', object_uuid: run.uuid,
        after: { team_uuid: team, ready: (run.results as any[]).filter(r => pyGet(r, 'reason') === 'ready').length, status_review: found } })
      worked = true
    }
    if ((await db.query('SELECT 1 FROM crm_domain_webcakehistoryrun WHERE team_uuid::text = $1 AND state = ANY($2::text[]) LIMIT 1', [team, [...OPEN]])).rows.length) continue
    const last = (await db.query<{ created_at: string }>(
      `SELECT created_at FROM crm_domain_audit WHERE action = $1 AND after -> 'team_uuid' = $2::jsonb ORDER BY created_at DESC LIMIT 1`,
      [STARTED, JSON.stringify(team)])).rows[0]
    if (last && whenUs(at) - whenUs(last.created_at) < EVERY) continue
    const actor = await team_actor(team)
    let c: Record<string, any>
    try {
      c = await history_config(team)
    } catch (e) {
      if (e instanceof SyncError) continue
      throw e
    }
    if (!actor) continue
    const local = localDateOf(at, ZONE)
    const run = await create('WebcakeHistoryRun', { team_uuid: team, actor_uuid: actor, organization_id: c.organization_id,
      date_from: addDaysIso(local, -1), until: isoOf(addUsTo(at, -SETTLE)), credential_revision: await revision(c) })
    await create('Audit', { actor_uuid: actor, action: STARTED, kind: 'webcake_history', object_uuid: run.uuid,
      after: { team_uuid: team, date_from: addDaysIso(local, -1) } })
    worked = true
  }
  return worked
}
