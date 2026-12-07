// Test fixtures shared by the crm-sales ports (tests.context, test_company_orders.source_row/upload).
import { randomUUID } from 'node:crypto'
import ExcelJS from 'exceljs'

/** tests.context(): a CEO with two Teams and one Ads employee. */
export function context(role = 'ceo') {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

/** test_company_orders.source_row (naive datetimes are written as their UTC wall clock, like openpyxl). */
export function source_row({ time = 1, phone = '63900000001', product = 'Sách QA', code = 'NV001', draft = false } = {}): any[] {
  return [new Date(Date.UTC(2026, 9, 1, 0, time)), 'Khách giả', phone, 'Địa chỉ giả', 'Tỉnh', 'Quận', 'Phường', 63,
    'Combo 2 sách = 1299 PHP', product, code, phone, 'https://example.test/book?utm_medium=paid', '127.0.0.1',
    'campaign', '123', 'paid', 'ad', '456', draft ? ' Draft FORM ' : null]
}

/** test_company_orders.upload: a headerless workbook ('=…' strings become formulas, as openpyxl writes them). */
export async function upload(rows: any[][]): Promise<{ filename: string; data: Buffer }> {
  const w = new ExcelJS.Workbook()
  const s = w.addWorksheet('Sheet')
  for (const row of rows) s.addRow(row.map(v => (typeof v === 'string' && v.startsWith('=') ? { formula: v.slice(1) } : v)))
  return { filename: 'qa-company.xlsx', data: Buffer.from(await w.xlsx.writeBuffer()) }
}
