// ADR 20261226 (Trello và Tài sản đăng nhập bằng ERP). Off unless MRERP_SSO_CONFIG names a client file.
// The browser only carries a one-time code (60 s, one client, one exact address, bound to the product's PKCE
// challenge). The product exchanges it server to server with its own Ed25519 key, then asks again at least every
// 5 minutes. ERP decides who the person is, whether they may enter, and their role and Teams; the product applies them.
import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify as verifyBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { type AuthUser, type Ctx, type Out, authUser, checkPassword, currentCache, currentDb, defineView, respond, userById } from '@mrerp/core'
import { settings } from '../config/settings.js'
import { profile_ready } from '../people_domain/profile_approval.js'
import { type Employee, getActorEmployee, mustChangePassword } from '../platform/identity.js'
import { check_login_rate } from './native.js'
import { _audit, real_user } from './view_as.js'

export type Client = 'kanban' | 'assets'
interface ClientConfig { redirect_uri: string; start_url: string; public_keys: Record<string, string> }
interface Issued { client: Client; redirect_uri: string; challenge: string; user_id: number; employee_uuid: string; auth_time: number }

export const CODE_SECONDS = 60
/** Tài sản holds the vault while ERP stays signed in for 7 days: the password must have been typed this recently. */
export const PASSWORD_MAX_AGE: Record<Client, number | null> = { kanban: null, assets: 600 }
export const PASSWORD_AT = 'password_at'
const RIGHT: Record<Client, string> = { kanban: 'people_domain.access_kanban', assets: 'people_domain.access_assetcontrol' }
const CLIENTS: readonly Client[] = ['kanban', 'assets']
const B64URL_43 = /^[A-Za-z0-9_-]{43}$/

const sha256 = (v: string | Buffer) => createHash('sha256').update(v)
const now = () => Math.floor(Date.now() / 1000)
const refuse = (status: number, code: string, detail: string) => respond(status, { detail, code })
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

function safeUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const u = new URL(value)
    return (u.protocol === 'https:' || (u.protocol === 'http:' && settings().APP_ENV !== 'production')) && !u.username && !u.search && !u.hash
  } catch { return false }
}

/** The configured client, or null when single sign-on is off, the file is unusable or the client is unknown. */
export function sso_client(name: unknown): ClientConfig | null {
  const path = settings().SSO_CONFIG
  if (!path || !CLIENTS.includes(name as Client)) return null
  try {
    const c = JSON.parse(readFileSync(path, 'utf8')).clients?.[name as Client]
    return c && safeUrl(c.redirect_uri) && safeUrl(c.start_url) && c.public_keys && typeof c.public_keys === 'object' ? c : null
  } catch { return null }
}

/** May this person enter the product? Tài sản: the right alone is not enough, only CEO, Leader and the system Admin. */
export function sso_allowed(user: AuthUser, employee: Pick<Employee, 'employment_status' | 'rank'>, client: Client): boolean {
  if (!user.is_active || !['probation', 'official'].includes(employee.employment_status) || !user.hasPerm(RIGHT[client])) return false
  return client === 'kanban' || user.is_superuser || employee.rank === 'ceo' || employee.rank === 'leader'
}

/** Where the product bar sends this person; only products they may enter and that are configured. */
export function sso_links(user: AuthUser, employee: Pick<Employee, 'employment_status' | 'rank'>): Partial<Record<Client, string>> {
  const out: Partial<Record<Client, string>> = {}
  for (const name of CLIENTS) {
    const c = sso_client(name)
    if (c && sso_allowed(user, employee, name)) out[name] = `${c.start_url}?app=${name}` // the product serves both apps from one start address
  }
  return out
}

/** Changes when the ERP password changes, so product sessions opened before a reset end at the next check. */
const stamp = (user: AuthUser) => createHmac('sha256', settings().SECRET_KEY).update('mre-sso-stamp:' + user.password).digest('hex').slice(0, 32)

const passwordAt = (request: Ctx): number => {
  const at = (key: string) => { const v = request.session.get(key); return typeof v === 'number' ? v : 0 }
  return Math.floor(Math.max(at(PASSWORD_AT), at('native_started')))
}

export const AuthorizeView = defineView({
  async post(request): Promise<Out | Record<string, unknown>> {
    const data = (request.data && typeof request.data === 'object' ? request.data : {}) as Record<string, unknown>
    const name = data.client as Client
    const client = sso_client(name)
    if (!client) return refuse(404, 'sso_off', 'Chưa bật đăng nhập chung cho sản phẩm này.')
    if (data.redirect_uri !== client.redirect_uri || typeof data.state !== 'string' || !B64URL_43.test(data.state)
        || typeof data.challenge !== 'string' || !B64URL_43.test(data.challenge)) {
      return refuse(400, 'sso_invalid', 'Yêu cầu đăng nhập không hợp lệ. Mở lại từ thanh sản phẩm.')
    }
    if (real_user(request).id !== request.user.id || request.state.actingAdmin) {
      return refuse(403, 'sso_view_as', 'Đang "Xem như" người khác. Thoát "Xem như" rồi mở lại.')
    }
    const user = request.user as AuthUser
    const employee = await getActorEmployee(request)
    const ready = settings().IDENTITY_MODE === 'mock' || await profile_ready(employee as unknown as Parameters<typeof profile_ready>[0], user)
    if (!ready || !sso_allowed(user, employee, name) || await mustChangePassword(currentDb(), employee.uuid)) {
      await _audit({ actor: user, action: 'identity.sso.refused', target: employee, changes: { product: name }, ctx: request })
      return refuse(403, 'sso_forbidden', 'Tài khoản chưa được cấp quyền vào sản phẩm này.')
    }
    if (typeof data.password === 'string' && data.password) {
      const denied = await check_login_rate(request, user.username)
      if (denied) return denied
      if (!checkPassword(data.password, user.password).ok) return refuse(400, 'sso_password_wrong', 'Mật khẩu không đúng.')
      request.session.set(PASSWORD_AT, now())
    }
    const auth_time = passwordAt(request)
    const limit = PASSWORD_MAX_AGE[name]
    if (limit !== null && now() - auth_time >= limit) return refuse(403, 'sso_password_required', 'Nhập lại mật khẩu ERP để vào Tài sản.')
    const code = randomBytes(32).toString('base64url')
    const issued: Issued = { client: name, redirect_uri: client.redirect_uri, challenge: data.challenge, user_id: user.id, employee_uuid: String(employee.uuid), auth_time }
    await currentCache().set('sso-code:' + sha256(code).digest('hex'), JSON.stringify(issued), CODE_SECONDS)
    await _audit({ actor: user, action: 'identity.sso.issued', target: employee, changes: { product: name }, ctx: request })
    return { redirect: `${client.redirect_uri}?${new URLSearchParams({ code, state: data.state })}` }
  },
}, { permission: 'authenticated' })

/** Throws unless the product signed exactly this request (method, path, body) within 30 s and never sent it before. */
export async function verify_product(request: Pick<Ctx, 'headers' | 'method' | 'fullPath' | 'rawBody'>): Promise<Client> {
  const token = request.headers['x-mrerp-service'] ?? ''
  const [h, p, s, extra] = token.split('.')
  if (token.length > 4096 || !h || !p || !s || extra !== undefined) throw new Error('Malformed')
  const read = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
  const header = read(h), c = read(p)
  const name = typeof c.iss === 'string' && c.iss.startsWith('mre-sso:') ? c.iss.slice(8) : ''
  const keys = sso_client(name)?.public_keys
  if (!keys || header.alg !== 'EdDSA' || typeof header.kid !== 'string' || !Object.hasOwn(keys, header.kid)) throw new Error('Unknown key')
  const key = createPublicKey(keys[header.kid])
  if (key.asymmetricKeyType !== 'ed25519' || !verifyBytes(null, Buffer.from(`${h}.${p}`), key, Buffer.from(s, 'base64url'))) throw new Error('Bad signature')
  const at = Date.now() / 1000
  if (c.aud !== 'mrerp-sso' || !Number.isInteger(c.iat) || !Number.isInteger(c.exp) || c.exp <= at || c.iat > at + 5 || c.exp - c.iat <= 0 || c.exp - c.iat > 30) throw new Error('Bad claims')
  if (c.method !== request.method || c.target !== request.fullPath || c.digest !== sha256(request.rawBody).digest('hex')) throw new Error('Other request')
  if (typeof c.jti !== 'string' || c.jti.length < 16 || c.jti.length > 128) throw new Error('Bad nonce')
  if (!(await currentCache().add('sso-nonce:' + sha256(c.jti).digest('hex'), 1, 60))) throw new Error('Replayed')
  return name as Client
}

/** The person behind an Employee UUID as of now, or null when they may no longer enter the product. */
async function current(employee_uuid: unknown, client: Client): Promise<{ user: AuthUser; employee: Employee } | null> {
  if (typeof employee_uuid !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(employee_uuid)) return null
  const db = currentDb()
  const employee = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [employee_uuid])).rows[0]
  const row = employee?.identity_user_id ? await userById(db, employee.identity_user_id) : null
  if (!row) return null
  const user = await authUser(db, row)
  return sso_allowed(user, employee, client) ? { user, employee } : null
}

/** What the product needs to open the person's own account with ERP's rights (User 26/12/2026: people and rights follow ERP).
 *  Sorted, so an unchanged person gives an unchanged answer. */
async function profile({ user, employee }: { user: AuthUser; employee: Employee }) {
  const teams = (await currentDb().query<{ uuid: string; code: string; name: string; lead: boolean }>(
    `SELECT t.uuid, t.code, t.name, EXISTS (SELECT 1 FROM people_domain_teamleadership l WHERE l.team_id = t.uuid AND l.leader_id = $1) AS lead
       FROM people_domain_team t WHERE t.is_active AND (t.uuid = $2 OR EXISTS (SELECT 1 FROM people_domain_extrateam x WHERE x.team_id = t.uuid AND x.employee_id = $1)
         OR EXISTS (SELECT 1 FROM people_domain_teamleadership l WHERE l.team_id = t.uuid AND l.leader_id = $1))
       ORDER BY t.uuid`, [employee.uuid, employee.team_id])).rows
  const role = user.is_superuser ? 'admin' : employee.rank === 'ceo' ? 'ceo' : employee.rank === 'leader' ? 'leader' : 'member'
  return {
    employee_code: employee.employee_code, display_name: employee.display_name || employee.employee_code, role,
    // Leading a Team counts only for the rank Leader; anyone else named there is a member of it.
    teams: teams.map(t => ({ uuid: t.uuid, code: t.code, name: t.name, lead: t.lead && role === 'leader' })),
  }
}

const service = (handle: (request: Ctx, client: Client) => Promise<Out>) => defineView({
  async post(request) {
    let client: Client
    try { client = await verify_product(request) } catch { return refuse(403, 'service_auth_failed', 'Kênh xác thực không hợp lệ.') }
    const out = await handle(request, client)
    out.headers['cache-control'] = 'no-store'
    return out
  },
}, { auth: 'none', permission: 'any' })

export const TokenView = service(async (request, client) => {
  const invalid = () => refuse(400, 'invalid_code', 'Mã đăng nhập không còn dùng được.')
  const { code, verifier, redirect_uri } = (request.data ?? {}) as Record<string, unknown>
  if (typeof code !== 'string' || !B64URL_43.test(code) || typeof verifier !== 'string' || !B64URL_43.test(verifier)) return invalid()
  const cache = currentCache(), key = sha256(code).digest('hex')
  // add() is atomic: of two exchanges of one code, only one gets past this line.
  if (!(await cache.add('sso-used:' + key, 1, CODE_SECONDS * 2))) return invalid()
  const raw = await cache.get('sso-code:' + key)
  await cache.delete('sso-code:' + key)
  const issued = raw ? JSON.parse(raw) as Issued : null
  if (!issued || issued.client !== client || issued.redirect_uri !== redirect_uri || !same(issued.challenge, sha256(verifier).digest('base64url'))) return invalid()
  const person = await current(issued.employee_uuid, client)
  if (!person || person.user.id !== issued.user_id) return invalid()
  return respond(200, {
    version: 1, employee_uuid: issued.employee_uuid, auth_time: issued.auth_time, stamp: stamp(person.user), profile: await profile(person),
  })
})

export const CheckView = service(async (request, client) => {
  const person = await current((request.data as Record<string, unknown> | null)?.employee_uuid, client)
  return respond(200, person ? { version: 1, active: true, stamp: stamp(person.user), profile: await profile(person) } : { version: 1, active: false })
})
