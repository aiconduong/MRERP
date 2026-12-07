// Port of identity_domain/views.py: local OIDC pilot endpoints (/api/v1/auth/oidc/...). Production uses native
// Identity; every view here answers 404 unless IDENTITY_MODE is "oidc".
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import {
  ApiError, type Ctx, type Out, atomic, authUser, currentDb, defineView, login, logout, noContent, notFound, rawResponse, respond,
  userById,
} from '@mrerp/core'
import { getActorEmployee } from '../platform/identity.js'
import { settings } from '../config/settings.js'
import type { IdentityLink, IdentitySession } from './models.js'
import { IdentityUnavailable, InvalidIdentity, admin, decode, decrypt, encrypt, token_request, token_urlsafe, urlencode, user_path } from './provider.js'

/** HttpResponseRedirect(url) */
export const redirect = (url: string): Out => rawResponse(302, '', 'text/html; charset=utf-8', { location: url })

class KeyError extends Error {}

/** safe_next(value): only same-origin absolute paths survive. */
export function safe_next(value: unknown): string {
  const text = value === null || value === undefined || value === '' ? '/' : String(value)
  // urlsplit() of a single-slash path has no scheme or netloc and never raises.
  const ok = text.startsWith('/') && !text.startsWith('//') && !text.includes('\\') && !Array.from(text).some(c => c.codePointAt(0)! < 32)
  return ok ? text : '/'
}

export function require_oidc(): void {
  if (settings().IDENTITY_MODE !== 'oidc') throw notFound()
}

interface Pending { nonce: string; verifier: string; at: number; next: string }

/** StartView.get: create state/nonce/PKCE and redirect to Keycloak. */
async function start(request: Ctx, query: Record<string, string>): Promise<Out> {
  require_oidc()
  const s = settings()
  const state = token_urlsafe(32), nonce = token_urlsafe(32), verifier = token_urlsafe(64)
  const stored: Record<string, Pending> = request.session.get('oidc_pending') ?? {}
  let pending: Record<string, Pending> = Object.fromEntries(Object.entries(stored).filter(([, v]) => Date.now() / 1000 - v.at < 300))
  if (Object.keys(pending).length >= 5) delete pending[Object.keys(pending)[0]]
  pending = { ...pending, [state]: { nonce, verifier, at: Date.now() / 1000, next: safe_next(query.next) } }
  request.session.set('oidc_pending', pending)
  const q: Record<string, string> = {
    client_id: s.OIDC_CLIENT_ID, response_type: 'code', scope: 'openid profile', redirect_uri: s.OIDC_REDIRECT_URI, state, nonce,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  }
  if (query.action === 'password') q.kc_action = 'UPDATE_PASSWORD'
  return redirect(s.OIDC_ISSUER + '/protocol/openid-connect/auth?' + urlencode(q))
}

export const StartView = defineView({ get: request => start(request, request.query) }, { auth: 'none', permission: 'any' })

const compareDigest = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export const CallbackView = defineView({
  async get(request) {
    require_oidc()
    const s = settings()
    const pending: Record<string, Pending> = { ...(request.session.get('oidc_pending') ?? {}) }
    const key = request.query.state ?? ''
    const attempt = Object.prototype.hasOwnProperty.call(pending, key) ? pending[key] : null
    delete pending[key]
    request.session.set('oidc_pending', pending)
    if (!attempt || Date.now() / 1000 - attempt.at > 300 || request.query.error || !request.query.code) {
      return redirect(s.OIDC_APP_URL + '/?login_error=invalid')
    }
    try {
      const tokens = await token_request({ grant_type: 'authorization_code', code: request.query.code, redirect_uri: s.OIDC_REDIRECT_URI, code_verifier: attempt.verifier })
      if (!('id_token' in tokens)) throw new KeyError('id_token')
      const claims = await decode(tokens.id_token)
      if (!compareDigest(String(claims.nonce ?? ''), attempt.nonce)) throw new InvalidIdentity()
      if (!('sub' in claims)) throw new KeyError('sub')
      const db = currentDb()
      const link = (await db.query<IdentityLink>(
        `SELECT * FROM identity_domain_identitylink WHERE issuer = $1 AND subject = $2 AND sync_state = 'ready' AND desired_active ORDER BY id LIMIT 1`,
        [s.OIDC_ISSUER, claims.sub])).rows[0]
      const row = link ? await userById(db, link.user_id) : null
      if (!link || !row || !row.is_active) throw new InvalidIdentity()
      const user = await authUser(db, row)
      await getActorEmployee({ ...request, user, db } as Ctx)
      await login(db, request.session, user, request.settings.secretKey)
      request.rotateCsrf()
      if (!('expires_in' in tokens)) throw new KeyError('expires_in')
      tokens.expires_at = Date.now() / 1000 + tokens.expires_in
      const at = new Date().toISOString()
      const record = (await db.query<IdentitySession>(
        `INSERT INTO identity_domain_identitysession (id, sid, tokens, created_at, last_seen, revoked, user_id)
         VALUES ($1, $2, $3, $4, $4, false, $5) RETURNING *`, [randomUUID(), claims.sid ?? '', encrypt(tokens), at, user.id])).rows[0]
      request.session.set('identity_session', String(record.id))
      request.session.setExpiry(8 * 3600)
      await db.query(
        'UPDATE people_domain_employeeaccountstate SET must_change_password = false WHERE employee_id IN (SELECT uuid FROM people_domain_employee WHERE identity_user_id = $1)',
        [user.id])
      return redirect(s.OIDC_APP_URL + attempt.next)
    } catch (exc) {
      if (exc instanceof IdentityUnavailable) return redirect(s.OIDC_APP_URL + '/?login_error=unavailable')
      if (!(exc instanceof ApiError || exc instanceof KeyError || exc instanceof TypeError || exc instanceof SyntaxError)) throw exc
      return redirect(s.OIDC_APP_URL + '/?login_error=invalid')
    }
  },
}, { auth: 'none', permission: 'any' })

/** PasswordView(StartView): Keycloak's UPDATE_PASSWORD action for the signed-in person. */
export const PasswordView = defineView({
  async get(request) {
    require_oidc()
    if (!request.user.isAuthenticated) throw new InvalidIdentity()
    const { validate_session } = await import('./sessions.js')
    await validate_session(request)
    return start(request, { ...request.query, action: 'password', next: '/' })
  },
}, { permission: 'authenticated' })

export const BackchannelView = defineView({
  async post(request) {
    require_oidc()
    const raw = request.data?.logout_token
    const claims = await decode(raw === undefined ? '' : String(raw), { logout: true })
    const event = 'http://schemas.openid.net/event/backchannel-logout'
    const events = claims.events
    if (events === null || typeof events !== 'object' || Array.isArray(events) || !(event in events) || 'nonce' in claims
        || typeof claims.jti !== 'string' || !(claims.jti.length >= 1 && claims.jti.length <= 255) || !(claims.sub || claims.sid)
        || Math.abs(Date.now() / 1000 - Number(claims.iat)) > 300) {
      throw new InvalidIdentity()
    }
    await atomic(async () => {
      const db = currentDb()
      const created = (await db.query('INSERT INTO identity_domain_logoutreceipt (jti, created_at) VALUES ($1, $2) ON CONFLICT (jti) DO NOTHING RETURNING id',
        [claims.jti, new Date().toISOString()])).rows.length > 0
      if (created) {
        const where = ['l.issuer = $1']
        const params: unknown[] = [settings().OIDC_ISSUER]
        if (claims.sub) { params.push(claims.sub); where.push(`l.subject = $${params.length}`) }
        if (claims.sid) { params.push(claims.sid); where.push(`s.sid = $${params.length}`) }
        await db.query(
          `UPDATE identity_domain_identitysession s SET revoked = true, tokens = ''
           FROM identity_domain_identitylink l WHERE l.user_id = s.user_id AND ${where.join(' AND ')}`, params)
      }
    })
    return noContent()
  },
}, { auth: 'none', permission: 'any' })

/** logout_response(request): ends the ERP session and hands the browser a same-origin provider-logout ticket. */
export async function logout_response(request: Ctx): Promise<Out> {
  const db = currentDb()
  const user = request.user
  let subject = ''
  let record: IdentitySession | undefined
  if (user.isAuthenticated) {
    const link = (await db.query<IdentityLink>('SELECT * FROM identity_domain_identitylink WHERE user_id = $1', [user.id])).rows[0]
    subject = link ? link.subject : ''
    const sid = request.session.get('identity_session')
    if (sid !== undefined && sid !== null) {
      record = (await db.query<IdentitySession>('SELECT * FROM identity_domain_identitysession WHERE id = $1 AND user_id = $2 ORDER BY id LIMIT 1', [String(sid), user.id])).rows[0]
    }
  }
  let token = ''
  if (record) {
    try {
      token = decrypt(record.tokens).id_token ?? ''
    } catch (e) {
      if (!(e instanceof InvalidIdentity)) throw e
    }
    await db.query("UPDATE identity_domain_identitysession SET revoked = true, tokens = '' WHERE id = $1", [record.id])
  }
  await logout(db, request.session)
  // Browser receives a same-origin ticket, never ID/access/refresh tokens in URLs.
  if (token) {
    request.session.set('oidc_logout_token', encrypt({ subject }))
    return respond(200, { logout_url: '/api/v1/auth/oidc/logout/' })
  }
  return respond(200, { detail: 'Đã đăng xuất ERP. Phiên dịch vụ đăng nhập có thể chưa kết thúc.' })
}

export const ProviderLogoutView = defineView({
  async get(request) {
    require_oidc()
    const s = settings()
    // Revoke the IdP session server-side using its admin API, avoiding token-bearing URLs.
    const value = request.session.pop('oidc_logout_token') ?? ''
    try {
      if (value) await admin(user_path(decrypt(value).subject) + '/logout', null, 'POST')
    } catch (e) {
      if (e instanceof IdentityUnavailable || e instanceof InvalidIdentity) return redirect(s.OIDC_APP_URL + '/?login_error=logout_incomplete')
      throw e
    }
    return redirect(s.OIDC_APP_URL + '/')
  },
}, { auth: 'none', permission: 'any' })
