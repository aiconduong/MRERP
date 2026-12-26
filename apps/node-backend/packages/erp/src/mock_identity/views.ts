// Port of mock_identity/views.py: session, login/logout (mock locally, native in production) and the local debug
// persona switcher. Mounted at /api/v1/auth/ by mock_identity/urls.ts.
import {
  type AuthUser, type Ctx, type Out, type User, authUser, checkPassword, currentDb, defineView, login, logout, makePassword,
  noContent, notAuthenticated, rawResponse, respond,
} from '@mrerp/core'
import { settings } from '../config/settings.js'
import { approves_profiles, profile_ready } from '../people_domain/profile_approval.js'
import { PASSWORD_AT, sso_links } from '../identity_domain/sso.js'
import { DebugSwitchRequestSerializer, type DebugPersona } from './serializers.js'

export const DEBUG_PERSONAS: readonly DebugPersona[] = Object.freeze([
  { username: 'ceo.demo', label: 'CEO · Toàn quyền People' },
  { username: 'hr.demo', label: 'HR · People' },
  { username: 'theanh', label: 'Leader · Thế Anh · EDU' },
  { username: 'datnt', label: 'Staff · DATNT · EDU' },
  { username: 'linhtx', label: 'Staff · LINHTX · EDU' },
])
export const DEBUG_PERSONA_GROUP = 'Local Debug Personas'

export function debug_identity_enabled(): boolean {
  const s = settings()
  return s.IDENTITY_MODE === 'mock' && ['development', 'test'].includes(s.APP_ENV) && s.MOCK_IDENTITY_ENABLED
}

/** available_debug_users(): active users with a live (probation/official) employee profile that is not a handover successor. */
export async function available_debug_users(): Promise<User[]> {
  const r = await currentDb().query<User>(
    `SELECT u.* FROM auth_user u
     JOIN people_domain_employee e ON e.identity_user_id = u.id
     WHERE (u.username = ANY($1) OR EXISTS (
              SELECT 1 FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = u.id AND g.name = $2))
       AND u.is_active AND e.employment_status IN ('probation', 'official')
       AND NOT EXISTS (SELECT 1 FROM people_domain_accounthandover h WHERE h.successor_id = e.uuid)`,
    [DEBUG_PERSONAS.map(p => p.username), DEBUG_PERSONA_GROUP])
  return r.rows
}

const ROLES: [string, string][] = [['People CEO', 'CEO'], ['People HR', 'HCNS'], ['People Leader', 'Leader'], ['People Staff', 'Staff']]

/** Python str ordering (code points). */
function cmpStr(a: string, b: string): number {
  const x = Array.from(a), y = Array.from(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!
    if (d) return d
  }
  return x.length - y.length
}

export async function available_debug_personas(): Promise<DebugPersona[]> {
  const db = currentDb()
  const presets = new Map(DEBUG_PERSONAS.map(p => [p.username, p]))
  const personas: [number, string, number, DebugPersona][] = []
  for (const user of await available_debug_users()) {
    const groups = new Set((await db.query<{ name: string }>(
      'SELECT g.name FROM auth_group g JOIN auth_user_groups ug ON ug.group_id = g.id WHERE ug.user_id = $1', [user.id])).rows.map(g => g.name))
    const index = ROLES.findIndex(([group]) => groups.has(group))
    const [order, role] = index >= 0 ? [index, ROLES[index][1]] : [ROLES.length, 'Nhân sự']
    const employee = (await db.query<{ display_name: string; employee_code: string }>(
      'SELECT display_name, employee_code FROM people_domain_employee WHERE identity_user_id = $1', [user.id])).rows[0]
    const name = employee.display_name.trim() || employee.employee_code
    const persona = presets.get(user.username) ?? { username: user.username, label: `${role} · ${name}` }
    personas.push([order, name, user.id, { ...persona }])
  }
  personas.sort((a, b) => a[0] - b[0] || cmpStr(a[1], b[1]) || a[2] - b[2])
  return personas.map(item => item[3])
}

/** actor_payload(user) */
export async function actor_payload(user: AuthUser): Promise<Record<string, unknown>> {
  const s = settings()
  const db = currentDb()
  const employee = (await db.query<{ uuid: string; employee_code: string; display_name: string; rank: string; employment_status: string; profile_confirmed_at: Date | null; profile_approved_at: Date | null; start_screen: string | null }>(
    `SELECT e.uuid, e.employee_code, e.display_name, e.rank, e.employment_status, e.profile_confirmed_at, e.profile_approved_at, p.start_screen FROM people_domain_employee e
       LEFT JOIN preferences_domain_notificationpreference p ON p.employee_id = e.uuid WHERE e.identity_user_id = $1`, [user.id])).rows[0]
  const accountState = employee
    ? (await db.query<{ must_change_password: boolean }>('SELECT must_change_password FROM people_domain_employeeaccountstate WHERE employee_id = $1', [employee.uuid])).rows[0]
    : undefined
  const payload: Record<string, unknown> = {
    auth_method: s.IDENTITY_MODE,
    authenticated: true,
    username: user.username,
    employee_uuid: employee ? String(employee.uuid) : null,
    employee_code: employee ? employee.employee_code : null,
    display_name: employee ? (employee.display_name || employee.employee_code) : user.username,
    rank: employee ? employee.rank : null,
    capabilities: [...(user.is_active ? user.perms : [])].sort(cmpStr),
    // User 18/12/2026: Trello only for those holding access_kanban (Leader, CEO, Test by default).
    product_entitlements: [...(user.hasPerm('people_domain.access_assetcontrol') ? ['assetcontrol'] : []), ...(user.hasPerm('people_domain.access_kanban') ? ['kanban'] : [])],
    must_change_password: !!(accountState && accountState.must_change_password),
    // 18/12/2026: false until the person confirms their profile once; the app opens Hồ sơ của tôi at login until then.
    profile_confirmed: employee ? !!employee.profile_confirmed_at : true,
    // 26/12/2026: the app opens only after HCNS approved the profile; local mock sign-in is not held back.
    profile_ready: !employee || s.IDENTITY_MODE === 'mock' || await profile_ready(employee, user),
    approves_profiles: !!employee && await approves_profiles(employee.uuid),
    // ADR-0181: the screen this person chose to open the app on.
    start_screen: employee?.start_screen || 'feed',
  }
  if (employee && s.SSO_CONFIG) payload.product_links = sso_links(user, employee)
  if (debug_identity_enabled()) {
    payload.mock_identity = true
    payload.debug_personas = await available_debug_personas()
  }
  return payload
}

/** django.contrib.auth.authenticate with ModelBackend (inactive users and unknown names give null). */
export async function authenticate(username: string, password: string): Promise<AuthUser | null> {
  const db = currentDb()
  const row = (await db.query<User>('SELECT * FROM auth_user WHERE username = $1', [username])).rows[0]
  if (!row) {
    makePassword(password) // Run the default password hasher once to reduce the timing difference.
    return null
  }
  const { ok, mustUpdate } = checkPassword(password, row.password)
  if (!ok) return null
  if (mustUpdate) {
    row.password = makePassword(password)
    await db.query('UPDATE auth_user SET password = $1 WHERE id = $2', [row.password, row.id])
  }
  if (!row.is_active) return null
  return authUser(db, row)
}

/** Python str() of a request value. */
function pyStr(v: unknown): string {
  if (v === undefined) return ''
  if (v === null) return 'None'
  if (v === true) return 'True'
  if (v === false) return 'False'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

export const SessionView = defineView({
  async get(request) {
    const s = settings()
    let payload: Record<string, unknown>
    if (request.user.isAuthenticated) {
      payload = await actor_payload(request.user)
      const { view_as_payload } = await import('../identity_domain/view_as.js')
      Object.assign(payload, await view_as_payload(request))
    } else {
      payload = { authenticated: false }
    }
    payload.csrf_token = request.csrfToken()
    payload.csrf_cookie_name = s.CSRF_COOKIE_NAME
    payload.auth_method = s.IDENTITY_MODE
    payload.debug_available = debug_identity_enabled()
    payload.mock_identity = debug_identity_enabled()
    if (debug_identity_enabled()) payload.debug_personas = await available_debug_personas()
    return payload
  },
}, { permission: 'any', ensureCsrfCookie: true })

export const LoginView = defineView({
  async post(request) {
    const native = settings().IDENTITY_MODE === 'native'
    if (!native && !debug_identity_enabled()) return respond(404, { detail: 'Mock Identity không được bật.' })
    const data = request.data && typeof request.data === 'object' ? request.data : {}
    const username = pyStr(data.username).trim()
    const password = pyStr(data.password)
    if (native) {
      const { check_login_rate } = await import('../identity_domain/native.js')
      const denied = await check_login_rate(request, username)
      if (denied !== null) return denied
    }
    const user = await authenticate(username, password)
    if (user === null || !user.is_active) return respond(401, { detail: 'Tài khoản hoặc mật khẩu không đúng.' })
    const employee = (await currentDb().query<{ employment_status: string }>('SELECT employment_status FROM people_domain_employee WHERE identity_user_id = $1', [user.id])).rows[0]
    if (!employee) return respond(401, { detail: 'Tài khoản hoặc mật khẩu không đúng.' })
    if (native && !['probation', 'official'].includes(employee.employment_status)) return respond(401, { detail: 'Tài khoản hoặc mật khẩu không đúng.' })
    await login(currentDb(), request.session, user, request.settings.secretKey)
    request.session.set(PASSWORD_AT, Math.floor(Date.now() / 1000))
    request.rotateCsrf()
    if (native) {
      const { start_session } = await import('../identity_domain/native.js')
      start_session(request)
    }
    return actor_payload(user)
  },
}, { auth: 'none', permission: 'any', csrfProtect: true })

const DJANGO_404 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>Not Found</title>\n</head>\n<body>\n  <h1>Not Found</h1><p>The requested resource was not found on this server.</p>\n</body>\n</html>\n'

/** urls.py only adds debug/switch/ in development/test with Mock Identity on; otherwise the URL does not exist. */
export function debug_route_enabled(): boolean {
  const s = settings()
  return ['development', 'test'].includes(s.APP_ENV) && s.MOCK_IDENTITY_ENABLED && s.IDENTITY_MODE === 'mock'
}

async function debugSwitch(request: Ctx): Promise<Out | Record<string, unknown>> {
  if (!debug_identity_enabled()) return respond(404, { detail: 'Debug Identity không được bật.' })
  const { username } = DebugSwitchRequestSerializer(request.data)
  const personas = await available_debug_personas()
  const allowed = new Set([...DEBUG_PERSONAS.map(p => p.username), ...personas.map(p => p.username)])
  if (!allowed.has(username)) return respond(400, { username: 'Persona không nằm trong allow-list debug.' })
  const row = (await available_debug_users()).find(u => u.username === username)
  if (!row) return respond(409, { detail: 'Persona debug chưa được seed hoặc không hợp lệ.' })
  const user = await authUser(currentDb(), row)
  await login(currentDb(), request.session, user, request.settings.secretKey)
  request.rotateCsrf()
  return actor_payload(user)
}

export const DebugSwitchView = defineView({ post: debugSwitch }, { permission: 'authenticated' })

/**
 * DebugSwitchView for apps whose URL map is built without settings: the URL answers Django's HTML 404 when
 * urls.py would not have registered it, then applies IsAuthenticated like the view.
 */
export const GatedDebugSwitchView = defineView({
  async post(request) {
    if (!debug_route_enabled()) return rawResponse(404, DJANGO_404, 'text/html; charset=utf-8')
    if (!request.user.isAuthenticated) throw notAuthenticated()
    return debugSwitch(request)
  },
}, { permissions: [] })

export const LogoutView = defineView({
  async post(request) {
    if (settings().IDENTITY_MODE === 'oidc') {
      const { logout_response } = await import('../identity_domain/views.js')
      return logout_response(request)
    }
    await logout(currentDb(), request.session)
    return noContent()
  },
}, { permission: 'authenticated' })
