// crm_domain/webcake_reporting.py — Published Webcake order totals, shared by Statistics and Ads ranking.
//
// Database values arrive as text (numeric, date, timestamptz); Decimals are PyDecimal, compared by value like Python.
import { createHash } from 'node:crypto'
import { currentDb } from '@mrerp/core'
import { pyJsonDumps } from '../../../core/src/extra/crm-cpqc-py.js'
import { createAudit, pyTruthy } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyEqual } from '../../../core/src/extra/crm-sales-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { isDict, pyStr, pyUUID } from '../../../core/src/extra/crm-webcake-a-py.js'
import { isoOf, localDateOf, whenUs } from '../../../core/src/extra/crm-webcake-c-time.js'
import { create, get, get_or_create, save } from './models.js'
import { record_publication } from './report_publication.js'
import { order_sales, rate_config, sales_amount, vnd, webcake_shipping } from './sales_amount.js'
import { summarize_report } from './sheet_metrics.js'
import { PERIOD_BINDINGS } from './report_freshness.js'
import { FOREIGN } from './currencies.js'
import { money } from './webcake_form_mapping.js'

export const ZONE = 'Asia/Ho_Chi_Minh'

const has = (o: any, k: string) => isDict(o) && Object.prototype.hasOwnProperty.call(o, k)
const dget = (o: any, k: string, dflt: unknown = null) => (has(o, k) ? o[k] : dflt)
const dec = (v: unknown): PyDecimal | null => (v === null || v === undefined ? null : v instanceof PyDecimal ? v : PyDecimal.of(String(v)))
/** str() of a Decimal value (None for null). */
const strDec = (v: unknown): string => (v === null || v === undefined ? 'None' : v instanceof PyDecimal ? v.toString() : String(v))
/** a != b for two Decimal-or-None values (Python compares Decimals by value). */
const decNe = (a: unknown, b: unknown): boolean => {
  const x = dec(a), y = dec(b)
  if (x === null || y === null) return x !== y
  return !x.eq(y)
}
const LIMIT = PyDecimal.of('1e16')
const CENT = '.01'

async function pyValueError(code: string): Promise<Error> {
  const { PyError } = await import('./webcake_sync.js')
  return new PyError('ValueError', code)
}

/** Decimal(str(raw)); InvalidOperation -> null marker (undefined). */
function decimalOfStr(raw: unknown): PyDecimal | undefined {
  try {
    if (typeof raw === 'number') return PyDecimal.of(raw)
    return PyDecimal.of(pyStr(raw))
  } catch {
    return undefined
  }
}

export function source_price(source: Record<string, any>, cfg: Record<string, any>): PyDecimal | null {
  const details = source.details ?? {}
  const normalized = dget(details, 'normalized')
  if (pyTruthy(normalized) && dget(normalized, 'version') === 'webcake-books-php-v1') {
    // ADR-0108: any non-VND currency the books rule read
    return (FOREIGN as readonly string[]).includes(dget(normalized, 'currency') as string) ? money(dget(normalized, 'amount')) : null
  }
  if (pyTruthy(normalized) && dget(normalized, 'version') === 'webcake-selected-v1') {
    return dget(normalized, 'currency') === 'VND' ? money(dget(normalized, 'amount')) : null
  }
  // Currency fallback is explicitly verified for this bound page, never global.
  const currency = pyTruthy(source.currency) ? source.currency : dget(cfg, 'verified_page_currency', '')
  if (currency !== 'VND' || source.amount === null || source.amount === undefined) return null
  const raw = dget(details, 'shipping_fee')
  if (raw === null || typeof raw === 'boolean') return null
  const shipping = decimalOfStr(raw)
  if (shipping === undefined) return null
  if (!shipping.isFinite() || shipping.lt(0)) return null
  if (!shipping.isZero() && !pyTruthy(dget(cfg, 'total_includes_shipping_verified', false))) {
    return null // Do not infer whether an unknown total includes shipping.
  }
  const price = dec(source.amount)!.sub(shipping)
  if (!price.isFinite() || price.lt(0) || price.ge(LIMIT) || !price.eq(price.quantize(CENT))) return null
  return price
}

/** Include accepted backfill without moving the live receiver's cutover. Returns the bindings (ordered by id). */
export async function period_bindings(team: string, period: string[], employees: Iterable<string> | null = null): Promise<any[]> {
  const params: unknown[] = [String(team), period]
  let cond = PERIOD_BINDINGS
  if (employees !== null) {
    params.push([...employees].map(String))
    cond += ` AND b.employee_uuid::text = ANY($3::text[])`
  }
  return (await currentDb().query(`SELECT b.* FROM crm_domain_webcakereportbinding b WHERE ${cond} ORDER BY b.id`, params)).rows
}

export async function history_permits(run: Record<string, any> | null, source: Record<string, any>, c: Record<string, any>): Promise<boolean> {
  if (run === null || run === undefined) return false
  const { source_date } = await import('./webcake_sync.js')
  // A payload flag alone must never bypass the cutover. Check persisted staging.
  const states = pyTruthy(dget(dget(c, 'report_binding', {}), 'attribution_key')) ? ['importing', 'done'] : ['importing']
  const fresh = (await currentDb().query(
    `SELECT * FROM crm_domain_webcakehistoryrun WHERE uuid = $1 AND state = ANY($2::text[]) AND organization_id = $3 AND team_uuid = $4 LIMIT 1`,
    [run.uuid, states, c.organization_id, c.team_uuid])).rows[0] as any
  if (!fresh || fresh.expected === null || !Array.isArray(fresh.rows) || fresh.rows.length !== fresh.expected) return false
  const d = source.details ?? {}
  if (source.known_test || dget(d, 'history_run_uuid') !== String(fresh.uuid) || dget(d, 'transport') !== 'webcake_api_history') return false
  const day = localDateOf(source.source_created_at, ZONE)
  if (day < String(fresh.date_from).slice(0, 10) || whenUs(source.source_created_at) > whenUs(fresh.until)) return false
  for (const r of fresh.rows as any[]) {
    if (r.source_id === String(source.source_id) && r.page_id === c.report_binding.page_id && pyEqual(r.display_id, source.display_id)
        && whenUs(source_date(r.created)) === whenUs(source.source_created_at)) return true
  }
  return false
}

const BINDING_KEYS = ['employee_uuid', 'team_uuid', 'employee_code', 'date_from', 'new_orders_from', 'price_mode', 'amount', 'currency', 'reporting_enabled'] as const

/** getattr(binding, k) != values[k] for a binding row (database text) and a Python value. */
function bindingDiffers(binding: Record<string, any>, k: string, v: any): boolean {
  const b = binding[k]
  switch (k) {
    case 'employee_uuid': case 'team_uuid': return String(b).toLowerCase() !== String(v).toLowerCase()
    case 'date_from': return String(b).slice(0, 10) !== v
    case 'new_orders_from': return whenUs(b) !== whenUs(v)
    case 'amount': return decNe(b, v)
    case 'reporting_enabled': return !pyEqual(b, v)
    default: return b !== v
  }
}

export async function publish_orders(c: Record<string, any>, ctx: Record<string, any>,
  { source_ids = null, history_run = null }: { source_ids?: string[] | null; history_run?: Record<string, any> | null } = {}): Promise<void> {
  const cfg = dget(c, 'report_binding')
  if (!pyTruthy(cfg)) return
  const uid = cfg.employee_uuid, team = c.team_uuid
  // ADR-0114: someone who left keeps the orders the form code gave them (evaluate() checks the leave day); a page
  // owner (no attribution_key) must still be a current member.
  const people = [...(dget(ctx, 'employees', []) as any[]), ...(pyTruthy(dget(cfg, 'attribution_key')) ? dget(ctx, 'former_employees', []) as any[] : [])]
  const { code_person, person_code } = await import('./ads_code_fix.js')
  const code = person_code(dget(cfg, 'attribution_key'))
  // ADR-0122: the stand-in person of an unmapped Ads code of this Team (never a free-form UUID).
  const stand_in = Boolean(code) && uid === code_person(team, code)
  if (!['ceo', 'leader'].includes(dget(ctx, 'role') as string) || !(stand_in || people.some(e => e.uuid === uid && e.team_uuid === team))) {
    throw await pyValueError('report_mapping_not_authorized')
  }
  const mode = cfg.price_mode
  if (!['fixed_test', 'source'].includes(mode) || cfg.currency !== 'VND') throw await pyValueError('report_price_not_confirmed')
  const amount = mode === 'fixed_test' ? PyDecimal.of(pyStr(cfg.amount)) : null
  if (amount !== null && (!amount.isFinite() || amount.le(0) || amount.ge(LIMIT) || !amount.eq(amount.quantize(CENT)))) {
    throw await pyValueError('invalid_report_price')
  }
  const { source_date } = await import('./webcake_sync.js')
  const values: Record<string, any> = {
    employee_uuid: pyUUID(uid), team_uuid: pyUUID(team), employee_code: cfg.employee_code,
    date_from: cfg.date_from, new_orders_from: source_date(cfg.new_orders_from),
    price_mode: mode, amount, currency: cfg.currency, reporting_enabled: dget(cfg, 'reporting_enabled', true),
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(values.date_from))) throw await pyValueError(`Invalid isoformat string: '${values.date_from}'`)
  const dbValues = { ...values, new_orders_from: isoOf(values.new_orders_from), amount: amount === null ? null : amount.toString() }
  const [binding, created] = await get_or_create('WebcakeReportBinding', {
    organization_id: c.organization_id, page_id: pyUUID(cfg.page_id), attribution_key: dget(cfg, 'attribution_key', ''),
  }, { defaults: dbValues })
  let price_changed = false
  if (!created && BINDING_KEYS.some(k => bindingDiffers(binding, k, values[k]))) {
    const immutable = BINDING_KEYS.filter(k => k !== 'price_mode' && k !== 'amount')
    if (immutable.some(k => bindingDiffers(binding, k, values[k]))
        || binding.price_mode !== 'fixed_test' || mode !== 'source'
        || !pyTruthy(dget(cfg, 'replace_fixed_test_price'))) {
      throw await pyValueError('existing_report_binding_changed')
    }
    const before = { price_mode: binding.price_mode, amount: strDec(binding.amount) }
    binding.price_mode = mode; binding.amount = null
    await save('WebcakeReportBinding', binding, { update_fields: ['price_mode', 'amount'] })
    await createAudit({ actor_uuid: c.actor_uuid, action: 'webcake_reporting.price_policy', kind: 'webcake_reporting',
      object_uuid: binding.page_id, before, after: { price_mode: 'source', verified_page_currency: dget(cfg, 'verified_page_currency', '') } })
    price_changed = true
  }
  const approved = new Set((dget(cfg, 'include_source_ids', []) as unknown[]).map(v => v))
  const params: unknown[] = [c.organization_id]
  let where = 'organization_id = $1'
  if (source_ids !== null && source_ids !== undefined) {
    params.push([...source_ids].map(String))
    where += ' AND source_id::text = ANY($2::text[])'
  }
  const sources = (await currentDb().query(`SELECT * FROM crm_domain_webcakesourceorder WHERE ${where} ORDER BY id`, params)).rows as any[]
  for (const source of sources) {
    const d = source.details ?? {}
    if (dget(d, 'page_id') !== cfg.page_id) continue
    const historical = await history_permits(history_run, source, c)
    if (!approved.has(String(source.source_id)) && (source.known_test
        || (whenUs(source.source_created_at) < whenUs(binding.new_orders_from) && !historical))) continue
    const day = localDateOf(source.source_created_at, ZONE)
    if (day < String(binding.date_from).slice(0, 10) && !historical) continue
    const basis: Record<string, unknown> = {}
    for (const k of ['page_id', 'full_name', 'phone_number', 'inserted_at']) basis[k] = dget(d, k)
    const fingerprint = createHash('sha256').update(pyJsonDumps(basis, { sort_keys: true }), 'utf8').digest('hex')
    let row: any = await get('WebcakeReportOrder', { source_id: source.id })
    let price: PyDecimal | null = amount !== null ? amount : source_price(source, cfg)
    if (price !== null && (!price.isFinite() || price.lt(0) || price.ge(LIMIT) || !price.eq(price.quantize(CENT)))) price = null
    const sameRow = (r: any) => r.business_hash === fingerprint && Number(r.binding_id) === Number(binding.id) && String(r.date).slice(0, 10) === day
    if (row && price_changed && sameRow(row)) {
      const before_price = strDec(row.amount)
      row.amount = price === null ? null : price.toString(); row.revision += 1
      await save('WebcakeReportOrder', row, { update_fields: ['amount', 'revision', 'updated_at'] })
      await createAudit({ actor_uuid: c.actor_uuid, action: 'webcake_reporting.source_price_correction',
        kind: 'webcake_reporting', object_uuid: source.source_id,
        before: { amount: before_price }, after: { amount: strDec(price), reason: 'user_confirmed_source_price' } })
      if (row.state === 'accepted') await record_publication('webcake', `${source.source_id}:${row.revision}`, day, day)
    }
    const before = row ? { state: row.state, amount: strDec(row.amount), reason: row.reason } : {}
    if (row && (!sameRow(row) || decNe(row.amount, price))) {
      if (row.reason !== 'content_conflict') {
        row.reason = 'content_conflict'
        await save('WebcakeReportOrder', row, { update_fields: ['reason', 'updated_at'] })
        await createAudit({ actor_uuid: c.actor_uuid, action: 'webcake_reporting.conflict', kind: 'webcake_reporting',
          object_uuid: source.source_id, before, after: { reason: row.reason } })
      }
      continue
    }
    if (row && row.state === 'accepted') continue // Processing/cancellation status does not subtract a submitted order.
    let state: string, reason: string
    if (dget(d, 'is_draft') === true) {
      [state, reason] = ['excluded', 'draft_form']
    } else if (dget(d, 'verified_form_submission') === true
        || (dget(d, 'is_draft') === false && typeof dget(d, 'status') === 'number' && Number.isInteger(d.status) && d.status === 0)
        || await verified_history_submission(history_run, source, c)) {
      [state, reason] = ['accepted', 'form_submitted']
    } else {
      [state, reason] = ['pending', 'unknown_source_status']
    }
    if (row && row.state === state && row.reason === reason) continue
    if (row === null) {
      const normalized = dget(d, 'normalized', {})
      const native_currency = dget(normalized, 'version') === 'webcake-books-php-v1' && (FOREIGN as readonly string[]).includes(source.currency) ? source.currency : 'VND'
      row = await create('WebcakeReportOrder', { source_id: source.id, binding_id: binding.id, date: day, business_hash: fingerprint,
        amount: price === null ? null : price.toString(), currency: native_currency, state, reason })
    } else {
      row.revision += 1
      row.state = state; row.reason = reason
      await save('WebcakeReportOrder', row)
    }
    await createAudit({ actor_uuid: c.actor_uuid, action: 'webcake_reporting.publish', kind: 'webcake_reporting',
      object_uuid: source.source_id, before, after: { state, amount: strDec(price), currency: row.currency, revision: row.revision } })
    if (state === 'accepted') await record_publication('webcake', `${source.source_id}:${row.revision}`, day, day)
  }
}

export async function verified_history_submission(run: Record<string, any> | null, source: Record<string, any>, config: Record<string, any>): Promise<boolean> {
  const { history_status_issue } = await import('./webcake_history_status.js')
  return history_status_issue(source.details) === null && await history_permits(run, source, config)
}

/** Days of `period` with a published Sheet row (crm_domain_sheetday) for `team`: on those days the Sheet owns the
 * Team's orders and sales (user 09/12/2026). */
export async function sheet_covered_days(team: string, period: string[]): Promise<Set<string>> {
  const rows = (await currentDb().query<{ date: string }>(
    'SELECT DISTINCT date::text AS date FROM crm_domain_sheetday WHERE team_uuid = $1 AND date = ANY($2::date[])',
    [String(team), period.map(d => String(d).slice(0, 10))])).rows
  return new Set(rows.map(r => String(r.date).slice(0, 10)))
}

export async function apply_report_sales(base: Record<string, any>, params: Record<string, any>, ctx: Record<string, any>,
  period: string[], team: string): Promise<Record<string, any>> {
  period = period.map(d => String(d).slice(0, 10))
  const { webcake_version } = await import('./report_freshness.js')
  const version = await webcake_version(ctx, team, period, params.employee || null)
  const employee = ctx.role === 'ads' && !pyTruthy(ctx.team_read_access) ? ctx.employee_uuid : params.employee
  // ADR-0122: an order counted under an Ads code counts for whoever holds the code now (else the code's own row).
  const { sources_of, target_of, UNASSIGNED } = await import('./ads_code_fix.js')
  let bindings = await period_bindings(team, period, employee ? await sources_of(team, [employee]) : null)
  if (!bindings.length) return base
  const { person_refs } = await import('./sheet_metrics.js')
  const people = person_refs(base.groups.employee_uuid)
  const daily: Record<string, any>[] = base.groups.employee_date
  // ADR-0128: orders under a code no ERP profile holds count in the Team's "Chưa nhận diện" row (no person uuid).
  const row_id = (r: Record<string, any>) => ((r.employee_uuid === null || r.employee_uuid === undefined)
    && String(r.key ?? '').endsWith('/' + UNASSIGNED) ? UNASSIGNED : r.employee_uuid)
  const visible = new Set(people.map(row_id))
  const owner_of = new Map<number, string>()
  for (const b of bindings) owner_of.set(Number(b.id), await target_of(team, b.employee_uuid))
  bindings = bindings.filter(b => visible.has(owner_of.get(Number(b.id))))
  if (!bindings.length) return base
  const { remember } = await import('./request_memo.js')
  const { selected_unit } = await import('./ads_units.js')
  const unit = selected_unit(ctx, team, params.unit ?? null) // user 20/11/2026: each unit's own PhP/VND box
  if (unit) { // the product report reads the same orders as this table (product_report.sales_rows)
    const { title_people } = await import('./ads_units.js')
    base.sales_unit = { unit, google_staff: [...title_people(ctx, team, 'GG')].sort() }
  }
  const rates: Record<string, Record<string, any>> = {}
  for (const month of new Set(period.map(d => d.slice(0, 7)))) {
    rates[month] = { ...await remember(['sales-rate', String(team), unit, month], () => rate_config(team, month, unit)) }
  }
  const fx = rates[period[0].slice(0, 7)]
  const by_person = new Map<string, any[]>()
  for (const b of bindings) {
    const owner = owner_of.get(Number(b.id))!
    if (!by_person.has(owner)) by_person.set(owner, [])
    by_person.get(owner)!.push(b)
  }
  const lookup = new Map<string, { orders: number; priced: number; sales: PyDecimal | null }>()
  const missing_fx = new Set<string>() // ADR-0108: an order currency with no rate box yet is reported, never guessed
  let unitCond = 'TRUE'
  if (unit) { // user 01/12/2026 (ADR-0094): each table counts the orders of its own platform, inside this Team
    const { report_order_unit } = await import('./ads_units.js')
    unitCond = report_order_unit(ctx, team, unit, { alias: 'o' })
  }
  // Only the keys webcake_shipping reads: normalized.version, normalized.shipping, shipping_fee.
  const orders = (await currentDb().query(`SELECT o.binding_id, o.date, o.amount, o.currency,
      s.details -> 'normalized' -> 'version' AS n_version, s.details -> 'normalized' -> 'shipping' AS n_shipping,
      s.details -> 'shipping_fee' AS shipping_fee
    FROM crm_domain_webcakereportorder o JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id
    WHERE o.binding_id = ANY($1::bigint[]) AND o.date = ANY($2::date[]) AND o.state = 'accepted' AND ${unitCond} ORDER BY o.id`,
  [bindings.map(b => b.id), period])).rows as any[]
  const cellKey = (owner: unknown, day: unknown) => JSON.stringify([owner, day])
  const money_of = order_sales(rates)
  for (const row of orders) {
    const day = String(row.date).slice(0, 10)
    const key = cellKey(owner_of.get(Number(row.binding_id)), day)
    let cell = lookup.get(key)
    if (!cell) { cell = { orders: 0, priced: 0, sales: null }; lookup.set(key, cell) }
    cell.orders += 1
    const { native, complete, converted } = money_of(row, day.slice(0, 7)) // ADR-0108: any currency's box
    if (converted !== null) {
      cell.sales = (cell.sales !== null && !cell.sales.isZero() ? cell.sales : PyDecimal.of(0)).add(converted)
      cell.priced += Number(complete)
    } else if (native !== null) {
      missing_fx.add(row.currency)
    }
  }
  const { daily_ratio_available } = await import('./report_ratios.js')
  const overlaps: any[] = []
  const sheet_days = await sheet_covered_days(team, period)
  for (const row of daily) {
    const owners = by_person.get(row_id(row)) ?? []
    const cell = lookup.get(cellKey(row_id(row), row.date))
    if (!cell && !owners.some(b => row.date >= String(b.date_from).slice(0, 10))) continue
    // A cutover date alone is not proof that a historical aggregate excludes
    // these orders. Preserve it until its overlap has been reconciled.
    const present = (v: unknown) => v !== null && v !== undefined
    if (row.sales_origin !== 'webcake' && (present(row.value) || present(row.count))) {
      if (cell) {
        row.sales_overlap_pending = true
        row.sales_scope_partial = true
        row.ratio_applicable = false
        overlaps.push({ employee_uuid: row.employee_uuid, date: row.date, webhook_orders: cell.orders })
      }
      continue
    }
    // User 09/12/2026 ("Sửa đi"): a day the Sheet was published for is the Sheet's for the whole Team. Webhook
    // orders of a row the Sheet has no number for (an unrecognised code, a person missing from the Sheet) are
    // already inside some Sheet person's total, so adding them would count them twice.
    if (sheet_days.has(String(row.date).slice(0, 10))) continue
    row.sales_origin = 'webcake'
    row.value = cell && cell.sales !== null ? cell.sales.toString() : null
    row.count = cell ? cell.orders : null
    row.sales_partial = !cell || cell.priced !== cell.orders
    row.sales_scope_partial = true
    row.ratio_scope = 'configured_sources'
    row.ratio_applicable = daily_ratio_available(row)
  }
  const { apply_evidence } = await import('./sales_reconciliation.js')
  await apply_evidence(daily, team, period)
  for (const row of daily) {
    if (row.sales_origin !== 'webcake') row.sales_reconciled = false
    if (pyTruthy(row.sales_reconciled) && pyTruthy(row.sales_confirmed_zero)) row.sales_partial = false
    row.ratio_applicable = daily_ratio_available(row)
  }
  const result: Record<string, any> = { ...base, ...summarize_report(daily, people, period, { [team]: true }, base.source) }
  result.webcake_sales = {
    employees: bindings.map(b => b.employee_code),
    test_price: bindings.some(b => b.price_mode === 'fixed_test'), partial_scope: true,
  }
  result.webcake_sales.version = version
  result.webcake_sales.overlap_pending = overlaps
  result.webcake_sales.sales_fx = { ...fx }
  result.sales_fx = { ...fx }
  result.definitions = 'CPQC từ Facebook · Đơn/doanh số Webcake từ ngày chuyển nguồn của nhân sự; các dòng còn lại giữ nguồn hiện có. Chỉ gồm trang đã kết nối. '
    + `Doanh số VND gồm tiền hàng + ship · Tỷ giá 1 PHP = ${fx.rate} VND (${fx.checked_on}).`
  if (missing_fx.size) {
    const issues = new Set<string>(pyTruthy(result.issues) ? result.issues : [])
    for (const c of missing_fx) issues.add(`Chưa có tỷ giá ${c} → VND cho tháng này; doanh số bằng ${c} chưa được tính. CEO/Kế toán nhập ở ô tỷ giá.`)
    result.issues = [...issues].sort()
  }
  return result
}
