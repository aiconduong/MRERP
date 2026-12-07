// Port of identity_domain/test_view_as.py (ViewAsTests).
// Two Python tests are stale against the deployed view_as.py and are kept as it.skip with their original
// expectations: ADR-0101 lets the Admin write while viewing (no "view_as_read_only" refusal any more) and
// MAX_SECONDS is now 12 hours (a session started 3700 s ago is still valid). Their still-valid parts run below.
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, makeEmployee, makeUser } from '../platform/testing.js'
import { identityTestApp, seedDemo, updateClientSession, clientSession } from '../config/testing.js'
import { register as registerAuth } from '../mock_identity/urls.js'
import { SESSION_KEY } from './view_as.js'

describe('ViewAsTests', () => {
  let t: TestApp
  let admin: number
  let users: Record<string, number>

  beforeEach(async () => {
    t = await identityTestApp([app => registerAuth(app)])
    users = (await seedDemo(t.db, 'Test-Only-1234!')).users
    admin = await makeUser(t.db, { username: 'admin.demo', password: 'x', superuser: true })
    await makeEmployee(t.db, { code: 'MRE0', userId: admin, name: 'Administrator', rank: 'ceo' })
  })

  const staff_uuid = async () => (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'STF01'")).rows[0].uuid as string

  async function start() {
    await t.client.login(admin)
    return t.client.post('/api/v1/auth/view-as/', { employee_uuid: await staff_uuid() })
  }

  it.skip('test_admin_sees_as_the_person_and_cannot_write (stale: ADR-0101 allows writes; needs approvals/CRM modules)', () => {})

  it('test_admin_sees_as_the_person (session, leave and audit part)', async () => {
    expect((await start()).status).toBe(200)
    const session = (await t.client.get('/api/v1/auth/session/')).json
    expect([session.username, session.view_as.real_code, session.can_view_as]).toEqual(['staff.demo', 'MRE0', true])
    expect((await t.client.delete('/api/v1/auth/view-as/')).status).toBe(204)
    expect((await t.client.get('/api/v1/auth/session/')).json.username).toBe('admin.demo')
    const actions = (await t.db.query("SELECT action FROM people_domain_auditevent WHERE action LIKE 'identity.view_as%' ORDER BY created_at")).rows.map(r => r.action)
    expect(actions).toEqual(['identity.view_as.started', 'identity.view_as.ended'])
  })

  it('test_only_admin_may_view_as', async () => {
    await t.client.login(users['ceo.demo'])
    expect((await t.client.get('/api/v1/auth/view-as/options/')).status).toBe(403)
    expect((await t.client.post('/api/v1/auth/view-as/', { employee_uuid: await staff_uuid() })).status).toBe(403)
    expect((await t.client.get('/api/v1/auth/session/')).json.can_view_as).toBe(false)
  })

  it('test_cannot_view_as_self_or_inactive', async () => {
    await t.client.login(admin)
    const me = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'MRE0'")).rows[0].uuid
    expect((await t.client.post('/api/v1/auth/view-as/', { employee_uuid: me })).status).toBe(400)
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE employee_code = 'STF01'")
    expect((await t.client.post('/api/v1/auth/view-as/', { employee_uuid: await staff_uuid() })).status).toBe(400)
  })

  it.skip('test_view_as_expires_and_ends_if_admin_loses_superuser (stale: MAX_SECONDS is 12 h, 3700 s no longer expires)', () => {})

  it('test_view_as_expires_after_max_seconds_and_ends_if_admin_loses_superuser', async () => {
    await start()
    const state = (await clientSession(t))[SESSION_KEY]
    await updateClientSession(t, { [SESSION_KEY]: { ...state, started: Date.now() / 1000 - 12 * 3600 - 1 } })
    expect((await t.client.get('/api/v1/auth/session/')).json.username).toBe('admin.demo')
    await start()
    await t.db.query("UPDATE auth_user SET is_superuser = false WHERE username = 'admin.demo'")
    expect((await t.client.get('/api/v1/auth/session/')).json.username).toBe('admin.demo')
  })

  it('view-as options list active people in code order', async () => {
    await t.client.login(admin)
    const r = await t.client.get('/api/v1/auth/view-as/options/')
    expect(r.status).toBe(200)
    expect(r.json.map((o: any) => o.code)).toEqual(['CEO01', 'HRA01', 'LDR01', 'MRE0', 'OTH01', 'STF01'])
    expect(r.json.find((o: any) => o.code === 'STF01')).toMatchObject({ name: 'Nguyễn Minh Anh', team: 'Alpha' })
  })
})
