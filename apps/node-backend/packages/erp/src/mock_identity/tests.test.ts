// Port of mock_identity/tests.py (MockIdentityTests).
import { beforeEach, describe, expect, it } from 'vitest'
import type { TestApp } from '../platform/testing.js'
import { identityTestApp, seedDemo } from '../config/testing.js'
import { register } from './urls.js'
import { available_debug_personas, DEBUG_PERSONA_GROUP } from './views.js'

const PASSWORD = 'Test-' + 'Only-1234!'

async function setup(config: Record<string, unknown> = {}): Promise<TestApp> {
  const t = await identityTestApp([app => register(app)], { config })
  await seedDemo(t.db, PASSWORD)
  for (const [original, current] of [['leader.demo', 'theanh'], ['staff.demo', 'datnt'], ['other.demo', 'linhtx']]) {
    await t.db.query('UPDATE auth_user SET username = $1 WHERE username = $2', [current, original])
  }
  return t
}

const userId = async (t: TestApp, username: string) => (await t.db.query<{ id: number }>('SELECT id FROM auth_user WHERE username = $1', [username])).rows[0].id

describe('MockIdentityTests', () => {
  let t: TestApp
  beforeEach(async () => { t = await setup() })

  it('test_session_bootstraps_csrf_cookie', async () => {
    const response = await t.client.get('/api/v1/auth/session/')
    expect(response.status).toBe(200)
    expect(response.json.authenticated).toBe(false)
    const cookies = ([] as string[]).concat(response.headers['set-cookie'] ?? [])
    expect(cookies.some(c => c.startsWith('csrftoken='))).toBe(true)
  })

  it('test_wrong_password_does_not_create_an_authenticated_session', async () => {
    const response = await t.client.post('/api/v1/auth/login/', { username: 'hr.demo', password: 'Wrong-test-password' })
    expect(response.status).toBe(401)
    expect(response.json).not.toHaveProperty('capabilities')
    expect((await t.client.get('/api/v1/auth/session/')).json.authenticated).toBe(false)
  })

  it('test_mock_login_and_logout', async () => {
    const response = await t.client.post('/api/v1/auth/login/', { username: 'hr.demo', password: 'Test-Only-1234!' })
    expect(response.status).toBe(200)
    expect(response.json.employee_code).toBe('HRA01')
    expect(response.json.mock_identity).toBe(true)
    expect(response.json.debug_personas.length).toBe(5)
    const session_response = await t.client.get('/api/v1/auth/session/')
    expect(session_response.json.authenticated).toBe(true)
    expect(session_response.json.username).toBe('hr.demo')
    expect(session_response.json.product_entitlements).not.toContain('assetcontrol')
    const logout_response = await t.client.post('/api/v1/auth/logout/')
    expect(logout_response.status).toBe(204)
  })

  // User 18/12/2026: Trello only for those holding access_kanban; the server decides, the menu follows.
  it('test_kanban_entitlement_follows_access_kanban', async () => {
    await t.client.post('/api/v1/auth/login/', { username: 'hr.demo', password: 'Test-Only-1234!' })
    expect((await t.client.get('/api/v1/auth/session/')).json.product_entitlements).not.toContain('kanban')
    await t.db.query(
      `INSERT INTO auth_user_user_permissions (user_id, permission_id)
       SELECT u.id, p.id FROM auth_user u, auth_permission p WHERE u.username = 'hr.demo' AND p.codename = 'access_kanban'`)
    expect((await t.client.get('/api/v1/auth/session/')).json.product_entitlements).toContain('kanban')
  })

  it('test_login_endpoint_is_closed_when_mock_identity_disabled', async () => {
    const closed = await identityTestApp([app => register(app)], { db: t.db, config: { extra: { MRERP_MOCK_IDENTITY: 'false' } } })
    const response = await closed.client.post('/api/v1/auth/login/', { username: 'hr.demo', password: 'Test-Only-1234!' })
    expect(response.status).toBe(404)
  })

  it('test_authenticated_user_can_switch_to_allowlisted_debug_persona', async () => {
    await t.client.login(await userId(t, 'hr.demo'))
    const response = await t.client.post('/api/v1/auth/debug/switch/', { username: 'theanh' })
    expect(response.status).toBe(200)
    expect(response.json.employee_code).toBe('LDR01')
    expect(response.json.product_entitlements).toContain('assetcontrol')
    const session = await t.client.get('/api/v1/auth/session/')
    expect(session.json.username).toBe('theanh')
  })

  it('test_debug_switch_rejects_user_outside_allowlist', async () => {
    await t.client.login(await userId(t, 'hr.demo'))
    const response = await t.client.post('/api/v1/auth/debug/switch/', { username: 'not-allowed' })
    expect(response.status).toBe(400)
  })

  it('test_unavailable_personas_are_hidden_and_cannot_be_switched_to', async () => {
    await t.db.query("UPDATE auth_user SET is_active = false WHERE username = 'theanh'")
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE identity_user_id = $1", [await userId(t, 'datnt')])
    await t.db.query("UPDATE auth_user SET username = 'not-a-persona' WHERE username = 'linhtx'")
    await t.client.login(await userId(t, 'hr.demo'))
    const session = await t.client.get('/api/v1/auth/session/')
    expect(session.json.debug_personas.map((p: any) => p.username)).toEqual(['ceo.demo', 'hr.demo'])
    for (const username of ['theanh', 'datnt', 'linhtx']) {
      const response = await t.client.post('/api/v1/auth/debug/switch/', { username })
      expect(response.status).toBe(409)
    }
    expect((await t.client.get('/api/v1/auth/session/')).json.username).toBe('hr.demo')
  })

  it('test_debug_switch_requires_authenticated_session', async () => {
    const response = await t.client.post('/api/v1/auth/debug/switch/', { username: 'leader.demo' })
    expect(response.status).toBe(403)
  })

  it('test_selected_renamed_personas_show_roles_in_ceo_hr_leader_staff_order', async () => {
    const selected = (await t.db.query<{ id: number }>('SELECT id FROM auth_group WHERE name = $1', [DEBUG_PERSONA_GROUP])).rows[0].id
    const mapping: [string, string, string][] = [['ceo.demo', 'MRE901', 'CEO'], ['hr.demo', 'MRE902', 'HCNS'], ['theanh', 'MRE903', 'Leader'], ['datnt', 'MRE904', 'Staff']]
    for (const [old, renamed] of mapping) {
      const id = await userId(t, old)
      await t.db.query('UPDATE auth_user SET username = $1 WHERE id = $2', [renamed, id])
      await t.db.query('INSERT INTO auth_user_groups (user_id, group_id) VALUES ($1, $2)', [id, selected])
    }
    await t.db.query("UPDATE auth_user SET username = 'MRE905' WHERE username = 'linhtx'")
    const personas = await t.run(() => available_debug_personas())
    expect(personas.map(p => p.username)).toEqual(mapping.map(row => row[1]))
    expect(personas.map(p => p.label.split(' · ')[0])).toEqual(mapping.map(row => row[2]))
    await t.client.login(await userId(t, 'MRE904'))
    for (const [, username] of mapping) {
      const response = await t.client.post('/api/v1/auth/debug/switch/', { username })
      expect(response.status).toBe(200)
      expect(response.json.username).toBe(username)
    }
    expect((await t.client.post('/api/v1/auth/debug/switch/', { username: 'MRE905' })).status).toBe(400)
  })

  it('test_debug_switch_is_closed_outside_debug_mode', async () => {
    const prod = await identityTestApp([app => register(app)], { db: t.db, config: { env: 'production' } })
    await prod.client.login(await userId(t, 'hr.demo'))
    const response = await prod.client.post('/api/v1/auth/debug/switch/', { username: 'leader.demo' })
    expect(response.status).toBe(404)
  })
})
