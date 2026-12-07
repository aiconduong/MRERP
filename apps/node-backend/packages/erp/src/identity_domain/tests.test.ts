// Port of identity_domain/tests.py (IdentityTests): local OIDC pilot. Python's mock.patch of provider functions
// becomes vi.mock of ./provider.js with spies that run the real code unless a test overrides them.
import { existsSync } from 'node:fs'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@mrerp/core'
import { type TestApp, makeEmployee, makeUser } from '../platform/testing.js'
import { clientSession, identityTestApp } from '../config/testing.js'
import { register as registerAuth } from '../mock_identity/urls.js'
import { register as registerOidc } from './urls.js'
import * as provider from './provider.js'
import { operate } from './accounts.js'
import { safe_next } from './views.js'
import { IdentityLogFilter } from './log_filter.js'

vi.mock('./provider.js', async importOriginal => {
  const actual = await importOriginal<typeof import('./provider.js')>()
  return { ...actual, token_request: vi.fn(actual.token_request), decode: vi.fn(actual.decode), introspect: vi.fn(actual.introspect), admin: vi.fn(actual.admin) }
})

const has = (rel: string) => existsSync(new URL(rel, import.meta.url))
const ISSUER = 'http://127.0.0.1:8083/realms/mrerp-pilot'
const OIDC = { identityMode: 'oidc' as const, extra: { MRERP_MOCK_IDENTITY: 'false', MRERP_OIDC_CLIENT_SECRET: 'test-only', MRERP_OIDC_ADMIN_CLIENT_SECRET: 'test-only' } }

describe('IdentityTests', () => {
  let t: TestApp
  let user: number
  let employee: string
  let link: { id: number; subject: string; issuer: string }

  beforeEach(async () => {
    vi.mocked(provider.token_request).mockReset().mockImplementation((await vi.importActual<typeof provider>('./provider.js')).token_request)
    vi.mocked(provider.decode).mockReset().mockImplementation((await vi.importActual<typeof provider>('./provider.js')).decode)
    vi.mocked(provider.introspect).mockReset().mockImplementation((await vi.importActual<typeof provider>('./provider.js')).introspect)
    vi.mocked(provider.admin).mockReset().mockImplementation((await vi.importActual<typeof provider>('./provider.js')).admin)
    t = await identityTestApp([registerOidc, app => registerAuth(app)], { config: OIDC })
    user = await makeUser(t.db, { username: 'identity.test' })
    employee = await makeEmployee(t.db, { code: 'IDENTITY-1', userId: user })
    link = (await t.db.query(`INSERT INTO identity_domain_identitylink (issuer, subject, sync_state, desired_active, user_id)
      VALUES ($1, 'subject-1', 'ready', true, $2) RETURNING id, subject, issuer`, [ISSUER, user])).rows[0]
    t.rt.fetch = (async () => { throw new Error('no network in tests') }) as any
  })
  afterEach(() => vi.clearAllMocks())

  const employeeRow = async (uuid = employee) => (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [uuid])).rows[0]

  async function authenticate() {
    const id = randomUUID()
    const tokens = await t.run(() => provider.encrypt({ access_token: 'private-access', refresh_token: 'private-refresh', id_token: 'private-id', expires_at: Date.now() / 1000 + 300 }))
    await t.db.query(`INSERT INTO identity_domain_identitysession (id, sid, tokens, created_at, last_seen, revoked, user_id) VALUES ($1, 'sid-1', $2, now(), now(), false, $3)`, [id, tokens, user])
    await t.client.login(user, { identity_session: id })
    return { id, sid: 'sid-1' }
  }

  const sessionRow = async (id: string) => (await t.db.query('SELECT * FROM identity_domain_identitysession WHERE id = $1', [id])).rows[0]

  it('test_anonymous_session_declares_oidc_without_personas', async () => {
    const response = await t.client.get('/api/v1/auth/session/')
    expect(response.status).toBe(200)
    expect(response.json.auth_method).toBe('oidc')
    expect(response.json).not.toHaveProperty('debug_personas')
    expect(response.json.debug_available).toBe(false)
  })

  it('test_mock_login_is_not_available', async () => {
    expect((await t.client.post('/api/v1/auth/login/', { username: 'ceo.demo', password: 'x' })).status).toBe(404)
  })

  it('test_safe_redirects', () => {
    for (const value of ['https://evil.example', '//evil.example', '/\\evil.example', '/\nevil', 'http://[invalid']) expect(safe_next(value)).toBe('/')
    expect(safe_next('/crm/orders?search=a')).toBe('/crm/orders?search=a')
  })

  it('test_start_uses_pkce_and_unique_state', async () => {
    const response = await t.client.get('/api/v1/auth/oidc/start/?next=/crm/orders')
    expect(response.status).toBe(302)
    expect(response.headers.location).toContain('code_challenge_method=S256')
    expect(response.headers.location).not.toContain('client_secret')
    expect(Object.keys((await clientSession(t)).oidc_pending).length).toBe(1)
  })

  it('test_bad_callback_does_not_exchange_code', async () => {
    const response = await t.client.get('/api/v1/auth/oidc/callback/?state=wrong&code=bad')
    expect(response.headers.location).toContain('login_error=invalid')
    expect(provider.token_request).not.toHaveBeenCalled()
  })

  it('test_callback_maps_only_explicit_subject_and_consumes_state', async () => {
    await t.client.get('/api/v1/auth/oidc/start/?next=/crm/orders')
    const [state, attempt] = Object.entries<any>((await clientSession(t)).oidc_pending)[0]
    vi.mocked(provider.token_request).mockResolvedValue({ access_token: 'private', refresh_token: 'refresh', id_token: 'id', expires_in: 300 })
    vi.mocked(provider.decode).mockResolvedValue({ sub: 'subject-1', nonce: attempt.nonce, sid: 'kc-sid' })
    const response = await t.client.get(`/api/v1/auth/oidc/callback/?state=${encodeURIComponent(state)}&code=one-time`)
    expect(response.headers.location.endsWith('/crm/orders')).toBe(true)
    expect((await t.db.query('SELECT count(*)::int AS n FROM identity_domain_identitysession')).rows[0].n).toBe(1)
    expect(response.text + JSON.stringify(response.headers)).not.toContain('private')
    await t.client.get(`/api/v1/auth/oidc/callback/?state=${encodeURIComponent(state)}&code=one-time`)
    expect(provider.token_request).toHaveBeenCalledTimes(1)
  })

  it('test_unknown_subject_is_not_auto_created', async () => {
    await t.client.get('/api/v1/auth/oidc/start/')
    const [state, attempt] = Object.entries<any>((await clientSession(t)).oidc_pending)[0]
    vi.mocked(provider.token_request).mockResolvedValue({ id_token: 'id' })
    vi.mocked(provider.decode).mockResolvedValue({ sub: 'unknown', nonce: attempt.nonce, preferred_username: 'identity.test' })
    const response = await t.client.get(`/api/v1/auth/oidc/callback/?state=${encodeURIComponent(state)}&code=x`)
    expect(response.headers.location).toContain('login_error=invalid')
    expect((await t.db.query('SELECT count(*)::int AS n FROM auth_user')).rows[0].n).toBe(1)
  })

  it('test_authenticated_context_and_debug_denial', async () => {
    await authenticate()
    vi.mocked(provider.introspect).mockResolvedValue({ sub: link.subject, iss: link.issuer, active: true })
    const response = await t.client.get('/api/v1/auth/session/')
    expect(response.status).toBe(200)
    expect(JSON.stringify(response.json)).not.toContain('private')
    expect((await t.client.post('/api/v1/auth/debug/switch/', { username: 'ceo.demo' })).status).toBe(404)
  })

  it.skipIf(!has('../recruitment_domain/public_urls.ts'))('test_idp_outage_fails_closed_but_public_careers_works', async () => {
    const { register: publicRecruitment } = await import('../recruitment_domain/public_urls.js' as string)
    const n = await identityTestApp([registerOidc, app => registerAuth(app), publicRecruitment], { db: t.db, config: OIDC })
    n.rt.fetch = t.rt.fetch
    vi.mocked(provider.introspect).mockRejectedValue(new provider.IdentityUnavailable())
    const id = randomUUID()
    const tokens = await t.run(() => provider.encrypt({ access_token: 'private-access', refresh_token: 'private-refresh', id_token: 'private-id', expires_at: Date.now() / 1000 + 300 }))
    await t.db.query(`INSERT INTO identity_domain_identitysession (id, sid, tokens, created_at, last_seen, revoked, user_id) VALUES ($1, 'sid-1', $2, now(), now(), false, $3)`, [id, tokens, user])
    await n.client.login(user, { identity_session: id })
    expect((await n.client.get('/api/v1/auth/session/')).status).toBe(503)
    expect((await n.client.get('/api/v1/public/recruitment/openings/')).status).toBe(200)
  })

  it('test_idp_outage_fails_closed (session part)', async () => {
    await authenticate()
    vi.mocked(provider.introspect).mockRejectedValue(new provider.IdentityUnavailable())
    const r = await t.client.get('/api/v1/auth/session/')
    expect(r.status).toBe(503)
    expect(r.json).toEqual({ detail: 'Chưa kết nối được dịch vụ đăng nhập. Thử lại sau.', code: 'identity_unavailable' })
  })

  it('test_idle_and_max_session_age', async () => {
    const record = await authenticate()
    await t.db.query("UPDATE identity_domain_identitysession SET last_seen = now() - interval '31 minutes' WHERE id = $1", [record.id])
    expect((await t.client.get('/api/v1/auth/session/')).status).toBe(401)
    await t.db.query("UPDATE identity_domain_identitysession SET last_seen = now(), created_at = now() - interval '9 hours' WHERE id = $1", [record.id])
    expect((await t.client.get('/api/v1/auth/session/')).status).toBe(401)
    expect(provider.introspect).not.toHaveBeenCalled()
  })

  it('test_terminated_employee_denied', async () => {
    await authenticate()
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [employee])
    expect((await t.client.get('/api/v1/auth/session/')).status).toBe(403)
    expect(provider.introspect).not.toHaveBeenCalled()
  })

  it('test_refresh_tokens_remain_server_side', async () => {
    const record = await authenticate()
    await t.db.query('UPDATE identity_domain_identitysession SET tokens = $1 WHERE id = $2',
      [await t.run(() => provider.encrypt({ access_token: 'old', refresh_token: 'old-refresh', expires_at: 0 })), record.id])
    vi.mocked(provider.token_request).mockResolvedValue({ access_token: 'new-private', refresh_token: 'new-refresh', expires_in: 300 })
    vi.mocked(provider.introspect).mockResolvedValue({ sub: link.subject, iss: link.issuer, active: true })
    const response = await t.client.get('/api/v1/auth/session/')
    expect(response.status).toBe(200)
    expect(JSON.stringify(response.json)).not.toContain('new-private')
    const row = await sessionRow(record.id)
    expect((await t.run(() => provider.decrypt(row.tokens))).access_token).toBe('new-private')
  })

  it('test_backchannel_logout_and_replay', async () => {
    const record = await authenticate()
    vi.mocked(provider.decode).mockResolvedValue({ sub: link.subject, sid: record.sid, jti: 'logout-1', iat: Date.now() / 1000, events: { 'http://schemas.openid.net/event/backchannel-logout': {} } })
    for (let i = 0; i < 2; i++) expect((await t.client.post('/api/v1/auth/oidc/backchannel-logout/', { logout_token: 'signed' })).status).toBe(204)
    const row = await sessionRow(record.id)
    expect(row.revoked).toBe(true)
    expect(row.tokens).toBe('')
  })

  it('test_jwt_signature_issuer_audience_expiry', async () => {
    const actual = await vi.importActual<typeof provider>('./provider.js')
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const jwk: any = publicKey.export({ format: 'jwk' })
    jwk.kid = 'test-key'
    t.rt.fetch = (async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })) as any
    const now = Math.floor(Date.now() / 1000)
    const base = { iss: link.issuer, aud: 'mrerp-web', iat: now, exp: now + 60, sub: link.subject }
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
    const encoded = (payload: object, alg = 'RS256') => {
      const input = `${b64({ alg, typ: 'JWT', kid: 'test-key' })}.${b64(payload)}`
      const signature = alg === 'RS256' ? sign('sha256', Buffer.from(input), privateKey) : Buffer.from('wrong-key-signature')
      return `${input}.${signature.toString('base64url')}`
    }
    expect((await t.run(() => actual.decode(encoded(base)))).sub).toBe(link.subject)
    for (const changed of [{ iss: 'https://evil.example' }, { aud: 'other' }, { exp: now - 30 }]) {
      await expect(t.run(() => actual.decode(encoded({ ...base, ...changed })))).rejects.toBeInstanceOf(provider.InvalidIdentity)
    }
    await expect(t.run(() => actual.decode(encoded(base, 'HS256')))).rejects.toBeInstanceOf(provider.InvalidIdentity)
  })

  it('test_lock_failure_preserves_local_denial', async () => {
    vi.mocked(provider.admin).mockRejectedValue(new provider.IdentityUnavailable())
    const record = await authenticate()
    await expect(t.run(async () => operate({ actor: null, employee: await employeeRow(), action: 'lock' }))).rejects.toBeInstanceOf(provider.IdentityUnavailable)
    expect((await t.db.query('SELECT is_active FROM auth_user WHERE id = $1', [user])).rows[0].is_active).toBe(false)
    expect((await sessionRow(record.id)).revoked).toBe(true)
    expect((await t.db.query('SELECT sync_state FROM identity_domain_identitylink WHERE id = $1', [link.id])).rows[0].sync_state).toBe('retry_required')
    expect((await t.db.query('SELECT status FROM identity_domain_accountoperation ORDER BY created_at DESC LIMIT 1')).rows[0].status).toBe('retry_required')
  })

  it('test_unlock_failure_does_not_enable_account', async () => {
    vi.mocked(provider.admin).mockRejectedValue(new provider.IdentityUnavailable())
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [user])
    await expect(t.run(async () => operate({ actor: null, employee: await employeeRow(), action: 'unlock' }))).rejects.toBeInstanceOf(provider.IdentityUnavailable)
    expect((await t.db.query('SELECT is_active FROM auth_user WHERE id = $1', [user])).rows[0].is_active).toBe(false)
  })

  it('test_provision_conflicting_username_not_linked', async () => {
    const target = await makeEmployee(t.db, { code: 'NEW', status: 'probation' })
    vi.mocked(provider.admin).mockResolvedValue([{ id: 'someone-else', attributes: {} }])
    await expect(t.run(async () => operate({ actor: null, employee: await employeeRow(target), action: 'provision', username: 'new.person' }))).rejects.toBeInstanceOf(provider.IdentityUnavailable)
    const row = await employeeRow(target)
    expect((await t.db.query('SELECT is_active FROM auth_user WHERE id = $1', [row.identity_user_id])).rows[0].is_active).toBe(false)
    expect((await t.db.query('SELECT subject FROM identity_domain_identitylink WHERE user_id = $1', [row.identity_user_id])).rows[0].subject.startsWith('pending:')).toBe(true)
  })

  it.skipIf(!has('../people_domain/identity_adapter.ts'))('test_provision_retry_reuses_matching_subject', async () => {
    const target = await makeEmployee(t.db, { code: 'NEW', status: 'probation' })
    vi.mocked(provider.admin).mockRejectedValue(new provider.IdentityUnavailable())
    await expect(t.run(async () => operate({ actor: null, employee: await employeeRow(target), action: 'provision', username: 'new.person' }))).rejects.toBeInstanceOf(provider.IdentityUnavailable)
    vi.mocked(provider.admin).mockReset().mockImplementation(async (path: string = '') => (path.startsWith('/users?') ? [{ id: 'new-subject', attributes: { mrerp_employee_uuid: [target] } }] : {}) as any)
    const [result, password] = await t.run(async () => operate({ actor: null, employee: await employeeRow(target), action: 'provision', username: 'new.person' }))
    const account = (await t.db.query('SELECT * FROM auth_user WHERE id = $1', [result.identity_user_id])).rows[0]
    expect(account.is_active).toBe(true)
    expect(account.password.startsWith('!')).toBe(true)
    expect((await t.db.query("SELECT count(*)::int AS n FROM auth_user WHERE username = 'new.person'")).rows[0].n).toBe(1)
    expect(password).toBeTruthy()
    expect(JSON.stringify((await t.db.query('SELECT * FROM identity_domain_accountoperation')).rows)).not.toContain(password!)
  })

  it.skipIf(!has('../people_domain/identity_adapter.ts'))('test_old_password_endpoint_cannot_accept_oidc_password', async () => {
    const adapter = await import('../people_domain/identity_adapter.js' as string)
    await expect(t.run(async () => adapter.change_password({ employee: await employeeRow(), current_password: 'a', new_password: 'b' }))).rejects.toBeInstanceOf(adapter.IdentityAdapterUnavailable)
  })

  it('test_stale_retry_cannot_overwrite_newer_unlock', async () => {
    const old = randomUUID(), newer = randomUUID()
    await t.db.query(`INSERT INTO identity_domain_accountoperation (id, action, status, error, created_at, updated_at, actor_id, employee_id, sequence)
      VALUES ($1, 'lock', 'retry_required', '', now(), now(), NULL, $3, 1), ($2, 'unlock', 'succeeded', '', now(), now(), NULL, $3, 2)`, [old, newer, employee])
    const err = await t.run(async () => operate({ actor: null, employee: await employeeRow(), action: 'lock', expected_operation: old })).catch(e => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(400)
    expect(provider.admin).not.toHaveBeenCalled()
    expect((await t.db.query('SELECT is_active FROM auth_user WHERE id = $1', [user])).rows[0].is_active).toBe(true)
  })

  it('test_missing_identity_session_is_401_not_server_error', async () => {
    await t.client.login(user)
    expect((await t.client.get('/api/v1/auth/session/')).status).toBe(401)
  })

  it('test_operation_key_replay_does_not_repeat_remote_write', async () => {
    vi.mocked(provider.admin).mockResolvedValue(undefined)
    const key = randomUUID()
    await t.run(async () => operate({ actor: null, employee: await employeeRow(), action: 'lock', operation_id: key }))
    const count = vi.mocked(provider.admin).mock.calls.length
    const [, password] = await t.run(async () => operate({ actor: null, employee: await employeeRow(), action: 'lock', operation_id: key }))
    expect(vi.mocked(provider.admin).mock.calls.length).toBe(count)
    expect((await t.db.query('SELECT count(*)::int AS n FROM identity_domain_accountoperation WHERE id = $1', [key])).rows[0].n).toBe(1)
    expect(password).toBeNull()
  })

  it('test_callback_query_redacted_from_server_log', () => {
    const record = { msg: 'GET /api/v1/auth/oidc/callback/?code=private-code&state=private-state HTTP/1.1', args: [] as unknown[] }
    expect(new IdentityLogFilter().filter(record)).toBe(true)
    expect(record.msg).not.toContain('private-code')
    expect(record.msg).not.toContain('private-state')
  })

  it('test_self_password_redirect_uses_authenticated_session', async () => {
    await authenticate()
    vi.mocked(provider.introspect).mockResolvedValue({ sub: link.subject, iss: link.issuer, active: true })
    const result = await t.client.get('/api/v1/auth/oidc/password/')
    expect(result.status).toBe(302)
    expect(result.headers.location).toContain('kc_action=UPDATE_PASSWORD')
    vi.mocked(provider.introspect).mockRejectedValue(new provider.IdentityUnavailable())
    expect((await t.client.get('/api/v1/auth/oidc/password/')).status).toBe(503)
  })

  it('test_sid_only_backchannel_logout', async () => {
    const record = await authenticate()
    vi.mocked(provider.decode).mockResolvedValue({ sid: record.sid, jti: 'sid-only', iat: Date.now() / 1000, events: { 'http://schemas.openid.net/event/backchannel-logout': {} } })
    expect((await t.client.post('/api/v1/auth/oidc/backchannel-logout/', { logout_token: 'signed' })).status).toBe(204)
    expect((await sessionRow(record.id)).revoked).toBe(true)
  })

  it('test_write_requires_csrf', async () => {
    await authenticate()
    vi.mocked(provider.introspect).mockResolvedValue({ sub: link.subject, iss: link.issuer, active: true })
    expect((await t.client.post('/api/v1/auth/logout/', undefined, { 'x-csrftoken': 'x'.repeat(64) })).status).toBe(403)
  })
})
