// Web Push (ADR-0184) on node:crypto: message encryption (RFC 8291 / 8188 aes128gcm) and the VAPID header (RFC 8292).
import { createCipheriv, createECDH, createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto'

export const b64 = (b: Buffer) => b.toString('base64url')
export const unb64 = (s: string) => Buffer.from(s, 'base64url')
const hmac = (key: Buffer, ...data: Buffer[]) => createHmac('sha256', key).update(Buffer.concat(data)).digest()
const text = (s: string) => Buffer.from(s, 'utf8')
const ONE = Buffer.from([1])

/** Hosts that deliver to phones and browsers. Anything else would let a person make the server call an address they choose. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/]
export function isPushEndpoint(value: string): boolean {
  let u: URL
  try { u = new URL(value) } catch { return false }
  return value.length <= 1000 && u.protocol === 'https:' && !u.port && !u.username && !u.password && PUSH_HOSTS.some(h => h.test(u.hostname))
}

/** p256dh is an uncompressed P-256 point, auth is 16 bytes. */
export function areDeviceKeys(p256dh: string, auth: string): boolean {
  if (!/^[\w-]{80,100}={0,2}$/.test(p256dh) || !/^[\w-]{20,30}={0,2}$/.test(auth) || unb64(auth).length !== 16) return false
  try { const e = createECDH('prime256v1'); e.generateKeys(); e.computeSecret(unb64(p256dh)); return unb64(p256dh).length === 65 } catch { return false }
}

/** The body only this phone can open. `fixed` is for the RFC test vector. */
export function encrypt(message: Buffer, p256dh: string, auth: string, fixed?: { privateKey: Buffer; salt: Buffer }): Buffer {
  const own = createECDH('prime256v1')
  if (fixed) own.setPrivateKey(fixed.privateKey); else own.generateKeys()
  const ownPublic = own.getPublicKey(), phone = unb64(p256dh), salt = fixed?.salt ?? randomBytes(16)
  const ikm = hmac(hmac(unb64(auth), own.computeSecret(phone)), text('WebPush: info\0'), phone, ownPublic, ONE)
  const prk = hmac(salt, ikm)
  const key = hmac(prk, text('Content-Encoding: aes128gcm\0'), ONE).subarray(0, 16)
  const nonce = hmac(prk, text('Content-Encoding: nonce\0'), ONE).subarray(0, 12)
  const c = createCipheriv('aes-128-gcm', key, nonce)
  const sealed = Buffer.concat([c.update(message), c.update(Buffer.from([2])), c.final(), c.getAuthTag()])
  const size = Buffer.alloc(4); size.writeUInt32BE(4096)
  return Buffer.concat([salt, size, Buffer.from([ownPublic.length]), ownPublic, sealed])
}

export interface ServerKey { publicKey: string; privatePem: string }
export function newServerKey(): ServerKey {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const jwk = publicKey.export({ format: 'jwk' })
  return { publicKey: b64(Buffer.concat([Buffer.from([4]), unb64(jwk.x!), unb64(jwk.y!)])), privatePem: privateKey.export({ format: 'pem', type: 'pkcs8' }) as string }
}

/** Authorization header that tells Apple / Google which server is sending. `subject` is the site address. */
export function vapidHeader(endpoint: string, key: ServerKey, subject: string, at: Date): string {
  const part = (o: object) => b64(text(JSON.stringify(o)))
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(at.getTime() / 1000) + 12 * 3600, sub: subject })}`
  return `vapid t=${body}.${b64(sign('sha256', text(body), { key: createPrivateKey(key.privatePem), dsaEncoding: 'ieee-p1363' }))}, k=${key.publicKey}`
}
