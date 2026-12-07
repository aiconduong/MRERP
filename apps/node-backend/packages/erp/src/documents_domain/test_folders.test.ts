// Port of documents_domain/test_folders.py (DocumentFolderTests).
import { beforeEach, describe, expect, it } from 'vitest'
import { seedDemo } from '../config/testing.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { type Document, type DocumentFolder, type DocumentVersion, Document_create, Document_set_audience } from './models.js'
import { DocumentVersionSerializer } from './serializers.js'
import { register } from './urls.js'

const PASSWORD = 'Local-Test-1234!'

describe('DocumentFolderTests', () => {
  let t: TestApp
  let seed: Awaited<ReturnType<typeof seedDemo>>
  let folder: DocumentFolder
  let priv: DocumentFolder
  let doc: Document

  const makeFolder = async (name: string) => (await t.db.query<DocumentFolder>(
    'INSERT INTO documents_domain_documentfolder (created_at, updated_at, uuid, name, version) VALUES (now(), now(), gen_random_uuid(), $1, 1) RETURNING *', [name])).rows[0]

  beforeEach(async () => {
    t = await erpTestApp([register])
    seed = await seedDemo(t.db, PASSWORD)
    folder = await makeFolder('Hồ sơ Team')
    const owner = seed.employees['leader.demo']
    const hr = seed.employees['hr.demo']
    doc = await t.run(async () => {
      const d = await Document_create({ title: 'Hướng dẫn', owner_id: owner, scope: 'teams', folder_id: folder.uuid, external_url: 'https://example.com/guide' })
      await Document_set_audience(d, { teams: [seed.alpha] })
      await Document_create({ title: 'Mật', owner_id: hr, scope: 'hr_confidential', folder_id: folder.uuid, external_url: 'https://example.com/private' })
      return d
    })
    priv = await makeFolder('Riêng HR')
    await t.run(() => Document_create({ title: 'Riêng', owner_id: hr, scope: 'hr_confidential', folder_id: priv.uuid, external_url: 'https://example.com/private2' }))
  })

  const actor = (name: string) => t.client.login(seed.users[name])

  it('test_hr_create_rename_version_validation_and_audit', async () => {
    await actor('hr.demo')
    const response = await t.client.post('/api/v1/documents/folders/', { name: '  Tuyển dụng  ' })
    expect(response.status, JSON.stringify(response.json)).toBe(201)
    expect(response.json.name).toBe('Tuyển dụng')
    expect(response.json).toEqual({ uuid: response.json.uuid, name: 'Tuyển dụng', version: 1, document_count: 0 })
    const url = `/api/v1/documents/folders/${response.json.uuid}/`
    const changed = await t.client.patch(url, { name: 'JD mới', expected_version: 1 })
    expect(changed.status, JSON.stringify(changed.json)).toBe(200)
    expect(changed.json.version).toBe(2)
    const stale = await t.client.patch(url, { name: 'Ghi đè', expected_version: 1 })
    expect(stale.status).toBe(409)
    expect(stale.json).toMatchObject({ code: 'folder_conflict', detail: 'Thư mục đã thay đổi. Tải lại trước khi đổi tên.' })
    expect((await t.client.patch(url, { name: '   ', expected_version: 2 })).status).toBe(400)
    const dup = await t.client.post('/api/v1/documents/folders/', { name: 'jd mới' })
    expect(dup.status).toBe(400)
    expect(dup.json.errors).toEqual({ name: ['Tên thư mục đã tồn tại.'] })
    expect((await t.db.query("SELECT 1 FROM people_domain_auditevent WHERE action = 'documents.folder.renamed' AND target_uuid = $1", [response.json.uuid])).rows.length).toBe(1)
    expect((await t.client.delete(url)).status).toBe(405)
  })

  it('test_staff_leader_cannot_create_or_rename', async () => {
    for (const name of ['staff.demo', 'leader.demo']) {
      await actor(name)
      expect((await t.client.post('/api/v1/documents/folders/', { name: 'Không được' })).status).toBe(403)
      expect((await t.client.patch(`/api/v1/documents/folders/${folder.uuid}/`, { name: 'Không được', expected_version: 1 })).status).toBe(403)
    }
  })

  it('test_folder_counts_and_document_filter_respect_audience', async () => {
    await actor('staff.demo')
    const rows = (await t.client.get('/api/v1/documents/folders/')).json.results
    expect(rows.map((row: any) => row.uuid)).toEqual([folder.uuid])
    expect(rows[0].document_count).toBe(1)
    expect(rows[0]).not.toHaveProperty('owner')
    const r = await t.client.get(`/api/v1/documents/documents/?folder_uuid=${folder.uuid}`)
    const data = r.json
    expect(data.count).toBe(1)
    expect(data.results[0].folder).toBe(folder.uuid)
    expect(r.text).not.toContain('storage_key')
    expect(r.text).not.toContain('example.com/private')
    expect((await t.client.get(`/api/v1/documents/folders/${priv.uuid}/`)).status).toBe(404)
    expect((await t.client.get(`/api/v1/documents/documents/?folder_uuid=${priv.uuid}`)).status).toBe(404)
    await actor('other.demo')
    expect((await t.client.get('/api/v1/documents/folders/')).json.count).toBe(0)
  })

  it('test_selected_folder_upload_keeps_scope_and_rejects_hidden_folder', async () => {
    await actor('leader.demo')
    const payload = { title: 'Link mới', scope: 'teams', team_uuids: [seed.alpha], external_url: 'https://example.com/new', folder_uuid: folder.uuid }
    const created = await t.client.post('/api/v1/documents/documents/', payload)
    expect(created.status, JSON.stringify(created.json)).toBe(201)
    expect(created.json.folder).toBe(folder.uuid)
    expect((await t.client.post('/api/v1/documents/documents/', { ...payload, folder_uuid: priv.uuid })).status).toBe(404)
    expect((await t.client.post('/api/v1/documents/documents/', { ...payload, scope: 'company', team_uuids: [] })).status).toBe(403)
  })

  it('test_gate_and_revoked_capability', async () => {
    const user = seed.users['hr.demo']
    const hrGroup = (await t.db.query<{ id: number }>("SELECT id FROM auth_group WHERE name = 'People HR'")).rows[0].id
    for (const state of ['no_permission', 'locked', 'ended']) {
      await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [user])
      await t.db.query('INSERT INTO auth_user_groups (user_id, group_id) VALUES ($1, $2)', [user, hrGroup])
      await t.db.query('UPDATE auth_user SET is_active = true WHERE id = $1', [user])
      await t.db.query("UPDATE people_domain_employee SET employment_status = 'official' WHERE identity_user_id = $1", [user])
      if (state === 'no_permission') await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [user])
      else if (state === 'locked') await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [user])
      else await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE identity_user_id = $1", [user])
      await t.client.login(user)
      expect((await t.client.get('/api/v1/documents/folders/')).status, state).toBe(403)
      expect((await t.client.post('/api/v1/documents/folders/', { name: 'Từ chối' })).status, state).toBe(403)
      expect((await t.client.patch(`/api/v1/documents/folders/${folder.uuid}/`, { name: 'Từ chối', expected_version: 1 })).status, state).toBe(403)
    }
  })

  it('test_archived_counts_and_rename_keep_document_identity', async () => {
    await t.db.query('UPDATE documents_domain_document SET archived_at = now(), updated_at = now() WHERE uuid = $1', [doc.uuid])
    await actor('leader.demo')
    expect((await t.client.get('/api/v1/documents/folders/')).json.count).toBe(0)
    expect((await t.client.get('/api/v1/documents/folders/?include_archived=true')).json.results[0].document_count).toBe(1)
    await actor('hr.demo')
    expect((await t.client.patch(`/api/v1/documents/folders/${folder.uuid}/`, { name: 'Đã đổi tên', expected_version: 1 })).status).toBe(200)
    const row = (await t.db.query<{ folder_id: string; name: string }>(
      'SELECT d.folder_id, f.name FROM documents_domain_document d JOIN documents_domain_documentfolder f ON f.uuid = d.folder_id WHERE d.uuid = $1', [doc.uuid])).rows[0]
    expect(row.folder_id).toBe(folder.uuid)
    expect(row.name).toBe('Đã đổi tên')
  })

  it('test_recovered_version_preserves_original_author_without_account', async () => {
    const version = (await t.db.query<DocumentVersion>(
      `INSERT INTO documents_domain_documentversion (created_at, updated_at, uuid, number, note, document_id, uploaded_by_id, uploaded_by_name_snapshot)
       VALUES (now(), now(), gen_random_uuid(), 1, '', $1, NULL, 'Người tải trước đây') RETURNING *`, [doc.uuid])).rows[0]
    const data = await t.run(() => DocumentVersionSerializer(version))
    expect(data.uploaded_by_name).toBe('Người tải trước đây')
    expect(data).not.toHaveProperty('uploaded_by_name_snapshot')
  })
})
