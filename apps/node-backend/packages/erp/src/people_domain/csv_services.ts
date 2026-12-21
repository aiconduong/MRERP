// Port of people_domain/csv_services.py
import { ApiError, type UploadedFile, atomic, currentDb, validationError } from '@mrerp/core'
import { normalize_employee_code, py_strip } from './employee_codes.js'
import { type Employee, type Team, type UserLike } from './models.js'
import { not_admin_sql } from './access.js'
import { audit, create_employee } from './services.js'

export const CSV_FIELDS = ['employee_code', 'display_name', 'job_title', 'team_code', 'employment_status']

/** export_employee_rows(): the header, then one row per employee ordered by employee_code. */
export async function export_employee_rows(): Promise<string[][]> {
  const rows = (await currentDb().query<Employee & { team_code: string | null }>(
    `SELECT e.*, t.code AS team_code FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id
      WHERE ${not_admin_sql()} ORDER BY e.employee_code`)).rows
  return [CSV_FIELDS, ...rows.map(e => [e.employee_code, e.display_name, e.job_title, e.team_id ? e.team_code ?? '' : '', e.employment_status])]
}

/** csv.reader with the default "excel" dialect (strict=False) over a whole str. Empty lines give empty rows. */
export function py_csv_rows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = ''
  let state: 'record' | 'start' | 'field' | 'quoted' | 'quote' = 'record'
  const save = () => { row.push(field); field = '' }
  const finish = () => { rows.push(row); row = [] }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const eol = c === "\n" || c === "\r"
    if (eol && state !== 'quoted') {
      if (state !== 'record') save()
      finish()
      if (c === "\r" && text[i + 1] === "\n") i++
      state = 'record'
      continue
    }
    switch (state) {
      case 'record':
      case 'start':
        if (c === '"') state = 'quoted'
        else if (c === ',') { save(); state = 'start' }
        else { field += c; state = 'field' }
        break
      case 'field':
        if (c === ',') { save(); state = 'start' } else field += c
        break
      case 'quoted':
        if (c === '"') state = 'quote'; else field += c
        break
      case 'quote':
        if (c === '"') { field += '"'; state = 'quoted' }
        else if (c === ',') { save(); state = 'start' }
        else { field += c; state = 'field' }
        break
    }
  }
  if (state !== 'record') { save(); finish() }
  return rows
}

export async function import_employee_csv(o: { actor: UserLike; uploaded_file: UploadedFile | { size?: number; data: Buffer } }): Promise<number> {
  const data = o.uploaded_file.data
  if (data.length > 2 * 1024 * 1024) throw validationError({ file: 'File CSV vượt giới hạn 2 MB.' })
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(data) // utf-8-sig
  } catch {
    throw validationError({ file: 'CSV phải dùng UTF-8.' })
  }
  const all = py_csv_rows(text)
  const header = all.length ? all[0] : null
  const required = ['employee_code', 'display_name', 'job_title', 'team_code']
  if (!header || !header.length || !required.every(r => header.includes(r))) {
    throw validationError({ file: `CSV cần các cột: ${[...required].sort().join(', ')}.` })
  }
  // csv.DictReader: empty rows are skipped; missing columns are None; dict(zip(header, row)) keeps the last duplicate.
  const rows = all.slice(1).filter(r => r.length > 0).map(r => {
    const d: Record<string, string | null> = {}
    header.forEach((h, idx) => { d[h] = idx < r.length ? r[idx] : null })
    return d
  })
  if (!rows.length) throw validationError({ file: 'CSV không có dữ liệu.' })
  const errors: Record<string, string> = {}
  const prepared: [string, string, string, Team | null][] = []
  const seen_codes = new Set<string>()
  const db = currentDb()
  let number = 1
  for (const row of rows) {
    number++
    let code: string
    try {
      code = normalize_employee_code(row.employee_code || '')
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) { errors[String(number)] = 'Mã nhân sự phải là MRE + số dương, ví dụ MRE001.'; continue }
      throw e
    }
    const normalized = code.toLowerCase() // casefold() of MRE + ASCII digits
    if (!code) { errors[String(number)] = 'Thiếu employee_code.'; continue }
    if (seen_codes.has(normalized) || (await db.query('SELECT 1 FROM people_domain_employee WHERE UPPER(employee_code::text) = UPPER($1) LIMIT 1', [code])).rows.length) {
      errors[String(number)] = 'employee_code bị trùng.'
      continue
    }
    const team_code = py_strip(row.team_code || '')
    const team = team_code
      ? (await db.query<Team>('SELECT * FROM people_domain_team WHERE UPPER(code::text) = UPPER($1) AND is_active ORDER BY name LIMIT 1', [team_code])).rows[0] ?? null
      : null
    if (team_code && !team) { errors[String(number)] = 'team_code không tồn tại hoặc đã archive.'; continue }
    seen_codes.add(normalized)
    prepared.push([code, py_strip(row.display_name || ''), py_strip(row.job_title || ''), team])
  }
  if (Object.keys(errors).length) throw validationError({ rows: errors })
  // ADR-0161: a job title carries rights; importing one is giving those rights.
  const { assert_may_give_roles } = await import('./roles.js')
  const NO_ONE = '00000000-0000-0000-0000-000000000000'
  for (const [, , job_title] of prepared) {
    await assert_may_give_roles(o.actor, { uuid: NO_ONE, rank: 'staff', job_title: '' }, { uuid: NO_ONE, rank: 'staff', job_title })
  }

  return atomic(async () => {
    const employees: Employee[] = []
    for (const [code, display_name, job_title, team] of prepared) {
      employees.push(await create_employee({ employee_code: code, display_name, job_title, team_id: team ? team.uuid : null, employment_status: 'probation' }))
    }
    for (const employee of employees) {
      await audit({ actor: o.actor, action: 'people.employee.imported', target: employee, changes: { account_created: false, employment_status: 'probation' } })
    }
    return employees.length
  })
}
