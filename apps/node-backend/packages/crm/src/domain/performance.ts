// crm_domain/performance.py — monthly confirmed totals and aggregate-only Team reporting (ADR-0031).
//
// Decimal values are PyDecimal (Python's exponent kept: Decimal('0') * Decimal('0.9') -> '0.0'); responses write them
// as str(Decimal) like CRMJSONRenderer. Querysets passed to employee_groups()/employee_day_groups() become SQL
// conditions over crm_domain_order / crm_domain_adcost ({ where, params }, already authorized and filtered).
import { own_teams, person_in_team } from './people_teams.js'
import { randomUUID } from 'node:crypto'
import { type Ctx, ApiError, atomic, currentDb, defineView, localDate, notFound, now, permissionDenied, validationError } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyDiv } from '../../../core/src/extra/crm-cpqc-py.js'
import { drfJsonDateTime, createAudit } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyUuid } from '../../../core/src/extra/crm-sales-py.js'
import { charField, decimalField, intField, uuidField, type Errors } from '@mrerp/core'
import { performance_scope, require_write } from './policy.js'
import { month_day, performance_code } from './workbooks.js'
import { Conflict, revalidate_refs, snapshot } from './services.js'
import { cached_report } from './report_cache.js'
import { person_in_unit, selected_unit, unit_filter } from './ads_units.js'

export const FIELDS = ['personal_sales', 'clearance_target', 'clearance_sales', 'clearance_profit', 'clearance_cost'] as const
export const METRICS = ['personal_sales', 'clearance_sales', 'clearance_profit', 'completion'] as const
const DELIVERED = 'Giao thành công'
/** ORDER_STATS as SQL aggregates over crm_domain_order. */
export const ORDER_STATS = `count(*) FILTER (WHERE value IS NULL)::int AS missing_value,
  count(*) FILTER (WHERE value IS NULL AND delivery = 'Giao thành công')::int AS missing_delivered,
  count(*)::int AS count, sum(value) AS total_value,
  count(*) FILTER (WHERE delivery = 'Giao thành công')::int AS delivered_count,
  sum(value) FILTER (WHERE delivery = 'Giao thành công') AS delivered_value,
  count(*) FILTER (WHERE delivery = 'Hoàn hàng')::int AS returned_count,
  count(*) FILTER (WHERE delivery = 'Đã hủy')::int AS cancelled_count`
void DELIVERED

export const NINETY = PyDecimal.of('0.9') // ADR-0075 (user 04/12/2026): every shown sales total is 90% of the source

/** An authorized, filtered Order / AdCost queryset as SQL. */
export interface Rows { where: string; params: unknown[] }

type Dec = PyDecimal | null
const dec = (v: unknown): Dec => (v === null || v === undefined ? null : v instanceof PyDecimal ? v : PyDecimal.of(typeof v === 'number' ? v : String(v)))
/** Python truthiness of a number/Decimal. */
const truthy = (v: unknown) => !(v === null || v === undefined || v === 0 || (v instanceof PyDecimal && v.isZero()) || (typeof v === 'string' && PyDecimal.of(v).isZero()))

export function ratio(a: unknown, b: unknown): PyDecimal | null {
  if (a === null || a === undefined || !truthy(b)) return null
  return pyDiv(dec(a)!, dec(b)!).quantize('0.01', 'ROUND_HALF_UP')
}

export function metrics(stats: Record<string, any>, spend: unknown): Record<string, any> {
  const n = stats.count ?? 0
  const result: Record<string, any> = {
    count: n, value: dec(stats.total_value) ?? PyDecimal.of(0),
    delivered_value: dec(stats.delivered_value) ?? PyDecimal.of(0),
    delivered_count: stats.delivered_count ?? 0, returned_count: stats.returned_count ?? 0, cancelled_count: stats.cancelled_count ?? 0,
    ad_cost: dec(spend),
  }
  if (stats.missing_value) result.value = null
  if (stats.missing_delivered) result.delivered_value = null
  // ADR-0075 (user 04/12/2026: 0.9 everywhere): order value totals show 90%; the ratios use the shown value.
  for (const key of ['value', 'delivered_value']) {
    if (result[key] !== null) result[key] = result[key].mul(NINETY)
  }
  Object.assign(result, {
    average_order: ratio(result.value, n), cost_per_order: ratio(result.ad_cost, n),
    order_value_to_ads: ratio(result.value, result.ad_cost), delivered_value_to_ads: ratio(result.delivered_value, result.ad_cost),
  })
  for (const state of ['delivered', 'returned', 'cancelled']) {
    result[`${state}_rate`] = ratio(PyDecimal.of(result[`${state}_count`]).mul(100), n)
  }
  return result
}

const rows = async <T = any>(sql: string, params: unknown[] = []): Promise<T[]> => (await currentDb().query<T>(sql, params)).rows
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export async function employee_groups(orders: Rows, costs: Rows, refs: any[]): Promise<Record<string, any>[]> {
  const grouped = new Map<string, { stats: Record<string, any>; spend: unknown }>()
  for (const row of await rows(`SELECT employee_uuid, ${ORDER_STATS} FROM crm_domain_order WHERE ${orders.where} GROUP BY employee_uuid`, orders.params)) {
    const key = String(row.employee_uuid ?? 'unassigned')
    delete row.employee_uuid
    grouped.set(key, { stats: row, spend: null })
  }
  for (const row of await rows(`SELECT employee_uuid, sum(amount) AS amount FROM crm_domain_adcost WHERE ${costs.where} GROUP BY employee_uuid`, costs.params)) {
    const key = String(row.employee_uuid ?? 'unassigned')
    if (!grouped.has(key)) grouped.set(key, { stats: {}, spend: null })
    grouped.get(key)!.spend = row.amount
  }
  const names: Record<string, string> = {}
  for (const [table, qs] of [['crm_domain_order', orders], ['crm_domain_adcost', costs]] as const) {
    for (const r of await rows(`SELECT DISTINCT employee_uuid, employee_name FROM ${table} WHERE ${qs.where}`, qs.params)) {
      if (r.employee_uuid) names[String(r.employee_uuid)] = r.employee_name
    }
  }
  const current = new Map<string, any>(refs.map(e => [e.uuid, e]))
  return [...grouped].sort((a, b) => cmp(a[0], b[0])).map(([key, v]) => ({
    key, name: current.get(key)?.name || names[key] || 'Đơn chưa phân công / Chi phí chung Team',
    employee_code: current.get(key)?.code ?? '', ...metrics(v.stats, v.spend),
  }))
}

/** Aggregate only; callers supply the already-authorized, filtered querysets. */
export async function employee_day_groups(orders: Rows, costs: Rows): Promise<Record<string, any>[]> {
  const grouped = new Map<string, Record<string, any>>()
  const k = (e: unknown, d: string) => JSON.stringify([String(e ?? 'unassigned'), d])
  for (const row of await rows(`SELECT employee_uuid, date, count(*)::int AS count, count(*) FILTER (WHERE value IS NULL)::int AS missing,
      sum(value) AS value FROM crm_domain_order WHERE ${orders.where} GROUP BY employee_uuid, date`, orders.params)) {
    let value = dec(row.value)
    if (row.missing) value = null
    if (value !== null) value = value.mul(NINETY) // ADR-0075
    const key = String(row.employee_uuid ?? 'unassigned')
    grouped.set(k(row.employee_uuid, row.date), { key, date: row.date, count: row.count, value, ad_cost: null })
  }
  for (const row of await rows(`SELECT employee_uuid, date, sum(amount) AS amount FROM crm_domain_adcost WHERE ${costs.where} GROUP BY employee_uuid, date`, costs.params)) {
    const key = k(row.employee_uuid, row.date)
    if (!grouped.has(key)) grouped.set(key, { key: String(row.employee_uuid ?? 'unassigned'), date: row.date, count: 0, value: PyDecimal.of(0), ad_cost: null })
    grouped.get(key)!.ad_cost = dec(row.amount)
  }
  return [...grouped.keys()].sort((a, b) => {
    const [x1, x2] = JSON.parse(a), [y1, y2] = JSON.parse(b)
    return cmp(x1, y1) || cmp(x2, y2)
  }).map(key => grouped.get(key)!)
}

/** keyword-only `preview` -> trailing options. `old` is a PerformanceSummary row (or null); `month` ISO text. */
export async function validate_target_change(old: Record<string, any> | null, target: unknown, month: string, ctx: any, reason: string, { preview = false }: { preview?: boolean } = {}): Promise<void> {
  const before = old ? dec(old.clearance_target) : null
  const after = target !== null && target !== undefined ? dec(target) : null
  if (before === null ? after === null : (after !== null && before.eq(after))) return
  const first = localDate(now()).slice(0, 8) + '01'
  if (String(month).slice(0, 10) < first && ctx.role !== 'ceo') throw permissionDenied('Chỉ CEO được thay đổi mục tiêu tháng đã kết thúc.')
  if (old && !preview && !String(reason).trim()) throw validationError('Cần lý do sửa mục tiêu, kể cả khi nhập Excel.')
}

export function selected_team(ctx: any, value: unknown): string {
  let team: string
  try {
    team = pyUuid(value === null || value === undefined ? 'None' : String(value))
  } catch {
    throw validationError('Chọn một Team hợp lệ để xem hiệu suất.')
  }
  if (!(ctx.teams as any[]).some(t => t.uuid === team) || (ctx.role === 'ads' && !ctx.team_read_access && !own_teams(ctx).includes(team))) {
    throw permissionDenied('Team ngoài phạm vi được phép.')
  }
  return team
}

/** [first day, first day of next month] as ISO dates. */
export function month_range(value: unknown): [string, string] {
  let month: string
  try {
    month = month_day(value)
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw validationError('Tháng cần định dạng YYYY-MM hợp lệ.')
  }
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7))
  if (y === 9999 && m === 12) throw validationError('Tháng cần định dạng YYYY-MM hợp lệ.') // OverflowError
  const end = m === 12 ? `${String(y + 1).padStart(4, '0')}-01-01` : `${month.slice(0, 4)}-${String(m + 1).padStart(2, '0')}-01`
  return [month, end]
}

const ALLOWED_HISTORY = new Set([...FIELDS, 'date', 'confirmed_name', 'confirmed_at', 'employee_name', 'team_name'])
const pick = (o: any) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k]) => ALLOWED_HISTORY.has(k)))
const pyOr = (...values: unknown[]) => values.find(v => v !== null && v !== undefined && v !== '' && v !== false && v !== 0) ?? values[values.length - 1]

/** keyword-only `detail` -> trailing options. `obj` is a crm_domain_performancesummary row. */
export async function summary_payload(obj: Record<string, any>, ctx: any, { detail = false }: { detail?: boolean } = {}): Promise<Record<string, any>> {
  const confirmed = Boolean(obj.confirmed_at)
  const result: Record<string, any> = {
    uuid: String(obj.uuid), version: obj.version, month: String(obj.date).slice(0, 7),
    team_uuid: String(obj.team_uuid), employee_uuid: obj.employee_uuid === null ? 'None' : String(obj.employee_uuid),
    employee_code: obj.employee_code, employee_name: obj.employee_name,
    clearance_target: dec(obj.clearance_target), confirmed_at: drfJsonDateTime(obj.confirmed_at),
    confirmed_name: obj.confirmed_name, confirmed,
  }
  for (const key of FIELDS) if (key !== 'clearance_target') result[key] = confirmed ? dec(obj[key]) : null
  result.completion = confirmed && obj.clearance_sales !== null && obj.clearance_sales !== undefined
    ? ratio(dec(obj.clearance_sales)!.mul(100), dec(obj.clearance_target)) : null
  if (detail) {
    result.source = confirmed ? 'Excel do Leader/CEO xác nhận' : 'Mục tiêu do Leader/CEO đặt'
    if (ctx.role !== 'ads' && obj.source_batch_id) {
      result.source_batch_uuid = String(obj.source_batch_id)
      result.source_filename = (await rows('SELECT filename FROM crm_domain_importbatch WHERE uuid = $1', [obj.source_batch_id]))[0]?.filename
    }
    result.history = (await rows(`SELECT action, created_at, reason, before, after FROM crm_domain_audit WHERE kind = 'performance' AND object_uuid = $1
      ORDER BY created_at DESC, uuid DESC LIMIT 100`, [obj.uuid])).map(a => ({
      action: a.action, created_at: drfJsonDateTime(a.created_at), reason: a.reason,
      actor_name: pyOr(a.after?._actor_name, a.after?.confirmed_name, 'Người quản lý'),
      before: pick(a.before), after: pick(a.after),
    }))
  }
  return result
}

/** str(Decimal) for every PyDecimal (CRMJSONRenderer). */
export function to_json(v: unknown): unknown {
  if (v instanceof PyDecimal) return v.toString()
  if (Array.isArray(v)) return v.map(to_json)
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, to_json(x)]))
  return v
}

const sortValue = (v: unknown): PyDecimal => (v === null || v === undefined ? PyDecimal.of(0) : dec(v)!)

export const PerformanceView = defineView({
  get: cached_report(async (request: Ctx) => {
    const ctx = request.auth
    const uuid = request.params?.uuid
    if (uuid) {
      const obj = (await rows(`SELECT * FROM crm_domain_performancesummary WHERE uuid = $1 AND ${performance_scope(null, ctx)}`, [uuid]))[0]
      const scoped = obj ? (ctx.unit_scope ?? {})[String(obj.team_uuid)] : ''
      if (!obj || (scoped && !person_in_unit(ctx, obj.team_uuid, scoped, obj.employee_uuid))) throw notFound()
      return to_json(await summary_payload(obj, ctx, { detail: true }))
    }
    const team = selected_team(ctx, request.query.team ?? null)
    const [month, end] = month_range(request.query.month ?? localDate(now()).slice(0, 7))
    const metric = request.query.metric ?? 'personal_sales'
    if (!(METRICS as readonly string[]).includes(metric)) throw validationError('Chỉ số xếp hạng không hợp lệ.')
    const refs = ('performance_employees' in ctx ? ctx.performance_employees : ctx.employees).filter((e: any) => e.team_uuid === team)
    const stored = new Map<string, any>()
    for (const o of await rows(`SELECT * FROM crm_domain_performancesummary WHERE team_uuid = $1 AND date = $2 AND ${performance_scope(null, ctx)}`, [team, month])) {
      stored.set(String(o.employee_uuid), o)
    }
    // Permission audit 18/12/2026: orders and costs of the viewer's Ads unit only (ADR-0092); a confirmed month has no
    // platform, so it follows the person's title.
    const unit = selected_unit(ctx, team, request.query.unit ?? null)
    if (unit) for (const key of [...stored.keys()]) if (!person_in_unit(ctx, team, unit, key)) stored.delete(key)
    const range = 'team_uuid = $1 AND date >= $2 AND date < $3'
    const orders: Rows = { where: `${range} AND ${unit_filter('Order', ctx, { team, unit })}`, params: [team, month, end] }
    const costs: Rows = { where: `${range} AND ${unit_filter('AdCost', ctx, { team, unit })}`, params: [team, month, end] }
    const computed = new Map<string, any>((await employee_groups(orders, costs, refs)).map(row => [row.key, row]))
    const people = new Map<string, any>(refs.filter((e: any) => !unit || person_in_unit(ctx, team, unit, e.uuid)).map((e: any) => [e.uuid, e]))
    for (const [key, obj] of stored) if (!people.has(key)) people.set(key, { uuid: key, name: obj.employee_name, code: obj.employee_code })
    for (const [key, row] of computed) {
      if (key !== 'unassigned' && !people.has(key)) people.set(key, { uuid: key, name: row.name, code: row.employee_code })
    }
    const results: Record<string, any>[] = []
    const { ads_employee_ids } = await import('./ads_participation.js')
    const allowed: Set<string> = await ads_employee_ids(ctx)
    for (const [key, person] of people) {
      if (!allowed.has(key)) continue
      const obj = stored.get(key)
      const row: Record<string, any> = obj ? await summary_payload(obj, ctx) : {
        uuid: null, version: 0, confirmed: false, confirmed_at: null, confirmed_name: '',
        ...Object.fromEntries(FIELDS.map(k => [k, null])), completion: null,
      }
      const own = computed.get(key) ?? metrics({}, null)
      Object.assign(row, {
        employee_uuid: key, employee_name: person.name, employee_code: person.code,
        computed: Object.fromEntries(Object.entries(own).filter(([k]) => !['key', 'name', 'employee_code'].includes(k))),
      })
      results.push(row)
    }
    results.sort((a, b) => {
      const an = a[metric] === null, bn = b[metric] === null
      if (an !== bn) return an ? 1 : -1
      const c = sortValue(b[metric]).cmp(sortValue(a[metric]))
      return c || cmp(a.employee_name, b.employee_name) || cmp(a.employee_uuid, b.employee_uuid)
    })
    let previous: PyDecimal | null = null, rank = 0
    for (const row of results) {
      const value = row[metric] === null ? null : dec(row[metric])
      if (value === null) row.rank = null
      else {
        if (previous === null || !value.eq(previous)) rank += 1
        row.rank = rank; previous = value
      }
    }
    const totalStats = (await rows(`SELECT ${ORDER_STATS} FROM crm_domain_order WHERE ${orders.where}`, orders.params))[0]
    const totalCost = (await rows(`SELECT sum(amount) AS total FROM crm_domain_adcost WHERE ${costs.where}`, costs.params))[0].total
    const total = metrics(totalStats, totalCost)
    return to_json({
      month: month.slice(0, 7), team_uuid: team, metric, results,
      computed_totals: total, unassigned: computed.get('unassigned') ?? null,
      definitions: 'Xếp hạng theo tổng kết Leader/CEO xác nhận; cùng Team và tháng. Số tự tính theo ngày tạo đơn và trạng thái mới nhất, chi phí theo ngày phát sinh; không phải doanh số cá nhân đã chốt hoặc lợi nhuận.',
    })
  }),
})

/** TargetInput serializer. */
export function TargetInput(data: any): Record<string, any> {
  const errors: Errors = {}
  const out = {
    team_uuid: uuidField(data, 'team_uuid', errors),
    employee_uuid: uuidField(data, 'employee_uuid', errors),
    month: charField(data, 'month', errors, { maxLength: 7 }),
    target: decimalField(data, 'target', errors, { maxDigits: 18, decimalPlaces: 2, min: 0, allowNull: true }),
    version: intField(data, 'version', errors, { min: 0 }),
    reason: charField(data, 'reason', errors, { maxLength: 1000, required: false, allowBlank: true, default: '' }),
  }
  if (Object.keys(errors).length) throw validationError(errors)
  return out
}

/** @transaction.atomic. `data`: team_uuid, employee_uuid, month, target (Decimal text or null), version, reason. */
export async function save_target(ctx: any, data: Record<string, any>): Promise<Record<string, any>> {
  return atomic(async () => {
    require_write(ctx, 'performance')
    const team = selected_team(ctx, String(data.team_uuid))
    const employee = String(data.employee_uuid)
    const [month] = month_range(data.month)
    revalidate_refs([{ team_uuid: team, employee_uuid: employee }], ctx)
    const person = person_in_team(ctx.employees as any[], employee, team)
    if (!person) throw new Error('StopIteration')
    if (!(await rows('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')).length) throw new Error('WriteLock matching query does not exist.')
    const code = performance_code(team, employee, month)
    let obj: Record<string, any> | null = (await rows('SELECT * FROM crm_domain_performancesummary WHERE code = $1 ORDER BY uuid LIMIT 1 FOR UPDATE', [code]))[0] ?? null
    if ((obj ? obj.version : 0) !== data.version) throw Conflict()
    const target = data.target === null || data.target === undefined ? null : dec(data.target)
    await validate_target_change(obj, target, month, ctx, data.reason ?? '')
    const current = obj ? dec(obj.clearance_target) : null
    if (obj && (current === null ? target === null : target !== null && current.eq(target))) return obj
    const before = obj ? await snapshot(obj, 'PerformanceSummary') : {}
    const created = !obj
    if (!obj) {
      const team_ref = (ctx.teams as any[]).find(t => t.uuid === team)
      obj = {
        uuid: randomUUID(), code, team_uuid: team, team_name: team_ref.name, employee_uuid: employee, employee_name: person.name,
        employee_code: person.code, date: month, version: 0, personal_sales: null, clearance_target: null, clearance_sales: null,
        clearance_profit: null, clearance_cost: null, confirmed_at: null, confirmed_by: null, confirmed_name: '', source_batch_id: null,
      }
    }
    obj.clearance_target = target
    obj.version += 1
    obj.updated_at = now().toISOString()
    const stored = target === null ? null : target.toString()
    if (created) {
      await currentDb().query(`INSERT INTO crm_domain_performancesummary (uuid, code, team_uuid, team_name, employee_uuid, employee_name, date, version,
        updated_at, employee_code, personal_sales, clearance_target, clearance_sales, clearance_profit, clearance_cost, confirmed_at, confirmed_by,
        confirmed_name, source_batch_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NULL, $11, NULL, NULL, NULL, NULL, NULL, '', NULL)`,
      [obj.uuid, code, team, obj.team_name, employee, obj.employee_name, month, obj.version, obj.updated_at, obj.employee_code, stored])
    } else {
      await currentDb().query('UPDATE crm_domain_performancesummary SET clearance_target = $2, version = $3, updated_at = $4 WHERE uuid = $1',
        [obj.uuid, stored, obj.version, obj.updated_at])
    }
    await createAudit({
      actor_uuid: ctx.employee_uuid, action: 'performance.target', kind: 'performance', object_uuid: obj.uuid,
      before, after: { ...(await snapshot(obj, 'PerformanceSummary')), _actor_name: ctx.display_name ?? 'Người quản lý' },
      reason: String(data.reason ?? '').trim(),
    })
    return obj
  })
}

export const TargetView = defineView({
  async post(request: Ctx) {
    const data = TargetInput(request.data)
    return to_json(await summary_payload(await save_target(request.auth, data), request.auth, { detail: true }))
  },
})
