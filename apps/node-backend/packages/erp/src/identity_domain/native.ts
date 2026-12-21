// Port of identity_domain/native.py: native production sessions. No credentials or session IDs in logs/cache keys.
import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { ANONYMOUS, type Ctx, type Middleware, type Out, currentCache, currentDb, logout, respond } from '@mrerp/core'
import { getActorEmployee, mustChangePassword, nativeSessionAlive, startNativeSession, touchNativeSession } from '../platform/identity.js'
import { settings } from '../config/settings.js'

export const PASSWORD_PATH = '/api/v1/people/employees/me/change-password/'

/** time.time() */
const time = () => Date.now() / 1000

/** str(ipaddress.ip_address(value)); throws on invalid input. */
export function normalize_ip(value: string): string {
  const kind = isIP(value)
  if (kind === 4) return value
  if (kind === 6) return new URL(`http://[${value}]/`).hostname.slice(1, -1)
  throw new Error(`'${value}' does not appear to be an IPv4 or IPv6 address`)
}

/** str.casefold() (close approximation: full case folding of the common special cases). */
const casefold = (s: string) => s.toUpperCase().toLowerCase()

/** check_login_rate(request, username): a Response when refused, else null. */
export async function check_login_rate(request: Ctx, username: string): Promise<Out | null> {
  // Production edge overwrites X-Real-IP; backend ports must remain private.
  let address = request.req?.ip ?? ''
  if (settings().TRUST_PROXY_HEADERS) {
    try {
      address = normalize_ip(request.headers['x-real-ip'] ?? address)
    } catch {
      return respond(400, { detail: 'Yêu cầu đăng nhập không hợp lệ.' })
    }
  }
  const dimensions: [string, string, number][] = [['account', casefold(username), 10], ['address', address, 300]]
  try {
    const cache = currentCache()
    let exceeded = false
    for (const [kind, value, limit] of dimensions) {
      const digest = createHash('sha256').update(value, 'utf8').digest('hex')
      const key = `native-login:${kind}:${digest}`
      let count: number
      if (await cache.add(key, 1, 300)) {
        count = 1
      } else {
        try {
          count = await cache.incr(key)
        } catch (e) {
          if (!/not found/.test(String((e as Error)?.message))) throw e
          // Expired between add/incr: retry atomically, never disable limits.
          count = (await cache.add(key, 1, 300)) ? 1 : await cache.incr(key)
        }
      }
      exceeded = exceeded || count > limit
    }
    if (exceeded) return respond(429, { detail: 'Thử đăng nhập quá nhiều lần. Vui lòng thử lại sau.' }, { 'retry-after': '300' })
  } catch {
    return respond(503, { detail: 'Chưa kiểm tra được đăng nhập. Vui lòng thử lại.' })
  }
  return null
}

/** start_session(request) */
export const start_session = (request: Ctx): void => startNativeSession(request)

export const NativeSessionMiddleware: Middleware = async (request, next) => {
  if (settings().IDENTITY_MODE !== 'native' || !request.user.isAuthenticated) return next()
  const now = time()
  let actor = null
  let valid = false
  try {
    actor = await getActorEmployee(request)
    valid = nativeSessionAlive(request, now)
  } catch (e) {
    if ((e as any)?.status !== 403) throw e
    valid = false
  }
  if (!valid) {
    await logout(currentDb(), request.session)
    request.user = ANONYMOUS
    request.realUser = ANONYMOUS
    if (request.path === '/api/v1/auth/session/') return next()
    return respond(401, { detail: 'Phiên đăng nhập đã hết hiệu lực.', code: 'not_authenticated' })
  }
  const allowed = new Set(['/api/v1/auth/session/', '/api/v1/auth/logout/', PASSWORD_PATH])
  if (request.path.startsWith('/api/') && !allowed.has(request.path) && await mustChangePassword(currentDb(), actor!.uuid)) {
    return respond(403, { detail: 'Cần đổi mật khẩu trước khi tiếp tục.', code: 'password_change_required' })
  }
  // Polling the session endpoint does not keep idle sessions alive.
  if (request.path !== '/api/v1/auth/session/') touchNativeSession(request, now)
  const response = await next()
  if (request.path.startsWith('/api/v1/auth/')) response.headers['cache-control'] = 'no-store'
  return response
}
