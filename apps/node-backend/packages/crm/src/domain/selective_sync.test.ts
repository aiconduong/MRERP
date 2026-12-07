// Port of crm_domain/test_selective_sync.py (SelectiveTests). The setUp/job/ready helpers are CampaignTests' (copied from
// test_campaigns.test.ts, which has its own describe blocks). Patches:
//   patch('crm_domain.campaign_collection.collect_campaigns' / '.dispatch') -> campaign_collection._patch
//   patch('crm_domain.selective_sync.inventory') -> selective_sync._patch.inventory
//   patch('crm_domain.campaigns.cooldown') -> a hook around campaigns.cooldown (facebook_tokens reads it dynamically)
//   patch('crm_domain.campaign_schedule.automation_context') -> campaign_schedule._patch.automation_context
// Two Python tests still expect the seven slots of 11/2026 (2,6,9,13,15,17,20) and one the old 17:00 follow-up; prod now
// runs the thirteen slots of 17/11 + 19/11/2026. Those are skipped with the reason and ported against the current slots.
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { PyDateTime } from '../../../core/src/extra/crm-campaigns-b-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { CollectionActionView } from './campaign_collection.js'
import { ScheduleRunView, ScheduleView } from './campaign_schedule.js'
import { PublishView } from './campaigns.js'
import { MetaClient } from './facebook_client.js'
import { create } from './models.js'
import { LOCAL, _patch as sync_patch, build_batch, inventory, money_check, next_slot, outside_processing_seconds, reconcile_and_publish, tick } from './selective_sync.js'

const hooks = vi.hoisted(() => ({ cooldown: null as null | ((r: string) => Promise<unknown>) }))
vi.mock('./campaigns.js', async (importOriginal) => {
  const real: any = await importOriginal()
  return { ...real, cooldown: (r: string) => (hooks.cooldown ? hooks.cooldown(r) : real.cooldown(r)) }
})
vi.mock('./team_cost_setup.js', () => ({ ensure: async () => {} }))
vi.mock('./snapshot_purge.js', () => ({ purge_after_publication: async () => {} }))

const A64 = 'a'.repeat(64)
const BASE = Date.parse('2026-12-15T05:00:00Z')

function register(app: App) {
  app.mount('/api/v1/crm/campaigns/resets/<uuid:uuid>/publish/', PublishView)
  app.mount('/api/v1/crm/campaigns/collections/<uuid:uuid>/action/', CollectionActionView)
  app.mount('/api/v1/crm/campaigns/schedule/', ScheduleView)
  app.mount('/api/v1/crm/campaigns/schedule/run/', ScheduleRunView)
}

function context(role = 'ceo') {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

const addDay = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10)
/** datetime(y, m, d, hour, minute, tzinfo=LOCAL) */
const local = (y: number, m: number, d: number, hour = 0, minute = 0) =>
  PyDateTime.of(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+07:00`).inZone(7 * 60, LOCAL)
const localDate = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10)

async function fixture() {
  const t = await crmTestApp([register])
  let clock = 0
  t.rt.now = () => new Date(BASE + clock++)
  const ctx = context('leader')
  const f: any = { t, ctx }
  f.team = ctx['teams'][0]['uuid']
  f.other_team = ctx['teams'][1]['uuid']
  ctx['teams'] = ctx['teams'].slice(0, 1)
  f.me = ctx['employee_uuid']
  f.second = randomUUID()
  ctx['employees'].push({ uuid: f.second, code: 'LINHTX', name: 'Linh', team_uuid: f.team })
  ctx['performance_employees'] = structuredClone(ctx['employees'])
  t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
  vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({ revision: A64 } as any)
  const { _patch: collection } = await import('./campaign_collection.js')
  f.dispatch = vi.spyOn(collection, 'dispatch').mockResolvedValue(undefined)
  f.collection = collection
  f.connection = await t.run(() => create('CampaignConnection', { team_uuid: f.team }))
  f.account = await t.run(() => create('CampaignAccount', { connection_id: f.connection.uuid, account_id: 'act_123', name: 'Shared QA', currency: 'USD', timezone: 'Asia/Shanghai' }))
  f.day = addDay(new Date(BASE).toISOString().slice(0, 10), -3)
  f.job = (over: Record<string, any> = {}) => t.run(() => create('CampaignReset', {
    account_id: f.account.uuid, revision: 1, actor_uuid: f.me, date_from: f.day, date_to: f.day, currency: 'USD', timezone: f.account.timezone, ...over,
  }))
  f.ready = async ({ names = null as string[] | null, spend = '12.345678', day = null as string | null } = {}) => {
    const d = day ?? f.day
    const list = names ?? ['NV001 - VIT - Book', 'LINHTX_TEST_Book', 'UNKNOWN - private']
    return f.job({
      status: 'ready', fetched_at: t.rt.now!(), date_from: d, date_to: d,
      payload: { catalog: list.map((name, i) => ({ id: String(i + 1), name, status: 'ACTIVE' })), spend: Object.fromEntries(list.map((_, i) => [`${i + 1}:${d}`, spend])) },
    })
  }
  // SelectiveTests helpers
  f.schedule = () => t.run(() => create('CampaignSchedule', { connection_id: f.connection.uuid, actor_uuid: f.me, enabled: true, mode: 'selective', next_run_at: t.rt.now!() }))
  f.batch = async (job: any = null) => {
    const batch = await t.run(() => create('CampaignCollection', { connection_id: f.connection.uuid, actor_uuid: f.me, revision: 1, date_from: f.day, date_to: f.day, selective: true }))
    await t.run(() => create('CampaignCollectionItem', { collection_id: batch.uuid, account_id: f.account.uuid, date_from: f.day, date_to: f.day, job_id: job?.uuid ?? null }))
    return batch
  }
  f.policy = () => t.run(() => create('CpqcPolicy', {
    team_uuid: f.team, actor_uuid: f.me, date_from: f.day, date_to: f.day, committed_at: t.rt.now!(), inventory_complete: true,
    rules: { mode: 'all_recognized', campaigns: [], accounts: [{ account_id: 'act_123', currency: 'USD', rate: '26250' }] },
  }))
  f.one = async (sql: string, params: unknown[] = []) => (await t.db.query<any>(sql, params)).rows[0]
  f.count = async (table: string, where = 'TRUE', params: unknown[] = []) => Number((await t.db.query(`SELECT count(*)::int AS n FROM crm_domain_${table} WHERE ${where}`, params)).rows[0].n)
  f.collectionRow = (uuid: string) => f.one('SELECT * FROM crm_domain_campaigncollection WHERE uuid = $1', [uuid])
  f.reset = (uuid: string) => f.one('SELECT * FROM crm_domain_campaignreset WHERE uuid = $1', [uuid])
  f.scheduleRow = () => f.one('SELECT * FROM crm_domain_campaignschedule WHERE connection_id = $1', [f.connection.uuid])
  f.saveRow = async (row: any, values: Record<string, unknown>) => {
    Object.assign(row, values)
    const keys = Object.keys(values)
    await t.db.query(`UPDATE crm_domain_campaignschedule SET ${keys.map((k, i) => `"${k}" = $${i + 2}`).join(', ')} WHERE connection_id = $1`,
      [row.connection_id, ...keys.map(k => { const v: any = values[k]; return v instanceof PyDateTime ? v.toDate() : v })])
  }
  f.setBatch = async (batch: any, values: Record<string, unknown>) => {
    Object.assign(batch, values)
    const keys = Object.keys(values)
    await t.db.query(`UPDATE crm_domain_campaigncollection SET ${keys.map((k, i) => `"${k}" = $${i + 2}`).join(', ')} WHERE uuid = $1`,
      [batch.uuid, ...keys.map(k => (k === 'telemetry' ? JSON.stringify(values[k]) : values[k]))])
  }
  f.setReset = async (uuid: string, values: Record<string, unknown>) => {
    const keys = Object.keys(values)
    await t.db.query(`UPDATE crm_domain_campaignreset SET ${keys.map((k, i) => `"${k}" = $${i + 2}`).join(', ')} WHERE uuid = $1`,
      [uuid, ...keys.map(k => (k === 'payload' ? JSON.stringify(values[k]) : values[k]))])
  }
  return f
}

afterEach(() => { vi.restoreAllMocks(); hooks.cooldown = null })

describe('SelectiveTests', () => {
  let f: any, t: CrmTestApp
  beforeEach(async () => { f = await fixture(); t = f.t })

  it('test_invalid_account_releases_schedule_and_retries_next_slot', async () => {
    const { step } = await import('./campaign_collection.js')
    const now = t.rt.now!()
    f.day = localDate(now)
    const row = await f.schedule()
    const failed = await f.job({ status: 'failed', error_code: 'invalid_data', finished_at: now })
    const batch = await f.batch(failed)
    await f.setBatch(batch, { telemetry: { kind: 'slot' } })
    const other = await t.run(() => create('CampaignAccount', { connection_id: f.connection.uuid, account_id: 'act_456', currency: 'USD', timezone: 'Asia/Shanghai' }))
    const other_item = await t.run(() => create('CampaignCollectionItem', { collection_id: batch.uuid, account_id: other.uuid, date_from: f.day, date_to: f.day }))
    await f.saveRow(row, { collection_id: batch.uuid, next_run_at: next_slot(now) })

    vi.spyOn(f.collection, 'collect_campaigns').mockImplementation(async (job_id: any) => {
      await f.setReset(job_id, { status: 'ready', fetched_at: now, payload: { catalog: [], spend: {} } })
    })
    expect(await t.run(() => step(batch))).toBe(true)
    const item = await f.one('SELECT job_id FROM crm_domain_campaigncollectionitem WHERE id = $1', [other_item.id])
    expect((await f.reset(item.job_id)).status).toBe('ready')
    await t.run(() => tick(row, f.ctx, now))
    const after = await f.collectionRow(batch.uuid)
    expect(after.status).toBe('partial')
    expect(after.telemetry['failed_accounts']).toBe(1)
    expect(after.telemetry['reconciliation']['status']).toBe('incomplete')
    expect(row.last_success_at ?? null).toBeNull()
    expect(await f.count('campaigncoverage', 'account_id = $1 AND date = $2', [other.uuid, f.day])).toBeGreaterThan(0)
    expect(await f.count('campaigncoverage', 'account_id = $1 AND date = $2', [f.account.uuid, f.day])).toBe(0)

    vi.spyOn(sync_patch, 'inventory').mockResolvedValue({ [f.account.uuid]: 'rotation', [other.uuid]: 'rotation' })
    await t.run(() => tick(row, f.ctx, row.next_run_at))
    const saved = await f.scheduleRow()
    expect(saved.collection_id).not.toBe(batch.uuid)
    const retried = await f.one('SELECT evidence FROM crm_domain_campaigncollectionitem WHERE collection_id = $1 AND account_id = $2', [saved.collection_id, f.account.uuid])
    expect(retried.evidence['reason']).toBe('retry_account')
  })

  it('test_shared_credential_error_still_blocks_schedule', async () => {
    const { step } = await import('./campaign_collection.js')
    const job = await f.job({ status: 'failed', error_code: 'token' })
    const batch = await f.batch(job)
    await f.setBatch(batch, { telemetry: { kind: 'slot' } })
    const collect = vi.spyOn(f.collection, 'collect_campaigns').mockResolvedValue(undefined)
    await t.run(() => step(batch))
    expect(collect).not.toHaveBeenCalled()
    const after = await f.collectionRow(batch.uuid)
    expect([after.status, after.error_code]).toEqual(['blocked', 'token'])
  })

  it.skip('test_seven_slots_and_month_boundary (stale: prod runs 13 slots since 17/11 + 19/11/2026)', () => {})

  it('test_seven_slots_and_month_boundary (current slots)', () => {
    const at = (hour: number, minute = 0) => local(2026, 10, 31, hour, minute)
    const hm = (d: PyDateTime) => d.isoformat().slice(11, 16)
    for (const [hour, minute, expected] of [[0, 0, '03:00'], [3, 0, '07:30'], [7, 30, '08:00'], [8, 0, '09:00'], [9, 0, '10:00'], [10, 0, '11:00'],
      [11, 0, '13:30'], [13, 0, '13:30'], [13, 30, '14:00'], [14, 0, '15:00'], [15, 0, '16:00'], [16, 0, '17:00'], [17, 0, '20:00'], [20, 0, '23:50']] as const) {
      expect(hm(next_slot(at(hour, minute)))).toBe(expected)
    }
    expect(next_slot(at(23, 50)).isoformat()).toBe('2026-11-01T03:00:00+07:00')
  })

  it('test_timing_accounts_for_overlapping_workers', () => {
    const start = PyDateTime.of(t.rt.now!())
    const end = start.plusSeconds(100)
    const spans = ([[10, 50], [30, 70], [80, 90]] as const).map(([a, b]) => [start.plusSeconds(a).isoformat(), start.plusSeconds(b).isoformat()] as [string, string])
    expect(outside_processing_seconds(start, end.isoformat(), spans)).toBe(30)
  })

  it('test_unknown_priority_and_zero_requires_seven_complete_days', async () => {
    const today = localDate(t.rt.now!())
    expect((await t.run(() => inventory([f.account], today)))[f.account.uuid]).toBe('unknown_history')
    const job = await f.job({ status: 'complete', fetched_at: t.rt.now!() })
    for (let n = 1; n < 8; n++) await t.run(() => create('CampaignCoverage', { account_id: f.account.uuid, date: addDay(today, -n), reset_id: job.uuid }))
    expect((await t.run(() => inventory([f.account], today)))[f.account.uuid]).toBe('rotation')
    await t.run(() => create('CampaignDay', { reset_id: job.uuid, campaign_id: '1', date: addDay(today, -1), name: 'New campaign', spend: '1' }))
    expect((await t.run(() => inventory([f.account], today)))[f.account.uuid]).toBe('recent_spend')
  })

  it.skip('test_slot_periods_and_no_replay_storm (stale: hours 2,6,9,13,15,17,20 are not prod slots since 17/11/2026)', () => {})

  it('test_slot_periods_and_no_replay_storm (current slots)', async () => {
    const row = await f.schedule()
    for (const [hour, minute] of [[3, 0], [7, 30], [8, 0], [9, 0], [10, 0], [11, 0], [13, 30], [14, 0], [15, 0], [16, 0], [17, 0], [20, 0], [23, 50]] as const) {
      const now = local(2026, 11, 3, hour, minute)
      row.next_run_at = now.plusSeconds(-3 * 86400)
      const batch = await t.run(() => build_batch(row, f.ctx, now))
      expect(String(batch.date_to).slice(0, 10)).toBe('2026-11-03')
      expect(String(batch.date_from).slice(0, 10)).toBe([3, 20].includes(hour) && minute === 0 ? '2026-11-02' : '2026-11-03')
      expect(row.next_run_at.key() > now.key()).toBe(true)
      await f.setBatch(batch, { status: 'complete' })
    }
  })

  it.skip('test_next_slot_waits_for_active_slot_and_folds_missed_hours (stale: expects 17:00, the 16:00 slot exists since 19/11/2026)', () => {})

  it('test_next_slot_waits_for_active_slot_and_folds_missed_hours (current slots)', async () => {
    const today = localDate(t.rt.now!())
    const now = PyDateTime.of(`${today}T15:10:00+07:00`).inZone(7 * 60, LOCAL)
    f.day = today
    const row = await f.schedule()
    const batch = await f.batch()
    await f.setBatch(batch, { telemetry: { kind: 'slot', slot: '09:00' } })
    await f.saveRow(row, { collection_id: batch.uuid, next_run_at: PyDateTime.of(`${today}T13:00:00+07:00`) })
    const batch_id = row.collection_id
    await t.run(() => tick(row, f.ctx, now))
    expect(row.collection_id).toBe(batch_id)
    expect(await f.count('campaigncollection')).toBe(1)
    await f.setBatch(batch, { status: 'complete' })
    await t.run(() => tick(row, f.ctx, now))
    expect((await f.collectionRow(row.collection_id)).telemetry['slot']).toBe('15:00')
    expect(PyDateTime.of(row.next_run_at).inZone(7 * 60, LOCAL).isoformat().slice(11, 13)).toBe('16')
    expect(await f.count('campaigncollection')).toBe(2)
  })

  it('test_rotation_all_covered_by_last_slot', async () => {
    const row = await f.schedule()
    const now = local(2026, 11, 3, 20)
    for (let n = 0; n < 10; n++) await t.run(() => create('CampaignAccount', { connection_id: f.connection.uuid, account_id: `act_${200 + n}`, currency: 'USD', timezone: 'Asia/Ho_Chi_Minh' }))
    const all = (await t.db.query<any>('SELECT uuid FROM crm_domain_campaignaccount')).rows
    vi.spyOn(sync_patch, 'inventory').mockResolvedValue(Object.fromEntries(all.map(a => [a.uuid, 'rotation'])))
    row.next_run_at = now
    const batch = await t.run(() => build_batch(row, f.ctx, now))
    expect(await f.count('campaigncollectionitem', 'collection_id = $1', [batch.uuid])).toBe(11)
  })

  it('test_partial_publish_exact_money_and_unknown_preserved', async () => {
    const job = await f.ready(); const batch = await f.batch(job)
    await t.run(() => reconcile_and_publish(batch, f.ctx))
    expect((await f.reset(job.uuid)).status).toBe('complete')
    const spend = (await t.db.query<any>('SELECT spend FROM crm_domain_campaignday')).rows.reduce((s, r) => s.add(PyDecimal.of(String(r.spend))), PyDecimal.of(0))
    expect(spend.eq(PyDecimal.of('37.037034'))).toBe(true)
    expect((await f.one('SELECT evidence FROM crm_domain_campaigncollectionitem WHERE collection_id = $1', [batch.uuid])).evidence['difference']).toBe('0')
    await f.policy()
    const check = await t.run(() => money_check(f.team, f.day, f.day, f.ctx))
    expect(check['status'], JSON.stringify(check)).toBe('matched')
    expect(PyDecimal.of(String(check['unassigned'])).eq(PyDecimal.of('12.345678').mul(26250))).toBe(true)
    expect(PyDecimal.of(String(check['difference'])).eq(0)).toBe(true)
  })

  it('test_bad_source_rolls_back_without_overwriting_coverage', async () => {
    const good = await f.ready(); const old = await f.batch(good)
    await t.run(() => reconcile_and_publish(old, f.ctx))
    await f.setBatch(old, { status: 'complete' })
    const bad = await f.ready()
    await f.setReset(bad.uuid, { payload: { ...bad.payload, spend: { ...bad.payload.spend, [`999:${f.day}`]: '99' } } })
    const batch = await f.batch(bad)
    await expect(t.run(() => reconcile_and_publish(batch, f.ctx))).rejects.toThrow()
    const coverage = (await t.db.query<any>('SELECT reset_id FROM crm_domain_campaigncoverage')).rows
    expect(coverage.length).toBe(1)
    expect(coverage[0].reset_id).toBe(good.uuid)
    expect((await f.reset(bad.uuid)).status).toBe('ready')
    expect(await f.count('campaignday', 'reset_id = $1', [bad.uuid])).toBe(0)
  })

  // Stale in the prod image: ADR-0108 (26/11/2026) gives a Team without a committed rule the default policy (VIT only,
  // USD at the 26250 default box), so Python itself now answers 'matched' for zero spend without a CpqcPolicy row.
  it.skip('test_missing_policy_even_zero_never_claims_match', () => {})

  it('test_missing_policy_even_zero_never_claims_match (ADR-0108 default policy)', async () => {
    const job = await f.ready({ spend: '0' }); const batch = await f.batch(job)
    await t.run(() => reconcile_and_publish(batch, f.ctx))
    const check = await t.run(() => money_check(f.team, f.day, f.day, f.ctx))
    expect([check['status'], check['issues'], check['coverage_complete']]).toEqual(['matched', [], true])
    // A currency without any rate box is still never guessed: the default policy leaves the account out.
    await t.db.query("UPDATE crm_domain_campaignaccount SET currency = 'EUR' WHERE uuid = $1", [f.account.uuid])
    await t.db.query("UPDATE crm_domain_campaignreset SET currency = 'EUR' WHERE uuid = $1", [job.uuid])
    expect((await t.run(() => money_check(f.team, f.day, f.day, f.ctx)))['status']).toBe('incomplete')
  })

  it('test_pause_quota_and_scope_do_not_publish', async () => {
    const job = await f.ready(); const batch = await f.batch(job); const row = await f.schedule()
    await f.saveRow(row, { collection_id: batch.uuid })
    await f.setBatch(batch, { status: 'paused' })
    await t.run(() => tick(row, f.ctx, t.rt.now!()))
    expect(await f.count('campaigncoverage')).toBe(0)
    hooks.cooldown = async () => new Date(t.rt.now!().getTime() + 60_000).toISOString()
    await t.run(() => reconcile_and_publish(batch, f.ctx))
    expect(await f.count('campaigncoverage')).toBe(0)
    hooks.cooldown = null
    await t.db.query('UPDATE crm_domain_campaignaccount SET available = false WHERE uuid = $1', [f.account.uuid])
    await expect(t.run(() => reconcile_and_publish(batch, f.ctx))).rejects.toThrow()
  })

  it('test_direct_publication_cannot_bypass_reconciliation', async () => {
    const job = await f.ready(); const batch = await f.batch(job)
    await f.setBatch(batch, { status: 'ready' })
    expect((await t.request('POST', `/api/v1/crm/campaigns/resets/${job.uuid}/publish/`, {})).status).toBe(409)
    expect((await t.request('POST', `/api/v1/crm/campaigns/collections/${batch.uuid}/action/`, { action: 'publish' })).status).toBe(409)
    expect(await f.count('campaigncoverage')).toBe(0)
  })

  it('test_schedule_permissions_and_no_overlap', async () => {
    await f.schedule()
    const { _patch: schedule } = await import('./campaign_schedule.js')
    const spy = vi.spyOn(schedule, 'automation_context').mockResolvedValue(f.ctx)
    const response = await t.request('POST', '/api/v1/crm/campaigns/schedule/run/', { team: f.team })
    expect(response.status, JSON.stringify(response.json)).toBe(202)
    expect((await t.request('POST', '/api/v1/crm/campaigns/schedule/run/', { team: f.team })).status).toBe(409)
    spy.mockRestore()
    for (const role of ['ads', 'accountant']) {
      f.ctx['role'] = role
      expect((await t.request('GET', `/api/v1/crm/campaigns/schedule/?team=${f.team}`)).status).toBe(403)
    }
    f.ctx['role'] = 'leader'
    expect((await t.request('GET', `/api/v1/crm/campaigns/schedule/?team=${f.other_team}`)).status).toBe(403)
  })

  it('test_finished_run_records_real_elapsed_and_auto_reconciliation', async () => {
    const job = await f.ready(); const batch = await f.batch(job); await f.policy(); const row = await f.schedule()
    await f.saveRow(row, { collection_id: batch.uuid })
    await t.run(() => tick(row, f.ctx, t.rt.now!()))
    const after = await f.collectionRow(batch.uuid)
    expect(after.status).toBe('complete')
    expect(after.telemetry['reconciliation']['status']).toBe('matched')
    expect(after.telemetry['elapsed_seconds']).toBeGreaterThanOrEqual(0)
    expect(after.telemetry).toHaveProperty('priority_seconds')
    expect(after.telemetry).toHaveProperty('publication_seconds')
  })

  it('test_completion_clock_is_taken_after_publication_not_at_tick_start', async () => {
    const job = await f.ready(); const batch = await f.batch(job); const row = await f.schedule()
    await f.saveRow(row, { collection_id: batch.uuid })
    await t.run(() => tick(row, f.ctx, new Date(t.rt.now!().getTime() - 5 * 60_000)))
    expect((await f.collectionRow(batch.uuid)).telemetry['elapsed_seconds']).toBeGreaterThanOrEqual(0)
  })

  it('test_background_yields_then_resumes_without_losing_checkpoint', async () => {
    const row = await f.schedule(); const now = t.rt.now!()
    await f.saveRow(row, { next_run_at: now })
    const batch = await f.batch()
    await f.setBatch(batch, { telemetry: { kind: 'history_audit' } })
    await f.saveRow(row, { collection_id: batch.uuid })
    await t.run(() => tick(row, f.ctx, now))
    let saved = await f.scheduleRow()
    expect((await f.collectionRow(batch.uuid)).status).toBe('deferred')
    expect(saved.deferred_collection_id).toBe(batch.uuid)
    expect(saved.collection_id).not.toBe(batch.uuid)
    await t.db.query("UPDATE crm_domain_campaigncollection SET status = 'complete' WHERE uuid = $1", [saved.collection_id])
    await t.run(() => tick(row, f.ctx, now))
    saved = await f.scheduleRow()
    expect(saved.collection_id).toBe(batch.uuid)
    expect((await f.collectionRow(batch.uuid)).status).toBe('collecting')
    expect(saved.deferred_collection_id).toBeNull()
  })

  it('test_final_credential_failure_rolls_back_all_publication', async () => {
    const job = await f.ready(); const batch = await f.batch(job)
    const verify = vi.spyOn(MetaClient.prototype, 'verify_read_only')
    verify.mockReset()
    verify.mockResolvedValueOnce({ revision: A64 } as any).mockRejectedValueOnce(new Error('revoked'))
    await expect(t.run(() => reconcile_and_publish(batch, f.ctx))).rejects.toThrow()
    expect((await f.reset(job.uuid)).status).toBe('ready')
    expect(await f.count('campaigncoverage')).toBe(0)
    expect(await f.count('campaignday')).toBe(0)
  })

  it('test_legacy_handover_preserves_ready_payload_then_resumes', async () => {
    const row = await f.schedule(); const job = await f.ready(); const batch = await f.batch(job)
    await f.setBatch(batch, { selective: false })
    await f.saveRow(row, { collection_id: batch.uuid })
    await t.run(() => tick(row, f.ctx, t.rt.now!()))
    const saved = await f.scheduleRow()
    expect((await f.collectionRow(batch.uuid)).status).toBe('deferred')
    const held = await f.reset(job.uuid)
    expect(held.status).toBe('held')
    expect(held.payload).toHaveProperty('spend')
    expect((await f.collectionRow(saved.collection_id)).selective).toBe(true)
    await t.db.query("UPDATE crm_domain_campaigncollection SET status = 'complete' WHERE uuid = $1", [saved.collection_id])
    await t.run(() => tick(row, f.ctx, t.rt.now!()))
    expect((await f.reset(job.uuid)).status).toBe('ready')
  })

  it('test_older_ready_job_cannot_replace_newer_coverage', async () => {
    const { publish_ready } = await import('./campaigns.js')
    const old = await f.ready({ spend: '10' })
    await f.setReset(old.uuid, { fetched_at: new Date(t.rt.now!().getTime() - 3600_000), status: 'held' })
    const fresh = await f.ready({ spend: '12' })
    expect((await t.run(() => publish_ready(fresh, f.ctx))).status).toBe(200)
    await f.setReset(old.uuid, { status: 'ready' })
    expect((await t.run(() => publish_ready(old, f.ctx))).status).toBe(200)
    const coverage = (await t.db.query<any>('SELECT reset_id FROM crm_domain_campaigncoverage')).rows
    expect(coverage.length).toBe(1)
    expect(coverage[0].reset_id).toBe(fresh.uuid)
    expect(await f.count('campaignday', 'reset_id = $1', [old.uuid])).toBeGreaterThan(0)
  })
})
