// Port of identity_domain/sessions.py: server-side OIDC sessions (local pilot; IDENTITY_MODE "oidc" only).
import { ApiError, type Ctx, type Middleware, atomic, currentDb, now, respond } from '@mrerp/core'
import { getActorEmployee } from '../platform/identity.js'
import { canonical_uuid, settings } from '../config/settings.js'
import type { IdentityLink, IdentitySession } from './models.js'
import { InvalidIdentity, decrypt, encrypt, introspect, token_request } from './provider.js'

const HOURS_8 = 8 * 60 * 60 * 1000
const MINUTES_30 = 30 * 60 * 1000

/** Raw Postgres timestamptz text -> epoch ms. */
export function ts_ms(raw: string | Date): number {
  if (raw instanceof Date) return raw.getTime()
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(raw.trim())
  if (!m) return Date.parse(raw)
  let tz = m[3] ?? 'Z'
  if (/^[+-]\d{2}$/.test(tz)) tz += ':00'
  const frac = /\.(\d+)/.exec(m[2])
  const base = m[2].replace(/\.\d+$/, '')
  return Date.parse(`${m[1]}T${base}${frac ? '.' + frac[1].slice(0, 3).padEnd(3, '0') : ''}${tz}`)
}

export async function revoke_user(user_id: number | null): Promise<void> {
  await currentDb().query("UPDATE identity_domain_identitysession SET revoked = true, tokens = '' WHERE user_id = $1 AND NOT revoked", [user_id])
}

/** validate_session(request): employment, server-side session age, token refresh, introspection and link checks. */
export async function validate_session(request: Ctx): Promise<void> {
  if (!request.user.isAuthenticated) return
  const user = request.user
  await getActorEmployee({ ...request, user, db: currentDb() } as Ctx)
  let session_id: string
  try {
    const raw = request.session.get('identity_session')
    session_id = canonical_uuid(raw === undefined ? '' : (raw === null ? 'None' : String(raw)))
  } catch {
    throw new InvalidIdentity()
  }
  await atomic(async () => {
    const db = currentDb()
    const session = (await db.query<IdentitySession>(
      'SELECT * FROM identity_domain_identitysession WHERE id = $1 AND user_id = $2 AND NOT revoked ORDER BY id LIMIT 1 FOR UPDATE',
      [session_id, user.id])).rows[0]
    const at = now()
    if (!session || at.getTime() - ts_ms(session.created_at) >= HOURS_8 || at.getTime() - ts_ms(session.last_seen) >= MINUTES_30) {
      throw new InvalidIdentity()
    }
    const tokens = decrypt(session.tokens)
    if ((tokens.expires_at ?? 0) <= Date.now() / 1000 + 10) {
      if (!('refresh_token' in tokens)) throw new Error("KeyError: 'refresh_token'")
      const refreshed = await token_request({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })
      Object.assign(tokens, refreshed)
      tokens.expires_at = Date.now() / 1000 + refreshed.expires_in
      session.tokens = encrypt(tokens)
    }
    if (!('access_token' in tokens)) throw new Error("KeyError: 'access_token'")
    const claims = await introspect(tokens.access_token)
    const link = (await db.query<IdentityLink>('SELECT * FROM identity_domain_identitylink WHERE user_id = $1 ORDER BY id LIMIT 1', [user.id])).rows[0]
    const s = settings()
    if (!link || claims.sub !== link.subject || claims.iss !== s.OIDC_ISSUER || !link.desired_active || link.sync_state !== 'ready') {
      throw new InvalidIdentity()
    }
    await db.query('UPDATE identity_domain_identitysession SET tokens = $1, last_seen = $2 WHERE id = $3', [session.tokens, at.toISOString(), session.id])
  })
}

const SKIPPED = ['/api/v1/public/', '/api/v1/auth/oidc/', '/api/v1/auth/logout/']

/** Default codes of the APIException subclasses validate_session can raise (exc.default_code). */
function defaultCode(e: ApiError): string {
  if (e instanceof InvalidIdentity) return 'error'
  if (e.code) return e.code
  return e.status === 400 ? 'invalid' : 'error'
}

export const IdentityMiddleware: Middleware = async (request, next) => {
  if (settings().IDENTITY_MODE === 'oidc' && request.user.isAuthenticated && !SKIPPED.some(p => request.path.startsWith(p))) {
    try {
      await validate_session(request)
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      const detail = typeof e.data === 'string' ? e.data : JSON.stringify(e.data)
      return respond(e.status, { detail, code: defaultCode(e) })
    }
  }
  return next()
}
