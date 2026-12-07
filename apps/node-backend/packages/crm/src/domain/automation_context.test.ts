// Not a direct Python test file (callers patch automation_context): the actor fallback of team_automation.
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { crmTestApp } from '../platform/testing.js'
import { team_actors, team_automation } from './automation_context.js'
import { create } from './models.js'
import { month_bounds } from './team_month.js'

describe('automation_context', () => {
  it('tries the primary actor, then the people who set the Team up, newest first', async () => {
    const t = await crmTestApp([])
    const team = randomUUID(), [a, b, c] = [randomUUID(), randomUUID(), randomUUID()]
    await t.run(async () => {
      const conn = await create('CampaignConnection', { team_uuid: team })
      await create('CampaignSchedule', { connection_id: conn.uuid, actor_uuid: b })
      await create('CpqcPolicy', { team_uuid: team, actor_uuid: c, date_from: '2026-12-01', date_to: '2026-12-01', rules: {} })
      await create('WebcakeEmployeeConnection', { key_digest: 'k', team_uuid: team, policy: { actor_uuid: b } })
      expect(await team_actors(team)).toEqual([b, c])
      const tried: string[] = []
      const ctx = await team_automation(a, team, 6, (actor: string) => { tried.push(actor); if (actor !== c) throw new Error('refused'); return { actor } })
      expect(ctx).toEqual({ actor: c })
      expect(tried).toEqual([a, b, c])
      await expect(team_automation(a, team, 1, () => { throw new Error('refused') })).rejects.toThrow('refused')
    })
  })

  it('team_month.month_bounds', () => {
    expect(month_bounds('2028-02-10')).toEqual(['2028-02-01', '2028-02-29'])
    expect(month_bounds('2026-12-31')).toEqual(['2026-12-01', '2026-12-31'])
  })
})
