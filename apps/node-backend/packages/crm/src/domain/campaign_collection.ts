// crm_domain/campaign_collection.py — durable, bounded Insights collection. Never stores user sessions or Meta secrets.
//
// Views: CollectionsView (campaigns/collections/), CollectionActionView (campaigns/collections/<uuid>/action/).
// Tasks: dispatch_collections (Beat), advance_collection (one account per delivery).
// The view bodies are plain functions (collections_post, collection_action_post) because campaign_schedule calls
// `CollectionsView().post(SimpleNamespace(auth=ctx, data=...))` directly, without the CampaignView checks.
// Celery `transaction.on_commit(...)` in advance_collection runs outside any transaction in a worker, i.e. at once.
import { randomUUID } from 'node:crypto'
import { type Ctx, ApiError, Out, atomic, currentDb, defineView, enqueue, notFound, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { PyDateTime, dtCmp, dtParam } from '../../../core/src/extra/crm-campaigns-b-py.js'
import { monotonic, pyIsoUtc, pyTruthy, zoneDate, writeLock } from '../../../core/src/extra/crm-facebook-helpers.js'
import { sessionBridge } from '../platform/identity.js'
import { require_current, stop_closed } from './current_month.js'
import { MESSAGES, MetaClient, MetaError } from './facebook_client.js'
import { account_source, team_cooldown, verify_sources } from './facebook_tokens.js'
import { create, get_or_create, save } from './models.js'
import type { CampaignAccount, CampaignCollection, CampaignCollectionItem, CampaignConnection, CampaignReset } from './models.js'

export const OPEN = ['collecting', 'ready', 'blocked', 'paused']
export const FATAL = new Set(['token', 'permission', 'revision', 'not_configured', 'invalid_data'])
export const SCHEDULED_KINDS = new Set(['slot', 'full', 'daily_audit', 'history_audit'])

/** A CampaignCollection row with `connection` preloaded (select_related('connection')). */
export type Batch = CampaignCollection & { connection?: CampaignConnection }
/** A CampaignCollectionItem with `job` (CampaignReset or null) and optionally `account` attached. */
export type Item = CampaignCollectionItem & { job: CampaignReset | null; account?: CampaignAccount & { connection?: CampaignConnection } }

// ---- crm_domain.campaigns (imported lazily: ported by another module) ----
const campaigns = () => import('./campaigns.js')
export async function allowed_team(ctx: any, value: unknown): Promise<string> { return (await campaigns()).allowed_team(ctx, value) }
export async function accounts_in_scope(ctx: any, team: string): Promise<(CampaignAccount & { connection?: CampaignConnection })[]> {
  return Array.from(await (await campaigns()).accounts_in_scope(ctx, team))
}
async function period(data: any): Promise<[string, string]> {
  const r = await (await campaigns()).period(data)
  return [String(r[0]), String(r[1])]
}

/**
 * Module attributes the Python tests patch (`patch('crm_domain.campaign_collection.dispatch')`, `.collect_campaigns`,
 * `.MetaClient`). Internal calls go through this object so tests can replace them.
 */
export const _patch = {
  dispatch: (uuid: unknown): Promise<void> => dispatch(uuid),
  collect_campaigns: async (uuid: string): Promise<unknown> => (await campaigns()).collect_campaigns(uuid),
  MetaClient: MetaClient as any,
}

const RESET_COLUMNS = 'uuid, revision, actor_uuid, date_from, date_to, created_at, fetched_at, finished_at, status, error_code, currency, timezone, account_id, source_revision, retry_at, insights_only, lead_query'

/** batch.items.select_related('job'[, 'account']).defer('job__payload', 'job__resolved'), ordered by pk. */
export async function items_of(collection_id: string, { account = false, fullJob = false } = {}): Promise<Item[]> {
  const db = currentDb()
  const items = (await db.query<CampaignCollectionItem>('SELECT * FROM crm_domain_campaigncollectionitem WHERE collection_id = $1 ORDER BY id', [collection_id])).rows
  const jobIds = [...new Set(items.map(i => i.job_id).filter(Boolean))] as string[]
  const jobs = new Map<string, CampaignReset>()
  if (jobIds.length) {
    for (const j of (await db.query<CampaignReset>(`SELECT ${fullJob ? '*' : RESET_COLUMNS} FROM crm_domain_campaignreset WHERE uuid = ANY($1::uuid[])`, [jobIds])).rows) jobs.set(j.uuid, j)
  }
  const accounts = new Map<string, CampaignAccount>()
  if (account && items.length) {
    for (const a of (await db.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE uuid = ANY($1::uuid[])', [[...new Set(items.map(i => i.account_id))]])).rows) accounts.set(a.uuid, a)
  }
  return items.map(i => ({ ...i, job: i.job_id ? jobs.get(i.job_id) ?? null : null, ...(account ? { account: accounts.get(i.account_id) } : {}) }))
}

async function get_connection(uuid: string, { forUpdate = false } = {}): Promise<CampaignConnection> {
  const row = (await currentDb().query<CampaignConnection>(`SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1${forUpdate ? ' FOR UPDATE' : ''}`, [uuid])).rows[0]
  if (!row) throw new Error('CampaignConnection.DoesNotExist: CampaignConnection matching query does not exist.')
  return row
}

async function get_collection(uuid: string, { forUpdate = false } = {}): Promise<Batch> {
  const row = (await currentDb().query<Batch>(`SELECT * FROM crm_domain_campaigncollection WHERE uuid = $1${forUpdate ? ' FOR UPDATE' : ''}`, [uuid])).rows[0]
  if (!row) throw new Error('CampaignCollection.DoesNotExist: CampaignCollection matching query does not exist.')
  return row
}

/** obj.save(update_fields=[...]): only these columns (auto_now fields are not added unless listed). */
async function save_fields(table: string, pk: string, obj: Record<string, any>, fields: string[], json: string[] = []): Promise<void> {
  const values = fields.map(f => (json.includes(f) && obj[f] !== null && obj[f] !== undefined ? JSON.stringify(obj[f]) : dtParam(obj[f])))
  await currentDb().query(`UPDATE ${table} SET ${fields.map((f, i) => `"${f}" = $${i + 1}`).join(', ')} WHERE "${pk}" = $${fields.length + 1}`, [...values, obj[pk]])
}

/** batch.save(): every column, updated_at refreshed (auto_now). */
async function save_batch(batch: Batch): Promise<void> {
  const { connection: _c, ...row } = batch
  void _c
  for (const k of ['retry_at', 'lease_until', 'created_at', 'updated_at'] as const) if ((row as any)[k] instanceof PyDateTime) (row as any)[k] = ((row as any)[k] as PyDateTime).toDate()
  await save('CampaignCollection', row)
  batch.updated_at = row.updated_at
}

const ts = (v: unknown) => (v === null || v === undefined ? null : PyDateTime.of(v as any))

export function isolated_failure(batch: Batch, item: Item): boolean {
  if (!batch.selective || !SCHEDULED_KINDS.has(batch.telemetry?.['kind'])) return false
  const job = item.job
  return Boolean(job && job.status === 'failed' && (
    job.error_code === 'invalid_data' ||
    (['network', 'timeout'].includes(job.error_code) && item.attempts >= 3)
  ))
}

export async function info(batch: Batch, actor: string | null = null): Promise<Record<string, any>> {
  const items = await items_of(batch.uuid)
  const result: Record<string, any> = {
    uuid: String(batch.uuid), status: batch.status, from: String(batch.date_from), to: String(batch.date_to),
    selective: batch.selective, telemetry: batch.telemetry, expected: items.length,
    fetched: items.filter(i => i.job !== null && ['ready', 'complete'].includes(i.job.status)).length,
    published: items.filter(i => i.job !== null && i.job.status === 'complete').length,
    retry_at: ts(batch.retry_at), updated_at: ts(batch.updated_at), error_code: batch.error_code,
    error: Object.hasOwn(MESSAGES, batch.error_code) ? MESSAGES[batch.error_code] : '',
    can_publish: actor === null || String(batch.actor_uuid) === actor,
    can_cancel: actor === null || String(batch.actor_uuid) === actor,
  }
  if (batch.status === 'partial') {
    result['failed'] = items.filter(i => i.job !== null && i.job.status === 'failed').length
    result['error'] = `${result['failed']} tài khoản chưa cập nhật. Lịch sẽ thử lại.`
  }
  const telemetry = batch.telemetry ?? {}
  if (telemetry['kind'] === 'employee_day') {
    const conn = await get_connection(batch.connection_id)
    let configured = new Set((await currentDb().query<{ uuid: string }>('SELECT uuid FROM crm_domain_campaignaccount WHERE connection_id = $1 AND available', [conn.uuid])).rows.map(r => String(r.uuid)))
    const known_only = Object.hasOwn(telemetry, 'known_only') ? telemetry['known_only'] : false
    if (pyTruthy(known_only)) {
      const { known_account_ids } = await import('./employee_cpqc.js')
      const known = new Set(Array.from(await known_account_ids(conn.team_uuid, telemetry['employee']) as Iterable<unknown>).map(String))
      configured = new Set([...configured].filter(v => known.has(v)))
    }
    const scope = new Set((telemetry['scope_accounts'] ?? []) as string[])
    const scope_changed = conn.revision !== batch.revision || conn.source_revision !== batch.source_revision
      || configured.size !== scope.size || [...configured].some(v => !scope.has(v))
    const checked = items.filter(i => i.job !== null && i.job.status === 'complete' &&
      (i.evidence?.['difference'] === '0' || pyTruthy(i.evidence?.['reused']))).length
    let reconciled: unknown = false
    if (items.length && checked === items.length && !scope_changed && batch.status === 'complete') {
      reconciled = pyTruthy(known_only) ? known_only : (telemetry['money_check'] ?? {})['status'] === 'matched'
    }
    Object.assign(result, {
      known_only, scope_changed, checked, remaining: Math.max(0, items.length - checked),
      failed: items.filter(i => Boolean(i.job && i.job.status === 'failed')).length, reconciled,
    })
  }
  return result
}

export async function scoped(request: { auth?: any }, uuid: string, { cancel = false, owner_only = false } = {}): Promise<Batch> {
  const batch = (await currentDb().query<Batch>('SELECT * FROM crm_domain_campaigncollection WHERE uuid = $1', [uuid])).rows[0]
  if (!batch) throw notFound()
  batch.connection = await get_connection(batch.connection_id)
  const team = await allowed_team(request.auth, String(batch.connection.team_uuid))
  // Managers may inspect/pause/resume within their current ERP Team scope.
  // Publication and cancellation remain owner-only.
  if (String(batch.actor_uuid) !== request.auth['employee_uuid'] && (owner_only || !['ceo', 'leader'].includes(request.auth['role']))) {
    throw permissionDenied()
  }
  const allowed = new Set((await accounts_in_scope(request.auth, team)).map(a => String(a.uuid)))
  if (!(cancel && ['ceo', 'leader'].includes(request.auth['role']))) {
    const ids = (await currentDb().query<{ account_id: string }>('SELECT account_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1', [batch.uuid])).rows
    if (ids.some(r => !allowed.has(String(r.account_id)))) throw permissionDenied()
  }
  return batch
}

export async function dispatch(uuid: unknown): Promise<void> {
  try {
    await enqueue('crm_domain.advance_collection', [String(uuid)])
  } catch {
    // Database is the durable outbox; Beat will retry dispatch, without secrets in errors.
    await currentDb().query(`UPDATE crm_domain_campaigncollection SET error_code = 'queue' WHERE uuid = $1 AND status = 'collecting'`, [String(uuid)])
  }
}

/** CampaignView.initial (crm_domain.campaigns): role check and JSON object body. */
export function campaign_initial(request: Ctx, view_name = ''): void {
  const published_read = ['GET', 'HEAD'].includes(request.method) && pyTruthy(request.auth?.['team_read_access'])
    && ['CampaignReportView', 'CostDetailsView'].includes(view_name)
  if (!['ceo', 'leader', 'ads'].includes(request.auth['role']) && !published_read) {
    throw permissionDenied('Vai trò này không có quyền truy cập campaign Facebook.')
  }
  if (request.method === 'POST' && (typeof request.data !== 'object' || request.data === null || Array.isArray(request.data))) {
    throw validationError('Yêu cầu phải là một JSON object.')
  }
}

/** CampaignView.finalize_response: every response (errors included) is `Cache-Control: private, no-store`. */
export async function campaign_authenticate(request: Ctx): Promise<void> {
  request.responseHeaders['cache-control'] = 'private, no-store'
  await sessionBridge(request)
}

const isPermissionDenied = (e: unknown) => e instanceof ApiError && e.status === 403 && e.code === 'permission_denied'

export async function collections_get(request: { auth?: any; query: Record<string, string> }): Promise<unknown> {
  const team = await allowed_team(request.auth, request.query['team'] ?? null)
  const [start, end] = await period(request.query)
  const manager = ['ceo', 'leader'].includes(request.auth['role'])
  const db = currentDb()
  const own = manager ? 'c.team_uuid = $1' : 'c.team_uuid = $1 AND b.actor_uuid = $2'
  const params: unknown[] = manager ? [team] : [team, request.auth['employee_uuid']]
  const base = `SELECT b.* FROM crm_domain_campaigncollection b JOIN crm_domain_campaignconnection c ON c.uuid = b.connection_id WHERE ${own}`
  const n = params.length
  // A Team has one open collection. Keep it visible when the report is
  // showing a broader period, without exposing another actor's progress.
  const batch = (await db.query<Batch>(`${base} AND b.status = ANY($${n + 1}::text[]) AND NOT (b.status = 'paused') ORDER BY b.uuid LIMIT 1`, [...params, OPEN])).rows[0]
    ?? (await db.query<Batch>(`${base} AND b.status = 'paused' ORDER BY b.created_at DESC LIMIT 1`, params)).rows[0]
    ?? (await db.query<Batch>(`${base} AND b.date_from = $${n + 1} AND b.date_to = $${n + 2} ORDER BY b.created_at DESC LIMIT 1`, [...params, start, end])).rows[0]
  let busy_elsewhere = !manager && (await db.query(`SELECT 1 FROM crm_domain_campaigncollection b JOIN crm_domain_campaignconnection c ON c.uuid = b.connection_id
    WHERE c.team_uuid = $1 AND b.status = ANY($2::text[]) AND NOT (b.actor_uuid = $3) LIMIT 1`, [team, OPEN, request.auth['employee_uuid']])).rows.length > 0
  let shown = null
  if (batch) {
    try {
      shown = await info(await scoped(request, batch.uuid), request.auth['employee_uuid'])
    } catch (e) {
      if (!isPermissionDenied(e)) throw e
      // Prod 28/11/2026: a batch listing accounts no longer read (or outside the viewer's scope) made the
      // whole Quảng cáo page show "Bạn không được cấp quyền". Show nothing from it instead; an open one
      // still blocks a new run, so say the source is busy. Actions on it stay refused by scoped().
      busy_elsewhere = busy_elsewhere || OPEN.includes(batch.status)
    }
  }
  return { collection: shown, busy_elsewhere }
}

/** CollectionsView.post; returns Response-like Out (status 202/409/429). */
export async function collections_post(request: { auth?: any; data: any }): Promise<Out> {
  const data = request.data ?? {}
  const refresh = Object.hasOwn(data, 'refresh') ? data['refresh'] : false
  if (Object.keys(data).some(k => !['team', 'from', 'to', 'refresh'].includes(k)) || typeof refresh !== 'boolean') {
    throw validationError('Trường yêu cầu không hợp lệ.')
  }
  const me = request.auth['employee_uuid']
  const team = await allowed_team(request.auth, Object.hasOwn(data, 'team') ? data['team'] : null)
  const [start, end] = await period(data)
  require_current(start, end)
  let batch!: Batch
  const early = await atomic(async () => {
    const db = currentDb()
    const connection = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE team_uuid = $1 ORDER BY uuid LIMIT 1 FOR UPDATE', [team])).rows[0]
    if (!connection) throw validationError('Team chưa có nguồn được cấp.')
    const existing = (await db.query<Batch>('SELECT * FROM crm_domain_campaigncollection WHERE connection_id = $1 AND status = ANY($2::text[]) ORDER BY uuid LIMIT 1', [connection.uuid, OPEN])).rows[0]
    if (existing) {
      if (String(existing.actor_uuid) === me && existing.date_from === start && existing.date_to === end) {
        return respond(202, await info(await scoped(request, existing.uuid), me))
      }
      return respond(409, { detail: 'Nguồn đang có đợt khác. Người tạo đợt có thể tạm dừng trong Thống kê.', code: 'collection_busy' })
    }
    const accounts = await accounts_in_scope(request.auth, team)
    if (!accounts.length) throw validationError('Chưa có tài khoản được cấp trong phạm vi này.')
    const at = PyDateTime.of(now())
    if ((await db.query('SELECT 1 FROM crm_domain_campaigncollection WHERE connection_id = $1 AND created_at > $2 LIMIT 1', [connection.uuid, at.plusSeconds(-60).toDate()])).rows.length) {
      return respond(429, { detail: 'Chờ 60 giây giữa hai đợt.' })
    }
    const ends = new Map<string, string>()
    for (const a of accounts) {
      const local = zoneDate(now(), a.timezone)
      ends.set(a.uuid, end < local ? end : local)
    }
    if ([...ends.values()].some(day => day < start)) throw validationError('Kỳ nằm trong tương lai theo múi giờ tài khoản.')
    require_current(start, end)
    batch = await create('CampaignCollection', {
      connection_id: connection.uuid, actor_uuid: me, revision: connection.revision,
      source_revision: connection.source_revision, date_from: start, date_to: end,
    })
    for (const account of accounts) {
      let old: CampaignReset | null = null
      if (!refresh) {
        const [, source_revision] = await account_source(account)
        old = (await db.query<CampaignReset>(`SELECT uuid FROM crm_domain_campaignreset WHERE account_id = $1 AND actor_uuid = $2 AND revision = $3
          AND source_revision = $4 AND date_from = $5 AND date_to = $6 AND status = 'complete' ORDER BY finished_at DESC LIMIT 1`,
          [account.uuid, batch.actor_uuid, batch.revision, source_revision, start, ends.get(account.uuid)])).rows[0] ?? null
      }
      await create('CampaignCollectionItem', { collection_id: batch.uuid, account_id: account.uuid, date_to: ends.get(account.uuid), job_id: old ? old.uuid : null })
    }
    return null
  })
  if (early) return early
  await _patch.dispatch(batch.uuid)
  return respond(202, await info(batch, me))
}

export const CollectionsView = defineView({
  async get(request) {
    campaign_initial(request, 'CollectionsView')
    return collections_get(request)
  },
  async post(request) {
    campaign_initial(request, 'CollectionsView')
    return collections_post(request)
  },
}, { authenticate: campaign_authenticate })

/** CollectionActionView.post; returns Out (200/409/429). */
export async function collection_action_post(request: { auth?: any; data: any }, uuid: string): Promise<Out> {
  const data = request.data ?? {}
  const action = data['action']
  const keys = Object.keys(data)
  if (!(keys.length === 1 && keys[0] === 'action') || !['pause', 'resume', 'cancel', 'publish'].includes(action)) {
    throw validationError('Thao tác không hợp lệ.')
  }
  const me = request.auth['employee_uuid']
  const checked = await scoped(request, String(uuid), { cancel: action === 'cancel', owner_only: !['pause', 'resume'].includes(action) })
  if (['resume', 'publish'].includes(action) && checked.status !== 'complete') require_current(checked.date_from, checked.date_to)
  if (action === 'publish' && checked.selective) {
    return respond(409, { detail: 'Lượt chọn lọc được tự đối chiếu và công bố bởi lịch chạy nền.' })
  }
  if (action === 'publish') {
    if (checked.status === 'complete') return respond(200, await info(checked, me))
    if (checked.status !== 'ready') return respond(409, { detail: 'Chưa lấy đủ nguồn. Không công bố tổng thiếu.' })
    const retry = await team_cooldown(checked.connection!)
    if (retry) return respond(429, { detail: MESSAGES['rate_limit'], code: 'rate_limit', retry_at: PyDateTime.of(retry) })
    try {
      await verify_sources(await batch_sources(checked), _patch.MetaClient, 150)
    } catch (exc) {
      if (!(exc instanceof MetaError)) throw exc
      if (exc.code === 'rate_limit') {
        const job = (await items_of(checked.uuid, { fullJob: true })).find(i => i.job && i.job.status === 'ready')
        if (job) await (await campaigns()).record_cooldown(job.job!, exc)
      }
      await currentDb().query('UPDATE crm_domain_campaigncollection SET error_code = $2, status = $3, retry_at = $4 WHERE uuid = $1',
        [checked.uuid, exc.code, FATAL.has(exc.code) ? 'blocked' : 'ready', PyDateTime.of(now()).plusSeconds(Math.max(60, exc.retry_after)).toDate()])
      return respond(409, { detail: String(exc.message), code: exc.code })
    }
  }
  let batch!: Batch
  const early = await atomic(async () => {
    const db = currentDb()
    // Consistent order with publication and connection replacement.
    await get_or_create('WriteLock', { id: 1 })
    if (!(await db.query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')).rows.length) throw new Error('WriteLock.DoesNotExist')
    const connection = await get_connection(checked.connection_id, { forUpdate: true })
    batch = await get_collection(String(uuid), { forUpdate: true })
    if (['resume', 'publish'].includes(action) && batch.status !== 'complete') require_current(batch.date_from, batch.date_to)
    if (action === 'cancel') {
      batch.status = 'cancelled'
      await db.query(`UPDATE crm_domain_campaignreset SET status = 'failed', error_code = 'internal', payload = '{}'::jsonb, finished_at = $2
        WHERE status IN ('queued', 'running', 'ready') AND uuid IN (SELECT job_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1 AND job_id IS NOT NULL)`,
      [batch.uuid, now()])
    } else if (action === 'pause' && ['collecting', 'waiting'].includes(batch.status)) {
      batch.status = 'paused'
    }
    if (action === 'pause') {
      delete batch.telemetry['resume_after_employee_reload']
      delete batch.telemetry['resume_status_after_employee_reload']
    }
    if (action === 'resume' && ['blocked', 'paused'].includes(batch.status)) {
      if ((await db.query(`SELECT 1 FROM crm_domain_campaigncollection WHERE connection_id = $1 AND status IN ('collecting', 'ready', 'blocked') AND NOT (uuid = $2) LIMIT 1`, [connection.uuid, batch.uuid])).rows.length) {
        return respond(409, { detail: 'Đang lấy dữ liệu lượt khác. Chờ lượt đó xong rồi tiếp tục.', code: 'collection_busy' })
      }
      if (connection.revision !== batch.revision || connection.source_revision !== batch.source_revision) {
        return respond(409, { detail: MESSAGES['revision'] })
      }
      const held = `SELECT r.uuid FROM crm_domain_campaignreset r WHERE r.status = 'held' AND r.uuid IN (SELECT job_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1 AND job_id IS NOT NULL)`
      if ((await db.query(`SELECT 1 FROM crm_domain_campaignreset WHERE status IN ('queued', 'running', 'ready')
          AND account_id IN (SELECT account_id FROM crm_domain_campaignreset WHERE uuid IN (${held})) LIMIT 1`, [batch.uuid])).rows.length) {
        return respond(409, { detail: 'Nguồn đang hoàn tất request hiện tại. Thử tiếp tục sau ít giây.', code: 'collection_busy' })
      }
      await db.query(`UPDATE crm_domain_campaignreset SET status = 'ready' WHERE uuid IN (${held})`, [batch.uuid])
      batch.status = 'collecting'; batch.error_code = ''; batch.retry_at = null
      await db.query('UPDATE crm_domain_campaigncollectionitem SET attempts = 0 WHERE collection_id = $1', [batch.uuid])
      await db.query(`UPDATE crm_domain_campaigncollectionitem SET job_id = NULL WHERE collection_id = $1
        AND job_id IN (SELECT uuid FROM crm_domain_campaignreset WHERE status = 'failed')`, [batch.uuid])
    } else if (action === 'publish') {
      if (batch.status === 'complete') return respond(200, await info(batch, me))
      if (batch.status !== 'ready' || connection.revision !== batch.revision || connection.source_revision !== batch.source_revision) {
        return respond(409, { detail: MESSAGES['revision'] })
      }
      const { source_references } = await import('./campaign_identity.js')
      const c = await campaigns()
      const source_refs = await source_references(await c.references(request.auth))
      for (const item of await items_of(batch.uuid, { fullJob: true })) {
        if (!item.job || !['ready', 'complete'].includes(item.job.status)) throw validationError('Nguồn đã thay đổi; chưa công bố.')
        const account = (await db.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE uuid = $1', [item.job.account_id])).rows[0]
        const response = await c.publish_ready({ ...item.job, account }, request.auth, { batch_source_revision: batch.source_revision, source_refs })
        if ((response instanceof Out ? response.status : 200) !== 200) throw validationError('Nguồn đã thay đổi; chưa công bố.')
      }
      // Every token of the batch (ADR-0124) is checked before and after the atomic batch.
      // Failure here raises so every provisional row/coverage update rolls back.
      try {
        await verify_sources(await batch_sources(batch), _patch.MetaClient, 150)
      } catch (error) {
        if (!(error instanceof MetaError)) throw error
        throw validationError({ detail: String(error.message), code: error.code })
      }
      require_current(batch.date_from, batch.date_to)
      batch.status = 'complete'; batch.error_code = ''
    }
    await save_batch(batch)
    return null
  })
  if (early) return early
  if (action === 'resume') await _patch.dispatch(batch.uuid)
  return respond(200, await info(batch, me))
}

export const CollectionActionView = defineView({
  async post(request) {
    campaign_initial(request, 'CollectionActionView')
    return collection_action_post(request, request.params['uuid'])
  },
}, { authenticate: campaign_authenticate })

/** ADR-0124: (source, revision) of every job in the batch: one token check per token, not per account. */
export async function batch_sources(batch: Batch): Promise<[string, string][]> {
  const pairs = new Map<string, [string, string]>()
  for (const item of await items_of(batch.uuid, { account: true })) {
    if (item.job) {
      const [source] = await account_source(item.account!)
      pairs.set(JSON.stringify([source, item.job.source_revision]), [source, item.job.source_revision])
    }
  }
  if (pairs.size) return [...pairs.values()]
  const connection = batch.connection ?? await get_connection(batch.connection_id)
  return [[connection.source_id, batch.source_revision]]
}

/** Task crm_domain.dispatch_collections (Beat). */
export async function dispatch_collections(): Promise<void> {
  await stop_closed()
  const at = PyDateTime.of(now())
  const db = currentDb()
  // Waiting employee requests do not hold the collection slot. Promote one
  // under the connection lock only after the active request has drained.
  const waiting = (await db.query<Batch>(`SELECT * FROM crm_domain_campaigncollection WHERE status = 'waiting' AND telemetry -> 'kind' = '"employee_day"'::jsonb ORDER BY created_at LIMIT 100`)).rows
  for (const w of waiting) {
    await atomic(async () => {
      const conn = await get_connection(w.connection_id, { forUpdate: true })
      if (!(await currentDb().query(`SELECT 1 FROM crm_domain_campaigncollection WHERE connection_id = $1 AND status IN ('collecting', 'ready', 'blocked') LIMIT 1`, [conn.uuid])).rows.length) {
        await currentDb().query(`UPDATE crm_domain_campaigncollection SET status = 'collecting' WHERE uuid = $1 AND status = 'waiting'`, [w.uuid])
      }
    })
  }
  const pausedRows = (await db.query<Batch>(`SELECT * FROM crm_domain_campaigncollection WHERE status = 'paused' AND telemetry -> 'resume_after_employee_reload' = 'true'::jsonb ORDER BY created_at LIMIT 100`)).rows
  for (const p of pausedRows) {
    await atomic(async () => {
      const q = currentDb()
      const conn = await get_connection(p.connection_id, { forUpdate: true })
      if ((await q.query(`SELECT 1 FROM crm_domain_campaigncollection WHERE connection_id = $1 AND status IN ('collecting', 'ready', 'blocked', 'waiting') LIMIT 1`, [conn.uuid])).rows.length) return
      const paused = await get_collection(p.uuid, { forUpdate: true })
      if (paused.status !== 'paused' || !pyTruthy(paused.telemetry?.['resume_after_employee_reload'])) return
      if (paused.revision !== conn.revision || paused.source_revision !== conn.source_revision) return
      await q.query(`UPDATE crm_domain_campaignreset SET status = 'ready' WHERE status = 'held' AND uuid IN (SELECT job_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1 AND job_id IS NOT NULL)`, [paused.uuid])
      const resume_status = Object.hasOwn(paused.telemetry, 'resume_status_after_employee_reload') ? paused.telemetry['resume_status_after_employee_reload'] : 'collecting'
      delete paused.telemetry['resume_status_after_employee_reload']
      paused.status = ['collecting', 'ready', 'blocked'].includes(resume_status) ? resume_status : 'collecting'
      delete paused.telemetry['resume_after_employee_reload']
      paused.updated_at = now() as any
      await save_fields('crm_domain_campaigncollection', 'uuid', paused, ['status', 'telemetry', 'updated_at'], ['telemetry'])
    })
  }
  await db.query(`UPDATE crm_domain_campaigncollection SET status = 'expired', error_code = 'timeout' WHERE status = ANY($1::text[]) AND created_at < $2`, [OPEN, at.plusSeconds(-7 * 86400).toDate()])
  const due = (await db.query<{ uuid: string }>(`SELECT uuid FROM crm_domain_campaigncollection WHERE status = 'collecting'
    AND (retry_at IS NULL OR retry_at <= $1) AND (lease_until IS NULL OR lease_until <= $1) LIMIT 100`, [at.toDate()])).rows
  for (const { uuid } of due) await _patch.dispatch(uuid)
  // A last account may set the batch ready without scheduling another step.
  // Recover its publication independently of source collection or minute slots.
  const ready = (await db.query<{ connection_id: string; collection_id: string }>(`SELECT s.connection_id, s.collection_id FROM crm_domain_campaignschedule s
    JOIN crm_domain_campaigncollection b ON b.uuid = s.collection_id WHERE s.enabled AND s.mode = 'selective' AND b.status = 'ready'`)).rows
  for (const r of ready) await enqueue('crm_domain.publish_scheduled_collection', [String(r.connection_id), String(r.collection_id)])
  const employee = (await db.query<{ uuid: string }>(`SELECT uuid FROM crm_domain_campaigncollection WHERE telemetry -> 'kind' = '"employee_day"'::jsonb AND status IN ('collecting', 'ready')`)).rows
  for (const { uuid } of employee) await enqueue('crm_domain.publish_employee_collection', [String(uuid)])
}

/** Task crm_domain.advance_collection (acks_late, soft_time_limit 650 s). */
export async function advance_collection(uuid: string): Promise<void> {
  await stop_closed()
  const at = PyDateTime.of(now()); const lease = randomUUID()
  const batch = await atomic(async () => {
    const b = (await currentDb().query<Batch>('SELECT * FROM crm_domain_campaigncollection WHERE uuid = $1 FOR UPDATE SKIP LOCKED', [uuid])).rows[0]
    if (!b || b.status !== 'collecting' || (b.lease_until && dtCmp(b.lease_until, at) > 0) || (b.retry_at && dtCmp(b.retry_at, at) > 0)) return null
    b.lease_id = lease; b.lease_until = at.plusSeconds(12 * 60).toDate() as any
    await save_batch(b)
    return b
  })
  if (!batch) return
  let continue_now = false
  try {
    continue_now = (await step(batch)) === true
  } catch {
    await currentDb().query(`UPDATE crm_domain_campaigncollection SET status = 'blocked', error_code = 'internal' WHERE uuid = $1 AND lease_id = $2 AND status = 'collecting'`, [uuid, lease])
  } finally {
    await currentDb().query('UPDATE crm_domain_campaigncollection SET lease_until = NULL, lease_id = NULL, updated_at = $3 WHERE uuid = $1 AND lease_id = $2', [uuid, lease, now()])
  }
  if (continue_now) {
    if (batch.selective) {
      // Wake publication after a complete account, instead of waiting up to
      // one Beat minute. The handler rechecks current schedule and permission.
      if (batch.telemetry?.['kind'] === 'employee_day') await enqueue('crm_domain.publish_employee_collection', [String(batch.uuid)])
      else await enqueue('crm_domain.publish_scheduled_collection', [String(batch.connection_id), String(batch.uuid)])
    }
    // Release the lease before dispatch. The next delivery rechecks pause,
    // revision, cooldown and lease; Beat remains the durable recovery path.
    await _patch.dispatch(uuid)
  }
}

export async function step(batch: Batch): Promise<boolean | undefined> {
  if (batch.telemetry?.['kind'] === 'employee_day') {
    const { automation_context } = await import('./automation_context.js')
    const { scope } = await import('./employee_cpqc.js')
    const connection = await get_connection(batch.connection_id)
    const ctx = await automation_context(batch.actor_uuid, connection.team_uuid)
    await scope(ctx, { team: String(connection.team_uuid), employee: batch.telemetry['employee'], date: String(batch.date_from) })
  }
  await (await campaigns()).expire()
  const prepared = await atomic(async (): Promise<{ done: boolean | undefined } | { item: Item; job: CampaignReset }> => {
    const db = currentDb()
    const connection = await get_connection(batch.connection_id, { forUpdate: true })
    const current = await get_collection(batch.uuid, { forUpdate: true })
    if (current.status !== 'collecting') return { done: undefined }
    const at = () => PyDateTime.of(now())
    // Pause is cooperative: let the outstanding reader request drain before
    // starting the employee/day run. Never clear another worker's lease.
    if ((await db.query(`SELECT 1 FROM crm_domain_campaigncollection WHERE connection_id = $1 AND status = 'paused' AND lease_until > $2 AND NOT (uuid = $3) LIMIT 1`,
      [connection.uuid, now(), current.uuid])).rows.length) {
      current.retry_at = at().plusSeconds(5).toDate() as any
      await save_fields('crm_domain_campaigncollection', 'uuid', current, ['retry_at'])
      return { done: undefined }
    }
    require_current(current.date_from, current.date_to)
    if (!current.selective) {
      if ((await db.query(`SELECT 1 FROM crm_domain_campaignschedule WHERE connection_id = $1 AND collection_id = $2 AND enabled AND mode = 'selective'
          AND deferred_collection_id IS NULL AND next_run_at <= $3 LIMIT 1`, [connection.uuid, current.uuid, now()])).rows.length) {
        return { done: undefined } // Quiesce the legacy run before a checkpoint-preserving handover.
      }
    }
    if (current.selective && ['daily_audit', 'history_audit'].includes(current.telemetry?.['kind'])) {
      if ((await db.query(`SELECT 1 FROM crm_domain_campaignschedule WHERE connection_id = $1 AND enabled AND mode = 'selective' AND next_run_at <= $2 LIMIT 1`, [connection.uuid, now()])).rows.length) {
        return { done: undefined } // Yield at an account boundary; schedule tick preserves and defers this batch.
      }
    }
    if (dtCmp(current.created_at, at().plusSeconds(-7 * 86400)) < 0) {
      current.status = 'expired'; current.error_code = 'timeout'; await save_batch(current); return { done: undefined }
    }
    if (connection.revision !== batch.revision || connection.source_revision !== batch.source_revision
      || (await db.query(`SELECT 1 FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaignaccount a ON a.uuid = i.account_id WHERE i.collection_id = $1 AND NOT a.available LIMIT 1`, [current.uuid])).rows.length) {
      current.status = 'blocked'; current.error_code = 'revision'; await save_batch(current); return { done: undefined }
    }
    const retry = await team_cooldown(connection)
    if (retry) {
      current.retry_at = retry; current.error_code = 'rate_limit'; await save_batch(current); return { done: undefined }
    }
    const pending = (await items_of(current.uuid, { account: true }))
      .filter(i => (!i.job || !['ready', 'complete'].includes(i.job.status)) && !isolated_failure(current, i))
    const fatal = pending.find(i => i.job && FATAL.has(i.job.error_code))
    if (fatal) {
      current.status = 'blocked'; current.error_code = fatal.job!.error_code; await save_batch(current); return { done: undefined }
    }
    // Untouched accounts first, then oldest failed attempt. Never skip a
    // source-wide cooldown; rotate only after that cooldown has elapsed.
    const eligible = pending.filter(i => i.attempts < 3 || (i.job && FATAL.has(i.job.error_code)))
    const created = (i: Item) => PyDateTime.of(i.job ? i.job.created_at : current.created_at).key()
    eligible.sort((a, b) => (a.priority - b.priority) || (Number(a.job !== null) - Number(b.job !== null))
      || (created(a) < created(b) ? -1 : created(a) > created(b) ? 1 : 0) || (a.id - b.id))
    const item = eligible.length ? eligible[0] : (pending.length ? pending[0] : null)
    if (item === null) {
      current.status = 'ready'; current.error_code = ''; current.retry_at = null; await save_batch(current); return { done: undefined }
    }
    if ((pyTruthy(current.telemetry?.['shared_scope']) || pyTruthy(current.telemetry?.['known_only'])) && !item.job) {
      const { reusable_snapshot } = await import('./employee_cpqc.js')
      const reused = await reusable_snapshot(current, item.account, item.date_from || current.date_from)
      if (reused) {
        item.job = reused; item.job_id = reused.uuid
        item.evidence = { ...item.evidence, reused: true, difference: '0', checked_at: pyIsoUtc(now()) }
        await save_fields('crm_domain_campaigncollectionitem', 'id', item, ['job_id', 'evidence'], ['evidence'])
        return { done: true }
      }
    }
    if (item.job && ['queued', 'running'].includes(item.job.status)) {
      // An interrupted delivery is retried after the bounded ten-minute reset lifetime.
      current.retry_at = at().plusSeconds(30).toDate() as any; await save_batch(current); return { done: undefined }
    }
    if (item.job && FATAL.has(item.job.error_code)) {
      current.status = 'blocked'; current.error_code = item.job.error_code; await save_batch(current); return { done: undefined }
    }
    if (item.attempts >= 3) {
      if (!item.job) throw new Error("AttributeError: 'NoneType' object has no attribute 'error_code'")
      current.status = 'blocked'; current.error_code = item.job.error_code || 'internal'; await save_batch(current); return { done: undefined }
    }
    const competing = `account_id = $1 AND status IN ('queued', 'running', 'ready')`
    // Park saved payloads using the existing held state, releasing the
    // per-account unique slot without weakening its running-request lock.
    await db.query(`UPDATE crm_domain_campaignreset SET status = 'held' WHERE ${competing} AND status = 'ready' AND uuid IN (
      SELECT i.job_id FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaigncollection c ON c.uuid = i.collection_id WHERE c.status = 'paused' AND i.job_id IS NOT NULL)`, [item.account_id])
    if ((await db.query(`SELECT 1 FROM crm_domain_campaignreset WHERE ${competing} LIMIT 1`, [item.account_id])).rows.length) {
      current.retry_at = at().plusSeconds(30).toDate() as any; await save_batch(current); return { done: undefined }
    }
    const account = item.account!
    const job: CampaignReset = await create('CampaignReset', {
      account_id: account.uuid, revision: batch.revision, source_revision: (await account_source(account))[1], actor_uuid: batch.actor_uuid,
      date_from: item.date_from || batch.date_from, date_to: item.date_to, currency: account.currency, timezone: account.timezone, insights_only: true,
    })
    item.job = job; item.job_id = job.uuid; item.attempts += 1
    await save_fields('crm_domain_campaigncollectionitem', 'id', item, ['date_to', 'attempts', 'account_id', 'collection_id', 'job_id', 'date_from', 'priority', 'evidence'], ['evidence'])
    current.error_code = ''; current.retry_at = null; await save_batch(current)
    return { item, job }
  })
  if ('done' in prepared) return prepared.done
  const { item } = prepared
  const collect_started = monotonic()
  const collect_wall_started = PyDateTime.of(now())
  await _patch.collect_campaigns(String(prepared.job.uuid))
  const job = (await currentDb().query<CampaignReset>('SELECT * FROM crm_domain_campaignreset WHERE uuid = $1', [prepared.job.uuid])).rows[0]
  item.job = job
  if (batch.selective) {
    const { record_evidence } = await import('./selective_sync.js' as string)
    await record_evidence(item.id, {
      collection_seconds: Math.round((monotonic() - collect_started) * 1000) / 1000,
      collection_intervals: [[collect_wall_started.isoformat(), PyDateTime.of(now()).isoformat()]],
    }, { additive: true })
  }
  return atomic(async () => {
    const current = await get_collection(batch.uuid, { forUpdate: true })
    if (current.status !== 'collecting') return undefined
    require_current(current.date_from, current.date_to)
    current.error_code = job.error_code
    if (job.status === 'ready') {
      current.retry_at = null
    } else if (job.error_code === 'rate_limit') {
      current.retry_at = job.retry_at || (PyDateTime.of(now()).plusSeconds(120).toDate() as any)
      await currentDb().query('UPDATE crm_domain_campaigncollectionitem SET attempts = $2 WHERE id = $1', [item.id, Math.max(0, item.attempts - 1)])
    } else if (isolated_failure(current, item)) {
      current.retry_at = null
    } else if (FATAL.has(job.error_code)) {
      current.status = 'blocked'
    } else {
      current.retry_at = PyDateTime.of(now()).plusSeconds(60).toDate() as any
    }
    await save_batch(current)
    return job.status === 'ready' || isolated_failure(current, item)
  })
}
