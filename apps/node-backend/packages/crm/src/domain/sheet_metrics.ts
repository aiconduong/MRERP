// Port of crm_domain/sheet_metrics.py: explicitly published Sheet values, isolated from transactional orders/costs.
// Dates travel as ISO text ('YYYY-MM-DD'); `period` is a list of ISO dates (Python: list of date).
// Decimal arithmetic goes through PyDecimal so str()/format(x, 'f') output (trailing zeros) matches Python.
import { one_team, own_teams } from './people_teams.js'
import JSZip from 'jszip'
import ExcelJS from 'exceljs'
import { ApiError, MSG, atomic, boolField, charField, choiceField, currentDb, dateField, formList, notFound, now, permissionDenied, uuidField, validationError } from '@mrerp/core'
import type { Errors } from '@mrerp/core'
import { PyDecimal, pyFloatStr } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { PyValueError, addDays, drfUtc, pyCsvRead, pyCsvWrite, pyDateFromIso, pyFirstLine, pyInt, pyIsoUtc, pyStrip, validYmd, ymd } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { create, save } from './models.js'
import * as ratios from './report_ratios.js'
import { record_publication } from './report_publication.js'
import { Conflict } from './services.js'
import type { ImportBatch } from './models.js'

const PREC = 40

/** services.Conflict (APIException, 409). */
export const conflict = (detail?: string) => Conflict(detail)

const isNone = (v: unknown) => v === null || v === undefined
/** Python truthiness. */
export const truthy = (v: unknown): boolean => {
  if (v === null || v === undefined || v === false || v === 0 || v === '' || (typeof v === 'number' && Number.isNaN(v))) return false
  if (Array.isArray(v)) return v.length > 0
  if (v instanceof Map || v instanceof Set) return v.size > 0
  if (typeof v === 'object') return Object.keys(v as object).length > 0
  return true
}
/** dict.get(key, default) */
const get = (o: any, k: string, d: unknown = null) => (o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : d)
const dec = (v: unknown) => PyDecimal.of(typeof v === 'number' ? (Number.isInteger(v) ? String(v) : pyFloatStr(v)) : String(v))
const keysOf = (teams: Record<string, unknown> | string[]) => (Array.isArray(teams) ? teams : Object.keys(teams))

/** WriteLock.objects.select_for_update().get(pk=1) */
async function lock_writes(): Promise<void> {
  const r = await currentDb().query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
  if (!r.rows.length) throw new Error('WriteLock matching query does not exist.')
}

export interface SheetUpload { name?: string; filename?: string; size?: number; data: Buffer | Uint8Array }
const isUpload = (v: any): v is SheetUpload => !!v && typeof v === 'object' && (Buffer.isBuffer(v.data) || v.data instanceof Uint8Array)

/**
 * SheetInput serializer (validated_data). Field order: kind, team_uuid, employee_uuid, sources, orders_file,
 * costs_file, orders_tsv, costs_tsv, orders_empty, costs_empty, mapping, from, to.
 * Files: pass UploadedFile objects ({filename|name, data}) under orders_file / costs_file.
 */
export function SheetInput(data: any) {
  const errors: Errors = {}
  const kind = choiceField(data, 'kind', errors, ['sheet_metrics'] as const)
  const team_uuid = uuidField(data, 'team_uuid', errors)
  const employee_uuid = uuidField(data, 'employee_uuid', errors, { required: false })
  // DRF ListField reads QueryDict.getlist for form/multipart (sources=orders&sources=costs -> both).
  let sourcesData = data
  const sourceList = formList(data, 'sources')
  if (sourceList !== undefined) sourcesData = sourceList.length ? { ...data, sources: sourceList } : {}
  else if (data && typeof data.sources === 'string') sourcesData = { ...data, sources: [data.sources] }
  const sources = (() => {
    const v = sourcesData?.sources
    if (sourcesData && Object.prototype.hasOwnProperty.call(sourcesData, 'sources') && !Array.isArray(v) && v !== null) {
      const t = typeof v === 'object' ? 'dict' : typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float') : typeof v === 'boolean' ? 'bool' : 'str'
      errors.sources = [MSG['ListField.not_a_list'].replace('{input_type}', t)]
      return undefined
    }
    if (sourcesData && Object.prototype.hasOwnProperty.call(sourcesData, 'sources') && v === null) { errors.sources = [MSG['ListField.null']]; return undefined }
    if (!sourcesData || !Object.prototype.hasOwnProperty.call(sourcesData, 'sources')) return ['orders', 'costs']
    if (!v.length) { errors.sources = [MSG['ListField.empty']]; return undefined }
    const itemErrors: Errors = {}, out: string[] = []
    v.forEach((x: unknown, i: number) => { const r = choiceField({ [i]: x }, String(i), itemErrors, ['orders', 'costs'] as const); if (r !== undefined && r !== null) out.push(r) })
    if (Object.keys(itemErrors).length) { errors.sources = itemErrors; return undefined }
    return out
  })()
  const file = (name: string) => {
    if (!data || !Object.prototype.hasOwnProperty.call(data, name) || data[name] === undefined) return undefined
    const v = data[name]
    if (v === null) { errors[name] = [MSG['FileField.null']]; return undefined }
    if (v === '') return undefined
    if (!isUpload(v)) { errors[name] = [MSG['FileField.invalid']]; return undefined }
    if (!(v.filename ?? v.name)) { errors[name] = [MSG['FileField.no_name']]; return undefined }
    if (!v.data.length) { errors[name] = [MSG['FileField.empty']]; return undefined }
    return v
  }
  const orders_file = file('orders_file')
  const costs_file = file('costs_file')
  const orders_tsv = charField(data, 'orders_tsv', errors, { allowBlank: true, default: '', maxLength: 2_000_000, trim: false })
  const costs_tsv = charField(data, 'costs_tsv', errors, { allowBlank: true, default: '', maxLength: 2_000_000, trim: false })
  const orders_empty = boolField(data, 'orders_empty', errors, { default: false })
  const costs_empty = boolField(data, 'costs_empty', errors, { default: false })
  const mapping = (() => {
    if (!data || !Object.prototype.hasOwnProperty.call(data, 'mapping')) return {}
    const v = data.mapping
    if (v === null) { errors.mapping = [MSG['DictField.null']]; return undefined }
    if (typeof v !== 'object' || Array.isArray(v)) {
      const t = Array.isArray(v) ? 'list' : typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float') : typeof v === 'boolean' ? 'bool' : 'str'
      errors.mapping = [MSG['DictField.not_a_dict'].replace('{input_type}', t)]
      return undefined
    }
    const itemErrors: Errors = {}, out: Record<string, string> = {}
    for (const [k, x] of Object.entries(v)) { const r = uuidField({ [k]: x }, k, itemErrors); if (typeof r === 'string') out[k] = r }
    if (Object.keys(itemErrors).length) { errors.mapping = itemErrors; return undefined }
    return out
  })()
  const from = dateField(data, 'from', errors)
  const to = dateField(data, 'to', errors)
  if (Object.keys(errors).length) throw validationError(errors)
  const out: Record<string, any> = { kind, team_uuid, sources, orders_tsv, costs_tsv, orders_empty, costs_empty, mapping, from, to }
  if (employee_uuid !== undefined) out.employee_uuid = employee_uuid
  if (orders_file !== undefined) out.orders_file = orders_file
  if (costs_file !== undefined) out.costs_file = costs_file
  return out
}

export function writer(ctx: any): void {
  if (!['ceo', 'accountant'].includes(ctx?.role)) throw permissionDenied('Chỉ CEO/Kế toán được nhập và đọc nguồn Sheet.')
}

/** dates(start, end) -> list of ISO dates in one calendar month. */
export function dates(start: unknown, end: unknown): string[] {
  let a: string, b: string
  try {
    a = pyDateFromIso(start); b = pyDateFromIso(end)
  } catch {
    throw validationError('Chọn ngày bắt đầu/kết thúc hợp lệ.')
  }
  if (a > b || a.slice(0, 7) !== b.slice(0, 7)) throw validationError('Kỳ phải nằm trong cùng một tháng lịch.')
  const out: string[] = []
  for (let d = a; d <= b; d = addDays(d, 1)) out.push(d)
  return out
}

/** Vietnamese-locale money text -> Decimal (ValueError on bad input). */
export function money(raw: string): PyDecimal {
  raw = pyStrip(raw).replace(/ /g, '')
  // Explicit Vietnamese locale: dot groups thousands, comma separates decimals.
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,6})?$/.test(raw)) throw new PyValueError('Tiền phải là số Việt Nam không âm, tối đa 6 số lẻ.')
  const n = PyDecimal.of(raw.replace(/\./g, '').replace(/,/g, '.'))
  if (n.ge('1e18')) throw new PyValueError('Số tiền vượt giới hạn 18 chữ số nguyên.')
  return n
}

export function parse_tsv(raw: string, empty: boolean, kind: string, period: string[], person: any = null): [any[], any[], string[]] {
  if (empty) {
    if (pyStrip(raw)) throw validationError('Đã chọn không phát sinh nhưng vẫn có dữ liệu dán.')
    return [[], [], []]
  }
  if (!pyStrip(raw)) throw validationError('Dán đủ hai nguồn hoặc chọn Không phát sinh cho nguồn trống.')
  const lines = pyCsvRead(raw, '\t')
  const header = (lines.shift() ?? []).map(c => pyStrip(c).replace(/^﻿+/, ''))
  const expected = ['Ngày', ...(person ? [] : ['Mã nhân sự']), kind === 'orders' ? 'Doanh số' : 'CPQC']
  if (header.length !== expected.length || header.some((h, i) => h !== expected[i])) {
    throw validationError('Sai tiêu đề. Nhập theo người dùng hai cột Ngày và Doanh số/CPQC; nhập Team dùng thêm Mã nhân sự.')
  }
  if (lines.length > 20_000) throw validationError('Mỗi nguồn tối đa 20.000 dòng.')
  const rows: any[] = [], errors: any[] = [], warnings: string[] = []
  const year0 = Number(period[0].slice(0, 4))
  lines.forEach((cellsIn, idx) => {
    const i = idx + 2
    let cells = cellsIn
    if (!cells.some(c => pyStrip(c))) return
    let parsed: string | null = null
    try {
      if (person && cells.length !== 2) throw new PyValueError('Chỉ nhận đúng hai cột.')
      if (person && cells.length === 2) cells = [cells[0], person.code, cells[1]]
      if (cells.length !== 3 || (person && header.length !== 2)) throw new PyValueError('Chỉ nhận đúng ba cột, không lưu cột khác.')
      const [d, code, value] = cells.map(v => pyStrip(v))
      if (!code || code.length > 100) throw new PyValueError('Thiếu mã nhân sự hoặc mã quá dài.')
      if (d.includes('/')) {
        const parts = d.split('/')
        if (parts.length === 2) {
          parts.push(String(year0))
          warnings.push(`${kind} dòng ${i}: dùng năm ${year0}.`)
        }
        if (parts.length !== 3) throw new PyValueError('not enough values to unpack')
        const [day, month, year] = parts.map(pyInt)
        if (!validYmd(year, month, day)) throw new PyValueError('day is out of range for month')
        parsed = ymd(year, month, day)
      } else {
        parsed = pyDateFromIso(d)
      }
      if (!period.includes(parsed)) throw new PyValueError('Ngày ngoài kỳ đã chọn.')
      rows.push({ date: parsed, code, amount: money(value).toString(), kind })
    } catch (e) {
      if (!(e instanceof PyValueError || e instanceof TypeError)) throw e
      errors.push({ row: `${kind}:${i}`, message: parsed !== null && !period.includes(parsed) ? 'Ngày nằm ngoài kỳ đã chọn.' : 'Sai ngày, mã, số tiền hoặc số cột; kiểm tra theo mẫu.' })
    }
  })
  if (!rows.length && !errors.length) errors.push({ row: kind, message: 'Nguồn không có dòng: chọn Không phát sinh nếu đã kiểm tra.' })
  const counts = new Map<string, number>()
  for (const r of rows) { const k = JSON.stringify([r.date, r.code, r.amount]); counts.set(k, (counts.get(k) ?? 0) + 1) }
  let duplicates = 0
  for (const n of counts.values()) if (n > 1) duplicates += n - 1
  if (duplicates) warnings.push(`${kind}: ${duplicates} dòng trùng hoàn toàn vẫn được tính. Kiểm tra trước khi xác nhận.`)
  return [rows, errors, warnings]
}

/** {date: batch_id} of the published Team days in the period. */
export async function baseline(team: string, period: string[]): Promise<Record<string, string>> {
  const r = await currentDb().query<{ date: string; batch_id: string }>(
    'SELECT date, batch_id FROM crm_domain_sheetday WHERE date = ANY($1::date[]) AND team_uuid = $2', [period, team])
  const out: Record<string, string> = {}
  for (const row of r.rows) out[String(row.date)] = String(row.batch_id)
  return out
}

export function totals(people: any[]): { count: number | null; value: string | null; ad_cost: string | null } {
  const out: any = {}
  for (const key of ['count', 'value', 'ad_cost']) {
    if (people.some(p => isNone(get(p, key)))) out[key] = null
    else if (key === 'count') out[key] = people.reduce((s, p) => s + Number(p[key]), 0)
    else out[key] = people.reduce((s: PyDecimal, p) => s.add(dec(p[key]), PREC), PyDecimal.of('0')).toString()
  }
  return out
}

const GENERIC_FILE_ERROR = 'Không đọc được file. Dùng mẫu XLSX/CSV/TSV hợp lệ, mã hóa UTF-8.'

/** openpyxl-like value of an exceljs cell: [value, isFormula]. */
export function cell_value(cell: ExcelJS.Cell | undefined): [unknown, boolean] {
  if (!cell) return [null, false]
  const v: any = cell.value
  if (v === null || v === undefined) return [null, false]
  if (typeof v === 'object' && !(v instanceof Date)) {
    if ('formula' in v || 'sharedFormula' in v) return [v.result ?? null, true]
    if ('richText' in v) return [v.richText.map((t: any) => t.text).join(''), false]
    if ('error' in v) return [v.error, false]
    if ('text' in v) return [typeof v.text === 'object' && v.text?.richText ? v.text.richText.map((t: any) => t.text).join('') : v.text, false]
    return [String(v), false]
  }
  return [v, false]
}

/** Rows of a worksheet as openpyxl read-only iter_rows() yields them: rows 1..max_row, padded to max_column. */
export function sheet_rows(ws: ExcelJS.Worksheet): ExcelJS.Cell[][] {
  const maxRow = ws.rowCount, maxCol = ws.columnCount
  const out: ExcelJS.Cell[][] = []
  for (let r = 1; r <= maxRow; r++) {
    const row = ws.getRow(r), cells: ExcelJS.Cell[] = []
    for (let c = 1; c <= maxCol; c++) cells.push(row.getCell(c))
    out.push(cells)
  }
  return out
}

const isoOfDate = (d: Date) => ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())

/** Read only the allowed tabular values; never persist the original workbook. Returns TSV text. */
export async function file_text(upload: SheetUpload): Promise<string> {
  const data = Buffer.from(upload.data)
  if ((upload.size ?? data.length) > 2_000_000) throw validationError('File tối đa 2 MB.')
  const name = String(upload.name ?? upload.filename ?? '').toLowerCase()
  try {
    let values: string[][]
    if (name.endsWith('.xlsx')) {
      const archive = await JSZip.loadAsync(data)
      let total = 0
      archive.forEach((_p, f: any) => { total += f._data?.uncompressedSize ?? 0 })
      if (total > 20_000_000) throw validationError('File giải nén quá lớn.')
      const wb = new ExcelJS.Workbook()
      await wb.xlsx.load(data as any)
      const sheets = wb.worksheets.filter(ws => (ws.state ?? 'visible') === 'visible')
      if (sheets.length !== 1) throw validationError('Mẫu chỉ có một sheet hiển thị.')
      values = []
      for (const row of sheet_rows(sheets[0])) {
        if (values.length > 20_000 || row.length > 3) throw validationError('File vượt số dòng/cột của mẫu.')
        const parsed = row.map(cell_value)
        if (parsed.some(([, f]) => f)) throw validationError('File có công thức. Hãy copy và dán giá trị vào mẫu trước khi nhập.')
        values.push(parsed.map(([value]) => {
          if (value instanceof Date) return isoOfDate(value)
          if (typeof value === 'number') return PyDecimal.of(Number.isInteger(value) ? String(value) : pyFloatStr(value)).toFixedPy().replace('.', ',')
          if (typeof value === 'boolean') return value ? 'True' : 'False'
          return value === null || value === undefined ? '' : String(value)
        }))
      }
    } else if (name.endsWith('.csv') || name.endsWith('.tsv')) {
      let raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
      if (raw.startsWith('﻿')) raw = raw.slice(1)
      const first = pyFirstLine(raw)
      if (first === undefined) throw new Error('IndexError: list index out of range')
      const delimiter = name.endsWith('.tsv') || first.includes('\t') ? '\t' : first.includes(';') ? ';' : ','
      values = pyCsvRead(raw, delimiter)
    } else {
      throw validationError('Chọn file .xlsx, .csv hoặc .tsv theo mẫu.')
    }
    return pyCsvWrite(values, '\t', '\n')
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw validationError(GENERIC_FILE_ERROR)
  }
}

export function difference(after: Record<string, any>, before: Record<string, any>): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  for (const k of Object.keys(before)) {
    out[k] = !isNone(before[k]) && !isNone(after[k]) ? dec(after[k]).sub(dec(before[k]), PREC).toString() : null
  }
  return out
}

const nowMs = () => now().getTime()
const tsMs = (v: Date | string | null | undefined): number => {
  if (v === null || v === undefined) return NaN
  if (v instanceof Date) return v.getTime()
  return Date.parse(pyIsoUtc(v))
}

export async function preview_sheet(data: any, ctx: any) {
  writer(ctx)
  const v = SheetInput(data)
  const period = dates(data?.from, data?.to)
  const team = (ctx.teams ?? []).find((t: any) => t.uuid === String(v.team_uuid))
  if (!team) throw permissionDenied('Team ngoài phạm vi hiện tại.')
  let person: any = null
  if (v.employee_uuid) {
    person = (ctx.employees ?? []).find((e: any) => e.uuid === String(v.employee_uuid) && e.team_uuid === team.uuid) ?? null
    if (!person) throw permissionDenied('Nhân sự không thuộc Team được chọn hoặc ngoài phạm vi hiện tại.')
  }
  const sources: string[] = [...new Set<string>(v.sources)]
  if (!person && !(sources.length === 2 && sources.includes('orders') && sources.includes('costs'))) throw validationError('Nhập cả Team phải đủ hai nguồn.')
  let rows: any[] = [], errors: any[] = [], warnings: string[] = []
  for (const kind of sources) {
    let raw: string = v[`${kind}_tsv`]
    if (v[`${kind}_file`]) {
      if (pyStrip(raw)) throw validationError('Mỗi nguồn chỉ chọn file hoặc dán dữ liệu.')
      raw = await file_text(v[`${kind}_file`])
    }
    const [r, e, w] = parse_tsv(raw, v[`${kind}_empty`], kind, period, person)
    rows = rows.concat(r); errors = errors.concat(e); warnings = warnings.concat(w)
  }
  const people = new Map<string, any>()
  for (const e of one_team(ctx.employees ?? [], team.uuid)) people.set(e.uuid, e)
  const { source_references } = await import('./campaign_identity.js')
  const by_code = new Map<string, any[]>()
  // Source identifiers (for example an Ads campaign prefix) remain independent
  // of the current HR/attendance code. Reuse only verified UUID bindings.
  for (const e of await source_references([...people.values()])) {
    if (!by_code.has(e.code)) by_code.set(e.code, [])
    by_code.get(e.code)!.push(e)
  }
  const mapping: Record<string, any> = {}, unmapped: string[] = []
  for (const code of [...new Set(rows.map(r => r.code as string))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const candidates = by_code.get(code) ?? []
    const matched = person || (Object.prototype.hasOwnProperty.call(v.mapping, code)
      ? people.get(String(v.mapping[code])) ?? null
      : candidates.length === 1 ? candidates[0] : null)
    if (!matched) unmapped.push(code)
    else mapping[code] = matched
  }
  let roster = new Map<string, any>()
  for (const e of people.values()) if (e.team_uuid === team.uuid) roster.set(e.uuid, e)
  for (const p of Object.values(mapping)) roster.set(p.uuid, p)
  if (person) roster = new Map([[person.uuid, person]])
  const daily: Record<string, Map<string, any>> = {}
  for (const d of period) {
    const m = new Map<string, any>()
    for (const [uid, p] of roster) m.set(uid, { employee_uuid: uid, employee_code: p.code, name: p.name, count: 0, value: '0', ad_cost: '0' })
    daily[d] = m
  }
  for (const row of rows) {
    if (!(row.code in mapping)) continue
    const p = daily[row.date].get(mapping[row.code].uuid)
    const field = row.kind === 'orders' ? 'value' : 'ad_cost'
    p[field] = dec(p[field]).add(dec(row.amount), PREC).toString()
    p.count += row.kind === 'orders' ? 1 : 0
  }
  const published: Record<string, any[]> = {}
  for (const [day, p] of Object.entries(daily)) published[day] = [...p.values()]
  const batch = await atomic(async () => {
    await lock_writes()
    const old = (await currentDb().query<{ date: string; people: any[] }>(
      'SELECT id, team_uuid, date, people, batch_id FROM crm_domain_sheetday WHERE date = ANY($1::date[]) AND team_uuid = $2', [period, team.uuid])).rows
    const before_people = old.flatMap(d => d.people.filter((p: any) => !person || p.employee_uuid === person.uuid))
    if (person) {
      const old_by_day = new Map(old.map(d => [String(d.date), d]))
      for (const [day, ps] of Object.entries(published)) {
        const prior = old_by_day.has(day) ? (old_by_day.get(day)!.people.find((p: any) => p.employee_uuid === person.uuid) ?? {}) : {}
        for (const [field, source] of [['count', 'orders'], ['value', 'orders'], ['ad_cost', 'costs']] as const) {
          if (!sources.includes(source)) ps[0][field] = get(prior, field)
        }
      }
    }
    const before = before_people.length >= period.length ? totals(before_people) : { count: null, value: null, ad_cost: null }
    const after = totals(Object.values(published).flat())
    const result = {
      from: period[0], to: period[period.length - 1], team,
      mapping, unmapped, warnings, employee: person, sources,
      days: published, before, after,
      delta: difference(after, before),
    }
    const created = now()
    const fields = {
      kind: 'sheet_metrics', actor_uuid: ctx.employee_uuid, filename: 'Sheet TSV', storage_key: '', sha256: '',
      expires_at: new Date(nowMs() + 90 * 86400000), rows, errors, team_uuids: [team.uuid],
      baseline: await baseline(team.uuid, period), result,
    }
    const saved = await create('ImportBatch', { ...fields, created_at: created })
    // Python returns the in-memory instance: keep the Python dict order of rows/errors/result.
    return { ...saved, ...fields, created_at: created, purged_at: null, committed_at: null, version: 1 } as any
  })
  return sheet_payload(batch, ctx)
}

export function sheet_payload(batch: ImportBatch | any, ctx: any) {
  writer(ctx)
  const allowed = new Set((ctx.teams ?? []).map((t: any) => t.uuid))
  if (!(batch.team_uuids ?? []).every((t: string) => allowed.has(t))) throw permissionDenied('Team ngoài phạm vi hiện tại.')
  const available = !batch.purged_at && tsMs(batch.expires_at) > nowMs()
  return {
    uuid: String(batch.uuid), kind: batch.kind, version: batch.version, errors: batch.errors,
    committed_at: drfUtc(batch.committed_at), result: batch.result,
    source_available: available,
    rows: available ? batch.rows : [],
  }
}

const sameDict = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const ka = Object.keys(a ?? {}), kb = Object.keys(b ?? {})
  return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && JSON.stringify(a[k]) === JSON.stringify(b[k]))
}

export async function commit_sheet(pk: string, data: any, ctx: any) {
  writer(ctx)
  return atomic(async () => {
    await lock_writes()
    const batch: any = (await currentDb().query(
      'SELECT * FROM crm_domain_importbatch WHERE uuid = $1 AND kind = $2 FOR UPDATE', [pk, 'sheet_metrics'])).rows[0]
    if (!batch) throw notFound('No ImportBatch matches the given query.')
    sheet_payload(batch, ctx)
    if (batch.committed_at) return sheet_payload(batch, ctx)
    if (get(data, 'version') !== batch.version) throw conflict('Phiên bản đã thay đổi. Xem trước lại.')
    if (get(data, 'complete') !== true || truthy(batch.errors) || truthy(batch.result.unmapped)) {
      throw validationError('Sửa lỗi và xác nhận đầy đủ nguồn đã chọn trước khi phát hành.')
    }
    if (tsMs(batch.expires_at) <= nowMs()) throw validationError('Nguồn hết hạn; hãy tạo preview mới.')
    const r = batch.result
    const current = new Set((ctx.employees ?? []).map((e: any) => e.uuid))
    if (Object.values(r.days as Record<string, any[]>).some(ps => ps.some(p => !current.has(p.employee_uuid)))) throw conflict('Tham chiếu nhân sự đã đổi. Xem trước lại.')
    if (truthy(get(r, 'employee')) && !(ctx.employees ?? []).some((e: any) => e.uuid === r.employee.uuid && e.team_uuid === r.team.uuid)) {
      throw conflict('Nhân sự đã chuyển Team. Xem trước lại.')
    }
    const period = dates(r.from, r.to)
    if (!sameDict(await baseline(r.team.uuid, period), batch.baseline)) throw conflict('Kỳ đã được người khác cập nhật. Xem trước lại.')
    const reason = pyStrip(String(get(data, 'reason', '') ?? 'None'))
    if (reason.length > 2000 || (truthy(batch.baseline) && !reason)) throw validationError('Thay thế số liệu cần lý do (tối đa 2.000 ký tự).')
    for (const [day, ps] of Object.entries(r.days as Record<string, any[]>)) {
      let publication: any[] = []
      let prior: any
      if (truthy(get(r, 'employee'))) {
        const previous: any = (await currentDb().query(
          'SELECT * FROM crm_domain_sheetday WHERE team_uuid = $1 AND date = $2 ORDER BY id ASC LIMIT 1', [r.team.uuid, day])).rows[0]
        publication = previous ? previous.people.filter((p: any) => p.employee_uuid !== r.employee.uuid) : []
        prior = previous ? (previous.people.find((p: any) => p.employee_uuid === r.employee.uuid) ?? {}) : {}
      } else {
        prior = {}
      }
      for (const p of ps) {
        const metadata: Record<string, any> = { ...(get(prior, 'sources', {}) as object) }
        for (const source of get(r, 'sources', ['orders', 'costs']) as string[]) {
          metadata[source] = { batch_uuid: String(batch.uuid), published_at: pyIsoUtc(now()) }
        }
        publication.push({ ...p, sources: metadata })
      }
      await update_or_create_day(r.team.uuid, day, batch.uuid, publication)
    }
    batch.committed_at = now(); batch.version += 1
    batch.result = { ...r, reason }
    await save('ImportBatch', batch, { update_fields: ['committed_at', 'version', 'result'] })
    await create('Audit', {
      actor_uuid: ctx.employee_uuid, action: 'sheet.publish', kind: batch.kind, object_uuid: batch.uuid, before: batch.baseline,
      after: { from: r.from, to: r.to, totals: r.after, reason },
    })
    await record_publication('sheet', batch.uuid, r.from, r.to)
    return sheet_payload(batch, ctx)
  })
}

/** SheetDay.objects.update_or_create(team_uuid=..., date=..., defaults={'batch': ..., 'people': ...}) */
export async function update_or_create_day(team: string, day: string, batch: string, people: any[]): Promise<void> {
  const db = currentDb()
  const found = (await db.query<{ id: number }>('SELECT id FROM crm_domain_sheetday WHERE team_uuid = $1 AND date = $2 FOR UPDATE', [team, day])).rows[0]
  if (found) {
    await db.query('UPDATE crm_domain_sheetday SET team_uuid = $1, date = $2, people = $3::jsonb, batch_id = $4 WHERE id = $5', [team, day, JSON.stringify(people), batch, found.id])
  } else {
    await db.query('INSERT INTO crm_domain_sheetday (team_uuid, date, people, batch_id) VALUES ($1, $2, $3::jsonb, $4)', [team, day, JSON.stringify(people), batch])
  }
}

/** uuid.UUID(text) validation: ValueError for anything but 32 hex digits (hyphens, braces, urn:uuid: allowed). */
function validUuid(text: string): boolean {
  const hex = text.replace(/urn:/g, '').replace(/uuid:/g, '').replace(/^[{}]+|[{}]+$/g, '').replace(/-/g, '')
  return /^[0-9a-fA-F]{32}$/.test(hex)
}

/** by_unit (permission audit 18/12/2026): keep only the people of the selected or the viewer's own Ads unit (ADR-0092).
 * report_cpqc leaves it off: it needs every person first and narrows by itself. */
export async function report_sheet(params: Record<string, any>, ctx: any, details: any = true, { by_unit = false }: { by_unit?: boolean } = {}) {
  const period = dates(params?.from, params?.to)
  let teams: Record<string, any> = {}
  for (const t of ctx.teams ?? []) teams[t.uuid] = t
  if (ctx.role === 'ads' && !ctx.team_read_access) teams = Object.fromEntries(Object.entries(teams).filter(([k]) => own_teams(ctx).includes(k)))
  const selected = params?.team
  if (selected) {
    if (!(selected in teams)) throw permissionDenied('Team ngoài phạm vi báo cáo.')
    teams = { [selected]: teams[selected] }
  }
  const employee = params?.employee
  if (employee && !validUuid(String(employee))) throw validationError('Mã nhân sự không hợp lệ.')
  // One SELECT obtains both coverage and values from the same committed DB snapshot.
  // Only the batch publication time is read here, not the whole import batch.
  let records = (await currentDb().query<{ team_uuid: string; date: string; people: any[]; batch_id: string; committed_at: string }>(
    `SELECT d.id, d.team_uuid, d.date, d.people, d.batch_id, b.committed_at
       FROM crm_domain_sheetday d INNER JOIN crm_domain_importbatch b ON (d.batch_id = b.uuid)
      WHERE d.date = ANY($1::date[]) AND d.team_uuid = ANY($2::uuid[])`, [period, Object.keys(teams)])).rows
  const refs: any[] = 'performance_employees' in ctx ? ctx.performance_employees : ctx.employees
  if (employee) {
    const historical = new Set(records.filter(r => r.people.some((p: any) => p.employee_uuid === employee)).map(r => String(r.team_uuid)))
    const current_team = new Set(refs.filter((e: any) => e.uuid === employee).map((e: any) => e.team_uuid))
    teams = Object.fromEntries(Object.entries(teams).filter(([k]) => historical.has(k) || current_team.has(k)))
    if (!Object.keys(teams).length) throw validationError('Nhân sự không có dữ liệu hoặc tham chiếu trong Team đã chọn.')
    records = records.filter(r => String(r.team_uuid) in teams)
  }
  const { report_display_references } = await import('./campaign_identity.js')
  const identities: Record<string, any> = await report_display_references(refs)
  const { person_in_unit, selected_unit } = await import('./ads_units.js')
  const units: Record<string, string> = {}
  if (by_unit) for (const id of Object.keys(teams)) units[id] = selected_unit(ctx, id, selected ? params?.unit : null)
  const in_unit = (team: string, person: unknown) => !units[team] || person_in_unit(ctx, team, units[team], person)
  const daily: any[] = [], people = new Map<string, any>()
  for (const r of records) {
    for (const p of r.people) {
      if ((employee && p.employee_uuid !== employee) || !in_unit(String(r.team_uuid), p.employee_uuid)) continue
      const key = `${r.team_uuid}/${p.employee_uuid}`
      // A month-independent verified campaign alias supplies the label.
      // Preserve the recorded UUID and Team; never move historical amounts.
      const ref = identities[p.employee_uuid]
      const name = ref ? ref.name : p.name
      const code = ref ? ref.code : p.employee_code
      const identity = { key, team_uuid: String(r.team_uuid), employee_uuid: p.employee_uuid, name: name + ' · ' + teams[String(r.team_uuid)].name, employee_code: code }
      people.set(key, identity)
      daily.push({ ...p, ...identity, date: String(r.date), version: String(r.batch_id), published_at: pyIsoUtc(r.committed_at) })
    }
  }
  // ERP supplies the current roster even before any Sheet publication exists.
  // Historical rows stay on their recorded Team; never reassign their amounts.
  const daily_keys = new Set(daily.map(p => `${p.key}\u0000${p.date}`))
  // User 26/11/2026: someone who joined after the period is not listed in it (an empty row in older months).
  // A wrong join day never hides money: a person with Sheet rows or Webcake sales in the period stays.
  const last = period[period.length - 1]
  const late = new Set<string>(refs.filter((e: any) => truthy(e.joined_on) && e.joined_on > last).map((e: any) => e.uuid))
  if (late.size) {
    for (const p of people.values()) late.delete(p.employee_uuid)
    const sold = await currentDb().query<{ employee_uuid: string }>(
      `SELECT b.employee_uuid FROM crm_domain_webcakereportorder o INNER JOIN crm_domain_webcakereportbinding b ON (o.binding_id = b.id)
        WHERE b.employee_uuid = ANY($1::uuid[]) AND o.date BETWEEN $2 AND $3`, [[...late], period[0], last])
    for (const s of sold.rows) late.delete(String(s.employee_uuid))
  }
  for (const e0 of refs) {
    if (late.has(e0.uuid)) continue
    const e = identities[e0.uuid]
    const team_id = e.team_uuid
    if (!(team_id in teams) || (employee && e.uuid !== employee) || !in_unit(team_id, e.uuid)) continue
    const key = `${team_id}/${e.uuid}`
    const identity = { key, team_uuid: team_id, employee_uuid: e.uuid, name: e.name + ' · ' + teams[team_id].name, employee_code: e.code }
    if (!people.has(key)) people.set(key, identity)
    for (const day of period) {
      if (!daily_keys.has(`${key}\u0000${day}`)) {
        daily.push({ ...identity, date: day, count: null, value: null, ad_cost: null, version: null, published_at: null })
      }
    }
  }
  const present = new Set(daily.map(p => `${p.key}\u0000${p.date}`))
  for (const identity of people.values()) {
    for (const day of period) {
      if (!present.has(`${identity.key}\u0000${day}`)) {
        daily.push({ ...identity, date: day, count: null, value: null, ad_cost: null, version: null, published_at: null })
      }
    }
  }
  const result: any = summarize_report(daily, [...people.values()], period, teams, 'sheet')
  if (truthy(details) && params?.view === 'product_day') {
    const { report_details } = await import('./sheet_cost_details.js')
    const found = await report_details(period, Object.keys(teams), employee, ctx, in_unit)
    if (found !== null) result.product_costs = found
  }
  return result
}

export function observed_totals(rows: any[]): [Record<string, any>, Record<string, any>] {
  const result: Record<string, any> = {}, coverage: Record<string, any> = {}
  for (const key of ['count', 'value', 'ad_cost']) {
    const withKey = rows.filter(p => !isNone(get(p, key)))
    const known = withKey.map(p => p[key])
    result[key] = known.length
      ? (key === 'count' ? known.reduce((s, x) => s + Number(x), 0) : known.reduce((s: PyDecimal, x) => s.add(dec(x), PREC), PyDecimal.of('0')).toFixedPy())
      : null
    coverage[key] = { known: known.length, expected: rows.length, days: new Set(withKey.map(p => p.date)).size }
  }
  const cost_keys = new Set(rows.filter(p => !isNone(get(p, 'ad_cost'))).map(p => `${p.key}\u0000${p.date}`))
  const value_keys = new Set(rows.filter(p => !isNone(get(p, 'value'))).map(p => `${p.key}\u0000${p.date}`))
  result.ratio_applicable = !rows.some(p => truthy(get(p, 'sales_scope_partial', false))) && cost_keys.size > 0
    && cost_keys.size === value_keys.size && [...cost_keys].every(k => value_keys.has(k))
    && rows.filter(p => !isNone(get(p, 'ad_cost'))).every(p => truthy(get(p, 'cost_complete', true)))
  return [result, coverage]
}

/** The identity of each person row a report step rebuilds: the five keys every row has, plus, for a GG
 * "Nhân sự mới" row (26/11/2026), its Ads code and start day so the screen can offer the ERP picker. */
export function person_refs(rows: any[]): any[] {
  return rows.map(r => {
    const out: any = {}
    for (const k of ['key', 'employee_uuid', 'team_uuid', 'employee_code', 'name']) {
      if (!(k in r)) throw new Error(`KeyError: '${k}'`)
      out[k] = r[k]
    }
    for (const k of ['new_code', 'new_since', 'fixed_from']) if (k in r) out[k] = r[k] // ADR-0118: fixed_from
    return out
  })
}

export function summarize_report(daily: any[], people: any[], period: string[], teams: Record<string, unknown> | string[], source: string) {
  const aggregate = (rows: any[]) => {
    const [values, coverage] = observed_totals(rows)
    // Monitoring totals use the displayed sums, not an average of daily
    // percentages. Keep observed_totals' stricter ranking contract intact.
    if (rows.some(r => get(r, 'ratio_scope') === 'configured_sources')) {
      values.ratio_applicable = ratios.aggregate_ratio_available(values)
      values.sales_confirmed_zero = ratios.confirmed_zero_total(rows)
    }
    return {
      ...values, metric_coverage: coverage,
      complete: rows.length > 0 && Object.values(coverage).every((v: any) => v.known === v.expected) && rows.every(p => truthy(get(p, 'cost_complete', true))),
    }
  }
  // Group once (same row order as filtering the list per group), not one scan per group.
  const by_key = new Map<string, any[]>(), by_date = new Map<string, any[]>(), by_team = new Map<string, any[]>(), by_team_date = new Map<string, any[]>()
  const push = (m: Map<string, any[]>, k: string, r: any) => { const l = m.get(k); if (l) l.push(r); else m.set(k, [r]) }
  for (const r of daily) {
    push(by_key, r.key, r); push(by_date, r.date, r); push(by_team, r.team_uuid, r); push(by_team_date, `${r.team_uuid}\u0000${r.date}`, r)
  }
  const person_groups = people.map(p => ({ ...p, ...aggregate(by_key.get(p.key) ?? []) }))
  const dates_group: any[] = period.map(d => ({ key: String(d), ...aggregate(by_date.get(String(d)) ?? []) }))
  for (const group of dates_group) {
    const rows = by_date.get(group.key) ?? []
    if (rows.some(r => get(r, 'ratio_scope') === 'configured_sources')) {
      group.ratio_applicable = ratios.aggregate_ratio_available(group)
      group.sales_confirmed_zero = ratios.confirmed_zero_total(rows)
      group.ratio_scope = 'configured_sources'
    }
  }
  const teamKeys = keysOf(teams)
  const team_groups = teamKeys.map(t => ({ key: t, ...aggregate(by_team.get(t) ?? []) }))
  const summary: any = aggregate(daily)
  const missing: any[] = []
  for (const t of teamKeys) {
    for (const d of period) {
      const rows = by_team_date.get(`${t}\u0000${d}`) ?? []
      if (rows.some(p => ['count', 'value', 'ad_cost'].some(k => isNone(get(p, k)) || (k === 'ad_cost' && !truthy(get(p, 'cost_complete', true)))))) {
        missing.push({ team_uuid: t, date: String(d) })
      }
    }
  }
  const metrics: Record<string, any> = {}
  for (const k of ['count', 'value', 'ad_cost', 'ratio_applicable', 'sales_confirmed_zero']) if (k in summary) metrics[k] = summary[k]
  return {
    source, metrics,
    groups: { employee_uuid: person_groups, employee_date: daily, date: dates_group, team_uuid: team_groups },
    coverage: { complete: summary.complete, missing, metrics: summary.metric_coverage, period_days: period.length },
    definitions: 'Tổng theo dữ liệu hiện có · Ngày chưa có dữ liệu giữ —; chỉ xác nhận không phát sinh mới là 0. Sheet cộng giá trị đã nhập, không tính lại đơn hoặc tỷ giá.',
  }
}
