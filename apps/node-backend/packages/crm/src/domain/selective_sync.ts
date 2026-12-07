// crm_domain/selective_sync.py — Selective scheduling over the existing reader and immutable publication path.
//
// A schedule `row` is the crm_domain_campaignschedule row (connection_id, collection_id, deferred_collection_id);
// Python's row.connection / row.collection are read from the database. Times are PyDateTime (crm-campaigns-b-py);
// `now` may be a Date, a PyDateTime or timestamptz text. Slots are [hour, minute] in Asia/Ho_Chi_Minh (+07:00).
import { atomic, currentDb, now as timezone_now } from '@mrerp/core'
import { PyDateTime, dtCmp, dtParam } from '../../../core/src/extra/crm-campaigns-b-py.js'
import { onCommit } from '../../../core/src/extra/crm-cpqc-oncommit.js'
import { addDays, createAudit, daysBetween, monotonic, zoneDate } from '../../../core/src/extra/crm-facebook-helpers.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import type { CampaignAccount, CampaignCollection, CampaignConnection, CampaignReset } from './models.js'
import { save } from './models.js'

export const LOCAL = 'Asia/Ho_Chi_Minh'
const LOCAL_OFFSET = 7 * 60

/** datetime.time as [hour, minute]. */
export type Slot = readonly [number, number]
// User-confirmed 17/11/2026: nine Vietnam-time slots. 23:50 is the last word on a
// day before the month lock (most accounts are UTC+8, their day ends at 23:00 VN).
export const SLOTS: readonly Slot[] = [[3, 0], [7, 30], [8, 0], [9, 0], [10, 0], [11, 0], [13, 30], [14, 0], [15, 0], [16, 0],
  [17, 0], [20, 0], [23, 50]] // user 19/11/2026: + 08, 10, 14, 16; 13:00 -> 13:30
// Yesterday is refreshed at the first slot and at 20:00; 23:50 stays short (today only).
export const REFRESH_YESTERDAY: readonly Slot[] = [[3, 0], [20, 0]]

type When = Date | PyDateTime | string
const P = (v: When): PyDateTime => PyDateTime.of(v as any)
const local = (v: When) => P(v).inZone(LOCAL_OFFSET, LOCAL)
const slotEq = (a: Slot, b: Slot) => a[0] === b[0] && a[1] === b[1]
const slotIndex = (s: Slot) => SLOTS.findIndex(x => slotEq(x, s))
/** datetime.combine(day, slot, ZoneInfo(LOCAL)) */
const combine = (day: string, slot: Slot = [0, 0]) =>
  new PyDateTime(Date.parse(`${day}T00:00:00+07:00`) + (slot[0] * 3600 + slot[1] * 60) * 1000, 0, LOCAL_OFFSET, LOCAL)
const minDay = (a: string, b: string) => (a < b ? a : b)
const maxDay = (a: string, b: string) => (a > b ? a : b)
const day = (v: unknown) => String(v).slice(0, 10)
const seconds = (a: When, b: When) => Number(P(a).key() - P(b).key()) / 1e6
const round3 = (x: number) => Math.round(x * 1000) / 1000
const q = async <T = any>(sql: string, params: unknown[] = []): Promise<T[]> => (await currentDb().query<T>(sql, params)).rows

/** Module attributes the Python tests patch (`patch('crm_domain.selective_sync.inventory')`). */
export const _patch = {
  inventory: (accounts: any[], today: string): Promise<Record<string, string>> => inventory(accounts, today),
}

/** Latest slot already started today (Vietnam time), or null before the first one. */
export function current_slot(now: When): Slot | null {
  const l = local(now)
  const iso = l.isoformat()
  const clock = Number(iso.slice(11, 13)) * 3600 + Number(iso.slice(14, 16)) * 60 + Number(iso.slice(17, 19)) + l.micro / 1e6
  let best: Slot | null = null
  for (const s of SLOTS) if (s[0] * 3600 + s[1] * 60 <= clock && (best === null || s[0] * 60 + s[1] > best[0] * 60 + best[1])) best = s
  return best
}

export function label(slot: Slot): string {
  return `${String(slot[0]).padStart(2, '0')}:${String(slot[1]).padStart(2, '0')}`
}

/** @transaction.atomic record_evidence(item_id, values, additive=False) (`additive` may be the options object). */
export async function record_evidence(item_id: number, values: Record<string, any>, additive: boolean | { additive?: boolean } = false): Promise<void> {
  const add = typeof additive === 'object' && additive !== null ? Boolean(additive.additive) : additive
  await atomic(async () => {
    const item = (await q('SELECT id, evidence FROM crm_domain_campaigncollectionitem WHERE id = $1 FOR UPDATE', [item_id]))[0]
    if (!item) throw new Error('CampaignCollectionItem.DoesNotExist: CampaignCollectionItem matching query does not exist.')
    const evidence = item.evidence ?? {}
    let update: Record<string, any> = values
    if (add) {
      update = {}
      for (const [k, v] of Object.entries(values)) {
        update[k] = Array.isArray(v) ? [...((k in evidence ? evidence[k] : []) as any[]), ...v] : Number(k in evidence ? evidence[k] : 0) + Number(v)
      }
    }
    await currentDb().query('UPDATE crm_domain_campaigncollectionitem SET evidence = $2::jsonb WHERE id = $1',
      [item_id, JSON.stringify({ ...evidence, ...update })])
  })
}

export function next_slot(now: When): PyDateTime {
  const today = local(now).date()
  for (const slot of SLOTS) {
    const candidate = combine(today, slot)
    if (dtCmp(candidate, P(now)) > 0) return candidate
  }
  return combine(addDays(today, 1), SLOTS[0])
}

const idOf = (a: any) => String(a.pk ?? a.uuid)

/** Zero is evidence only with complete published coverage on all seven days. */
export async function inventory(accounts: any[], today: string): Promise<Record<string, string>> {
  const ids = accounts.map(idOf)
  const first = addDays(today, -7), last = addDays(today, -1)
  const covered = new Map<string, Set<string>>()
  for (const r of await q(`SELECT cc.account_id, cc.date FROM crm_domain_campaigncoverage cc JOIN crm_domain_campaignreset r ON r.uuid = cc.reset_id
      WHERE cc.account_id = ANY($1::uuid[]) AND cc.date BETWEEN $2 AND $3 AND r.status = 'complete'`, [ids, first, last])) {
    const k = String(r.account_id)
    if (!covered.has(k)) covered.set(k, new Set())
    covered.get(k)!.add(day(r.date))
  }
  const active = new Set((await q(`SELECT DISTINCT r.account_id FROM crm_domain_campaignday d JOIN crm_domain_campaignreset r ON r.uuid = d.reset_id
      JOIN crm_domain_campaigncoverage cc ON cc.reset_id = r.uuid AND cc.date = d.date AND cc.account_id = r.account_id
      WHERE r.account_id = ANY($1::uuid[]) AND d.date BETWEEN $2 AND $3 AND d.spend > 0`, [ids, first, today])).map(r => String(r.account_id)))
  const out: Record<string, string> = {}
  for (const a of accounts) {
    const pk = idOf(a)
    out[pk] = active.has(pk) ? 'recent_spend' : (covered.get(pk)?.size ?? 0) < 7 ? 'unknown_history' : 'rotation'
  }
  return out
}

type Row = Record<string, any>

async function connection_of(row: Row): Promise<CampaignConnection> {
  const c = (await q<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1', [row.connection_id]))[0]
  if (!c) throw new Error('CampaignConnection.DoesNotExist: CampaignConnection matching query does not exist.')
  return c
}

async function collection_of(uuid: string | null | undefined, { forUpdate = false } = {}): Promise<CampaignCollection | null> {
  if (!uuid) return null
  return (await q<CampaignCollection>(`SELECT * FROM crm_domain_campaigncollection WHERE uuid = $1${forUpdate ? ' FOR UPDATE' : ''}`, [uuid]))[0] ?? null
}

/** row.save(update_fields=[...]) of a CampaignSchedule row. */
async function save_row(row: Row, fields: string[]): Promise<void> {
  await currentDb().query(`UPDATE crm_domain_campaignschedule SET ${fields.map((f, i) => `"${f}" = $${i + 2}`).join(', ')} WHERE connection_id = $1`,
    [row.connection_id, ...fields.map(f => dtParam(row[f]))])
}

/** batch.save(update_fields=[...]) (CampaignCollection.updated_at is auto_now). `undefined` = every column. */
async function save_batch(batch: Record<string, any>, update_fields?: string[]): Promise<void> {
  const row: Record<string, any> = {}
  for (const [k, v] of Object.entries(batch)) row[k] = v instanceof PyDateTime ? v.toDate() : v
  await save('CampaignCollection', row as any, update_fields ? { update_fields } : {})
  batch.updated_at = row.updated_at
}

async function scope_ids(ctx: any, team: string): Promise<Set<string>> {
  const { accounts_in_scope } = await import('./campaigns.js')
  return new Set((await accounts_in_scope(ctx, team)).map(a => String(a.uuid)))
}

async function item_accounts(collection_id: string): Promise<string[]> {
  return (await q('SELECT account_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1', [collection_id])).map(r => String(r.account_id))
}

async function has_items(collection_id: string, statuses: string[]): Promise<boolean> {
  return (await q(`SELECT 1 FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaignreset r ON r.uuid = i.job_id
    WHERE i.collection_id = $1 AND r.status = ANY($2::text[]) LIMIT 1`, [collection_id, statuses])).length > 0
}

const leased = (batch: CampaignCollection, now: When) => Boolean(batch.lease_until && dtCmp(batch.lease_until, P(now)) > 0)

async function dispatch_later(uuid: string): Promise<void> {
  const { _patch: collection } = await import('./campaign_collection.js')
  await onCommit(() => collection.dispatch(uuid))
}

export async function build_batch(row: Row, ctx: any, now: When, { force_full = false }: { force_full?: boolean } = {}): Promise<any | null> {
  const { accounts_in_scope } = await import('./campaigns.js')
  const connection = await connection_of(row)
  const accounts = await accounts_in_scope(ctx, String(connection.team_uuid), { order: 'account_id' })
  if (!accounts.length) throw new Error('No scoped accounts')
  const at = P(now)
  const today = local(at).date()
  const yesterday = addDays(today, -1)
  const started = current_slot(at)
  const hour = started ?? SLOTS[0]
  const slot = slotIndex(hour)
  const reasons = await _patch.inventory(accounts, today)
  const due = force_full || !row.next_run_at || dtCmp(row.next_run_at, at) <= 0
  let chosen: [CampaignAccount, string, string, number, string][] = []
  // Retry missing recent snapshots at the next slot, including rotation accounts.
  const FAILED = `FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaigncollection c ON c.uuid = i.collection_id
    JOIN crm_domain_campaignreset r ON r.uuid = i.job_id
    WHERE c.connection_id = $1 AND c.status = 'partial' AND r.status = 'failed' AND r.finished_at >= $2`
  const failedSince = combine(yesterday).toDate()
  let kind: string
  if (due) {
    const recent = yesterday
    const retry_starts = new Map<string, string>()
    for (const failure of await q(`SELECT i.account_id, i.date_from, i.date_to, r.date_from AS job_date_from, r.finished_at AS job_finished_at
        ${FAILED} AND i.date_to >= $3 ORDER BY i.id`, [connection.uuid, failedSince, recent])) {
      const start = maxDay(failure.date_from ? day(failure.date_from) : day(failure.job_date_from), recent)
      const expected = daysBetween(start, day(failure.date_to)) + 1
      const refreshed = Number((await q(`SELECT count(*)::int AS n FROM crm_domain_campaigncoverage cc JOIN crm_domain_campaignreset r ON r.uuid = cc.reset_id
          WHERE cc.account_id = $1 AND cc.date BETWEEN $2 AND $3 AND r.status = 'complete' AND r.fetched_at > $4`,
      [failure.account_id, start, day(failure.date_to), failure.job_finished_at]))[0].n)
      if (refreshed < expected) {
        const k = String(failure.account_id)
        retry_starts.set(k, minDay(start, retry_starts.get(k) ?? start))
      }
    }
    // Slots already missed today are folded into this sweep; no replay storm.
    const midnight = combine(today).toDate()
    for (let i = 0; i < accounts.length; i++) {
      const a = accounts[i]
      const pk = String(a.uuid)
      const retry_start = retry_starts.get(pk) ?? null
      if (force_full || retry_start !== null || reasons[pk] !== 'rotation' || i % SLOTS.length <= slot) {
        // Skip a rotation account already checked today, but refresh priority at every slot.
        const checked = (await q(`SELECT 1 FROM crm_domain_campaigncoverage cc JOIN crm_domain_campaignreset r ON r.uuid = cc.reset_id
            WHERE cc.account_id = $1 AND cc.date = $2 AND r.fetched_at >= $3 LIMIT 1`, [pk, today, midnight])).length > 0
        if (reasons[pk] === 'rotation' && checked && !force_full && retry_start === null) continue
        const end = minDay(today, zoneDate(at.toDate(), a.timezone))
        let start = force_full || REFRESH_YESTERDAY.some(s => slotEq(s, hour)) || reasons[pk] === 'rotation' ? minDay(end, yesterday) : end
        if (retry_start !== null) start = minDay(start, retry_start)
        const reason = retry_start !== null ? 'retry_account' : reasons[pk]
        chosen.push([a, start, end, reason !== 'rotation' ? 0 : 1, reason])
      }
    }
    kind = force_full ? 'full' : 'slot'
  } else {
    // Yesterday is a required daily sweep; older coverage is rechecked on a seven-day rolling basis.
    const first = today.slice(0, 8) + '01'
    const periods: [string, string, string][] = [[yesterday, yesterday, 'daily_audit']]
    let cursor = first
    while (cursor < yesterday) {
      const end = minDay(addDays(cursor, 6), addDays(today, -2))
      periods.push([cursor, end, 'history_audit']); cursor = addDays(end, 1)
    }
    kind = ''
    for (const [start, end, k] of periods) {
      kind = k
      const threshold = k === 'daily_audit' ? combine(today).toDate() : at.plusSeconds(-7 * 86400).toDate()
      const slot_started = combine(today, started ?? [0, 0]).toDate()
      const deferred = new Set((await q(`SELECT i.account_id ${FAILED} AND r.finished_at >= $3 AND i.date_from <= $4 AND i.date_to >= $5`,
        [connection.uuid, failedSince, slot_started, end, start])).map(r => String(r.account_id)))
      for (const a of accounts) {
        if (deferred.has(String(a.uuid))) continue
        const count = Number((await q(`SELECT count(*)::int AS n FROM crm_domain_campaigncoverage cc JOIN crm_domain_campaignreset r ON r.uuid = cc.reset_id
            WHERE cc.account_id = $1 AND cc.date BETWEEN $2 AND $3 AND r.status = 'complete' AND r.fetched_at >= $4`, [a.uuid, start, end, threshold]))[0].n)
        if (count < daysBetween(start, end) + 1) {
          chosen.push([a, start, end, 2, k])
          // Small bounded background units yield to the next scheduled slot.
          if (chosen.length === 4) break
        }
      }
      if (chosen.length) break
    }
    if (!chosen.length) return null
  }
  const monthStart = today.slice(0, 8) + '01'
  chosen = chosen
    .filter(([a, start, end]) => minDay(end, zoneDate(at.toDate(), a.timezone)) >= maxDay(start, monthStart))
    .map(([a, start, end, priority, reason]) => [a, maxDay(start, monthStart), minDay(end, zoneDate(at.toDate(), a.timezone)), priority, reason])
  if (!chosen.length) {
    row.next_run_at = next_slot(at); await save_row(row, ['next_run_at']); return null
  }
  const { create } = await import('./models.js')
  const batch = await create('CampaignCollection', {
    connection_id: connection.uuid, actor_uuid: row.actor_uuid, revision: connection.revision, source_revision: connection.source_revision,
    date_from: chosen.map(v => v[1]).reduce(minDay), date_to: chosen.map(v => v[2]).reduce(maxDay), selective: true,
    telemetry: { kind, slot: label(hour), total_accounts: accounts.length, priority_expected: chosen.filter(v => v[3] === 0).length },
  })
  for (const [a, start, end, priority, reason] of chosen) {
    await create('CampaignCollectionItem', { collection_id: batch.uuid, account_id: a.uuid, date_from: start, date_to: end, priority, evidence: { reason } })
  }
  row.collection_id = batch.uuid; row.collection_kind = kind; row.last_run_at = at; row.state = 'collecting'; row.error_code = ''
  if (due) row.next_run_at = next_slot(at)
  await save_row(row, ['collection_id', 'collection_kind', 'last_run_at', 'next_run_at', 'state', 'error_code'])
  await dispatch_later(batch.uuid)
  return batch
}

/** Rollback one account if source and stored campaign/date amounts differ (@transaction.atomic). */
export async function reconcile_and_publish(batch: Record<string, any>, ctx: any): Promise<void> {
  await atomic(async () => {
    const { publish_ready } = await import('./campaigns.js')
    const { MetaClient } = await import('./facebook_client.js')
    const { require_current } = await import('./current_month.js')
    const { items_of } = await import('./campaign_collection.js')
    require_current(day(batch.date_from), day(batch.date_to))
    const items = (await items_of(batch.uuid, { account: true, fullJob: true })).filter(i => i.job !== null && i.job.status === 'ready')
    if (!items.length) return
    const publication_started = monotonic()
    const publication_wall_started = PyDateTime.of(timezone_now())
    const connection = (await q<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1', [batch.connection_id]))[0]
    if (connection.revision !== batch.revision || connection.source_revision !== batch.source_revision) throw new Error('Source revision changed')
    const allowed = await scope_ids(ctx, String(connection.team_uuid))
    if ((await item_accounts(batch.uuid)).some(a => !allowed.has(a))) throw new Error('Source scope changed')
    const { account_source, team_cooldown, verify_sources } = await import('./facebook_tokens.js')
    if (await team_cooldown(connection)) return
    // ADR-0124: one read-only check per token of the batch's jobs (Token 1 when all accounts use it).
    const tokens: [string, string][] = []
    for (const i of items) tokens.push([(await account_source(i.account as any))[0], i.job!.source_revision])
    const source_metrics: Record<string, number> = {}
    const collect = (verifiers: any[]) => {
      for (const verifier of verifiers) {
        for (const [key, value] of Object.entries((verifier?.source_metrics ?? {}) as Record<string, number>)) {
          source_metrics[key] = key === 'max_interval_seconds' ? Math.max(source_metrics[key] ?? 0, value) : (source_metrics[key] ?? 0) + value
        }
      }
    }
    collect(await verify_sources(tokens, MetaClient, 150))
    for (const item of items) {
      await atomic(async () => {
        // Caller holds the connection/global locks; shared publication uses the same order.
        const job = item.job as CampaignReset & { account?: CampaignAccount }
        const source = new Map<string, PyDecimal>()
        for (const [k, v] of Object.entries((job.payload?.spend ?? {}) as Record<string, unknown>)) source.set(k, PyDecimal.of(String(v)))
        if ([...source.values()].some(v => !v.isFinite() || v.lt(0))) throw new Error('Invalid source money')
        const started = PyDateTime.of(timezone_now())
        const telemetry = batch.telemetry ?? {}
        const employee_scope = telemetry.kind === 'employee_day' && !telemetry.shared_scope ? (telemetry.employee ?? null) : null
        const result = await publish_ready({ ...job, account: item.account } as any, ctx, { batch_source_revision: batch.source_revision, employee_scope })
        if (result.status !== 200) throw new Error('Publication refused')
        const stored = new Map<string, PyDecimal>()
        for (const r of await q('SELECT campaign_id, date, spend FROM crm_domain_campaignday WHERE reset_id = $1 ORDER BY id', [job.uuid])) {
          stored.set(`${r.campaign_id}:${day(r.date)}`, PyDecimal.of(String(r.spend)))
        }
        const nonzero = (m: Map<string, PyDecimal>) => new Map([...m].filter(([, v]) => !v.isZero()))
        const a = nonzero(source), b = nonzero(stored)
        if (a.size !== b.size || [...a].some(([k, v]) => !b.has(k) || !b.get(k)!.eq(v))) throw new Error('Source reconciliation mismatch')
        const total = (m: Map<string, PyDecimal>) => [...m.values()].reduce((s, v) => s.add(v), PyDecimal.of(0)).toString()
        await record_evidence(item.id, {
          source_total: total(source), stored_total: total(stored), currency: job.currency,
          difference: '0', rows: stored.size, checked_at: PyDateTime.of(timezone_now()).isoformat(),
          publication_seconds: round3(seconds(timezone_now(), started)),
        })
      })
    }
    // Credential verification after writing rolls back the enclosing transaction on failure.
    collect(await verify_sources(tokens, MetaClient, 150))
    const telemetry: Record<string, any> = { ...(batch.telemetry ?? {}) }
    for (const [key, value] of Object.entries(source_metrics)) {
      const previous = Number(telemetry['publication_source_' + key] ?? 0)
      telemetry['publication_source_' + key] = round3(key === 'max_interval_seconds' ? Math.max(previous, value) : previous + value)
    }
    batch.telemetry = {
      ...telemetry, publication_seconds: round3(Number(telemetry.publication_seconds ?? 0) + monotonic() - publication_started),
      publication_intervals: [...(telemetry.publication_intervals ?? []), [publication_wall_started.isoformat(), PyDateTime.of(timezone_now()).isoformat()]],
    }
    require_current(day(batch.date_from), day(batch.date_to))
    await save_batch(batch, ['telemetry'])
  })
}

/** A retry inside the hour after a slot keeps its time (same as before, per slot). */
export function in_slot_window(when: When): boolean {
  const l = local(when)
  const today = l.date()
  return SLOTS.some(s => {
    const start = combine(today, s)
    return dtCmp(start, l) <= 0 && dtCmp(l, start.plusSeconds(3600)) < 0
  })
}

export async function tick(row: Row, ctx: any, now: When): Promise<boolean> {
  const { OPEN, isolated_failure, items_of } = await import('./campaign_collection.js')
  let at = P(now)
  let batch: any = await collection_of(row.collection_id)
  const connection = await connection_of(row)
  if (row.next_run_at && dtCmp(row.next_run_at, at) > 0 && !in_slot_window(row.next_run_at)) {
    row.next_run_at = next_slot(at)
    await save_row(row, ['next_run_at'])
  }
  // An employee refresh can resume a manual collection after replacing the
  // schedule's pointer. Reattach only the same owner's compatible collection
  // at a safe boundary, so the existing handover can preserve its checkpoints.
  // Otherwise the collector yields to an overdue slot while the slot waits
  // for that detached collector forever.
  if ((!batch || !OPEN.includes(batch.status)) && !row.deferred_collection_id && row.next_run_at && dtCmp(row.next_run_at, at) <= 0) {
    const detached = (await q<CampaignCollection>(`SELECT * FROM crm_domain_campaigncollection WHERE connection_id = $1 AND status = 'collecting'
        AND NOT selective AND actor_uuid = $2 AND revision = $3 AND source_revision = $4 ORDER BY uuid LIMIT 1 FOR UPDATE`,
    [connection.uuid, row.actor_uuid, connection.revision, connection.source_revision]))[0]
    if (detached && !leased(detached, at) && !await has_items(detached.uuid, ['queued', 'running'])) {
      const allowed = await scope_ids(ctx, String(connection.team_uuid))
      if (!(await item_accounts(detached.uuid)).some(a => !allowed.has(a))) {
        const { require_current } = await import('./current_month.js')
        require_current(day(detached.date_from), day(detached.date_to))
        row.collection_id = detached.uuid
        await save_row(row, ['collection_id'])
        batch = detached
      }
    }
  }
  if (batch && OPEN.includes(batch.status)) {
    if (!batch.selective) {
      if (batch.status === 'collecting' && row.next_run_at && dtCmp(row.next_run_at, at) <= 0
          && !row.deferred_collection_id && !leased(batch, at) && !await has_items(batch.uuid, ['queued', 'running'])) {
        await currentDb().query(`UPDATE crm_domain_campaignreset SET status = 'held' WHERE status = 'ready'
          AND uuid IN (SELECT job_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1)`, [batch.uuid])
        batch.status = 'deferred'; await save_batch(batch, ['status'])
        row.deferred_collection_id = batch.uuid; row.collection_id = null
        await save_row(row, ['deferred_collection_id', 'collection_id'])
        await createAudit({ actor_uuid: row.actor_uuid, action: 'campaign.selective_handover', kind: 'campaign', object_uuid: batch.uuid,
          reason: 'Preserve legacy checkpoints and prioritize the current selective slot.' })
        await build_batch(row, ctx, at)
        return true
      }
      return false
    }
    if (batch.status === 'paused') {
      row.state = batch.status; await save_row(row, ['state']); return true
    }
    // Recover batches left blocked by the previous worker on an account error.
    if (batch.status === 'blocked' && ['invalid_data', 'network', 'timeout'].includes(batch.error_code)) {
      const failed = (await items_of(batch.uuid)).filter(i => i.job !== null && i.job.status === 'failed')
      if (failed.length && failed.every(item => isolated_failure(batch, item))) {
        batch.status = 'collecting'
        batch.retry_at = null
        await save_batch(batch, ['status', 'retry_at'])
        await dispatch_later(batch.uuid)
      }
    }
    try {
      await reconcile_and_publish(batch, ctx)
      at = PyDateTime.of(timezone_now())
    } catch {
      row.state = 'error'; row.error_code = 'reconciliation_or_source'; await save_row(row, ['state', 'error_code']); return true
    }
    const all = await items_of(batch.uuid)
    const priority = all.filter(i => i.priority === 0)
    if (priority.length && !priority.some(i => !(i.job && i.job.status === 'complete')) && !batch.telemetry?.priority_completed_at) {
      batch.telemetry = { ...batch.telemetry, priority_completed_at: at.isoformat(), priority_seconds: round3(seconds(at, batch.created_at)) }
      await save_batch(batch, ['telemetry'])
    }
    const remaining = all.filter(i => !(i.job && i.job.status === 'complete'))
    const pending = remaining.some(item => !isolated_failure(batch, item))
    if (!pending) {
      const check: Record<string, any> = await money_check(String(connection.team_uuid), day(batch.date_from), day(batch.date_to), ctx)
      at = PyDateTime.of(timezone_now())
      check.from = String(check.from); check.to = String(check.to)
      if (remaining.length) {
        batch.status = 'partial'
        batch.error_code = remaining[0].job!.error_code
        check.status = 'incomplete'
        check.coverage_complete = false
      } else {
        batch.status = 'complete'
        batch.error_code = ''
      }
      batch.telemetry = { ...batch.telemetry, completed_at: at.isoformat(), failed_accounts: remaining.length,
        elapsed_seconds: round3(seconds(at, batch.created_at)), reconciliation: check }
      await save_batch(batch)
      if (!remaining.length) row.last_success_at = at
      const fetched = (await q(`SELECT max(r.fetched_at) AS value FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaignreset r ON r.uuid = i.job_id
        WHERE i.collection_id = $1 AND r.status = 'complete'`, [batch.uuid]))[0].value
      if (fetched && (!row.last_fetched_at || dtCmp(fetched, row.last_fetched_at) > 0)) row.last_fetched_at = fetched
      row.state = batch.status; row.error_code = batch.error_code
      await save_row(row, ['last_success_at', 'last_fetched_at', 'state', 'error_code'])
    } else {
      row.state = batch.status; row.error_code = batch.error_code; await save_row(row, ['state', 'error_code'])
      if (batch.status === 'collecting' && ['daily_audit', 'history_audit'].includes(batch.telemetry?.kind)
          && row.next_run_at && dtCmp(row.next_run_at, at) <= 0 && !row.deferred_collection_id
          && !leased(batch, at) && !await has_items(batch.uuid, ['queued', 'running', 'ready'])) {
        batch.status = 'deferred'; await save_batch(batch, ['status'])
        row.deferred_collection_id = batch.uuid; row.collection_id = null
        await save_row(row, ['deferred_collection_id', 'collection_id'])
        await build_batch(row, ctx, at)
      }
    }
    return true
  }
  if ((await q('SELECT 1 FROM crm_domain_campaigncollection WHERE connection_id = $1 AND status = ANY($2::text[]) LIMIT 1', [connection.uuid, OPEN])).length) {
    row.state = 'waiting'; await save_row(row, ['state']); return true
  }
  if (row.deferred_collection_id && row.next_run_at && dtCmp(row.next_run_at, at) > 0) {
    const deferred = (await collection_of(row.deferred_collection_id))!
    const allowed = await scope_ids(ctx, String(connection.team_uuid))
    if (deferred.status !== 'deferred' || deferred.revision !== connection.revision
        || deferred.source_revision !== connection.source_revision
        || String(deferred.actor_uuid) !== String(row.actor_uuid)
        || (await item_accounts(deferred.uuid)).some(a => !allowed.has(a))) {
      throw new Error('Deferred source changed')
    }
    deferred.status = 'collecting'; await save_batch(deferred, ['status'])
    await currentDb().query(`UPDATE crm_domain_campaignreset SET status = 'ready' WHERE status = 'held'
      AND uuid IN (SELECT job_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1)`, [deferred.uuid])
    row.collection_id = deferred.uuid; row.deferred_collection_id = null; row.state = 'collecting'
    await save_row(row, ['collection_id', 'deferred_collection_id', 'state'])
    await dispatch_later(deferred.uuid)
    return true
  }
  await build_batch(row, ctx, at)
  return true
}

export function outside_processing_seconds(created_at: When, completed_at: string, intervals: [string, string][]): number {
  const end = P(completed_at)
  const start0 = P(created_at)
  const maxT = (a: PyDateTime, b: PyDateTime) => (dtCmp(a, b) >= 0 ? a : b)
  const minT = (a: PyDateTime, b: PyDateTime) => (dtCmp(a, b) <= 0 ? a : b)
  const spans = intervals.map(([a, b]) => [maxT(start0, P(a)), minT(end, P(b))] as [PyDateTime, PyDateTime])
    .sort((x, y) => dtCmp(x[0], y[0]) || dtCmp(x[1], y[1]))
  let occupied = 0, cursor = start0
  for (const [start, stop] of spans) {
    if (dtCmp(stop, maxT(cursor, start)) > 0) occupied += seconds(stop, maxT(cursor, start))
    cursor = maxT(cursor, stop)
  }
  return Math.max(0, round3(seconds(end, start0) - occupied))
}

const ts = (v: unknown) => (v === null || v === undefined ? null : PyDateTime.of(v as any))
const num = (v: unknown) => Number(v ?? 0)

export async function status_data(row: Row, ctx: any): Promise<Record<string, any>> {
  const { accounts_in_scope } = await import('./campaigns.js')
  const { items_of } = await import('./campaign_collection.js')
  const at = PyDateTime.of(timezone_now())
  const today = local(at).date(), yesterday = addDays(today, -1), midnight = combine(today)
  const freshness_threshold = combine(today, current_slot(at) ?? [0, 0])
  const connection = await connection_of(row)
  const accounts = await accounts_in_scope(ctx, String(connection.team_uuid), { order: 'name' })
  const reasons = await _patch.inventory(accounts, today)
  const data: Record<string, any>[] = []
  const covers = accounts.length ? await q(`SELECT cc.account_id, cc.date, r.fetched_at FROM crm_domain_campaigncoverage cc
      JOIN crm_domain_campaignreset r ON r.uuid = cc.reset_id WHERE cc.account_id = ANY($1::uuid[]) AND cc.date BETWEEN $2 AND $3 ORDER BY cc.id`,
  [accounts.map(a => a.uuid), yesterday, today]) : []
  const index = new Map<string, any>()
  for (const c of covers) index.set(`${c.account_id}|${day(c.date)}`, c)
  const batch = await collection_of(row.collection_id)
  const items = new Map<string, any>()
  if (batch) for (const i of await items_of(batch.uuid)) items.set(String(i.account_id), i)
  const after = (v: unknown, t: PyDateTime) => Boolean(v) && dtCmp(v as any, t) >= 0
  for (const a of accounts) {
    const c = index.get(`${a.uuid}|${today}`), old = index.get(`${a.uuid}|${yesterday}`), i = items.get(String(a.uuid)), j = i ? i.job : null
    data.push({
      uuid: String(a.uuid), name: a.name, priority: reasons[String(a.uuid)] !== 'rotation', reason: reasons[String(a.uuid)],
      date: c || old ? day((c ?? old).date) : null, fetched_at: c || old ? ts((c ?? old).fetched_at) : null,
      fresh: Boolean(c && after(c.fetched_at, freshness_threshold)),
      checked_today: Boolean(c && after(c.fetched_at, midnight)),
      yesterday_checked: Boolean(old && after(old.fetched_at, midnight)),
      state: j ? j.status : 'old', error_code: j ? j.error_code : '', retry_at: j ? ts(j.retry_at) : null,
      evidence: i ? i.evidence : {},
    })
  }
  const history: Record<string, any>[] = []
  for (const b of await q<CampaignCollection>(`SELECT * FROM crm_domain_campaigncollection WHERE connection_id = $1 AND selective
      AND telemetry -> 'kind' IN ('"slot"'::jsonb, '"full"'::jsonb) ORDER BY created_at DESC LIMIT 20`, [connection.uuid])) {
    const jobs = await items_of(b.uuid)
    const tel = b.telemetry ?? {}
    const fetch_seconds = jobs.reduce((s, i) => s + num(i.evidence?.collection_seconds), 0)
    const publication_seconds = 'publication_seconds' in tel ? Number(tel.publication_seconds) : jobs.reduce((s, i) => s + num(i.evidence?.publication_seconds), 0)
    const elapsed = tel.elapsed_seconds ?? null
    const intervals = [...(tel.publication_intervals ?? []), ...jobs.flatMap(i => (i.evidence?.collection_intervals ?? []) as any[])]
    const timing_complete = Boolean(tel.publication_intervals?.length) && jobs.every(i => Boolean(i.evidence?.collection_intervals?.length))
    const outside = elapsed !== null && timing_complete ? outside_processing_seconds(b.created_at, tel.completed_at, intervals) : null
    history.push({
      uuid: String(b.uuid), created_at: ts(b.created_at), from: day(b.date_from), to: day(b.date_to), status: b.status,
      accounts: jobs.length, published: jobs.filter(i => i.job !== null && i.job.status === 'complete').length,
      collection_seconds: round3(fetch_seconds), publication_seconds,
      other_elapsed_seconds: outside, phase_timing_complete: timing_complete,
      rows: jobs.reduce((s, i) => s + num(i.evidence?.rows), 0), reader_requests: jobs.reduce((s, i) => s + num(i.evidence?.reader_requests), 0),
      pages: jobs.reduce((s, i) => s + num(i.evidence?.pages), 0), ...tel,
    })
  }
  return {
    slots: SLOTS.map(label), accounts: data, checked: data.filter(d => d.checked_today).length,
    fresh_count: data.filter(d => d.fresh).length,
    expected: data.length, yesterday_checked: data.filter(d => d.yesterday_checked).length,
    priority_expected: data.filter(d => d.priority).length, priority_checked: data.filter(d => d.priority && d.fresh).length,
    history, measurement_note: 'Thời gian thu thập gồm giao tiếp reader; request là lượt CRM gọi reader, không phải số request Meta nội bộ.',
  }
}

export async function money_check(team: string, start: string, end: string, ctx: any): Promise<Record<string, any>> {
  start = day(start); end = day(end)
  const { sources, converted, policy_for, is_vit } = await import('./cpqc.js')
  const [accounts, covers, policies, signature] = await sources(team, start, end)
  const { overlays, scoped_rows } = await import('./employee_cpqc.js')
  const extra = await overlays(accounts, start, end, covers)
  const by_key = new Map<string, any>()
  for (const c of [...covers, ...extra]) by_key.set(`${c.reset_id}|${day(c.date)}`, c)
  const rows = await scoped_rows(covers, extra, start, end)
  const refs = new Map<string, any>()
  for (const e of (ctx.employees ?? []) as any[]) if (String(e.team_uuid) === String(team)) refs.set(String(e.uuid), e)
  const sums: Record<string, PyDecimal> = { source: PyDecimal.of(0), assigned: PyDecimal.of(0), unassigned: PyDecimal.of(0), excluded: PyDecimal.of(0) }
  const missing = new Set<string>()
  const accountOf = (id: string) => {
    const a = accounts.find(x => String(x.pk ?? x.uuid) === String(id))
    if (!a) throw new Error('StopIteration')
    return a
  }
  const configOf = (policy: any, account: any) => (policy ? (policy.rules.accounts as any[]).find(c => c.account_id === account.account_id) ?? null : null)
  for (const cover of covers) {
    const account = accountOf(cover.account_id)
    const policy = policy_for(policies, day(cover.date))
    const config = configOf(policy, account)
    if (!config || config.currency !== cover.reset.currency) missing.add('missing_policy_or_currency')
  }
  for (const r of rows) {
    const cover = by_key.get(`${r.reset_id}|${day(r.date)}`)
    if (!cover) continue
    const account = accountOf(cover.account_id)
    const policy = policy_for(policies, day(r.date))
    const config = configOf(policy, account)
    if (!config || config.currency !== cover.reset.currency) {
      missing.add('missing_policy_or_currency'); continue
    }
    const amount = PyDecimal.of(r.spend).mul(PyDecimal.of(String(config.rate)))
    sums.source = sums.source.add(amount)
    if (policy.rules.mode === 'selected' && !(policy.rules.campaigns as string[]).includes(account.account_id + '/' + r.campaign_id)) {
      sums.excluded = sums.excluded.add(amount)
    } else if (policy.rules.mode === 'vit_only' && !is_vit(r.name)) {
      sums.excluded = sums.excluded.add(amount)
    } else if (!r.employee_uuid) {
      sums.unassigned = sums.unassigned.add(amount)
    } else if (String(r.team_uuid) !== String(team)) {
      sums.excluded = sums.excluded.add(amount)
    } else {
      sums.assigned = sums.assigned.add(amount)
      if (!refs.has(String(r.employee_uuid))) refs.set(String(r.employee_uuid), { uuid: String(r.employee_uuid), team_uuid: String(team) })
    }
  }
  const [result] = await converted(String(team), start, end, [...refs.values()], { include_traces: false, include_unassigned: true })
  let reported = PyDecimal.of(0)
  for (const v of (result instanceof Map ? result.values() : Object.values(result as any)) as Iterable<any>) {
    if (v.ad_cost !== null && v.ad_cost !== undefined) reported = reported.add(PyDecimal.of(String(v.ad_cost)))
  }
  const expected = sums.assigned.add(sums.unassigned)
  if ((await sources(team, start, end))[3] !== signature) missing.add('snapshot_changed')
  const coverage = covers.length === accounts.length * (daysBetween(start, end) + 1) && accounts.length > 0
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(sums)) out[k] = v.toString()
  return {
    ...out, report: reported.toString(), difference: expected.sub(reported).toString(),
    coverage_complete: coverage,
    status: coverage && !missing.size && expected.eq(reported) ? 'matched' : missing.size || !coverage ? 'incomplete' : 'mismatch',
    issues: [...missing].sort(), from: start, to: end, version: signature,
    note: 'Đối chiếu snapshot Facebook đã lưu với phép tính CPQC; không xác nhận tài khoản ngoài cấu hình hoặc số liệu Sheet.',
  }
}
