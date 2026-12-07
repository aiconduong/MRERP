// Integration smoke test: every registered ERP module mounts together without route clashes.
import { describe, expect, it } from 'vitest'
import { erpTestApp } from './platform/testing.js'
import { modules } from './index.js'

describe('erp modules', () => {
  it('all registered modules mount on one app and answer their URLs', async () => {
    const t = await erpTestApp(modules)
    for (const path of ['/api/v1/auth/session/', '/api/v1/settings/me/', '/api/v1/integrations/crm/context/', '/api/v1/people/access/crm/']) {
      const r = await t.client.get(path)
      expect(r.status, path).not.toBe(404)
    }
  })
})
