// campaign_source.py has no Python tests in the prod image; these check the ported rules of ADR-0080/ADR-0124
// (natural order, snapshot validation, manager rule, refresh through the reader `source-info` operation).
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { CampaignSourceView, _manager, _valid, natural } from './campaign_source.js'
import { MetaClient } from './reader_client.js'
import { create } from './models.js'

vi.mock('./cpqc_auto.js', () => ({ current_policy: async () => null, outside: async () => [] }))

const URL_ = '/api/v1/crm/campaigns/source/'
const A64 = 'a'.repeat(64)

afterEach(() => { vi.restoreAllMocks() })

describe('campaign_source (node port)', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string

  beforeEach(async () => {
    t = await crmTestApp([(app: App) => app.mount(URL_, CampaignSourceView)])
    t.rt.now = () => new Date('2026-12-15T05:00:00Z')
    team = randomUUID()
    ctx = { role: 'leader', employee_uuid: randomUUID(), teams: [{ uuid: team, code: 'T01', name: 'Team QA' }], employees: [] }
    t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
  })

  it('orders names naturally and validates the snapshot shape', () => {
    const names = ['EDU10', 'edu 2', 'GD4', 'GD1', 'EDU2b']
    const cmp = (a: string, b: string) => {
      const x = natural(a), y = natural(b)
      for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1
      return x.length - y.length
    }
    expect([...names].sort(cmp)).toEqual(['edu 2', 'EDU2b', 'EDU10', 'GD1', 'GD4'])
    const ok = { identity: { id: '1', name: 'U' }, app: { id: '2', name: 'A' }, permissions: [], accounts: [{ id: 'act_1', name: 'X', business: null }] }
    expect(_valid(ok)).toBe(true)
    expect(_valid({ ...ok, accounts: [{ id: '1', name: 'X' }] })).toBe(false)
    expect(_manager({ role: 'leader', team_read_access: true, write_teams: [], teams: [{ uuid: team }] }, team)).toBe(false)
    expect(_manager({ role: 'ceo' }, team)).toBe(true)
  })

  it('lists Teams without a source and refreshes a configured one through source-info', async () => {
    let r = await t.request('GET', URL_)
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ teams: [{ team, configured: false, identity: null, accounts: 0, missing_permission: 0, checked_at: null }] })
    expect(r.headers['cache-control']).toBe('private, no-store')
    expect((await t.request('POST', URL_, { team, action: 'refresh' })).json).toEqual({ detail: 'Team chưa có nguồn CPQC.' })
    const connection = await t.run(() => create('CampaignConnection', { team_uuid: team, source_revision: A64 }))
    await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_7', name: 'EDU2', currency: 'USD', timezone: 'Asia/Shanghai' }))
    const call = vi.spyOn(MetaClient.prototype, 'call').mockResolvedValue({
      revision: A64, identity: { id: '11', name: 'Reader' }, app: { id: '22', name: 'App' }, permissions: ['ads_read'],
      accounts: [{ id: 'act_7', name: 'EDU2', account_status: 1, business: { id: '33', name: 'BM' } }],
    })
    r = await t.request('POST', URL_, { team, action: 'refresh' })
    expect(r.status).toBe(200)
    expect(call.mock.calls[0][0]).toBe('source-info')
    expect(r.json.source).toMatchObject({ fingerprint: 'aaaaaaaa', configured: true, kind: 'shared', shared_teams: 1, identity: { id: '11', name: 'Reader' }, businesses: [{ id: '33', name: 'BM' }] })
    expect(r.json.accounts).toEqual([expect.objectContaining({ account_id: 'act_7', access: 'readable', account_status: 'active', cpqc: 'counting', token: 'Token 1' })])
    expect(r.json.health.status).toBe('ok')
    expect(r.json.can_refresh).toBe(true)
    expect(JSON.stringify(r.json)).not.toContain(A64)
    // A second refresh within a minute is refused.
    expect((await t.request('POST', URL_, { team, action: 'refresh' })).json).toEqual({ detail: 'Nguồn vừa được kiểm tra. Thử lại sau một phút.' })
    expect((await t.request('POST', URL_, { team, action: 'other' })).status).toBe(400)
  })
})
