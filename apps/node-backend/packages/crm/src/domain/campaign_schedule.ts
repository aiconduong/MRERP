// crm_domain/campaign_schedule.py — local daily schedules; fresh ERP authorization, existing collection pipeline.
//
// Views: ScheduleView (campaigns/schedule/), ScheduleRunView (campaigns/schedule/run/, also answers GET like ScheduleView).
// Tasks: run_schedules (Beat), run_one_schedule, publish_scheduled_collection (bound, max_retries=12).
// Dates are ISO strings; `next_due` returns a PyDateTime in Asia/Ho_Chi_Minh (Python keeps that zone in memory).
import { type Ctx, atomic, boolField, choiceField, currentDb, defineView, enqueue, intField, now, permissionDenied, respond, uuidField, validationError } from '@mrerp/core'
import { PyDateTime, dtCmp, dtParam, pyStrOf, task_retry } from '../../../core/src/extra/crm-campaigns-b-py.js'
import { addDays, createAudit } from '../../../core/src/extra/crm-facebook-helpers.js'
import { automation_context } from './automation_context.js'
import {
  type Batch, OPEN, _patch as collectionPatch, accounts_in_scope, allowed_team, campaign_authenticate, campaign_initial,
  collection_action_post, collections_post, info,
} from './campaign_collection.js'
import { create, get_or_create } from './models.js'
import type { CampaignConnection, CampaignSchedule } from './models.js'

void collectionPatch

export const LOCAL = 'Asia/Ho_Chi_Minh'
const LOCAL_OFFSET = 7 * 60

/** A schedule row as Python holds it; `_run_at_default` marks the model default '02:00' (a str, not a time). */
type Row = CampaignSchedule & { _run_at_default?: boolean; [k: string]: any }

/**
 * Module attributes the Python tests patch (`patch('crm_domain.campaign_schedule.automation_context')`,
 * `CollectionActionView.post`, `CollectionsView.post`, `missing_window`, `run_schedule`). Internal calls use this object.
 */
export const _patch = {
  automation_context: (employee: unknown, team: unknown): Promise<any> => automation_context(employee, team),
  collection_action_post: (request: { auth?: any; data: any }, uuid: string) => collection_action_post(request, uuid),
  collections_post: (request: { auth?: any; data: any }) => collections_post(request),
  missing_window: (ctx: any, connection: CampaignConnection, today: string, o: { first?: string | null; last?: string | null } = {}) => missing_window(ctx, connection, today, o),
  run_schedule: (key: string) => run_schedule(key),
}

/** "HH:MM[:SS]" -> seconds of day. */
function timeSeconds(run_at: string): number {
  const [h, m, s] = String(run_at).split(':').map(Number)
  return h * 3600 + m * 60 + (s || 0)
}

export function next_due(run_at: string, at: Date | PyDateTime | string): PyDateTime {
  const local = PyDateTime.of(at as any).inZone(LOCAL_OFFSET, LOCAL)
  const day = local.date()
  const midnight = Date.parse(`${day}T00:00:00+07:00`)
  const due = new PyDateTime(midnight + timeSeconds(run_at) * 1000, 0, LOCAL_OFFSET, LOCAL)
  return dtCmp(due, local) > 0 ? due : due.plusSeconds(86400)
}

const ts = (v: unknown) => (v === null || v === undefined ? null : PyDateTime.of(v as any))

async function get_collection(uuid: string, { forUpdate = false } = {}): Promise<Batch> {
  const row = (await currentDb().query<Batch>(`SELECT * FROM crm_domain_campaigncollection WHERE uuid = $1${forUpdate ? ' FOR UPDATE' : ''}`, [uuid])).rows[0]
  if (!row) throw new Error('CampaignCollection.DoesNotExist: CampaignCollection matching query does not exist.')
  return row
}

export async function detail(row: Row): Promise<Record<string, any>> {
  if (row._run_at_default) throw new Error("AttributeError: 'str' object has no attribute 'strftime'")
  return {
    enabled: row.enabled, time: String(row.run_at).slice(0, 5), timezone: 'Asia/Ho_Chi_Minh',
    mode: row.mode, interval_minutes: row.mode === 'interval' ? 30 : null,
    priority_from: row.priority_from, priority_to: row.priority_to,
    last_success_at: ts(row.last_success_at), last_fetched_at: ts(row.last_fetched_at),
    collection: row.collection_id ? await info(await get_collection(row.collection_id), String(row.actor_uuid)) : null,
    error_code: row.error_code, collection_uuid: row.collection_id ? String(row.collection_id) : null,
    next_run_at: ts(row.next_run_at), last_run_at: ts(row.last_run_at), state: row.state, version: row.version,
  }
}

/** ScheduleView.scope */
export async function schedule_scope(request: { auth?: any }, team: unknown): Promise<CampaignConnection> {
  if (!['ceo', 'leader'].includes(request.auth['role'])) throw permissionDenied()
  const t = await allowed_team(request.auth, team)
  const connection = (await currentDb().query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE team_uuid = $1 ORDER BY uuid LIMIT 1', [t])).rows[0]
  if (!connection) throw validationError('Team chưa có kết nối Facebook.')
  return connection
}

async function schedule_row(connection_id: string, { forUpdate = false, mode = null as string | null } = {}): Promise<Row | null> {
  const sql = `SELECT * FROM crm_domain_campaignschedule WHERE connection_id = $1${mode ? ' AND mode = $2' : ''} ORDER BY connection_id LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`
  return (await currentDb().query<Row>(sql, mode ? [connection_id, mode] : [connection_id])).rows[0] ?? null
}

const SCHEDULE_COLUMNS = ['enabled', 'run_at', 'actor_uuid', 'next_run_at', 'last_run_at', 'state', 'version', 'collection_id', 'mode', 'last_success_at',
  'last_fetched_at', 'error_code', 'collection_kind', 'priority_from', 'priority_to', 'deferred_collection_id']

/** row.save(update_fields=[...]) (CampaignSchedule has no auto_now field). */
async function save_row(row: Row, fields: string[] = SCHEDULE_COLUMNS): Promise<void> {
  await currentDb().query(`UPDATE crm_domain_campaignschedule SET ${fields.map((f, i) => `"${f}" = $${i + 2}`).join(', ')} WHERE connection_id = $1`,
    [row.connection_id, ...fields.map(f => dtParam(row[f]))])
}

async function schedule_get(request: Ctx): Promise<unknown> {
  const connection = await schedule_scope(request, request.query['team'] ?? null)
  const row = await schedule_row(connection.uuid)
  if (request.query['check'] === '1') {
    const { dates } = await import('./sheet_metrics.js')
    const { money_check } = await import('./selective_sync.js' as string)
    const period = dates(request.query['from'] ?? null, request.query['to'] ?? null)
    return money_check(String(connection.team_uuid), period[0], period[period.length - 1], request.auth)
  }
  // Closed drawers need only the current state/actions, not a source inventory
  // and twenty runs of history on every background poll. Scope checks above
  // remain identical for both representations.
  const detailed = request.query['compact'] !== '1'
  if (!row) {
    return {
      enabled: false, time: '02:00', timezone: 'Asia/Ho_Chi_Minh', next_run_at: null, last_run_at: null, state: 'disabled', version: 0, mode: 'interval',
      interval_minutes: 30, last_success_at: null, last_fetched_at: null, error_code: '', collection_uuid: null,
    }
  }
  const out = await detail(row)
  if (row.mode === 'selective' && detailed) {
    const { status_data } = await import('./selective_sync.js' as string)
    out['selective'] = await status_data(row, request.auth)
  }
  return out
}

/** "%H:%M" (datetime.strptime) -> "HH:MM:00"; null when invalid. */
function parseTime(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(value)
  if (!m || +m[1] > 23 || +m[2] > 59) return null
  return `${m[1].padStart(2, '0')}:${m[2].padStart(2, '0')}:00`
}

async function schedule_post(request: Ctx): Promise<unknown> {
  const raw = request.data as Record<string, any>
  if (Object.keys(raw).some(k => !['team', 'enabled', 'time', 'version', 'mode'].includes(k))) throw validationError('Trường cấu hình không hợp lệ.')
  // class Input(serializers.Serializer): team, enabled, time (input_formats=['%H:%M'], optional), mode (optional), version (min 0).
  const errors: Record<string, unknown> = {}
  const team = uuidField(raw, 'team', errors)
  const enabled = boolField(raw, 'enabled', errors)
  let time: string | null | undefined
  if (Object.hasOwn(raw, 'time')) {
    if (raw['time'] === null) errors['time'] = ['This field may not be null.']
    else {
      time = parseTime(raw['time'])
      if (time === null) errors['time'] = ['Time has wrong format. Use one of these formats instead: hh:mm.']
    }
  }
  const mode = choiceField(raw, 'mode', errors, ['daily', 'interval', 'selective'] as const, { required: false })
  const version = intField(raw, 'version', errors, { min: 0 })
  if (Object.keys(errors).length) throw validationError(errors)
  const data: Record<string, any> = { team, enabled, version }
  if (time !== undefined) data['time'] = time
  if (mode !== undefined) data['mode'] = mode
  const me = request.auth['employee_uuid']
  const connection = await schedule_scope(request, String(data['team']))
  if (data['enabled']) {
    if (!(await accounts_in_scope(request.auth, String(data['team']))).length) throw validationError('Team chưa có tài khoản quảng cáo được cấp.')
    try {
      await _patch.automation_context(me, data['team'])
    } catch {
      return respond(503, { detail: 'Chưa xác minh được quyền chạy nền với ERP. Chưa bật lịch.' })
    }
  }
  return atomic(async () => {
    const db = currentDb()
    // Serialize creation and edits for this Team.
    if (!(await db.query('SELECT uuid FROM crm_domain_campaignconnection WHERE uuid = $1 FOR UPDATE', [connection.uuid])).rows.length) throw new Error('CampaignConnection.DoesNotExist')
    let row = await schedule_row(connection.uuid, { forUpdate: true })
    if (data['version'] !== (row ? row.version : 0)) return respond(409, { detail: 'Lịch đã thay đổi. Tải lại trước khi lưu.' })
    const before = row ? await detail(row) : {}
    const batch = row && row.collection_id ? await get_collection(row.collection_id) : null
    const running = Boolean(batch && OPEN.includes(batch.status))
    if (running && String(row!.actor_uuid) !== me && data['enabled']) {
      return respond(409, { detail: 'Đợt theo lịch còn mở. Cần kết thúc đợt trước khi đổi người cấu hình.' })
    }
    const isNew = !row
    if (!row) {
      row = {
        connection_id: connection.uuid, enabled: false, run_at: '02:00', actor_uuid: me, next_run_at: null, last_run_at: null, state: 'disabled', version: 1,
        collection_id: null, mode: 'daily', last_success_at: null, last_fetched_at: null, error_code: '', collection_kind: 'recent',
        priority_from: null, priority_to: null, deferred_collection_id: null, _run_at_default: true,
      }
    } else if (!running) {
      row.actor_uuid = me
    }
    row.mode = Object.hasOwn(data, 'mode') ? data['mode'] : row.mode
    if (row.mode === 'daily' && !Object.hasOwn(data, 'time')) throw validationError('Cần chọn giờ chạy hằng ngày.')
    row.enabled = data['enabled']
    if (Object.hasOwn(data, 'time')) { row.run_at = data['time']; row._run_at_default = false }
    const at = PyDateTime.of(now())
    if (row.enabled) {
      if (['interval', 'selective'].includes(row.mode)) row.next_run_at = at as any
      else {
        if (row._run_at_default) throw new Error("TypeError: combine() argument 2 must be datetime.time, not str")
        row.next_run_at = next_due(row.run_at, at) as any
      }
    } else row.next_run_at = null
    row.error_code = ''
    row.state = row.enabled ? 'scheduled' : 'disabled'
    row.version = data['version'] + 1
    if (isNew) {
      const { _run_at_default: _d, ...values } = row
      void _d
      await create('CampaignSchedule', Object.fromEntries(Object.entries(values).map(([k, v]) => [k, dtParam(v as any)])))
    } else {
      await save_row(row)
    }
    // Disabling a scheduled run preserves its checkpoints and stops new work.
    if (!row.enabled && running && batch!.status === 'collecting') {
      await db.query(`UPDATE crm_domain_campaigncollection SET status = 'paused' WHERE uuid = $1 AND status = 'collecting'`, [batch!.uuid])
    }
    const after = await detail(row)
    await createAudit({
      actor_uuid: me, action: 'campaign.schedule', kind: 'campaign', object_uuid: connection.uuid,
      before: Object.fromEntries(Object.entries(before).map(([k, v]) => [k, pyStrOf(v)])),
      after: Object.fromEntries(Object.entries(after).map(([k, v]) => [k, pyStrOf(v)])),
    })
    return after
  })
}

export const ScheduleView = defineView({
  async get(request) {
    campaign_initial(request, 'ScheduleView')
    return schedule_get(request)
  },
  async post(request) {
    campaign_initial(request, 'ScheduleView')
    return schedule_post(request)
  },
}, { authenticate: campaign_authenticate })

/** Task crm_domain.run_schedules (Beat). */
export async function run_schedules(): Promise<void> {
  for (const { connection_id } of (await currentDb().query<{ connection_id: string }>('SELECT connection_id FROM crm_domain_campaignschedule WHERE enabled')).rows) {
    await enqueue('crm_domain.run_one_schedule', [String(connection_id)])
  }
}

const ITEM_MIN = (column: string) => `SELECT MIN(r.${column}) AS value FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaignreset r ON r.uuid = i.job_id WHERE i.collection_id = $1`

/** Returns false when the Team must be retried (lock busy), undefined otherwise. */
export async function run_schedule(key: string): Promise<false | undefined> {
  const { stop_closed } = await import('./current_month.js')
  // Same lock order as configuration; skip a Team already handled by another tick.
  return atomic(async () => {
    const db = currentDb()
    await get_or_create('WriteLock', { id: 1 })
    if (!(await db.query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE SKIP LOCKED')).rows.length) {
      return false // Retry this Team without blocking a worker on the lock.
    }
    // Month cleanup takes the same global lock. Run it only after the
    // non-blocking acquisition above, otherwise cleanup defeats skip_locked.
    await stop_closed()
    const connection = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1 FOR UPDATE SKIP LOCKED', [String(key)])).rows[0]
    if (!connection) return false
    const row = await schedule_row(String(key), { forUpdate: true })
    if (!row || !row.enabled) return undefined
    const at = PyDateTime.of(now())
    let batch = row.collection_id ? await get_collection(row.collection_id) : null
    // A manual publication of this same scheduled batch also counts as success.
    if (batch && batch.status === 'complete') {
      const published = (await db.query<{ value: string | null }>(ITEM_MIN('finished_at'), [batch.uuid])).rows[0].value
      if (published && (!row.last_success_at || dtCmp(published, row.last_success_at) > 0)) {
        row.last_success_at = published
        row.last_fetched_at = (await db.query<{ value: string | null }>(ITEM_MIN('fetched_at'), [batch.uuid])).rows[0].value
        row.state = 'complete'; row.error_code = ''
        await save_row(row, ['last_success_at', 'last_fetched_at', 'state', 'error_code'])
      }
    }
    const running = Boolean(batch && OPEN.includes(batch.status))
    if (row.mode === 'daily' && !running && (!row.next_run_at || dtCmp(row.next_run_at, at) > 0)) {
      if (batch && row.state !== batch.status) {
        row.state = batch.status; await save_row(row, ['state'])
      }
      return undefined
    }
    try {
      const { team_automation } = await import('./automation_context.js')
      const ctx = await team_automation(row.actor_uuid, connection.team_uuid, 6, (actor, team) => _patch.automation_context(actor, team))
      if (String(ctx['employee_uuid']) !== String(row.actor_uuid)) {
        // ADR-0108: the person who set the schedule lost CEO/Leader rights; another one still holds them.
        await createAudit({
          actor_uuid: ctx['employee_uuid'], action: 'campaign.schedule_actor_replaced', kind: 'campaign', object_uuid: connection.uuid,
          before: { actor_uuid: String(row.actor_uuid) }, after: { actor_uuid: String(ctx['employee_uuid']) },
        })
        row.actor_uuid = ctx['employee_uuid']
        await save_row(row, ['actor_uuid'])
      }
      if (row.mode === 'selective') {
        const { tick } = await import('./selective_sync.js' as string)
        if (await tick(row, ctx, at)) return undefined
      }
      if (running) {
        row.state = batch!.status
        if (batch!.status === 'ready') {
          const result = await _patch.collection_action_post({ auth: ctx, data: { action: 'publish' } }, batch!.uuid)
          if ((result?.status ?? 200) !== 200) throw new Error('Publication delayed')
          row.state = 'complete'
          row.last_success_at = at as any
          row.last_fetched_at = (await db.query<{ value: string | null }>(ITEM_MIN('fetched_at'), [batch!.uuid])).rows[0].value
          row.error_code = ''
          if (row.mode === 'interval' && row.collection_kind === 'recent') {
            if (!row.next_run_at || dtCmp(row.next_run_at, at) <= 0) row.next_run_at = at.plusSeconds(30 * 60) as any
          }
        }
        // Paused/blocked runs require an explicit resume, never undo a user's pause.
      } else {
        if ((await db.query('SELECT 1 FROM crm_domain_campaigncollection WHERE connection_id = $1 AND status = ANY($2::text[]) LIMIT 1', [connection.uuid, OPEN])).rows.length) {
          row.state = 'waiting'
        } else {
          // Interval mode prioritizes recent data, then fills coverage holes.
          const today = at.inZone(LOCAL_OFFSET, LOCAL).date()
          let priority: [string, string] | null = null
          if (row.priority_from && row.priority_to) {
            priority = await _patch.missing_window(ctx, connection, today, { first: row.priority_from, last: row.priority_to })
            if (!priority) {
              row.priority_from = row.priority_to = null
              await save_row(row, ['priority_from', 'priority_to'])
            }
          }
          if (!priority && row.deferred_collection_id) {
            const deferred = await get_collection(row.deferred_collection_id, { forUpdate: true })
            const allowed = new Set((await accounts_in_scope(ctx, String(connection.team_uuid))).map(a => String(a.uuid)))
            const listed = (await db.query<{ account_id: string }>('SELECT account_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1', [deferred.uuid])).rows
            if (deferred.status !== 'deferred' || deferred.revision !== connection.revision
              || deferred.source_revision !== connection.source_revision
              || deferred.actor_uuid !== row.actor_uuid
              || listed.some(r => !allowed.has(String(r.account_id)))) {
              throw new Error('Deferred source changed; operator review required')
            }
            await db.query(`UPDATE crm_domain_campaignreset SET status = 'ready' WHERE status = 'held' AND uuid IN (SELECT job_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1 AND job_id IS NOT NULL)`, [deferred.uuid])
            await db.query(`UPDATE crm_domain_campaigncollection SET status = 'collecting' WHERE uuid = $1`, [deferred.uuid])
            row.collection_id = deferred.uuid; row.deferred_collection_id = null
            row.collection_kind = 'recent'; row.state = 'collecting'
            await save_row(row, ['collection_id', 'deferred_collection_id', 'collection_kind', 'state'])
            await createAudit({ actor_uuid: row.actor_uuid, action: 'campaign.priority_resume', kind: 'campaign', object_uuid: deferred.uuid, reason: 'Resume preserved collection after priority backfill.' })
            return undefined
          }
          let start: string, end: string, kind: string
          if (row.mode === 'interval') {
            if (priority) {
              ;[start, end] = priority
              kind = 'priority'
            } else if (!row.next_run_at || dtCmp(row.next_run_at, at) <= 0) {
              const first = today.slice(0, 8) + '01', yesterday = addDays(today, -1)
              start = first > yesterday ? first : yesterday; end = today; kind = 'recent'
            } else {
              const missing = await _patch.missing_window(ctx, connection, today)
              if (!missing) return undefined
              ;[start, end] = missing
              kind = 'backfill'
            }
          } else {
            end = addDays(today, -1)
            start = today.slice(0, 8) + '01'; kind = 'daily'
            if (end < start) {
              row.next_run_at = next_due(row.run_at, at) as any; await save_row(row, ['next_run_at']); return undefined
            }
          }
          const result = await _patch.collections_post({ auth: ctx, data: { team: String(connection.team_uuid), from: start, to: end, refresh: true } })
          if (result.status !== 202) {
            row.state = [409, 429].includes(result.status) ? 'waiting' : 'error'
            row.error_code = [409, 429].includes(result.status) ? 'collection_busy' : 'collection_failed'
            await save_row(row, ['state', 'error_code'])
            return undefined
          }
          row.collection_id = (result.body as any)['uuid']
          row.collection_kind = kind
          row.last_run_at = at as any
          if (row.mode === 'daily') row.next_run_at = next_due(row.run_at, at) as any
          else if (kind === 'recent') row.next_run_at = at.plusSeconds(30 * 60) as any
          row.error_code = ''
          row.state = 'collecting'
        }
      }
    } catch {
      row.state = 'error'
      row.error_code = 'authorization_or_connection'
    }
    void batch
    batch = null
    await save_row(row, ['state', 'collection_id', 'collection_kind', 'last_run_at', 'next_run_at', 'last_success_at', 'last_fetched_at', 'error_code'])
    return undefined
  })
}

/** Oldest contiguous missing days, bounded to current month and 7 days. */
export async function missing_window(ctx: any, connection: CampaignConnection, today: string, { first = null, last = null }: { first?: string | null; last?: string | null } = {}): Promise<[string, string] | null> {
  const monthStart = today.slice(0, 8) + '01'
  const f = (first || monthStart) > monthStart ? (first || monthStart) : monthStart
  const lastRaw = last || addDays(today, -2)
  const l = lastRaw < today ? lastRaw : today
  const accounts = new Set((await accounts_in_scope(ctx, String(connection.team_uuid))).map(a => String(a.uuid)))
  if (!accounts.size) return null
  const covered = new Map<string, Set<string>>()
  for (const r of (await currentDb().query<{ account_id: string; date: string }>(
    'SELECT account_id, date FROM crm_domain_campaigncoverage WHERE account_id = ANY($1::uuid[]) AND date BETWEEN $2 AND $3', [[...accounts], f, l])).rows) {
    const day = String(r.date)
    if (!covered.has(day)) covered.set(day, new Set())
    covered.get(day)!.add(String(r.account_id))
  }
  let start: string | null = null
  let day = f
  const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every(x => b.has(x))
  while (day <= l) {
    const missing = !same(covered.get(day) ?? new Set(), accounts)
    if (start === null && missing) start = day
    if (start !== null && (!missing || daysBetween(start, day) === 7)) return [start, addDays(day, -1)]
    day = addDays(day, 1)
  }
  return start ? [start, l] : null
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000)
}

/** Operator-only: park an explicitly paused, quiescent run without discarding payloads. (@transaction.atomic) */
export async function defer_for_priority(key: string, ctx: any): Promise<void> {
  return atomic(async () => {
    const db = currentDb()
    if (!(await db.query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')).rows.length) throw new Error('WriteLock.DoesNotExist: WriteLock matching query does not exist.')
    const connection = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1 FOR UPDATE', [String(key)])).rows[0]
    if (!connection) throw new Error('CampaignConnection.DoesNotExist: CampaignConnection matching query does not exist.')
    await allowed_team(ctx, String(connection.team_uuid))
    const row = await schedule_row(String(key), { forUpdate: true })
    if (!row) throw new Error('CampaignSchedule.DoesNotExist: CampaignSchedule matching query does not exist.')
    if (String(row.actor_uuid) !== ctx['employee_uuid'] || row.deferred_collection_id
      || !row.enabled || !row.priority_from || !row.priority_to || !row.collection_id) {
      throw validationError('Schedule cannot defer this run.')
    }
    const { require_current } = await import('./current_month.js')
    require_current(row.priority_from, row.priority_to)
    const batch = await get_collection(row.collection_id, { forUpdate: true })
    require_current(batch.date_from, batch.date_to)
    if (batch.status !== 'paused' || (batch.lease_until && dtCmp(batch.lease_until, now()) > 0)
      || (await db.query(`SELECT 1 FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaignreset r ON r.uuid = i.job_id
          WHERE i.collection_id = $1 AND r.status IN ('queued', 'running') LIMIT 1`, [batch.uuid])).rows.length) {
      throw validationError('Wait for the paused worker to finish its current request.')
    }
    await db.query(`UPDATE crm_domain_campaignreset SET status = 'held' WHERE status = 'ready' AND uuid IN (SELECT job_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1 AND job_id IS NOT NULL)`, [batch.uuid])
    await db.query(`UPDATE crm_domain_campaigncollection SET status = 'deferred' WHERE uuid = $1`, [batch.uuid])
    row.deferred_collection_id = batch.uuid; row.collection_id = null; row.state = 'scheduled'
    await save_row(row, ['deferred_collection_id', 'collection_id', 'state'])
    await createAudit({ actor_uuid: row.actor_uuid, action: 'campaign.priority_defer', kind: 'campaign', object_uuid: batch.uuid, reason: 'Operator prioritized a current-month window; preserve the paused payloads.' })
  })
}

async function schedule_run_post(request: Ctx): Promise<unknown> {
  const { stop_closed } = await import('./current_month.js')
  await stop_closed()
  const data = request.data as Record<string, any>
  const keys = Object.keys(data)
  if (!(keys.length === 1 && keys[0] === 'team')) throw validationError('Chỉ nhận Team.')
  const connection = await schedule_scope(request, data['team'])
  return atomic(async () => {
    const db = currentDb()
    await get_or_create('WriteLock', { id: 1 })
    await db.query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
    await db.query('SELECT uuid FROM crm_domain_campaignconnection WHERE uuid = $1 FOR UPDATE', [connection.uuid])
    const row = await schedule_row(connection.uuid, { forUpdate: true, mode: 'selective' })
    if (!row) throw validationError('Chưa cấu hình lịch chọn lọc.')
    if (!row.enabled) throw validationError('Lịch chọn lọc đang tắt. Bật lịch hoặc lấy đầy đủ kỳ đã chọn.')
    if ((await db.query('SELECT 1 FROM crm_domain_campaigncollection WHERE connection_id = $1 AND status = ANY($2::text[]) LIMIT 1', [connection.uuid, OPEN])).rows.length) {
      return respond(409, { detail: 'Đợt hiện tại còn mở. Tiếp tục hoặc kết thúc trước khi lấy lượt mới.' })
    }
    let ctx: any
    try {
      ctx = await _patch.automation_context(row.actor_uuid, connection.team_uuid)
    } catch {
      return respond(503, { detail: 'Chưa xác minh được quyền chạy nền. Chưa tạo lượt mới.' })
    }
    const { build_batch } = await import('./selective_sync.js' as string)
    row.next_run_at = now() as any
    const batch = await build_batch(row, ctx, now())
    await createAudit({ actor_uuid: request.auth['employee_uuid'], action: 'campaign.selective_request', kind: 'campaign', object_uuid: connection.uuid })
    return respond(202, batch ? await info(batch) : await detail(row))
  })
}

export const ScheduleRunView = defineView({
  async get(request) {
    campaign_initial(request, 'ScheduleRunView')
    return schedule_get(request)
  },
  async post(request) {
    campaign_initial(request, 'ScheduleRunView')
    return schedule_run_post(request)
  },
}, { authenticate: campaign_authenticate })

/** Task crm_domain.run_one_schedule (bound, max_retries=12). `retries` is Celery's request.retries. */
export async function run_one_schedule(connection_id: string, { retries = 0 }: { retries?: number } = {}): Promise<void> {
  if ((await _patch.run_schedule(connection_id)) === false) {
    await task_retry('crm_domain.run_one_schedule', [connection_id], { retries, max_retries: 12, countdown: Math.min(2 + retries, 10) })
  }
}

/** Task crm_domain.publish_scheduled_collection (bound, max_retries=12). */
export async function publish_scheduled_collection(connection_id: string, collection_id: string, { retries = 0 }: { retries?: number } = {}): Promise<void> {
  const exists = (await currentDb().query(`SELECT 1 FROM crm_domain_campaignschedule WHERE connection_id::text = $1 AND collection_id::text = $2 AND enabled AND mode = 'selective' LIMIT 1`,
    [String(connection_id), String(collection_id)])).rows.length > 0
  if (exists) {
    if ((await _patch.run_schedule(connection_id)) === false) {
      await task_retry('crm_domain.publish_scheduled_collection', [connection_id, collection_id], { retries, max_retries: 12, countdown: Math.min(2 + retries, 10) })
    }
  }
}
