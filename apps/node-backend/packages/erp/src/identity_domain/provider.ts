// Port of identity_domain/provider.py: fixed-endpoint Keycloak transport. Never logs upstream bodies or credentials.
// Local OIDC pilot only (settings refuse OIDC outside development/test).
import { createCipheriv, createDecipheriv, createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify as verifySig } from 'node:crypto'
import { ApiError, httpFetch, validationError } from '@mrerp/core'
import { settings } from '../config/settings.js'

/** IdentityUnavailable(APIException): 503, code identity_unavailable. */
export class IdentityUnavailable extends ApiError {
  static default_detail = 'Chưa kết nối được dịch vụ đăng nhập. Thử lại sau.'
  static default_code = 'identity_unavailable'
  constructor(detail: string = IdentityUnavailable.default_detail) { super(503, detail, 'identity_unavailable') }
}

/** InvalidIdentity(APIException): 401; no default_code of its own, so DRF's "error". */
export class InvalidIdentity extends ApiError {
  static default_detail = 'Phiên đăng nhập không còn hợp lệ. Vui lòng đăng nhập lại.'
  static default_code = 'error'
  constructor(detail: string = InvalidIdentity.default_detail) { super(401, detail, 'error') }
}

// ---------------------------------------------------------------- Python stdlib equivalents
/** urllib.parse.quote(value, safe) */
export function quote(value: string, safe = '/'): string {
  return Array.from(Buffer.from(value, 'utf8')).map(b => {
    const c = String.fromCharCode(b)
    return /[A-Za-z0-9_.\-~]/.test(c) || (b < 0x80 && safe.includes(c)) ? c : '%' + b.toString(16).toUpperCase().padStart(2, '0')
  }).join('')
}

/** urllib.parse.quote_plus */
const quotePlus = (value: string) => quote(value, ' ').replace(/ /g, '+')

/** str(value) for the primitive values sent to Keycloak. */
function pyStr(v: unknown): string {
  if (v === null || v === undefined) return 'None'
  if (v === true) return 'True'
  if (v === false) return 'False'
  return String(v)
}

/** urllib.parse.urlencode(dict) */
export function urlencode(data: Record<string, unknown>): string {
  return Object.entries(data).map(([k, v]) => `${quotePlus(pyStr(k))}=${quotePlus(pyStr(v))}`).join('&')
}

/** json.dumps(value) with Python's default separators and ensure_ascii. */
export function json_dumps(value: unknown): string {
  const esc = (s: string) => JSON.stringify(s).replace(/[\u007f-￿]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))
  const walk = (v: unknown): string => {
    if (v === null || v === undefined) return 'null'
    if (typeof v === 'boolean') return v ? 'true' : 'false'
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : (Number.isFinite(v) ? pyFloat(v) : (Number.isNaN(v) ? 'NaN' : (v > 0 ? 'Infinity' : '-Infinity')))
    if (typeof v === 'string') return esc(v)
    if (Array.isArray(v)) return '[' + v.map(walk).join(', ') + ']'
    if (typeof v === 'object') return '{' + Object.entries(v as Record<string, unknown>).map(([k, x]) => `${esc(k)}: ${walk(x)}`).join(', ') + '}'
    return esc(String(v))
  }
  return walk(value)
}

/** repr(float) */
function pyFloat(v: number): string {
  let s = String(v)
  if (/e/.test(s)) {
    const [m, e] = s.split('e')
    const exp = Number(e)
    s = `${m}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`
  }
  return s
}

/** secrets.token_urlsafe(n) */
export const token_urlsafe = (n: number) => randomBytes(n).toString('base64url')

// ---------------------------------------------------------------- transport
const MAX_BODY = 2 * 1024 * 1024

/** call(path, *, data=None, token=None, method=None, admin=False) */
export async function call(path: string, o: { data?: Record<string, unknown> | null; token?: string | null; method?: string | null; admin?: boolean } = {}): Promise<any> {
  const s = settings()
  const url = s.OIDC_INTERNAL_BASE + path
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (o.token) headers.Authorization = 'Bearer ' + o.token
  let body: string | undefined
  if (o.data !== undefined && o.data !== null) {
    if (o.admin) {
      headers['Content-Type'] = 'application/json'
      body = json_dumps(o.data)
    } else {
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
      body = urlencode(o.data)
    }
  }
  const method = o.method ?? (body !== undefined ? 'POST' : 'GET')
  let raw: Buffer
  try {
    const response = await httpFetch(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(3000) })
    if (response.status < 200 || response.status > 299) {
      // urllib HTTPError (redirects are refused by NoRedirect and surface as errors too).
      if ((response.status === 400 || response.status === 401) && path.endsWith('/token')) throw new InvalidIdentity()
      if (response.status === 409) throw validationError('Tài khoản đã tồn tại hoặc xung đột. Kiểm tra lại liên kết.')
      throw new IdentityUnavailable()
    }
    raw = Buffer.from(await response.arrayBuffer()).subarray(0, MAX_BODY)
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new IdentityUnavailable()
  }
  if (!raw.length) return {}
  try { return JSON.parse(raw.toString('utf8')) } catch { throw new IdentityUnavailable() }
}

export function endpoint(name: string): string {
  return `/realms/${settings().OIDC_REALM}/protocol/openid-connect/${name}`
}

/** token_request(**fields) */
export async function token_request(fields: Record<string, unknown>): Promise<any> {
  const s = settings()
  return call(endpoint('token'), { data: { client_id: s.OIDC_CLIENT_ID, client_secret: s.OIDC_CLIENT_SECRET, ...fields } })
}

export async function introspect(access: string): Promise<any> {
  const s = settings()
  const value = await call(endpoint('token/introspect'), { data: { client_id: s.OIDC_CLIENT_ID, client_secret: s.OIDC_CLIENT_SECRET, token: access } })
  if (!value?.active) throw new InvalidIdentity()
  return value
}

// ---------------------------------------------------------------- JWT (PyJWT RS256 subset)
class JwtError extends Error {}

function segment(text: string): any {
  if (!/^[A-Za-z0-9_\-=]*$/.test(text)) throw new JwtError('Invalid header padding')
  try { return JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) } catch { throw new JwtError('Invalid segment') }
}

/** jwt.get_unverified_header */
function unverifiedHeader(encoded: string): Record<string, unknown> {
  const parts = encoded.split('.')
  if (parts.length !== 3) throw new JwtError('Not enough segments')
  const header = segment(parts[0])
  if (header === null || typeof header !== 'object' || Array.isArray(header)) throw new JwtError('Invalid header string: must be a json object')
  if ('kid' in header && typeof header.kid !== 'string') throw new JwtError('Key ID header parameter must be a string')
  return header
}

/** jwt.decode(encoded, key, algorithms=['RS256'], audience, issuer, options={'require': [...]}, leeway=5) */
function jwtDecode(encoded: string, jwk: Record<string, unknown>, o: { audience: string; issuer: string; require: string[]; leeway: number }): Record<string, any> {
  const [h, p, sig] = encoded.split('.')
  const header = unverifiedHeader(encoded)
  if (header.alg !== 'RS256') throw new JwtError('The specified alg value is not allowed')
  let key
  try { key = createPublicKey({ key: jwk as any, format: 'jwk' }) } catch { throw new JwtError('Invalid key') }
  if (!/^[A-Za-z0-9_\-=]*$/.test(sig)) throw new JwtError('Invalid crypto padding')
  if (!verifySig('sha256', Buffer.from(`${h}.${p}`), key, Buffer.from(sig, 'base64url'))) throw new JwtError('Signature verification failed')
  const payload = segment(p)
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) throw new JwtError('Invalid payload string: must be a json object')
  for (const claim of o.require) if (payload[claim] === undefined || payload[claim] === null) throw new JwtError(`Token is missing the "${claim}" claim`)
  const now = Math.floor(Date.now() / 1000)
  const toInt = (v: unknown) => {
    const n = typeof v === 'number' ? v : (typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v) ? Number(v) : NaN)
    if (!Number.isFinite(n)) throw new JwtError('Invalid claim')
    return Math.trunc(n)
  }
  if ('iat' in payload && toInt(payload.iat) > now + o.leeway) throw new JwtError('The token is not yet valid (iat)')
  if ('nbf' in payload && toInt(payload.nbf) > now + o.leeway) throw new JwtError('The token is not yet valid (nbf)')
  if ('exp' in payload && toInt(payload.exp) <= now - o.leeway) throw new JwtError('Signature has expired')
  if (!('iss' in payload)) throw new JwtError('Token is missing the "iss" claim')
  if (payload.iss !== o.issuer) throw new JwtError('Invalid issuer')
  if (!('aud' in payload)) throw new JwtError('Token is missing the "aud" claim')
  const aud = typeof payload.aud === 'string' ? [payload.aud] : payload.aud
  if (!Array.isArray(aud) || aud.some(a => typeof a !== 'string') || !aud.includes(o.audience)) throw new JwtError('Audience doesn\'t match')
  return payload
}

/** decode(encoded, *, logout=False): RS256 ID/logout token signed by a Keycloak certificate. */
export async function decode(encoded: string, o: { logout?: boolean } = {}): Promise<Record<string, any>> {
  const s = settings()
  let result: Record<string, any>
  try {
    const header = unverifiedHeader(String(encoded))
    const certs = await call(endpoint('certs'))
    const keys = certs?.keys
    if (keys === undefined) throw new JwtError('KeyError')
    const key = (keys as any[]).find(k => { if (!('kid' in k)) throw new JwtError('KeyError'); return k.kid === header.kid && k.kty === 'RSA' })
    if (!key) throw new JwtError('StopIteration')
    result = jwtDecode(String(encoded), key, { audience: s.OIDC_CLIENT_ID, issuer: s.OIDC_ISSUER, require: o.logout ? ['iss', 'aud', 'iat'] : ['iss', 'aud', 'exp', 'iat', 'sub'], leeway: 5 })
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new InvalidIdentity()
  }
  if ((result.azp ?? s.OIDC_CLIENT_ID) !== s.OIDC_CLIENT_ID) throw new InvalidIdentity()
  return result
}

// ---------------------------------------------------------------- Fernet (cryptography.fernet, byte-compatible)
export interface Cipher { encrypt(data: Buffer): string; decrypt(token: string): Buffer }

export function cipher(): Cipher {
  const key = createHash('sha256').update(settings().SECRET_KEY + ':oidc-tokens', 'utf8').digest()
  const signing = key.subarray(0, 16), encryption = key.subarray(16)
  return {
    encrypt(data) {
      const iv = randomBytes(16)
      const ts = Buffer.alloc(8)
      ts.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000)))
      const c = createCipheriv('aes-128-cbc', encryption, iv)
      const body = Buffer.concat([Buffer.from([0x80]), ts, iv, c.update(data), c.final()])
      const mac = createHmac('sha256', signing).update(body).digest()
      return Buffer.concat([body, mac]).toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
    },
    decrypt(token) {
      if (typeof token !== 'string') throw new Error('InvalidToken')
      const data = Buffer.from(token.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
      if (!data.length || data[0] !== 0x80 || data.length < 9 + 16 + 32) throw new Error('InvalidToken')
      const body = data.subarray(0, data.length - 32), mac = data.subarray(data.length - 32)
      if (!timingSafeEqual(createHmac('sha256', signing).update(body).digest(), mac)) throw new Error('InvalidToken')
      const iv = body.subarray(9, 25)
      const d = createDecipheriv('aes-128-cbc', encryption, iv)
      return Buffer.concat([d.update(body.subarray(25)), d.final()])
    },
  }
}

export function encrypt(value: unknown): string {
  return cipher().encrypt(Buffer.from(json_dumps(value), 'utf8'))
}

export function decrypt(value: string): any {
  try {
    return JSON.parse(cipher().decrypt(value).toString('utf8'))
  } catch {
    throw new InvalidIdentity()
  }
}

/** admin(path='', data=None, method=None): Keycloak admin API with a client-credentials token. */
export async function admin(path = '', data: Record<string, unknown> | null = null, method: string | null = null): Promise<any> {
  const s = settings()
  const token = (await call(endpoint('token'), { data: { grant_type: 'client_credentials', client_id: s.OIDC_ADMIN_CLIENT_ID, client_secret: s.OIDC_ADMIN_CLIENT_SECRET } })).access_token
  if (token === undefined) throw new Error("KeyError: 'access_token'")
  return call('/admin/realms/' + s.OIDC_REALM + path, { data, method, token, admin: true })
}

export function user_path(subject: string): string {
  return '/users/' + quote(subject, '')
}
