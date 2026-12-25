// Calendar (ADR-0145, copy of work.mrecom.vn routes/calendar.js): permissions, validation, attachments, reminders.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pgliteDb } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeTeam, makeUser } from '../platform/testing.js'
import { fmtVN, localStr, normalizeRange, runCalendarReminders } from './store.js'
import { occurrenceDates, parseRecurrence } from './recurrence.js'
import { register } from './urls.js'

const B = '/api/v1/calendar'
const SCHEMA = fileURLToPath(new URL('../../../../schema/', import.meta.url))
const sql = (f: string) => readFileSync(SCHEMA + f, 'utf8')
// erp.sql clears search_path (pg_dump); erp-work.sql uses unqualified names, so select public before it.
const testDb = () => pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), 'SET search_path = public; ' + sql('erp-work.sql'), sql('erp-calendar-repeat.sql'), sql('erp-docs.sql'), sql('erp-calendar-checkin.sql'), sql('erp-calendar-checkin.sql')]) // twice: running it again changes nothing

function multipart(files: { name: string; data: Buffer; type: string }[], field = 'files') {
  const boundary = 'BoUnDaRycalendartest'
  const parts: Buffer[] = []
  for (const f of files) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`))
    parts.push(f.data, Buffer.from('\r\n'))
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('calendar_domain', () => {
  let t: TestApp
  let media: string
  const uid: Record<string, number> = {}
  const emp: Record<string, string> = {}

  async function make(key: string, code: string, o: { rank?: string; groups?: string[]; status?: string; superuser?: boolean; team?: string; name?: string } = {}) {
    uid[key] = await makeUser(t.db, { username: key, groups: o.groups ?? ['People Staff'], superuser: o.superuser })
    emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, status: o.status, teamId: o.team ?? null, name: o.name ?? key })
  }
  const as = async (key: string) => { await t.client.login(uid[key]) }
  const notes = async (key: string) => (await t.db.query<{ title: string; body: string; target_uuid: string | null; kind: string; target_type: string }>(
    'SELECT title, body, target_uuid, kind, target_type FROM dashboard_domain_notification WHERE recipient_id = $1 ORDER BY created_at', [emp[key]])).rows
  const newEvent = async (body: Record<string, unknown> = {}) => {
    const r = await t.client.post(`${B}/events/`, { title: 'Họp tuần', start_at: '2026-12-10T09:00', end_at: '2026-12-10T10:00', ...body })
    expect(r.status).toBe(200)
    return r.json
  }

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'calendar-media-'))
    t = await erpTestApp([register], { db: await testDb(), config: { extra: { MRERP_MEDIA_ROOT: media } } })
    const team = await makeTeam(t.db, { code: 'EDU', name: 'Team EDU' })
    await make('ceo', 'CEO01', { rank: 'ceo', groups: ['People CEO'] })
    await make('hr', 'HR01', { groups: ['People HR'] })
    await make('anna', 'STF01', { team, name: 'Anna' })
    await make('binh', 'STF02', { team, name: 'Bình' })
    await make('chi', 'STF03', { name: 'Chi' })
    await make('left', 'STF04', { status: 'terminated' })
    await make('admin', 'MRE0', { superuser: true, name: 'Administrator' })
    uid.nobody = await makeUser(t.db, { username: 'nobody', groups: ['People Staff'] })
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  it('store helpers match work.mrecom', () => {
    expect(normalizeRange('2026-12-10', '2026-12-11', true)).toEqual({ start_at: '2026-12-10T00:00', end_at: '2026-12-11T23:59' })
    expect(normalizeRange('2026-12-10T10:00', '2026-12-10T09:00', false)).toEqual({ error: 'Thời gian kết thúc phải sau thời gian bắt đầu' })
    expect(normalizeRange('x', '', false)).toEqual({ error: 'Thời gian không hợp lệ' })
    expect(normalizeRange('2026-12-10', '2026-12-09', true)).toEqual({ error: 'Ngày kết thúc phải sau ngày bắt đầu' })
    expect(normalizeRange('2026-12-10T09:00', undefined, false)).toEqual({ start_at: '2026-12-10T09:00', end_at: '2026-12-10T09:00' })
    expect(fmtVN('2026-10-12T14:00', false)).toBe('12/10/2026 14:00')
    expect(fmtVN('2026-10-12T00:00', true)).toBe('12/10/2026')
    expect(localStr(new Date('2026-12-07T17:30:00Z'))).toBe('2026-12-08T00:30')
  })

  it('creator makes an event, invitee is notified and sees it; outsider cannot list, see, edit or delete', async () => {
    await as('anna')
    const ev = await newEvent({ attendee_ids: [emp.binh, emp.anna, emp.admin, emp.left, 'not-a-uuid'], location: ' Phòng 1 ', meeting_link: 'meet.google.com/abc' })
    expect(Object.keys(ev)).toEqual(['id', 'title', 'description', 'type_id', 'type_name', 'type_color', 'type_kind', 'start_at', 'end_at', 'all_day', 'location',
      'meeting_link', 'reminder_minutes', 'created_by', 'creator_name', 'creator_avatar', 'attendees', 'attachments', 'attachment_count', 'is_owner',
      'can_edit', 'my_status', 'recurrence'])
    expect(ev).toMatchObject({ created_by: emp.anna, creator_name: 'Anna', is_owner: 1, can_edit: 1, my_status: 'accepted', all_day: 0,
      reminder_minutes: 15, location: 'Phòng 1', meeting_link: 'https://meet.google.com/abc' })
    // Creator, superuser account and terminated employee are never attendees.
    expect(ev.attendees).toEqual([{ user_id: emp.binh, status: 'pending', full_name: 'Bình', avatar: null }])
    expect(await notes('binh')).toEqual([{ title: 'Anna mời bạn tham dự: Họp tuần', body: '10/12/2026 09:00', target_uuid: ev.id, kind: 'calendar', target_type: 'calendar' }])

    await as('binh')
    let list = await t.client.get(`${B}/events/?from=2026-12-01&to=2026-12-31`)
    expect(list.json.map((e: any) => e.id)).toEqual([ev.id])
    expect(list.json[0]).toMatchObject({ is_owner: 0, can_edit: 0, my_status: 'pending', attachments: [], attachment_count: 0 })
    expect((await t.client.get(`${B}/events/${ev.id}/`)).status).toBe(200)

    await as('chi')
    list = await t.client.get(`${B}/events/?from=2026-12-01&to=2026-12-31`)
    expect(list.json).toEqual([])
    const seen = await t.client.get(`${B}/events/${ev.id}/`)
    expect(seen.status).toBe(403)
    expect(seen.json.detail).toBe('Bạn không có quyền xem sự kiện này')
    expect((await t.client.put(`${B}/events/${ev.id}/`, { title: 'X' })).json.detail).toBe('Chỉ người tạo mới sửa được sự kiện')
    expect((await t.client.delete(`${B}/events/${ev.id}/`)).json.detail).toBe('Chỉ người tạo mới xoá được sự kiện')
    expect((await t.client.post(`${B}/events/${ev.id}/respond/`, { status: 'accepted' })).json.detail).toBe('Bạn không nằm trong danh sách mời')

    // Invitee cannot edit either.
    await as('binh')
    expect((await t.client.put(`${B}/events/${ev.id}/`, { title: 'X' })).status).toBe(403)
    // Out of range list.
    expect((await t.client.get(`${B}/events/?from=2027-01-01&to=2027-01-31`)).json).toEqual([])
    expect((await t.client.get(`${B}/events/${randomUUID()}/`)).json.detail).toBe('Không tìm thấy sự kiện')
  })

  it('field validation', async () => {
    await as('anna')
    const bad = async (body: Record<string, unknown>, detail: string) => {
      const r = await t.client.post(`${B}/events/`, body)
      expect(r.status).toBe(400)
      expect(r.json.detail).toBe(detail)
    }
    await bad({ start_at: '2026-12-10T09:00' }, 'Nhập tiêu đề sự kiện')
    await bad({ title: '   ', start_at: '2026-12-10T09:00' }, 'Nhập tiêu đề sự kiện')
    await bad({ title: 'A', start_at: '10/12/2026' }, 'Thời gian không hợp lệ')
    await bad({ title: 'A', start_at: '2026-12-10T09:00', end_at: '2026-12-10T08:00' }, 'Thời gian kết thúc phải sau thời gian bắt đầu')
    await bad({ title: 'A', all_day: true, start_at: 'x' }, 'Ngày không hợp lệ')
    expect((await t.client.get(`${B}/events/?from=2026-12-01`)).json.detail).toBe('Thiếu from/to (YYYY-MM-DD)')

    const ev = await newEvent({
      all_day: true, start_at: '2026-12-10T15:00', end_at: '2026-12-11', type_id: randomUUID(), reminder_minutes: -5,
      meeting_link: 'javascript:alert(1)', title: 'x'.repeat(250),
      attachments_add: [{ kind: 'link', url: 'example.com/a' }, { kind: 'link', url: 'data:text/html,x' }, { kind: 'doc', document_id: 'zzz' }],
    })
    expect(ev).toMatchObject({ start_at: '2026-12-10T00:00', end_at: '2026-12-11T23:59', all_day: 1, type_id: null, reminder_minutes: 0, meeting_link: null })
    expect(ev.title).toHaveLength(200)
    expect(ev.attachments).toEqual([{ id: ev.attachments[0].id, kind: 'link', title: 'https://example.com/a', url: 'https://example.com/a', mime_type: null, size: null, document_id: null }])
    const types = (await t.client.get(`${B}/types/`)).json
    const updated = await t.client.put(`${B}/events/${ev.id}/`, { type_id: types[0].id, removed_attachment_ids: [ev.attachments[0].id] })
    expect(updated.json).toMatchObject({ type_id: types[0].id, type_name: 'Họp', type_color: '#2563EB', attachments: [] })
  })

  it('terminated employee, account without employee and anonymous get 403', async () => {
    for (const key of ['left', 'nobody']) {
      await as(key)
      for (const url of [`${B}/types/`, `${B}/people/`, `${B}/events/?from=2026-12-01&to=2026-12-31`]) {
        expect((await t.client.get(url)).status).toBe(403)
      }
      expect((await t.client.post(`${B}/events/`, { title: 'A', start_at: '2026-12-10T09:00' })).status).toBe(403)
    }
    t.client.logout()
    expect((await t.client.get(`${B}/types/`)).status).toBe(403)
  })

  it('people lists active employees only, never the superuser account', async () => {
    await as('anna')
    const r = await t.client.get(`${B}/people/`)
    const names = r.json.map((p: any) => p.full_name)
    expect(names).not.toContain('Administrator')
    expect(names).not.toContain('left')
    expect(names.sort()).toEqual(['Anna', 'Bình', 'Chi', 'ceo', 'hr'].sort())
    expect(r.json.find((p: any) => p.full_name === 'Anna')).toEqual({ id: emp.anna, full_name: 'Anna', avatar: null, position: null, department_name: 'Team EDU' })
    const q = await t.client.get(`${B}/people/?q=team%20edu`)
    expect(q.json.map((p: any) => p.full_name).sort()).toEqual(['Anna', 'Bình'])
  })

  it('HR and CEO can see, edit and delete events of others; changes notify attendees', async () => {
    await as('anna')
    const ev = await newEvent({ attendee_ids: [emp.binh] })
    for (const key of ['hr', 'ceo']) {
      await as(key)
      const seen = await t.client.get(`${B}/events/${ev.id}/`)
      expect(seen.status).toBe(200)
      expect(seen.json).toMatchObject({ can_edit: 1, is_owner: 0, my_status: null })
      // Admins still list only their own/invited events (work.mrecom).
      expect((await t.client.get(`${B}/events/?from=2026-12-01&to=2026-12-31`)).json).toEqual([])
    }
    await as('hr')
    const r = await t.client.put(`${B}/events/${ev.id}/`, { start_at: '2026-12-11T09:00', end_at: '2026-12-11T10:00', attendee_ids: [emp.binh, emp.chi] })
    expect(r.status).toBe(200)
    expect(r.json.created_by).toBe(emp.anna)
    expect(r.json.attendees.map((a: any) => a.user_id)).toEqual([emp.binh, emp.chi])
    expect((await notes('binh')).map(n => n.title)).toEqual(['Anna mời bạn tham dự: Họp tuần', 'hr đã đổi lịch: Họp tuần'])
    expect((await notes('binh'))[1].body).toBe('Thời gian mới: 11/12/2026 09:00')
    expect((await notes('chi')).map(n => n.title)).toEqual(['hr mời bạn tham dự: Họp tuần'])

    await as('ceo')
    await t.client.put(`${B}/events/${ev.id}/`, { attendee_ids: [emp.chi] })
    expect((await notes('binh')).at(-1)).toMatchObject({ title: 'ceo đã gỡ bạn khỏi sự kiện: Họp tuần', target_uuid: null })
    const del = await t.client.delete(`${B}/events/${ev.id}/`)
    expect(del.json).toEqual({ ok: true })
    expect((await notes('chi')).at(-1)).toMatchObject({ title: 'ceo đã huỷ sự kiện: Họp tuần', body: '11/12/2026 09:00' })
    expect((await t.db.query('SELECT 1 FROM calendar_domain_event')).rows).toHaveLength(0)
  })

  it('attendee responds; creator is notified except for pending', async () => {
    await as('anna')
    const ev = await newEvent({ attendee_ids: [emp.binh] })
    await as('binh')
    expect((await t.client.post(`${B}/events/${ev.id}/respond/`, { status: 'maybe' })).json.detail).toBe('Trạng thái không hợp lệ')
    let r = await t.client.post(`${B}/events/${ev.id}/respond/`, { status: 'accepted' })
    expect(r.json.my_status).toBe('accepted')
    // Repeating the same answer returns 200 without sending another notification.
    r = await t.client.post(`${B}/events/${ev.id}/respond/`, { status: 'accepted' })
    expect(r.status).toBe(200)
    expect(r.json.my_status).toBe('accepted')
    r = await t.client.post(`${B}/events/${ev.id}/respond/`, { status: 'declined' })
    expect(r.json.attendees[0].status).toBe('declined')
    await t.client.post(`${B}/events/${ev.id}/respond/`, { status: 'pending' })
    expect((await notes('anna')).map(n => n.title)).toEqual(['Bình sẽ tham dự: Họp tuần', 'Bình từ chối tham dự: Họp tuần'])
    // Creator is not an attendee.
    await as('anna')
    expect((await t.client.post(`${B}/events/${ev.id}/respond/`, { status: 'accepted' })).status).toBe(403)
  })

  it('event types are managed by admin only', async () => {
    await as('anna')
    const types = (await t.client.get(`${B}/types/`)).json
    expect(types.map((x: any) => x.name)).toEqual(['Họp', 'Phỏng vấn', 'Đào tạo', 'Check-in', 'Deadline', 'Sự kiện', 'Khác'])
    expect((await t.client.post(`${B}/types/`, { name: 'Mới' })).json.detail).toBe('Không có quyền thêm loại lịch')
    expect((await t.client.put(`${B}/types/${types[0].id}/`, { name: 'Mới' })).json.detail).toBe('Không có quyền sửa loại lịch')
    expect((await t.client.delete(`${B}/types/${types[0].id}/`)).json.detail).toBe('Không có quyền xoá loại lịch')

    for (const key of ['hr', 'ceo', 'admin']) {
      await as(key)
      const r = await t.client.post(`${B}/types/`, { name: ` Loại ${key} `, color: 'red' })
      expect(r.status).toBe(200)
      expect(r.json).toMatchObject({ name: `Loại ${key}`, color: '#0F766E' })
    }
    await as('hr')
    expect((await t.client.post(`${B}/types/`, { name: ' ' })).json.detail).toBe('Nhập tên loại lịch')
    const created = (await t.client.get(`${B}/types/`)).json.at(-1)
    expect(created.sort_order).toBe(9)
    expect((await t.client.put(`${B}/types/${created.id}/`, { name: '' })).json.detail).toBe('Tên loại lịch không được trống')
    expect((await t.client.put(`${B}/types/${randomUUID()}/`, { name: 'x' })).json.detail).toBe('Không tìm thấy')
    const upd = await t.client.put(`${B}/types/${created.id}/`, { color: '#112233' })
    expect(upd.json).toMatchObject({ name: created.name, color: '#112233' })
    const ev = await newEvent({ type_id: types[0].id })
    const del = await t.client.delete(`${B}/types/${types[0].id}/`)
    expect(del.json).toEqual({ ok: true, affected_events: 1 })
    expect((await t.client.get(`${B}/events/${ev.id}/`)).json.type_id).toBeNull()
  })

  it('a check-in always repeats by day, week or month; its type cannot be deleted', async () => {
    await as('anna')
    const types = (await t.client.get(`${B}/types/`)).json, checkin = types.find((x: any) => x.kind === 'checkin')
    expect(types.filter((x: any) => x.kind).map((x: any) => x.name)).toEqual(['Check-in'])
    const MUST = 'Check-in phải lặp lại theo ngày, tuần hoặc tháng'
    const base = { title: 'Check-in', start_at: '2026-12-10T09:00', end_at: '2026-12-10T10:00', type_id: checkin.id }
    for (const recurrence of [undefined, null, { freq: 'days', days: [1, 3] }]) {
      const r = await t.client.post(`${B}/events/`, { ...base, recurrence })
      expect(r.status).toBe(400); expect(r.json.detail).toBe(MUST)
    }
    for (const freq of ['daily', 'weekly', 'monthly']) expect(await newEvent({ type_id: checkin.id, recurrence: { freq } })).toMatchObject({ type_kind: 'checkin', recurrence: { freq } })
    const ev = await newEvent({ type_id: checkin.id, recurrence: { freq: 'weekly' } })
    expect((await t.client.put(`${B}/events/${ev.id}/`, { recurrence: null })).json.detail).toBe(MUST)
    expect((await t.client.put(`${B}/events/${ev.id}/`, { title: 'Đổi tên' })).status).toBe(200)
    expect((await t.client.put(`${B}/events/${ev.id}/`, { type_id: null, recurrence: null })).json).toMatchObject({ type_kind: null, recurrence: null })
    const plain = await newEvent()
    expect((await t.client.put(`${B}/events/${plain.id}/`, { type_id: checkin.id })).json.detail).toBe(MUST)
    await as('hr')
    expect((await t.client.delete(`${B}/types/${checkin.id}/`)).json.detail).toBe('Loại Check-in đi cùng Báo cáo, không xoá được')
    expect((await t.client.put(`${B}/types/${checkin.id}/`, { color: '#112233' })).json).toMatchObject({ color: '#112233', kind: 'checkin' })
  })

  it('files: creator or admin uploads, attendees download, outsiders cannot; delete removes the file', async () => {
    await as('anna')
    const ev = await newEvent({ attendee_ids: [emp.binh] })
    const m = multipart([{ name: 'bien-ban.txt', data: Buffer.from('noi dung'), type: 'text/plain' }, { name: 'a.bin', data: Buffer.from([1, 2, 3]), type: 'application/x-foo' }])
    const up = await t.client.post(`${B}/events/${ev.id}/attachments/`, m.body, m.headers)
    expect(up.status).toBe(200)
    expect(up.json.attachment_count).toBe(2)
    const file = up.json.attachments[0]
    expect(file).toMatchObject({ kind: 'file', title: 'bien-ban.txt', mime_type: 'text/plain', size: 8, url: `${B}/attachments/${file.id}/download/` })

    await as('binh')
    expect((await t.client.post(`${B}/events/${ev.id}/attachments/`, m.body, m.headers)).json.detail).toBe('Chỉ người tạo mới đính kèm được')
    const dl = await t.client.get(file.url)
    expect(dl.status).toBe(200)
    expect(dl.text).toBe('noi dung')
    expect(dl.headers['content-disposition']).toContain('attachment')
    await as('chi')
    expect((await t.client.get(file.url)).status).toBe(403)
    await as('hr')
    expect((await t.client.get(file.url)).status).toBe(200)
    const eleven = multipart(Array.from({ length: 11 }, (_, i) => ({ name: `f${i}.txt`, data: Buffer.from('x'), type: 'text/plain' })))
    expect((await t.client.post(`${B}/events/${ev.id}/attachments/`, eleven.body, eleven.headers)).status).toBe(400)

    await as('anna')
    await t.client.put(`${B}/events/${ev.id}/`, { removed_attachment_ids: [file.id] })
    expect((await t.client.get(file.url)).status).toBe(404)
  })

  it('doc attachments only for documents the actor can view (Tài liệu, ADR-0152)', async () => {
    const doc = async (title: string, visibility: string, owner: string) => {
      const id = randomUUID()
      await t.db.query(`INSERT INTO docs_domain_document (uuid, title, content, doc_type, visibility, is_archived, owner_id)
        VALUES ($1, $2, '', 'richtext', $3, false, $4)`, [id, title, visibility, owner])
      return id
    }
    const pub = await doc('Quy trình', 'public', emp.hr)
    const secret = await doc('Lương', 'private', emp.hr)
    await as('anna')
    const ev = await newEvent({ attachments_add: [{ kind: 'doc', document_id: pub }, { kind: 'doc', document_id: secret }] })
    expect(ev.attachments.map((a: any) => [a.kind, a.title, a.document_id])).toEqual([['doc', 'Quy trình', pub]])
    expect(ev.attachments[0].url).toBe(`/?workspace=documents&doc=${pub}`)
  })

  it('reminder pass sends once to creator and non-declined attendees', async () => {
    await as('anna')
    const ev = await newEvent({ attendee_ids: [emp.binh, emp.chi], reminder_minutes: 30 })
    await as('chi')
    await t.client.post(`${B}/events/${ev.id}/respond/`, { status: 'declined' })
    const before = new Date('2026-12-10T01:20:00Z') // 08:20 VN, 40 min before
    expect(await t.run(() => runCalendarReminders(before))).toBe(0)
    const due = new Date('2026-12-10T01:35:00Z') // 08:35 VN
    expect(await t.run(() => runCalendarReminders(due))).toBe(1)
    expect(await t.run(() => runCalendarReminders(due))).toBe(0)
    expect((await notes('anna')).filter(n => n.title.startsWith('Sắp')).map(n => [n.title, n.body]))
      .toEqual([['Sắp diễn ra (còn 25 phút): Họp tuần', '10/12/2026 09:00']])
    expect((await notes('binh')).filter(n => n.title.startsWith('Sắp'))).toHaveLength(1)
    expect((await notes('chi')).filter(n => n.title.startsWith('Sắp'))).toHaveLength(0)
    // Rescheduling resets the reminder.
    await as('anna')
    await t.client.put(`${B}/events/${ev.id}/`, { start_at: '2026-12-10T10:00', end_at: '2026-12-10T11:00' })
    expect(await t.run(() => runCalendarReminders(new Date('2026-12-10T02:59:30Z')))).toBe(1)
    expect((await notes('anna')).at(-1)!.title).toBe('Sắp diễn ra (ngay bây giờ): Họp tuần')
  })

  it('repeat rules like Google Calendar', () => {
    expect(occurrenceDates('2026-12-10', { freq: 'daily' }, '2026-12-12', '2026-12-14')).toEqual(['2026-12-12', '2026-12-13', '2026-12-14'])
    expect(occurrenceDates('2026-12-10', { freq: 'weekly' }, '2026-12-01', '2026-12-31')).toEqual(['2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31'])
    expect(occurrenceDates('2027-01-31', { freq: 'monthly' }, '2027-01-01', '2027-05-31')).toEqual(['2027-01-31', '2027-03-31', '2027-05-31'])
    expect(occurrenceDates('2026-12-14', { freq: 'days', days: [2, 4] }, '2026-12-14', '2026-12-20')).toEqual(['2026-12-15', '2026-12-17'])
    expect(occurrenceDates('2026-12-10', { freq: 'daily', until: '2026-12-11' }, '2026-12-01', '2026-12-31')).toEqual(['2026-12-10', '2026-12-11'])
    expect(parseRecurrence({ freq: 'days', days: [] }, '2026-12-10')).toEqual({ error: 'Chọn ít nhất một thứ để lặp' })
    expect(parseRecurrence({ freq: 'daily', until: '2026-12-01' }, '2026-12-10')).toEqual({ error: 'Ngày kết thúc lặp phải sau ngày bắt đầu' })
    expect(parseRecurrence({ freq: 'yearly' }, '2026-12-10')).toEqual({ error: 'Kiểu lặp lại không hợp lệ' })
    expect(parseRecurrence({ freq: 'days', days: [4, 2, 2, 9] }, '2026-12-10')).toEqual({ freq: 'days', days: [2, 4], until: null })
    expect(parseRecurrence(null, '2026-12-10')).toBeNull()
  })

  it('a repeating event is listed on every repeat for its creator and attendees, not for outsiders; edit applies to the series', async () => {
    await as('anna')
    const ev = await newEvent({ attendee_ids: [emp.binh], recurrence: { freq: 'weekly' } })
    expect(ev.recurrence).toEqual({ freq: 'weekly', until: null })
    const jan = await t.client.get(`${B}/events/?from=2027-01-01&to=2027-01-31`)
    expect(jan.json.map((e: { start_at: string; id: string }) => [e.start_at, e.id === ev.id])).toEqual(
      [['2027-01-07T09:00', true], ['2027-01-14T09:00', true], ['2027-01-21T09:00', true], ['2027-01-28T09:00', true]])
    await as('binh')
    expect((await t.client.get(`${B}/events/?from=2027-01-01&to=2027-01-31`)).json).toHaveLength(4)
    await as('chi')
    expect((await t.client.get(`${B}/events/?from=2027-01-01&to=2027-01-31`)).json).toHaveLength(0)
    await as('anna')
    expect((await t.client.post(`${B}/events/`, { title: 'x', start_at: '2026-12-10T09:00', end_at: '2026-12-10T10:00', recurrence: { freq: 'days', days: [] } })).json.detail)
      .toBe('Chọn ít nhất một thứ để lặp')
    const upd = await t.client.put(`${B}/events/${ev.id}/`, { recurrence: { freq: 'weekly', until: '2027-01-14' } })
    expect(upd.status).toBe(200)
    expect((await t.client.get(`${B}/events/?from=2027-01-01&to=2027-01-31`)).json).toHaveLength(2)
    await t.client.put(`${B}/events/${ev.id}/`, { recurrence: null })
    expect((await t.client.get(`${B}/events/?from=2027-01-01&to=2027-01-31`)).json).toHaveLength(0)
    expect((await t.client.get(`${B}/events/?from=2026-12-01&to=2026-12-31`)).json).toHaveLength(1)
  })

  it('reminders go out for each repeat once', async () => {
    await as('anna')
    await newEvent({ attendee_ids: [emp.binh], reminder_minutes: 30, recurrence: { freq: 'daily' } })
    expect(await t.run(() => runCalendarReminders(new Date('2026-12-10T01:35:00Z')))).toBe(1) // 08:35 VN, first day
    expect(await t.run(() => runCalendarReminders(new Date('2026-12-10T01:40:00Z')))).toBe(0)
    expect(await t.run(() => runCalendarReminders(new Date('2026-12-11T01:20:00Z')))).toBe(0) // 08:20, too early
    expect(await t.run(() => runCalendarReminders(new Date('2026-12-11T01:35:00Z')))).toBe(1) // next day
    expect((await notes('binh')).filter(n => n.title.startsWith('Sắp')).map(n => n.body)).toEqual(['10/12/2026 09:00', '11/12/2026 09:00'])
  })
})
