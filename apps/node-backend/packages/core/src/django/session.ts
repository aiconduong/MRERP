// Django DB session backend (django.contrib.sessions.backends.db) on the shared django_session table.
import type { Queryable } from '../db.js'
import { randomString } from './password.js'
import { BadSignature, dumps, loads } from './signing.js'

const SALT = 'django.contrib.sessions.SessionStore'
const KEY_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'
export const SESSION_COOKIE_AGE = 60 * 60 * 24 * 7 * 2

export class Session {
  modified = false
  /** Set by flush(): the old row is gone and the cookie must be deleted unless a new key is saved. */
  flushed = false
  constructor(public key: string | null, public data: Record<string, any> = {}, public readonly cookieKey: string | null = key) {}
  get<T = any>(k: string): T | undefined { return this.data[k] }
  set(k: string, v: unknown) { this.data[k] = v; this.modified = true }
  pop<T = any>(k: string): T | undefined { const v = this.data[k]; if (k in this.data) { delete this.data[k]; this.modified = true } return v }
  has(k: string) { return k in this.data }
  isEmpty() { return Object.keys(this.data).length === 0 }
  /** Django set_expiry(int seconds). */
  setExpiry(seconds: number) { this.set('_session_expiry', seconds) }
  expiryAge(): number {
    const e = this.data._session_expiry
    return typeof e === 'number' ? e : SESSION_COOKIE_AGE
  }
}

export async function loadSession(db: Queryable, key: string | undefined, secret: string): Promise<Session> {
  if (!key) return new Session(null)
  const r = await db.query<{ session_data: string }>(
    'SELECT session_data FROM django_session WHERE session_key = $1 AND expire_date > now()', [key])
  if (!r.rows.length) return new Session(null, {}, key)
  try {
    return new Session(key, loads(r.rows[0].session_data, secret, SALT), key)
  } catch (e) {
    if (e instanceof BadSignature || e instanceof SyntaxError) return new Session(null, {}, key)
    throw e
  }
}

async function newKey(db: Queryable): Promise<string> {
  for (;;) {
    const k = randomString(32, KEY_CHARS)
    const r = await db.query('SELECT 1 FROM django_session WHERE session_key = $1', [k])
    if (!r.rows.length) return k
  }
}

export async function saveSession(db: Queryable, s: Session, secret: string): Promise<void> {
  if (!s.key) s.key = await newKey(db)
  const age = s.expiryAge()
  await db.query(
    `INSERT INTO django_session (session_key, session_data, expire_date) VALUES ($1, $2, now() + make_interval(secs => $3))
     ON CONFLICT (session_key) DO UPDATE SET session_data = EXCLUDED.session_data, expire_date = EXCLUDED.expire_date`,
    [s.key, dumps(s.data, secret, SALT), age])
}

/** Django flush(): drop the row and start an empty session with no key. */
export async function flushSession(db: Queryable, s: Session): Promise<void> {
  if (s.key) await db.query('DELETE FROM django_session WHERE session_key = $1', [s.key])
  s.data = {}
  s.key = null
  s.modified = true
  s.flushed = true
}

/** Django cycle_key(): same data under a new key; the old row is deleted. */
export async function cycleKey(db: Queryable, s: Session): Promise<void> {
  if (s.key) await db.query('DELETE FROM django_session WHERE session_key = $1', [s.key])
  s.key = null
  s.modified = true
}
