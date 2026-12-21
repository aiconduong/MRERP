// Port of crm_domain/workbooks.py: version 1 XLSX contracts. Formulas are rejected, never evaluated.
// openpyxl -> exceljs (reading follows openpyxl read-only iter_rows: rows 1..max_row padded to max_column).
import { person_in_team } from './people_teams.js'
import JSZip from 'jszip'
import ExcelJS from 'exceljs'
import { ApiError, validationError } from '@mrerp/core'
import { PyDecimal, PyInvalidOperation, pyFloatStr } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { PyValueError, pyDateFromIso, pyLstrip, pyStrip, ymd } from '../../../core/src/extra/crm-sheet-a-pyio.js'

export const COLUMNS: Record<string, [string, string][]> = {
  performance: [['month', 'Tháng'], ['team_code', 'Mã Team'], ['employee_code', 'Mã nhân sự'], ['personal_sales', 'Doanh số cá nhân'], ['clearance_target', 'Doanh số xả tồn tối thiểu'], ['clearance_sales', 'Doanh số xả tồn'], ['clearance_profit', 'Lợi nhuận gộp xả tồn'], ['clearance_cost', 'Giá vốn xả tồn']],
  orders: [
    ['code', 'Mã đơn chuẩn'], ['line_code', 'Mã dòng'], ['date', 'Ngày tạo đơn'],
    ['team_code', 'Mã Team'], ['employee_code', 'Mã nhân sự'], ['source', 'Nguồn dữ liệu'],
    ['customer_name', 'Tên khách'], ['customer_phone', 'Điện thoại'], ['customer_address', 'Địa chỉ'],
    ['product', 'Sản phẩm'], ['quantity', 'Số lượng'], ['unit_price', 'Đơn giá'],
    ['processing', 'Xử lý đơn'], ['delivery', 'Giao hàng'], ['payment', 'Thanh toán'],
    ['carrier', 'Đơn vị kho vận'], ['waybill', 'Mã vận đơn'], ['cod_due', 'COD phải thu'],
  ],
  costs: [['code', 'Mã khoản chi'], ['date', 'Ngày phát sinh'], ['team_code', 'Mã Team'], ['employee_code', 'Mã nhân sự'], ['platform', 'Nền tảng'], ['account', 'Tài khoản quảng cáo'], ['amount', 'Chi phí'], ['note', 'Ghi chú']],
  settlements: [['code', 'Mã dòng chuyển tiền'], ['period', 'Kỳ chuyển tiền'], ['carrier', 'Đơn vị kho vận'], ['waybill', 'Mã vận đơn'], ['collected', 'COD báo thu'], ['shipping_fee', 'Phí giao'], ['storage_fee', 'Phí lưu kho'], ['return_fee', 'Phí hoàn'], ['other_fee', 'Khấu trừ khác'], ['received', 'Thực chuyển'], ['date', 'Ngày nhận tiền']],
}
export const STATES: Record<string, string[]> = {
  processing: ['Mới', 'Đã xác nhận', 'Đang xử lý', 'Hoàn tất', 'Đã hủy'],
  delivery: ['Chưa có dữ liệu giao hàng', 'Chưa giao', 'Đang giao', 'Giao thành công', 'Giao thất bại', 'Hoàn hàng', 'Đã hủy'],
  payment: ['Chưa thanh toán', 'Thanh toán một phần', 'Đã thanh toán', 'Đã hoàn tiền'],
}
export const FEES = ['shipping_fee', 'storage_fee', 'return_fee', 'other_fee'] as const
export const MONEY = ['cod_due', 'amount', 'unit_price', 'collected', ...FEES, 'received'] as const
export const LIMITS: Record<string, number> = { code: 100, line_code: 100, source: 80, customer_name: 160, customer_phone: 40, customer_address: 500, product: 200, platform: 80, account: 120, note: 500, carrier: 100, waybill: 100, period: 100 }

const MAX_MONEY = PyDecimal.of('9999999999999999.99')
const CENT = PyDecimal.of('0.01')

/** Python str() of a cell value read by openpyxl. */
function pyStr(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  if (value === true) return 'True'
  if (value === false) return 'False'
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : pyFloatStr(value)
  if (value instanceof Date) {
    const d = value
    const base = `${ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`
    return d.getUTCMilliseconds() ? `${base}.${String(d.getUTCMilliseconds()).padStart(3, '0')}000` : base
  }
  if (value instanceof PyDecimal) return value.toString()
  return String(value)
}

export function decimal(value: unknown, { optional = false, positive = false, signed = false }: { optional?: boolean; positive?: boolean; signed?: boolean } = {}): string | null {
  if (value === null || value === undefined || value === '') {
    if (optional) return null
    throw new PyValueError('Thiếu số tiền/số lượng.')
  }
  let number: PyDecimal
  try {
    number = PyDecimal.of(pyStr(value))
    if (!number.isFinite() || (number.lt(0) && !signed) || number.abs().gt(MAX_MONEY) || (positive && number.le(0)) || !number.eq(number.quantize(CENT))) throw new PyValueError('')
  } catch (e) {
    if (e instanceof PyInvalidOperation || e instanceof PyValueError) {
      throw new PyValueError('Số tiền/số lượng không hợp lệ; tối đa hai số thập phân, chỉ lợi nhuận được âm, không dùng dấu phân cách hàng nghìn.')
    }
    throw e
  }
  return number.quantize(CENT).toString()
}

export function day(value: unknown, optional = false): string | null {
  if ((value === null || value === undefined || value === '') && optional) return null
  if (value instanceof Date) return ymd(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate())
  try {
    return pyDateFromIso(pyStr(value))
  } catch {
    throw new PyValueError('Ngày cần định dạng YYYY-MM-DD hoặc ô ngày Excel.')
  }
}

/** First day of the month as ISO text. */
export function month_day(value: unknown): string {
  if (value instanceof Date) return ymd(value.getUTCFullYear(), value.getUTCMonth() + 1, 1)
  const text = pyStr(value)
  if (text.length !== 7 || text[4] !== '-') throw new PyValueError('Tháng cần định dạng YYYY-MM.')
  try {
    return pyDateFromIso(text + '-01')
  } catch {
    throw new PyValueError('Tháng cần định dạng YYYY-MM.')
  }
}

/** month: ISO date text (or a Date). */
export function performance_code(team: string, employee: string, month: string | Date): string {
  const m = month instanceof Date ? ymd(month.getUTCFullYear(), month.getUTCMonth() + 1, 1) : month
  return `${team}:${employee}:${m.slice(0, 7)}`
}

const casefold = (s: string) => s.toLowerCase().replace(/ß/g, 'ss')

/** [value, data_type == 'f'] of an exceljs cell, as openpyxl reads it. */
function cellOf(cell: ExcelJS.Cell | undefined): { value: unknown; formula: boolean } {
  if (!cell) return { value: null, formula: false }
  const v: any = cell.value
  if (v === null || v === undefined) return { value: null, formula: false }
  if (typeof v === 'object' && !(v instanceof Date)) {
    if ('formula' in v || 'sharedFormula' in v) return { value: '=' + (v.formula ?? v.sharedFormula ?? ''), formula: true }
    if ('richText' in v) return { value: v.richText.map((t: any) => t.text).join(''), formula: false }
    if ('error' in v) return { value: v.error, formula: false }
    if ('text' in v) return { value: typeof v.text === 'object' && v.text?.richText ? v.text.richText.map((t: any) => t.text).join('') : v.text, formula: false }
    return { value: String(v), formula: false }
  }
  return { value: v, formula: false }
}

function rowsOf(ws: ExcelJS.Worksheet): { value: unknown; formula: boolean }[][] {
  const out: { value: unknown; formula: boolean }[][] = []
  const maxRow = ws.rowCount, maxCol = ws.columnCount
  for (let r = 1; r <= maxRow; r++) {
    const row = ws.getRow(r), cells: { value: unknown; formula: boolean }[] = []
    for (let c = 1; c <= maxCol; c++) cells.push(cellOf(row.getCell(c)))
    out.push(cells)
  }
  return out
}

const sameRecord = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const ka = Object.keys(a), kb = Object.keys(b)
  return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && JSON.stringify(a[k]) === JSON.stringify(b[k]))
}

const UNREADABLE = 'Không đọc được mẫu XLSX. Cần sheet Du lieu và đúng các cột mẫu.'

export async function parse(data: Buffer | Uint8Array, filename: string, kind: string, ctx: any): Promise<[any[], any[]]> {
  if (!(kind in COLUMNS)) throw validationError('Loại dữ liệu không hợp lệ.')
  if (!filename.toLowerCase().endsWith('.xlsx') || data.length > 10 * 1024 * 1024) throw validationError('Chỉ nhận XLSX tối đa 10 MB.')
  const columns = COLUMNS[kind]
  let rows: { value: unknown; formula: boolean }[][]
  try {
    const archive = await JSZip.loadAsync(data)
    let total = 0, macro = false
    archive.forEach((path, f: any) => {
      total += f._data?.uncompressedSize ?? 0
      if (path.toLowerCase().includes('vbaproject')) macro = true
    })
    if (total > 50 * 1024 * 1024 || macro) throw new PyValueError('')
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(Buffer.from(data) as any)
    const sheet = book.getWorksheet('Du lieu')
    if (!sheet) throw new PyValueError('')
    if (sheet.rowCount > 5001 || sheet.columnCount > columns.length) throw validationError('Mẫu hỗ trợ tối đa 5.000 dòng và đúng các cột quy định.')
    const all = rowsOf(sheet)
    if (!all.length) throw new PyValueError('StopIteration')
    const header = all[0]
    const labels = columns.map(([, label]) => label)
    const got = header.map(c => pyStrip(truthyCell(c.value) ? pyStr(c.value) : ''))
    if (got.length !== labels.length || got.some((g, i) => g !== labels[i])) throw validationError('Cột không đúng mẫu phiên bản 1. Hãy tải mẫu mới.')
    rows = all.slice(1)
    for (const other of book.worksheets) {
      if (other.name === 'Du lieu') continue
      if (other.rowCount > 10000 || other.columnCount > 100) throw validationError('Sheet phụ vượt giới hạn hỗ trợ.')
      if (rowsOf(other).some(cells => cells.some(c => c.formula))) throw validationError('File có công thức ở sheet phụ. Dán giá trị trước khi nhập.')
    }
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw validationError(UNREADABLE)
  }
  const teams = new Map<string, any>()
  for (const t of ctx.teams ?? []) teams.set(casefold(t.code), t)
  const employees = new Map<string, any>()
  for (const e of ctx.employees ?? []) employees.set(casefold(e.code), e)
  const in_team = (code: string, team: any) => { // ADR-0168: the row of the file's Team for a person of two Teams
    const e = employees.get(casefold(code))
    return e && team ? person_in_team<any>(ctx.employees, e.uuid, team.uuid) : e
  }
  const records = new Map<string, any>(), errors: any[] = [], seen = new Set<string>()
  const keys = columns.map(([key]) => key)
  rows.forEach((cells, i) => {
    const index = i + 2
    if (cells.every(c => c.value === null)) return
    try {
      if (cells.some(c => c.formula)) throw new PyValueError('Không nhận công thức. Dán giá trị trước khi nhập.')
      const row: Record<string, any> = {}
      columns.forEach(([key], j) => { if (j < cells.length) row[key] = cells[j].value !== null ? pyStrip(pyStr(cells[j].value)) : '' })
      for (const [key, value] of Object.entries(row)) {
        if (value.length > (LIMITS[key] ?? 120)) throw new PyValueError(`${key}: vượt độ dài cho phép.`)
      }
      if (kind === 'performance') {
        const month = month_day(cells[0].value)
        const team = teams.get(casefold(pop(row, 'team_code')))
        const employee = in_team(row.employee_code, team)
        if (!team || !employee || employee.team_uuid !== team.uuid) throw new PyValueError('Mã Team/nhân sự chưa khớp hoặc ngoài Team được phép.')
        pop(row, 'month')
        Object.assign(row, {
          code: performance_code(team.uuid, employee.uuid, month), date: month, team_uuid: team.uuid, team_name: team.name,
          employee_uuid: employee.uuid, employee_name: employee.name, employee_code: employee.code,
        })
        for (const key of ['personal_sales', 'clearance_target', 'clearance_sales', 'clearance_profit', 'clearance_cost']) {
          row[key] = decimal(row[key], { optional: true, signed: key === 'clearance_profit' })
        }
        if (seen.has('s:' + row.code)) throw new PyValueError('Nhân sự/Team/tháng bị lặp trong file.')
        seen.add('s:' + row.code)
        records.set(row.code, row)
        return
      }
      if (!row.code) throw new PyValueError('Thiếu mã bản ghi ổn định.')
      const date_cell = cells[keys.indexOf('date')].value
      row.date = day(date_cell, kind === 'settlements')
      if (kind !== 'settlements') {
        const team = teams.get(casefold(pop(row, 'team_code')))
        const employee_code = pop(row, 'employee_code')
        const employee = employee_code ? in_team(employee_code, team) : null
        if (!team) throw new PyValueError('Mã Team chưa khớp hoặc ngoài phạm vi được phép.')
        if (employee_code && (!employee || employee.team_uuid !== team.uuid)) throw new PyValueError('Mã nhân sự chưa khớp hoặc không thuộc Team đã chọn.')
        Object.assign(row, { team_uuid: team.uuid, team_name: team.name, employee_uuid: employee ? employee.uuid : null, employee_name: employee ? employee.name : '' })
      }
      for (const key of MONEY) {
        if (key in row) row[key] = decimal(row[key], { optional: !['amount', 'unit_price'].includes(key) })
      }
      let unique: string
      if (kind === 'orders') {
        for (const [key, states] of Object.entries(STATES)) {
          if (!states.includes(row[key])) throw new PyValueError(`${key}: trạng thái chưa hỗ trợ. Xem sheet Hướng dẫn.`)
        }
        if (!row.source || !row.line_code || !row.product) throw new PyValueError('Thiếu nguồn, mã dòng hoặc sản phẩm.')
        if ((row.waybill && !row.carrier) || [',', ';', '\n'].some(x => row.waybill.includes(x))) throw new PyValueError('Cần đơn vị kho vận và một mã vận đơn/đơn.')
        const quantity = decimal(pop(row, 'quantity'), { positive: true })!
        if (PyDecimal.of(quantity).gt('9999999999.99')) throw new PyValueError('Số lượng vượt giới hạn.')
        const line = { code: pop(row, 'line_code'), product: pop(row, 'product'), quantity, unit_price: pop(row, 'unit_price') }
        unique = 't:' + JSON.stringify([row.code, line.code])
        if (seen.has(unique)) throw new PyValueError('Mã dòng bị lặp trong cùng đơn.')
        if (records.has(row.code)) {
          const previous = records.get(row.code)
          const head = Object.fromEntries(Object.entries(previous).filter(([k]) => k !== 'lines' && k !== 'value'))
          if (!sameRecord(head, row)) throw new PyValueError('Các dòng cùng đơn phải có cùng thông tin đơn, Team và vận đơn.')
          previous.lines.push(line)
        } else {
          records.set(row.code, { ...row, lines: [line] })
        }
      } else {
        unique = 's:' + row.code
        if (seen.has(unique)) throw new PyValueError('Mã bản ghi bị lặp trong file.')
        if (kind === 'costs' && (!row.platform || !row.account)) throw new PyValueError('Thiếu nền tảng hoặc tài khoản quảng cáo.')
        if (kind === 'settlements') {
          if (!['period', 'carrier', 'waybill'].every(k => row[k])) throw new PyValueError('Thiếu kỳ, kho vận hoặc mã vận đơn.')
          if (row.received !== null && row.date === null) throw new PyValueError('Có thực chuyển thì cần ngày nhận tiền.')
        }
        records.set(row.code, row)
      }
      seen.add(unique)
    } catch (e) {
      if (!(e instanceof PyValueError)) throw e
      errors.push({ row: index, message: e.message })
    }
  })
  for (const row of records.values()) {
    if (kind === 'orders') {
      try {
        let total = PyDecimal.of('0')
        for (const x of row.lines) total = total.add(PyDecimal.of(x.quantity).mul(PyDecimal.of(x.unit_price)))
        row.value = decimal(total.quantize(CENT, 'ROUND_HALF_UP'))
      } catch (e) {
        if (!(e instanceof PyValueError || e instanceof PyInvalidOperation)) throw e
        errors.push({ row: row.code, message: 'Tổng giá trị đơn vượt giới hạn hỗ trợ.' })
      }
    }
  }
  if (!records.size && !errors.length) errors.push({ row: 2, message: 'File chưa có dữ liệu.' })
  return [[...records.values()], errors]
}

function pop(row: Record<string, any>, key: string): any {
  if (!(key in row)) throw new PyValueError(`KeyError: '${key}'`)
  const v = row[key]
  delete row[key]
  return v
}

/** `c.value or ""` truthiness for a cell value. */
function truthyCell(v: unknown): boolean {
  return !(v === null || v === undefined || v === '' || v === 0 || v === false)
}

export function safe_cell(value: unknown): unknown {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string' && /^[=+\-@]/.test(pyLstrip(value))) return "'" + value
  return value
}

const colLetter = (n: number) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26) } return s }

/** Excel cell value for exceljs (PyDecimal / Decimal strings for clearance_profit become numbers). */
const xl = (v: unknown): any => (v instanceof PyDecimal ? Number(v.toString()) : v)

export async function workbook(columns: [string, string][], rows: Record<string, any>[], { ctx = null, kind = null }: { ctx?: any; kind?: string | null } = {}): Promise<Buffer> {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('Du lieu')
  sheet.addRow(columns.map(([, label]) => label))
  for (const row of rows) {
    sheet.addRow(columns.map(([key]) => key === 'clearance_profit' && row[key] !== null && row[key] !== undefined
      ? Number(PyDecimal.of(String(row[key])).toString())
      : xl(safe_cell(row[key]))))
  }
  columns.forEach((_c, i) => {
    const cell = sheet.getRow(1).getCell(i + 1)
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '00FFC400' } }
    cell.font = { bold: true, color: { argb: '00111111' } }
    sheet.getColumn(i + 1).width = 24
  })
  sheet.views = [{ state: 'frozen', xSplit: 0, ySplit: 1, topLeftCell: 'A2' }]
  sheet.autoFilter = `A1:${colLetter(Math.max(1, columns.length))}${Math.max(1, rows.length + 1)}`
  if (ctx) {
    const guide = book.addWorksheet('Hướng dẫn')
    const performance = kind === 'performance' || JSON.stringify(columns) === JSON.stringify(COLUMNS.performance)
    const texts = performance
      ? ['Tổng kết tháng • Tháng YYYY-MM • VND • Dữ liệu do Leader xác nhận', 'Dùng mã ERP, không ghép theo tên. Một dòng cho mỗi Team/nhân sự/tháng.', 'Ô trống là chưa có dữ liệu, số 0 là giá trị thật; chỉ lợi nhuận gộp được âm.', 'Mục tiêu không tự tính 5%. Sửa mục tiêu cần lý do; tháng kết thúc chỉ CEO.', 'Xác nhận nhập là phát hành. Dán giá trị, không dùng công thức.']
      : ['MRECRM • Mẫu phiên bản 1 • VND • Ngày YYYY-MM-DD', 'Không đổi tên cột hoặc sheet Du lieu. Dán giá trị, không dùng công thức.', 'Một mã đơn cần đủ tất cả dòng sản phẩm trong lần cập nhật; bản xem trước nêu rõ phần thay thế.', 'Mã bản ghi phải ổn định giữa các lần nhập. Ô tiền COD/phí trống nghĩa là chưa có dữ liệu; số 0 nghĩa là không phát sinh.', ...Object.entries(STATES).map(([key, values]) => `${key}: ${values.join(', ')}`)]
    for (const text of texts) guide.addRow([text])
    guide.getColumn(1).width = 110
    guide.eachRow(row => { row.getCell(1).alignment = { wrapText: true } })
    let refs = book.addWorksheet('Danh mục Team')
    refs.addRow(['Mã Team', 'Tên Team'])
    for (const t of ctx.teams ?? []) refs.addRow([xl(safe_cell(t.code)), xl(safe_cell(t.name))])
    refs = book.addWorksheet('Danh mục nhân sự')
    refs.addRow(['Mã nhân sự', 'Họ tên', 'Mã Team'])
    const codes = new Map<string, string>((ctx.teams ?? []).map((t: any) => [t.uuid, t.code]))
    for (const e of ctx.employees ?? []) refs.addRow([xl(safe_cell(e.code)), xl(safe_cell(e.name)), xl(safe_cell(codes.get(e.team_uuid) ?? ''))])
  }
  return Buffer.from(await book.xlsx.writeBuffer())
}
