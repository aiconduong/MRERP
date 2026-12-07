// Port of the team_cost_setup / ensure_team_cost_setup tests of crm_domain/test_new_team_cost.py (NewTeamCostTests,
// ADR-0108). The two source_accounts.mirror tests of that class live in source_accounts.test.ts.
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { stringIO } from '../../../core/src/extra/crm-webcake-a-command.js'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { handle as ensure_team_cost_setup } from './management/commands/ensure_team_cost_setup.js'
import { create } from './models.js'
import { ensure } from './team_cost_setup.js'

const LISTING = [
  { id: 'act_71', name: 'MALAY 01', currency: 'USD', timezone_name: 'Asia/Shanghai' },
  { id: 'act_73', name: 'MALAY RM', currency: 'MYR', timezone_name: 'Asia/Kuala_Lumpur' },
]

describe('NewTeamCostTests', () => {
  let t: CrmTestApp
  let actor: string, team: string
  let connection: any

  beforeEach(async () => {
    t = await crmTestApp([])
    t.rt.now = () => new Date('2026-12-15T05:00:00Z')
    actor = randomUUID(); team = randomUUID()
    connection = await t.run(() => create('CampaignConnection', { team_uuid: team, source_id: 'team-0123456789ab', source_revision: 'd'.repeat(64) }))
  })

  const schedules = async (conn: any) => (await t.db.query('SELECT * FROM crm_domain_campaignschedule WHERE connection_id = $1', [conn.uuid])).rows

  it('test_shared_source_gets_the_same_schedule', async () => {
    const shared = await t.run(() => create('CampaignConnection', { team_uuid: randomUUID(), source_id: 'legacy', source_revision: 'e'.repeat(64) }))
    await t.run(() => create('CampaignAccount', { connection_id: shared.uuid, account_id: 'act_9', name: 'S', currency: 'USD', timezone: 'Asia/Manila', available: true }))
    await t.run(() => ensure(shared, actor))
    const [row] = await schedules(shared)
    expect(row.enabled).toBe(true)
    // Not asserted in Python: the same row and Audit the mirror() path creates.
    expect([row.mode, row.state, row.version, String(row.actor_uuid)]).toEqual(['selective', 'scheduled', 1, actor])
    const audit = (await t.db.query(`SELECT * FROM crm_domain_audit WHERE action = 'campaign.schedule_auto'`)).rows
    expect(audit.map((a: any) => [a.kind, String(a.object_uuid), a.after])).toEqual([['campaign', shared.uuid, { mode: 'selective', enabled: true }]])
  })

  it('test_heal_command_fixes_a_team_that_connected_before_this_change', async () => {
    for (const row of LISTING) {
      await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: row.id, name: row.name,
        currency: row.currency, timezone: row.timezone_name, available: true }))
    }
    await t.run(() => create('Audit', { actor_uuid: actor, action: 'facebook_source_created', kind: 'facebook',
      object_uuid: connection.uuid, before: {}, after: {} }))
    const out = stringIO()
    await t.run(() => ensure_team_cost_setup({ stdout: out }))
    expect((await schedules(connection))[0].enabled).toBe(true)
    await t.run(() => ensure_team_cost_setup({ stdout: out })) // idempotent
    expect((await schedules(connection)).length).toBe(1)
    expect(out.getvalue()).toBe(`${team}: ok\n${team}: ok\n`)
  })

  it('skips a connection whose configuring person is unknown (not in the Python suite)', async () => {
    await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_1', name: 'A', currency: 'USD', timezone: 'UTC', available: true }))
    const out = stringIO()
    await t.run(() => ensure_team_cost_setup({ stdout: out }))
    expect(out.getvalue()).toBe(`${team}: no configuring person found, skipped\n`)
    expect((await schedules(connection)).length).toBe(0)
  })
})
