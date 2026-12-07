// Port of test_campaign_collection.py (CollectionTests, CollectionConcurrencyTests) and
// test_collection_closed_accounts.py (ClosedAccountCollectionTests).
//
// crm_domain.campaigns is another module of the port: when campaigns.ts is missing, a faithful stub of the parts the
// collection uses (identifier, allowed_team, accounts_in_scope, period, expire, cooldown, record_cooldown, references)
// stands in. Python patched `crm_domain.campaigns.MetaClient` so collect_campaigns met a fake reader; here
// `_patch.collect_campaigns` is a fake with the same database effect (queued -> running -> ready/failed, cooldown
// recorded through campaigns.record_cooldown) and counts the reader calls (`client.get.call_count`).
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { MetaClient, MetaError } from './facebook_client.js'
import { create } from './models.js'

const stub = vi.hoisted(() => ({
  async make() {
    const core = await import('@mrerp/core')
    const { currentDb, now, permissionDenied, validationError, atomic } = core
    const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i
    const identifier = (value: unknown) => {
      const s = String(value ?? '').trim().replace(/^urn:uuid:/i, '').replace(/^\{(.*)\}$/, '$1')
      if (value === null || value === undefined || !UUID.test(s)) throw validationError('UUID không hợp lệ.')
      const h = s.replace(/-/g, '').toLowerCase()
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
    }
    const iso = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) ? v : null)
    return {
      ACTIVE: ['queued', 'running', 'ready'],
      identifier,
      allowed_team(ctx: any, value: unknown) {
        const team = identifier(value)
        if (!ctx.teams.some((t: any) => t.uuid === team)) throw permissionDenied('Team ngoài phạm vi được cấp.')
        return team
      },
      references: (ctx: any) => ctx.performance_employees ?? ctx.employees,
      async accounts_in_scope(ctx: any, team: string) {
        const restricted = ctx.role === 'ads' && !ctx.team_read_access
        return (await currentDb().query(`SELECT a.* FROM crm_domain_campaignaccount a JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id
          WHERE c.team_uuid = $1 AND a.available ${restricted ? `AND a.uuid IN (SELECT r.account_id FROM crm_domain_campaignday d JOIN crm_domain_campaignreset r ON r.uuid = d.reset_id
            WHERE r.status = 'complete' AND d.employee_uuid = $2 AND d.team_uuid = $1)` : ''} ORDER BY a.uuid`, restricted ? [team, ctx.employee_uuid] : [team])).rows
      },
      period(data: any, today: string | null = null) {
        const start = iso(data?.from ?? ''), end = iso(data?.to ?? '')
        if (!start || !end) throw validationError('Chọn ngày bắt đầu và kết thúc.')
        const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000)
        if (!(days >= 0 && days <= 30) || (today && end > today)) throw validationError('Chọn tối đa 31 ngày, không lấy ngày tương lai.')
        return [start, end]
      },
      async expire() {
        const at = now()
        await currentDb().query(`UPDATE crm_domain_campaignreset SET status = 'failed', error_code = 'timeout', finished_at = $1, payload = '{}'::jsonb
          WHERE status IN ('queued', 'running') AND created_at <= $2`, [at, new Date(at.getTime() - 600_000)])
        await currentDb().query(`UPDATE crm_domain_campaignreset SET status = 'failed', error_code = 'timeout', finished_at = $1, payload = '{}'::jsonb
          WHERE status = 'ready' AND created_at <= $2 AND NOT (uuid IN (SELECT i.job_id FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaigncollection c ON c.uuid = i.collection_id
            WHERE c.status IN ('collecting', 'ready', 'blocked', 'paused') AND i.job_id IS NOT NULL))`, [at, new Date(at.getTime() - 86_400_000)])
      },
      async cooldown(source_revision: string) {
        return (await currentDb().query('SELECT retry_at FROM crm_domain_campaignreset WHERE source_revision = $1 AND retry_at > $2 ORDER BY retry_at DESC LIMIT 1', [source_revision, now()])).rows[0]?.retry_at ?? null
      },
      async record_cooldown(job: any, error: any) {
        if (error.code !== 'rate_limit') return null
        const db = currentDb()
        const window = new Date(now().getTime() - 3600_000)
        const last = (await db.query(`SELECT fetched_at FROM crm_domain_campaignreset WHERE source_revision = $1 AND status IN ('ready', 'complete') AND fetched_at >= $2 ORDER BY fetched_at DESC LIMIT 1`, [job.source_revision, window])).rows[0]?.fetched_at
        const previous = Number((await db.query(`SELECT count(*)::int AS n FROM crm_domain_campaignreset WHERE source_revision = $1 AND error_code = 'rate_limit' AND created_at >= $2`, [job.source_revision, last ?? window])).rows[0].n)
        return atomic(async () => {
          const current = (await currentDb().query('SELECT * FROM crm_domain_campaignreset WHERE uuid = $1 FOR UPDATE', [job.uuid])).rows[0]
          const attempts = current.status === 'ready' ? (current.payload._rate_limit_attempts ?? 0) : previous
          const delay = Math.max(error.retry_after, Math.min(1800, 120 * 2 ** Math.min(attempts, 4)))
          const retry_at = new Date(now().getTime() + delay * 1000)
          const payload = current.status === 'ready' ? { ...current.payload, _rate_limit_attempts: attempts + 1 } : current.payload
          await currentDb().query('UPDATE crm_domain_campaignreset SET retry_at = $2, payload = $3 WHERE uuid = $1', [job.uuid, retry_at, JSON.stringify(payload)])
          return retry_at
        })
      },
      async collect_campaigns() { throw new Error('crm_domain.campaigns is not ported yet') },
      async publish_ready() { throw new Error('crm_domain.campaigns is not ported yet') },
    }
  },
}))
vi.mock('./campaigns.js', async (importOriginal) => {
  try { return await importOriginal() } catch { return stub.make() }
})

const { CollectionActionView, CollectionsView, _patch, advance_collection, dispatch_collections } = await import('./campaign_collection.js')
const campaignsModule: any = await import('./campaigns.js' as string)
const { collect_campaigns, _hooks } = campaignsModule

const HERE = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))
void HERE
const original = { ..._patch }
const URL_ = '/api/v1/crm/campaigns/collections/'

/** crm_domain.tests.context(role) */
function pyContext(role = 'ceo') {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

const iso = (d: Date) => d.toISOString().slice(0, 10)
const plusDays = (day: string, n: number) => iso(new Date(Date.parse(day + 'T00:00:00Z') + n * 86400_000))

type Outcome = { error: string; retry_after?: number } | { rows: Record<string, string>[] } | 'pages_error_after_first'

/** CampaignTests.setUp + CollectionTests helpers. */
async function setUp() {
  const t: CrmTestApp = await crmTestApp([(app: App) => {
    app.mount(URL_, CollectionsView)
    app.mount(URL_ + '<uuid:uuid>/action/', CollectionActionView)
    if (campaignsModule.PublishView) {
      app.mount('/api/v1/crm/campaigns/resets/<uuid:uuid>/publish/', campaignsModule.PublishView)
      app.mount('/api/v1/crm/campaigns/report/', campaignsModule.CampaignReportView)
    }
  }])
  const ctx = pyContext('leader')
  const team = ctx.teams[0].uuid, other_team = ctx.teams[1].uuid
  ctx.teams = ctx.teams.slice(0, 1)
  const me = ctx.employee_uuid, second = randomUUID()
  ctx.employees.push({ uuid: second, code: 'LINHTX', name: 'Linh', team_uuid: team })
  ctx.performance_employees = structuredClone(ctx.employees)
  t.erp.context = ctx
  // MetaClient.verify_read_only -> {'revision': 'a'*64}
  _patch.MetaClient = class { async verify_read_only() { return { revision: 'a'.repeat(64) } } } as any
  const connection = await t.run(() => create('CampaignConnection', { team_uuid: team }))
  const account = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_123', name: 'Shared QA', currency: 'USD', timezone: 'Asia/Shanghai' }))
  const day = plusDays(iso(new Date()), -3)
  const enqueued: [string, unknown[]][] = []
  t.rt.enqueue = (task, args) => { enqueued.push([task, args]) }
  const env = {
    t, ctx, team, other_team, me, second, connection, account, day, enqueued,
    job: (over: Record<string, unknown> = {}) => t.run(() => create('CampaignReset', { account_id: account.uuid, revision: 1, actor_uuid: me, date_from: day, date_to: day, currency: 'USD', timezone: account.timezone, ...over })),
    start: async (extra: Record<string, unknown> = {}) => {
      const saved = t.rt.enqueue
      t.rt.enqueue = () => {} // patch('crm_domain.campaign_collection.advance_collection.apply_async')
      try { return await t.request('POST', URL_, { team, from: day, to: day, ...extra }) } finally { t.rt.enqueue = saved }
    },
    action: async (batch: { uuid: string }, action: string) => {
      const saved = t.rt.enqueue
      t.rt.enqueue = () => {}
      try { return await t.request('POST', `${URL_}${batch.uuid}/action/`, { action }) } finally { t.rt.enqueue = saved }
    },
    one: async (sql: string, p: unknown[] = []) => (await t.db.query<any>(sql, p)).rows[0],
    batch: async () => {
      const rows = (await t.db.query<any>('SELECT * FROM crm_domain_campaigncollection')).rows
      expect(rows.length).toBe(1) // CampaignCollection.objects.get()
      return rows[0]
    },
    refresh: async (batch: { uuid: string }) => (await t.db.query<any>('SELECT * FROM crm_domain_campaigncollection WHERE uuid = $1', [batch.uuid])).rows[0],
    tick: async (batch: { uuid: string }) => {
      await t.db.query('UPDATE crm_domain_campaigncollection SET retry_at = NULL WHERE uuid = $1', [batch.uuid])
      await t.run(() => advance_collection(batch.uuid))
    },
    /** client.return_value.get / pages outcomes, one per reader call; `calls` = get.call_count. */
    reader: { outcomes: [] as Outcome[], fallback: { rows: [] } as Outcome, calls: 0 },
    /** fake(client, rows): a valid account and two identical Insights rows by default. */
    fake: (rows?: Record<string, string>[]) => {
      const row = { account_id: '123', campaign_id: '1', campaign_name: 'NV001 - VIT', date_start: day, date_stop: day, spend: '0.123456', account_currency: 'USD', website_leads: '2' }
      env.reader.fallback = { rows: rows ?? [row, row] }
      return row
    },
  }
  // collect_campaigns(uuid) with the fake reader: same database effect as crm_domain.campaigns.collect_campaigns.
  _patch.collect_campaigns = async (uuid: string) => {
    const { currentDb, now } = await import('@mrerp/core')
    const { stop_closed } = await import('./current_month.js')
    await stop_closed()
    await campaignsModule.expire()
    if (!(await currentDb().query(`UPDATE crm_domain_campaignreset SET status = 'running' WHERE uuid = $1 AND status = 'queued'`, [uuid])).rowCount) return
    const job = (await currentDb().query<any>('SELECT * FROM crm_domain_campaignreset WHERE uuid = $1', [uuid])).rows[0]
    env.reader.calls += 1
    const outcome = env.reader.outcomes.length ? env.reader.outcomes.shift()! : env.reader.fallback
    const fail = async (code: string, retry_after = 0) => {
      const exc = new MetaError(code, retry_after)
      await campaignsModule.record_cooldown(job, exc)
      await currentDb().query(`UPDATE crm_domain_campaignreset SET status = 'failed', error_code = $2, finished_at = $3, payload = '{}'::jsonb WHERE uuid = $1 AND status IN ('queued', 'running', 'ready')`, [uuid, exc.code, now()])
    }
    if (outcome === 'pages_error_after_first') return fail('network')
    if ('error' in outcome) return fail(outcome.error, outcome.retry_after)
    const catalog: Record<string, any> = {}, spend: Record<string, string> = {}
    for (const row of outcome.rows) {
      const key = `${row.campaign_id}:${row.date_start}`
      if (key in spend && spend[key] !== row.spend) return fail('invalid_data')
      if (row.campaign_id in catalog && catalog[row.campaign_id].name !== row.campaign_name) return fail('invalid_data')
      spend[key] = row.spend
      catalog[row.campaign_id] ??= { id: row.campaign_id, name: row.campaign_name, status: 'INSIGHTS' }
    }
    await currentDb().query(`UPDATE crm_domain_campaignreset SET status = 'ready', payload = $2, lead_query = '{}'::jsonb, fetched_at = $3 WHERE uuid = $1 AND status = 'running'`,
      [uuid, JSON.stringify({ catalog: Object.values(catalog), spend, website_leads: {} }), now()])
  }
  return env
}
type Env = Awaited<ReturnType<typeof setUp>>

afterEach(() => { Object.assign(_patch, original); vi.restoreAllMocks() })

/**
 * patch('crm_domain.campaigns.MetaClient') + CollectionTests.fake(client, rows): the real collect_campaigns meets a
 * reader whose get() returns the account and whose pages() returns ONE shared iterator over `rows` (Python
 * `pages.return_value = iter(rows)`). The per-account reader verify_read_only is patched as in CampaignTests.setUp.
 */
function real(s: Env, rows?: Record<string, string>[]) {
  _patch.collect_campaigns = original.collect_campaigns
  const row = s.fake(rows)
  const shared = ((s.reader.fallback as { rows: Record<string, string>[] }).rows)[Symbol.iterator]()
  vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({ revision: 'a'.repeat(64) } as any)
  const get = vi.spyOn(MetaClient.prototype, 'get').mockResolvedValue({ id: 'act_123', name: 'QA', currency: 'USD', timezone_name: 'Asia/Shanghai' } as any)
  const pages = vi.spyOn(MetaClient.prototype, 'pages').mockImplementation((async function* () {
    for (let next = shared.next(); !next.done; next = shared.next()) yield next.value
  }) as any)
  return { row, get, pages }
}

describe('CollectionTests', () => {
  let s: Env
  beforeEach(async () => { s = await setUp() })
  const reset = (uuid: string) => s.one('SELECT * FROM crm_domain_campaignreset WHERE uuid = $1', [uuid])
  const count = async (table: string) => Number((await s.one(`SELECT count(*)::int AS n FROM crm_domain_${table}`)).n)
  const publishJob = (job: { uuid: string }) => s.t.request('POST', `/api/v1/crm/campaigns/resets/${job.uuid}/publish/`, {})
  /** CampaignTests.ready() */
  const ready = (names = ['NV001 - VIT - Book', 'LINHTX_TEST_Book', 'UNKNOWN - private'], spend = '12.345678') => s.job({
    status: 'ready', fetched_at: new Date(),
    payload: { catalog: names.map((name, i) => ({ id: String(i + 1), name, status: 'ACTIVE' })), spend: Object.fromEntries(names.map((_, i) => [`${i + 1}:${s.day}`, spend])) },
  })

  it('test_success_continues_after_lease_release_without_fixed_wait', async () => {
    s.fake()
    await s.start(); const batch = await s.batch()
    const calls: string[] = []
    _patch.dispatch = async (uuid: unknown) => {
      const current = await s.refresh({ uuid: String(uuid) })
      expect(current.lease_id).toBeNull()
      expect(current.lease_until).toBeNull()
      expect(current.retry_at).toBeNull()
      calls.push(String(uuid))
    }
    await s.t.run(() => advance_collection(batch.uuid))
    expect(calls).toEqual([batch.uuid])
  })

  it('test_cooldown_does_not_chain_or_bypass_retry', async () => {
    await s.start(); const batch = await s.batch()
    const dispatch = vi.fn(async () => {})
    _patch.dispatch = dispatch
    s.reader.fallback = { error: 'rate_limit', retry_after: 900 }
    await s.t.run(() => advance_collection(batch.uuid))
    await s.t.run(() => advance_collection(batch.uuid))
    expect(dispatch).not.toHaveBeenCalled()
    expect(s.reader.calls).toBe(1)
    const current = await s.refresh(batch)
    expect(Date.parse(current.retry_at)).toBeGreaterThan(Date.now() + 895_000)
  })

  it('test_chain_queue_failure_keeps_checkpoint_and_beat_recovers', async () => {
    s.fake()
    await s.start(); const batch = await s.batch()
    s.t.rt.enqueue = (task) => { if (task === 'crm_domain.advance_collection') throw new Error('queue unavailable') }
    await s.t.run(() => advance_collection(batch.uuid))
    const current = await s.refresh(batch)
    expect(current.status).toBe('collecting')
    expect(current.error_code).toBe('queue')
    expect((await s.one('SELECT r.status FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaignreset r ON r.uuid = i.job_id WHERE i.collection_id = $1', [batch.uuid])).status).toBe('ready')
    expect(current.lease_until).toBeNull()
    const calls: unknown[][] = []
    s.t.rt.enqueue = (task, args) => { if (task === 'crm_domain.advance_collection') calls.push(args) }
    await s.t.run(() => dispatch_collections())
    expect(calls.length).toBe(1)
  })

  it('test_pause_between_success_and_continuation_stops_next_fetch', async () => {
    s.fake()
    await s.start(); const batch = await s.batch()
    // on_commit callbacks captured, the batch paused, then the callbacks run (dispatch = advance_collection).
    _patch.dispatch = async (uuid: unknown) => {
      await s.t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'paused' WHERE uuid = $1`, [String(uuid)])
      await advance_collection(String(uuid))
    }
    await s.t.run(() => advance_collection(batch.uuid))
    expect(s.reader.calls).toBe(1)
    const current = await s.refresh(batch)
    expect(current.status).toBe('paused')
    expect(current.lease_until).toBeNull()
  })

  it('test_open_collection_visible_for_month_filter_but_only_to_owner', async () => {
    await s.start(); const batch = await s.batch()
    const query = `?team=${s.team}&from=${s.day.slice(0, 8)}01&to=${s.day.slice(0, 8)}28`
    let response = await s.t.request('GET', URL_ + query)
    expect(response.status).toBe(200)
    expect(response.json.collection.uuid).toBe(batch.uuid)
    expect(response.json.collection.from).toBe(s.day)
    expect(response.json.collection).not.toHaveProperty('actor_uuid')
    await s.t.db.query('UPDATE crm_domain_campaigncollection SET actor_uuid = $2, updated_at = now() WHERE uuid = $1', [batch.uuid, randomUUID()])
    const managed = (await s.t.request('GET', URL_ + query)).json
    expect(managed.collection.uuid).toBe(batch.uuid)
    expect(managed.busy_elsewhere).toBe(false)
    expect(managed.collection.can_publish).toBe(false)
    expect((await s.action(batch, 'pause')).status).toBe(200)
    expect((await s.action(batch, 'resume')).status).toBe(200)
    expect((await s.action(batch, 'publish')).status).toBe(403)
    expect((await s.action(batch, 'cancel')).status).toBe(403)
    s.ctx.role = 'ads'
    expect((await s.t.request('GET', URL_ + query)).json.collection).toBeNull()
    expect((await s.t.request('GET', URL_ + query)).json).toEqual({ collection: null, busy_elsewhere: true })
    expect((await s.action(batch, 'pause')).status).toBe(403)
    s.ctx.role = 'leader'
    await s.t.db.query(`UPDATE crm_domain_campaigncollection SET actor_uuid = $2, status = 'complete', updated_at = now() WHERE uuid = $1`, [batch.uuid, s.ctx.employee_uuid])
    expect((await s.t.request('GET', URL_ + query)).json.collection).toBeNull()
    response = await s.t.request('GET', `${URL_}?team=${s.team}&from=${s.day}&to=${s.day}`)
    expect(response.json.collection.uuid).toBe(batch.uuid)
  })

  it('test_failed_account_rotates_behind_untouched_and_ready_is_preserved', async () => {
    const collect = vi.fn(async (_uuid: string) => {})
    _patch.collect_campaigns = collect
    await s.start(); const batch = await s.batch()
    const first = await s.one('SELECT * FROM crm_domain_campaigncollectionitem WHERE collection_id = $1', [batch.uuid])
    const failed = await s.job({ status: 'failed', error_code: 'rate_limit' })
    await s.t.db.query('UPDATE crm_domain_campaigncollectionitem SET job_id = $2 WHERE id = $1', [first.id, failed.uuid])
    const other = await s.t.run(() => create('CampaignAccount', { connection_id: s.connection.uuid, account_id: 'act_456', name: 'other', currency: 'USD', timezone: 'Asia/Shanghai' }))
    const second = await s.t.run(() => create('CampaignCollectionItem', { collection_id: batch.uuid, account_id: other.uuid, date_to: s.day }))
    await s.tick(batch)
    const secondNow = await s.one('SELECT * FROM crm_domain_campaigncollectionitem WHERE id = $1', [second.id])
    const firstNow = await s.one('SELECT * FROM crm_domain_campaigncollectionitem WHERE id = $1', [first.id])
    expect(secondNow.job_id).not.toBeNull()
    expect(firstNow.job_id).toBe(failed.uuid)
    expect(collect.mock.calls).toEqual([[String(secondNow.job_id)]])
  })

  it('test_rotation_never_bypasses_source_cooldown', async () => {
    const collect = vi.fn(async (_uuid: string) => {})
    _patch.collect_campaigns = collect
    await s.start(); const batch = await s.batch()
    const failed = await s.job({ status: 'failed', error_code: 'rate_limit', retry_at: new Date(Date.now() + 5 * 60_000) })
    await s.t.db.query('UPDATE crm_domain_campaigncollectionitem SET job_id = $2 WHERE collection_id = $1', [batch.uuid, failed.uuid])
    const other = await s.t.run(() => create('CampaignAccount', { connection_id: s.connection.uuid, account_id: 'act_456', name: 'other', currency: 'USD', timezone: 'Asia/Shanghai' }))
    await s.t.run(() => create('CampaignCollectionItem', { collection_id: batch.uuid, account_id: other.uuid, date_to: s.day }))
    await s.tick(batch)
    expect(collect).not.toHaveBeenCalled()
    expect((await s.refresh(batch)).error_code).toBe('rate_limit')
  })

  it('test_untouched_accounts_cannot_hide_fatal_failure', async () => {
    const collect = vi.fn(async (_uuid: string) => {})
    _patch.collect_campaigns = collect
    await s.start(); const batch = await s.batch()
    const failed = await s.job({ status: 'failed', error_code: 'token' })
    await s.t.db.query('UPDATE crm_domain_campaigncollectionitem SET job_id = $2 WHERE collection_id = $1', [batch.uuid, failed.uuid])
    const other = await s.t.run(() => create('CampaignAccount', { connection_id: s.connection.uuid, account_id: 'act_456', name: 'other', currency: 'USD', timezone: 'Asia/Shanghai' }))
    await s.t.run(() => create('CampaignCollectionItem', { collection_id: batch.uuid, account_id: other.uuid, date_to: s.day }))
    await s.tick(batch)
    expect(collect).not.toHaveBeenCalled()
    const current = await s.refresh(batch)
    expect(current.status).toBe('blocked')
    expect(current.error_code).toBe('token')
  })

  it('test_exhausted_transient_does_not_stop_remaining_accounts', async () => {
    const collect = vi.fn(async (_uuid: string) => {})
    _patch.collect_campaigns = collect
    await s.start(); const batch = await s.batch()
    const failed = await s.job({ status: 'failed', error_code: 'network' })
    await s.t.db.query('UPDATE crm_domain_campaigncollectionitem SET job_id = $2, attempts = 3 WHERE collection_id = $1', [batch.uuid, failed.uuid])
    const other = await s.t.run(() => create('CampaignAccount', { connection_id: s.connection.uuid, account_id: 'act_456', name: 'other', currency: 'USD', timezone: 'Asia/Shanghai' }))
    const second = await s.t.run(() => create('CampaignCollectionItem', { collection_id: batch.uuid, account_id: other.uuid, date_to: s.day }))
    await s.tick(batch)
    const secondNow = await s.one('SELECT * FROM crm_domain_campaigncollectionitem WHERE id = $1', [second.id])
    expect(secondNow.job_id).not.toBeNull()
    expect(collect.mock.calls).toEqual([[String(secondNow.job_id)]])
    expect((await s.t.db.query('SELECT 1 FROM crm_domain_campaigncoverage')).rows.length).toBe(0)
  })

  // Stale in the prod image too: an Insights-only job (every collection job) reads no conversions, so prod
  // collect_campaigns stores lead_query {} and the published day has website_leads None (campaigns.py 362-363, 492).
  it.skip('test_insights_only_duplicate_rows_exact_amount_no_catalog', () => {})

  it('node_insights_only_duplicate_rows_exact_amount_no_catalog_prod_leads', async () => {
    const { pages } = real(s)
    const job = await s.job({ insights_only: true })
    await s.t.run(() => collect_campaigns(String(job.uuid)))
    expect((await reset(job.uuid)).status).toBe('ready')
    expect(pages).toHaveBeenCalledTimes(1)
    expect(pages.mock.calls[0][0]).toBe('act_123/insights')
    await publishJob(job)
    expect(await count('campaignday')).toBe(1)
    const day = await s.one('SELECT * FROM crm_domain_campaignday')
    expect(String(day.spend)).toBe('0.123456')
    expect(day.source_status).toBe('INSIGHTS')
    expect(day.website_leads).toBeNull()
    expect((await reset(job.uuid)).lead_query).toEqual({})
  })

  it('test_backend_collects_then_authenticated_atomic_publish', async () => {
    real(s)
    expect((await s.start()).status).toBe(202)
    const batch = await s.batch()
    await s.tick(batch)
    expect(await count('campaigncoverage')).toBe(0)
    await s.tick(batch); expect((await s.refresh(batch)).status).toBe('ready')
    expect((await s.action(batch, 'publish')).status).toBe(200)
    expect((await s.action(batch, 'publish')).status).toBe(200)
    expect(await count('campaignday')).toBe(1)
    expect(await count('campaigncoverage')).toBe(1)
  })

  it('test_publication_checks_shared_source_twice_and_rolls_back_on_last_failure', async () => {
    await s.start(); const batch = await s.batch()
    const job = await ready()
    await s.t.db.query('UPDATE crm_domain_campaigncollectionitem SET job_id = $2 WHERE collection_id = $1', [batch.uuid, job.uuid])
    await s.t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'ready' WHERE uuid = $1`, [batch.uuid])
    const per_account = vi.spyOn(MetaClient.prototype, 'verify_read_only')
    const shared = vi.fn()
    shared.mockResolvedValueOnce({ revision: 'a'.repeat(64) }).mockRejectedValueOnce(new MetaError('revision'))
    _patch.MetaClient = class { verify_read_only() { return shared() } } as any
    expect((await s.action(batch, 'publish')).status).toBe(400)
    expect(await count('campaigncoverage')).toBe(0)
    expect((await reset(job.uuid)).status).toBe('ready')
    expect(per_account).not.toHaveBeenCalled()
    shared.mockReset(); shared.mockResolvedValue({ revision: 'a'.repeat(64) })
    expect((await s.action(batch, 'publish')).status).toBe(200)
    expect(shared).toHaveBeenCalledTimes(2)
    expect(per_account).not.toHaveBeenCalled()
  })

  it('test_empty_is_zero_coverage_only_after_complete', async () => {
    real(s, []); await s.start(); const batch = await s.batch()
    await s.tick(batch); await s.tick(batch)
    expect(await count('campaignday')).toBe(0); expect(await count('campaigncoverage')).toBe(0)
    await s.action(batch, 'publish')
    expect(await count('campaigncoverage')).toBe(1)
    expect((await s.t.request('GET', `/api/v1/crm/campaigns/report/?team=${s.team}&from=${s.day}&to=${s.day}`)).json.totals.USD).toBe('0')
  })

  it('test_mid_page_failure_never_publishes_partial_and_retry_only_failed_account', async () => {
    const { pages, row } = real(s)
    pages.mockImplementation((async function* () { yield row; throw new MetaError('network') }) as any)
    await s.start(); const batch = await s.batch(); await s.tick(batch)
    expect(await count('campaigncoverage')).toBe(0)
    expect((await s.refresh(batch)).status).toBe('collecting')
    pages.mockImplementation((async function* () { yield row }) as any)
    await s.tick(batch); await s.tick(batch)
    expect((await s.refresh(batch)).status).toBe('ready'); await s.action(batch, 'publish')
    expect(await count('campaignday')).toBe(1)
  })

  it('test_token_blocks_and_requires_explicit_resume', async () => {
    s.reader.fallback = { error: 'token' }
    await s.start(); const batch = await s.batch(); await s.tick(batch)
    expect((await s.refresh(batch)).status).toBe('blocked')
    await s.tick(batch); expect(s.reader.calls).toBe(1)
    await s.action(batch, 'resume'); await s.tick(batch)
    expect(s.reader.calls).toBe(2)
  })

  it('test_quota_cooldown_persisted_and_not_counted_as_transient_failure', async () => {
    s.reader.fallback = { error: 'rate_limit', retry_after: 900 }
    await s.start(); const batch = await s.batch(); await s.tick(batch)
    const current = await s.refresh(batch)
    expect(current.status).toBe('collecting'); expect(Date.parse(current.retry_at)).toBeGreaterThan(Date.now() + 895_000)
    expect((await s.one('SELECT attempts FROM crm_domain_campaigncollectionitem WHERE collection_id = $1', [batch.uuid])).attempts).toBe(0)
    await s.t.run(() => advance_collection(batch.uuid)); expect(s.reader.calls).toBe(1)
  })

  it('test_three_transient_failures_stop', async () => {
    s.reader.fallback = { error: 'network' }
    await s.start(); const batch = await s.batch()
    for (let i = 0; i < 4; i++) await s.tick(batch)
    expect((await s.refresh(batch)).status).toBe('blocked'); expect(s.reader.calls).toBe(3)
  })

  it('test_restart_lease_and_abandoned_job_recover_without_duplicate_rows', async () => {
    const { get } = real(s); await s.start(); const batch = await s.batch()
    const job = await s.job({ status: 'running', insights_only: true })
    await s.t.db.query('UPDATE crm_domain_campaignreset SET created_at = $2 WHERE uuid = $1', [job.uuid, new Date(Date.now() - 13 * 60_000)])
    await s.t.db.query('UPDATE crm_domain_campaigncollectionitem SET job_id = $2, attempts = 1 WHERE collection_id = $1', [batch.uuid, job.uuid])
    await s.t.db.query('UPDATE crm_domain_campaigncollection SET lease_id = $2, lease_until = $3 WHERE uuid = $1', [batch.uuid, randomUUID(), new Date(Date.now() + 60_000)])
    await s.tick(batch); expect(get).not.toHaveBeenCalled()
    await s.t.db.query('UPDATE crm_domain_campaigncollection SET lease_until = $2 WHERE uuid = $1', [batch.uuid, new Date(Date.now() - 1000)])
    await s.tick(batch); await s.tick(batch); await s.action(batch, 'publish')
    expect(await count('campaignday')).toBe(1)
  })

  it('test_repeat_different_period_scope_and_no_secrets', async () => {
    const first = await s.start(); expect((await s.start()).json.uuid).toBe(first.json.uuid)
    expect((await s.start({ to: plusDays(s.day, 1) })).status).toBe(409)
    const batch = await s.batch()
    s.ctx.employee_uuid = randomUUID()
    expect((await s.action(batch, 'pause')).status).toBe(200)
    expect((await s.action(batch, 'resume')).status).toBe(200)
    expect((await s.start()).status).toBe(409)
    s.ctx.role = 'accountant'; expect((await s.start()).status).toBe(403)
    s.ctx.role = 'leader'; expect((await s.start({ team: s.other_team })).status).toBe(403)
    expect(first.text).not.toContain('payload'); expect(first.text).not.toContain('source_revision')
    expect(first.text).not.toContain('token'); expect(first.text).not.toContain('cookie')
  })

  it('test_ceo_management_is_scoped_and_redacted', async () => {
    await s.start(); const batch = await s.batch()
    s.ctx.employee_uuid = randomUUID(); s.ctx.role = 'ceo'
    const response = await s.action(batch, 'pause')
    expect(response.status).toBe(200)
    expect(response.json).not.toHaveProperty('actor_uuid')
    expect(response.json).not.toHaveProperty('payload')
    expect(response.json.can_cancel).toBe(false)
    s.ctx.teams = []
    expect((await s.action(batch, 'resume')).status).toBe(403)
  })

  it('test_revoked_erp_grant_cannot_publish', async () => {
    s.fake(); await s.start(); const batch = await s.batch(); await s.tick(batch); await s.tick(batch)
    s.t.erp.context = null // patch('crm_domain.identity.fetch_context', side_effect=AuthenticationFailed('revoked'))
    expect((await s.action(batch, 'publish')).status).toBe(403)
    s.t.erp.context = s.ctx
    expect((await s.t.db.query('SELECT 1 FROM crm_domain_campaigncoverage')).rows.length).toBe(0)
  })

  it('test_revision_change_stops_collection_and_publication', async () => {
    s.fake(); await s.start(); const batch = await s.batch()
    await s.t.db.query('UPDATE crm_domain_campaignconnection SET revision = revision + 1, updated_at = now() WHERE uuid = $1', [s.connection.uuid])
    await s.tick(batch); expect((await s.refresh(batch)).status).toBe('blocked'); expect(s.reader.calls).toBe(0)
    expect((await s.action(batch, 'resume')).status).toBe(409)
  })

  it('test_queue_outage_preserves_durable_work', async () => {
    // patch advance_collection.apply_async side_effect=RuntimeError('secret marker') for start and the first Beat run.
    s.t.rt.enqueue = (task) => { if (task === 'crm_domain.advance_collection') throw new Error('secret marker') }
    const saved = s.start
    await s.t.request('POST', URL_, { team: s.team, from: s.day, to: s.day })
    void saved
    const batch = await s.batch(); await s.t.run(() => dispatch_collections())
    const current = await s.refresh(batch)
    expect(current.status).toBe('collecting'); expect(current.error_code).toBe('queue')
    const recovered: unknown[][] = []
    s.t.rt.enqueue = (task, args) => { if (task === 'crm_domain.advance_collection') recovered.push(args) }
    await s.t.run(() => dispatch_collections()); expect(recovered).toEqual([[batch.uuid]])
  })

  it('test_pause_cancel_and_atomic_publish_failure', async () => {
    const { get } = real(s); await s.start(); const batch = await s.batch()
    await s.action(batch, 'pause'); await s.tick(batch); expect(get).not.toHaveBeenCalled()
    await s.action(batch, 'resume'); await s.tick(batch); await s.tick(batch)
    vi.spyOn(_hooks, 'update_or_create_coverage').mockRejectedValue(new Error('QA'))
    expect((await s.action(batch, 'publish')).status).toBe(500) // assertRaises(RuntimeError)
    vi.mocked(_hooks.update_or_create_coverage).mockRestore()
    expect(await count('campaignday')).toBe(0); expect(await count('campaigncoverage')).toBe(0)
    await s.action(batch, 'cancel')
    const jobs = (await s.t.db.query<any>('SELECT status FROM crm_domain_campaignreset')).rows
    expect(jobs.map(j => j.status)).toEqual(['failed'])
  })

  it('test_existing_completed_account_is_skipped', async () => {
    // self.ready() + self.publish(job): a published (complete) snapshot of the same period and source.
    const job = await s.job({ status: 'complete', fetched_at: new Date(), finished_at: new Date() })
    s.reader.calls = 0
    await s.start(); const batch = await s.batch(); await s.tick(batch)
    expect(s.reader.calls).toBe(0); expect((await s.refresh(batch)).status).toBe('ready')
    expect((await s.one('SELECT job_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1', [batch.uuid])).job_id).toBe(job.uuid)
  })

  it('test_changed_names_in_insights_are_rejected', async () => {
    const { row } = real(s)
    real(s, [row, { ...row, campaign_name: 'LINHTX - other' }])
    await s.start(); const batch = await s.batch(); await s.tick(batch)
    const current = await s.refresh(batch)
    expect(current.status).toBe('blocked'); expect(current.error_code).toBe('invalid_data')
    expect(await count('campaigncoverage')).toBe(0)
  })
})

describe('CollectionConcurrencyTests', () => {
  // Needs two real PostgreSQL connections with row locks (PGlite has one).
  it.skip('test_duplicate_start_creates_one_batch_and_one_dispatch', () => {})
})

describe('ClosedAccountCollectionTests', () => {
  let s: Env
  beforeEach(async () => { s = await setUp() })
  const get = () => s.t.request('GET', `${URL_}?team=${s.team}&from=${s.day}&to=${s.day}`)
  const batch_with_closed_account = async (status: string) => {
    expect([201, 202]).toContain((await s.start()).status)
    const batch = await s.batch()
    await s.t.db.query('UPDATE crm_domain_campaigncollection SET status = $2 WHERE uuid = $1', [batch.uuid, status])
    await s.t.db.query('UPDATE crm_domain_campaignaccount SET available = false WHERE uuid = $1', [s.account.uuid])
    return batch
  }

  it('test_finished_batch_with_a_closed_account_is_not_an_error', async () => {
    await batch_with_closed_account('complete')
    const r = await get()
    expect(r.status).toBe(200)
    expect(r.json.collection).toBeNull()
  })

  it('test_open_batch_with_a_closed_account_shows_busy_not_an_error', async () => {
    const batch = await batch_with_closed_account('collecting')
    const r = await get()
    expect(r.status).toBe(200)
    expect(r.json.collection).toBeNull()
    expect(r.json.busy_elsewhere).toBe(true)
    expect((await s.action(batch, 'pause')).status).toBe(403) // actions on it stay refused
  })

  it('test_visible_batch_is_still_shown', async () => {
    expect([201, 202]).toContain((await s.start()).status)
    const r = await get()
    expect(r.status).toBe(200)
    expect(r.json.collection).not.toBeNull()
  })

  it('test_other_team_still_refused', async () => {
    const r = await s.t.request('GET', `${URL_}?team=${s.other_team}&from=${s.day}&to=${s.day}`)
    expect(r.status).toBe(403)
  })
})
