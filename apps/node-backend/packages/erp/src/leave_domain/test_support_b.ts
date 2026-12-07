// Shared fixtures for the leave_domain HTTP test ports (tests.py, test_team_attendance.py, test_attendance_import.py, ...):
// seed_demo, force_authenticate, multipart uploads (SimpleUploadedFile) and the synthetic workbooks of the Python tests.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import ExcelJS from 'exceljs'
import type { Db } from '@mrerp/core'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { register } from './urls.js'

export const BASE = '/api/v1/leave/team-boards/'
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=', 'base64')
export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const HOLIDAY_SOURCE = 'Lịch nghỉ Việt Nam 2026 · Chính phủ/Bộ Nội vụ'
const HOLIDAYS_2026: [string, string][] = [
  ['2026-01-01', 'Tết Dương lịch'], ['2026-02-16', 'Tết Âm lịch'], ['2026-02-17', 'Tết Âm lịch'], ['2026-02-18', 'Tết Âm lịch'],
  ['2026-02-19', 'Tết Âm lịch'], ['2026-02-20', 'Tết Âm lịch'], ['2026-04-27', 'Nghỉ bù Giỗ Tổ Hùng Vương'],
  ['2026-04-30', 'Ngày Chiến thắng'], ['2026-05-01', 'Ngày Quốc tế Lao động'], ['2026-09-01', 'Nghỉ liền kề Quốc khánh'],
  ['2026-09-02', 'Quốc khánh'], ['2026-11-24', 'Ngày Văn hóa Việt Nam'],
]

export interface Seeded {
  t: TestApp
  media: string
  users: Record<'ceo' | 'hr' | 'leader' | 'staff' | 'other', number>
  employees: Record<'ceo' | 'hr' | 'leader' | 'staff' | 'other', string>
  alpha: string
  beta: string
  /** client.force_authenticate(user) */
  as(user: number): Promise<void>
}

/** call_command('seed_demo', ...) on a fresh database (PGlite, or o.db from testing_pg.realPgDb), with MEDIA_ROOT in a temporary folder (override_settings). */
export async function seeded(o: { db?: Db } = {}): Promise<Seeded> {
  const media = mkdtempSync(path.join(tmpdir(), 'erp-leave-b-'))
  const t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } }, db: o.db })
  const seed = await import('../people_domain/management/commands/seed_demo.js')
  seed._deps.make_password = () => 'pbkdf2_sha256$1$test$unusable'
  await t.run(() => seed.handle({ password: 'Test-Only-1234!', stdout: { write: () => true } }))
  // Data migration 0002 (seed_vietnam_holidays_2026) runs before every Django test; schema/erp.sql carries no rows.
  for (const [day, name] of HOLIDAYS_2026) {
    await t.db.query(`INSERT INTO leave_domain_publicholiday (created_at, updated_at, uuid, date, name, source, is_active)
      VALUES (now(), now(), gen_random_uuid(), $1, $2, $3, true) ON CONFLICT (date) DO NOTHING`, [day, name, HOLIDAY_SOURCE])
  }
  const q = async (sql: string, p: unknown[]) => (await t.db.query<any>(sql, p)).rows[0]
  const names = ['ceo', 'hr', 'leader', 'staff', 'other'] as const
  const users = {} as Seeded['users'], employees = {} as Seeded['employees']
  for (const n of names) {
    users[n] = (await q('SELECT id FROM auth_user WHERE username = $1', [`${n}.demo`])).id
    employees[n] = (await q('SELECT uuid FROM people_domain_employee WHERE identity_user_id = $1', [users[n]])).uuid
  }
  const alpha = (await q("SELECT uuid FROM people_domain_team WHERE code = 'ALPHA'", [])).uuid
  const beta = (await q("SELECT uuid FROM people_domain_team WHERE code = 'BETA'", [])).uuid
  return { t, media, users, employees, alpha, beta, as: (user: number) => t.client.login(user) }
}

export interface Upload { filename: string; content: Buffer; type?: string }

/** format="multipart" body: text fields and files (SimpleUploadedFile). */
export function multipart(fields: Record<string, string | boolean | Upload | undefined>): { body: Buffer; headers: Record<string, string> } {
  const boundary = 'BoUnDaRyleaveb' + Math.random().toString(16).slice(2)
  const parts: Buffer[] = []
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) continue
    if (typeof value === 'object') {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${value.filename}"\r\nContent-Type: ${value.type ?? 'application/octet-stream'}\r\n\r\n`))
      parts.push(value.content, Buffer.from('\r\n'))
    } else {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value === true ? 'True' : value === false ? 'False' : value}\r\n`))
    }
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

export async function postMultipart(t: TestApp, url: string, fields: Record<string, string | boolean | Upload | undefined>) {
  const { body, headers } = multipart(fields)
  return t.client.post(url, body, headers)
}

/** fixture_bytes(workdays="0.5", code="00001", second=False, formula=False): synthetic workbook, never real attendance. */
export async function fixture_bytes(o: { workdays?: unknown; code?: string; second?: boolean; formula?: boolean } = {}): Promise<Buffer> {
  const workdays = o.workdays ?? '0.5', code = o.code ?? '00001'
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('Chi Tiet')
  for (const source_code of o.second ? [code, '00002'] : [code]) {
    sheet.addRow(['BẢNG CHI TIẾT CHẤM CÔNG'])
    sheet.addRow([`Mã nhân viên: ${source_code}   Tên nhân viên: Trần Thu Hà   Bộ phận: ---`])
    sheet.addRow(['Ngày', 'Thứ', '1', null, '2', null, '3', null, 'Trễ', 'Sớm', 'Công', 'T.Giờ', 'T.Ca1', 'T.Ca2', 'T.Ca3', 'Nơi làm việc'])
    sheet.addRow([new Date(Date.UTC(2026, 8, 7)), 'Hai', '08:00', '12:00', null, null, null, null, 0, 1, o.formula ? { formula: '1/2' } : workdays, '3.48', 0, 0, 0])
    sheet.addRow([new Date(Date.UTC(2026, 8, 8)), 'Ba', null, null, null, null, null, null, 0, 0, 0, null, 0, 0, 0])
  }
  return Buffer.from(await book.xlsx.writeBuffer())
}

const WEEKDAYS = ['Hai', 'Ba', 'Tư', 'Năm', 'Sáu', 'Bảy', 'CN']
const weekdayOf = (y: number, m: number, d: number) => (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7

/** test_hr_month.monthly_file(): the HR month template (Bảng công + Thử việc + Chính thức), one person "001". */
export async function monthly_file(): Promise<Buffer> {
  const book = new ExcelJS.Workbook()
  const summary = book.addWorksheet('Bảng công')
  summary.getCell('B2').value = 26
  summary.getCell('B3').value = 9; summary.getCell('B4').value = 2026
  summary.getCell('A9').value = 1; summary.getCell('B9').value = 'Nhân Sự Mẫu'; summary.getCell('M9').value = 24.5
  summary.getCell('P9').value = 2.5
  for (let day = 1; day <= 30; day++) {
    summary.getCell(6, 16 + day).value = new Date(Date.UTC(2026, 8, day))
    summary.getCell(9, 16 + day).value = ({ 1: 'M', 2: 's', 3: 'M/S', 4: 'x/2' } as Record<number, string>)[day] ?? 'x'
  }
  book.addWorksheet('Thử việc')
  const sheet = book.addWorksheet('Chính thức')
  sheet.addRow(['Mã nhân viên: 001 Tên nhân viên: Nhân Sự Mẫu Bộ phận: Test'])
  sheet.addRow(['Ngày', 'Thứ', 1, null, 2, null, 3, null, 'Trễ', 'Sớm', 'Công', 'T.Giờ', 'T.Ca1', 'T.Ca2', 'T.Ca3'])
  for (let day = 1; day <= 30; day++) {
    const source = day <= 12 ? new Date(Date.UTC(2026, day - 1, 9)) : `9/${day}/2026`
    sheet.addRow([source, WEEKDAYS[weekdayOf(2026, 9, day)], '08:04', '17:29', null, null, null, null, 0, 0, 0.5, 4, 0, 0, 0])
  }
  return Buffer.from(await book.xlsx.writeBuffer())
}

/** Small DB helpers for assertions (Model.objects...). */
export const rows = async (t: TestApp, sql: string, p: unknown[] = []) => (await t.db.query<any>(sql, p)).rows
export const count = async (t: TestApp, table: string, where = 'TRUE', p: unknown[] = []) =>
  Number((await t.db.query<any>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, p)).rows[0].n)

/** GET with the client's session, returning the raw bytes (response.streaming_content). */
export async function rawGet(t: TestApp, url: string): Promise<{ status: number; headers: Record<string, any>; body: Buffer }> {
  const key = (t.client as any).sessionKey as string | null
  const r = await t.app.fastify.inject({ method: 'GET', url, headers: { host: 'testserver', cookie: key ? `sessionid=${key}` : '' } })
  return { status: r.statusCode, headers: r.headers, body: r.rawPayload }
}
