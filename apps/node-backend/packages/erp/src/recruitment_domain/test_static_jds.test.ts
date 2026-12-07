// Port of recruitment_domain/test_static_jds.py (StaticJDTests).
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { _read_catalog, static_jd_ready } from './static_jds.js'
import { type Demo, demoApp, makeDocument, makeJDContent } from './test_support.js'

describe('StaticJDTests', () => {
  let d: Demo
  let employee: any, jd: string, root: string, preview: string
  let entry: Record<string, any>
  const source = 'https://qa.larksuite.com/docx/QA'
  const write_catalog = (templates: unknown[]) => {
    writeFileSync(join(root, 'registry.json'), JSON.stringify({ version: 2, openings: [], templates }), 'utf8')
    _read_catalog.cache_clear()
  }
  beforeEach(async () => {
    d = await demoApp()
    employee = await d.profile('leader.demo')
    jd = await makeDocument(d.t, { title: 'JD QA', category: 'JD MRECOM', scope: 'company', owner: employee.uuid, external_url: source })
    await makeJDContent(d.t, jd, source, 'Old compatible copy')
    root = mkdtempSync(join(tmpdir(), 'mrerp-static-jd-test-'))
    const directory = join(root, jd)
    mkdirSync(directory)
    const hashes: Record<string, string> = {}
    for (const name of ['index.html', 'jd.css', 'apply.js', 'cover.webp', 'logo.webp']) {
      const body = Buffer.from(`Synthetic ${name}`)
      writeFileSync(join(directory, name), body)
      hashes[name] = createHash('sha256').update(body).digest('hex')
    }
    entry = { key: jd, title: 'JD QA', source_url: source, content: 'Prepared HR JD, all text.', files: hashes }
    write_catalog([entry])
    ;(d.t.config as any).settings = { MRERP_STATIC_JD_ROOT: root, MRERP_RECRUITMENT_STATIC_REQUIRED: true }
    await d.login('leader.demo')
    preview = `/api/v1/recruitment/jd-preview/${jd}/`
  })
  afterEach(() => {
    _read_catalog.cache_clear()
    rmSync(root, { recursive: true, force: true })
  })
  const c = () => d.t.client
  const submit = () => c().post('/api/v1/recruitment/requests/', { team_uuid: employee.team_id, title: 'ignored', jd_document: jd, headcount: 1, submit: true })
  const approve = async (identifier: string) => {
    await d.login('hr.demo')
    return c().post(`/api/v1/recruitment/requests/${identifier}/review/`, { decision: 'approved', note: '' })
  }
  const hr = (uuid: string) => d.t.db.query('SELECT * FROM recruitment_domain_hiringrequest WHERE uuid = $1', [uuid]).then(r => r.rows[0])
  const openingOf = (uuid: string) => d.t.db.query('SELECT * FROM recruitment_domain_jobopening WHERE hiring_request_id = $1', [uuid]).then(r => r.rows[0])

  it('test_authorized_preview_and_options_expose_only_required_metadata', async () => {
    const response = await c().get(preview)
    expect(response.status).toBe(200)
    expect(Object.keys(response.json).sort()).toEqual(['static_ready', 'title', 'url', 'uuid'])
    expect(response.json.static_ready).toBe(true)
    const option = (await c().get('/api/v1/recruitment/options/')).json.positions.find((p: any) => p.uuid === jd)
    expect(option.static_ready).toBe(true)
    expect(option.content).toBe(entry.content)
    expect(option.preview_url).toBe(`/recruitment/jd-preview/${jd}`)
  })

  it('test_preview_denies_missing_capability_and_document_scope', async () => {
    await d.login('staff.demo')
    expect((await c().get(preview)).status).toBe(403)
    await d.login('leader.demo')
    await d.t.db.query("UPDATE documents_domain_document SET scope = 'hr_confidential' WHERE uuid = $1", [jd])
    expect((await c().get(preview)).status).toBe(404)
    await d.t.db.query("UPDATE documents_domain_document SET scope = 'company', archived_at = now() WHERE uuid = $1", [jd])
    expect((await c().get(preview)).status).toBe(404)
  })

  it('test_preview_requires_document_permission_even_with_create_capability', async () => {
    await d.clearGroups('leader.demo')
    await d.addUserPerm('leader.demo', 'recruitment_domain', 'create_hiring_request')
    expect((await c().get(preview)).status).toBe(404)
  })

  it('test_preview_denies_locked_and_terminated_accounts', async () => {
    await d.setActive('leader.demo', false)
    expect((await c().get(preview)).status).toBe(403)
    await d.setActive('leader.demo', true)
    await d.login('leader.demo')
    await d.setStatus('leader.demo', 'terminated')
    expect((await c().get(preview)).status).toBe(403)
  })

  it('test_new_request_uses_catalog_content_and_publishes_after_review', async () => {
    const response = await submit()
    expect(response.status).toBe(201)
    let item = await hr(response.json.uuid)
    expect(item.status).toBe('pending')
    expect(item.description).toBe(entry.content)
    expect(await openingOf(item.uuid)).toBeUndefined()
    expect((await approve(item.uuid)).status).toBe(200)
    item = await hr(item.uuid)
    const opening = await openingOf(item.uuid)
    const pub = await c().get(`/api/v1/public/recruitment/openings/${opening.slug}/`)
    expect(pub.status).toBe(200)
    expect(pub.json.jd_url).toBe(source)
    expect(pub.json.jd_content).toBe(entry.content)
    await d.t.db.query('UPDATE documents_domain_document SET archived_at = now() WHERE uuid = $1', [jd])
    expect((await c().get(`/api/v1/public/recruitment/openings/${opening.slug}/`)).status).toBe(404)
  })

  it('test_missing_catalog_cannot_submit_or_approve', async () => {
    let response = await submit()
    expect(response.status).toBe(201)
    const identifier = response.json.uuid
    write_catalog([])
    const approved = await approve(identifier)
    expect(approved.status).toBe(400)
    expect(approved.json.errors).toEqual({ jd_document: ['JD chưa có bản tĩnh.'] })
    const item = await hr(identifier)
    expect(item.status).toBe('pending')
    expect(await openingOf(item.uuid)).toBeUndefined()
    await d.login('leader.demo')
    const before = (await d.t.db.query('SELECT count(*)::int AS n FROM recruitment_domain_hiringrequest')).rows[0].n
    response = await submit()
    expect(response.status).toBe(400)
    expect((await d.t.db.query('SELECT count(*)::int AS n FROM recruitment_domain_hiringrequest')).rows[0].n).toBe(before)
  })

  it('test_checksum_and_unsafe_path_fail_closed', async () => {
    writeFileSync(join(root, jd, 'index.html'), 'changed', 'utf8')
    _read_catalog.cache_clear()
    expect(d.t.run(() => static_jd_ready(source))).toBe(false)
    entry.key = '../outside'
    write_catalog([entry])
    expect(d.t.run(() => static_jd_ready(source))).toBe(false)
  })
})
