// Small Python/DRF stand-ins shared by the Webcake dynamic / setup / test / reporting ports (key crm-webcake-f):
// AuthenticationFailed (DRF turns it into 401 + WWW-Authenticate only on views whose first authenticator has an
// authenticate_header, e.g. webcake_test.TestWebhookAuth; elsewhere 403), aware-datetime instants in microseconds
// for values read from Postgres / ported helpers, and Python str.isdigit().
import { ApiError, apiError } from '../http/errors.js'

/** Codes of DRF AuthenticationFailed / NotAuthenticated raised by the ported CRM modules. */
export const AUTHENTICATION_CODES = new Set(['authentication_failed', 'not_authenticated', 'page_access_unavailable', 'webcake_configuration_deleted'])

/** rest_framework.exceptions.AuthenticationFailed(detail, code). 403 unless the view has an authenticate header. */
export function authenticationFailed(detail = 'Incorrect authentication credentials.', code = 'authentication_failed'): ApiError {
  const e = apiError(403, detail, code)
  ;(e as any).authenticationFailed = true
  return e
}

/** isinstance(exc, (NotAuthenticated, AuthenticationFailed)) */
export function isAuthenticationFailed(e: unknown): e is ApiError {
  return e instanceof ApiError && ((e as any).authenticationFailed === true || (e.status === 403 && !!e.code && AUTHENTICATION_CODES.has(e.code)) || e.status === 401)
}

/** DRF APIView.handle_exception with authenticate_header 'Bearer': the same error answered as 401. */
export function asBearer401(e: ApiError): ApiError {
  const out = new ApiError(401, e.data, e.code, { ...e.headers, 'www-authenticate': 'Bearer' })
  ;(out as any).authenticationFailed = true
  return out
}

const TS = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,6})\d*)?)?(Z|[+-]\d{2}(?::?\d{2})?)?$/

/**
 * Epoch microseconds of an aware datetime: a JS Date, Postgres timestamptz text / ISO text (naive text is UTC),
 * or a PyDateTime ({y, mo, d, h, mi, s, us, offset}, naive = UTC).
 */
export function instantUs(value: unknown): number {
  if (value instanceof Date) return value.getTime() * 1000
  if (typeof value === 'string') {
    const m = TS.exec(value.trim())
    if (!m) throw new Error(`Unparseable timestamp: ${value}`)
    let offset = 0
    if (m[8] && m[8] !== 'Z') {
      const digits = m[8].slice(1).replace(':', '')
      offset = (m[8][0] === '-' ? -1 : 1) * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4) || 0))
    }
    const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)) - offset * 60000
    return ms * 1000 + Number((m[7] ?? '').padEnd(6, '0'))
  }
  if (value && typeof value === 'object' && 'y' in (value as any)) {
    const d = value as { y: number; mo: number; d: number; h: number; mi: number; s: number; us: number; offset: number | null }
    return (Date.UTC(d.y, d.mo - 1, d.d, d.h, d.mi, d.s) - (d.offset ?? 0) * 60000) * 1000 + d.us
  }
  throw new TypeError('not a datetime')
}

/** Calendar date (YYYY-MM-DD) of an instant in a fixed +07:00 zone (Asia/Ho_Chi_Minh has no DST). */
export function localDateOf(value: unknown, offsetMinutes = 420): string {
  const us = instantUs(value)
  const t = new Date(Math.floor(us / 1000) + offsetMinutes * 60000)
  return `${String(t.getUTCFullYear()).padStart(4, '0')}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}

/** str.isdigit() (decimal digits plus the superscript / subscript / circled digits Python counts). */
export function pyIsDigit(s: string): boolean {
  return s.length > 0 && /^[\p{Nd}²³¹⁰⁴-⁹₀-₉①-⑨⑴-⑼⒈-⒐⓪⓵-⓽⓿❶-❾➀-➈➊-➒\u{10A40}-\u{10A43}\u{1F100}-\u{1F10A}]+$/u.test(s)
}

/** int(str) as Python parses it (whitespace, sign, '_' between digits); null when Python raises ValueError. */
export function pyIntOrNull(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isInteger(raw) ? raw : Math.trunc(raw)
  if (typeof raw !== 'string') return null
  const m = /^[\s  - 　]*([+-]?\d+(?:_\d+)*)[\s  - 　]*$/u.exec(raw)
  return m ? Number(m[1].replace(/_/g, '')) : null
}
