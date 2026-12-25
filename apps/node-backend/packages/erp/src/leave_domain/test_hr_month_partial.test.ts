// HR's sheet of a month still running (ADR "Nhập Excel nhận file tháng đang chạy"): the clock tabs hold one week, the
// same person may have two blocks, day 31 has no column, names differ a little between tabs. All people are made up.
import ExcelJS from 'exceljs'
import { beforeEach, describe, expect, it } from 'vitest'
import { lateCounts, sheetRows } from '../clock_domain/views.js'
import { parse_workbook } from './attendance_parser.js'
import { loose_key, mark_credit } from './hr_month_parser.js'
import { type Seeded, count, postMultipart, rows, seeded } from './test_support_b.js'

const WD = ['CN', 'Hai', 'Ba', 'Tư', 'Năm', 'Sáu', 'Bảy']
type Block = { tab?: 'Thử việc ' | 'Chính thức'; code: string; name: string; days: Record<number, string>; swapped?: boolean }
type Line = { name: string; total?: number; marks: Record<number, string> }
/** December 2026, "Chấm đến" 19/12, columns 1–30. A block's day: "0801-1732" (first in - last out) or "" (no punch). */
async function partial_file(blocks: Block[], lines: Line[], o: { until?: number | null } = {}): Promise<Buffer> {
  const book = new ExcelJS.Workbook(), tabs = { 'Thử việc ': book.addWorksheet('Thử việc '), 'Chính thức': book.addWorksheet('Chính thức') }, sum = book.addWorksheet('Bảng công')
  for (const b of blocks) {
    const ws = tabs[b.tab ?? 'Chính thức']
    ws.addRow(['BẢNG CHI TIẾT CHẤM CÔNG'])
    ws.addRow([`Mã nhân viên: ${b.code} Tên nhân viên: ${b.name} Bộ phận: Mẫu`])
    ws.addRow(['Ngày', 'Thứ', 1, null, 2, null, 3, null, 'Trễ', 'Sớm', 'Công', 'T.Giờ', 'T.Ca1', 'T.Ca2', 'T.Ca3', 'Nơi làm việc'])
    for (const [d, p] of Object.entries(b.days)) {
      const day = Number(d), t = p.split('-').map(x => (x ? `${x.slice(0, 2)}:${x.slice(2)}` : null))
      ws.addRow([b.swapped ? new Date(Date.UTC(2026, day - 1, 12)) : `12/${day}/2026`, WD[new Date(Date.UTC(2026, 11, day)).getUTCDay()], t[0] ?? null, t[1] ?? null, null, null, null, null, 0, 0, p ? 0.98 : 0, 8, 0, 0, 0, 'Máy 1'])
    }
  }
  sum.getCell('B2').value = 27; sum.getCell('B3').value = 12; sum.getCell('B4').value = 2026
  if (o.until !== null) sum.getCell('B5').value = new Date(Date.UTC(2026, 11, o.until ?? 19))
  for (let d = 1; d <= 30; d++) sum.getCell(6, 16 + d).value = new Date(Date.UTC(2026, 11, d))
  lines.forEach((l, i) => {
    const r = 9 + i
    sum.getCell(r, 1).value = i + 1; sum.getCell(r, 2).value = l.name; sum.getCell(r, 13).value = l.total ?? 0
    for (const [d, m] of Object.entries(l.marks)) sum.getCell(r, 16 + Number(d)).value = ` ${m} `
  })
  return Buffer.from(await book.xlsx.writeBuffer())
}
const of = (r: any, name: string) => r.employees.find((e: any) => e.name === name)
const marks = (e: any) => Object.fromEntries(e.rows.map((x: any) => [Number(x.date.slice(8)), x.hr_daily_mark]))

describe('a month still running', () => {
  it('keeps the week of clock times and fills the earlier days from the marks', async () => {
    const r: any = await parse_workbook(await partial_file(
      [{ code: 'MRE901', name: 'Người Mẫu Một', days: { 14: '0808-1731', 15: '', 16: '0759' } }],
      [{ name: 'Người Mẫu Một', total: 4, marks: { 1: 'x', 2: 'm', 14: 'm', 16: 'x' } }]))
    expect(r).toMatchObject({ month: '2026-12', cutoff: '2026-12-19', errors: [], row_count: 4 })
    const e = r.employees[0]
    expect(marks(e)).toEqual({ 1: 'x', 2: 'm', 14: 'm', 16: 'x' }) // 15: no punch and no mark says nothing
    expect(e.rows[0]).toMatchObject({ date: '2026-12-01', from_mark: true, workdays: '1', hr_month_summary: true, hr_month_total: '4' })
    expect(e.rows[2]).toMatchObject({ date: '2026-12-14', punches: ['08:08', '17:31', null, null, null, null] })
    expect(e.rows.filter((x: any) => x.hr_month_summary)).toHaveLength(1)
  })

  it('a lone punch late in the day is the way out', async () => {
    const r: any = await parse_workbook(await partial_file([{ code: 'MRE901', name: 'Người Mẫu Một', days: { 14: '1741', 15: '0759', 16: '1326' } }], [{ name: 'Người Mẫu Một', marks: { 14: 'x', 15: 'x', 16: 'x/2' } }]))
    expect(r.employees[0].rows.map((x: any) => x.punches.slice(0, 2))).toEqual([[null, '17:41'], ['07:59', null], ['13:26', null]])
    expect(r.employees[0].rows[0].timing.late_minutes).toBeNull()
  })

  it('joins two blocks of one person, reading the swapped day / month', async () => {
    const r: any = await parse_workbook(await partial_file([
      { tab: 'Thử việc ', code: 'MRE902', name: 'Người Mẫu Hai', days: { 14: '0801-1732' } },
      { tab: 'Thử việc ', code: 'MRE902', name: 'Người Mẫu Hai', days: { 1: '0901-1732', 2: '' }, swapped: true },
    ], [{ name: 'Người Mẫu Hai', marks: { 1: 'tv', 14: 'tv' } }]))
    expect(r.errors).toEqual([])
    expect(r.employees).toHaveLength(1)
    expect(r.employees[0].rows.map((x: any) => [x.date, x.punches[0]])).toEqual([['2026-12-01', '09:01'], ['2026-12-14', '08:01']])
  })

  it('refuses the same day twice for one person, and one code for two people', async () => {
    const line = [{ name: 'Người Mẫu Hai', marks: { 14: 'x' } }]
    const twice: any = await parse_workbook(await partial_file([
      { code: 'MRE902', name: 'Người Mẫu Hai', days: { 14: '0801-1732' } }, { code: 'MRE902', name: 'Người Mẫu Hai', days: { 14: '0901-1732' } }], line))
    expect(twice.errors).toHaveLength(1)
    await expect(partial_file([{ code: 'MRE902', name: 'Người Mẫu Hai', days: { 14: '0801-1732' } }, { code: 'MRE902', name: 'Người Khác', days: { 15: '0801-1732' } }], line).then(parse_workbook)).rejects.toThrow()
  })

  it('gives the line to the block that has punches, and names spelled differently still meet', async () => {
    const r: any = await parse_workbook(await partial_file([
      { code: '05', name: 'Trần Mẫu Nhung', days: { 14: '', 15: '' } },
      { code: 'MRE903', name: 'Trần Mẫu Nhung 2', days: { 14: '0801-1732' } },
      { code: 'MRE904', name: 'Lê Mẫu Trang - HCNS', days: { 14: '0801-1732' } },
      { code: 'MRE905', name: 'Lê Mẫu Trang - TL', days: { 14: '0801-1732' } },
      { code: 'MRE906', name: 'Mẫu Giang', days: { 14: '0801-1732' } },
      { code: 'MRE907', name: 'Đã Nghỉ Việc', days: { 14: '' } },
    ], [
      { name: 'Trần Mẫu Nhung', total: 1, marks: { 14: 'x' } }, { name: 'Lê Mẫu Trang TL', total: 2, marks: { 14: 'x' } },
      { name: 'Lê Mẫu Trang HCNS', total: 3, marks: { 14: 'x' } }, { name: 'Đỗ Mẫu Giang', total: 4, marks: { 14: 'x' } },
      { name: 'Chỉ Có Dòng Công', total: 5, marks: { 17: 't3' } },
    ]))
    expect(r.employees.map((e: any) => [e.code, e.hr_month_total])).toEqual([['MRE903', '1'], ['MRE904', '3'], ['MRE905', '2'], ['MRE906', '4'], ['Bảng công dòng 13', '5']])
    expect(of(r, 'Chỉ Có Dòng Công')).toMatchObject({ summary_only: true })
    expect(r.warnings.join(' ')).toContain('Đã Nghỉ Việc (MRE907)')
  })

  it('a full month keeps its strict check', async () => {
    const r: any = await parse_workbook(await partial_file([{ code: 'MRE901', name: 'Người Mẫu Một', days: { 14: '0801-1732' } }], [{ name: 'Người Mẫu Một', marks: { 14: 'x' } }], { until: null }))
    expect(r.cutoff).toBeUndefined()
    expect(r.errors.length).toBeGreaterThan(0)
  })

  it('credits and names', () => {
    expect(['x', ' M ', 'x/2', 'tv/2', 'P', 'KP', '', 'lạ'].map(mark_credit)).toEqual([1, 1, 0.5, 0.5, 1, 0, null, null])
    expect(loose_key('Hoàng Thị Lệ Thủy')).toBe(loose_key('hoàng thị  lệ thuỷ'))
  })
})

describe('importing it', () => {
  let s: Seeded
  beforeEach(async () => { s = await seeded(); await s.as(s.users.hr) })
  const URL = '/api/v1/leave/attendance-imports/'
  const setCode = (id: string, code: string, name: string) => s.t.db.query('UPDATE people_domain_employee SET employee_code = $2, display_name = $3 WHERE uuid = $1', [id, code, name])
  const upload = async (content: Buffer) => { const r = await postMultipart(s.t, `${URL}preview/`, { file: { filename: 'mau.xlsx', content }, month: '2026-12' }); expect(r.status).toBe(201); return r.json }
  const cell = (id: string, date: string, mark: string, source: string) => s.t.db.query("INSERT INTO clock_domain_sheetcell (employee_id, date, mark, note, source) VALUES ($1, $2, $3, '', $4)", [id, date, mark, source])
  const day = async (id: string, date: string) => (await rows(s.t, 'SELECT data, version FROM leave_domain_attendancerecord WHERE employee_id = $1 AND date = $2', [id, date]))[0]
  const file = () => partial_file([
    { code: 'MRE903', name: 'Trần Mẫu Nhung 2', days: { 14: '0808-1731', 16: '0759-1735' } }],
  [{ name: 'Trần Mẫu Nhung', total: 3.5, marks: { 1: 'x', 2: 'x/2', 14: 'm', 16: 'x' } }, { name: 'Phạm Mẫu Bảo', total: 1, marks: { 17: 't3' } }])

  it('matches both people, writes marks and times, and leaves later days and HR edits alone', async () => {
    const { staff, other } = s.employees
    await setCode(staff, 'MRE903', 'Trần Mẫu Nhung'); await setCode(other, 'MRE908', 'Phạm Mẫu Bảo')
    await s.t.db.query("INSERT INTO leave_domain_attendanceemployeemapping (created_at, updated_at, source_code, employee_id) VALUES (now(), now(), '05', $1), (now(), now(), '0777', $2)", [staff, other])
    await cell(staff, '2026-12-01', 'x/2', 'sheet'); await cell(staff, '2026-12-03', 'x', 'sheet'); await cell(staff, '2026-12-02', 'P', 'hr'); await cell(staff, '2026-12-21', 'x', 'sheet')
    const batch = await upload(await file())
    expect(batch.source.errors).toEqual([])
    expect(batch.mappings).toEqual({ MRE903: staff, 'Bảng công dòng 10': other })
    expect(await count(s.t, 'leave_domain_attendancerecord')).toBe(0)
    // someone punches on the phone after "Chấm đến" while HR reads the preview: no conflict
    const phone = (await rows(s.t, `INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
      VALUES (now(), now(), gen_random_uuid(), 'dt', 'phone-clock-2026-12', '2026-12-01', '{}', '{}', '{}', now(), 0, $1) RETURNING uuid`, [s.users.hr]))[0].uuid
    await s.t.db.query("INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id) VALUES (now(), now(), gen_random_uuid(), '2026-12-22', '{\"punches\":[\"08:00:00\"]}', 1, $1, $2)", [phone, staff])

    const done = await s.t.client.post(`${URL}${batch.uuid}/commit/`, { mappings: batch.mappings, replace_existing: false, summary_mappings: { MRE903: '9', 'Bảng công dòng 10': '10' }, selected_codes: ['MRE903', 'Bảng công dòng 10'] })
    expect(done.status).toBe(200)
    expect((await day(staff, '2026-12-14')).data).toMatchObject({ hr_daily_mark: 'm', punches: ['08:08', '17:31', null, null, null, null] })
    expect((await day(staff, '2026-12-02')).data).toMatchObject({ hr_daily_mark: 'x/2', workdays: '0.5' })
    expect((await day(other, '2026-12-17')).data).toMatchObject({ hr_daily_mark: 't3' })
    expect((await day(staff, '2026-12-22')).data).toEqual({ punches: ['08:00:00'] })
    // the older Sheet marks up to 19/12 are gone; the mark HR typed and the later day stay
    expect((await rows(s.t, "SELECT to_char(date, 'DD') AS d, mark FROM clock_domain_sheetcell WHERE employee_id = $1 ORDER BY date", [staff]))).toEqual([{ d: '02', mark: 'P' }, { d: '21', mark: 'x' }])
    // a line without a clock code is not remembered as one
    expect((await rows(s.t, 'SELECT source_code FROM leave_domain_attendanceemployeemapping ORDER BY source_code')).map((r: any) => r.source_code)).toEqual(['05', '0777'])
  })

  it('Lịch sử, Bảng công and the late fine count late days by the marks of the file', async () => {
    const { staff } = s.employees
    await setCode(staff, 'MRE903', 'Trần Mẫu Nhung')
    const b = await upload(await partial_file([{ code: 'MRE903', name: 'Trần Mẫu Nhung', days: { 14: '0804-1731', 15: '0901-1732', 16: '1741', 17: '0830-1600' } }],
      [{ name: 'Trần Mẫu Nhung', total: 7, marks: { 1: 'm', 2: 'm', 14: 'm', 15: 'x', 16: 'x', 17: 's' } }]))
    expect((await s.t.client.post(`${URL}${b.uuid}/commit/`, { mappings: b.mappings, replace_existing: false, summary_mappings: {}, selected_codes: ['MRE903'] })).status).toBe(200)
    expect((await s.t.run(() => lateCounts('2026-12', '2026-12-25'))).map(p => [p.uuid, p.late])).toEqual([[staff, 3]]) // 1, 2 and 14; not 15 (HR gave x)
    const person = { uuid: staff, code: 'MRE903', name: 'N', title: '', team: null, block: '', market: '', status: 'official', joined_on: null }
    const { rows: [row], lates } = await s.t.run(() => sheetRows([person], '2026-12', '2026-12-25'))
    expect(['01', '02', '14', '15', '16', '17'].map(d => row.cells[`2026-12-${d}`].mark)).toEqual(['m', 'm', 'm', 'x', 'x', 's'])
    expect(row.cells['2026-12-15']).toMatchObject({ check_in: '09:01', check_out: '17:32' })
    expect([...lates.get(staff)!].sort()).toEqual(['2026-12-01', '2026-12-02', '2026-12-14'])
  })

  it('the same file again asks before replacing, then keeps one row a day and one total a month', async () => {
    const { staff, other } = s.employees
    await setCode(staff, 'MRE903', 'Trần Mẫu Nhung'); await setCode(other, 'MRE908', 'Phạm Mẫu Bảo')
    const send = async (replace: boolean) => { const b = await upload(await file()); return s.t.client.post(`${URL}${b.uuid}/commit/`, { mappings: b.mappings, replace_existing: replace, summary_mappings: {}, selected_codes: Object.keys(b.mappings) }) }
    expect((await send(false)).status).toBe(200)
    expect((await send(false)).status).toBe(409)
    expect((await send(true)).status).toBe(200)
    expect(await count(s.t, 'leave_domain_attendancerecord', 'employee_id = $1', [staff])).toBe(4)
    expect(await count(s.t, 'leave_domain_attendancerecord', "employee_id = $1 AND data ? 'hr_month_summary'", [staff])).toBe(1)
  })
})
