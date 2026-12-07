// Port of recruitment_domain/test_renew.py (RenewTests).
import { beforeEach, describe, expect, it } from 'vitest'
import { pyIsoUtc } from '../../../core/src/extra/crm-facebook-helpers.js'
import { type Demo, demoApp, makeApplication, makeCandidate, makeHiringRequest, makeOpening, today } from './test_support.js'

describe('RenewTests', () => {
  let d: Demo
  let opening: string, hiring: string
  beforeEach(async () => {
    d = await demoApp()
    const team = await d.team('ALPHA')
    const leader = await d.employee('LDR01')
    hiring = await makeHiringRequest(d.t, {
      team_id: team.uuid, requester_id: leader.uuid, title: 'Ads', status: 'approved', deadline: today(-1), description: 'Public content',
      justification: 'PRIVATE reason', utilization_plan: 'PRIVATE plan',
    })
    opening = await makeOpening(d.t, { team_id: team.uuid, hiring_request_id: hiring, title: 'Ads', slug: 'renew-ads', published_at: new Date(), status: 'closed', closed_at: new Date() })
    await makeApplication(d.t, { opening_id: opening, candidate_id: await makeCandidate(d.t, { full_name: 'Candidate' }) })
  })
  const c = () => d.t.client
  const payload = async () => {
    const row = (await d.t.db.query('SELECT updated_at FROM recruitment_domain_jobopening WHERE uuid = $1', [opening])).rows[0]
    return { deadline: today(7), expected_updated_at: pyIsoUtc(row.updated_at) }
  }
  const url = () => `/api/v1/recruitment/openings/${opening}/renew/`
  const save = (sql: string, params: unknown[]) => d.t.db.query(sql, params)

  it('test_renew_preserves_content_candidates_and_public_redaction', async () => {
    await d.login('leader.demo')
    const data = await payload()
    expect((await c().get('/api/v1/public/recruitment/openings/renew-ads/')).status).toBe(404)
    const response = await c().post(url(), data)
    expect(response.status).toBe(200)
    expect(response.json.public_available).toBe(true); expect(response.json.closed_at).toBeNull()
    expect(response.json.content.justification).toBe('PRIVATE reason')
    const pub = await c().get('/api/v1/public/recruitment/openings/renew-ads/')
    expect(pub.status).toBe(200); expect(pub.text).not.toContain('PRIVATE')
    expect((await d.t.db.query('SELECT count(*)::int AS n FROM recruitment_domain_application WHERE opening_id = $1', [opening])).rows[0].n).toBe(1)
    const again = await c().post(url(), data)
    expect(again.status).toBe(409)
    expect(again.json).toMatchObject({ code: 'error', detail: 'Tin đã thay đổi. Tải lại rồi thử lại.' })
  })

  it('test_invalid_deadlines_legacy_and_unapproved', async () => {
    await d.login('hr.demo')
    for (const offset of [-2, -1]) {
      const data = { ...(await payload()), deadline: today(offset) }
      expect((await c().post(url(), data)).status).toBe(400)
    }
    await save('UPDATE recruitment_domain_jobopening SET published_at = NULL, updated_at = now() WHERE uuid = $1', [opening])
    expect((await c().post(url(), await payload())).status).toBe(400)
    await save('UPDATE recruitment_domain_jobopening SET published_at = now(), updated_at = now() WHERE uuid = $1', [opening])
    await save("UPDATE recruitment_domain_hiringrequest SET status = 'draft', updated_at = now() WHERE uuid = $1", [hiring])
    expect((await c().post(url(), await payload())).status).toBe(400)
  })

  it('test_permission_scope_and_employment', async () => {
    for (const name of ['staff.demo', 'other.demo']) {
      await d.login(name); expect((await c().post(url(), await payload())).status).toBe(403)
    }
    await d.login('leader.demo'); await d.setActive('leader.demo', false)
    expect((await c().post(url(), await payload())).status).toBe(403)
    await d.setActive('leader.demo', true); await d.setStatus('leader.demo', 'ended')
    await d.login('leader.demo')
    expect((await c().post(url(), await payload())).status).toBe(403)
  })

  it('test_leader_outside_team_and_missing_manage_capability', async () => {
    await d.login('leader.demo')
    const leader = await d.profile('leader.demo')
    await save('DELETE FROM people_domain_teamleadership WHERE leader_id = $1', [leader.uuid])
    expect((await c().post(url(), await payload())).status).toBe(404)
    await d.login('ceo.demo')
    await d.removeGroupPerm('ceo.demo', 'manage_candidates')
    await d.login('ceo.demo')
    const r = await c().post(url(), await payload())
    expect(r.status).toBe(403)
    expect(r.json.detail).toBe('Bạn không có quyền gia hạn tin.')
  })
})
