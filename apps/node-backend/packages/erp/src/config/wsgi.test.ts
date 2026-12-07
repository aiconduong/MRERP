// No Python test targets config/wsgi.py; these pin what services/erp-api relies on: the built application gives
// views the cache and settings (django.core.cache / django.conf.settings) and names the acting Admin during view-as.
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { currentCache, memoryCache, respond } from '@mrerp/core'
import { TEST_SECRET, TestClient, erpTestDb, makeEmployee, makeUser } from '../platform/testing.js'
import { acting_admin } from '../identity_domain/view_as.js'
import { load_settings, settings } from './settings.js'
import { build_application } from './wsgi.js'

const ENV = { MRERP_ENV: 'test', MRERP_SECRET_KEY: TEST_SECRET, MRERP_ALLOWED_HOSTS: 'testserver', MRERP_CSRF_TRUSTED_ORIGINS: 'http://testserver' }

async function built() {
  const db = await erpTestDb()
  const s = load_settings(ENV)
  const app = build_application(s, db, memoryCache(), ENV)
  app.view('/probe/', {
    get: async () => {
      await currentCache().set('probe', 'ok', 60)
      return respond(200, { cache: await currentCache().get('probe'), env: settings().APP_ENV, acting_admin: acting_admin() })
    },
  }, { permissions: [] })
  await app.fastify.ready()
  const client = new TestClient(app, db, { env: 'test', secretKey: TEST_SECRET, trustProxyHeaders: false, allowedHosts: ['testserver'], csrfTrustedOrigins: ['http://testserver'], sessionCookieName: 'sessionid', csrfCookieName: 'csrftoken', secureCookies: false })
  return { db, app, client }
}

describe('config.wsgi build_application', () => {
  it('views see the cache and the settings of the process', async () => {
    const { client } = await built()
    const r = await client.get('/probe/')
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ cache: 'ok', env: 'test', acting_admin: null })
  })

  it('mounts the urls.py map', async () => {
    const { client } = await built()
    const r = await client.get('/api/v1/auth/session/')
    expect(r.status).toBe(200)
    expect(typeof r.json.authenticated).toBe('boolean')
  })

  // DRF APIView.initial authenticates before the method check: a GET without the automation bearer is 401, not 405.
  it('automation-context authenticates before refusing the method', async () => {
    const { app } = await built()
    for (const method of ['GET', 'POST'] as const) {
      const r = await app.fastify.inject({ method, url: '/api/v1/integrations/crm/automation-context/', headers: { host: 'testserver' } })
      expect(r.statusCode, method).toBe(401)
      expect(JSON.parse(r.body)).toMatchObject({ code: 'authentication_failed', detail: 'Kênh chạy nền không hợp lệ.' })
      expect(r.headers['www-authenticate']).toBe('Bearer')
    }
  })

  it('names the acting Admin for the whole request during view-as', async () => {
    const { db, client } = await built()
    const admin = await makeUser(db, { username: 'admin', superuser: true })
    await makeEmployee(db, { code: 'MRE900', userId: admin })
    const staff = await makeUser(db, { username: 'staff' })
    await makeEmployee(db, { code: 'MRE901', userId: staff })
    await client.login(admin, { view_as: { user_id: staff, started: Date.now() / 1000 } })
    const r = await client.get('/probe/')
    expect(r.status).toBe(200)
    expect(r.json.acting_admin).toBe('admin')
  })

  // settings.APP_ENV == "production": ServiceSignatureMiddleware guards the CRM context paths before authentication.
  it('production refuses unsigned CRM context calls with service_auth_failed and lets signed ones through', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wsgi-sig-'))
    try {
      const { privateKey, publicKey } = generateKeyPairSync('ed25519')
      const keys = join(dir, 'public.json')
      writeFileSync(keys, JSON.stringify({ public_keys: { k1: publicKey.export({ type: 'spki', format: 'pem' }).toString() } }))
      const env = { ...ENV, MRERP_ENV: 'production', MRERP_MOCK_IDENTITY: 'false', MRERP_IDENTITY_MODE: 'native', MRERP_CRM_BRIDGE_PUBLIC_KEYS: keys }
      const app = build_application(load_settings(env, { validate: false }), await erpTestDb(), memoryCache(), env)
      await app.fastify.ready()
      const get = (path: string, headers: Record<string, string> = {}) => app.fastify.inject({ method: 'GET', url: path, headers: { host: 'testserver', ...headers } })
      for (const path of ['/api/v1/integrations/crm/context/', '/api/v1/integrations/crm/rewards-context/']) {
        const r = await get(path)
        expect(r.statusCode, path).toBe(403)
        expect(JSON.parse(r.body), path).toEqual({ detail: 'Kênh xác thực không hợp lệ.', code: 'service_auth_failed' })
      }
      const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
      const now = Math.floor(Date.now() / 1000)
      const claims = { iss: 'mrecrm-session', aud: 'mrerp-session-context', iat: now, exp: now + 30, jti: 'wsgi-nonce', method: 'GET', target: '/api/v1/integrations/crm/context/', digest: createHash('sha256').update('\n\n\n\n').digest('hex') }
      const input = `${b64({ alg: 'EdDSA', typ: 'JWT', kid: 'k1' })}.${b64(claims)}`
      const signed = await get('/api/v1/integrations/crm/context/', { 'x-mrerp-service': `${input}.${sign(null, Buffer.from(input), privateKey).toString('base64url')}` })
      expect(JSON.parse(signed.body).code).not.toBe('service_auth_failed')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
