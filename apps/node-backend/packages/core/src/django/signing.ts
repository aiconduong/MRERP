// Byte-compatible port of django.core.signing (Django 5.2) as used by the DB session backend.
// Sessions written by Django are read here and sessions written here are read by Django (ADR-0140).
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { deflateSync, inflateSync } from 'node:zlib'

const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

export class BadSignature extends Error {}

export function b64Encode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function b64Decode(text: string): Buffer {
  const pad = '='.repeat((4 - (text.length % 4)) % 4)
  return Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64')
}

export function b62Encode(n: number): string {
  if (n === 0) return '0'
  const sign = n < 0 ? '-' : ''
  let v = Math.abs(n), out = ''
  while (v > 0) { out = B62[v % 62] + out; v = Math.floor(v / 62) }
  return sign + out
}

export function b62Decode(s: string): number {
  if (s === '0') return 0
  let sign = 1
  if (s[0] === '-') { s = s.slice(1); sign = -1 }
  let n = 0
  for (const ch of s) { const i = B62.indexOf(ch); if (i < 0) throw new BadSignature('Bad timestamp'); n = n * 62 + i }
  return sign * n
}

/** django.utils.crypto.salted_hmac with sha256. */
export function saltedHmac(keySalt: string, value: string, secret: string): Buffer {
  const key = createHash('sha256').update(keySalt + secret).digest()
  return createHmac('sha256', key).update(value, 'utf8').digest()
}

export function constantTimeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function signature(value: string, salt: string, secret: string): string {
  return b64Encode(saltedHmac(salt + 'signer', value, secret))
}

/** Python json.dumps(obj, separators=(",", ":")) with ensure_ascii=True. */
export function pythonJson(obj: unknown): string {
  return JSON.stringify(obj).replace(/[\u007f-￿]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))
}

export function dumps(obj: unknown, secret: string, salt: string, compress = true, now = Date.now()): string {
  let data = Buffer.from(pythonJson(obj), 'latin1')
  let compressed = false
  if (compress) {
    const z = deflateSync(data)
    if (z.length < data.length - 1) { data = z; compressed = true }
  }
  let value = b64Encode(data)
  if (compressed) value = '.' + value
  value = `${value}:${b62Encode(Math.floor(now / 1000))}`
  return `${value}:${signature(value, salt, secret)}`
}

export function loads(signed: string, secret: string, salt: string, maxAgeSeconds?: number, now = Date.now()): any {
  const i = signed.lastIndexOf(':')
  if (i < 0) throw new BadSignature('No separator')
  const value = signed.slice(0, i), sig = signed.slice(i + 1)
  if (!constantTimeEqual(sig, signature(value, salt, secret))) throw new BadSignature('Signature does not match')
  const j = value.lastIndexOf(':')
  if (j < 0) throw new BadSignature('No timestamp')
  const payload = value.slice(0, j), ts = b62Decode(value.slice(j + 1))
  if (maxAgeSeconds !== undefined && now / 1000 - ts > maxAgeSeconds) throw new BadSignature('Signature expired')
  let data = payload.startsWith('.') ? inflateSync(b64Decode(payload.slice(1))) : b64Decode(payload)
  return JSON.parse(data.toString('latin1'))
}
