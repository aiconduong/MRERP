// "Tài liệu" (ADR-0152, copy of work.mrecom.vn): owner documents, person and Team shares, folders, categories, bulk.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import { pgliteDb } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeTeam, makeUser } from '../platform/testing.js'
import { register } from './urls.js'

const B = '/api/v1/docs'
const SCHEMA = fileURLToPath(new URL('../../../../schema/', import.meta.url))
const sql = (f: string) => readFileSync(SCHEMA + f, 'utf8')
const testDb = () => pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), 'SET search_path = public; ' + sql('erp-work.sql'), sql('erp-docs.sql')])
const SHEET = 'https://docs.google.com/spreadsheets/d/abcDEF_123-x/edit#gid=0'

describe('docs_domain', () => {
  let t: TestApp
  const uid: Record<string, number> = {}
  const emp: Record<string, string> = {}
  const team: Record<string, string> = {}

  async function make(key: string, code: string, o: { rank?: string; groups?: string[]; status?: string; superuser?: boolean; team?: string } = {}) {
    uid[key] = await makeUser(t.db, { username: key, groups: o.groups ?? ['People Staff'], superuser: o.superuser })
    emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, status: o.status, name: key, teamId: o.team ? team[o.team] : null })
  }
  const as = async (key: string) => { await t.client.login(uid[key]) }
  const inbox = async (key: string) => (await t.db.query<{ title: string; target_type: string; target_uuid: string }>(
    'SELECT title, target_type, target_uuid FROM dashboard_domain_notification WHERE recipient_id = $1 ORDER BY created_at', [emp[key]])).rows
  const newDoc = async (body: Record<string, unknown> = {}) => {
    const r = await t.client.post(`${B}/`, { title: 'Quy trình', content: '<p>Nội dung</p>', ...body })
    expect(r.status).toBe(200)
    return r.json
  }
  const ids = (rows: any[]) => rows.map(r => r.id).sort()

  beforeEach(async () => {
    t = await erpTestApp([register], { db: await testDb() })
    team.edu = await makeTeam(t.db, { code: 'EDU', name: 'EDU' })
    team.thai = await makeTeam(t.db, { code: 'THAI', name: 'Thái' })
    await make('ceo', 'CEO01', { rank: 'ceo', groups: ['People CEO'] })
    await make('hr', 'HR01', { groups: ['People HR'] })
    await make('anna', 'STF01', { team: 'edu' })
    await make('binh', 'STF02', { team: 'edu' })
    await make('chi', 'STF03', { team: 'thai' })
    await make('left', 'STF04', { status: 'terminated' })
    await make('admin', 'MRE0', { superuser: true })
  })

  it('a new document is private to its owner; others get 404', async () => {
    await as('anna')
    const d = await newDoc()
    expect(d).toMatchObject({ title: 'Quy trình', doc_type: 'richtext', visibility: 'private', is_owner: 1, content: '<p>Nội dung</p>' })
    await as('binh')
    expect((await t.client.get(`${B}/${d.id}/`)).status).toBe(404)
    expect((await t.client.get(`${B}/`)).json).toEqual([])
    expect((await t.client.put(`${B}/${d.id}/`, { title: 'x' })).status).toBe(404)
    // CEO/HR are not above a private document either.
    await as('ceo')
    expect((await t.client.get(`${B}/${d.id}/`)).status).toBe(404)
  })

  // User 19/12/2026: a company-wide document goes to "Chia sẻ có chọn lọc" before anyone is invited.
  it('a public document turns selective with nobody invited: only the owner reads it until someone is invited', async () => {
    await as('anna')
    const d = await newDoc({ visibility: 'public' })
    await as('binh')
    expect((await t.client.get(`${B}/${d.id}/`)).status).toBe(200)
    await as('anna')
    const r = await t.client.put(`${B}/${d.id}/`, { visibility: 'shared' })
    expect(r.status).toBe(200)
    expect(r.json.visibility).toBe('shared')
    await as('binh')
    expect((await t.client.get(`${B}/${d.id}/`)).status).toBe(404)
    await as('anna')
    expect((await t.client.post(`${B}/${d.id}/share/`, { user_id: emp.binh })).json.visibility).toBe('shared')
    await as('binh')
    expect((await t.client.get(`${B}/${d.id}/`)).status).toBe(200)
    await as('chi')
    expect((await t.client.get(`${B}/${d.id}/`)).status).toBe(404)
  })

  it('needs an active employee account', async () => {
    await as('left')
    expect((await t.client.get(`${B}/`)).status).toBe(403)
    expect((await t.client.post(`${B}/`, { title: 'x' })).status).toBe(403)
  })

  it('cleans scripts out of rich text', async () => {
    await as('anna')
    const d = await newDoc({ content: '<p onclick="x()">A</p><script>alert(1)</script><a href="javascript:alert(1)">l</a><div data-yt-id="dQw4w9WgXcQ"></div>' })
    expect(d.content).not.toMatch(/script|onclick|javascript:/i)
    expect(d.content).toContain('data-yt-id="dQw4w9WgXcQ"')
  })

  it('share with a person: view then edit; only the owner shares, deletes, changes owner-only fields', async () => {
    await as('anna')
    const d = await newDoc()
    let r = await t.client.post(`${B}/${d.id}/share/`, { user_id: emp.binh })
    expect(r.status).toBe(200)
    expect(r.json.visibility).toBe('shared')
    expect(r.json.shares).toEqual([expect.objectContaining({ shared_with: emp.binh, permission: 'view' })])
    expect(await inbox('binh')).toEqual([expect.objectContaining({ target_type: 'doc', target_uuid: d.id })])

    await as('binh')
    expect((await t.client.get(`${B}/?filter=shared`)).json.map((x: any) => [x.id, x.share_permission])).toEqual([[d.id, 'view']])
    expect((await t.client.put(`${B}/${d.id}/`, { content: '<p>B</p>' })).status).toBe(403)
    expect((await t.client.post(`${B}/${d.id}/share/`, { user_id: emp.chi })).status).toBe(403)

    await as('anna')
    await t.client.post(`${B}/${d.id}/share/`, { user_id: emp.binh, permission: 'edit' })
    expect(await inbox('binh')).toHaveLength(1) // permission change does not notify again
    await as('binh')
    r = await t.client.put(`${B}/${d.id}/`, { title: 'Quy trình mới', content: '<p>B</p>' })
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ title: 'Quy trình mới', content: '<p>B</p>', share_permission: 'edit' })
    expect((await t.client.put(`${B}/${d.id}/`, { visibility: 'public' })).status).toBe(403)
    expect((await t.client.put(`${B}/${d.id}/`, { is_archived: true })).status).toBe(403)
    expect((await t.client.delete(`${B}/${d.id}/`)).status).toBe(403)

    await as('anna')
    r = await t.client.delete(`${B}/${d.id}/share/${emp.binh}/`)
    expect(r.json.visibility).toBe('private')
    await as('binh')
    expect((await t.client.get(`${B}/${d.id}/`)).status).toBe(404)
  })

  it('share targets must be active, non-admin, not yourself', async () => {
    await as('anna')
    const d = await newDoc()
    expect((await t.client.post(`${B}/${d.id}/share/`, { user_id: emp.anna })).status).toBe(400)
    expect((await t.client.post(`${B}/${d.id}/share/`, { user_id: emp.left })).status).toBe(400)
    expect((await t.client.post(`${B}/${d.id}/share/`, { user_id: emp.admin })).status).toBe(400)
    const people = (await t.client.get(`${B}/people/`)).json.map((p: any) => p.id)
    expect(people).not.toContain(emp.left)
    expect(people).not.toContain(emp.admin)
  })

  it('a Team share gives the Team view only; a person who leaves the Team loses it', async () => {
    await as('anna')
    const d = await newDoc()
    const r = await t.client.post(`${B}/${d.id}/share-team/`, { team_id: team.edu })
    expect(r.json.team_shares).toEqual([{ team_id: team.edu, team_name: 'EDU' }])
    await as('binh')
    expect((await t.client.get(`${B}/${d.id}/`)).json.share_permission).toBe('view')
    expect((await t.client.put(`${B}/${d.id}/`, { content: 'x' })).status).toBe(403)
    await as('chi')
    expect((await t.client.get(`${B}/${d.id}/`)).status).toBe(404)
    await t.db.query('UPDATE people_domain_employee SET team_id = $2 WHERE uuid = $1', [emp.binh, team.thai])
    await as('binh')
    expect((await t.client.get(`${B}/${d.id}/`)).status).toBe(404)
  })

  it('company-public: everyone reads it and everyone active is told once per 10 minutes', async () => {
    await as('anna')
    const d = await newDoc()
    await t.client.put(`${B}/${d.id}/`, { visibility: 'public' })
    await t.client.put(`${B}/${d.id}/`, { visibility: 'private' })
    await t.client.put(`${B}/${d.id}/`, { visibility: 'public' })
    for (const k of ['binh', 'chi', 'ceo', 'hr']) expect((await inbox(k)).filter(n => n.target_type === 'doc')).toHaveLength(1)
    expect(await inbox('anna')).toEqual([])
    expect(await inbox('left')).toEqual([])
    expect(await inbox('admin')).toEqual([])
    await as('chi')
    expect((await t.client.get(`${B}/${d.id}/`)).json.share_permission).toBe('view')
  })

  it('folders: owner-only edits; a folder share opens the documents inside with its permission', async () => {
    await as('anna')
    const f = (await t.client.post(`${B}/folders/`, { name: 'Quy định' })).json
    const d = await newDoc({ folder_id: f.id })
    await newDoc({ title: 'Ngoài' })
    expect((await t.client.get(`${B}/?folder_id=${f.id}`)).json.map((x: any) => x.title)).toEqual(['Quy trình'])
    let r = await t.client.post(`${B}/folders/${f.id}/share/`, { user_id: emp.binh, permission: 'edit' })
    expect(r.json.visibility).toBe('shared')
    await as('binh')
    expect(ids((await t.client.get(`${B}/folders/`)).json)).toEqual([f.id])
    expect((await t.client.put(`${B}/${d.id}/`, { content: '<p>sửa</p>' })).status).toBe(200)
    expect((await t.client.put(`${B}/folders/${f.id}/`, { name: 'x' })).status).toBe(403)
    // A sharee cannot put the owner's document into their own folder, nor their document into the owner's folder.
    const mine = (await t.client.post(`${B}/folders/`, { name: 'Của Bình' })).json
    expect((await t.client.put(`${B}/${d.id}/`, { folder_id: mine.id })).status).toBe(403)
    expect((await t.client.post(`${B}/`, { title: 'B', folder_id: f.id })).status).toBe(400)

    await as('anna')
    r = await t.client.delete(`${B}/folders/${f.id}/`)
    expect(r.status).toBe(200)
    expect((await t.client.get(`${B}/${d.id}/`)).json.folder_id).toBeNull()
  })

  it('categories: open ones are seen by all; restricted ones by creator, sharees, Team and CEO/HR; only creator or CEO/HR edits', async () => {
    await as('anna')
    const open = (await t.client.post(`${B}/categories/`, { name: 'Chung', icon: '📚', color: '#10b981' })).json
    const closed = (await t.client.post(`${B}/categories/`, { name: 'Riêng' })).json
    await t.client.post(`${B}/categories/${closed.id}/share/`, { user_id: emp.binh })
    await as('chi')
    expect(ids((await t.client.get(`${B}/categories/`)).json)).toEqual([open.id])
    expect((await t.client.put(`${B}/categories/${open.id}/`, { name: 'x' })).status).toBe(403)
    expect((await t.client.delete(`${B}/categories/${open.id}/`)).status).toBe(403)
    expect((await t.client.post(`${B}/`, { title: 'x', category_id: closed.id })).status).toBe(400)
    await as('binh')
    expect(ids((await t.client.get(`${B}/categories/`)).json)).toEqual([open.id, closed.id].sort())
    await as('hr')
    expect(ids((await t.client.get(`${B}/categories/`)).json)).toEqual([open.id, closed.id].sort())
    expect((await t.client.put(`${B}/categories/${open.id}/`, { name: 'Chung 2' })).json.name).toBe('Chung 2')
    await as('anna')
    await t.client.post(`${B}/categories/${closed.id}/share-team/`, { team_id: team.thai })
    await as('chi')
    expect(ids((await t.client.get(`${B}/categories/`)).json)).toEqual([open.id, closed.id].sort())
  })

  it('CEO and HR put a category on a document, on create and on edit, restricted ones included', async () => {
    await as('anna')
    const closed = (await t.client.post(`${B}/categories/`, { name: 'Riêng' })).json
    await t.client.post(`${B}/categories/${closed.id}/share/`, { user_id: emp.binh })
    for (const key of ['ceo', 'hr']) {
      await as(key)
      const made = await newDoc({ category_id: closed.id })
      expect(made.category_id).toBe(closed.id)
      const plain = await newDoc()
      const edited = await t.client.put(`${B}/${plain.id}/`, { category_id: closed.id })
      expect(edited.status).toBe(200)
      expect(edited.json.category_id).toBe(closed.id)
      expect((await t.client.post(`${B}/`, { title: 'x', category_id: emp.anna })).status).toBe(400)
    }
  })

  it('Google Sheet documents keep only docs.google.com links and their history', async () => {
    await as('anna')
    expect((await t.client.post(`${B}/`, { doc_type: 'gsheet', content: JSON.stringify({ url: 'https://evil.example/x' }) })).status).toBe(400)
    const d = await newDoc({ title: '', doc_type: 'gsheet', content: JSON.stringify({ url: SHEET, extra: '<script>' }) })
    expect(d.title).toBe('Google Sheet')
    expect(JSON.parse(d.content)).toEqual({ sheetId: 'abcDEF_123-x', url: SHEET, history: [] })
    const r = await t.client.put(`${B}/${d.id}/`, { doc_type: 'richtext' })
    expect(r.json).toMatchObject({ doc_type: 'richtext', content: '' })
  })

  it('archive, list filters and search', async () => {
    await as('anna')
    const a = await newDoc({ title: 'Nội quy 100%' })
    const b = await newDoc({ title: 'Khác' })
    await t.client.put(`${B}/${b.id}/`, { is_archived: true })
    expect(ids((await t.client.get(`${B}/?filter=mine`)).json)).toEqual([a.id])
    expect(ids((await t.client.get(`${B}/?filter=archived`)).json)).toEqual([b.id])
    expect(ids((await t.client.get(`${B}/?search=100%25`)).json)).toEqual([a.id])
    expect(ids((await t.client.get(`${B}/?search=quy`)).json)).toEqual([a.id])
    expect((await t.client.get(`${B}/`)).json[0]).toMatchObject({ preview: 'Nội dung' })
    expect((await t.client.get(`${B}/`)).json[0].content).toBeUndefined()
  })

  it('bulk acts on own documents only', async () => {
    await as('binh')
    const other = await newDoc()
    await as('anna')
    const a = await newDoc()
    const b = await newDoc()
    let r = await t.client.post(`${B}/bulk/`, { ids: [a.id, other.id], action: 'archive' })
    expect(r.json).toEqual({ ok: 1, failed: [expect.objectContaining({ id: other.id, reason: 'Không phải chủ sở hữu' })] })
    r = await t.client.post(`${B}/bulk/`, { ids: [b.id], action: 'share', value: { user_ids: [emp.chi], team_ids: [team.edu], permission: 'edit' } })
    expect(r.json.ok).toBe(1)
    await as('chi')
    expect((await t.client.get(`${B}/${b.id}/`)).json.share_permission).toBe('edit')
    await as('anna')
    expect((await t.client.post(`${B}/bulk/`, { ids: [b.id], action: 'share', value: { user_ids: [emp.left] } })).status).toBe(400)
    r = await t.client.post(`${B}/bulk/`, { ids: [a.id, b.id], action: 'delete' })
    expect(r.json.ok).toBe(2)
    await as('binh')
    expect((await t.client.get(`${B}/${other.id}/`)).status).toBe(200)
  })
})
