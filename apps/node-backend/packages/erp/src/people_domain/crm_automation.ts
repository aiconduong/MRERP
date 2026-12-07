// Port of people_domain/crm_automation.py: purpose-bound, read-only authorization for CRM scheduled collection.
// AutomationContextView is mounted from config/urls.py at api/v1/integrations/crm/automation-context/.
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  ApiError, type AuthUser, type Ctx, authUser, b64Decode, currentCache, currentDb, defineView, isAuthenticated, permissionDenied,
  respond, type User, uuidField, validationError,
} from '@mrerp/core'
import { crm_context, local_gate } from './crm_bridge.js'
import { people_settings } from './identity_adapter.js'
import type { Employee } from './models.js'

export const PATH = '/api/v1/integrations/crm/automation-context/'

/** rest_framework.exceptions.AuthenticationFailed with authenticate_header 'Bearer' (401 + WWW-Authenticate). */
export const authenticationFailed = (detail: string) => new ApiError(401, detail, 'authentication_failed', { 'www-authenticate': 'Bearer' })

const REQUIRED = ['iss', 'aud', 'iat', 'exp', 'scope', 'method', 'target', 'body_sha256']

/** A Python int in JSON (bool is an int subclass for PyJWT, but `type(x) is int` refuses it later). */
const isNumber = (v: unknown) => typeof v === 'number' && Number.isFinite(v)

/** jwt.decode(token, key, algorithms=['EdDSA'], issuer, audience, options={'require': REQUIRED}) for PyJWT 2.10. */
function decodeJwt(token: string, keys: Record<string, string>): Record<string, any> {
  const parts = token.split('.')
  if (parts.length !== 3) throw new Error('DecodeError')
  const [h, p, s] = parts
  const header = JSON.parse(b64Decode(h).toString('utf8'))
  if (!header || typeof header !== 'object' || Array.isArray(header)) throw new Error('DecodeError')
  // keys[jwt.get_unverified_header(token)['kid']]
  if (!('kid' in header)) throw new Error('KeyError')
  const pem = keys[header.kid]
  if (pem === undefined) throw new Error('KeyError')
  if (header.alg !== 'EdDSA') throw new Error('InvalidAlgorithmError')
  if (!verifySignature(null, Buffer.from(`${h}.${p}`), createPublicKey(pem), b64Decode(s))) throw new Error('InvalidSignatureError')
  const claims = JSON.parse(b64Decode(p).toString('utf8'))
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)) throw new Error('DecodeError')
  for (const k of REQUIRED) if (!(k in claims)) throw new Error('MissingRequiredClaimError')
  const now = Date.now() / 1000
  if (!isNumber(claims.iat)) throw new Error('InvalidIssuedAtError')
  if (claims.iat > now) throw new Error('ImmatureSignatureError')
  if ('nbf' in claims) { if (!isNumber(claims.nbf)) throw new Error('DecodeError'); if (claims.nbf > now) throw new Error('ImmatureSignatureError') }
  if (!isNumber(claims.exp)) throw new Error('DecodeError')
  if (claims.exp <= now) throw new Error('ExpiredSignatureError')
  const aud = claims.aud
  const auds = typeof aud === 'string' ? [aud] : Array.isArray(aud) && aud.every(a => typeof a === 'string') ? aud : null
  if (!auds || !auds.includes('mrerp-automation-context')) throw new Error('InvalidAudienceError')
  if (claims.iss !== 'mrecrm-automation') throw new Error('InvalidIssuerError')
  if ('sub' in claims && typeof claims.sub !== 'string') throw new Error('InvalidSubjectError')
  if ('jti' in claims && typeof claims.jti !== 'string') throw new Error('InvalidJTIError')
  return claims
}

/** AutomationAuthentication.authenticate */
export async function AutomationAuthentication(ctx: Ctx): Promise<void> {
  const settings = people_settings()
  try {
    local_gate()
    const value = ctx.headers.authorization ?? ''
    if (ctx.method !== 'POST' || ctx.fullPath !== PATH || ctx.rawBody.length > 1024 || !value.startsWith('Bearer ') || value.length > 4096) {
      throw new Error('ValueError')
    }
    const token = value.slice(7)
    const keys = JSON.parse(readFileSync(settings.CRM_AUTOMATION_KEYS, 'utf8')).public_keys
    const claims = decodeJwt(token, keys)
    const intLike = (v: unknown) => typeof v === 'number' && Number.isInteger(v)
    if (claims.scope !== 'crm:automation-context' || claims.method !== 'POST' || claims.target !== PATH
        || claims.body_sha256 !== createHash('sha256').update(ctx.rawBody).digest('hex')
        || !intLike(claims.iat) || !intLike(claims.exp) || !(0 < claims.exp - claims.iat && claims.exp - claims.iat <= 30)) {
      throw new Error('ValueError')
    }
    if (settings.APP_ENV === 'production') {
      const nonce = claims.jti
      if (typeof nonce !== 'string' || !(1 <= [...nonce].length && [...nonce].length <= 128)) throw new Error('ValueError')
      let accepted: boolean
      try {
        accepted = await currentCache().add('crm-auto-nonce:' + createHash('sha256').update(nonce, 'utf8').digest('hex'), 'True', 60)
      } catch {
        throw authenticationFailed('Chưa xác minh được kênh chạy nền.')
      }
      if (!accepted) throw new Error('ValueError')
    }
  } catch (e) {
    if (e instanceof ApiError) throw e // NotFound from local_gate, the cache failure above
    throw authenticationFailed('Kênh chạy nền không hợp lệ.')
  }
  ctx.user = { isAuthenticated: true, id: null, perms: new Set<string>(), hasPerm: () => false } as any
  ctx.auth = { purpose: 'crm_automation' }
}

export const AutomationContextView = defineView({
  async post(ctx: Ctx) {
    const data = ctx.data
    const keys = data && typeof data === 'object' ? (Array.isArray(data) ? data.map(String) : Object.keys(data)) : typeof data === 'string' ? [...data] : []
    const set = new Set(keys)
    if (!(set.size === 2 && set.has('employee_uuid') && set.has('team_uuid'))) throw permissionDenied()
    // AutomationContextQuery
    const errors: Record<string, unknown> = {}
    if (Array.isArray(data)) throw validationError({ non_field_errors: ['Invalid data. Expected a dictionary, but got list.'] })
    const employee_uuid = uuidField(data, 'employee_uuid', errors)
    const team_uuid = uuidField(data, 'team_uuid', errors)
    if (Object.keys(errors).length) throw validationError(errors)
    const db = currentDb()
    const employee = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [employee_uuid])).rows[0]
    if (!employee || !employee.identity_user_id) throw permissionDenied()
    const userRow = (await db.query<User>('SELECT * FROM auth_user WHERE id = $1', [employee.identity_user_id])).rows[0]
    const user: AuthUser = await authUser(db, userRow)
    const c: Record<string, any> = await crm_context(user)
    if (c.team_read_access) {
      c.teams = c.write_teams ?? []
      c.team_read_access = false
      c.company_scope = (c.company_scope ?? false) && c.role === 'ceo'
    }
    const team = String(team_uuid)
    if (!['ceo', 'leader'].includes(c.role) || !(c.teams as { uuid: string }[]).some(t => t.uuid === team)) throw permissionDenied()
    c.teams = (c.teams as { uuid: string }[]).filter(t => t.uuid === team)
    c.employees = (c.employees as { team_uuid: string }[]).filter(e => e.team_uuid === team)
    c.performance_employees = (c.performance_employees as { team_uuid: string }[]).filter(e => e.team_uuid === team)
    return respond(200, c, { 'cache-control': 'no-store' })
  },
}, { authenticate: AutomationAuthentication, permissions: [isAuthenticated] })
