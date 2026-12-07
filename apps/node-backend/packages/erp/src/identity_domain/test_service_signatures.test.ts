// Port of identity_domain/test_service_signatures.py (ServiceSignatureTests).
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Runtime, memoryCache, runWith } from '@mrerp/core'
import { verify } from './service_signatures.js'

describe('ServiceSignatureTests', () => {
  let dir: string
  let keyfile: string
  let rt: Runtime
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sig-'))
    keyfile = join(dir, 'public.json')
    const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
    writeFileSync(keyfile, JSON.stringify({ public_keys: { test: pem, rotation: pem } }))
    const cache = memoryCache()
    rt = { db: null as any, cache, config: { env: 'test', identityMode: 'mock', cache, crmBridgePublicKeysPath: keyfile, resetPassword: '', extra: {} } }
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')

  function request(changes: Record<string, unknown> = {}) {
    const now = Math.floor(Date.now() / 1000)
    const claims = {
      iss: 'mrecrm-session', aud: 'mrerp-session-context', iat: now, exp: now + 30, jti: 'qa-nonce', method: 'GET',
      target: '/api/v1/integrations/crm/context/', digest: createHash('sha256').update('\n\n\n\n').digest('hex'), ...changes,
    }
    const input = `${b64({ alg: 'EdDSA', typ: 'JWT', kid: 'test' })}.${b64(claims)}`
    const token = `${input}.${sign(null, Buffer.from(input), privateKey).toString('base64url')}`
    return { headers: { 'x-mrerp-service': token } as Record<string, string | undefined>, method: 'GET', fullPath: '/api/v1/integrations/crm/context/', rawBody: Buffer.alloc(0) }
  }

  const run = (req: ReturnType<typeof request>) => runWith(rt, () => verify(req))

  it('test_valid_and_replay', async () => {
    const req = request()
    await run(req)
    await expect(run(req)).rejects.toThrow()
  })

  it('test_purpose_method_expiry_and_cookie_tampering', async () => {
    for (const changes of [{ aud: 'wrong' }, { method: 'POST' }, { exp: Math.floor(Date.now() / 1000) - 1 }, { target: '/wrong/' }, { exp: Math.floor(Date.now() / 1000) + 120 }]) {
      await expect(run(request(changes)), JSON.stringify(changes)).rejects.toThrow()
    }
    const req = request()
    req.headers.cookie = 'sessionid=changed'
    await expect(run(req)).rejects.toThrow()
  })

  it('test_cache_outage_does_not_accept', async () => {
    rt.cache!.add = async () => { throw new Error('ConnectionError') }
    await expect(run(request())).rejects.toThrow('ConnectionError')
  })

  it('test_signed_request_cannot_be_reused_with_changed_headers_or_query', async () => {
    for (const [field, value] of [['x-csrftoken', 'changed'], ['origin', 'https://wrong.invalid'], ['referer', 'https://wrong.invalid/page'], ['QUERY_STRING', 'team=other']]) {
      const req = request()
      if (field === 'QUERY_STRING') req.fullPath += '?' + value
      else req.headers[field] = value
      await expect(run(req), field).rejects.toThrow()
    }
  })

  it('test_issuer_lifetime_and_nonce_validation', async () => {
    const now = Math.floor(Date.now() / 1000)
    for (const change of [{ iss: 'untrusted' }, { iat: now + 60, exp: now + 90 }, { exp: now, iat: now }, { jti: '' }, { jti: 'x'.repeat(129) }]) {
      await expect(run(request(change)), JSON.stringify(change)).rejects.toThrow()
    }
  })
})
