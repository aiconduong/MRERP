// ADR-0154: the WebAuthn (passkey: Face ID / fingerprint) checks work.mrecom.vn does with @simplewebauthn/server,
// written on node:crypto so the image needs no new package. Registration uses attestation "none" (the authenticator's
// attestation statement is not checked, as with simplewebauthn + attestationType 'none'); every login checks the
// challenge, origin, RP ID hash, user-presence + user-verification flags, the signature and the sign counter.
import { createHash, createPublicKey, randomBytes, verify as verifySig } from 'node:crypto'

export const b64u = (buf: Buffer | Uint8Array) => Buffer.from(buf).toString('base64url')
export const fromB64u = (s: unknown): Buffer => {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*={0,2}$/.test(s)) throw new Error('mã hóa không hợp lệ')
  return Buffer.from(s, 'base64url')
}
const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest()

// ---------------------------------------------------------------- minimal CBOR (RFC 8949) decoder
/** Decode one CBOR item at `pos`; returns [value, next position]. Maps become Map (keys may be negative ints). */
export function cborDecode(buf: Buffer, pos = 0, depth = 0): [any, number] {
  if (depth > 16) throw new Error('CBOR quá sâu')
  if (pos >= buf.length) throw new Error('CBOR thiếu dữ liệu')
  const ib = buf[pos++], major = ib >> 5, info = ib & 31
  let len: number
  if (info < 24) len = info
  else if (info === 24) { len = buf.readUInt8(pos); pos += 1 }
  else if (info === 25) { len = buf.readUInt16BE(pos); pos += 2 }
  else if (info === 26) { len = buf.readUInt32BE(pos); pos += 4 }
  else if (info === 27) { const v = buf.readBigUInt64BE(pos); pos += 8; if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('CBOR số quá lớn'); len = Number(v) }
  else throw new Error('CBOR độ dài không hỗ trợ')
  switch (major) {
    case 0: return [len, pos]
    case 1: return [-1 - len, pos]
    case 2: if (pos + len > buf.length) throw new Error('CBOR thiếu dữ liệu'); return [buf.subarray(pos, pos + len), pos + len]
    case 3: if (pos + len > buf.length) throw new Error('CBOR thiếu dữ liệu'); return [buf.subarray(pos, pos + len).toString('utf8'), pos + len]
    case 4: { const a: any[] = []; for (let i = 0; i < len; i++) { const [v, p] = cborDecode(buf, pos, depth + 1); a.push(v); pos = p } return [a, pos] }
    case 5: { const m = new Map<any, any>(); for (let i = 0; i < len; i++) { const [k, p1] = cborDecode(buf, pos, depth + 1); const [v, p2] = cborDecode(buf, p1, depth + 1); m.set(k, v); pos = p2 } return [m, pos] }
    case 7: if (info === 20) return [false, pos]; if (info === 21) return [true, pos]; if (info === 22) return [null, pos]; throw new Error('CBOR kiểu không hỗ trợ')
    default: throw new Error('CBOR kiểu không hỗ trợ')
  }
}

// ---------------------------------------------------------------- authenticator data
interface AuthData { rpIdHash: Buffer; flags: number; counter: number; credentialId?: Buffer; cose?: Map<number, any> }
function parseAuthData(a: Buffer): AuthData {
  if (a.length < 37) throw new Error('authenticatorData quá ngắn')
  const out: AuthData = { rpIdHash: a.subarray(0, 32), flags: a[32], counter: a.readUInt32BE(33) }
  if (out.flags & 0x40) {
    let p = 37 + 16
    const n = a.readUInt16BE(p); p += 2
    out.credentialId = a.subarray(p, p + n); p += n
    const [cose] = cborDecode(a, p)
    if (!(cose instanceof Map)) throw new Error('Khóa công khai không hợp lệ')
    out.cose = cose
  }
  return out
}

/** COSE_Key → JWK + alg (ES256 on P-256, or RS256). */
function coseToJwk(c: Map<number, any>): { jwk: Record<string, string>; alg: number } {
  const kty = c.get(1), alg = c.get(3)
  if (kty === 2 && alg === -7 && c.get(-1) === 1) return { jwk: { kty: 'EC', crv: 'P-256', x: b64u(c.get(-2)), y: b64u(c.get(-3)) }, alg }
  if (kty === 3 && alg === -257) return { jwk: { kty: 'RSA', n: b64u(c.get(-1)), e: b64u(c.get(-2)) }, alg }
  throw new Error('Loại khóa không hỗ trợ')
}

function checkClient(clientDataJSON: Buffer, type: string, challenge: string, origin: string) {
  let cd: any
  try { cd = JSON.parse(clientDataJSON.toString('utf8')) } catch { throw new Error('clientDataJSON không hợp lệ') }
  if (cd.type !== type) throw new Error('Sai loại thao tác')
  if (cd.challenge !== challenge) throw new Error('Mã thử thách không khớp')
  if (cd.origin !== origin) throw new Error('Nguồn truy cập không khớp')
}
function checkFlags(ad: AuthData, rpID: string) {
  if (!sha256(rpID).equals(ad.rpIdHash)) throw new Error('Tên miền không khớp')
  if (!(ad.flags & 0x01)) throw new Error('Chưa chạm xác nhận')
  if (!(ad.flags & 0x04)) throw new Error('Chưa xác thực Face ID / vân tay')
}

export const newChallenge = () => b64u(randomBytes(32))

export function registrationOptions(o: { challenge: string; rpID: string; userId: string; userName: string; displayName: string }) {
  return {
    challenge: o.challenge,
    rp: { name: 'MRECOM', id: o.rpID },
    user: { id: b64u(Buffer.from(o.userId)), name: o.userName, displayName: o.displayName },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    timeout: 120000,
    attestation: 'none',
    excludeCredentials: [],
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'discouraged', requireResidentKey: false, userVerification: 'required' },
  }
}

export function verifyRegistration(response: any, o: { challenge: string; origin: string; rpID: string }) {
  const r = response?.response
  if (!r || typeof response.id !== 'string') throw new Error('Thiếu dữ liệu khóa')
  checkClient(fromB64u(r.clientDataJSON), 'webauthn.create', o.challenge, o.origin)
  const [att] = cborDecode(fromB64u(r.attestationObject))
  if (!(att instanceof Map) || !Buffer.isBuffer(att.get('authData'))) throw new Error('attestationObject không hợp lệ')
  const ad = parseAuthData(att.get('authData'))
  checkFlags(ad, o.rpID)
  if (!ad.credentialId || !ad.cose) throw new Error('Thiếu khóa công khai')
  if (b64u(ad.credentialId) !== response.id) throw new Error('Mã khóa không khớp')
  const { jwk, alg } = coseToJwk(ad.cose)
  createPublicKey({ key: jwk as any, format: 'jwk' }) // throws on a malformed key
  const transports = Array.isArray(r.transports) ? r.transports.filter((t: unknown) => typeof t === 'string').slice(0, 6) : []
  return { credentialId: response.id as string, publicKey: JSON.stringify(jwk), alg, counter: ad.counter, transports }
}

export function authenticationOptions(o: { challenge: string; rpID: string; credentials: { id: string; transports: string[] }[] }) {
  return {
    challenge: o.challenge, rpId: o.rpID, timeout: 120000, userVerification: 'required',
    allowCredentials: o.credentials.map(c => ({ id: c.id, type: 'public-key', transports: c.transports })),
  }
}

export function verifyAuthentication(assertion: any, o: { challenge: string; origin: string; rpID: string; publicKey: string; alg: number; counter: number }) {
  const r = assertion?.response
  if (!r) throw new Error('Thiếu dữ liệu xác thực')
  const clientData = fromB64u(r.clientDataJSON)
  checkClient(clientData, 'webauthn.get', o.challenge, o.origin)
  const authData = fromB64u(r.authenticatorData)
  const ad = parseAuthData(authData)
  checkFlags(ad, o.rpID)
  const key = createPublicKey({ key: JSON.parse(o.publicKey), format: 'jwk' })
  const data = Buffer.concat([authData, sha256(clientData)])
  const ok = o.alg === -7 ? verifySig('sha256', data, { key, dsaEncoding: 'der' }, fromB64u(r.signature))
    : o.alg === -257 ? verifySig('sha256', data, key, fromB64u(r.signature)) : false
  if (!ok) throw new Error('Chữ ký không hợp lệ')
  if ((ad.counter > 0 || o.counter > 0) && ad.counter <= o.counter) throw new Error('Bộ đếm khóa không hợp lệ (có thể khóa bị sao chép)')
  return { newCounter: ad.counter }
}
