// ADR-0164: Ngày nghỉ chung. HR / CEO (leave_domain.manage_company_days) set a span of days, the groups and / or the
// named people it covers and how it counts. clock_domain reads companyEffect() for Lịch sử and Bảng công.
import { randomUUID } from 'node:crypto'
import { type Ctx, type ViewDef, currentDb, defineView, notFound, permissionDenied, respond, validationError } from '@mrerp/core'
import { get_actor_employee, not_admin_sql } from '../people_domain/access.js'
import { audit } from '../people_domain/services.js'
import { withPk } from './actual_attendance.js'

export const MANAGE_COMPANY_DAYS = 'leave_domain.manage_company_days'
/** How a company day counts: công credited to the people who are off, or a day of their paid leave. */
export type CompanyMode = string // 'leave', or the công per day HR typed: above 0, up to 10, one decimal ('1', '0.5', '2.5')
/** What HR typed ("1,5", "2.50", 3) as it is stored, or null when it is neither a công nor 'leave'. */
export function companyMode(v: unknown): CompanyMode | null {
  if (v === 'leave') return v
  const text = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim().replace(',', '.') : ''
  if (!/^\d{1,2}(\.\d0*)?$/.test(text)) return null // one decimal: what Bảng công shows
  const n = Number(text)
  return n > 0 && n <= 10 ? String(n) : null
}
export const COMPANY_GROUPS = ['probation', 'official'] as const
export interface CompanyDay { uuid: string; name: string; start_date: string; end_date: string; for_probation: boolean; for_official: boolean; mode: CompanyMode; people: string[] }
export type CompanyEffect = { name: string; kind: 'credit'; credit: number } | { name: string; kind: 'leave' } | { name: string; kind: 'off' }

/** A day of Thử việc and / or Chính thức: a day off for the whole company. Without a group it is for named people only. */
export const hasGroup = (d: CompanyDay) => d.for_probation || d.for_official

/** What a company day means for one person on one date (weekday 0 = Sunday; Sundays never count).
 *  credit: off with that many công. leave: a paid-leave day (official people only). off: off without công, never KP.
 *  A day naming the person wins over the day of their group. A day with no group touches only the people it names. */
export function companyEffect(days: CompanyDay[], date: string, weekday: number, status: string, employee?: string): CompanyEffect | null {
  if (weekday === 0) return null
  const on = days.filter(x => x.start_date <= date && x.end_date >= date), named = on.find(x => !!employee && x.people.includes(employee))
  const d = named ?? on.find(hasGroup)
  if (!d) return null
  const covered = !!named || (status === 'probation' ? d.for_probation : d.for_official)
  if (!covered) return { name: d.name, kind: 'off' }
  if (d.mode === 'leave') return status === 'official' ? { name: d.name, kind: 'leave' } : { name: d.name, kind: 'off' }
  return { name: d.name, kind: 'credit', credit: Number(d.mode) }
}

const COLS = "uuid, name, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date, for_probation, for_official, mode, people"
/** Company days touching [from, to], earliest first. */
export async function loadCompanyDays(from: string, to: string): Promise<CompanyDay[]> {
  return (await currentDb().query<CompanyDay>(`SELECT ${COLS} FROM leave_domain_companyday WHERE start_date <= $2 AND end_date >= $1 ORDER BY start_date, name`, [from, to])).rows
}

interface Person { uuid: string; code: string; name: string }
const PERSON = "SELECT e.uuid, e.employee_code AS code, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS name FROM people_domain_employee e"
/** People a day may name: working here, not the Administrator login. */
const pickable = async () => (await currentDb().query<Person>(`${PERSON} WHERE e.employment_status IN ('probation', 'official') AND ${not_admin_sql('e')} ORDER BY e.employee_code`)).rows
/** Names of the people on these days, those who left since included. */
async function namesOf(days: CompanyDay[]): Promise<Map<string, Person>> {
  const ids = [...new Set(days.flatMap(d => d.people))]
  return new Map(ids.length ? (await currentDb().query<Person>(`${PERSON} WHERE e.uuid = ANY($1)`, [ids])).rows.map(p => [p.uuid, p]) : [])
}
const fields = (d: CompanyDay) => ({ uuid: d.uuid, name: d.name, start: d.start_date, end: d.end_date, groups: COMPANY_GROUPS.filter(g => (g === 'probation' ? d.for_probation : d.for_official)), mode: d.mode })
const shape = (d: CompanyDay, names: Map<string, Person>) => ({ ...fields(d), people: d.people.flatMap(id => names.get(id) ?? []).sort((a, b) => a.code.localeCompare(b.code)) })
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

async function manager(ctx: Ctx) {
  const me = await get_actor_employee(ctx.user)
  if (!ctx.user.hasPerm(MANAGE_COMPANY_DAYS)) throw permissionDenied('Chỉ HR và CEO quản lý ngày nghỉ chung.')
  return me
}

async function list(ctx: Ctx) {
  await manager(ctx)
  const rows = (await currentDb().query<CompanyDay>(`SELECT ${COLS} FROM leave_domain_companyday ORDER BY start_date, name`)).rows
  const names = await namesOf(rows)
  return { items: rows.map(d => shape(d, names)), people: await pickable() }
}

/** What HR sent, checked the same way for a new day and for an edit of `current`. */
async function checked(ctx: Ctx, current?: CompanyDay) {
  const b = ctx.data ?? {}
  const name = String(b.name ?? '').trim(), groups: unknown[] = Array.isArray(b.groups) ? b.groups : []
  if (!name || [...name].length > 80) throw validationError({ name: 'Ghi tên ngày nghỉ (tối đa 80 ký tự).' })
  if (!isDate(b.start) || !isDate(b.end)) throw validationError({ start: 'Chọn từ ngày và đến ngày.' })
  if (b.end < b.start) throw validationError({ end: 'Đến ngày phải từ ngày bắt đầu trở đi.' })
  if ((Date.parse(b.end) - Date.parse(b.start)) / 86400000 > 30) throw validationError({ end: 'Mỗi lần tối đa 31 ngày.' })
  const people = [...new Set<unknown>(Array.isArray(b.people) ? b.people : [])]
  if (groups.some(g => !(COMPANY_GROUPS as readonly unknown[]).includes(g)) || (!groups.length && !people.length)) throw validationError({ groups: 'Chọn Thử việc, Chính thức hoặc từng nhân sự.' })
  // someone already named who has left since may stay on an edited day
  const working = new Set(people.length ? [...(await pickable()).map(p => p.uuid), ...(current?.people ?? [])] : [])
  if ((b.people !== undefined && !Array.isArray(b.people)) || people.some(p => !working.has(p as string))) throw validationError({ people: 'Chỉ chọn nhân sự đang làm việc.' })
  const mode = companyMode(b.mode)
  if (!mode) throw validationError({ mode: 'Số công phải lớn hơn 0, tối đa 10, một số lẻ (ví dụ 1,5).' })
  // one date may hold one day of the groups, and one day for each named person
  const clash = (await loadCompanyDays(b.start, b.end)).find(d => d.uuid !== current?.uuid && ((groups.length > 0 && hasGroup(d)) || d.people.some(p => people.includes(p))))
  if (clash) throw validationError({ start: `Trùng với "${clash.name}" (${ddmm(clash.start_date)}${clash.end_date === clash.start_date ? '' : `–${ddmm(clash.end_date)}`}).` })
  return [name, b.start, b.end, groups.includes('probation'), groups.includes('official'), mode, people]
}

async function create(ctx: Ctx) {
  const me = await manager(ctx), values = await checked(ctx)
  const row = (await currentDb().query<CompanyDay>(
    `INSERT INTO leave_domain_companyday (uuid, name, start_date, end_date, for_probation, for_official, mode, people, created_by_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${COLS}`,
    [randomUUID(), ...values, me.uuid])).rows[0]
  await audit({ actor: ctx.user, action: 'leave.company_day.created', target: { uuid: row.uuid, __class__: 'CompanyDay' }, changes: { ...fields(row), people: row.people } })
  return respond(201, shape(row, await namesOf([row])))
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
async function update(ctx: Ctx) {
  await manager(ctx)
  const pk = String(ctx.params.pk)
  const old = UUID.test(pk) ? (await currentDb().query<CompanyDay>(`SELECT ${COLS} FROM leave_domain_companyday WHERE uuid = $1`, [pk])).rows[0] : undefined
  if (!old) throw notFound()
  const row = (await currentDb().query<CompanyDay>(
    `UPDATE leave_domain_companyday SET name = $2, start_date = $3, end_date = $4, for_probation = $5, for_official = $6, mode = $7, people = $8
     WHERE uuid = $1 RETURNING ${COLS}`, [pk, ...await checked(ctx, old)])).rows[0]
  if (!row) throw notFound()
  await audit({ actor: ctx.user, action: 'leave.company_day.updated', target: { uuid: row.uuid, __class__: 'CompanyDay' },
    changes: { before: { ...fields(old), people: old.people }, after: { ...fields(row), people: row.people } } })
  return shape(row, await namesOf([row]))
}

async function remove(ctx: Ctx) {
  await manager(ctx)
  const pk = String(ctx.params.pk)
  const row = UUID.test(pk) ? (await currentDb().query<CompanyDay>(`DELETE FROM leave_domain_companyday WHERE uuid = $1 RETURNING ${COLS}`, [pk])).rows[0] : undefined
  if (!row) throw notFound()
  await audit({ actor: ctx.user, action: 'leave.company_day.deleted', target: { uuid: row.uuid, __class__: 'CompanyDay' }, changes: { ...fields(row), people: row.people } })
  return { ok: true }
}

export const CompanyDayViewSet = {
  list: defineView({ get: list, post: create }),
  detail: defineView({ put: withPk(update), delete: withPk(remove) }),
} satisfies Record<string, ViewDef>
