// Port of recruitment_domain/test_jd.py (JDTests).
import { beforeEach, describe, expect, it } from 'vitest'
import { ApiError } from '@mrerp/core'
import { PublicOpeningSerializer, PublicOpeningViewSet, type PublicOpening, load_public_opening } from './public.js'
import { OpeningSerializer } from './serializers.js'
import { close_opening, edit_request, review_hiring_request } from './services.js'
import { type Demo, demoApp, makeDocument, makeHiringRequest, makeJDContent, today } from './test_support.js'

describe('JDTests', () => {
  let d: Demo
  let employee: any, jd: string
  const external_url = 'https://example.com/jd'
  beforeEach(async () => {
    d = await demoApp()
    employee = await d.profile('leader.demo')
    jd = await makeDocument(d.t, { title: 'JD Test', category: 'JD MRECOM', scope: 'company', owner: employee.uuid, external_url })
    await makeJDContent(d.t, jd, external_url, 'Nội dung JD chuẩn\nYêu cầu và quyền lợi.')
    await d.login('leader.demo')
  })
  const c = () => d.t.client
  const hr = (uuid: string) => d.t.db.query('SELECT * FROM recruitment_domain_hiringrequest WHERE uuid = $1', [uuid]).then(r => r.rows[0])
  const openingOf = (uuid: string) => d.t.db.query('SELECT * FROM recruitment_domain_jobopening WHERE hiring_request_id = $1', [uuid]).then(r => r.rows[0])
  const inPublic = async (pk: string) => d.t.run(async () => {
    const q = PublicOpeningViewSet.get_queryset()
    const { currentDb } = await import('@mrerp/core')
    return (await currentDb().query(`SELECT 1 FROM ${q.from} WHERE ${q.where} AND o.uuid = $${q.params.length + 1}`, [...q.params, pk])).rows.length > 0
  })

  it('test_select_submit_and_scope', async () => {
    const options = await c().get('/api/v1/recruitment/options/')
    expect(options.status).toBe(200)
    expect(options.json.positions.map((p: any) => p.uuid)).toContain(jd)
    const team = options.json.teams[0].uuid
    let response = await c().post('/api/v1/recruitment/requests/', { team_uuid: team, title: 'ignored', headcount: 2, justification: 'Bổ sung', jd_document: jd })
    expect(response.status).toBe(201)
    let item = await hr(response.json.uuid)
    expect(item.title).toBe('JD Test')
    expect(item.jd_url).toBe(external_url)
    const user = await d.user('leader.demo')
    item = await d.t.run(() => edit_request(user, item, { deadline: today(15) }))
    item = await d.t.run(() => edit_request(user, item, null, true))
    expect(item.status).toBe('pending')
    expect(await openingOf(item.uuid)).toBeUndefined()
    await d.t.db.query("UPDATE documents_domain_document SET scope = 'hr_confidential' WHERE uuid = $1", [jd])
    expect((await c().get('/api/v1/recruitment/options/')).json.positions.map((p: any) => p.uuid)).not.toContain(jd)
    response = await c().post('/api/v1/recruitment/requests/', { team_uuid: team, title: 'ignored', headcount: 2, justification: 'Bổ sung', jd_document: jd })
    expect(response.status).toBe(400)
    expect(response.json.errors).toEqual({ jd_document: ['JD không còn khả dụng hoặc ngoài quyền xem.'] })
    await d.login('staff.demo')
    expect((await c().get('/api/v1/recruitment/options/')).status).toBe(403)
  })

  it('test_archive_rejects_existing_draft', async () => {
    const item = await hr(await makeHiringRequest(d.t, {
      team_id: employee.team_id, requester_id: employee.uuid, title: 'JD Test', jd_document_id: jd, jd_url: external_url, justification: 'Bổ sung', deadline: today(),
    }))
    await d.t.db.query('UPDATE documents_domain_document SET archived_at = now() WHERE uuid = $1', [jd])
    const user = await d.user('leader.demo')
    const error = await d.t.run(() => edit_request(user, item, null, true)).catch(e => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(400)
  })

  it('test_one_action_submit_without_reason_deadline_and_public_snapshot', async () => {
    const team = (await c().get('/api/v1/recruitment/options/')).json.teams[0].uuid
    const response = await c().post('/api/v1/recruitment/requests/', { team_uuid: team, title: 'ignored', headcount: 1, jd_document: jd, submit: true })
    expect(response.status).toBe(201)
    const item = await hr(response.json.uuid)
    expect(item.status).toBe('pending')
    expect(item.justification).toBe('')
    expect(item.deadline).toBeNull()
    const expected = 'Nội dung JD chuẩn\nYêu cầu và quyền lợi.'
    expect(item.description).toBe(expected)
    const hrUser = await d.user('hr.demo')
    await d.t.run(() => review_hiring_request({ actor_user: hrUser, hiring_request: item, decision: 'approved', note: '' }))
    const opening = await openingOf(item.uuid)
    expect(await inPublic(opening.uuid)).toBe(true)
    await d.t.db.query("UPDATE recruitment_domain_recruitmentjdcontent SET content = 'Changed later' WHERE document_id = $1", [jd])
    const data = await d.t.run(async () => PublicOpeningSerializer.to_representation(await load_public_opening(opening)))
    expect(data.description).toBe(expected)
    expect(data.jd_content).toBe(expected)
    expect(data).not.toHaveProperty('justification')
    await d.t.run(() => close_opening(hrUser, opening))
    expect(await inPublic(opening.uuid)).toBe(false)
  })

  it('test_original_jd_can_be_submitted_and_published_without_text_copy', async () => {
    await d.t.db.query('DELETE FROM recruitment_domain_recruitmentjdcontent')
    const team = (await c().get('/api/v1/recruitment/options/')).json.teams[0].uuid
    const response = await c().post('/api/v1/recruitment/requests/', { team_uuid: team, title: 'ignored', headcount: 1, jd_document: jd, submit: true })
    expect(response.status).toBe(201)
    let item = await hr(response.json.uuid)
    expect(item.description).toBe('')
    expect(item.status).toBe('pending')
    expect(await openingOf(item.uuid)).toBeUndefined()
    const hrUser = await d.user('hr.demo')
    await d.t.run(() => review_hiring_request({ actor_user: hrUser, hiring_request: item, decision: 'approved', note: '' }))
    item = await hr(item.uuid)
    const opening = await openingOf(item.uuid)
    expect((await d.t.run(() => OpeningSerializer.to_representation(opening))).public_available).toBe(true)
    const pub = await c().get(`/api/v1/public/recruitment/openings/${opening.slug}/`)
    expect(pub.status).toBe(200)
    expect(pub.json.jd_url).toBe(external_url)
  })

  it('test_original_jd_view_url_is_lark_only_and_honors_document_scope', async () => {
    // Unsaved HiringRequest/JobOpening objects whose jd_document is the in-memory Document.
    const doc = { scope: 'company', archived_at: null as string | null }
    const item: any = {
      team_id: employee.team_id, requester_id: employee.uuid, title: 'JD Test', jd_document_id: jd, jd_document: doc,
      jd_url: 'https://company.larksuite.com/docx/Approved123?tracking=value#heading',
    }
    const opening = { hiring_request: item, team_id: employee.team_id, title: item.title } as unknown as PublicOpening
    const serializer = PublicOpeningSerializer
    expect(serializer.get_jd_view_url(opening)).toBe('https://company.larksuite.com/docx/Approved123')
    for (const url of ['http://company.larksuite.com/docx/Approved123', 'https://larksuite.com.evil.test/docx/Approved123', 'https://user:pass@company.larksuite.com/docx/Approved123', 'https://company.larksuite.com:8443/docx/Approved123', 'https://company.larksuite.com/drive/folder/private', 'javascript:alert(1)']) {
      item.jd_url = url
      expect(serializer.get_jd_view_url(opening)).toBe('')
    }
    item.jd_url = 'https://company.larksuite.com/docx/Approved123'
    doc.scope = 'hr_confidential'
    expect(serializer.get_jd_view_url(opening)).toBe('')
    doc.scope = 'company'; doc.archived_at = new Date().toISOString()
    expect(serializer.get_jd_view_url(opening)).toBe('')
  })
})
