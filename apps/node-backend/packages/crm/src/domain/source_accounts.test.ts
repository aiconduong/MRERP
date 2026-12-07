// Port of the source_accounts.mirror tests of crm_domain/test_new_team_cost.py (NewTeamCostTests, ADR-0108).
// test_shared_source_gets_the_same_schedule and test_heal_command_fixes_a_team_that_connected_before_this_change
// exercise team_cost_setup / the ensure_team_cost_setup command and belong to that module's port.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'
import { clean, mirror } from './source_accounts.js'

const has = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))
// Integration: runs once the not-yet-ported dependencies exist (TODO-PORT).
const READY = has('./team_cost_setup.ts')

const LISTING = [
  { id: 'act_71', name: 'MALAY 01', currency: 'USD', timezone_name: 'Asia/Shanghai' },
  { id: 'act_73', name: 'MALAY RM', currency: 'MYR', timezone_name: 'Asia/Kuala_Lumpur' },
]

describe.skipIf(!READY)('NewTeamCostTests', () => {
  let t: CrmTestApp
  let actor: string, team: string
  let connection: any

  beforeEach(async () => {
    t = await crmTestApp([])
    t.rt.now = () => new Date('2026-12-15T05:00:00Z')
    actor = randomUUID(); team = randomUUID()
    connection = await t.run(() => create('CampaignConnection', { team_uuid: team, source_id: 'team-0123456789ab', source_revision: 'd'.repeat(64) }))
  })

  const schedule = async () => (await t.db.query('SELECT * FROM crm_domain_campaignschedule WHERE connection_id = $1', [connection.uuid])).rows[0]

  it('test_new_team_source_gets_a_read_schedule_and_no_invented_rule', async () => {
    await t.run(() => mirror(connection, LISTING, actor))
    const s = await schedule()
    expect([s.enabled, s.mode, String(s.actor_uuid)]).toEqual([true, 'selective', actor])
    expect(s.next_run_at).not.toBeNull()
    expect((await t.db.query('SELECT 1 FROM crm_domain_cpqcpolicy WHERE team_uuid = $1', [team])).rows.length).toBe(0) // the report's default is enough
  })

  it('test_a_schedule_someone_turned_off_is_left_alone', async () => {
    await t.run(() => create('CampaignSchedule', { connection_id: connection.uuid, actor_uuid: randomUUID(), enabled: false }))
    await t.run(() => mirror(connection, LISTING, actor))
    expect((await schedule()).enabled).toBe(false)
  })
})

describe('clean', () => {
  it('keeps well-formed rows only, in order', () => {
    const out = clean([...LISTING, { id: 'act_x', name: 'bad', currency: 'USD', timezone_name: 'UTC' }, { id: 'act_9', name: 'Z', currency: 'usd', timezone_name: 'UTC' },
      { id: 'act_8', name: 'Z', currency: 'USD', timezone_name: 'Mars/Base' }, 'x'])
    expect([...out.keys()]).toEqual(['act_71', 'act_73'])
    expect(out.get('act_73')).toEqual({ name: 'MALAY RM', currency: 'MYR', timezone: 'Asia/Kuala_Lumpur' })
    expect(clean(null).size).toBe(0)
  })
})
