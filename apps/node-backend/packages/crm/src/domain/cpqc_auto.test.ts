// cpqc_auto.py (ADR-0097) has no Python tests in the prod image; these check extend_policy's rules.
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'

vi.mock('./cpqc.js', () => ({ sources: async () => [[], [], [], 'baseline-signature'] }))

const { extend_policy, rate_for, NOTE } = await import('./cpqc_auto.js')

describe('extend_policy', () => {
  let t: CrmTestApp
  let team: string, actor: string, connection: any

  beforeEach(async () => {
    t = await crmTestApp([])
    t.rt.now = () => new Date('2026-12-15T05:00:00Z')
    team = randomUUID(); actor = randomUUID()
    connection = await t.run(() => create('CampaignConnection', { team_uuid: team, source_id: 'team-0123456789ab', source_revision: 'a'.repeat(64) }))
    for (const [id, name, currency] of [['act_1', 'A', 'USD'], ['act_2', 'B', 'USD'], ['act_3', 'C', 'PHP'], ['1234567890', 'G', 'USD']]) {
      await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: id, name, currency, timezone: 'Asia/Manila' }))
    }
  })

  const policy = (over: Record<string, unknown> = {}) => t.run(() => create('CpqcPolicy', {
    team_uuid: team, actor_uuid: actor, date_from: '2026-12-01', date_to: '2026-12-31', evidence: ' Leader nhập ',
    rules: { mode: 'x', accounts: [{ account_id: 'act_1', currency: 'USD', rate: '25000' }, { account_id: '1234567890', currency: 'USD', rate: '1' }] },
    baseline: 'b', committed_at: new Date('2026-12-02T00:00:00Z'), ...over,
  }))

  it('adds the new accounts at the single rate of their currency only', async () => {
    const old = await policy()
    expect(await t.run(() => extend_policy(connection, actor))).toEqual(['B'])
    const rows = (await t.db.query('SELECT * FROM crm_domain_cpqcpolicy WHERE uuid <> $1', [old.uuid])).rows
    expect(rows.length).toBe(1)
    const p = rows[0]
    expect(p.rules).toEqual({ mode: 'x', accounts: [...old.rules.accounts, { account_id: 'act_2', currency: 'USD', rate: '25000' }] })
    expect([p.date_from, p.date_to, p.baseline, p.evidence]).toEqual(['2026-12-01', '2026-12-31', 'baseline-signature', 'Leader nhập\n' + NOTE.replace('{n}', '1')])
    expect(p.preview).toEqual({ auto_from: old.uuid, added: ['act_2'] })
    const audit = (await t.db.query(`SELECT * FROM crm_domain_audit WHERE action = 'cpqc.policy.auto_extend'`)).rows[0]
    expect([audit.kind, audit.object_uuid, audit.before, audit.after]).toEqual(['cpqc', p.uuid, { policy_uuid: old.uuid }, { policy_uuid: p.uuid, accounts: ['act_2'] }])
  })

  it('an earlier month rule is carried into this month; no rule or legacy adds nothing', async () => {
    expect(await t.run(() => extend_policy(connection, actor))).toEqual([])
    await policy({ date_from: '2026-11-01', date_to: '2026-11-30' })
    expect(await t.run(() => extend_policy(connection, actor))).toEqual(['B'])
    const latest = (await t.db.query('SELECT date_from, date_to FROM crm_domain_cpqcpolicy ORDER BY committed_at DESC LIMIT 1')).rows[0]
    expect(latest).toEqual({ date_from: '2026-12-01', date_to: '2026-12-31' })
    expect(await t.run(() => extend_policy({ ...connection, source_id: 'legacy' }, actor))).toEqual([])
    expect(await t.run(() => extend_policy(connection, null))).toEqual([])
  })

  it('rate_for needs exactly one rate', () => {
    const p: any = { rules: { accounts: [{ account_id: 'act_1', currency: 'USD', rate: '1' }, { account_id: 'act_2', currency: 'USD', rate: '2' }] } }
    expect(rate_for(p, 'USD')).toBeNull()
    expect(rate_for(p, 'VND')).toBe('1')
    expect(rate_for(p, 'PHP')).toBeNull()
  })
})
