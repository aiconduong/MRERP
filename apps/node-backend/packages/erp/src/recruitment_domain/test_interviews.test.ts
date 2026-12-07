// Port of recruitment_domain/test_interviews.py (InterviewTests).
import { beforeEach, describe, expect, it } from 'vitest'
import { notify_recruitment_owners } from './interviews.js'
import { anonymize_expired_candidates } from './services.js'
import { type Demo, demoApp, makeApplication, makeCandidate, makeHiringRequest, makeOpening } from './test_support.js'

describe('InterviewTests', () => {
  let d: Demo
  let application: string
  let team: any
  beforeEach(async () => {
    d = await demoApp()
    team = await d.team('ALPHA')
    const leader = await d.employee('LDR01')
    const hiring = await makeHiringRequest(d.t, { team_id: team.uuid, requester_id: leader.uuid, title: 'Test Ads' })
    const opening = await makeOpening(d.t, { team_id: team.uuid, hiring_request_id: hiring, title: 'Test Ads' })
    application = await makeApplication(d.t, { opening_id: opening, candidate_id: await makeCandidate(d.t, { full_name: 'Test Candidate' }) })
  })
  const c = () => d.t.client
  const payload = (version = 1) => ({ version, interview_at: '2026-10-05T09:00:00+07:00', interviewer_name: 'Leader Test', recruiter_note: 'Private note' })
  const url = () => `/api/v1/recruitment/applications/${application}/interview/`

  it('test_save_conflict_and_redacted_audit', async () => {
    await d.login('leader.demo')
    const r = await c().post(url(), payload())
    expect(r.status).toBe(200); expect(r.json.version).toBe(2)
    expect(r.json.recruiter_note).toBe('Private note')
    expect(r.json.interview_at).toBe('2026-10-05T09:00:00+07:00')
    const conflict = await c().post(url(), payload())
    expect(conflict.status).toBe(409)
    expect(conflict.json).toMatchObject({ code: 'error', detail: 'Hồ sơ đã thay đổi. Tải lại trước khi lưu.' })
    const latest = (await d.t.db.query('SELECT changes FROM people_domain_auditevent ORDER BY created_at DESC LIMIT 1')).rows[0]
    expect(JSON.stringify(latest.changes)).not.toContain('Private note')
  })

  it('test_outside_scope_missing_capability_locked_ended_and_terminal', async () => {
    for (const [name, status] of [['other.demo', 403], ['staff.demo', 403]] as const) {
      await d.login(name); expect((await c().post(url(), payload())).status).toBe(status)
    }
    await d.login('leader.demo')
    await d.setActive('leader.demo', false)
    expect((await c().post(url(), payload())).status).toBe(403)
    await d.setActive('leader.demo', true)
    await d.setStatus('leader.demo', 'ended')
    await d.login('leader.demo')
    expect((await c().post(url(), payload())).status).toBe(403)
    await d.login('hr.demo')
    await d.t.db.query("UPDATE recruitment_domain_application SET stage = 'rejected', updated_at = now() WHERE uuid = $1", [application])
    const r = await c().post(url(), payload())
    expect(r.status).toBe(400)
    expect(r.json.detail).toBe('Hồ sơ đã kết thúc; không sửa lịch phỏng vấn/ghi chú.')
  })

  it('test_validation_retention_and_nonmanager_projection', async () => {
    await d.login('leader.demo')
    const data = { ...payload(), interviewer_name: '' }
    const bad = await c().post(url(), data)
    expect(bad.status).toBe(400)
    expect(bad.json.errors).toEqual({ interviewer_name: ['Nhập tên người phụ trách phỏng vấn.'] })
    await c().post(url(), payload())
    await d.removeGroupPerm('leader.demo', 'manage_candidates')
    await d.login('leader.demo')
    const r = await c().get(`/api/v1/recruitment/applications/${application}/`)
    expect(r.status).toBe(200)
    for (const field of ['interview_at', 'interviewer_name', 'recruiter_note', 'candidate_email']) expect(r.json).not.toHaveProperty(field)
    await d.t.db.query("UPDATE recruitment_domain_application SET stage = 'rejected', retention_until = now() - interval '1 day' WHERE uuid = $1", [application])
    await d.t.run(() => anonymize_expired_candidates())
    const app = (await d.t.db.query('SELECT * FROM recruitment_domain_application WHERE uuid = $1', [application])).rows[0]
    expect(app.recruiter_note).toBe(''); expect(app.interview_at).toBeNull()
  })

  it('test_notifications_require_capability_and_team_or_company_scope', async () => {
    await d.addUserPerm('other.demo', 'recruitment_domain', 'approve_hiring_request')
    await d.t.run(() => notify_recruitment_owners(team.uuid, 'Scope test', application, true))
    const recipients = (await d.t.db.query(
      `SELECT u.username FROM dashboard_domain_notification n JOIN people_domain_employee e ON e.uuid = n.recipient_id
       JOIN auth_user u ON u.id = e.identity_user_id WHERE n.title = 'Scope test'`)).rows.map((r: any) => r.username)
    expect(recipients).not.toContain('other.demo')
    expect(recipients).toContain('hr.demo')
  })
})
