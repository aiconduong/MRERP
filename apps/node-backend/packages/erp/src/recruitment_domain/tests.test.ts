// Port of recruitment_domain/tests.py (RecruitmentApiTests, PublicRecruitmentTests). PublicRecruitmentTests inherits
// the RecruitmentApiTests cases in Python (run twice with a temporary MEDIA_ROOT); here every case runs once with one.
import { beforeEach, describe, expect, it } from 'vitest'
import { anonymize_expired_candidates } from './services.js'
import {
  type Demo, PASSWORD, demoApp, makeApplication, makeCandidate, makeHiringRequest, makeOpening, multipart, today,
} from './test_support.js'

let d: Demo
let alpha: any, beta: any
const c = () => d.t.client

async function setUp() {
  d = await demoApp()
  alpha = await d.team('ALPHA')
  beta = await d.team('BETA')
  void PASSWORD
}

async function submit_request(uuid: string) {
  let response = await c().patch(`/api/v1/recruitment/requests/${uuid}/`, {
    location: 'Hà Nội', employment_type: 'Full time', description: 'Mô tả', requirements: 'Yêu cầu', benefits: 'Quyền lợi', deadline: today(30),
  })
  expect(response.status).toBe(200)
  response = await c().post(`/api/v1/recruitment/requests/${uuid}/submit/`, {})
  expect(response.status).toBe(200)
}

async function _create_application() {
  await d.login('hr.demo')
  let request = await c().post('/api/v1/recruitment/requests/', { team_uuid: alpha.uuid, title: 'Designer', headcount: 1, justification: 'Cần tuyển' })
  expect(request.status).toBe(201)
  await submit_request(request.json.uuid)
  request = await c().post(`/api/v1/recruitment/requests/${request.json.uuid}/review/`, { decision: 'approved' })
  const application = await c().post('/api/v1/recruitment/applications/', {
    opening_uuid: request.json.opening_uuid, full_name: 'Nguyễn Ứng Viên', email: 'candidate@example.test', phone: '0900000000', source: 'Referral',
  })
  expect(application.status).toBe(201)
  return application
}

describe('RecruitmentApiTests', () => {
  beforeEach(setUp)

  // ADR-0153: without a JD a request needs only the position name, and the approved post is public with no deadline.
  it('test_request_without_jd_sends_with_a_name_and_is_posted', async () => {
    await d.login('leader.demo')
    const blank = await c().post('/api/v1/recruitment/requests/', { team_uuid: alpha.uuid, title: '', headcount: 1, submit: true })
    expect(blank.status).toBe(400)
    const sent = await c().post('/api/v1/recruitment/requests/', { team_uuid: alpha.uuid, title: 'Nhân viên kế toán', headcount: 2, submit: true })
    expect(sent.status).toBe(201)
    expect(sent.json.status).toBe('pending')

    c().logout()
    await d.login('hr.demo')
    const reviewed = await c().post(`/api/v1/recruitment/requests/${sent.json.uuid}/review/`, { decision: 'approved', note: '' })
    expect(reviewed.status).toBe(200)
    c().logout()
    const list = await c().get('/api/v1/public/recruitment/openings/')
    expect(list.status).toBe(200)
    const job = (list.json.results ?? list.json).find((j: any) => j.title === 'Nhân viên kế toán')
    expect(job).toBeTruthy()
    expect((await c().get(`/api/v1/public/recruitment/openings/${job.slug}/`)).status).toBe(200)
  })

  it('test_leader_request_requires_hr_approval_and_is_team_scoped', async () => {
    await d.login('leader.demo')
    const response = await c().post('/api/v1/recruitment/requests/', { team_uuid: alpha.uuid, title: 'Content Creator', headcount: 2, justification: 'Mở rộng Team' })
    expect(response.status).toBe(201)
    expect(response.json.status).toBe('draft')
    await submit_request(response.json.uuid)
    const denied = await c().post('/api/v1/recruitment/requests/', { team_uuid: beta.uuid, title: 'Sale', headcount: 1, justification: 'Ngoài scope' })
    expect(denied.status).toBe(403)

    c().logout()
    await d.login('hr.demo')
    const reviewed = await c().post(`/api/v1/recruitment/requests/${response.json.uuid}/review/`, { decision: 'approved', note: 'Đã duyệt' })
    expect(reviewed.status).toBe(200)
    expect(reviewed.json.opening_uuid).not.toBeNull()
  })

  it('test_hr_pipeline_and_conversion_are_idempotently_guarded', async () => {
    const application = await _create_application()
    const uuid = application.json.uuid
    for (const stage of ['screening', 'interview', 'hired']) {
      const response = await c().post(`/api/v1/recruitment/applications/${uuid}/transition/`, { stage, note: stage })
      expect(response.status).toBe(200)
    }
    const converted = await c().post(`/api/v1/recruitment/applications/${uuid}/convert-to-employee/`, { employee_code: 'MRE901', create_account: false, username: '' })
    expect(converted.status).toBe(201)
    expect(converted.json.employee.employment_status).toBe('probation')
    expect(String(converted.json.employee.team)).toBe(String(alpha.uuid))
    const repeated = await c().post(`/api/v1/recruitment/applications/${uuid}/convert-to-employee/`, { employee_code: 'MRE902', create_account: false, username: '' })
    expect(repeated.status).toBe(400)
  })

  it('test_leader_can_view_team_contact_and_staff_is_denied', async () => {
    const application = await _create_application()
    c().logout()
    await d.login('leader.demo')
    const response = await c().get('/api/v1/recruitment/applications/')
    expect(response.status).toBe(200)
    const row = response.json.results.find((item: any) => item.uuid === application.json.uuid)
    expect(row).toHaveProperty('candidate_email')
    expect(row).toHaveProperty('candidate_phone')
    expect(row).toHaveProperty('attachments')
    c().logout()
    await d.login('staff.demo')
    expect((await c().get('/api/v1/recruitment/applications/')).status).toBe(403)
  })

  it('test_rejected_candidate_is_anonymized_after_six_months', async () => {
    const t = d.t
    const candidate = await makeCandidate(t, { full_name: 'Cần xóa', email: 'pii@example.test', phone: '123' })
    const hra = await d.employee('HRA01')
    const request = await makeHiringRequest(t, { team_id: alpha.uuid, title: 'Test', justification: 'Test', requester_id: hra.uuid, status: 'approved' })
    const opening = await makeOpening(t, { hiring_request_id: request, team_id: alpha.uuid, title: 'Test' })
    await makeApplication(t, {
      candidate_id: candidate, opening_id: opening, created_by_id: hra.identity_user_id, stage: 'rejected', retention_until: new Date(Date.now() - 1000),
    })
    expect(await t.run(() => anonymize_expired_candidates())).toBe(1)
    const row = (await t.db.query('SELECT * FROM recruitment_domain_candidate WHERE uuid = $1', [candidate])).rows[0]
    expect(row.email).toBe('')
    expect(row.anonymized_at).not.toBeNull()
  })

  it('test_recruitment_options_only_offer_teams_in_actor_scope', async () => {
    await d.login('leader.demo')
    const response = await c().get('/api/v1/recruitment/options/')
    expect(response.status).toBe(200)
    expect(response.json.teams.map((team: any) => team.code)).toEqual(['ALPHA'])
  })
})

describe('PublicRecruitmentTests', () => {
  beforeEach(setUp)

  const public_payload = (): { fields: Record<string, unknown>; cv: { name: string; data: Buffer; type: string } } => ({
    fields: { full_name: 'Ứng viên public', email: 'public@example.test', introduction: 'Giới thiệu', consent: 'true' },
    cv: { name: 'cv.pdf', data: Buffer.from('%PDF-1.4 test'), type: 'application/pdf' },
  })
  const post = (url: string, p: ReturnType<typeof public_payload>) => {
    const m = multipart(p.fields, { cv: p.cv })
    return c().post(url, m.body, m.headers)
  }
  const opening = async () => {
    const application = await _create_application()
    const row = (await d.t.db.query(
      'SELECT o.* FROM recruitment_domain_jobopening o JOIN recruitment_domain_application a ON a.opening_id = o.uuid WHERE a.uuid = $1', [application.json.uuid])).rows[0]
    return row
  }

  it('test_public_submission_and_projection', async () => {
    const o = await opening(); c().logout()
    const url = `/api/v1/public/recruitment/openings/${o.slug}/`
    let r = await c().get(url)
    expect(r.status).toBe(200)
    for (const field of ['justification', 'requester', 'hiring_request', 'uuid']) expect(r.json).not.toHaveProperty(field)
    r = await post(url + 'applications/', public_payload())
    expect(r.status).toBe(201)
    expect(r.json).not.toHaveProperty('uuid')
    const application = (await d.t.db.query(
      `SELECT a.* FROM recruitment_domain_application a JOIN recruitment_domain_candidate c ON c.uuid = a.candidate_id WHERE c.email = 'public@example.test'`)).rows[0]
    expect(application.created_by_id).toBeNull()
    expect(application.consent_at).not.toBeNull()
    const attachments = (await d.t.db.query('SELECT * FROM recruitment_domain_candidateattachment WHERE application_id = $1', [application.uuid])).rows
    expect(attachments.length).toBe(1)
    const download = `/api/v1/recruitment/attachments/${attachments[0].uuid}/download/`
    expect((await c().get(download)).status).toBe(403)
    await d.login('leader.demo')
    const response = await c().get(download)
    expect(response.status).toBe(200)
    expect(response.text.includes('%PDF')).toBe(true)
    expect((await c().post(`/api/v1/recruitment/applications/${application.uuid}/convert-to-employee/`, { employee_code: 'MRE903' })).status).toBe(403)
  })

  it('test_invalid_cv_consent_name_throttle', async () => {
    const o = await opening(); c().logout()
    const url = `/api/v1/public/recruitment/openings/${o.slug}/applications/`
    let p = public_payload(); p.fields.consent = 'false'; expect((await post(url, p)).status).toBe(400)
    p = public_payload(); p.fields.full_name = ' '; expect((await post(url, p)).status).toBe(400)
    p = public_payload(); p.cv = { name: 'bad.pdf', data: Buffer.from('<script>x</script>'), type: 'application/pdf' }; expect((await post(url, p)).status).toBe(400)
    p = public_payload(); p.cv = { name: 'large.pdf', data: Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(10 * 1024 * 1024, '0')]), type: 'application/pdf' }
    expect((await post(url, p)).status).toBe(400)
    p = public_payload(); p.cv = { name: 'a.txt', data: Buffer.from('text'), type: 'text/plain' }; expect((await post(url, p)).status).toBe(400)
    expect((await post(url, public_payload())).status).toBe(429)
  })

  it('test_name_cv_and_consent_are_sufficient_without_contact', async () => {
    const o = await opening(); c().logout()
    const payload = public_payload()
    for (const field of ['email', 'introduction']) delete payload.fields[field]
    const response = await post(`/api/v1/public/recruitment/openings/${o.slug}/applications/`, payload)
    expect(response.status).toBe(201)
    expect(Object.keys(response.json)).toEqual(['detail'])
    const application = (await d.t.db.query(
      `SELECT a.*, c.email, c.phone FROM recruitment_domain_application a JOIN recruitment_domain_candidate c ON c.uuid = a.candidate_id WHERE c.full_name = 'Ứng viên public'`)).rows[0]
    expect(application.email).toBe('')
    expect(application.phone).toBe('')
    expect(application.introduction).toBe('')
    expect(application.consent_at).not.toBeNull()
    const attachments = (await d.t.db.query('SELECT * FROM recruitment_domain_candidateattachment WHERE application_id = $1', [application.uuid])).rows
    expect(attachments.length).toBe(1)
    expect((await c().get(`/api/v1/recruitment/attachments/${attachments[0].uuid}/download/`)).status).toBe(403)
  })

  it('test_legacy_expired_closed_and_cross_team', async () => {
    const o = await opening()
    const db = d.t.db
    await db.query('UPDATE recruitment_domain_jobopening SET published_at = NULL, updated_at = now() WHERE uuid = $1', [o.uuid])
    const pub = `/api/v1/public/recruitment/openings/${o.slug}/`
    expect((await c().get(pub)).status).toBe(404)
    await db.query('UPDATE recruitment_domain_jobopening SET published_at = now(), updated_at = now() WHERE uuid = $1', [o.uuid])
    await db.query('UPDATE recruitment_domain_hiringrequest SET deadline = $1 WHERE uuid = $2', [today(-1), o.hiring_request_id])
    expect((await c().get(pub)).status).toBe(404)
    await db.query('UPDATE recruitment_domain_hiringrequest SET deadline = $1 WHERE uuid = $2', [today(1), o.hiring_request_id])
    await db.query('UPDATE recruitment_domain_jobopening SET team_id = $1, updated_at = now() WHERE uuid = $2', [beta.uuid, o.uuid])
    c().logout(); await d.login('leader.demo')
    const application = (await db.query('SELECT * FROM recruitment_domain_application WHERE opening_id = $1 ORDER BY created_at DESC LIMIT 1', [o.uuid])).rows[0]
    expect((await c().get(`/api/v1/recruitment/applications/${application.uuid}/`)).status).toBe(404)
    expect((await c().post('/api/v1/recruitment/applications/', { opening_uuid: o.uuid, full_name: 'x' })).status).toBe(403)
    expect((await c().post(`/api/v1/recruitment/openings/${o.uuid}/close/`, {})).status).toBe(403)
    c().logout(); await d.login('hr.demo')
    expect((await c().post(`/api/v1/recruitment/openings/${o.uuid}/close/`, {})).status).toBe(200)
    expect((await c().get(pub)).status).toBe(404)
  })

  it('test_recruitment_account_gate_and_missing_capability', async () => {
    await opening()
    await d.clearGroups('leader.demo'); await d.login('leader.demo')
    expect((await c().get('/api/v1/recruitment/applications/')).status).toBe(403)
    await d.login('hr.demo'); await d.setActive('hr.demo', false)
    expect((await c().get('/api/v1/recruitment/applications/')).status).toBe(403)
    await d.setStatus('ceo.demo', 'terminated'); await d.login('ceo.demo')
    expect((await c().get('/api/v1/recruitment/applications/')).status).toBe(403)
  })
})
