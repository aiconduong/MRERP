// Port of recruitment_domain/test_short_pipeline.py (ShortPipelineTests).
import { beforeEach, describe, expect, it } from 'vitest'
import { PublicOpeningSerializer, load_public_opening } from './public.js'
import { type Demo, demoApp, makeApplication, makeCandidate, makeHiringRequest, makeOpening } from './test_support.js'

describe('ShortPipelineTests', () => {
  let d: Demo
  let hiring: string, opening: string, application: string
  beforeEach(async () => {
    d = await demoApp()
    const team = await d.team('ALPHA')
    const leader = await d.employee('LDR01')
    hiring = await makeHiringRequest(d.t, { team_id: team.uuid, requester_id: leader.uuid, title: 'Test Ads', justification: 'Internal', utilization_plan: 'Run campaign A' })
    opening = await makeOpening(d.t, { team_id: team.uuid, hiring_request_id: hiring, title: 'Test Ads' })
    application = await makeApplication(d.t, { opening_id: opening, candidate_id: await makeCandidate(d.t, { full_name: 'Synthetic candidate' }), stage: 'interview' })
  })
  const c = () => d.t.client

  it('test_direct_hire_and_removed_offer_and_skipping_stage', async () => {
    await d.login('leader.demo')
    const url = `/api/v1/recruitment/applications/${application}/transition/`
    const offer = await c().post(url, { stage: 'offer' })
    expect(offer.status).toBe(400)
    expect(offer.json.errors).toEqual({ stage: ['"offer" is not a valid choice.'] })
    expect((await c().post(url, { stage: 'hired' })).status).toBe(200)
    expect((await c().post(`/api/v1/recruitment/applications/${application}/convert-to-employee/`, { employee_code: 'MRE801', create_account: false, username: '' })).status).toBe(403)
    await d.t.db.query("UPDATE recruitment_domain_application SET stage = 'new', updated_at = now() WHERE uuid = $1", [application])
    expect((await c().post(url, { stage: 'hired' })).status).toBe(400)
  })

  it('test_plan_is_internal_draft_only_and_scoped', async () => {
    await d.login('leader.demo')
    const url = `/api/v1/recruitment/requests/${hiring}/`
    expect((await c().patch(url, { utilization_plan: 'New internal work' })).status).toBe(200)
    expect((await c().get(url)).json.utilization_plan).toBe('New internal work')
    expect((await c().patch(url, { utilization_plan: 'a'.repeat(3001) })).status).toBe(400)
    const row = (await d.t.db.query('SELECT * FROM recruitment_domain_jobopening WHERE uuid = $1', [opening])).rows[0]
    const data = await d.t.run(async () => PublicOpeningSerializer.to_representation(await load_public_opening(row)))
    expect(data).not.toHaveProperty('utilization_plan')
    await d.t.db.query("UPDATE recruitment_domain_hiringrequest SET status = 'pending' WHERE uuid = $1", [hiring])
    expect((await c().patch(url, { utilization_plan: 'Change submitted' })).status).toBe(400)
    for (const name of ['staff.demo', 'other.demo']) {
      await d.login(name)
      expect([403, 404]).toContain((await c().patch(url, { utilization_plan: 'Outside' })).status)
    }
    await d.login('leader.demo')
    await d.setActive('leader.demo', false)
    await d.login('leader.demo')
    expect((await c().patch(url, { utilization_plan: 'Locked' })).status).toBe(403)
    await d.setActive('leader.demo', true)
    await d.setStatus('leader.demo', 'ended')
    await d.login('leader.demo')
    expect((await c().patch(url, { utilization_plan: 'Ended' })).status).toBe(403)
  })

  // Exercises migrations/0004_hiringrequest_utilization_plan_and_more.collapse_offer (a Django data migration, not
  // part of the Node port); see TODO-PORT.md.
  it.skip('test_offer_migration_keeps_history_and_interview_data', () => {})
})
