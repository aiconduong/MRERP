// crm_domain/employee_cpqc.py — Employee/day publication overlays on immutable account snapshots.
//
// Rows/coverage are light objects with the attributes the Python readers use: a coverage row is
// { pk, id, account_id, date, reset_id, reset } (EmployeeCampaignCoverage adds employee_uuid); `reset` carries the
// CampaignReset columns (payload/resolved deferred) plus pk. scoped_rows() rows carry spend / website_leads as
// PyDecimal (null for no leads), like the Python Decimal values.
import { type Ctx, atomic, currentDb, defineView, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { createAudit, pyIsoUtc, tsKey, writeLock, zoneDate } from '../../../core/src/extra/crm-facebook-helpers.js'
import { onCommit, withOnCommit } from '../../../core/src/extra/crm-cpqc-oncommit.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { isDict } from '../../../core/src/extra/crm-webcake-a-py.js'
import { sessionBridge } from '../platform/identity.js'
import { type CampaignConnection, create } from './models.js'
import { dates } from './sheet_metrics.js'

/** CampaignReset columns read with a coverage row (payload/resolved deferred). */
export const RESET_COLUMNS = ['uuid', 'revision', 'actor_uuid', 'date_from', 'date_to', 'created_at', 'fetched_at', 'finished_at', 'status',
  'error_code', 'currency', 'timezone', 'account_id', 'source_revision', 'retry_at', 'insights_only', 'lead_query']

const resetSelect = (alias: string) => RESET_COLUMNS.map(c => `${alias}.${c} AS r_${c}`).join(', ')

/** Split a joined row into the coverage attributes and its reset object. */
export function withReset(row: Record<string, any>): Record<string, any> {
  const reset: Record<string, any> = {}
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(row)) {
    if (k.startsWith('r_')) reset[k.slice(2)] = v
    else out[k] = v
  }
  reset['pk'] = reset['uuid']
  return { ...out, pk: out['id'], reset }
}

const idOf = (a: any) => String(typeof a === 'object' && a !== null ? (a.pk ?? a.uuid) : a)
const keyOf = (...parts: unknown[]) => JSON.stringify(parts.map(p => (p instanceof Date ? p.toISOString().slice(0, 10) : String(p))))

/** Python `a >= b` on two aware datetimes (TypeError with None, like Python). */
function notOlder(a: unknown, b: unknown): boolean {
  if (a === null || a === undefined || b === null || b === undefined) throw new TypeError("'>=' not supported between instances")
  return tsKey(a as string) >= tsKey(b as string)
}

/** Covers given without their `reset` (plain coverage rows) get it loaded, as select_related would. */
async function attachResets(covers: any[]): Promise<void> {
  const missing = [...new Set(covers.filter(c => !c.reset).map(c => String(c.reset_id)))]
  if (!missing.length) return
  const rows = (await currentDb().query(`SELECT ${RESET_COLUMNS.join(', ')} FROM crm_domain_campaignreset WHERE uuid = ANY($1::uuid[])`, [missing])).rows
  const byId = new Map(rows.map((r: any) => [String(r.uuid), { ...r, pk: r.uuid }]))
  for (const c of covers) if (!c.reset) c.reset = byId.get(String(c.reset_id))
}

export async function overlays(accounts: Iterable<any>, start: string, end: string, covers: any[]): Promise<any[]> {
  await attachResets(covers)
  const base = new Map<string, any>()
  for (const c of covers) base.set(keyOf(c.account_id, c.date), c)
  const ids = [...accounts].map(idOf)
  if (!ids.length) return []
  const rows = (await currentDb().query(`SELECT c.id, c.date, c.employee_uuid, c.account_id, c.reset_id, ${resetSelect('r')}
    FROM crm_domain_employeecampaigncoverage c JOIN crm_domain_campaignreset r ON r.uuid = c.reset_id
    WHERE c.account_id = ANY($1::uuid[]) AND c.date BETWEEN $2 AND $3 AND r.status = 'complete' ORDER BY c.id`, [ids, String(start), String(end)])).rows
  const result: any[] = []
  for (const row of rows) {
    const c = withReset(row)
    const previous = base.get(keyOf(c.account_id, c.date))
    if (previous && notOlder(previous.reset.fetched_at, c.reset.fetched_at)) continue
    result.push(c)
  }
  return result
}

export const ROW_FIELDS = ['reset_id', 'campaign_id', 'name', 'date', 'spend', 'employee_uuid',
  'team_uuid', 'employee_name', 'employee_code', 'basis', 'website_leads']

/** Rows with their true source reset, without copying or rewriting source money. */
export async function scoped_rows(covers: any[], extra: any[], start: string, end: string, nonzero: boolean | { nonzero?: boolean } = false): Promise<any[]> {
  if (typeof nonzero === 'object' && nonzero !== null) nonzero = Boolean(nonzero.nonzero)
  await attachResets([...covers, ...extra])
  const base = new Map<string, any>()
  for (const c of covers) base.set(keyOf(c.account_id, c.date), c)
  const overlay = new Map<string, any>()
  for (const c of extra) overlay.set(keyOf(c.account_id, c.date, c.employee_uuid), c)
  // Reuse each captured reset once, rather than constructing one per row.
  const resets = new Map<string, any>()
  for (const c of [...covers, ...extra]) resets.set(String(c.reset_id), c.reset)
  if (!resets.size) return []
  const rows = (await currentDb().query(`SELECT ${ROW_FIELDS.join(', ')} FROM crm_domain_campaignday
    WHERE reset_id = ANY($1::uuid[]) AND date BETWEEN $2 AND $3${nonzero ? ' AND NOT (spend = 0)' : ''} ORDER BY id`,
  [[...resets.keys()], String(start), String(end)])).rows
  const result: any[] = []
  for (const values of rows as any[]) {
    const reset = resets.get(String(values.reset_id))
    const c = overlay.get(keyOf(reset.account_id, values.date, values.employee_uuid)) ?? base.get(keyOf(reset.account_id, values.date))
    if (c && String(c.reset_id) === String(values.reset_id)) {
      result.push({ ...values, spend: PyDecimal.of(values.spend),
        website_leads: values.website_leads === null ? null : PyDecimal.of(values.website_leads), reset })
    }
  }
  return result
}

export async function scope(ctx: Record<string, any>, params: Record<string, any>): Promise<[string, string, string]> {
  if (!['ceo', 'leader'].includes(ctx['role'])) throw permissionDenied()
  const { allowed_team, identifier, references } = await import('./campaigns.js')
  const team: string = await allowed_team(ctx, params['team'] ?? null)
  const employee: string = await identifier(params['employee'] ?? null)
  if (!(await references(ctx) as any[]).some(e => String(e['uuid']) === employee && String(e['team_uuid']) === team)) {
    throw permissionDenied('Nhân sự ngoài phạm vi.')
  }
  if (!params['date']) throw validationError('Cần chọn ngày.')
  const day = dates(params['date'], params['date'])[0]
  return [team, employee, day]
}

/** Only reuse a complete common publication of the same source revision. */
export async function reusable_snapshot(batch: any, account: any, day: string): Promise<any | null> {
  const { account_source } = await import('./facebook_tokens.js')
  const revision = (await account_source(account))[1] // ADR-0124: the account's token
  const since = batch.telemetry?.['known_only'] ? batch.created_at : new Date(now().getTime() - 30 * 60_000)
  const row = (await currentDb().query(`SELECT r.* FROM crm_domain_campaigncoverage c JOIN crm_domain_campaignreset r ON r.uuid = c.reset_id
    WHERE c.account_id = $1 AND c.date = $2 AND r.status = 'complete' AND r.revision = $3 AND r.source_revision = $4 AND r.fetched_at >= $5
    ORDER BY c.id LIMIT 1`, [idOf(account), String(day), batch.revision, revision, since])).rows[0]
  return row ?? null
}

/** Published historical evidence is useful even when the selected day is missing. */
export async function known_account_ids(team: string, employee: string): Promise<string[]> {
  return (await currentDb().query(`SELECT DISTINCT r.account_id FROM crm_domain_campaignday d JOIN crm_domain_campaignreset r ON r.uuid = d.reset_id
    WHERE d.team_uuid = $1 AND d.employee_uuid = $2 AND r.status = 'complete'`, [String(team), String(employee)])).rows.map((r: any) => String(r.account_id))
}

/** Caller holds global/connection/batch locks. Published rows are immutable. */
export async function retire_legacy(batch: any): Promise<void> {
  const db = currentDb()
  batch.status = 'cancelled'
  batch.telemetry = { ...batch.telemetry, stop_reason: 'replaced_by_known_employee_scope' }
  batch.updated_at = now()
  await db.query('UPDATE crm_domain_campaigncollection SET status = $2, telemetry = $3::jsonb, updated_at = $4 WHERE uuid = $1',
    [batch.uuid, batch.status, JSON.stringify(batch.telemetry), batch.updated_at])
  await db.query(`UPDATE crm_domain_campaignreset SET status = 'failed', error_code = 'revision', finished_at = $2
    WHERE status = ANY($3::text[]) AND uuid IN (SELECT job_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1 AND job_id IS NOT NULL)`,
  [batch.uuid, now(), ['queued', 'running', 'ready', 'held']])
  await createAudit({ actor_uuid: batch.actor_uuid, action: 'campaign.employee_refresh.scope_replaced', kind: 'campaign',
    object_uuid: batch.uuid, reason: 'Reload now uses known employee sources; published data retained.' })
}

/** CampaignView.initial: role and JSON object body. */
function campaign_initial(request: Ctx): void {
  if (!['ceo', 'leader', 'ads'].includes(request.auth['role'])) throw permissionDenied('Vai trò này không có quyền truy cập campaign Facebook.')
  if (request.method === 'POST' && !isDict(request.data)) throw validationError('Yêu cầu phải là một JSON object.')
}

/** CampaignView.finalize_response: every response (errors included) is `Cache-Control: private, no-store`. */
async function campaignAuthenticate(request: Ctx): Promise<void> {
  request.responseHeaders['cache-control'] = 'private, no-store'
  await sessionBridge(request)
}

const json = (v: unknown) => JSON.stringify(v)

export const EmployeeRefreshView = defineView({
  async get(request: Ctx) {
    campaign_initial(request)
    const [team, employee, day] = await scope(request.auth, request.query)
    const batch = (await currentDb().query(`SELECT b.* FROM crm_domain_campaigncollection b JOIN crm_domain_campaignconnection c ON c.uuid = b.connection_id
      WHERE c.team_uuid = $1 AND b.telemetry -> 'employee' = $2::jsonb AND b.telemetry -> 'known_only' = 'true'::jsonb AND b.date_from = $3 AND b.date_to = $3
      ORDER BY b.created_at DESC LIMIT 1`, [team, json(employee), day])).rows[0]
    if (!batch) return respond(200, null)
    const { info } = await import('./campaign_collection.js')
    return respond(200, await info(batch, request.auth['employee_uuid']))
  },

  async post(request: Ctx) {
    campaign_initial(request)
    const data = request.data as Record<string, any>
    if (Object.keys(data).some(k => !['team', 'employee', 'date', 'mode'].includes(k))) throw validationError('Trường không hợp lệ.')
    const [team, employee, day] = await scope(request.auth, data)
    const { require_current } = await import('./current_month.js')
    require_current(day, day)
    const mode = data['mode'] ?? 'known'
    if (mode !== 'known' && mode !== 'missing') throw validationError('Chế độ không hợp lệ.')
    const actor = request.auth['employee_uuid']
    const { OPEN, dispatch, info } = await import('./campaign_collection.js')
    const { accounts_in_scope } = await import('./campaigns.js')
    const opened_status = [...OPEN, 'waiting']
    return withOnCommit(() => atomic(async () => {
      const db = currentDb()
      await writeLock()
      const connection = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE team_uuid = $1 ORDER BY uuid LIMIT 1 FOR UPDATE', [team])).rows[0]
      if (!connection) throw validationError('Team chưa có kết nối Facebook.')
      const known = new Set(await known_account_ids(team, employee))
      const scoped = [...(await accounts_in_scope(request.auth, team) as Iterable<any>)].map(idOf).filter(id => known.has(id))
      const accounts = scoped.length ? (await db.query('SELECT * FROM crm_domain_campaignaccount WHERE uuid = ANY($1::uuid[]) ORDER BY account_id', [scoped])).rows : []
      if (!accounts.length) {
        return respond(409, { detail: 'Chưa xác định được nguồn của nhân sự. Lịch nền sẽ tìm nguồn mới.', code: 'no_known_sources' })
      }
      const legacy = (await db.query(`SELECT * FROM crm_domain_campaigncollection WHERE connection_id = $1 AND telemetry -> 'kind' = '"employee_day"'::jsonb
        AND telemetry -> 'employee' = $2::jsonb AND date_from = $3 AND date_to = $3 AND status = ANY($4::text[])
        AND (NOT (telemetry ? 'known_only') OR telemetry -> 'known_only' = 'false'::jsonb) FOR UPDATE`, [connection.uuid, json(employee), day, opened_status])).rows
      for (const row of legacy) await retire_legacy(row)
      // Paused batches retain checkpoints, not exclusive ownership of the
      // reader. A targeted run may queue behind their in-flight request.
      const opened = `SELECT * FROM crm_domain_campaigncollection WHERE connection_id = $1 AND status = ANY($2::text[])`
      const same = (await db.query(`${opened} AND telemetry -> 'employee' = $3::jsonb AND date_from = $4 AND date_to = $4 ORDER BY uuid LIMIT 1`,
        [connection.uuid, opened_status, json(employee), day])).rows[0]
      if (same) return respond(202, await info(same, actor))
      let current = (await db.query(`${opened} AND NOT (status = ANY($3::text[])) ORDER BY uuid LIMIT 1`, [connection.uuid, opened_status, ['paused', 'waiting']])).rows[0]
      if (current && ['collecting', 'ready', 'blocked'].includes(current.status) && current.telemetry?.['kind'] !== 'employee_day') {
        // Pause cooperatively at the account boundary. The existing worker
        // retains its lease/checkpoint; the target waits for that lease.
        const telemetry = { ...current.telemetry, resume_after_employee_reload: true, resume_status_after_employee_reload: current.status }
        await db.query(`UPDATE crm_domain_campaigncollection SET status = 'paused', telemetry = $2::jsonb, updated_at = $3 WHERE uuid = $1`,
          [current.uuid, json(telemetry), now()])
        current = undefined
      }
      if (!current) {
        current = (await db.query(`${opened} AND status = 'paused' AND telemetry -> 'employee' = $3::jsonb AND date_from = $4 AND date_to = $4 ORDER BY uuid LIMIT 1`,
          [connection.uuid, opened_status, json(employee), day])).rows[0]
      }
      if (current) {
        if (current.telemetry?.['employee'] === employee && String(current.date_from) === day && String(current.date_to) === day) {
          return respond(202, await info(current, actor))
        }
        // Persist a request behind the active collection; its publications
        // will be reused at the account boundary instead of fetched twice.
      }
      if ((await db.query(`SELECT 1 FROM crm_domain_campaigncollection WHERE connection_id = $1 AND telemetry -> 'employee' = $2::jsonb
        AND telemetry -> 'known_only' = 'true'::jsonb AND date_from = $3 AND created_at >= $4 LIMIT 1`,
      [connection.uuid, json(employee), day, new Date(now().getTime() - 60_000)])).rows.length) {
        return respond(429, { detail: 'Chờ 60 giây giữa hai lượt lấy lại.' })
      }
      // Legacy 'missing' callers must not turn a manual Reload into discovery.
      if (accounts.some((a: any) => day > zoneDate(now(), a.timezone))) throw validationError('Ngày chọn chưa bắt đầu theo múi giờ tài khoản.')
      const batch = await create('CampaignCollection', {
        connection_id: connection.uuid, actor_uuid: actor, revision: connection.revision, source_revision: connection.source_revision,
        date_from: day, date_to: day, selective: true, status: current ? 'waiting' : 'collecting',
        telemetry: { kind: 'employee_day', employee, mode, known_only: true, shared_scope: false, scope_accounts: accounts.map((a: any) => String(a.uuid)) },
      })
      for (const a of accounts) {
        await create('CampaignCollectionItem', { collection_id: batch.uuid, account_id: a.uuid, date_from: day, date_to: day, priority: 0 })
      }
      await createAudit({ actor_uuid: actor, action: 'campaign.employee_refresh', kind: 'campaign', object_uuid: batch.uuid, reason: `${employee}/${day}/${mode}` })
      await onCommit(() => dispatch(batch.uuid))
      return respond(202, await info(batch, actor))
    }))
  },
}, { authenticate: campaignAuthenticate })

/** @shared_task(name='crm_domain.publish_employee_collection') */
export async function publish_employee_collection(uuid: string): Promise<void> {
  const db = currentDb()
  let batch = (await db.query(`SELECT b.*, c.team_uuid AS connection_team_uuid FROM crm_domain_campaigncollection b
      JOIN crm_domain_campaignconnection c ON c.uuid = b.connection_id
    WHERE b.uuid = $1 AND b.telemetry -> 'kind' = '"employee_day"'::jsonb AND b.status = ANY($2::text[])`, [uuid, ['collecting', 'ready']])).rows[0]
  if (!batch) return
  try {
    const { automation_context } = await import('./automation_context.js')
    const team = String(batch.connection_team_uuid)
    const ctx = await automation_context(batch.actor_uuid, team)
    await scope(ctx, { team, employee: batch.telemetry['employee'], date: String(batch.date_from) })
    await atomic(async () => {
      const q = currentDb()
      await q.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT (id) DO NOTHING')
      if (!(await q.query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE SKIP LOCKED')).rows.length) return
      await q.query('SELECT uuid FROM crm_domain_campaignconnection WHERE uuid = $1 FOR UPDATE', [batch.connection_id])
      batch = (await q.query('SELECT * FROM crm_domain_campaigncollection WHERE uuid = $1 FOR UPDATE', [uuid])).rows[0]
      if (!['collecting', 'ready'].includes(batch.status)) return
      const { require_current } = await import('./current_month.js')
      require_current(String(batch.date_from), String(batch.date_to))
      const { reconcile_and_publish } = await import('./selective_sync.js')
      await reconcile_and_publish(batch, ctx)
      const left = (await q.query(`SELECT 1 FROM crm_domain_campaigncollectionitem i LEFT JOIN crm_domain_campaignreset r ON r.uuid = i.job_id
        WHERE i.collection_id = $1 AND NOT (r.status IS NOT NULL AND r.status = 'complete') LIMIT 1`, [uuid])).rows.length
      if (!left) {
        if (batch.telemetry?.['shared_scope']) {
          const { money_check } = await import('./selective_sync.js')
          const check = await money_check(team, String(batch.date_from), String(batch.date_to), ctx)
          batch.telemetry['money_check'] = Object.fromEntries(Object.entries(check).filter(([k]) => k !== 'from' && k !== 'to'))
        }
        const at = now()
        const created = (await q.query('SELECT EXTRACT(EPOCH FROM ($2::timestamptz - created_at))::float8 AS s FROM crm_domain_campaigncollection WHERE uuid = $1', [uuid, at])).rows[0].s
        const telemetry = { ...batch.telemetry, elapsed_seconds: Math.round(created * 1000) / 1000, completed_at: pyIsoUtc(at) }
        await q.query(`UPDATE crm_domain_campaigncollection SET status = 'complete', error_code = '', updated_at = $2, telemetry = $3::jsonb WHERE uuid = $1`,
          [uuid, at, json(telemetry)])
      }
    })
  } catch (exc) {
    const { MetaError } = await import('./reader_client.js')
    if (exc instanceof MetaError) {
      const { record_cooldown } = await import('./campaigns.js')
      const item = (await db.query(`SELECT r.* FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaignreset r ON r.uuid = i.job_id
        WHERE i.collection_id = $1 AND r.status = 'ready' ORDER BY i.id LIMIT 1`, [uuid])).rows[0]
      const retry = item && exc.code === 'rate_limit' ? await record_cooldown(item, exc) : null
      await db.query(`UPDATE crm_domain_campaigncollection SET error_code = $2, retry_at = $3, status = $4 WHERE uuid = $1 AND status = ANY($5::text[])`,
        [uuid, exc.code, retry, retry ? 'collecting' : 'blocked', ['collecting', 'ready']])
    } else {
      await db.query(`UPDATE crm_domain_campaigncollection SET status = 'blocked', error_code = 'internal' WHERE uuid = $1 AND status = ANY($2::text[])`,
        [uuid, ['collecting', 'ready']])
    }
  }
}
