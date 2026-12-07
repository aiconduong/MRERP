// Port of leave_domain/test_hr_month.py, HRMonthAPITests (HR month template through preview/save_mapping/commit and
// the actual-attendance read model). HRMonthTests (parser) are in test_hr_month.test.ts.
import { beforeEach, describe, expect, it } from 'vitest'
import { ApiError, authUser, userById } from '@mrerp/core'
import { type Batch, commit_batch, preview_payload } from './actual_attendance.js'
import { type Seeded, count, monthly_file, postMultipart, rows, seeded } from './test_support_b.js'

describe('HRMonthAPITests', () => {
  let s: Seeded
  beforeEach(async () => { s = await seeded() })

  const upload = async () => {
    await s.as(s.users.hr)
    const response = await postMultipart(s.t, '/api/v1/leave/attendance-imports/preview/', {
      file: { filename: 'synthetic.xlsx', content: await monthly_file() }, month: '2026-09',
    })
    expect(response.status).toBe(201)
    return response.json
  }
  const stored = async (uuid: string): Promise<Batch> => (await rows(s.t, 'SELECT * FROM leave_domain_attendanceimport WHERE uuid = $1', [uuid]))[0]
  const saveSource = (b: Batch) => s.t.db.query('UPDATE leave_domain_attendanceimport SET source = $2 WHERE uuid = $1', [b.uuid, JSON.stringify(b.source)])
  const setEmployee = (uuid: string, sets: Record<string, unknown>) => s.t.db.query(
    `UPDATE people_domain_employee SET ${Object.keys(sets).map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE uuid = $1`, [uuid, ...Object.values(sets)])
  const addMapping = async (source_code: string, employee: string) => (await s.t.db.query<any>(
    'INSERT INTO leave_domain_attendanceemployeemapping (created_at, updated_at, source_code, employee_id) VALUES (now(), now(), $1, $2) RETURNING id', [source_code, employee])).rows[0].id
  const hrUser = async () => authUser(s.t.db, (await userById(s.t.db, s.users.hr))!)
  const get = (url: string) => s.t.client.get(url)
  const post = (url: string, body: unknown) => s.t.client.post(url, body)

  it('test_mre_preview_matches_existing_draft_without_writing_attendance', async () => {
    const batch = await upload()
    const b = await stored(batch.uuid)
    const employee = s.employees.staff
    await setEmployee(employee, { employee_code: 'MRE067', display_name: 'Mai Thị Linh Chi' })
    Object.assign(b.source.employees[0], { code: 'MRE067', name: 'Mai Thị Linh Chi' })
    await saveSource(b)
    const result = await s.t.run(() => preview_payload(b))
    expect(result.mappings).toEqual({ MRE067: employee })
    expect(result.saved_mappings).toEqual({})
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(0)
    let fresh = await stored(batch.uuid)
    expect(fresh.mappings).toEqual({})
    await setEmployee(employee, { display_name: 'Tên khác' })
    expect((await s.t.run(() => preview_payload(fresh))).mappings).toEqual({})
    await setEmployee(employee, { display_name: 'Mai Thị Linh Chi', employment_status: 'resigned' })
    fresh = await stored(batch.uuid)
    expect((await s.t.run(() => preview_payload(fresh))).mappings).toEqual({})
  })

  it('test_exact_mre_commit_preserves_clock_code_and_rejects_real_collision', async () => {
    const batch = await upload()
    const b = await stored(batch.uuid)
    const employee = s.employees.staff
    await setEmployee(employee, { employee_code: 'MRE067', display_name: 'Mai Thị Linh Chi' })
    Object.assign(b.source.employees[0], { code: 'MRE067', name: 'Mai Thị Linh Chi' })
    await saveSource(b)
    await addMapping('00244', employee)
    // A source code linked to another person remains a genuine conflict.
    const collision = await addMapping('MRE067', s.employees.other)
    const hr = await hrUser()
    await expect(s.t.run(() => commit_batch(hr, b.uuid, { MRE067: employee }, false, null, ['MRE067'])))
      .rejects.toMatchObject({ status: 409, code: 'attendance_conflict' })
    await s.t.db.query('DELETE FROM leave_domain_attendanceemployeemapping WHERE id = $1', [collision])
    const result = await s.t.run(() => commit_batch(hr, b.uuid, { MRE067: employee }, false, null, ['MRE067']))
    expect(result.committed_at).not.toBeNull()
    expect(await count(s.t, 'leave_domain_attendancerecord', 'employee_id = $1', [employee])).toBe(30)
    expect((await rows(s.t, 'SELECT source_code FROM leave_domain_attendanceemployeemapping WHERE employee_id = $1', [employee])).map(r => r.source_code)).toEqual(['00244'])
    expect(await count(s.t, 'leave_domain_attendanceemployeemapping', "source_code = 'MRE067'")).toBe(0)
    await s.t.run(() => commit_batch(hr, b.uuid, { MRE067: employee }, false, null, ['MRE067']))
    expect(await count(s.t, 'leave_domain_attendancerecord', 'employee_id = $1', [employee])).toBe(30)
    expect(ApiError).toBeTruthy()
  })

  it('test_draft_resume_commit_and_mapping_reuse', async () => {
    const batch = await upload()
    const url = `/api/v1/leave/attendance-imports/${batch.uuid}/`
    const mapping = { '001': s.employees.staff }
    let response = await post(url + 'save_mapping/', { mappings: mapping, summary_mappings: { '001': '9' } })
    expect(response.status).toBe(200)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(0)
    expect(await count(s.t, 'leave_domain_attendanceemployeemapping')).toBe(0)
    const drafts = (await get('/api/v1/leave/attendance-imports/pending/?month=2026-09')).json
    expect(drafts[0].mappings).toEqual(mapping)
    for (const role of [s.users.staff, s.users.leader, s.users.other]) {
      await s.as(role)
      expect((await get('/api/v1/leave/attendance-imports/pending/?month=2026-09')).status).toBe(403)
      expect((await post(url + 'save_mapping/', { mappings: mapping })).status).toBe(403)
    }
    await s.as(s.users.hr)
    response = await post(url + 'commit/', { mappings: mapping, summary_mappings: { '001': '9' } })
    expect(response.status).toBe(200)
    expect((await post(url + 'commit/', { mappings: mapping })).status).toBe(200)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(30)
    await s.as(s.users.staff)
    const p = (await get('/api/v1/leave/actual-attendance/?month=2026-09')).json.employees[0]
    expect(p.hr_month_total).toBe('24.5')
    expect(p.hr_leave_days).toBe('2.5')
    expect(p.timing_counts.late_minutes).toBe(30)
    expect(p).not.toHaveProperty('source')
    await s.as(s.users.other)
    expect((await get('/api/v1/leave/actual-attendance/?month=2026-09')).json.employees).toEqual([])
    const again = await upload()
    expect(again.mappings).toEqual(mapping)
    expect(again.saved_mappings).toEqual(mapping)
  })

  it('test_invalid_summary_and_employment_rejected', async () => {
    const batch = await upload(); const url = `/api/v1/leave/attendance-imports/${batch.uuid}/`
    const mapping = { '001': s.employees.staff }
    expect((await post(url + 'commit/', { mappings: mapping, summary_mappings: { '001': '9999' } })).status).toBe(400)
    expect((await post(url + 'commit/', { mappings: mapping, summary_mappings: { '001': '' } })).status).toBe(400)
    await setEmployee(s.employees.staff, { employment_status: 'terminated' })
    expect((await post(url + 'commit/', { mappings: mapping })).status).toBe(400)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(0)
  })

  it('test_company_month_import_routes_records_to_each_employees_team', async () => {
    const batch = await upload()
    const b = await stored(batch.uuid)
    expect(b.source).not.toHaveProperty('team_uuid')
    const alpha = s.employees.staff, beta = s.employees.other
    const extra = structuredClone(b.source.employees[0])
    Object.assign(extra, { code: '002', name: 'Nhân sự Team khác', summary_row: '10' })
    b.source.employees.push(extra)
    b.source.summary_options.push({ row: '10', name: extra.name, workdays: '20', leave_days: '3' })
    b.source.row_count = 60
    await saveSource(b)
    const response = await post(`/api/v1/leave/attendance-imports/${batch.uuid}/commit/`, {
      mappings: { '001': alpha, '002': beta }, summary_mappings: { '001': '9', '002': '10' }, selected_codes: ['001', '002'],
    })
    expect(response.status).toBe(200)
    let list = (await get('/api/v1/leave/actual-attendance/?month=2026-09')).json.employees
    expect(Object.fromEntries(list.map((p: any) => [p.uuid, p.team_uuid]))).toEqual({ [alpha]: s.alpha, [beta]: s.beta })
    expect(Object.fromEntries(list.map((p: any) => [p.uuid, p.hr_month_total]))).toEqual({ [alpha]: '24.5', [beta]: '20' })
    for (const [user, expected] of [[s.users.leader, alpha], [s.users.staff, alpha], [s.users.other, beta]] as const) {
      await s.as(user)
      list = (await get('/api/v1/leave/actual-attendance/?month=2026-09')).json.employees
      expect(list.map((p: any) => p.uuid)).toEqual([expected])
    }
  })

  it('test_partial_import_keeps_unmapped_people_and_retries_safely', async () => {
    const employee = s.employees.other
    await setEmployee(employee, { employee_code: 'MRE002' })
    await addMapping('00999', employee)
    const batch = await upload(); const b = await stored(batch.uuid)
    const extra = structuredClone(b.source.employees[0]); Object.assign(extra, { code: 'MRE002', name: 'Người thứ hai', summary_row: '10' })
    b.source.employees.push(extra)
    b.source.summary_options.push({ row: '10', name: 'Người thứ hai', workdays: '20', leave_days: '3' })
    b.source.row_count = 60; await saveSource(b)
    const url = `/api/v1/leave/attendance-imports/${batch.uuid}/commit/`
    const payload = { mappings: { '001': s.employees.staff }, selected_codes: ['001'], summary_mappings: { '001': '9', MRE002: '10' } }
    const first = await post(url, payload)
    expect(first.status).toBe(200)
    const again = await post(url, payload)
    expect(again.status).toBe(200)
    expect(first.json.uuid).toBe(again.json.uuid)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(30)
    const after = await stored(batch.uuid)
    expect(after.committed_at).toBeNull()
    expect(after.source.employees.map((e: any) => e.code)).toEqual(['MRE002'])
    const final = await post(url, { mappings: { MRE002: employee }, selected_codes: ['MRE002'] })
    expect(final.status).toBe(200)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(60)
    expect((await rows(s.t, 'SELECT source_code FROM leave_domain_attendanceemployeemapping WHERE employee_id = $1', [employee]))[0].source_code).toBe('00999')
    expect((await post(url, { mappings: { MRE002: employee }, selected_codes: ['MRE002'] })).status).toBe(200)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(60)
  })

  it('test_partial_import_accepts_blank_summaries_for_unselected_people', async () => {
    const batch = await upload()
    const b = await stored(batch.uuid)
    const extra = structuredClone(b.source.employees[0])
    Object.assign(extra, { code: '002', name: 'Chưa ghép tổng HR', summary_row: null, hr_month_total: null, hr_leave_days: null })
    b.source.employees.push(extra)
    b.source.row_count = 60
    await saveSource(b)
    const url = `/api/v1/leave/attendance-imports/${batch.uuid}/`
    const mappings = { '001': s.employees.staff, '002': s.employees.other }
    const payload = { mappings, summary_mappings: { '001': '9', '002': '' } }
    const draft = await post(url + 'save_mapping/', payload)
    expect(draft.status).toBe(200)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(0)
    // Blank can explicitly clear a draft link; it never makes a row importable.
    expect((await post(url + 'commit/', { ...payload, selected_codes: ['002'] })).status).toBe(400)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(0)
    expect(await count(s.t, 'leave_domain_attendanceimport')).toBe(1)
    const selected = { ...payload, selected_codes: ['001'] }
    const result = await post(url + 'commit/', selected)
    expect(result.status).toBe(200)
    const retry = await post(url + 'commit/', selected)
    expect(retry.status).toBe(200)
    expect(retry.json.uuid).toBe(result.json.uuid)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(30)
    expect(await count(s.t, 'leave_domain_attendancerecord', 'employee_id = $1', [s.employees.other])).toBe(0)
    const after = await stored(batch.uuid)
    expect(after.committed_at).toBeNull()
    expect(after.source.employees.map((p: any) => p.code)).toEqual(['002'])
    expect(after.source.employees[0].summary_row).toBe('')
  })

  it('test_exclude_pending_row_preserves_people_and_records', async () => {
    const batch = await upload()
    const url = `/api/v1/leave/attendance-imports/${batch.uuid}/exclude-row/`
    const before = await count(s.t, 'leave_domain_attendancerecord')
    for (const user of [s.users.staff, s.users.leader, s.users.other]) {
      await s.as(user)
      expect((await post(url, { code: '001' })).status).toBe(403)
    }
    await s.as(s.users.hr)
    expect((await post(url, { code: 'missing' })).status).toBe(400)
    for (let i = 0; i < 2; i++) {
      const result = await post(url, { code: '001' })
      expect(result.status).toBe(200)
      expect(result.json.source.employees).toEqual([])
    }
    const after = await stored(batch.uuid)
    expect(after.source.excluded_rows.length).toBe(1)
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(before)
    expect(await count(s.t, 'people_domain_employee', 'uuid = $1', [s.employees.staff])).toBe(1)
  })
})
