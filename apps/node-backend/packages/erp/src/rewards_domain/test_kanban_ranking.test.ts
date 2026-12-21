// Port of rewards_domain/test_kanban_ranking.py (KanbanRankingTests). unittest.mock.patch of load_config /
// fetch_projection becomes the module's _deps seam; time.time() and urllib become t.rt.now and t.rt.fetch.
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makePassword } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { PyOSError, _deps, aggregate, fetch_projection, load_config as real_load } from './kanban_ranking.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

describe('KanbanRankingTests', () => {
  let t: TestApp
  let employee: { uuid: string; identity_user_id: number }
  let other: { uuid: string }
  let workspace: string, workspace2: string
  let config: any, data: any
  const url = '/api/v1/rewards/test-leaderboard/?month=2026-10'

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
    employee = (await t.db.query("SELECT uuid, identity_user_id FROM people_domain_employee WHERE employee_code = 'STF01'")).rows[0]
    other = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'OTH01'")).rows[0]
    const teams = (await t.db.query<{ uuid: string }>('SELECT uuid FROM people_domain_team ORDER BY name')).rows
    workspace = randomUUID(); workspace2 = randomUUID()
    config = { authors: { 1: employee.uuid, 2: other.uuid }, workspaces: { [workspace]: teams[0].uuid, [workspace2]: teams[1].uuid } }
    data = { version: 1, month: '2026-10', configured: true, generated_at: '2026-10-23T00:00:00Z', cards: [] }
  })
  afterEach(() => { _deps.load_config = real_load; _deps.fetch_projection = fetch_projection })

  const card = (author = '1', ws: string | null = null, status = 'ready') =>
    ({ card_id: randomUUID(), board_id: randomUUID(), workspace_id: ws ?? workspace, author_id: author, status })

  async function get() {
    _deps.load_config = () => config
    _deps.fetch_projection = async () => data
    try { return await t.client.get(url) } finally { _deps.load_config = real_load; _deps.fetch_projection = fetch_projection }
  }

  it('test_aggregate_uuid_across_teams_dedupe_and_ties', async () => {
    const first = card()
    data.cards = [first, structuredClone(first), card('1', workspace2), card('2'), card('2')]
    const result: any = await t.run(() => aggregate(data, config, '2026-10'))
    expect(result.total_wins).toBe(4)
    expect(result.results.map((r: any) => r.rank)).toEqual([1, 1])
    expect(result.results.length).toBe(2)
    const mine = result.results.find((r: any) => r.employee_uuid === employee.uuid)
    expect(mine.teams.length).toBe(2)
  })

  it('test_equal_wins_lower_cost_per_win_ranks_first', async () => {
    // User 16/12/2026: "nếu cùng mã win thì phân dựa trên chi phí thấp" — cost per win code from the Trello card.
    data.cards = [{ ...card('1'), cost: 3_000_000 }, { ...card('1'), cost: 1_000_000 }, { ...card('2'), cost: 1_500_000 }, { ...card('2'), cost: 500_000 }]
    const result: any = await t.run(() => aggregate(data, config, '2026-10'))
    expect(result.results.map((r: any) => [r.employee_uuid, r.rank, r.cost_per_win, r.test_cost])).toEqual([
      [other.uuid, 1, 1_000_000, 2_000_000], [employee.uuid, 2, 2_000_000, 4_000_000]])
  })

  it('test_more_wins_beat_lower_cost_and_missing_cost_goes_last_on_ties', async () => {
    data.cards = [card('1'), card('1'), { ...card('2'), cost: 1 }]
    let result: any = await t.run(() => aggregate(data, config, '2026-10'))
    expect(result.results.map((r: any) => [r.employee_uuid, r.rank, r.cost_per_win])).toEqual([[employee.uuid, 1, null], [other.uuid, 2, 1]])
    data.cards = [card('1'), { ...card('2'), cost: 900 }]
    result = await t.run(() => aggregate(data, config, '2026-10'))
    expect(result.results.map((r: any) => [r.employee_uuid, r.rank])).toEqual([[other.uuid, 1], [employee.uuid, 2]])
    data.cards = [card('1'), card('2')]
    result = await t.run(() => aggregate(data, config, '2026-10'))
    expect(result.results.map((r: any) => r.rank)).toEqual([1, 1])
  })

  it('test_invalid_cost_is_rejected', async () => {
    for (const cost of [-1, 'a', Number.NaN, 2e12]) {
      data.cards = [{ ...card('1'), cost }]
      await expect(t.run(() => aggregate(data, config, '2026-10'))).rejects.toThrow('invalid cost')
    }
  })

  it('test_pending_not_counted_and_source_team_not_current_team', async () => {
    data.cards = [card(), card('1', null, 'multiple_authors'), card('unknown'), card('1', randomUUID())]
    const result: any = await t.run(() => aggregate(data, config, '2026-10'))
    expect(result.total_wins).toBe(1)
    expect(result.pending_count).toBe(3)
    expect(result.results[0].teams[0].team_uuid).toBe(config.workspaces[workspace])
  })

  it('test_read_allowed_without_crm_or_kanban_grant_and_redacted', async () => {
    await t.client.login(employee.identity_user_id)
    data.cards = [card()]
    const response = await get()
    expect(response.status).toBe(200)
    expect(response.text).not.toContain('author_id')
    expect(response.text).not.toContain('card_id')
    expect(response.text).not.toContain('workspace_id')
    expect(response.headers['cache-control']).toBe('no-store')
    expect((await t.client.post(url)).status).toBe(405)
  })

  it('test_actor_gates_and_own_scope_cannot_be_overridden', async () => {
    const user = employee.identity_user_id
    for (const mode of ['inactive', 'terminated', 'no_capability']) {
      await t.db.query('UPDATE auth_user SET is_active = $1 WHERE id = $2', [mode !== 'inactive', user])
      await t.db.query('UPDATE people_domain_employee SET employment_status = $1 WHERE uuid = $2', [mode === 'terminated' ? 'terminated' : 'official', employee.uuid])
      if (mode === 'no_capability') await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [user])
      await t.client.login(user)
      expect((await get()).status, mode).toBe(403)
    }
  })

  it('test_source_failure_and_invalid_projection_never_become_zero', async () => {
    await t.client.login(employee.identity_user_id)
    _deps.load_config = () => { throw new PyOSError('fixture') }
    const failed = await t.client.get(url)
    expect(failed.status).toBe(503)
    expect(failed.json).toMatchObject({ code: 'kanban_unavailable', detail: 'Không tải được bảng Test từ MREKANBAN. Vui lòng thử lại.' })
    _deps.load_config = real_load
    data.month = '2026-09'
    expect((await get()).status).toBe(503)
    expect((await t.client.get(url.replace('2026-10', 'invalid'))).status).toBe(400)
  })

  it('test_signed_request_accepts_small_clock_skew_without_extending_lifetime', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const directory = mkdtempSync(join(tmpdir(), 'kanban-key-'))
    try {
      const path = join(directory, 'key.pem')
      writeFileSync(path, privateKey.export({ format: 'pem', type: 'pkcs8' }))
      const cfg = { origin: 'https://fixture.invalid', key_id: 'fixture', private_key_path: path }
      let request: { url: string; headers: Record<string, string> } | null = null
      t.rt.now = () => new Date(1000 * 1000)
      t.rt.fetch = (async (input: any, init: any) => {
        request = { url: String(input), headers: init.headers }
        return new Response('{}', { status: 200 })
      }) as typeof fetch
      await t.run(() => fetch_projection(cfg, '2026-10'))
      const token = request!.headers.Authorization.replace(/^Bearer /, '')
      const [h, p, s] = token.split('.')
      expect(verify(null, Buffer.from(`${h}.${p}`), createPublicKey(publicKey.export({ format: 'pem', type: 'spki' })), Buffer.from(s, 'base64url'))).toBe(true)
      const header = JSON.parse(Buffer.from(h, 'base64url').toString())
      expect(header).toEqual({ alg: 'EdDSA', kid: 'fixture', typ: 'JWT' })
      const claims = JSON.parse(Buffer.from(p, 'base64url').toString())
      // jwt.decode at clock 999 accepts it: iat <= 999 < exp, audience and issuer match.
      expect(claims.iat).toBeLessThanOrEqual(999)
      expect(claims.exp).toBeGreaterThan(999)
      expect(claims.aud).toBe('mrekanban-test-ranking')
      expect(claims.iss).toBe('mrerp-test-ranking')
      expect(claims.exp).toBeLessThanOrEqual(1030)
      expect(claims.exp - claims.iat).toBeLessThanOrEqual(30)
      expect(claims.target).toBe('/mrekanban/api/test-ranking/?month=2026-10')
      expect(request!.url).toBe('https://fixture.invalid/mrekanban/api/test-ranking/?month=2026-10')
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
