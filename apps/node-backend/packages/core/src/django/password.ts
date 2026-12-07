// Django PBKDF2PasswordHasher (Django 5.2): "pbkdf2_sha256$<iterations>$<salt>$<base64 hash>".
import { pbkdf2Sync, randomInt } from 'node:crypto'
import { constantTimeEqual } from './signing.js'

export const PBKDF2_ITERATIONS = 1_000_000
const SALT_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

export function randomString(length: number, chars = SALT_CHARS): string {
  let out = ''
  for (let i = 0; i < length; i++) out += chars[randomInt(chars.length)]
  return out
}

export function makePassword(raw: string, salt = randomString(22), iterations = PBKDF2_ITERATIONS): string {
  const hash = pbkdf2Sync(raw, salt, iterations, 32, 'sha256').toString('base64')
  return `pbkdf2_sha256$${iterations}$${salt}$${hash}`
}

export function isUsable(encoded: string | null | undefined): boolean {
  return !!encoded && !encoded.startsWith('!')
}

/** Returns {ok, mustUpdate}. Only pbkdf2_sha256 is accepted (Django's default and the only hasher configured). */
export function checkPassword(raw: string, encoded: string | null | undefined): { ok: boolean; mustUpdate: boolean } {
  if (!raw || !isUsable(encoded)) return { ok: false, mustUpdate: false }
  const parts = encoded!.split('$')
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return { ok: false, mustUpdate: false }
  const iterations = Number(parts[1])
  if (!Number.isInteger(iterations) || iterations <= 0) return { ok: false, mustUpdate: false }
  const ok = constantTimeEqual(makePassword(raw, parts[2], iterations), encoded!)
  return { ok, mustUpdate: ok && iterations !== PBKDF2_ITERATIONS }
}

/** Django's make_password(None): an unusable password. */
export function unusablePassword(): string {
  return '!' + randomString(40)
}
