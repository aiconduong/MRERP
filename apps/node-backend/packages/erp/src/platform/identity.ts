// ERP request pipeline (config.settings MIDDLEWARE order) and identity helpers shared by every ERP module.
//   SessionMiddleware + AuthenticationMiddleware -> ServiceSignatureMiddleware -> NativeSessionMiddleware
//   -> ViewAsMiddleware -> view.
import { createHash, createPublicKey, verify as verifySig } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  ANONYMOUS, type AuthUser, type Ctx, type DjangoCache, type Middleware, type Queryable, authUser, djangoSession,
  logout, permissionDenied, registerPermissionSource, respond, userById,
} from '@mrerp/core'
import { open_before_approval, profile_ready } from '../people_domain/profile_approval.js'

export interface ErpConfig {
  /** MRERP_ENV */
  env: string
  /** MRERP_IDENTITY_MODE: 'native' in production, 'mock' locally. */
  identityMode: 'native' | 'mock' | 'oidc'
  cache: DjangoCache
  /** MRERP_CRM_BRIDGE_PUBLIC_KEYS file: {"public_keys": {kid: PEM}} */
  crmBridgePublicKeysPath: string
  /** MRERP_RESET_PASSWORD */
  resetPassword: string
  /** Any other MRERP_* setting a module needs, read from the environment as in config/settings.py. */
  extra: Record<string, string | undefined>
}

export const erp = (ctx: Ctx): ErpConfig => ctx.state.erp

registerPermissionSource(async (db, user) => {
  try {
    const r = await db.query<{ code: string }>(
      `SELECT g.code FROM people_domain_permissiongrant g
       JOIN people_domain_employee e ON e.uuid = g.employee_id
       WHERE e.identity_user_id = $1 AND e.employment_status IN ('probation', 'official')
         AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())`,
      [user.id],
    )
    return r.rows.map(x => x.code)
  } catch (e: any) {
    if (e?.code === '42P01') return []
    throw e
  }
})

export interface Employee {
  uuid: string
  employee_code: string
  display_name: string
  national_id: string | null
  date_of_birth: string | null
  address: string
  job_title: string
  rank: string
  employment_status: string
  version: number
  department_id: string | null
  identity_user_id: number | null
  team_id: string | null
  joined_on: string | null
  market: string
  ads_code: string
  created_at: string
  updated_at: string
}

export const ACTIVE_STATUSES = ['probation', 'official']
export const EMPLOYMENT_STATUS_LABELS: Record<string, string> = { probation: 'Thử việc', official: 'Chính thức', paused: 'Tạm nghỉ', terminated: 'Nghỉ việc' }
export const RANK_LABELS: Record<string, string> = { staff: 'Staff', captain: 'Captain', leader: 'Leader', manager: 'Manager', ceo: 'CEO' }

export async function employeeOfUser(db: Queryable, userId: number): Promise<Employee | null> {
  const r = await db.query<Employee>('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [userId])
  return r.rows[0] ?? null
}

/** people_domain.access.get_actor_employee */
export async function getActorEmployee(ctx: Ctx): Promise<Employee> {
  const user = ctx.user
  if (!user.isAuthenticated || !user.is_active) throw permissionDenied('Tài khoản không hợp lệ.')
  const employee = await employeeOfUser(ctx.db, user.id)
  if (!employee) throw permissionDenied('Tài khoản chưa được liên kết với nhân sự.')
  if (!ACTIVE_STATUSES.includes(employee.employment_status)) throw permissionDenied('Trạng thái công việc không hợp lệ.')
  return employee
}

export async function mustChangePassword(db: Queryable, employeeUuid: string): Promise<boolean> {
  const r = await db.query<{ must_change_password: boolean }>('SELECT must_change_password FROM people_domain_employeeaccountstate WHERE employee_id = $1', [employeeUuid])
  return !!r.rows[0]?.must_change_password
}

// ---------------------------------------------------------------- identity_domain.service_signatures
const SIGNED_PATHS = new Set(['/api/v1/integrations/crm/context/', '/api/v1/integrations/crm/rewards-context/'])

function b64url(s: string) { return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64') }

export async function verifyServiceSignature(ctx: Ctx, cfg: ErpConfig): Promise<void> {
  const value = ctx.headers['x-mrerp-service'] ?? ''
  if (!value || value.length > 4096) throw new Error('Missing service signature')
  const keys = JSON.parse(readFileSync(cfg.crmBridgePublicKeysPath, 'utf8')).public_keys as Record<string, string>
  const [h, p, sig] = value.split('.')
  if (!h || !p || !sig) throw new Error('Malformed')
  const header = JSON.parse(b64url(h).toString('utf8'))
  if (header.alg !== 'EdDSA' || !keys[header.kid]) throw new Error('Bad header')
  if (!verifySig(null, Buffer.from(`${h}.${p}`), createPublicKey(keys[header.kid]), b64url(sig))) throw new Error('Bad signature')
  const c = JSON.parse(b64url(p).toString('utf8'))
  const now = Date.now() / 1000
  for (const k of ['iss', 'aud', 'iat', 'exp', 'jti', 'method', 'target', 'digest']) if (!(k in c)) throw new Error('Missing claim')
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud]
  if (c.iss !== 'mrecrm-session' || !aud.includes('mrerp-session-context')) throw new Error('Bad iss/aud')
  if (!Number.isInteger(c.iat) || !Number.isInteger(c.exp) || c.exp <= now || !(0 < c.exp - c.iat && c.exp - c.iat <= 30) || c.iat > now) throw new Error('Bad time')
  if ('nbf' in c && c.nbf > now) throw new Error('Not yet valid')
  const raw = Buffer.concat([Buffer.from([ctx.headers.cookie ?? '', ctx.headers['x-csrftoken'] ?? '', ctx.headers.origin ?? '', ctx.headers.referer ?? ''].join('\n') + '\n'), ctx.rawBody])
  if (c.method !== ctx.method || c.target !== ctx.fullPath || c.digest !== createHash('sha256').update(raw).digest('hex')
      || typeof c.jti !== 'string' || c.jti.length < 1 || c.jti.length > 128) throw new Error('Invalid claims')
  const nonce = createHash('sha256').update(c.jti).digest('hex')
  if (!(await cfg.cache.add('crm-session-nonce:' + nonce, 1, 60))) throw new Error('Replayed')
}

// ---------------------------------------------------------------- identity_domain.native
/** ADR-0187: a computer stays signed in 7 days since its last use. */
export const COMPUTER_AGE = 7 * 24 * 60 * 60
/** ADR-0165: a phone stays signed in until log out. Browsers keep a cookie at most 400 days; every use renews it. */
export const KEEP_AGE = 400 * 24 * 60 * 60
const KEEP_KEY = 'native_keep'
const isPhone = (ctx: Ctx) => /iPhone|iPod|Android|\bMobile\b/i.test(ctx.headers['user-agent'] ?? '')

const sessionAge = (ctx: Ctx) => ctx.session.get(KEEP_KEY) === true ? KEEP_AGE : COMPUTER_AGE

/** Is the session still within its time? Counted from the last use: phones 400 days, computers 7 days. */
export function nativeSessionAlive(ctx: Ctx, now: number): boolean {
  const started = ctx.session.get('native_started') ?? 0, seen = ctx.session.get('native_seen') ?? 0
  if (typeof started !== 'number' || typeof seen !== 'number' || now < started || now < seen) return false
  return now - seen < sessionAge(ctx)
}

/** Records a use of the session (at most once a minute) and moves its expiry. */
export function touchNativeSession(ctx: Ctx, now: number): void {
  if (now - (ctx.session.get<number>('native_seen') ?? 0) < 60) return
  ctx.session.set('native_seen', now)
  ctx.session.setExpiry(sessionAge(ctx))
}
export const PASSWORD_PATH = '/api/v1/people/employees/me/change-password/'

export function startNativeSession(ctx: Ctx) {
  const now = Date.now() / 1000
  ctx.session.set('native_started', now)
  ctx.session.set('native_seen', now)
  ctx.session.set(KEEP_KEY, isPhone(ctx))
  ctx.session.setExpiry(sessionAge(ctx))
}

// ---------------------------------------------------------------- identity_domain.view_as
export const VIEW_AS_KEY = 'view_as'
const VIEW_AS_MAX = 12 * 60 * 60

/** Username of the Admin acting as someone else for this request (ACTING_ADMIN), or null. */
export const actingAdmin = (ctx: Ctx): string | null => ctx.state.actingAdmin ?? null

async function viewAsTarget(db: Queryable, userId: unknown): Promise<AuthUser | null> {
  if (typeof userId !== 'number' && typeof userId !== 'string') return null
  const r = await db.query<{ id: number }>(
    `SELECT u.id FROM auth_user u JOIN people_domain_employee e ON e.identity_user_id = u.id
     WHERE u.id = $1 AND u.is_active AND e.employment_status IN ('probation','official')`, [Number(userId)])
  if (!r.rows.length) return null
  const user = await userById(db, r.rows[0].id)
  return user ? authUser(db, user) : null
}

export function erpMiddleware(cfg: ErpConfig): Middleware[] {
  const config: Middleware = (ctx, next) => { ctx.state.erp = cfg; return next() }

  const serviceSignature: Middleware = async (ctx, next) => {
    if (cfg.env === 'production' && SIGNED_PATHS.has(ctx.path)) {
      try { await verifyServiceSignature(ctx, cfg) } catch {
        return respond(403, { detail: 'Kênh xác thực không hợp lệ.', code: 'service_auth_failed' })
      }
    }
    return next()
  }

  const nativeSession: Middleware = async (ctx, next) => {
    if (cfg.identityMode !== 'native' || !ctx.user.isAuthenticated) return next()
    const now = Date.now() / 1000
    let actor = null
    try { actor = await getActorEmployee(ctx) } catch { actor = null }
    const valid = actor !== null && nativeSessionAlive(ctx, now)
    if (!valid) {
      await logout(ctx.db, ctx.session)
      ctx.user = ANONYMOUS; ctx.realUser = ANONYMOUS
      if (ctx.path === '/api/v1/auth/session/') return next()
      return respond(401, { detail: 'Phiên đăng nhập đã hết hiệu lực.', code: 'not_authenticated' })
    }
    const allowed = new Set(['/api/v1/auth/session/', '/api/v1/auth/logout/', PASSWORD_PATH])
    if (ctx.path.startsWith('/api/') && !allowed.has(ctx.path) && await mustChangePassword(ctx.db, actor!.uuid)) {
      return respond(403, { detail: 'Cần đổi mật khẩu trước khi tiếp tục.', code: 'password_change_required' })
    }
    if (!open_before_approval(ctx.path, actor!.uuid) && !(await profile_ready(actor as any, ctx.user as AuthUser))) {
      return respond(403, { detail: 'Hồ sơ của bạn cần HCNS duyệt trước khi dùng app.', code: 'profile_approval_required' })
    }
    // Polling the session endpoint does not keep idle sessions alive.
    if (ctx.path !== '/api/v1/auth/session/') touchNativeSession(ctx, now)
    const out = await next()
    if (ctx.path.startsWith('/api/v1/auth/')) out.headers['cache-control'] = 'no-store'
    return out
  }

  const viewAs: Middleware = async (ctx, next) => {
    const state = ctx.session?.get(VIEW_AS_KEY)
    if (!state) return next()
    const real = ctx.user
    let target: AuthUser | null = null
    if (real.isAuthenticated && real.is_superuser && typeof state === 'object' && Date.now() / 1000 - (state.started ?? 0) < VIEW_AS_MAX) {
      target = await viewAsTarget(ctx.db, state.user_id)
    }
    if (!target || target.id === real.id) { ctx.session.pop(VIEW_AS_KEY); return next() }
    ctx.realUser = real
    ctx.user = target
    ctx.state.actingAdmin = (real as AuthUser).username
    const out = await next()
    out.headers['cache-control'] = 'no-store'
    return out
  }

  return [config, djangoSession, serviceSignature, nativeSession, viewAs]
}
