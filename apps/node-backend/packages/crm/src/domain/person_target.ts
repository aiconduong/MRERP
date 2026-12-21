// User 16/12/2026: "ở báo cáo chi phí cho 2 nút mục tiêu tuần, tháng để nhân sự nắm được đã hoàn thành bao nhiêu/thời
// gian đó". Week target: "cả A+B" — by default the month target spread over the days, and the Leader may set it.
//
// A person's month target is set by the Team's Leader or CEO (same rule as the Team target, sales_target.ts). A week is
// Monday–Sunday cut to the month, keyed by its first day inside the month (a Monday, or the 1st). Display only: the
// numbers never enter a total, a rank or a reward.
import { randomUUID } from 'node:crypto'
import { type Ctx, atomic, currentDb, defineView, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { createAudit, writeLock } from '../../../core/src/extra/crm-facebook-helpers.js'
import { isDict } from '../../../core/src/extra/crm-sales-py.js'
import { allowed_team } from './campaigns.js'
import { TargetConflict, can_edit_target, number, target_config } from './sales_target.js'
import { system_admin } from './sales_fx.js'

const MONTH = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/
const DAY = /^[1-9]\d{3}-\d{2}-\d{2}$/
interface Row { uuid: string; employee_uuid: string; period: 'month' | 'week'; start: string; target: string; version: number }

const iso = (d: Date) => d.toISOString().slice(0, 10)
const monthDays = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()

/** First day inside the month of each Monday–Sunday week touching it. */
export function weekStarts(month: string): string[] {
  const out: string[] = []
  for (let day = 1; day <= monthDays(month); day++) {
    const d = new Date(`${month}-${String(day).padStart(2, '0')}T00:00:00Z`)
    if (day === 1 || d.getUTCDay() === 1) out.push(iso(d))
  }
  return out
}

/** Everyone in the Team as the ERP context lists them (the report's own people). */
function teamPeople(ctx: any, team: string): Set<string> {
  const list = [...(ctx?.performance_employees ?? []), ...(ctx?.employees ?? [])]
  return new Set(list.filter((e: any) => e?.team_uuid === team).map((e: any) => String(e.uuid)))
}

/** Leaders, CEO and the system admin see the whole Team; anybody else sees only their own targets. */
const seesTeam = (ctx: any) => system_admin(ctx) || ['ceo', 'leader'].includes(ctx?.role)

function scope(ctx: Ctx, data: Record<string, any>): [string, string] {
  const team = allowed_team(ctx.auth, data.team)
  const month = data.month ?? ''
  if (typeof month !== 'string' || !MONTH.test(month)) throw validationError('Tháng không hợp lệ.')
  return [team, month]
}

async function rowsOf(team: string, month: string, only?: string): Promise<Row[]> {
  const first = `${month}-01`, last = `${month}-${String(monthDays(month)).padStart(2, '0')}`
  const args: unknown[] = [team, first, last]
  if (only) args.push(only)
  const result = await currentDb().query<Row & { start: string | Date }>(
    `SELECT uuid, employee_uuid::text AS employee_uuid, period, start, target::text AS target, version FROM crm_domain_personsalestarget
      WHERE team_uuid = $1 AND start BETWEEN $2 AND $3${only ? ' AND employee_uuid = $4' : ''} ORDER BY employee_uuid, period, start`, args)
  return result.rows.map(r => ({ ...r, start: typeof r.start === 'string' ? r.start.slice(0, 10) : iso(r.start) }))
}

async function payload(ctx: Ctx, team: string, month: string) {
  const own = seesTeam(ctx.auth) ? undefined : String(ctx.auth.employee_uuid)
  const stored = await rowsOf(team, month, own)
  const people = new Map<string, { employee_uuid: string; month: { target: string; version: number } | null; weeks: { start: string; target: string; version: number }[] }>()
  for (const r of stored) {
    const p = people.get(r.employee_uuid) ?? { employee_uuid: r.employee_uuid, month: null, weeks: [] }
    if (r.period === 'month') p.month = { target: r.target, version: r.version }
    else p.weeks.push({ start: r.start, target: r.target, version: r.version })
    people.set(r.employee_uuid, p)
  }
  const teamTarget = (await target_config(team, month)).target
  return { month, days: monthDays(month), weeks: weekStarts(month), team_target: teamTarget, can_edit: can_edit_target(ctx.auth, team), results: [...people.values()] }
}

async function get(ctx: Ctx) {
  const [team, month] = scope(ctx, ctx.query)
  return respond(200, await payload(ctx, team, month), { 'Cache-Control': 'private, no-store' })
}

async function put(ctx: Ctx) {
  const data = ctx.data
  const wanted = ['team', 'month', 'employee_uuid', 'period', 'start', 'target', 'version']
  if (!isDict(data) || Object.keys(data).length !== wanted.length || !wanted.every(k => k in data)) throw validationError('Dữ liệu không hợp lệ.')
  const [team, month] = scope(ctx, data)
  if (!can_edit_target(ctx.auth, team)) throw permissionDenied('Chỉ Leader hoặc CEO của Team được đặt mục tiêu.')
  const employee = String(data.employee_uuid ?? '')
  if (!teamPeople(ctx.auth, team).has(employee)) throw validationError({ employee_uuid: 'Nhân sự không thuộc Team này.' })
  const period = data.period
  if (period !== 'month' && period !== 'week') throw validationError({ period: 'Chọn tuần hoặc tháng.' })
  const start = data.start
  if (typeof start !== 'string' || !DAY.test(start)) throw validationError({ start: 'Ngày bắt đầu không hợp lệ.' })
  if (period === 'month' ? start !== `${month}-01` : !weekStarts(month).includes(start)) throw validationError({ start: period === 'month' ? 'Mục tiêu tháng bắt đầu ngày 1.' : 'Tuần phải bắt đầu thứ Hai hoặc ngày 1 của tháng.' })
  const target = data.target === null ? null : number(data.target, 0, '1e15')
  if (data.target !== null && target === null) throw validationError({ target: 'Mục tiêu là số tiền VND.' })
  if (!(typeof data.version === 'number' && Number.isInteger(data.version)) || data.version < 0) throw validationError('Phiên bản không hợp lệ.')
  return atomic(async () => {
    await writeLock()
    const db = currentDb()
    const before = (await db.query<Row>('SELECT uuid, target::text AS target, version FROM crm_domain_personsalestarget WHERE team_uuid = $1 AND employee_uuid = $2 AND period = $3 AND start = $4 FOR UPDATE', [team, employee, period, start])).rows[0] ?? null
    if ((before?.version ?? 0) !== data.version) throw TargetConflict('Mục tiêu đã đổi. Tải lại trước khi lưu.')
    if (target === null) {
      if (before) await db.query('DELETE FROM crm_domain_personsalestarget WHERE uuid = $1', [before.uuid])
    } else if (before) {
      await db.query('UPDATE crm_domain_personsalestarget SET target = $1, version = version + 1, updated_by = $2, updated_at = $3 WHERE uuid = $4', [target.toFixedPy(), ctx.auth.employee_uuid, now(), before.uuid])
    } else {
      await db.query('INSERT INTO crm_domain_personsalestarget (uuid, team_uuid, employee_uuid, period, start, target, version, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8)',
        [randomUUID(), team, employee, period, start, target.toFixedPy(), ctx.auth.employee_uuid, now()])
    }
    await createAudit({ actor_uuid: ctx.auth.employee_uuid, action: 'person_target.update', kind: 'person_target', object_uuid: employee,
      before: before ? { period, start, target: before.target } : {}, after: target === null ? {} : { period, start, target: target.toFixedPy() } })
    return respond(200, await payload(ctx, team, month))
  })
}

/** GET/PUT /api/v1/crm/reports/person-targets/ */
export const PersonTargetView = defineView({ get, put })
