// Port of test_campaign_schedule.py (ScheduleTests, PublicationWakeupTests).
// crm_domain.campaigns: real module when ported, otherwise the same stub as campaign_collection.test.ts.
// `patch('crm_domain.campaign_schedule.timezone.now')` freezes the runtime clock (t.rt.now) for the whole call.
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type App, respond } from '@mrerp/core'
import { Retry } from '../../../core/src/extra/crm-campaigns-b-py.js'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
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

const collection = await import('./campaign_collection.js')
const schedule = await import('./campaign_schedule.js')
const { LOCAL, ScheduleView, ScheduleRunView, _patch, defer_for_priority, missing_window, next_due, publish_scheduled_collection, run_schedule, run_schedules } = schedule
void LOCAL
const originalSchedule = { ..._patch }
const originalCollection = { ...collection._patch }
afterEach(() => { Object.assign(_patch, originalSchedule); Object.assign(collection._patch, originalCollection) })

const URL_ = '/api/v1/crm/campaigns/schedule/'
const { ReportFreshnessView } = await import('./report_freshness.js')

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
/** datetime(y, m, d, h, mi, tzinfo=LOCAL) */
const local = (y: number, m: number, d: number, h = 0, mi = 0) => new Date(Date.UTC(y, m - 1, d, h - 7, mi))
const localToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10)

/** CampaignTests.setUp + ScheduleTests helpers. */
async function setUp() {
  const t: CrmTestApp = await crmTestApp([(app: App) => {
    app.mount(URL_, ScheduleView)
    app.mount(URL_ + 'run/', ScheduleRunView)
    app.mount('/api/v1/crm/reports/freshness/', ReportFreshnessView)
  }])
  const ctx = pyContext('leader')
  const team = ctx.teams[0].uuid, other_team = ctx.teams[1].uuid
  ctx.teams = ctx.teams.slice(0, 1)
  const me = ctx.employee_uuid
  ctx.employees.push({ uuid: randomUUID(), code: 'LINHTX', name: 'Linh', team_uuid: team })
  ctx.performance_employees = structuredClone(ctx.employees)
  t.erp.context = ctx
  collection._patch.MetaClient = class { async verify_read_only() { return { revision: 'a'.repeat(64) } } } as any
  const connection = await t.run(() => create('CampaignConnection', { team_uuid: team }))
  const account = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_123', name: 'Shared QA', currency: 'USD', timezone: 'Asia/Shanghai' }))
  const day = plusDays(iso(new Date()), -3)
  const s = {
    t, ctx, team, other_team, me, connection, account, day,
    job: (over: Record<string, unknown> = {}) => t.run(() => create('CampaignReset', { account_id: account.uuid, revision: 1, actor_uuid: me, date_from: day, date_to: day, currency: 'USD', timezone: account.timezone, ...over })),
    ready: async (names?: string[]) => {
      const list = names ?? ['NV001 - VIT - Book', 'LINHTX_TEST_Book', 'UNKNOWN - private']
      return s.job({
        status: 'ready', fetched_at: new Date(),
        payload: { catalog: list.map((name, i) => ({ id: String(i + 1), name, status: 'ACTIVE' })), spend: Object.fromEntries(list.map((_, i) => [`${i + 1}:${day}`, '12.345678'])) },
      })
    },
    save: async (changes: Record<string, unknown> = {}) => {
      _patch.automation_context = async () => ctx
      try { return await t.request('POST', URL_, { team, enabled: true, time: '02:00', version: 0, ...changes }) } finally { _patch.automation_context = originalSchedule.automation_context }
    },
    tick: async () => {
      _patch.automation_context = async () => ctx
      collection._patch.dispatch = async () => {}
      try { await t.run(() => run_schedule(connection.uuid)) } finally {
        _patch.automation_context = originalSchedule.automation_context
        collection._patch.dispatch = originalCollection.dispatch
      }
    },
    row: async () => (await t.db.query<any>('SELECT * FROM crm_domain_campaignschedule')).rows[0],
    batches: async () => (await t.db.query<any>('SELECT * FROM crm_domain_campaigncollection')).rows,
    batch: async (uuid: string) => (await t.db.query<any>('SELECT * FROM crm_domain_campaigncollection WHERE uuid = $1', [uuid])).rows[0],
  }
  return s
}
type Env = Awaited<ReturnType<typeof setUp>>

describe('ScheduleTests', () => {
  let s: Env
  beforeEach(async () => { s = await setUp() })

  it('test_settings_scope_validation_and_version', async () => {
    expect((await s.save()).status).toBe(200)
    expect((await s.save()).status).toBe(409)
    expect((await s.save({ team: s.other_team })).status).toBe(403)
    expect((await s.save({ time: '25:00' })).status).toBe(400)
    s.ctx.role = 'ads'
    expect((await s.save({ version: 1 })).status).toBe(403)
    expect((await s.t.request('GET', `${URL_}?team=${s.team}`)).status).toBe(403)
  })

  it('test_first_day_daily_waits_for_current_month_day', async () => {
    await s.save()
    const due = local(2026, 11, 1, 3)
    await s.t.db.query('UPDATE crm_domain_campaignschedule SET next_run_at = $1', [new Date(due.getTime() - 3 * 86400_000)])
    s.t.rt.now = () => due
    await s.tick(); await s.tick()
    s.t.rt.now = undefined
    expect((await s.batches()).length).toBe(0)
    const row = await s.row()
    expect(Date.parse(row.next_run_at)).toBe(local(2026, 11, 2, 2).getTime())
  })

  it('test_no_duplicate_when_manual_collection_active', async () => {
    await s.save(); await s.t.db.query('UPDATE crm_domain_campaignschedule SET next_run_at = $1', [new Date(Date.now() - 60_000)])
    await s.t.run(() => create('CampaignCollection', { connection_id: s.connection.uuid, actor_uuid: s.me, revision: 1, date_from: s.day, date_to: s.day }))
    await s.tick()
    expect((await s.batches()).length).toBe(1)
    expect((await s.row()).state).toBe('waiting')
  })

  it('test_disabled_pause_and_revocation_do_not_publish', async () => {
    await s.save(); await s.t.db.query('UPDATE crm_domain_campaignschedule SET next_run_at = $1', [new Date(Date.now() - 60_000)])
    await s.tick()
    const [batch] = await s.batches()
    expect((await s.save({ enabled: false, version: 1 })).status).toBe(200)
    expect((await s.batch(batch.uuid)).status).toBe('paused')
    await s.tick(); expect((await s.batch(batch.uuid)).status).toBe('paused')
    await s.t.db.query('UPDATE crm_domain_campaignschedule SET enabled = true')
    await s.t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'ready'`)
    _patch.automation_context = async () => { throw new Error('revoked') }
    const publish = vi.fn(async () => respond(200, {}))
    _patch.collection_action_post = publish
    await s.t.run(() => run_schedule(s.connection.uuid))
    expect(publish).not.toHaveBeenCalled()
    expect((await s.row()).state).toBe('error')
  })

  it('test_ready_publishes_with_fresh_context', async () => {
    await s.save(); await s.t.db.query('UPDATE crm_domain_campaignschedule SET next_run_at = $1', [new Date(Date.now() - 60_000)])
    await s.tick(); await s.t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'ready'`)
    const publish = vi.fn(async (_request: { auth?: any; data: any }, _uuid: string) => respond(200, {}))
    _patch.collection_action_post = publish
    await s.tick(); expect(publish).toHaveBeenCalledTimes(1)
    expect(publish.mock.calls[0][0].auth).toBe(s.ctx)
  })

  it('test_local_next_due', () => {
    const now = local(2026, 10, 26, 1)
    expect(next_due('02:00:00', now).key()).toBe(BigInt(local(2026, 10, 26, 2).getTime()) * 1000n)
    expect(next_due('02:00:00', local(2026, 10, 26, 3)).key()).toBe(BigInt(local(2026, 10, 27, 2).getTime()) * 1000n)
    expect(next_due('02:00:00', now).toString()).toBe('2026-10-26 02:00:00+07:00')
  })

  it('test_interval_immediate_and_month_boundary', async () => {
    const now = local(2026, 11, 1, 0, 5)
    s.t.rt.now = () => now
    expect((await s.save({ mode: 'interval' })).status).toBe(200)
    await s.tick(); await s.tick()
    s.t.rt.now = undefined
    const [batch, ...rest] = await s.batches()
    expect(rest.length).toBe(0)
    expect(String(batch.date_from)).toBe('2026-11-01')
    expect(String(batch.date_to)).toBe('2026-11-01')
    expect(Date.parse((await s.row()).next_run_at)).toBe(now.getTime() + 30 * 60_000)
  })

  it('test_missing_window_uses_coverage_including_zero', async () => {
    const now = '2026-11-15'
    expect(await s.t.run(() => missing_window(s.ctx, s.connection, now))).toEqual(['2026-11-01', '2026-11-07'])
    const job = await s.job({ status: 'complete' })
    await s.t.run(() => create('CampaignCoverage', { account_id: s.account.uuid, date: '2026-11-01', reset_id: job.uuid }))
    expect(await s.t.run(() => missing_window(s.ctx, s.connection, now))).toEqual(['2026-11-02', '2026-11-08'])
  })

  it('test_interval_downtime_prioritizes_recent_and_paused_stays_paused', async () => {
    await s.save({ mode: 'interval' })
    await s.t.db.query('UPDATE crm_domain_campaignschedule SET next_run_at = $1', [new Date(Date.now() - 8 * 86400_000)])
    await s.tick()
    const row = await s.row(); const batch = await s.batch(row.collection_id)
    expect(String(batch.date_to)).toBe(localToday())
    await s.t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'paused' WHERE uuid = $1`, [batch.uuid])
    await s.tick()
    expect((await s.batches()).length).toBe(1)
    expect((await s.row()).state).toBe('paused')
  })

  it('test_interval_backfill_between_recent_runs', async () => {
    await s.save({ mode: 'interval' }); await s.tick()
    let row = await s.row()
    await s.t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'complete' WHERE uuid = $1`, [row.collection_id])
    // Respect the existing 60-second collection throttle.
    await s.t.db.query('UPDATE crm_domain_campaigncollection SET created_at = $1', [new Date(Date.now() - 120_000)])
    await s.tick()
    row = await s.row()
    expect(row.collection_kind).toBe('backfill')
    const batch = await s.batch(row.collection_id)
    expect((Date.parse(batch.date_to) - Date.parse(batch.date_from)) / 86400_000).toBeLessThanOrEqual(6)
  })

  it('test_priority_repair_precedes_next_recent_without_discarding_open_run', async () => {
    await s.save({ mode: 'interval' }); await s.tick()
    const first = (await s.row()).collection_id
    await s.t.db.query('UPDATE crm_domain_campaignschedule SET priority_from = $1, priority_to = $2, next_run_at = $3', [s.day.slice(0, 8) + '01', s.day, new Date(Date.now() - 60_000)])
    await s.tick()
    expect((await s.row()).collection_id).toBe(first)
    await s.t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'complete', created_at = $2 WHERE uuid = $1`, [first, new Date(Date.now() - 120_000)])
    await s.tick()
    const row = await s.row()
    expect(row.collection_kind).toBe('priority')
    const batch = await s.batch(row.collection_id)
    expect(String(batch.date_from)).toBe(s.day.slice(0, 8) + '01')
    // missing_window caps one repair at seven days; later days follow in the next run.
    const weekEnd = plusDays(s.day.slice(0, 8) + '01', 6)
    expect(String(batch.date_to)).toBe(s.day < weekEnd ? s.day : weekEnd)
  })

  it('test_explicit_priority_deferral_preserves_and_resumes_payload', async () => {
    await s.save({ mode: 'interval' }); await s.tick()
    let row = await s.row(); const original = row.collection_id
    await s.t.db.query('UPDATE crm_domain_campaignschedule SET priority_from = $1, priority_to = $2', [s.day.slice(0, 8) + '01', s.day])
    await expect(s.t.run(() => defer_for_priority(s.connection.uuid, s.ctx))).rejects.toMatchObject({ status: 400 })
    const job = await s.ready(['NV001 - VIT - QA']); const payload = job.payload
    await s.t.db.query('UPDATE crm_domain_campaigncollectionitem SET job_id = $2 WHERE collection_id = $1', [original, job.uuid])
    await s.t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'paused', created_at = $2 WHERE uuid = $1`, [original, new Date(Date.now() - 120_000)])
    await s.t.run(() => defer_for_priority(s.connection.uuid, s.ctx))
    let jobNow = (await s.t.db.query<any>('SELECT * FROM crm_domain_campaignreset WHERE uuid = $1', [job.uuid])).rows[0]
    expect(jobNow.status).toBe('held'); expect(jobNow.payload).toEqual(payload)
    await s.tick(); row = await s.row()
    expect(row.collection_kind).toBe('priority'); expect(row.collection_id).not.toBe(original)
    await s.t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'complete' WHERE uuid = $1`, [row.collection_id])
    _patch.missing_window = async () => null
    await s.tick()
    _patch.missing_window = originalSchedule.missing_window
    row = await s.row()
    jobNow = (await s.t.db.query<any>('SELECT * FROM crm_domain_campaignreset WHERE uuid = $1', [job.uuid])).rows[0]
    expect(row.collection_id).toBe(original); expect(row.deferred_collection_id).toBeNull()
    expect((await s.batch(original)).status).toBe('collecting'); expect(jobNow.status).toBe('ready'); expect(jobNow.payload).toEqual(payload)
  })

  it('test_freshness_scope_and_changes', async () => {
    const params = `team=${s.team}&from=${s.day}&to=${s.day}`
    const url = '/api/v1/crm/reports/freshness/?'
    const a = await s.t.request('GET', url + params)
    expect(a.status).toBe(200)
    expect(a.json.version).toBe((await s.t.request('GET', url + params)).json.version)
    const reset = await s.job({ status: 'complete' })
    await s.t.run(() => create('CampaignCoverage', { account_id: s.account.uuid, date: s.day, reset_id: reset.uuid }))
    const b = await s.t.request('GET', url + params)
    expect(a.json.version).not.toBe(b.json.version)
    expect(b.json.data_through).toBe(s.day)
    expect((await s.t.request('GET', `${url}team=${s.other_team}&from=${s.day}&to=${s.day}`)).status).toBe(403)
    expect(JSON.stringify(b.json)).not.toContain('act_123')
  })

  it('test_two_interval_publications_without_browser', async () => {
    const start = Date.now()
    s.t.rt.now = () => new Date(start)
    await s.save({ mode: 'interval' }); await s.tick()
    for (let index = 0; index < 2; index++) {
      const row = await s.row(); const batch = await s.batch(row.collection_id)
      const job = await s.ready(['NV001 - VIT - QA'])
      await s.t.db.query('UPDATE crm_domain_campaignreset SET date_from = $2, date_to = $3 WHERE uuid = $1', [job.uuid, batch.date_from, batch.date_to])
      await s.t.db.query('UPDATE crm_domain_campaigncollectionitem SET job_id = $2 WHERE collection_id = $1', [batch.uuid, job.uuid])
      await s.t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'ready' WHERE uuid = $1`, [batch.uuid])
      s.t.rt.now = () => new Date(start + (index * 31 + 1) * 60_000)
      await s.tick()
      const rowNow = await s.row(), batchNow = await s.batch(batch.uuid)
      expect(batchNow.status).toBe('complete')
      expect(rowNow.last_success_at).not.toBeNull()
      if (index === 0) {
        s.t.rt.now = () => new Date(start + 31 * 60_000)
        await s.tick()
      }
    }
    expect((await s.batches()).filter(b => b.status === 'complete').length).toBe(2)
    expect(Number((await s.t.db.query<any>('SELECT count(*)::int AS n FROM crm_domain_reportpublication')).rows[0].n)).toBeGreaterThanOrEqual(2)
  })

  it('test_ready_publication_uses_existing_outbox_and_no_second_snapshot', async () => {
    await s.save(); await s.t.db.query('UPDATE crm_domain_campaignschedule SET next_run_at = $1', [new Date(Date.now() - 60_000)])
    await s.tick()
    const [batch] = await s.batches()
    const job = await s.ready(['NV001 - QA'])
    await s.t.db.query('UPDATE crm_domain_campaignreset SET date_from = $2, date_to = $3 WHERE uuid = $1', [job.uuid, batch.date_from, batch.date_to])
    await s.t.db.query('UPDATE crm_domain_campaigncollectionitem SET job_id = $2 WHERE collection_id = $1', [batch.uuid, job.uuid])
    await s.t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'ready' WHERE uuid = $1`, [batch.uuid])
    await s.tick()
    expect((await s.batch(batch.uuid)).status).toBe('complete')
    expect((await s.t.db.query('SELECT 1 FROM crm_domain_reportpublication')).rows.length).toBeGreaterThan(0)
    const days = async () => Number((await s.t.db.query<any>('SELECT count(*)::int AS n FROM crm_domain_campaignday')).rows[0].n)
    const count = await days()
    await s.tick(); expect(await days()).toBe(count)
  })
})

describe('PublicationWakeupTests', () => {
  let t: CrmTestApp
  let enqueued: [string, unknown[], any][]
  beforeEach(async () => {
    t = await crmTestApp([])
    enqueued = []
    t.rt.enqueue = (task, args, opts) => { enqueued.push([task, args, opts]) }
  })
  /** A selective schedule pointing at a collection (CampaignSchedule.objects.filter(...).exists() is True). */
  const selective = async (team = randomUUID()) => t.run(async () => {
    const connection = await create('CampaignConnection', { team_uuid: team })
    const batch = await create('CampaignCollection', { connection_id: connection.uuid, actor_uuid: randomUUID(), revision: 1, date_from: '2026-12-01', date_to: '2026-12-01', status: 'complete' })
    await create('CampaignSchedule', { connection_id: connection.uuid, actor_uuid: randomUUID(), enabled: true, mode: 'selective', collection_id: batch.uuid })
    return { connection, batch }
  })

  it('test_busy_publication_is_retried_instead_of_dropped', async () => {
    const { connection, batch } = await selective()
    _patch.run_schedule = async () => false
    await expect(t.run(() => publish_scheduled_collection(connection.uuid, batch.uuid))).rejects.toBeInstanceOf(Retry)
    expect(enqueued).toEqual([['crm_domain.publish_scheduled_collection', [connection.uuid, batch.uuid, { retries: 1 }], { countdown: 2 }]])
  })

  it('test_disabled_or_replaced_batch_does_not_retry', async () => {
    const run = vi.fn(async () => undefined)
    _patch.run_schedule = run
    await t.run(() => publish_scheduled_collection(randomUUID(), randomUUID()))
    expect(run).not.toHaveBeenCalled()
  })

  it('test_each_team_gets_independent_schedule_delivery', async () => {
    const ids = [(await selective()).connection.uuid, (await selective()).connection.uuid, (await selective()).connection.uuid]
    await t.run(() => run_schedules())
    expect(enqueued.map(([task]) => task)).toEqual(['crm_domain.run_one_schedule', 'crm_domain.run_one_schedule', 'crm_domain.run_one_schedule'])
    expect(enqueued.map(([, args]) => (args as string[])[0]).sort()).toEqual([...ids].sort())
  })
})
