// ADR-0144: "Hạn mức API" — reader sample, 7-day retention, thresholds, Team scope and roles.
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { App } from '@mrerp/core'
import { crmTestApp } from '../platform/testing.js'
import { ApiQuotaView, clean_usage, sample_api_quota, status } from './api_quota.js'
import { create } from './models.js'

const URL_ = '/api/v1/crm/reports/api-quota/'
const NOW = Date.parse('2026-12-07T09:12:00Z')

function context(role: string) {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Thái Lan' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Leader', rank: 'leader', team_uuid: team }],
    other,
  } as Record<string, any>
}

async function fixture(role = 'leader', usage: Record<string, unknown> | number = { measured_at: new Date(NOW - 30_000).toISOString(), app: 62, business: 1, ad_account: 86, interval: 15, wait_until: null, accounts: [{ account: 'act_123', usage: 86, at: new Date(NOW - 30_000).toISOString() }] }) {
  const t = await crmTestApp([(app: App) => app.mount(URL_, ApiQuotaView)])
  t.rt.now = () => new Date(NOW)
  const ctx = context(role)
  t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
  const calls: string[] = []
  t.rt.fetch = (async (url: string) => {
    calls.push(String(url))
    if (typeof usage === 'number') return new Response('{}', { status: usage })
    return new Response(JSON.stringify(usage), { status: 200 })
  }) as any
  const team = ctx.teams[0].uuid
  const connection = await t.run(() => create('CampaignConnection', { team_uuid: team }))
  const account = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_123', name: 'THAI 02', currency: 'USD', timezone: 'Asia/Bangkok' }))
  return { t, ctx, team, account, calls }
}
const get = (t: any, team: string) => t.request('GET', URL_ + '?' + new URLSearchParams({ team }))

describe('ApiQuota', () => {
  it('reader sample keeps numbers and act_ ids only, then 7-day retention', async () => {
    const { t, calls } = await fixture('ceo', { app: 62, token: 'EAAB-secret', url: 'https://graph.facebook.com/x', accounts: [{ account: 'act_1', usage: 40, at: new Date(NOW).toISOString() }, { account: 'https://x', usage: 1, at: new Date(NOW).toISOString() }], interval: 15 })
    await t.run(() => t.db.query(`INSERT INTO crm_domain_apiquotasample (sampled_at, ok) VALUES ($1, true), ($2, true)`, [new Date(NOW - 8 * 86400_000), new Date(NOW - 6 * 86400_000)]))
    await t.run(() => sample_api_quota())
    expect(calls).toEqual(['https://facebook-reader:8443/v1/usage'])
    const rows = (await t.db.query('SELECT sampled_at, ok, app, "interval", accounts FROM crm_domain_apiquotasample ORDER BY sampled_at')).rows
    expect(rows).toHaveLength(2)
    expect(rows[1]).toMatchObject({ ok: true, interval: 15 })
    expect(Number(rows[1].app)).toBe(62)
    expect(rows[1].accounts).toEqual([{ account: 'act_1', usage: 40, at: new Date(NOW).toISOString() }])
    expect(JSON.stringify(rows)).not.toMatch(/secret|graph\.facebook/)
  })

  it('a reader failure is stored as not measured and the screen says unknown', async () => {
    const { t, team } = await fixture('leader', 502)
    await t.run(() => sample_api_quota())
    const r = await get(t, team)
    expect(r.status, r.text).toBe(200)
    expect(r.json.shared.status).toBe('unknown')
    expect(r.json.accounts[0]).toMatchObject({ name: 'THAI 02', platform: 'facebook', usage: null })
  })

  it('leader sees own Team with per-account usage and the shared status', async () => {
    const { t, team } = await fixture('leader')
    await t.run(() => sample_api_quota())
    const r = await get(t, team)
    expect(r.status, r.text).toBe(200)
    expect(r.json.shared).toMatchObject({ app: 62, interval: 15, status: 'slowed', fresh: true })
    expect(r.json.accounts).toEqual([expect.objectContaining({ name: 'THAI 02', usage: 86, state: 'ok', data_through: null })])
    expect(r.json.series.at(-1)).toMatchObject({ usage: 86, interval: 15 })
    expect(r.text).not.toContain('act_123')
  })

  it('accountant and CEO are allowed; Ads staff and other Teams are refused', async () => {
    for (const role of ['ceo', 'accountant']) {
      const { t, team } = await fixture(role)
      expect((await get(t, team)).status).toBe(200)
    }
    const ads = await fixture('ads')
    expect((await get(ads.t, ads.team)).status).toBe(403)
    const leader = await fixture('leader')
    expect((await get(leader.t, leader.ctx.other)).status).toBe(403)
  })

  it('inactive account (no CRM context) is refused', async () => {
    const { t, team } = await fixture('leader')
    t.config.transport = async () => ({ status: 403, body: { detail: 'Tài khoản đã nghỉ.' } })
    expect([401, 403]).toContain((await get(t, team)).status)
  })

  it('thresholds follow the reader: 60 slowed, 90 throttled, Meta wait throttled', () => {
    const at = new Date(NOW)
    expect(status(59.9, null, at)).toBe('normal')
    expect(status(60, null, at)).toBe('slowed')
    expect(status(89, null, at)).toBe('slowed')
    expect(status(90, null, at)).toBe('throttled')
    expect(status(10, new Date(NOW + 60_000).toISOString(), at)).toBe('throttled')
    expect(status(null, null, at)).toBe('unknown')
    expect(clean_usage({ interval: 15, app: 'x', accounts: 'no' })).toMatchObject({ interval: 15, app: null, accounts: [] })
  })
})
