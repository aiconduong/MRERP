// Port of leave_domain/test_team_attendance.py (TeamAttendanceTests) against the ported team-boards routes.
import { existsSync } from 'node:fs'
import path from 'node:path'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeUser } from '../platform/testing.js'
import { BASE, PNG, type Seeded, type Upload, XLSX, count, postMultipart, rawGet, rows, seeded } from './test_support_b.js'

describe('TeamAttendanceTests', () => {
  let s: Seeded
  beforeEach(async () => { s = await seeded() })

  const upload = async (user?: number, team?: string, file?: Upload) => {
    await s.as(user ?? s.users.hr)
    return postMultipart(s.t, BASE + 'upload-preview/', {
      team_uuid: team ?? s.alpha, month: '2026-10', title: 'Bảng công Alpha', note: 'Ký hiệu từ HR, không tự tính',
      file: file ?? { filename: 'team.png', content: PNG, type: 'image/png' },
    })
  }
  const publish = async (uuid: string, user?: number) => {
    await s.as(user ?? s.users.hr)
    return s.t.client.post(BASE + uuid + '/publish/')
  }
  const listing = async (user: number, team?: string) => {
    await s.as(user)
    return s.t.client.get(`${BASE}?month=2026-10&team_uuid=${team ?? s.alpha}`)
  }
  const book = async (fill: (sheet: ExcelJS.Worksheet, book: ExcelJS.Workbook) => void) => {
    const b = new ExcelJS.Workbook()
    fill(b.addWorksheet('Sheet'), b)
    return Buffer.from(await b.xlsx.writeBuffer())
  }

  it('test_preview_is_private_and_publication_is_visible_with_redaction', async () => {
    const draft = await upload(); expect(draft.status).toBe(201)
    const uuid = draft.json.uuid
    expect((await listing(s.users.staff)).json).toEqual([])
    expect((await s.t.client.get(BASE + uuid + '/')).status).toBe(404)
    expect((await publish(uuid)).status).toBe(200)
    for (const user of [s.users.staff, s.users.leader, s.users.hr, s.users.ceo]) {
      const r = await listing(user); expect(r.status).toBe(200); expect(r.json.length).toBe(1)
      expect(r.json[0]).not.toHaveProperty('storage_key'); expect(r.json[0]).not.toHaveProperty('baseline_version')
      expect(r.json[0]).not.toHaveProperty('email'); expect(r.json[0].version).toBe(1)
    }
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(0)
    const event = (await rows(s.t, "SELECT * FROM people_domain_auditevent WHERE action = 'attendance.board.published' ORDER BY created_at DESC LIMIT 1"))[0]
    expect(JSON.stringify(event.changes)).not.toContain('Ký hiệu')
  })

  it('test_other_team_cannot_list_retrieve_or_download', async () => {
    const item = (await upload()).json; await publish(item.uuid)
    expect((await listing(s.users.other)).status).toBe(404)
    for (const endpoint of ['', 'download/', 'preview-file/']) {
      expect((await s.t.client.get(BASE + item.uuid + '/' + endpoint)).status).toBe(404)
    }
    await s.as(s.users.staff)
    const response = await rawGet(s.t, item.preview_url); expect(response.status).toBe(200)
    expect(response.headers['cache-control']).toBe('private, no-store')
    expect(response.body.equals(PNG)).toBe(true)
  })

  it('test_missing_capability_staff_and_ceo_cannot_upload_or_publish', async () => {
    for (const user of [s.users.staff, s.users.leader, s.users.ceo]) expect((await upload(user)).status).toBe(403)
    const draft = (await upload()).json
    expect((await publish(draft.uuid, s.users.staff)).status).toBe(403)
    await s.t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [s.users.staff])
    expect((await listing(s.users.staff)).status).toBe(403)
  })

  it('test_locked_account_and_ended_employment_fail_closed', async () => {
    const item = (await upload()).json; await publish(item.uuid)
    await s.t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users.staff])
    expect((await listing(s.users.staff)).status).toBe(403)
    await s.t.db.query('UPDATE auth_user SET is_active = true WHERE id = $1', [s.users.staff])
    await s.t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [s.employees.staff])
    expect((await listing(s.users.staff)).status).toBe(403)
  })

  it('test_current_team_changes_file_access', async () => {
    const item = (await upload()).json; await publish(item.uuid)
    await s.t.db.query('UPDATE people_domain_employee SET team_id = $2 WHERE uuid = $1', [s.employees.staff, s.beta])
    expect((await listing(s.users.staff)).status).toBe(404)
    expect((await s.t.client.get(item.download_url)).status).toBe(404)
  })

  it('test_other_hr_cannot_read_or_publish_someone_elses_draft', async () => {
    const item = (await upload()).json
    const second = await makeUser(s.t.db, { username: 'hr.second' })
    await s.t.db.query('INSERT INTO auth_user_groups (user_id, group_id) SELECT $1, group_id FROM auth_user_groups WHERE user_id = $2', [second, s.users.hr])
    await s.t.db.query(`INSERT INTO people_domain_employee (created_at, updated_at, uuid, employee_code, display_name, national_id, date_of_birth, address,
      job_title, rank, employment_status, version, department_id, identity_user_id, team_id, joined_on, market, ads_code)
      VALUES (now(), now(), gen_random_uuid(), 'HRA02', 'HR kiểm thử', NULL, NULL, '', '', 'staff', 'official', 1, NULL, $1, NULL, NULL, '', '')`, [second])
    await s.as(second)
    expect((await s.t.client.get(BASE + item.uuid + '/')).status).toBe(404)
    expect((await publish(item.uuid, second)).status).toBe(404)
  })

  it('test_version_conflict_retry_and_immutable_history', async () => {
    const first = (await upload()).json, stale = (await upload()).json
    expect((await publish(first.uuid)).json.version).toBe(1)
    expect((await publish(first.uuid)).json.version).toBe(1)
    expect((await publish(stale.uuid)).status).toBe(409)
    const newer = (await upload()).json; expect((await publish(newer.uuid)).json.version).toBe(2)
    const data = (await listing(s.users.staff)).json
    expect(data.map((r: any) => r.version)).toEqual([2, 1])
    expect(data.map((r: any) => r.is_latest)).toEqual([true, false])
    await s.as(s.users.hr)
    expect((await s.t.client.delete(BASE + first.uuid + '/')).status).toBe(400)
    expect((await s.t.client.patch(BASE + first.uuid + '/', { title: 'changed' })).status).toBe(405)
  })

  it('test_invalid_uploads_month_and_inactive_team', async () => {
    for (const file of [
      { filename: 'fake.png', content: Buffer.from('<html>bad'), type: 'image/png' },
      { filename: 'bad.txt', content: Buffer.from('bad'), type: 'text/plain' },
      { filename: 'big.png', content: Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024, '0')]), type: 'image/png' },
      { filename: 'bad.xlsx', content: Buffer.from('PKbroken'), type: XLSX },
    ]) expect((await upload(undefined, undefined, file)).status).toBe(400)
    expect(await count(s.t, 'leave_domain_teamattendancepublication')).toBe(0)
    await s.t.db.query('UPDATE people_domain_team SET is_active = false WHERE uuid = $1', [s.alpha])
    expect((await upload()).status).toBe(404)
  })

  it('test_excel_preview_preserves_symbols_and_formula_text', async () => {
    const content = await book((sheet, b) => {
      b.removeWorksheet(sheet.id)
      const ws = b.addWorksheet('Bảng công')
      ws.addRow(['Họ tên', '01', '02']); ws.addRow(['Nguyễn Minh Anh', 'x/2', 'tv']); ws.addRow(['Trần Quốc Bảo', 't3', { formula: '1+2' } as any])
    })
    const response = await upload(undefined, undefined, { filename: 'board.xlsx', content, type: XLSX })
    expect(response.status).toBe(201)
    expect(response.json.preview.sheets[0].rows[1]).toEqual(['Nguyễn Minh Anh', 'x/2', 'tv'])
    expect(response.json.preview.sheets[0].rows[2][2]).toBe('=1+2')
  })

  it('test_cancel_draft_deletes_private_file', async () => {
    const item = (await upload()).json
    const key = (await rows(s.t, 'SELECT storage_key FROM leave_domain_teamattendancepublication WHERE uuid = $1', [item.uuid]))[0].storage_key
    expect(existsSync(path.join(s.media, key))).toBe(true)
    expect((await s.t.client.delete(BASE + item.uuid + '/')).status).toBe(204)
    expect(existsSync(path.join(s.media, key))).toBe(false)
  })

  it('test_streamed_workbook_without_dimensions_reads_actual_rows', async () => {
    // openpyxl write_only: no <dimension> element in the sheet XML.
    const b = new ExcelJS.Workbook()
    const sheet = b.addWorksheet('Chi Tiet')
    sheet.addRow(['BẢNG CHI TIẾT CHẤM CÔNG'])
    sheet.addRow(['Nguyễn Minh Anh', 'x/2', 'tv'])
    const zip = await JSZip.loadAsync(Buffer.from(await b.xlsx.writeBuffer()))
    const name = Object.keys(zip.files).find(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))!
    zip.file(name, (await zip.file(name)!.async('string')).replace(/<dimension[^>]*\/>/, ''))
    const content = await zip.generateAsync({ type: 'nodebuffer' })
    const response = await upload(undefined, undefined, { filename: 'streamed.xlsx', content, type: XLSX })
    expect(response.status).toBe(201)
    expect(response.json.preview.sheets[0].rows[1]).toEqual(['Nguyễn Minh Anh', 'x/2', 'tv'])
  })

  it('test_source_formatting_merges_and_rows_past_old_limit', async () => {
    const content = await book(sheet => {
      sheet.mergeCells('A1:C1'); sheet.getCell('A1').value = 'BẢNG CÔNG'
      sheet.getCell('A1').font = { bold: true, size: 18, color: { argb: '00112233' } }
      sheet.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '00FFFF00' } }
      sheet.getCell('A1').alignment = { horizontal: 'center' }
      sheet.getCell('A1').border = { bottom: { style: 'thin', color: { argb: '00000000' } } }
      sheet.getColumn('A').width = 24; sheet.getRow(1).height = 36
      sheet.getCell('A250').value = 'Nhân sự cuối bảng'
    })
    const response = await upload(undefined, undefined, { filename: 'styled.xlsx', content, type: XLSX })
    expect(response.status).toBe(201)
    const source = response.json.preview.sheets[0]
    expect(source.rows.length).toBe(250)
    expect(source.rows[249][0]).toBe('Nhân sự cuối bảng')
    expect(source.merges).toEqual([[0, 0, 0, 2]])
    const style = source.styles[source.style_ids[0][0]]
    expect(style.backgroundColor).toBe('#FFFF00')
    expect(style.fontWeight).toBe('700')
    expect(style.textAlign).toBe('center')
    expect(source.row_heights['0']).toBe(48)
    expect(source.column_widths[0]).toBe(173)
  })

  it('test_theme_tint_and_general_numeric_alignment', async () => {
    const content = await book(sheet => {
      sheet.getCell('A1').value = 42; sheet.getCell('B1').value = 'Tên nhân sự'
      sheet.getCell('A1').font = { color: { theme: 4, tint: 0.5 } as any }
    })
    const response = await upload(undefined, undefined, { filename: 'theme.xlsx', content, type: XLSX })
    expect(response.status).toBe(201)
    const source = response.json.preview.sheets[0]
    const numeric = source.styles[source.style_ids[0][0]]
    const text = source.styles[source.style_ids[0][1]]
    expect(numeric.textAlign).toBe('right')
    expect(text.textAlign).toBe('left')
    expect(['#111111', '#FFFFFF', '#000000', '#4F81BD']).not.toContain(numeric.color)
  })
})
