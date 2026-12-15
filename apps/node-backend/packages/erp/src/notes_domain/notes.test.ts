// "Ghi chú" (ADR-0146, copy of work.mrecom.vn): owner-only notes and folders, sharing view/edit, folder shares, cleaning.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import { pgliteDb } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeUser } from '../platform/testing.js'
import { register } from './urls.js'

const B = '/api/v1/notes'
const SCHEMA = fileURLToPath(new URL('../../../../schema/', import.meta.url))
const sql = (f: string) => readFileSync(SCHEMA + f, 'utf8')
const testDb = () => pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), 'SET search_path = public; ' + sql('erp-work.sql'), sql('erp-notes.sql')])

describe('notes_domain', () => {
  let t: TestApp
  const uid: Record<string, number> = {}
  const emp: Record<string, string> = {}

  async function make(key: string, code: string, o: { rank?: string; groups?: string[]; status?: string; superuser?: boolean; name?: string } = {}) {
    uid[key] = await makeUser(t.db, { username: key, groups: o.groups ?? ['People Staff'], superuser: o.superuser })
    emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, status: o.status, name: o.name ?? key })
  }
  const as = async (key: string) => { await t.client.login(uid[key]) }
  const inbox = async (key: string) => (await t.db.query<{ title: string; body: string; target_type: string }>(
    'SELECT title, body, target_type FROM dashboard_domain_notification WHERE recipient_id = $1 ORDER BY created_at', [emp[key]])).rows
  const newNote = async (body: Record<string, unknown> = {}) => {
    const r = await t.client.post(`${B}/`, { title: 'Kế hoạch', content: '<p>Nội dung</p>', ...body })
    expect(r.status).toBe(200)
    return r.json
  }

  beforeEach(async () => {
    t = await erpTestApp([register], { db: await testDb() })
    await make('ceo', 'CEO01', { rank: 'ceo', groups: ['People CEO'] })
    await make('hr', 'HR01', { groups: ['People HR'] })
    await make('anna', 'STF01', { name: 'Anna' })
    await make('binh', 'STF02', { name: 'Bình' })
    await make('chi', 'STF03', { name: 'Chi' })
    await make('left', 'STF04', { status: 'terminated' })
    await make('admin', 'MRE0', { superuser: true, name: 'Administrator' })
    uid.nobody = await makeUser(t.db, { username: 'nobody', groups: ['People Staff'] })
  })

  it('only active employees may use it; people list has no Administrator or leavers', async () => {
    for (const key of ['left', 'nobody']) {
      await as(key)
      expect((await t.client.get(`${B}/`)).status).toBe(403)
      expect((await t.client.post(`${B}/`, { title: 'x' })).status).toBe(403)
      expect((await t.client.get(`${B}/folders/`)).status).toBe(403)
    }
    await as('anna')
    const people = (await t.client.get(`${B}/people/`)).json as { id: string; full_name: string }[]
    const ids = people.map(p => p.id)
    expect(ids).toContain(emp.binh)
    expect(ids).not.toContain(emp.admin)
    expect(ids).not.toContain(emp.left)
  })

  it('notes are private to the owner, even for CEO and HR', async () => {
    await as('anna')
    const n = await newNote()
    expect(n.is_owner).toBe(1)
    expect((await t.client.get(`${B}/`)).json).toHaveLength(1)
    for (const key of ['ceo', 'hr', 'binh']) {
      await as(key)
      expect((await t.client.get(`${B}/`)).json).toHaveLength(0)
      expect((await t.client.get(`${B}/${n.id}/`)).status).toBe(403)
      expect((await t.client.put(`${B}/${n.id}/`, { title: 'hack' })).status).toBe(403)
      expect((await t.client.delete(`${B}/${n.id}/`)).status).toBe(404)
      expect((await t.client.post(`${B}/${n.id}/share/`, { user_id: emp[key] })).status).toBe(403)
    }
  })

  it('pinned first, archive filter, update fields', async () => {
    await as('anna')
    const a = await newNote({ title: 'A' })
    const b = await newNote({ title: 'B', is_pinned: 1 })
    expect(((await t.client.get(`${B}/`)).json as { id: string }[]).map(x => x.id)).toEqual([b.id, a.id])
    const u = await t.client.put(`${B}/${a.id}/`, { is_archived: 1, color: '#fef9c3' })
    expect(u.status).toBe(200)
    expect(u.json.color).toBe('#fef9c3')
    expect(((await t.client.get(`${B}/`)).json as unknown[])).toHaveLength(1)
    expect(((await t.client.get(`${B}/?archived=1`)).json as { id: string }[]).map(x => x.id)).toEqual([a.id])
    expect((await t.client.put(`${B}/${a.id}/`, { color: 'red' })).status).toBe(400)
  })

  it('sharing: view can read only, edit can save; owner-only share/unshare/delete; notifies', async () => {
    await as('anna')
    const n = await newNote()
    expect((await t.client.post(`${B}/${n.id}/share/`, { user_id: emp.binh })).status).toBe(200)
    expect((await t.client.post(`${B}/${n.id}/share/`, { user_id: emp.chi, permission: 'edit' })).json.shares).toHaveLength(2)
    expect((await t.client.post(`${B}/${n.id}/share/`, { user_id: emp.anna })).status).toBe(400)
    expect((await t.client.post(`${B}/${n.id}/share/`, { user_id: emp.left })).status).toBe(400)
    expect((await t.client.post(`${B}/${n.id}/share/`, { user_id: emp.admin })).status).toBe(400)
    expect((await t.client.post(`${B}/${n.id}/share/`, { user_id: emp.binh, permission: 'owner' })).status).toBe(400)
    expect((await inbox('binh'))[0]).toMatchObject({ title: '📝 Ghi chú được chia sẻ', body: 'Anna đã chia sẻ ghi chú "Kế hoạch" với bạn', target_type: 'note' })

    await as('binh')
    const shared = (await t.client.get(`${B}/?filter=shared&archived=0`)).json as { id: string; my_permission: string }[]
    expect(shared.map(x => [x.id, x.my_permission])).toEqual([[n.id, 'view']])
    const got = await t.client.get(`${B}/${n.id}/`)
    expect(got.status).toBe(200)
    expect(got.json.is_owner).toBe(0)
    expect((await t.client.put(`${B}/${n.id}/`, { title: 'x' })).status).toBe(403)
    expect((await t.client.post(`${B}/${n.id}/share/`, { user_id: emp.ceo })).status).toBe(403)
    expect((await t.client.delete(`${B}/${n.id}/share/${emp.chi}/`)).status).toBe(403)
    expect((await t.client.delete(`${B}/${n.id}/`)).status).toBe(404)

    await as('chi')
    const ed = await t.client.put(`${B}/${n.id}/`, { title: 'Chi sửa', content: '<p>ok</p>' })
    expect(ed.status).toBe(200)
    expect(ed.json.title).toBe('Chi sửa')

    await as('anna')
    expect((await t.client.delete(`${B}/${n.id}/share/${emp.binh}/`)).json.shares).toHaveLength(1)
    await as('binh')
    expect((await t.client.get(`${B}/${n.id}/`)).status).toBe(403)
  })

  it('an employee who leaves loses access to notes shared with them', async () => {
    await as('anna')
    const n = await newNote()
    await t.client.post(`${B}/${n.id}/share/`, { user_id: emp.binh, permission: 'edit' })
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1`, [emp.binh])
    await as('binh')
    expect((await t.client.get(`${B}/${n.id}/`)).status).toBe(403)
    expect((await t.client.put(`${B}/${n.id}/`, { title: 'x' })).status).toBe(403)
  })

  it('folders: owner-only edit/delete/share; shared folder exposes its notes with the folder permission', async () => {
    await as('anna')
    expect((await t.client.post(`${B}/folders/`, { name: '  ' })).status).toBe(400)
    const f = (await t.client.post(`${B}/folders/`, { name: 'Dự án', category: 'work' })).json
    expect(f).toMatchObject({ name: 'Dự án', icon: '📁', color: '#6366f1', category: 'work', is_owner: 1 })
    const n = await newNote({ folder_id: f.id })
    expect(((await t.client.get(`${B}/?folder_id=${f.id}`)).json as unknown[])).toHaveLength(1)
    expect((await t.client.post(`${B}/folders/${f.id}/share/`, { user_id: emp.binh })).status).toBe(200)
    expect((await inbox('binh'))[0]).toMatchObject({ title: '📁 Thư mục ghi chú được chia sẻ', body: 'Anna đã chia sẻ thư mục "Dự án" với bạn', target_type: 'note_folder' })

    await as('binh')
    const folders = (await t.client.get(`${B}/folders/`)).json as { id: string; is_owner: number; my_permission: string }[]
    expect(folders.map(x => [x.id, x.is_owner, x.my_permission])).toEqual([[f.id, 0, 'view']])
    expect(((await t.client.get(`${B}/?filter=shared`)).json as { id: string }[]).map(x => x.id)).toEqual([n.id])
    expect((await t.client.get(`${B}/${n.id}/`)).status).toBe(200)
    expect((await t.client.put(`${B}/${n.id}/`, { title: 'x' })).status).toBe(403)
    expect((await t.client.put(`${B}/folders/${f.id}/`, { name: 'x' })).status).toBe(404)
    expect((await t.client.delete(`${B}/folders/${f.id}/`)).status).toBe(404)
    expect((await t.client.post(`${B}/folders/${f.id}/share/`, { user_id: emp.chi })).status).toBe(403)

    await as('chi')
    expect((await t.client.get(`${B}/${n.id}/`)).status).toBe(403)

    await as('anna')
    await t.client.post(`${B}/folders/${f.id}/share/`, { user_id: emp.binh, permission: 'edit' })
    await as('binh')
    expect((await t.client.put(`${B}/${n.id}/`, { title: 'Bình sửa' })).status).toBe(200)

    await as('anna')
    expect((await t.client.delete(`${B}/folders/${f.id}/`)).status).toBe(200)
    expect((await t.client.get(`${B}/${n.id}/`)).json.folder_id).toBeNull()
    await as('binh')
    expect((await t.client.get(`${B}/${n.id}/`)).status).toBe(403)
  })

  it("a note cannot be moved into someone else's folder", async () => {
    await as('binh')
    const bf = (await t.client.post(`${B}/folders/`, { name: 'Của Bình' })).json
    await as('anna')
    const n = await newNote()
    await t.client.post(`${B}/${n.id}/share/`, { user_id: emp.binh, permission: 'edit' })
    expect((await t.client.post(`${B}/`, { title: 'x', folder_id: bf.id })).status).toBe(400)
    await as('binh')
    expect((await t.client.put(`${B}/${n.id}/`, { folder_id: bf.id })).status).toBe(400)
    expect((await t.client.put(`${B}/${n.id}/`, { folder_id: null })).status).toBe(200)
  })

  it('note HTML is cleaned of scripts and handlers', async () => {
    await as('anna')
    const n = await newNote({ content: '<p onclick="x()">Hi</p><script>alert(1)</script><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">l</a>' })
    expect(n.content).not.toMatch(/script|onclick|onerror|javascript:/i)
    expect(n.content).toContain('<p>Hi</p>')
  })
})
