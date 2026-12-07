// DRF APIView.dispatch order: authentication and permissions run before the method check.
import { describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { ApiError } from './errors.js'

const db: any = { query: async () => ({ rows: [], rowCount: 0 }), tx: async (fn: any) => fn(db) }
const settings = { env: 'test', secretKey: 'k', trustProxyHeaders: false, allowedHosts: [], csrfTrustedOrigins: [], sessionCookieName: 's', csrfCookieName: 'c', secureCookies: false }

async function probe() {
  const app = createApp({ settings, db, middleware: [] })
  app.view('/post-only/', { post: () => ({ ok: true }) })
  app.view('/open/', { post: () => ({ ok: true }) }, { auth: 'none', permissions: [] })
  app.view('/keyed/', { post: () => ({ ok: true }) }, { authenticate: async () => { throw new ApiError(401, 'bad key', 'authentication_failed') }, permissions: [] })
  await app.fastify.ready()
  return app
}

describe('dispatch order', () => {
  it('anonymous GET to a POST-only view is refused by permissions, not 405', async () => {
    const app = await probe()
    expect((await app.fastify.inject({ method: 'GET', url: '/post-only/' })).statusCode).toBe(403)
  })

  it('per-view authentication runs before the method check', async () => {
    const app = await probe()
    expect((await app.fastify.inject({ method: 'GET', url: '/keyed/' })).statusCode).toBe(401)
  })

  it('a view open to everyone still answers 405 for a missing method', async () => {
    const app = await probe()
    expect((await app.fastify.inject({ method: 'GET', url: '/open/' })).statusCode).toBe(405)
  })
})
