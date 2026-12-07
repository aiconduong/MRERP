// Port of django.middleware.csrf (Django 5.2), cookie-based (CSRF_USE_SESSIONS = False).
import { randomString } from './password.js'
import { constantTimeEqual } from './signing.js'

const CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
export const SECRET_LENGTH = 32
export const CSRF_COOKIE_AGE = 60 * 60 * 24 * 7 * 52

export const newSecret = () => randomString(SECRET_LENGTH, CHARS)

export function mask(secret: string): string {
  const m = randomString(SECRET_LENGTH, CHARS)
  let cipher = ''
  for (let i = 0; i < SECRET_LENGTH; i++) cipher += CHARS[(CHARS.indexOf(secret[i]) + CHARS.indexOf(m[i])) % CHARS.length]
  return m + cipher
}

export function unmask(token: string): string {
  const m = token.slice(0, SECRET_LENGTH), cipher = token.slice(SECRET_LENGTH)
  let out = ''
  for (let i = 0; i < SECRET_LENGTH; i++) {
    out += CHARS[(CHARS.indexOf(cipher[i]) - CHARS.indexOf(m[i]) + CHARS.length) % CHARS.length]
  }
  return out
}

const validFormat = (t: string) => (t.length === SECRET_LENGTH || t.length === 2 * SECRET_LENGTH) && /^[a-zA-Z0-9]+$/.test(t)

/** Returns the stored secret from the cookie value, or null if missing/invalid (Django then rejects). */
export function secretFromCookie(cookie: string | undefined): string | null {
  if (!cookie || !validFormat(cookie)) return null
  return cookie.length === 2 * SECRET_LENGTH ? unmask(cookie) : cookie
}

export interface CsrfInput {
  method: string
  secure: boolean
  host: string
  origin?: string
  referer?: string
  cookie?: string
  headerToken?: string
  formToken?: string
  trustedOrigins: string[]
}

/** Returns null when allowed, otherwise Django's rejection reason (DRF prefixes "CSRF Failed: "). */
export function checkCsrf(i: CsrfInput): string | null {
  if (['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(i.method)) return null
  const good = `${i.secure ? 'https' : 'http'}://${i.host}`
  if (i.origin !== undefined) {
    if (i.origin !== good && !i.trustedOrigins.includes(i.origin)) return `Origin checking failed - ${i.origin} does not match any trusted origins.`
  } else if (i.secure) {
    if (!i.referer) return 'Referer checking failed - no Referer.'
    let ref: URL
    try { ref = new URL(i.referer) } catch { return 'Referer checking failed - Referer is malformed.' }
    if (ref.protocol !== 'https:') return 'Referer checking failed - Referer is insecure while host is secure.'
    const trustedHosts = i.trustedOrigins.filter(o => o.startsWith('https://')).map(o => new URL(o).host)
    if (ref.host !== i.host && !trustedHosts.includes(ref.host)) return `Referer checking failed - ${i.referer} does not match any trusted origins.`
  }
  if (!i.cookie) return 'CSRF cookie not set.'
  const cookieProblem = formatProblem(i.cookie)
  if (cookieProblem) return `CSRF cookie ${cookieProblem}.`
  const secret = secretFromCookie(i.cookie)!
  const token = i.formToken || i.headerToken || ''
  if (!token) return 'CSRF token missing.'
  const source = i.formToken ? 'POST' : "the 'X-Csrftoken' HTTP header"
  const problem = formatProblem(token)
  if (problem) return `CSRF token from ${source} ${problem}.`
  const candidate = token.length === 2 * SECRET_LENGTH ? unmask(token) : token
  if (!constantTimeEqual(candidate, secret)) return `CSRF token from ${source} incorrect.`
  return null
}

function formatProblem(t: string): string | null {
  if (t.length !== SECRET_LENGTH && t.length !== 2 * SECRET_LENGTH) return 'has incorrect length'
  if (!/^[a-zA-Z0-9]+$/.test(t)) return 'has invalid characters'
  return null
}
