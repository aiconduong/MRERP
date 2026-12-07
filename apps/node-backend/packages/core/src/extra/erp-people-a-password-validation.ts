// django.contrib.auth.password_validation.validate_password with the MRERP AUTH_PASSWORD_VALIDATORS
// (UserAttributeSimilarity, MinimumLength(8), CommonPassword, NumericPassword) and LANGUAGE_CODE = "vi" messages.
// Returns the list of messages (Django ValidationError.messages order); an empty list means valid.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

/** Vietnamese verbose_name of the User fields compared (Django 5.2 vi catalog). */
const VERBOSE: Record<string, string> = { username: 'Tên đăng nhập', first_name: 'Tên', last_name: 'Họ', email: 'địa chỉ email' }
const USER_ATTRIBUTES = ['username', 'first_name', 'last_name', 'email'] as const
const MAX_SIMILARITY = 0.7
const MIN_LENGTH = 8

let common: Set<string> | null = null
function commonPasswords(): Set<string> {
  if (!common) {
    const path = fileURLToPath(new URL('./erp-people-a-common-passwords.txt.gz', import.meta.url))
    common = new Set(gunzipSync(readFileSync(path)).toString('utf8').split('\n').map(x => x.trim()))
  }
  return common
}

/** difflib.SequenceMatcher(a, b).quick_ratio() */
function quickRatio(a: string, b: string): number {
  const A = [...a], B = [...b]
  const avail = new Map<string, number>()
  for (const ch of B) avail.set(ch, (avail.get(ch) ?? 0) + 1)
  let matches = 0
  for (const ch of A) {
    const n = avail.get(ch) ?? 0
    if (n > 0) { matches++; avail.set(ch, n - 1) }
  }
  const total = A.length + B.length
  return total ? (2 * matches) / total : 1
}

function exceedsMaximumLengthRatio(password: string, maxSimilarity: number, value: string): boolean {
  const pwdLen = [...password].length
  const lengthBoundSimilarity = (maxSimilarity / 2) * pwdLen
  const valueLen = [...value].length
  return pwdLen >= 10 * valueLen && valueLen < lengthBoundSimilarity
}

export interface PasswordUser { username?: string | null; first_name?: string | null; last_name?: string | null; email?: string | null }

export function validatePassword(password: string, user?: PasswordUser | null): string[] {
  const errors: string[] = []
  // UserAttributeSimilarityValidator
  if (user) {
    const pw = password.toLowerCase()
    outer: for (const attr of USER_ATTRIBUTES) {
      const value = user[attr]
      if (!value || typeof value !== 'string') continue
      const lower = value.toLowerCase()
      // re.split(r"\W+", value_lower) + [value_lower]
      const parts = [...lower.split(/[^\p{L}\p{N}_]+/u), lower]
      for (const part of parts) {
        if (exceedsMaximumLengthRatio(pw, MAX_SIMILARITY, part)) continue
        if (quickRatio(pw, part) >= MAX_SIMILARITY) {
          errors.push(`Mật khẩu quá giống với ${VERBOSE[attr]}.`)
          break outer
        }
      }
    }
  }
  // MinimumLengthValidator (the vi catalog has no entry for the Django 5.2 msgid, so English is shown).
  if ([...password].length < MIN_LENGTH) errors.push(`This password is too short. It must contain at least ${MIN_LENGTH} characters.`)
  // CommonPasswordValidator
  if (commonPasswords().has(password.toLowerCase().trim())) errors.push('Mật khẩu này quá phổ biến.')
  // NumericPasswordValidator (str.isdigit)
  if (password.length > 0 && /^\p{Nd}+$/u.test(password)) errors.push('Mật khẩu này hoàn toàn là số.')
  return errors
}
