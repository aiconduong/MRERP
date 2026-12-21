// Integration smoke test: crm_config/urls.py (healthz/) and every crm_domain/urls.py route are mounted and the app boots.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { crmTestApp } from './platform/testing.js'
import { modules } from './index.js'

describe('crm modules', () => {
  it('boots with every registered module and serves the mounted routes', async () => {
    const t = await crmTestApp(modules)
    for (const path of ['/api/v1/crm/google/configuration/', '/api/v1/crm/report-tabs/', '/api/v1/crm/cpqc/trace/', '/api/v1/crm/facebook/status/', '/api/v1/crm/performance/']) {
      t.erp.context = null
      expect((await t.request('GET', path)).status, path).not.toBe(404)
    }
    expect((await t.request('GET', '/api/v1/crm/google/ads-codes/fixes/')).status).not.toBe(404)
  })

  it('mounts all 101 crm_domain/urls.py paths + api-quota (ADR-0144) + 6 Shopee (ADR-0149) + person targets + campaign name rules (ADR-0167) and healthz/', async () => {
    const t = await crmTestApp(modules)
    const src = readFileSync(fileURLToPath(new URL('./domain/urls.ts', import.meta.url)), 'utf8')
    const paths = [...src.matchAll(/app\.mount\('([^']+)'/g)].map(m => m[1])
    expect(paths.filter(p => p.startsWith('/api/v1/crm/'))).toHaveLength(110)
    for (const p of paths) {
      const url = p.replace(/<(?:\w+:)?(\w+)>/g, ':$1')
      expect(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].some(m => t.app.fastify.hasRoute({ method: m as any, url })), p).toBe(true)
    }
    const health = await t.request('GET', '/healthz/')
    expect(health.status).toBe(200)
    expect(health.json).toEqual({ ready: true })
    expect(health.headers['cache-control']).toBe('no-store')
  })
})
