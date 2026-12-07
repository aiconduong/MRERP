// Port of identity_domain/test_concurrency.py (RefreshConcurrencyTests). Python runs these only on PostgreSQL
// (real row locks across two connections); the PGlite test database has a single connection, so here they run only
// with TEST_PG_URL (platform/testing_pg.ts), as Python skips them on SQLite. Python's two threads become two calls at
// once, each on its own pooled connection; patch() of accounts.admin / sessions.token_request becomes vi.mock of
// ./provider.js (both modules import them from there).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@mrerp/core'
import { identityTestApp } from '../config/testing.js'
import { makeEmployee, makeUser } from '../platform/testing.js'
import { TEST_PG_URL, type RealPgDb, realPgDb } from '../platform/testing_pg.js'
import { register as registerAuth } from '../mock_identity/urls.js'
import { register as registerOidc } from './urls.js'
import * as provider from './provider.js'
import { operate } from './accounts.js'

vi.mock('./provider.js', async importOriginal => {
  const actual = await importOriginal<typeof import('./provider.js')>()
  return { ...actual, token_request: vi.fn(actual.token_request), introspect: vi.fn(actual.introspect), admin: vi.fn(actual.admin) }
})

const ISSUER = 'http://127.0.0.1:8083/realms/mrerp-pilot'
const OIDC = { identityMode: 'oidc' as const, extra: { MRERP_MOCK_IDENTITY: 'false', MRERP_OIDC_CLIENT_SECRET: 'test-only', MRERP_OIDC_ADMIN_CLIENT_SECRET: 'test-only' } }
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

describe.skipIf(!TEST_PG_URL)('RefreshConcurrencyTests', () => {
  let db: RealPgDb | null = null
  afterEach(async () => { vi.clearAllMocks(); await db?.drop(); db = null })

  it('test_competing_provision_requests_create_one_identity', async () => {
    db = await realPgDb()
    const t = await identityTestApp([registerOidc, app => registerAuth(app)], { config: OIDC, db })
    const employee = await makeEmployee(t.db, { code: 'OIDC-NEW', status: 'official' })
    await t.db.query("INSERT INTO auth_group (name) SELECT 'People Staff' WHERE NOT EXISTS (SELECT 1 FROM auth_group WHERE name = 'People Staff')")
    const remote: any[] = [], creates: string[] = []
    vi.mocked(provider.admin).mockImplementation((async (path: string, data?: any, method?: string) => {
      if (path.startsWith('/users?')) { await sleep(30); return [...remote] }
      if (path === '/users' && method === 'POST') {
        creates.push(data.username)
        remote.push({ id: 'provision-sub', attributes: data.attributes })
      }
      return {}
    }) as any)
    const provision = async () => {
      try {
        const row = (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [employee])).rows[0]
        await t.run(() => operate({ actor: null, employee: row, action: 'provision', username: 'concurrent-new' }))
        return 'success'
      } catch (e) {
        if (e instanceof ApiError) return 'conflict'
        throw e
      }
    }
    const results = await Promise.all([provision(), provision()])
    expect(results.filter(r => r === 'success').length).toBe(1)
    expect(creates).toEqual(['concurrent-new'])
    expect(Number((await t.db.query("SELECT count(*) AS n FROM identity_domain_identitylink WHERE subject = 'provision-sub'")).rows[0].n)).toBe(1)
    const [active] = (await t.db.query(`SELECT u.is_active FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id
      WHERE e.uuid = $1`, [employee])).rows
    expect(active.is_active).toBe(true)
  })

  it('test_two_tabs_refresh_one_time_only', async () => {
    db = await realPgDb()
    const t = await identityTestApp([registerOidc, app => registerAuth(app)], { config: OIDC, db })
    const user = await makeUser(t.db, { username: 'concurrent-identity' })
    await makeEmployee(t.db, { code: 'OIDC-CONCURRENT', userId: user, status: 'official' })
    const [link] = (await t.db.query(`INSERT INTO identity_domain_identitylink (issuer, subject, sync_state, desired_active, user_id)
      VALUES ($1, 'concurrent-sub', 'ready', true, $2) RETURNING subject, issuer`, [ISSUER, user])).rows
    const tokens = await t.run(() => provider.encrypt({ access_token: 'old', refresh_token: 'private', expires_at: 0 }))
    const [record] = (await t.db.query(`INSERT INTO identity_domain_identitysession (id, sid, tokens, created_at, last_seen, revoked, user_id)
      VALUES (gen_random_uuid(), 'concurrent-sid', $1, now(), now(), false, $2) RETURNING id`, [tokens, user])).rows
    vi.mocked(provider.token_request).mockImplementation((async () => { await sleep(100); return { access_token: 'refreshed', expires_in: 300 } }) as any)
    vi.mocked(provider.introspect).mockResolvedValue({ sub: link.subject, iss: link.issuer, active: true } as any)
    await t.client.login(user, { identity_session: record.id })
    // validate_session runs on every authenticated request (the identity middleware), as Python calls it directly.
    const codes = await Promise.all([t.client.get('/api/v1/auth/session/'), t.client.get('/api/v1/auth/session/')].map(p => p.then(r => r.status)))
    expect(codes).toEqual([200, 200])
    expect(provider.token_request).toHaveBeenCalledTimes(1)
  })
})
