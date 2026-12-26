// ADR 20261226: one sign-on for Trello and Tài sản.
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makePassword } from '@mrerp/core'
import type { TestApp } from '../platform/testing.js'
import { identityTestApp, newClient, seedDemo, updateClientSession } from '../config/testing.js'
import { register } from '../config/urls.js'

const PASSWORD = 'Native-test-Only123!'
const TOKEN = '/api/v1/integrations/sso/token/', CHECK = '/api/v1/integrations/sso/check/', AUTHORIZE = '/api/v1/auth/sso/authorize/'
const URLS = { kanban: 'https://trello.test/dang-nhap/erp/xong/', assets: 'https://taisan.test/dang-nhap/erp/xong/' }
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const stranger = generateKeyPairSync('ed25519').privateKey

describe('single sign-on', () => {
  let t: TestApp, dir: string, users: Record<string, number>, employees: Record<string, string>

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sso-'))
    const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const client = (name: 'kanban' | 'assets') => ({ redirect_uri: URLS[name], start_url: `https://${name}.test/start/`, public_keys: { k1: pem } })
    writeFileSync(join(dir, 'sso.json'), JSON.stringify({ clients: { kanban: client('kanban'), assets: client('assets') } }))
    t = await identityTestApp([app => register(app)], { config: { identityMode: 'native', extra: { MRERP_MOCK_IDENTITY: 'false', MRERP_SSO_CONFIG: join(dir, 'sso.json') } } })
    const seeded = await seedDemo(t.db, PASSWORD)
    users = seeded.users; employees = seeded.employees
    await t.db.query(`INSERT INTO people_domain_employeeaccountstate (must_change_password, revoked_group_names, previous_active_status, updated_at, employee_id)
      SELECT false, '[]', NULL, now(), uuid FROM people_domain_employee ON CONFLICT (employee_id) DO UPDATE SET must_change_password = false`)
    await t.db.query('UPDATE people_domain_employee SET profile_approved_at = now()')
    // As erp-kanban-access.sql gives by default: CEO and Leader.
    for (const who of ['ceo.demo', 'leader.demo']) await grant(who, 'access_kanban')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const signIn = async (username: string) => { const c = newClient(t); expect((await c.post('/api/v1/auth/login/', { username, password: PASSWORD })).status).toBe(200); return c }
  const grant = async (username: string, codename: string) => {
    await t.db.query(`INSERT INTO auth_user_user_permissions (user_id, permission_id) SELECT $1, id FROM auth_permission WHERE codename = $2 ON CONFLICT DO NOTHING`, [users[username], codename])
  }
  const ask = (client: 'kanban' | 'assets', over: Record<string, unknown> = {}) => {
    const verifier = randomBytes(32).toString('base64url')
    return { verifier, body: { client, redirect_uri: URLS[client], state: randomBytes(32).toString('base64url'), challenge: createHash('sha256').update(verifier).digest('base64url'), ...over } }
  }
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
  const call = (path: string, client: string, body: unknown, over: { claims?: Record<string, unknown>; key?: typeof privateKey } = {}) => {
    const raw = JSON.stringify(body), iat = Math.floor(Date.now() / 1000)
    const claims = { iss: 'mre-sso:' + client, aud: 'mrerp-sso', iat, exp: iat + 30, jti: randomUUID(), method: 'POST', target: path, digest: createHash('sha256').update(raw).digest('hex'), ...over.claims }
    const input = `${b64({ alg: 'EdDSA', typ: 'JWT', kid: 'k1' })}.${b64(claims)}`
    return t.app.fastify.inject({ method: 'POST', url: path, payload: raw, headers: { host: 'testserver', 'content-type': 'application/json', 'x-mrerp-service': `${input}.${sign(null, Buffer.from(input), over.key ?? privateKey).toString('base64url')}` } })
  }
  const codeOf = (r: { json: any }) => new URL(r.json.redirect).searchParams.get('code')!
  const issue = async (username: string, client: 'kanban' | 'assets') => {
    const c = await signIn(username), a = ask(client), r = await c.post(AUTHORIZE, a.body)
    return { c, r, exchange: { code: r.status === 200 ? codeOf(r) : '', verifier: a.verifier, redirect_uri: URLS[client] }, state: a.body.state }
  }

  it('gives a Leader a code that works once and returns only who they are and their role', async () => {
    const { r, exchange, state } = await issue('leader.demo', 'kanban')
    expect(r.status).toBe(200)
    expect(r.json.redirect.startsWith(URLS.kanban + '?')).toBe(true)
    expect(new URL(r.json.redirect).searchParams.get('state')).toBe(state)
    const first = await call(TOKEN, 'kanban', exchange)
    expect(first.statusCode).toBe(200)
    expect(first.headers['cache-control']).toBe('no-store')
    expect(Object.keys(first.json()).sort()).toEqual(['auth_time', 'employee_uuid', 'profile', 'stamp', 'version'])
    expect(first.json().employee_uuid).toBe(employees['leader.demo'])
    expect((await call(TOKEN, 'kanban', exchange)).statusCode).toBe(400)
  })

  it('one code exchanged twice at the same moment works once', async () => {
    const { exchange } = await issue('ceo.demo', 'kanban')
    const out = await Promise.all([1, 2, 3].map(() => call(TOKEN, 'kanban', exchange)))
    expect(out.map(r => r.statusCode).sort()).toEqual([200, 400, 400])
  })

  it('refuses a wrong verifier, address or product, and the try burns the code', async () => {
    for (const [client, change] of [['kanban', { verifier: randomBytes(32).toString('base64url') }], ['kanban', { redirect_uri: URLS.assets }], ['assets', {}]] as const) {
      const { exchange } = await issue('ceo.demo', 'kanban')
      expect((await call(TOKEN, client, { ...exchange, ...change })).statusCode).toBe(400)
      expect((await call(TOKEN, 'kanban', exchange)).statusCode).toBe(400)
    }
  })

  it('refuses an address that is not the configured one, a bad state and an unknown product', async () => {
    const c = await signIn('ceo.demo')
    for (const over of [{ redirect_uri: URLS.kanban + 'x' }, { redirect_uri: 'https://evil.test/' }, { state: 'short' }, { challenge: '' }]) {
      expect((await c.post(AUTHORIZE, ask('kanban', over).body)).status, JSON.stringify(over)).toBe(400)
    }
    expect((await c.post(AUTHORIZE, { ...ask('kanban').body, client: 'crm' })).status).toBe(404)
    expect([401, 403]).toContain((await newClient(t).post(AUTHORIZE, ask('kanban').body)).status)
  })

  it('Tài sản: CEO, Leader and the system Admin only, even when someone else holds the right', async () => {
    expect((await issue('ceo.demo', 'assets')).r.status).toBe(200)
    expect((await issue('leader.demo', 'assets')).r.status).toBe(200)
    await grant('staff.demo', 'access_assetcontrol')
    expect((await issue('staff.demo', 'assets')).r.json.code).toBe('sso_forbidden')
    await t.db.query('UPDATE auth_user SET is_superuser = true WHERE id = $1', [users['staff.demo']])
    expect((await issue('staff.demo', 'assets')).r.status).toBe(200)
  })

  it('Trello: refused without the right, allowed once granted', async () => {
    expect((await issue('staff.demo', 'kanban')).r.status).toBe(403)
    await grant('staff.demo', 'access_kanban')
    expect((await issue('staff.demo', 'kanban')).r.status).toBe(200)
  })

  it('Tài sản asks for the ERP password again after 10 minutes; Trello does not', async () => {
    const c = await signIn('ceo.demo'), old = Math.floor(Date.now() / 1000) - 601
    await updateClientSession(t, { password_at: old, native_started: old }, c)
    expect((await c.post(AUTHORIZE, ask('kanban').body)).status).toBe(200)
    expect((await c.post(AUTHORIZE, ask('assets').body)).json.code).toBe('sso_password_required')
    expect((await c.post(AUTHORIZE, ask('assets', { password: 'sai' }).body)).json.code).toBe('sso_password_wrong')
    expect((await c.post(AUTHORIZE, ask('assets', { password: PASSWORD }).body)).status).toBe(200)
  })

  it('refuses while the Admin acts as someone else', async () => {
    await t.db.query('UPDATE auth_user SET is_superuser = true WHERE id = $1', [users['hr.demo']])
    const c = await signIn('hr.demo')
    expect((await c.post('/api/v1/auth/view-as/', { employee_uuid: employees['ceo.demo'] })).status).toBeLessThan(300)
    expect((await c.post(AUTHORIZE, ask('kanban').body)).json.code).toBe('sso_view_as')
  })

  it('refuses a code when the person was locked, left or lost the right before the exchange', async () => {
    for (const [sql, undo] of [
      ['UPDATE auth_user SET is_active = false WHERE id = $1', 'UPDATE auth_user SET is_active = true WHERE id = $1'],
      ["UPDATE people_domain_employee SET employment_status = 'terminated' WHERE identity_user_id = $1", "UPDATE people_domain_employee SET employment_status = 'official' WHERE identity_user_id = $1"],
    ]) {
      const { exchange } = await issue('leader.demo', 'kanban')
      await t.db.query(sql, [users['leader.demo']])
      expect((await call(TOKEN, 'kanban', exchange)).statusCode).toBe(400)
      expect((await call(CHECK, 'kanban', { employee_uuid: employees['leader.demo'] })).json().active).toBe(false)
      await t.db.query(undo, [users['leader.demo']])
    }
  })

  it('check: active with a stamp that changes with the password; per product', async () => {
    const check = async (who: string, client = 'kanban') => (await call(CHECK, client, { employee_uuid: employees[who] })).json()
    const before = await check('leader.demo')
    expect(before.active).toBe(true)
    await t.db.query('UPDATE auth_user SET password = $1 WHERE id = $2', [makePassword('Khac-Only123!'), users['leader.demo']])
    expect((await check('leader.demo')).stamp).not.toBe(before.stamp)
    expect((await check('staff.demo')).active).toBe(false)
    expect((await call(CHECK, 'kanban', { employee_uuid: "' OR 1=1" })).json().active).toBe(false)
  })

  it('sends the role and Teams, and the next check follows a change in ERP', async () => {
    const check = async (who: string) => (await call(CHECK, 'kanban', { employee_uuid: employees[who] })).json().profile
    const leader = await check('leader.demo')
    expect(leader).toMatchObject({ role: 'leader' })
    expect(leader.teams.some((x: any) => x.code === 'ALPHA' && x.lead)).toBe(true)
    expect(Object.keys(leader).sort()).toEqual(['display_name', 'employee_code', 'role', 'teams'])
    expect((await check('ceo.demo')).role).toBe('ceo')
    await grant('staff.demo', 'access_kanban')
    const staff = await check('staff.demo')
    expect(staff.role).toBe('member')
    expect(staff.teams.map((x: any) => x.lead)).toEqual([false])
    await t.db.query("UPDATE people_domain_employee SET rank = 'staff' WHERE uuid = $1", [employees['leader.demo']])
    const lowered = await check('leader.demo')
    expect(lowered.role).toBe('member')
    expect(lowered.teams.some((x: any) => x.lead)).toBe(false)
    await t.db.query("UPDATE people_domain_team SET is_active = false WHERE code = 'ALPHA'")
    expect((await check('leader.demo')).teams.some((x: any) => x.code === 'ALPHA')).toBe(false)
    await t.db.query('UPDATE auth_user SET is_superuser = true WHERE id = $1', [users['staff.demo']])
    expect((await check('staff.demo')).role).toBe('admin')
  })

  it('service calls: refuses a foreign key, other issuer, replay, old or altered request, and a browser session alone', async () => {
    const body = { employee_uuid: employees['ceo.demo'] }, at = Math.floor(Date.now() / 1000)
    expect((await call(CHECK, 'kanban', body, { key: stranger })).statusCode).toBe(403)
    for (const claims of [{ iss: 'mrecrm-session' }, { aud: 'mrerp-session-context' }, { iat: at - 60, exp: at - 30 }, { exp: at + 300 }, { method: 'GET' }, { target: TOKEN }, { digest: 'x' }, { jti: '' }]) {
      expect((await call(CHECK, 'kanban', body, { claims })).statusCode, JSON.stringify(claims)).toBe(403)
    }
    const claims = { jti: randomUUID() }
    expect((await call(CHECK, 'kanban', body, { claims })).statusCode).toBe(200)
    expect((await call(CHECK, 'kanban', body, { claims })).statusCode).toBe(403)
    expect((await (await signIn('ceo.demo')).post(CHECK, body)).status).toBe(403)
  })

  it('the session lists product links only for products the person may enter', async () => {
    const links = async (who: string) => (await (await signIn(who)).get('/api/v1/auth/session/')).json.product_links
    expect(Object.keys(await links('leader.demo')).sort()).toEqual(['assets', 'kanban'])
    await grant('staff.demo', 'access_assetcontrol')
    expect(await links('staff.demo')).toEqual({})
  })

  it('is off without a client file: nothing answers and the session stays as before', async () => {
    writeFileSync(join(dir, 'sso.json'), '{')
    const c = await signIn('ceo.demo')
    expect((await c.post(AUTHORIZE, ask('kanban').body)).status).toBe(404)
    expect((await call(CHECK, 'kanban', { employee_uuid: employees['ceo.demo'] })).statusCode).toBe(403)
    const off = await identityTestApp([app => register(app)], { db: t.db, config: { identityMode: 'native', extra: { MRERP_MOCK_IDENTITY: 'false' } } })
    await off.client.post('/api/v1/auth/login/', { username: 'ceo.demo', password: PASSWORD })
    expect((await off.client.get('/api/v1/auth/session/')).json).not.toHaveProperty('product_links')
  })

  it('records who opened what, without the code', async () => {
    const { exchange } = await issue('leader.demo', 'kanban')
    const rows = (await t.db.query("SELECT * FROM people_domain_auditevent WHERE action LIKE 'identity.sso.%'")).rows
    expect(rows.length).toBe(1)
    expect(JSON.stringify(rows)).not.toContain(exchange.code)
  })
})
