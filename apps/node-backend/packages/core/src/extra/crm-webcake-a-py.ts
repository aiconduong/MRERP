// Small CPython stand-ins used by the Webcake blacklist / form-mapping ports (key crm-webcake-a):
// str.isspace()/strip()/casefold()/splitlines(), len() in code points, Python `re` character classes for
// \s, \w and \d on str patterns (JS \s, \w, \b and \d differ), uuid.UUID(str) parsing, str() of JSON values,
// json.dumps(..., ensure_ascii=False), strict UTF-8 decoding and os.environ lookups through the runtime config.
import { runtime } from '../runtime.js'

/** Characters for which Python's str.isspace() is true (also what `\s` matches in a str pattern). */
export const PY_WS = '\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000'
/** `\s` of a Python str pattern, for RegExp sources built with the `u` flag. */
export const RE_S = `[${PY_WS}]`
/** `\w` of a Python str pattern (str.isalnum() or '_'), for RegExp sources with the `u` flag. */
export const RE_W_CHARS = '\\p{L}\\p{N}_'
export const RE_W = `[${RE_W_CHARS}]`
/** `\d` of a Python str pattern (Unicode decimal digits), for RegExp sources with the `u` flag. */
export const RE_D = '\\p{Nd}'

const WS = new RegExp(`^${RE_S}$`, 'u')
const LEAD = new RegExp(`^${RE_S}+`, 'u')
const TRAIL = new RegExp(`${RE_S}+$`, 'u')

export const pyIsSpace = (ch: string) => WS.test(ch)

/** str.strip() with no argument. */
export function pyStrip(s: string): string {
  return s.replace(LEAD, '').replace(TRAIL, '')
}

/** str.strip(chars) */
export function pyStripChars(s: string, chars: string): string {
  let a = 0, b = s.length
  while (a < b && chars.includes(s[a])) a++
  while (b > a && chars.includes(s[b - 1])) b--
  return s.slice(a, b)
}

/** len(str): code points, not UTF-16 units. */
export const pyLen = (s: string) => [...s].length

/** str.casefold() (full case folding; per code point so the final-sigma rule of toLowerCase never applies). */
export function pyCasefold(s: string): string {
  let out = ''
  for (const ch of s) {
    if (ch === 'İ') { out += 'i̇'; continue }
    const up = ch.toUpperCase()
    for (const u of up) out += u.toLowerCase()
  }
  return out
}

/** str.splitlines() */
export function pySplitlines(s: string): string[] {
  const out: string[] = []
  const re = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/g
  let last = 0
  for (const m of s.matchAll(re)) { out.push(s.slice(last, m.index)); last = m.index! + m[0].length }
  if (last < s.length) out.push(s.slice(last))
  return out
}

/** Python's ordering of str (code points), for sorted(). */
export function pyStrCmp(a: string, b: string): number {
  const x = [...a], y = [...b]
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!
    if (d) return d < 0 ? -1 : 1
  }
  return x.length === y.length ? 0 : x.length < y.length ? -1 : 1
}

/** Python ValueError raised by the helpers below. */
export class PyValueErr extends Error {
  constructor(msg: string) { super(msg); this.name = 'ValueError' }
}

/** str(uuid.UUID(hex)): accepts braces, "urn:uuid:", hyphens anywhere, upper case; throws PyValueErr / TypeError. */
export function pyUUID(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('one of the hex, bytes, bytes_le, fields, or int arguments must be given')
  let hex = value.split('urn:').join('').split('uuid:').join('')
  hex = pyStripChars(hex, '{}').split('-').join('')
  if (hex.length !== 32) throw new PyValueErr('badly formed hexadecimal UUID string')
  // int(hex, 16): optional surrounding whitespace, sign, 0x prefix and '_' between digits.
  const m = new RegExp(`^${RE_S}*([+-]?)(?:0[xX])?_?([0-9a-fA-F]+(?:_[0-9a-fA-F]+)*)${RE_S}*$`, 'u').exec(hex)
  if (!m) throw new PyValueErr('badly formed hexadecimal UUID string')
  let n = BigInt('0x' + m[2].split('_').join(''))
  if (m[1] === '-') n = -n
  if (n < 0n || n >= 1n << 128n) throw new PyValueErr('int is out of range (need a 128-bit value)')
  const h = n.toString(16).padStart(32, '0')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** Python float repr for a JS number (ints keep their integer text, as JSON ints do in Python). */
function pyNumStr(x: number): string {
  if (Number.isInteger(x) && Math.abs(x) < 1e21) return BigInt(x).toString()
  if (Number.isNaN(x)) return 'nan'
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf'
  const a = Math.abs(x)
  if (a >= 1e-4 && a < 1e16) return String(x)
  const [m, e] = x.toExponential().split('e')
  const n = Number(e)
  return `${m}e${n < 0 ? '-' : '+'}${String(Math.abs(n)).padStart(2, '0')}`
}

/** str(value) for values coming from JSON (None, bool, int, float, str); containers get a repr-like text. */
export function pyStr(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  if (value === true) return 'True'
  if (value === false) return 'False'
  if (typeof value === 'number') return pyNumStr(value)
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return '[' + value.map(pyRepr).join(', ') + ']'
  if (typeof value === 'object') return '{' + Object.entries(value as object).map(([k, v]) => `${pyRepr(k)}: ${pyRepr(v)}`).join(', ') + '}'
  return String(value)
}

function pyRepr(value: unknown): string {
  if (typeof value === 'string') return value.includes("'") && !value.includes('"') ? `"${value}"` : `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
  return pyStr(value)
}

/** Python truthiness of a JSON value. */
export function pyTruthy(value: unknown): boolean {
  if (value === null || value === undefined || value === false || value === 0 || value === '') return false
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'object') return Object.keys(value as object).length > 0
  return true
}

/** isinstance(value, dict) for parsed JSON. */
export const isDict = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** dict.get(key, default) */
export function pyGet(obj: Record<string, any>, key: string, dflt: unknown = null): any {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : dflt
}

/** json.dumps(value, ensure_ascii=False) (default separators ', ' and ': '). */
export function pyJsonDumpsU(value: unknown): string {
  const enc = (v: unknown): string => {
    if (v === null || v === undefined) return 'null'
    if (v === true) return 'true'
    if (v === false) return 'false'
    if (typeof v === 'number') return Number.isFinite(v) ? (Number.isInteger(v) ? pyNumStr(v) : pyNumStr(v)) : (Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity')
    if (typeof v === 'bigint') return v.toString()
    if (typeof v === 'string') return JSON.stringify(v)
    if (Array.isArray(v)) return '[' + v.map(enc).join(', ') + ']'
    if (v instanceof Map) return '{' + [...v.entries()].map(([k, x]) => JSON.stringify(String(k)) + ': ' + enc(x)).join(', ') + '}'
    if (typeof v === 'object') return '{' + Object.keys(v as object).map(k => JSON.stringify(k) + ': ' + enc((v as any)[k])).join(', ') + '}'
    return JSON.stringify(String(v))
  }
  return enc(value)
}

/** bytes.decode('utf-8') / decode('utf-8-sig'): invalid UTF-8 raises (a ValueError in Python). */
export function pyDecodeUtf8(raw: Uint8Array, { sig = false } = {}): string {
  let text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw)
  if (sig && text.startsWith('﻿')) text = text.slice(1)
  return text
}

/** os.environ.get(name): the runtime config's `extra` (CRM settings) first, then the process environment. */
export function pyEnv(name: string): string | undefined {
  try {
    const extra = runtime().config?.extra
    if (extra && Object.prototype.hasOwnProperty.call(extra, name) && extra[name] !== undefined) return extra[name]
  } catch { /* outside a runtime: environment only */ }
  return process.env[name]
}
