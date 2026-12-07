// Port of documents_domain/tests.py (DocumentApiTests). seed_demo accounts come from config/testing.seedDemo;
// login(username) / force_authenticate are real session logins (client.login).
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { save_upload } from '../config/file_storage.js'
import { seedDemo } from '../config/testing.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { Document_create, Document_set_audience } from './models.js'
import { register } from './urls.js'

const PASSWORD = 'Local-Demo-1234!'

function multipart(fields: Record<string, string>, files: { field: string; name: string; data: Buffer; type: string }[] = []) {
  const boundary = 'BoUnDaRydocumentstests'
  const parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  for (const f of files) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`))
    parts.push(f.data, Buffer.from('\r\n'))
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

const txt = (name: string, data: string) => ({ field: 'attachments', name, data: Buffer.from(data), type: 'text/plain' })

/** Path(media).rglob('*') */
function rglob(dir: string): string[] {
  return readdirSync(dir, { recursive: true }) as string[]
}

describe('DocumentApiTests', () => {
  let t: TestApp
  let media: string
  let seed: Awaited<ReturnType<typeof seedDemo>>

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'documents-media-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    seed = await seedDemo(t.db, PASSWORD)
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  const login = (username: string) => t.client.login(seed.users[username])
  const count = async (table: string) => (await t.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n

  async function _create_team_document() {
    await login('leader.demo')
    // Historical file fixture: new public uploads are disabled by ADR-0046.
    const owner = seed.employees['leader.demo']
    const doc = await t.run(async () => {
      const d = await Document_create({ title: 'Legacy Team file', owner_id: owner, scope: 'teams' })
      await Document_set_audience(d, { teams: [seed.alpha] })
      const version = (await t.db.query<{ uuid: string }>(
        `INSERT INTO documents_domain_documentversion (created_at, updated_at, uuid, number, note, document_id, uploaded_by_id, uploaded_by_name_snapshot)
         VALUES (now(), now(), gen_random_uuid(), 1, '', $1, $2, '') RETURNING uuid`, [d.uuid, seed.users['leader.demo']])).rows[0]
      const meta = await save_upload({ field: 'file', filename: 'guide.txt', mimetype: 'text/plain', data: Buffer.from('hello team') }, 'documents')
      await t.db.query(
        `INSERT INTO documents_domain_documentfile (created_at, updated_at, uuid, original_name, storage_key, content_type, size, version_id)
         VALUES (now(), now(), gen_random_uuid(), $1, $2, $3, $4, $5)`, [meta.original_name, meta.storage_key, meta.content_type, meta.size, version.uuid])
      return d
    })
    return t.client.get(`/api/v1/documents/documents/${doc.uuid}/`)
  }

  it('test_link_only_rejects_empty_link_and_every_file_upload', async () => {
    await login('leader.demo')
    const payload = { title: 'New', scope: 'teams', team_uuids: JSON.stringify([seed.alpha]) }
    let m = multipart(payload)
    expect((await t.client.post('/api/v1/documents/documents/', m.body, m.headers)).status).toBe(400)
    for (const url of ['', 'https://example.com/jd']) {
      m = multipart({ ...payload, external_url: url }, [txt('new.txt', 'new')])
      const response = await t.client.post('/api/v1/documents/documents/', m.body, m.headers)
      expect(response.status, JSON.stringify(response.json)).toBe(400)
    }
    expect(await count('documents_domain_document')).toBe(0)
    expect(await count('documents_domain_documentfile')).toBe(0)
    expect(await count('documents_domain_documentversion')).toBe(0)
    expect(rglob(media)).toEqual([])
    const legacy = await _create_team_document()
    m = multipart({}, [txt('next.txt', 'next')])
    const response = await t.client.post(`/api/v1/documents/documents/${legacy.json.uuid}/versions/`, m.body, m.headers)
    expect(response.status).toBe(400)
    expect(await count('documents_domain_documentversion')).toBe(1)
  })

  it('test_external_link_validation_scope_and_archive', async () => {
    await login('leader.demo')
    const payload = { title: 'Lark JD', scope: 'teams', team_uuids: [seed.alpha], external_url: 'https://example.com/docx/jd' }
    const created = await t.client.post('/api/v1/documents/documents/', payload)
    expect(created.status, JSON.stringify(created.json)).toBe(201)
    expect(created.json.versions).toEqual([])
    const uid = created.json.uuid
    for (const url of ['javascript:alert(1)', 'http://example.com', 'https://user:pass@example.com']) {
      const response = await t.client.post('/api/v1/documents/documents/', { ...payload, external_url: url })
      expect(response.status).toBe(400)
    }
    const m = multipart({}, [txt('x.txt', 'x')])
    const denied = await t.client.post(`/api/v1/documents/documents/${uid}/versions/`, m.body, m.headers)
    expect(denied.status).toBe(400)
    t.client.logout(); await login('other.demo')
    expect((await t.client.get(`/api/v1/documents/documents/${uid}/`)).status).toBe(404)
    t.client.logout(); await login('staff.demo')
    expect((await t.client.get(`/api/v1/documents/documents/${uid}/`)).json.external_url).toBe(payload.external_url)
    expect((await t.client.post('/api/v1/documents/documents/', payload)).status).toBe(403)
    t.client.logout(); await login('leader.demo')
    expect((await t.client.post(`/api/v1/documents/documents/${uid}/archive/`)).status).toBe(200)
    expect((await t.client.get('/api/v1/documents/documents/')).json.count).toBe(0)
  })

  it('test_team_audience_and_protected_download', async () => {
    const created = await _create_team_document()
    const file_uuid = created.json.versions[0].files[0].uuid
    t.client.logout()
    await login('staff.demo')
    expect((await t.client.get('/api/v1/documents/documents/')).json.count).toBe(1)
    const download = await t.client.get(`/api/v1/documents/files/${file_uuid}/download/`)
    expect(download.status).toBe(200)
    expect(download.text).toBe('hello team')
    t.client.logout()
    await login('other.demo')
    expect((await t.client.get('/api/v1/documents/documents/')).json.count).toBe(0)
    expect((await t.client.get(`/api/v1/documents/files/${file_uuid}/download/`)).status).toBe(403)
  })

  it('test_staff_cannot_upload_and_owner_can_archive_restore', async () => {
    const created = await _create_team_document()
    const uuid = created.json.uuid
    const archived = await t.client.post(`/api/v1/documents/documents/${uuid}/archive/`)
    expect(archived.status).toBe(200)
    expect(archived.json.is_archived).toBe(true)
    const restored = await t.client.post(`/api/v1/documents/documents/${uuid}/restore/`)
    expect(restored.status).toBe(200)
    expect(restored.json.is_archived).toBe(false)
    t.client.logout()
    await login('staff.demo')
    const m = multipart({ title: 'Không được phép', scope: 'company' }, [txt('x.txt', 'x')])
    const denied = await t.client.post('/api/v1/documents/documents/', m.body, m.headers)
    expect(denied.status).toBe(403)
  })

  it('test_ceo_company_read_capability_includes_team_documents', async () => {
    const created = await _create_team_document()
    t.client.logout()
    await login('ceo.demo')
    const response = await t.client.get('/api/v1/documents/documents/')
    expect(response.status).toBe(200)
    expect(response.json.results.map((item: any) => item.uuid)).toContain(created.json.uuid)
  })

  it('test_revoked_capability_blocks_list_detail_download_and_new_version', async () => {
    const created = await _create_team_document()
    const user = seed.users['leader.demo']
    await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [user])
    await t.client.login(user)
    const detail = `/api/v1/documents/documents/${created.json.uuid}/`
    const file_uuid = created.json.versions[0].files[0].uuid
    for (const url of ['/api/v1/documents/documents/', detail, `/api/v1/documents/files/${file_uuid}/download/`]) {
      expect((await t.client.get(url)).status, url).toBe(403)
    }
    expect((await t.client.post(detail + 'versions/', { note: 'Không được phép' })).status).toBe(403)
  })

  it('test_account_and_employment_gate_covers_download_and_mutation', async () => {
    const created = await _create_team_document()
    const user = seed.users['leader.demo']
    const detail = `/api/v1/documents/documents/${created.json.uuid}/`
    const file_uuid = created.json.versions[0].files[0].uuid
    for (const state of ['locked', 'ended']) {
      await t.db.query('UPDATE auth_user SET is_active = $1 WHERE id = $2', [state !== 'locked', user])
      await t.db.query('UPDATE people_domain_employee SET employment_status = $1 WHERE identity_user_id = $2', [state === 'ended' ? 'terminated' : 'official', user])
      await t.client.login(user)
      for (const url of ['/api/v1/documents/documents/', detail, `/api/v1/documents/files/${file_uuid}/download/`]) {
        expect((await t.client.get(url)).status, `${state} ${url}`).toBe(403)
      }
      expect((await t.client.post(detail + 'archive/')).status).toBe(403)
    }
    expect((await t.db.query('SELECT archived_at FROM documents_domain_document WHERE uuid = $1', [created.json.uuid])).rows[0].archived_at).toBeNull()
  })
})
