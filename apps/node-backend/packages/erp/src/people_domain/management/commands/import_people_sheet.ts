// User 16/12/2026: "đây là sheet chứa toàn bộ danh sách nhân sự, ngày sinh + mã nhân sự cũng như là chính thức hay thử
// việc (cập nhật data vào tính năng nhân sự cũng như sơ đồ tổ chức)". Reads a CSV export of the HR staff Sheet (read only:
// the Sheet itself is never written) and matches people by MSNV = employee_code.
//
// Writes only what has no ERP rule to break: date of birth and join date where ERP has none (--overwrite also replaces a
// different value), and Thử việc → Chính thức when the Sheet's "Ngày chính thức" is today or earlier (same transition
// and Audit as the promote screen). Never demotes, never creates or ends anyone, never changes Team, market or job title
// (those follow ERP catalogues): it lists the differences instead. Dry run by default; --apply writes.
// The report prints employee codes and counts only, never names or dates of birth.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { atomic, currentDb, localDate, now } from '@mrerp/core'
import type { Employee } from '../../models.js'
import { audit } from '../../services.js'

export const help = 'Fill date of birth, join date and Chính thức from the HR staff Sheet CSV (dry run unless --apply).'

export class CommandError extends Error {}

/** RFC 4180 CSV (quoted fields, doubled quotes, newlines inside quotes). */
export function parse_csv(text: string): string[][] {
  const out: string[][] = []
  let row: string[] = [], cur = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++ } else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cur); cur = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cur); out.push(row); row = []; cur = ''
    } else cur += ch
  }
  if (cur || row.length) { row.push(cur); out.push(row) }
  return out
}

/** "07/03/1992" or "7/3/1992" → "1992-03-07"; anything else (blank, text, impossible day) → null. */
export function parse_day(raw: string | undefined): string | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(raw ?? '')
  if (!m) return null
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(Date.UTC(y, mo - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d || y < 1900) return null
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim()

export type SheetPerson = { code: string; date_of_birth: string | null; joined_on: string | null; official_on: string | null; job_title: string; department: string; market: string; bad: string[] }

/** The Sheet rows with an MSNV, by header name (column order may change). */
export function read_sheet(text: string): SheetPerson[] {
  const rows = parse_csv(text.replace(/^﻿/, ''))
  const at = rows.findIndex(r => r.some(c => fold(c) === 'msnv'))
  if (at < 0) throw new CommandError('Không thấy cột MSNV trong file.')
  const head = rows[at].map(fold)
  const col = (...names: string[]) => head.findIndex(h => names.some(n => h === n || h.endsWith(` ${n}`)))
  const c = {
    code: col('msnv'), dob: col('ngay sinh'), joined: col('ngay nhan viec'), official: col('ngay chinh thuc'),
    job: col('vi tri'), dept: col('phong ban'), market: col('thi truong'),
  }
  for (const [k, v] of Object.entries({ code: c.code, dob: c.dob, joined: c.joined, official: c.official })) {
    if (v < 0) throw new CommandError(`Không thấy cột ${k} trong file.`)
  }
  const out: SheetPerson[] = []
  for (const r of rows.slice(at + 1)) {
    const code = (r[c.code] ?? '').trim().toUpperCase()
    if (!/^[A-Z]+\d+$/.test(code)) continue
    const bad: string[] = []
    const day = (i: number, name: string) => {
      const raw = (r[i] ?? '').trim()
      const v = parse_day(raw)
      if (raw && !v) bad.push(name)
      return v
    }
    out.push({
      code, date_of_birth: day(c.dob, 'ngày sinh'), joined_on: day(c.joined, 'ngày nhận việc'), official_on: day(c.official, 'ngày chính thức'),
      job_title: c.job >= 0 ? (r[c.job] ?? '').trim() : '', department: c.dept >= 0 ? (r[c.dept] ?? '').trim() : '',
      market: c.market >= 0 ? (r[c.market] ?? '').trim() : '', bad,
    })
  }
  return out
}

type Report = {
  sheet_people: number; matched: number
  date_of_birth: { filled: number; replaced: number; differ: string[] }
  joined_on: { filled: number; replaced: number; differ: string[]; locked: string[] }
  official: { promoted: string[]; sheet_probation_erp_official: string[] }
  bad_dates: string[]; duplicate_codes: string[]
  not_in_erp: string[]; not_working: string[]; erp_working_not_in_sheet: string[]
  job_title_differs: number; team_review: { code: string; erp_team: string; sheet_department: string; sheet_market: string }[]
}

export async function handle(options: {
  file?: string; csv?: string; apply?: boolean; overwrite?: boolean; actor_user_id: number; today?: string
  stdout?: { write(s: string): unknown }
}): Promise<Report> {
  const out = options.stdout ?? process.stdout
  const text = options.csv ?? (options.file ? readFileSync(options.file, 'utf8') : '')
  if (!text) throw new CommandError('Cần file CSV xuất từ Sheet nhân sự.')
  const people = read_sheet(text)
  const today = options.today ?? localDate(now())
  const report: Report = {
    sheet_people: people.length, matched: 0,
    date_of_birth: { filled: 0, replaced: 0, differ: [] }, joined_on: { filled: 0, replaced: 0, differ: [], locked: [] },
    official: { promoted: [], sheet_probation_erp_official: [] }, bad_dates: [], duplicate_codes: [],
    not_in_erp: [], not_working: [], erp_working_not_in_sheet: [], job_title_differs: 0, team_review: [],
  }
  const seen = new Set<string>()
  class DryRun extends Error {}
  const actor = { id: options.actor_user_id }
  try {
    await atomic(async () => {
      const db = currentDb()
      const teams = new Map((await db.query<{ uuid: string; name: string }>('SELECT uuid, name FROM people_domain_team')).rows.map(t => [t.uuid, t.name]))
      for (const p of people) {
        if (seen.has(p.code)) { report.duplicate_codes.push(p.code); continue }
        seen.add(p.code)
        if (p.bad.length) report.bad_dates.push(`${p.code} (${p.bad.join(', ')})`)
        const e = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE UPPER(employee_code::text) = $1 FOR UPDATE', [p.code])).rows[0]
        if (!e) { report.not_in_erp.push(p.code); continue }
        if (!['probation', 'official'].includes(e.employment_status)) { report.not_working.push(p.code); continue }
        report.matched += 1
        const set: Record<string, string> = {}
        if (p.date_of_birth && p.date_of_birth !== e.date_of_birth) {
          if (!e.date_of_birth) { set.date_of_birth = p.date_of_birth; report.date_of_birth.filled += 1 }
          else if (options.overwrite) { set.date_of_birth = p.date_of_birth; report.date_of_birth.replaced += 1 }
          else report.date_of_birth.differ.push(p.code)
        }
        if (p.joined_on && p.joined_on !== e.joined_on && p.joined_on <= today) {
          const handover = (await db.query('SELECT 1 FROM people_domain_accounthandover WHERE previous_employee_id = $1 OR successor_id = $1 LIMIT 1', [e.uuid])).rows.length > 0
          if (handover) report.joined_on.locked.push(p.code)
          else if (!e.joined_on) { set.joined_on = p.joined_on; report.joined_on.filled += 1 }
          else if (options.overwrite) { set.joined_on = p.joined_on; report.joined_on.replaced += 1 }
          else report.joined_on.differ.push(p.code)
        }
        const promote = e.employment_status === 'probation' && !!p.official_on && p.official_on <= today
        if (promote) report.official.promoted.push(p.code)
        if (e.employment_status === 'official' && (!p.official_on || p.official_on > today)) report.official.sheet_probation_erp_official.push(p.code)
        if (p.job_title && fold(p.job_title) !== fold(e.job_title || '')) report.job_title_differs += 1
        const team = e.team_id ? teams.get(e.team_id) ?? '' : ''
        if (p.department && fold(p.department) !== fold(team)) report.team_review.push({ code: p.code, erp_team: team || '(chưa có)', sheet_department: p.department, sheet_market: p.market })
        if (!Object.keys(set).length && !promote) continue
        const fields = Object.keys(set)
        const assign = fields.map((k, i) => `${k} = $${i + 1}`)
        const values: unknown[] = fields.map(k => set[k])
        if (promote) assign.push(`employment_status = 'official'`)
        values.push(e.version + 1, now(), e.uuid)
        const n = values.length
        const saved = (await db.query<Employee>(
          `UPDATE people_domain_employee SET ${[...assign, `version = $${n - 2}`, `updated_at = $${n - 1}`].join(', ')} WHERE uuid = $${n} RETURNING *`, values)).rows[0]
        if (promote) {
          await db.query(
            `INSERT INTO people_domain_employmenttransition (uuid, from_status, to_status, note, effective_at, actor_id, employee_id)
             VALUES ($1, 'probation', 'official', $2, $3, $4, $5)`,
            [randomUUID(), `Theo Sheet nhân sự: chính thức từ ${p.official_on!.split('-').reverse().join('/')}`, now(), options.actor_user_id, e.uuid])
        }
        // Field names only: the Audit never stores a date of birth.
        await audit({ actor: actor as any, action: 'people.employee.sheet_import', target: saved, changes: { fields, promoted: promote, source: 'hr_staff_sheet' } })
      }
      const working = (await db.query<{ employee_code: string }>(
        `SELECT e.employee_code FROM people_domain_employee e
         WHERE e.employment_status IN ('probation', 'official') AND e.rank <> 'ceo'
           AND NOT EXISTS (SELECT 1 FROM auth_user u WHERE u.id = e.identity_user_id AND (u.is_superuser OR u.is_staff))
         ORDER BY e.employee_code`)).rows
      report.erp_working_not_in_sheet = working.map(w => w.employee_code.toUpperCase()).filter(code => !seen.has(code))
      if (!options.apply) throw new DryRun()
    })
  } catch (exc) {
    if (!(exc instanceof DryRun)) throw exc
  }
  const list = (xs: string[]) => xs.length ? ` (${xs.join(', ')})` : ''
  out.write([
    `${options.apply ? 'Đã ghi' : 'Chạy thử'} — Sheet ${report.sheet_people} người, khớp ERP đang làm ${report.matched}.`,
    `Ngày sinh: điền ${report.date_of_birth.filled}, thay ${report.date_of_birth.replaced}, khác ERP giữ nguyên ${report.date_of_birth.differ.length}${list(report.date_of_birth.differ)}.`,
    `Ngày nhận việc: điền ${report.joined_on.filled}, thay ${report.joined_on.replaced}, khác ERP giữ nguyên ${report.joined_on.differ.length}${list(report.joined_on.differ)}, đã chốt bàn giao ${report.joined_on.locked.length}${list(report.joined_on.locked)}.`,
    `Thử việc → Chính thức: ${report.official.promoted.length}${list(report.official.promoted)}. ERP Chính thức mà Sheet chưa có ngày chính thức: ${report.official.sheet_probation_erp_official.length}${list(report.official.sheet_probation_erp_official)}.`,
    `Ô ngày sai định dạng: ${report.bad_dates.length}${list(report.bad_dates)}. Mã trùng trong Sheet: ${report.duplicate_codes.length}${list(report.duplicate_codes)}.`,
    `Mã Sheet chưa có trên ERP: ${report.not_in_erp.length}${list(report.not_in_erp)}. Mã Sheet mà ERP đã nghỉ/tạm nghỉ: ${report.not_working.length}${list(report.not_working)}.`,
    `ERP đang làm mà Sheet không có: ${report.erp_working_not_in_sheet.length}${list(report.erp_working_not_in_sheet)}.`,
    `Vị trí khác ERP: ${report.job_title_differs} (không đổi). Phòng ban Sheet khác Team ERP: ${report.team_review.length} (không đổi).`,
  ].join('\n') + '\n')
  return report
}
