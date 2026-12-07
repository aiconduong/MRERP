// Port of test_current_month.py.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { allowed, bounds, stop_closed } from './current_month.js'
import { MetaClient } from './facebook_client.js'
import { create } from './models.js'

vi.mock('./team_cost_setup.js', () => ({ ensure: async () => {} }))
vi.mock('./snapshot_purge.js', () => ({ purge_after_publication: async () => {} }))
// patch('crm_domain.report_publication.record_publication', side_effect=...): campaigns imports it dynamically.
const pub = vi.hoisted(() => ({ side_effect: null as null | ((...a: unknown[]) => unknown) }))
vi.mock('./report_publication.js', async importOriginal => {
  const orig: any = await importOriginal()
  return { ...orig, record_publication: async (...a: unknown[]) => pub.side_effect ? pub.side_effect(...a) : orig.record_publication(...a) }
})
afterEach(() => { pub.side_effect = null; vi.restoreAllMocks() })

const has = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))
const minusDay = (iso: string) => new Date(Date.parse(iso + 'T00:00:00Z') - 86400_000).toISOString().slice(0, 10)

describe('BoundaryTests', () => {
  it('test_calendar_boundaries', () => {
    for (const [now, good, bad] of [['2027-01-01T00:00:00+00:00', '2027-01-01', '2026-12-31'], ['2028-02-29T10:00:00+00:00', '2028-02-29', '2028-01-31'], ['2026-10-31T17:00:00+00:00', '2026-11-01', '2026-10-31']]) {
      const clock = new Date(now)
      expect(allowed(good, good, clock)).toBe(true)
      expect(allowed(bad, bad, clock)).toBe(false)
      expect(allowed(bad, good, clock)).toBe(false)
    }
  })
})

/** CampaignTests.setUp / job (test_campaigns.py), the parts stop_closed needs. */
async function campaignSetup() {
  const views = await Promise.all([import('./campaign_collection.js'), import('./campaigns.js')])
  const t = await crmTestApp([(app: App) => {
    app.mount('/api/v1/crm/campaigns/collections/', views[0].CollectionsView)
    app.mount('/api/v1/crm/campaigns/collections/<uuid:uuid>/action/', views[0].CollectionActionView)
    app.mount('/api/v1/crm/campaigns/report/', views[1].CampaignReportView)
  }])
  const team = randomUUID(), me = randomUUID(), second = randomUUID()
  // crm_domain.tests.context('leader') narrowed to the own Team, as CampaignTests.setUp does.
  const ctx: Record<string, any> = { employee_uuid: me, role: 'leader', team_uuid: team, company_scope: false,
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }],
    employees: [{ uuid: me, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team },
      { uuid: second, code: 'LINHTX', name: 'Linh', team_uuid: team }] }
  ctx['performance_employees'] = structuredClone(ctx['employees'])
  t.erp.context = ctx
  vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({ revision: 'a'.repeat(64) } as any)
  const s = await t.run(async () => {
    const connection = await create('CampaignConnection', { team_uuid: team })
    const account = await create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_123', name: 'Shared QA', currency: 'USD', timezone: 'Asia/Shanghai' })
    return { connection, account }
  })
  const env = { t, team, me, ctx, ...s, day: '' as string }
  const job = (over: Record<string, unknown> = {}) => t.run(() => create('CampaignReset', { account_id: s.account.uuid, revision: 1, actor_uuid: me, date_from: env.day, date_to: env.day, currency: 'USD', timezone: s.account.timezone, ...over }))
  return { env, job }
}
const one = async (t: CrmTestApp, sql: string, p: unknown[]) => (await t.db.query<any>(sql, p)).rows[0]

describe('StopTests', () => {
  it('test_stop_is_idempotent_preserves_published', async () => {
    const { env, job: mk } = await campaignSetup()
    const { t } = env
    const [first] = await t.run(() => bounds())
    const old = minusDay(first); env.day = old
    const saved = await mk({ status: 'complete' })
    await t.run(() => create('CampaignCoverage', { account_id: env.account.uuid, date: old, reset_id: saved.uuid }))
    const job = await mk({ status: 'running' })
    const batch = await t.run(() => create('CampaignCollection', { connection_id: env.connection.uuid, actor_uuid: env.me, revision: 1, date_from: old, date_to: old, status: 'deferred' }))
    await t.run(() => create('CampaignCollectionItem', { collection_id: batch.uuid, account_id: env.account.uuid, date_to: old, job_id: job.uuid }))
    await t.run(() => create('CampaignSchedule', { connection_id: env.connection.uuid, actor_uuid: env.me, enabled: true, deferred_collection_id: batch.uuid, priority_from: old, priority_to: old }))
    expect(await t.run(() => stop_closed())).toEqual({ collections: 1, jobs: 1 })
    expect(await t.run(() => stop_closed())).toEqual({ collections: 0, jobs: 0 })
    expect((await one(t, 'SELECT status FROM crm_domain_campaignreset WHERE uuid = $1', [saved.uuid])).status).toBe('complete')
    expect((await one(t, 'SELECT error_code FROM crm_domain_campaignreset WHERE uuid = $1', [job.uuid])).error_code).toBe('period_closed')
    expect((await t.db.query('SELECT reset_id FROM crm_domain_campaigncoverage')).rows).toEqual([{ reset_id: saved.uuid }])
    const schedule = await one(t, 'SELECT * FROM crm_domain_campaignschedule WHERE connection_id = $1', [env.connection.uuid])
    expect(schedule.deferred_collection_id).toBeNull()
    expect(schedule.priority_from).toBeNull()
    expect(schedule.state).toBe('waiting')
    const audits = (await t.db.query('SELECT action, kind, object_uuid, reason FROM crm_domain_audit')).rows
    expect(audits).toEqual([{ action: 'campaign.period_closed', kind: 'campaign', object_uuid: batch.uuid, reason: 'Chỉ cập nhật tháng hiện tại' }])
    if (has('./campaigns.ts')) {
      // collect_campaigns(job) must not call the reader for a failed job.
      const { collect_campaigns } = await import('./campaigns.js' as string)
      let called = false
      t.rt.fetch = (async () => { called = true; throw new Error('no network') }) as any
      await t.run(() => collect_campaigns(String(job.uuid))).catch(() => {})
      expect(called).toBe(false)
    }
  })

  it('test_old_create_rejected_but_get_allowed', async () => {
    const { env } = await campaignSetup()
    const { t } = env
    const old = minusDay((await t.run(() => bounds()))[0])
    let result = await t.request('POST', '/api/v1/crm/campaigns/collections/', { team: env.team, from: old, to: old })
    expect(result.status, JSON.stringify(result.json)).toBe(400)
    expect(String(result.json['code'])).toBe('period_closed')
    result = await t.request('GET', '/api/v1/crm/campaigns/report/?' + new URLSearchParams({ team: env.team, from: old, to: old }))
    expect(result.status, JSON.stringify(result.json)).toBe(200)
  })

  it('test_old_resume_and_publish_rejected', async () => {
    const { env } = await campaignSetup()
    const { t } = env
    const old = minusDay((await t.run(() => bounds()))[0])
    for (const [state, action] of [['paused', 'resume'], ['ready', 'publish']]) {
      const batch = await t.run(() => create('CampaignCollection', { connection_id: env.connection.uuid, actor_uuid: env.me, revision: 1, date_from: old, date_to: old, status: state }))
      const response = await t.request('POST', `/api/v1/crm/campaigns/collections/${batch.uuid}/action/`, { action })
      expect(response.status, JSON.stringify(response.json)).toBe(400)
      expect(String(response.json['code'])).toBe('period_closed')
      await t.run(() => stop_closed())
    }
  })

  it('test_standalone_and_cross_month_jobs_stop', async () => {
    const { env, job: mk } = await campaignSetup()
    const { t } = env
    const [first, today] = await t.run(() => bounds())
    const old = minusDay(first); env.day = old
    const jobs: any[] = []
    for (const state of ['queued', 'running', 'ready', 'held']) {
      jobs.push(await mk({ status: state }))
      expect((await t.run(() => stop_closed())).jobs).toBe(1)
    }
    const batch = await t.run(() => create('CampaignCollection', { connection_id: env.connection.uuid, actor_uuid: env.me, revision: 1, date_from: old, date_to: today, status: 'collecting' }))
    expect(await t.run(() => stop_closed())).toEqual({ collections: 1, jobs: 0 })
    for (const job of jobs) expect((await one(t, 'SELECT error_code FROM crm_domain_campaignreset WHERE uuid = $1', [job.uuid])).error_code).toBe('period_closed')
    expect((await one(t, 'SELECT status FROM crm_domain_campaigncollection WHERE uuid = $1', [batch.uuid])).status).toBe('cancelled')
  })

  it('test_rollover_before_commit_rolls_back_publication', async () => {
    const { publish_ready } = await import('./campaigns.js')
    const { env, job: mk } = await campaignSetup()
    const { t } = env
    env.day = (await t.run(() => bounds()))[1]
    // CampaignTests.ready(self)
    const list = ['NV001 - VIT - Book', 'LINHTX_TEST_Book', 'UNKNOWN - private']
    const job = await mk({ status: 'ready', fetched_at: new Date(),
      payload: { catalog: list.map((name, i) => ({ id: String(i + 1), name, status: 'ACTIVE' })), spend: Object.fromEntries(list.map((_, i) => [`${i + 1}:${env.day}`, '12.345678'])) } })
    const real = new Date()
    const first = (await t.run(() => bounds()))[0]
    const [y, m] = first.split('-').map(Number)
    const rollover = new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1))
    let clock = real
    t.rt.now = () => clock
    let recorded = 0
    pub.side_effect = () => { recorded += 1; clock = rollover }
    await expect(t.run(() => publish_ready(job, env.ctx))).rejects.toMatchObject({ status: 400 })
    expect(recorded).toBe(1)
    expect((await one(t, 'SELECT status FROM crm_domain_campaignreset WHERE uuid = $1', [job.uuid])).status).toBe('ready')
    expect((await t.db.query('SELECT 1 FROM crm_domain_campaignday')).rows.length).toBe(0)
    expect((await t.db.query('SELECT 1 FROM crm_domain_campaigncoverage')).rows.length).toBe(0)
  })
})
