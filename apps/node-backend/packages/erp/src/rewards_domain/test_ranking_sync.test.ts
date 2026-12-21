// Port of rewards_domain/test_ranking_sync.py (SyncTests, SnapshotAccessTests, RevenueProjectionTests).
// unittest.mock.patch('rewards_domain.ranking_sync.<name>') becomes the module's _deps seam.
import { atomic, currentDb, makePassword } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { PyOSError } from './kanban_ranking.js'
import type { RankingSnapshot, RankingSyncState } from './models.js'
import { _deps, ingest_changes, revenue_projection, sync_rankings } from './ranking_sync.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

const ads = (month = '2026-10') => Object.fromEntries(['profit', 'ratio'].map(mode => [mode, { month, source: 'facebook_sheet', sort: mode, results: [] }]))
const original = { ..._deps }

async function createSnapshot(t: TestApp, o: Partial<RankingSnapshot> & { month: string }) {
  const row = {
    generation: 1, ads_generation: 0, test_generation: 0, ads_data: {}, test_data: {}, ads_updated_at: null, test_updated_at: null,
    ads_failed: false, test_failed: false, ads_attempts: 0, test_attempts: 0, ads_retry_at: null, test_retry_at: null, ...o,
  } as Record<string, any>
  const keys = Object.keys(row)
  await t.db.query(`INSERT INTO rewards_domain_rankingsnapshot (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
    keys.map(k => (k.endsWith('_data') ? JSON.stringify(row[k]) : row[k])))
}
const snapshot = async (t: TestApp) => (await t.db.query<RankingSnapshot>("SELECT * FROM rewards_domain_rankingsnapshot WHERE month = '2026-10'")).rows[0]
const syncState = async (t: TestApp) => (await t.db.query<RankingSyncState>('SELECT * FROM rewards_domain_rankingsyncstate WHERE id = 1')).rows[0]

describe('SyncTests', () => {
  let t: TestApp
  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.db.query('INSERT INTO rewards_domain_rankingsyncstate (id, cursor, lease_until, error) VALUES (1, 0, NULL, false)')
  })
  afterEach(() => { Object.assign(_deps, original) })

  const ingest = (response: any) => t.run(() => atomic(async () => {
    const state = (await currentDb().query<RankingSyncState>('SELECT * FROM rewards_domain_rankingsyncstate WHERE id = 1')).rows[0]
    await ingest_changes(state, response)
  }))

  it('test_coalesces_events_without_replaying_cursor', async () => {
    await ingest({ cursor: 2, events: [{ id: 1, month: '2026-10' }, { id: 2, month: '2026-10' }] })
    expect((await snapshot(t)).generation).toBe(1)
    await ingest({ cursor: 2, events: [] })
    expect((await snapshot(t)).generation).toBe(1)
    await expect(ingest({ cursor: 1, events: [{ id: 1, month: '2026-10' }] })).rejects.toMatchObject({ name: 'ValueError' })
  })

  async function run_sync(o: { fail_ads?: boolean; fail_test?: boolean; event?: boolean } = {}) {
    const event = o.event ?? true
    _deps.crm_read = async (payload: any) => {
      if (payload.action === 'changes') return { cursor: event ? 1 : payload.after, events: event ? [{ id: 1, month: '2026-10' }] : [] }
      if (o.fail_ads) throw new PyOSError('fixture outage')
      return ads()
    }
    _deps.company_references = async () => ({}) as any
    _deps.kanban_config = () => ({})
    _deps.fetch_projection = async () => { if (o.fail_test) throw new PyOSError(); return {} }
    _deps.aggregate = async () => ({ results: [], total_wins: 3 })
    try { await t.run(() => sync_rankings()) } finally { Object.assign(_deps, original) }
  }

  it('test_failure_keeps_previous_snapshot_other_board_updates_retry_recovers', async () => {
    await createSnapshot(t, { month: '2026-10', ads_data: { old: true }, test_data: { old: true } })
    await run_sync({ fail_test: true })
    let row = await snapshot(t)
    expect(row.ads_generation).toBe(row.generation)
    expect(row.test_data).toEqual({ old: true }); expect(row.test_failed).toBe(true)
    expect(row.test_retry_at).not.toBeNull()
    await t.db.query('UPDATE rewards_domain_rankingsnapshot SET test_retry_at = $1 WHERE id = $2', [new Date(Date.now() - 1000), row.id])
    await run_sync({ event: false })
    row = await snapshot(t)
    expect(row.test_generation).toBe(row.generation)
    expect(row.test_data.total_wins).toBe(3); expect(row.test_failed).toBe(false)
    expect((await syncState(t)).lease_until).toBeNull()
  })

  it('test_ads_outage_does_not_block_test', async () => {
    await run_sync({ fail_ads: true })
    const row = await snapshot(t)
    expect(row.ads_failed).toBe(true); expect(row.test_generation).toBe(row.generation)
  })

  it('test_active_lease_and_backoff_avoid_duplicate_fetch', async () => {
    await t.db.query('UPDATE rewards_domain_rankingsyncstate SET lease_until = $1 WHERE id = 1', [new Date(Date.now() + 60_000)])
    let calls = 0
    _deps.crm_read = async () => { calls += 1; return {} }
    await t.run(() => sync_rankings()); expect(calls).toBe(0)
    await t.db.query('UPDATE rewards_domain_rankingsyncstate SET lease_until = NULL WHERE id = 1')
    await createSnapshot(t, { month: '2026-10', ads_retry_at: new Date(Date.now() + 120_000) as any, test_retry_at: new Date(Date.now() + 120_000) as any })
    _deps.crm_read = async () => { calls += 1; return { events: [], cursor: 0 } }
    await t.run(() => sync_rankings()); expect(calls).toBe(1)
  })

  it('test_cursor_failure_keeps_snapshot_and_retries_pending_source', async () => {
    await createSnapshot(t, { month: '2026-10', ads_generation: 1, ads_data: ads(), test_retry_at: new Date(Date.now() + 120_000) as any })
    _deps.crm_read = async () => { throw new PyOSError() }
    await t.run(() => sync_rankings())
    expect((await syncState(t)).error).toBe(true)
    expect((await snapshot(t)).ads_data).toEqual(ads())
  })
})

describe('SnapshotAccessTests', () => {
  let t: TestApp
  let person: { uuid: string; identity_user_id: number }
  const url = '/api/v1/rewards/ranking-snapshot/?month=2026-10&kind=ads'

  beforeEach(async () => {
    // @override_settings(RANKING_SYNC_ENABLED=True)
    t = await erpTestApp([register], { config: { settings: { RANKING_SYNC_ENABLED: true } } as any })
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
    person = (await t.db.query("SELECT uuid, identity_user_id FROM people_domain_employee WHERE employee_code = 'STF01'")).rows[0]
    await createSnapshot(t, { month: '2026-10', ads_generation: 1, ads_data: ads() })
  })

  it('test_allowed_projection_without_crm_grant_and_no_mutation', async () => {
    await t.client.login(person.identity_user_id)
    const response = await t.client.get(url)
    expect(response.status).toBe(200)
    expect(new Set(Object.keys(response.json))).toEqual(new Set(['data', 'updated_at', 'revision', 'pending', 'stale']))
    expect(response.json.data).toEqual({ ...ads().profit, sort: 'revenue', tiered: true })
    expect(response.headers['cache-control']).toBe('no-store')
    expect((await t.client.post(url)).status).toBe(405)
    expect((await t.client.get(url.replace('2026-10', '2026-99'))).status).toBe(400)
    expect((await t.client.get(url.replace('2026-10', '2026-09'))).json.data).toBeNull()
  })

  it('test_inactive_terminated_and_missing_capability_denied', async () => {
    const user = person.identity_user_id
    for (const mode of ['inactive', 'terminated', 'no_capability']) {
      await t.db.query('UPDATE auth_user SET is_active = $1 WHERE id = $2', [mode !== 'inactive', user])
      await t.db.query('UPDATE people_domain_employee SET employment_status = $1 WHERE uuid = $2', [mode === 'terminated' ? 'terminated' : 'official', person.uuid])
      if (mode === 'no_capability') await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [user])
      await t.client.login(user)
      expect((await t.client.get(url)).status, mode).toBe(403)
    }
  })

  it('test_snapshot_is_not_served_while_sync_is_off', async () => {
    // @override_settings(RANKING_SYNC_ENABLED=False)
    const off = await erpTestApp([register], { db: t.db, config: { settings: { RANKING_SYNC_ENABLED: false } } as any })
    await t.db.query("UPDATE rewards_domain_rankingsnapshot SET generation = 5 WHERE month = '2026-10'")
    await off.client.login(person.identity_user_id)
    const response = await off.client.get(url)
    expect(response.status).toBe(200)
    expect(response.json).toEqual({ data: null, updated_at: null, revision: 0, pending: false, stale: false })
    off.client.logout()
    expect([401, 403]).toContain((await off.client.get(url)).status)
  })

  it('serves the stored timestamps like the DRF JSON encoder', async () => {
    await t.db.query("UPDATE rewards_domain_rankingsnapshot SET ads_updated_at = '2026-10-23 01:02:03.456789+00', generation = 2 WHERE month = '2026-10'")
    await t.db.query('INSERT INTO rewards_domain_rankingsyncstate (id, cursor, lease_until, error) VALUES (1, 0, NULL, true)')
    await t.client.login(person.identity_user_id)
    const response = await t.client.get(url + '&sort=profit')
    expect(response.json).toEqual({ data: { ...ads().profit, tiered: true }, updated_at: '2026-10-23T01:02:03.456789Z', revision: 1, pending: true, stale: true })
  })
})

describe('RevenueProjectionTests', () => {
  it('test_old_snapshot_is_ranked_by_revenue_without_changing_stored_data', () => {
    const payload = {
      sort: 'profit', results: [
        { employee_uuid: 'b', employee_code: 'B', sales: '90', rank: 1 },
        { employee_uuid: 'a', employee_code: 'A', sales: '100', rank: null },
        { employee_uuid: 'c', employee_code: 'C', sales: '100', rank: 2 },
        { employee_uuid: 'd', employee_code: 'D', sales: null, rank: null },
        { employee_uuid: 'e', employee_code: 'E', sales: '0', rank: 3 },
      ],
    }
    const before = structuredClone(payload)
    const result = revenue_projection(payload)
    expect(result.sort).toBe('revenue')
    expect(result.results.map((r: any) => r.employee_code)).toEqual(['A', 'C', 'B', 'E', 'D'])
    expect(result.results.map((r: any) => r.rank)).toEqual([1, 1, 2, 3, null])
    expect(payload).toEqual(before)
  })
})
