// crm_domain/views.py — CRM records, imports, COD confirmation, workbook templates/exports, source files and reports.
//
// URLs (crm_domain/urls.py, mounted by urls.ts): context/, reports/, imports/, imports/<uuid>/, imports/<uuid>/commit/,
// imports/<uuid>/source/, templates/<str:kind>/, exports/<str:kind>/, settlements/<uuid>/confirm/, <str:kind>/,
// <str:kind>/<uuid>/.
// A Django queryset is a QS (table, SQL conditions, positional params) over the unaliased model table, so the SQL
// conditions of policy.scope / history_access.visible / ads_units.unit_filter apply as they are. Decimals in responses
// are written as str(Decimal) like CRMJSONRenderer; datetimes like DRF's JSONEncoder (UTC "Z").
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { type Ctx, type Errors, MSG, charField, currentDb, defineView, intField, notFound, now, permissionDenied, rawResponse, respond, uuidField, validationError, FORM_LISTS, setFormLists } from '@mrerp/core'
import { pyDiv } from '../../../core/src/extra/crm-cpqc-py.js'
import { drfJsonDateTime } from '../../../core/src/extra/crm-facebook-helpers.js'
import { PyDateTime } from '../../../core/src/extra/crm-campaigns-b-py.js'
import { crmMediaRoot } from '../../../core/src/extra/crm-sales-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyDateFromIso } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { pyStrip, pyUUID } from '../../../core/src/extra/crm-webcake-a-py.js'
import { allowed_batch, require_write, scope } from './policy.js'
import { MODELS, batch_payload, candidates, commit, confirm, preview, reconciliation, snapshot } from './services.js'
import { COLUMNS, workbook } from './workbooks.js'
import { cached_statistics } from './report_cache.js'

export { SheetInput } from './sheet_metrics.js'

type Model = 'Order' | 'AdCost' | 'Settlement'
const TABLE: Record<Model, string> = { Order: 'crm_domain_order', AdCost: 'crm_domain_adcost', Settlement: 'crm_domain_settlement' }

/** A filtered queryset: SQL conditions over the unaliased table and their positional parameters. */
export interface QS { model: Model; table: string; conds: string[]; params: unknown[] }

const newQS = (model: Model): QS => ({ model, table: TABLE[model], conds: [], params: [] })
const param = (qs: QS, v: unknown) => { qs.params.push(v); return `$${qs.params.length}` }
export const where = (qs: QS) => (qs.conds.length ? qs.conds.map(c => `(${c})`).join(' AND ') : 'TRUE')
/** Django icontains: UPPER(col::text) LIKE UPPER('%term%') with %, _ and \ escaped. */
const like = (term: string) => '%' + term.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_') + '%'
const icontains = (qs: QS, col: string, term: string) => `UPPER(${col}::text) LIKE UPPER(${param(qs, like(term))})`
const line = (cond: string) => `EXISTS (SELECT 1 FROM crm_domain_orderline l WHERE l.order_id = crm_domain_order.uuid AND ${cond})`
const isDec = (v: unknown): v is PyDecimal => v instanceof PyDecimal

/** CRMJSONRenderer: Decimal -> str(Decimal) (and nothing else changed). */
export function plain<T>(v: T): T {
  if (isDec(v)) return v.toString() as any
  if (Array.isArray(v)) return v.map(plain) as any
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v)) out[k] = plain(x)
    return out as T
  }
  return v
}

/** Python int(str) (surrounding whitespace, sign, '_' between digits). */
function pyIntStr(v: unknown): number {
  const s = String(v)
  if (!/^\s*[+-]?\d+(?:_\d+)*\s*$/.test(s)) throw new Error('ValueError')
  return Number(s.trim().replace(/_/g, ''))
}

/** get_object_or_404(...): Http404 -> DRF NotFound("No <Model> matches the given query."). */
const no_match = (model: string) => notFound(`No ${model} matches the given query.`)

export async function filtered(qs: QS, params: Record<string, any>, kind: string, allow_customer_search = false): Promise<QS> {
  for (const [key, op] of [['from', '>='], ['to', '<=']] as const) {
    if (params[key]) {
      let value: string
      try {
        value = pyDateFromIso(params[key])
      } catch {
        throw validationError('Ngày lọc không hợp lệ.')
      }
      qs.conds.push(`date ${op} ${param(qs, value)}`)
    }
  }
  if (params.from && params.to && params.from > params.to) throw validationError('Ngày bắt đầu phải trước ngày kết thúc.')
  if (kind !== 'settlements') {
    for (const key of ['team', 'employee']) {
      if (!params[key]) continue
      if (key === 'employee' && params[key] === 'unassigned') {
        // ADR-0128: "Chưa nhận diện" also holds the orders under an Ads code no ERP profile holds yet.
        let unowned: string[] = []
        if (params.team) {
          const { code_targets } = await import('./ads_code_fix.js')
          unowned = Object.entries(await code_targets(params.team)).filter(([, [, , owned]]) => !owned).map(([s]) => s)
        }
        qs.conds.push(`employee_uuid IS NULL OR employee_uuid::text = ANY(${param(qs, unowned)}::text[])`)
        continue
      }
      let value: string
      try {
        value = pyUUID(params[key])
      } catch {
        throw validationError('Bộ lọc Team/nhân sự không hợp lệ.')
      }
      qs.conds.push(`${key}_uuid = ${param(qs, value)}::uuid`)
    }
  }
  if (kind === 'orders') {
    if (params.product) qs.conds.push(line(`UPPER(l.product::text) = UPPER(${param(qs, params.product)})`))
    if (params.source) qs.conds.push(`source = ${param(qs, params.source)}`)
    if (params.status) qs.conds.push(`delivery = ${param(qs, params.status)}`)
  }
  if (kind === 'settlements' && params.status) qs.conds.push(params.status !== 'confirmed' ? 'confirmed_at IS NULL' : 'confirmed_at IS NOT NULL')
  const search = Array.from(pyStrip(String(params.search ?? ''))).slice(0, 200).join('')
  if (search) {
    if (kind === 'orders') {
      const terms = [icontains(qs, 'code', search), line(icontains(qs, 'l.product', search)), icontains(qs, 'waybill', search)]
      if (allow_customer_search) terms.push(icontains(qs, 'customer_name', search), icontains(qs, 'customer_phone', search))
      qs.conds.push(terms.join(' OR '))
    } else if (kind === 'costs') {
      qs.conds.push([icontains(qs, 'code', search), icontains(qs, 'account', search), icontains(qs, 'platform', search)].join(' OR '))
    } else {
      qs.conds.push([icontains(qs, 'code', search), icontains(qs, 'waybill', search), icontains(qs, 'period', search)].join(' OR '))
    }
  }
  return qs
}

export async function queryset(kind: string, ctx: Record<string, any>, params: Record<string, any>): Promise<QS> {
  if (!(kind in MODELS)) throw notFound()
  // The aggregate-only API must never fall through to generic records/export.
  if (kind === 'performance') throw notFound()
  let qs: QS
  if (kind === 'settlements') {
    if (['ads', 'viewer'].includes(ctx.role)) throw permissionDenied('Bạn không có quyền xem đối soát.')
    qs = newQS('Settlement')
    if ((ctx.role === 'leader' || ctx.team_read_access) && !ctx.company_scope) {
      qs.conds.push(`order_id IN (SELECT uuid FROM crm_domain_order WHERE ${scope(null, ctx)})`, 'confirmed_at IS NOT NULL')
    }
  } else {
    qs = newQS(MODELS[kind] as Model)
    qs.conds.push(scope(null, ctx))
  }
  if (kind === 'orders' && params.report_product) {
    const { order_ids } = await import('./product_report.js')
    const ids = (await order_ids(params, ctx)).filter(v => v !== null).map(String)
    qs.conds.push(`uuid::text = ANY(${param(qs, ids)}::text[])`)
  }
  if (kind === 'orders' || kind === 'costs') {
    const { visible, validate } = await import('./history_access.js')
    validate(ctx, params)
    qs.conds.push(visible(null, ctx))
  }
  if (kind === 'orders' || kind === 'costs') {
    const { unit_filter } = await import('./ads_units.js')
    const cond = unit_filter(MODELS[kind] as string, ctx, params) // ADR-0092; costs too (permission audit 18/12/2026)
    if (cond !== 'TRUE') qs.conds.push(cond)
  }
  return filtered(qs, params, kind, 'can_read_contacts' in ctx ? Boolean(ctx.can_read_contacts) : ctx.role !== 'ads')
}

async function rows(sql: string, params: unknown[] = []): Promise<any[]> {
  return (await currentDb().query(sql, params)).rows
}

function modelOf(obj: Record<string, any>): Model {
  if ('customer_phone' in obj) return 'Order'
  if ('collected' in obj && 'period' in obj) return 'Settlement'
  return 'AdCost'
}

export async function payload(obj: Record<string, any>, ctx: Record<string, any>, detail = false): Promise<Record<string, any>> {
  const model = modelOf(obj)
  const data: Record<string, any> = await snapshot(obj, model)
  data.uuid = String(obj.uuid); data.version = obj.version
  const can_read = Boolean(ctx.can_read_contacts) || ctx.role !== 'ads'
  let company: any = null
  if (model === 'Order') {
    const r = (await rows(`SELECT r.amount, r.currency, s.details, s.source_created_at, b.employee_code
      FROM crm_domain_webcakereportorder r JOIN crm_domain_webcakesourceorder s ON s.id = r.source_id
      JOIN crm_domain_webcakereportbinding b ON b.id = r.binding_id WHERE r.order_id = $1 LIMIT 1`, [obj.uuid]))[0]
    if (r) {
      const details = r.details ?? {}
      const get = (o: any, k: string, d: unknown = null) => (o && typeof o === 'object' && k in o ? o[k] : d)
      data.pricing = { amount: r.amount !== null ? String(r.amount) : null, currency: r.currency, shipping: get(details, 'shipping_fee'), source: 'webcake' }
      data.marketing = { campaign_name: r.employee_code, landing_url: get(details, 'location', '') }
      data.can_edit_price = false
      // 28/11 (user): the orders table column "Nguồn" shows only Ladipage or Webcake (ADR-0109).
      // ADR-0119: an order Webcake never sent, added from the company Sheet.
      const truthy = (v: unknown) => !(v === null || v === undefined || v === false || v === 0 || v === '' || (Array.isArray(v) && !v.length)
        || (typeof v === 'object' && v !== null && !Array.isArray(v) && !Object.keys(v).length))
      data.source_platform = get(details, 'transport') === 'company_sheet' || truthy(get(details, 'company_sheet')) ? 'Sheet'
        : get(details, 'source_platform') === 'ladipage' ? 'Ladipage' : 'Webcake'
      data.order_context = { placed_at: PyDateTime.of(r.source_created_at).isoformat(), package: null }
      const normalized = get(details, 'normalized')
      if (truthy(normalized)) {
        Object.assign(data.pricing, {
          shipping: get(normalized, 'shipping'), source: get(normalized, 'price_source'),
          source_amount: get(normalized, 'raw_amount'), source_shipping: get(normalized, 'raw_shipping'),
          warnings: get(normalized, 'warnings', []), difference: get(normalized, 'difference'),
        })
        data.order_context.package = get(normalized, 'combo')
      }
    }
    company = (await rows('SELECT * FROM crm_domain_companyordersource WHERE order_id = $1 LIMIT 1', [obj.uuid]))[0] ?? null
    if (company) {
      const { marketing_summary } = await import('./order_marketing.js')
      const row = company.row ?? {}
      const rget = (k: string) => (k in row ? row[k] : null)
      data.marketing = marketing_summary(row)
      data.pricing = { ...company.pricing, version: company.version }
      data.can_edit_price = ['ceo', 'leader', 'accountant'].includes(ctx.role)
        && (!ctx.team_read_access || ((ctx.write_teams ?? []) as any[]).map(t => t.uuid).includes(String(obj.team_uuid)))
      data.order_context = { placed_at: rget('placed_at'), package: rget('package') }
    }
  }
  if (ctx.role === 'ads' && !ctx.can_read_contacts) {
    for (const field of ['customer_name', 'customer_phone', 'customer_address', 'cod_due']) delete data[field]
  }
  if (model === 'Order' && detail && can_read) {
    data.reconciliation = plain(await reconciliation(obj as any))
    if (company) {
      const row = company.row ?? {}
      data.company_import = Object.fromEntries(['row_number', 'placed_at', 'timezone', 'source_code', 'package', 'landing_url'].map(k => [k, k in row ? row[k] : null]))
      data.company_import.batch_uuid = String(company.batch_id)
    }
  }
  if (model === 'Settlement') {
    const order = obj.order_id ? (await rows('SELECT code FROM crm_domain_order WHERE uuid = $1', [obj.order_id]))[0] : null
    data.order_code = order ? order.code : null
    data.status = obj.confirmed_at ? 'Đã xác nhận' : 'Cần kiểm tra'
    if (['ceo', 'accountant'].includes(ctx.role) && !obj.confirmed_at) {
      const matches = await candidates({ waybill: obj.waybill, carrier: obj.carrier })
      data.candidates = matches.slice(0, 20).map(o => ({ uuid: String(o.uuid), code: o.code, value: o.value, team_name: o.team_name }))
      data.can_confirm = matches.length === 1
    }
  }
  if (detail && can_read) {
    data.history = (await rows('SELECT action, created_at, reason, before, after FROM crm_domain_audit WHERE object_uuid = $1 ORDER BY created_at DESC LIMIT 100', [obj.uuid]))
      .map(a => ({ action: a.action, created_at: drfJsonDateTime(a.created_at), reason: a.reason, before: a.before, after: a.after }))
  }
  return data
}

export const ContextView = defineView({
  async get(request: Ctx) {
    const { report_display_references, report_tab_labels } = await import('./campaign_identity.js')
    const ctx = request.auth
    const refs: any[] = 'performance_employees' in ctx ? ctx.performance_employees : (ctx.employees ?? [])
    const labels = await report_display_references(refs)
    const tabs = await report_tab_labels(refs, labels)
    const { window } = await import('./history_access.js')
    const { can_open_connections } = await import('./webcake_manage.js' as string)
    return {
      ...ctx, history_window: window(ctx), can_open_connections: await can_open_connections(ctx), can_open_camp_rules: await can_open_connections(ctx) || (ctx.camp_rule_teams ?? []).length > 0, report_employees: refs.map(person => ({
        // User 01/12/2026: erp_code orders the report tabs (MRE2 before MRE10); tab_label names them.
        ...person, code: labels[person.uuid].code, erp_code: 'code' in person ? person.code : '',
        tab_label: tabs[person.uuid],
      })), ...await manual_tabs(ctx),
    }
  },
})

/** ADR-0122: report tabs added by hand (an Ads code or an ERP person of any job title), per readable Team. */
export async function manual_tabs(ctx: Record<string, any>): Promise<{ report_tabs: any[] }> {
  const teams = new Set(((ctx.teams ?? []) as any[]).filter(t => t.uuid).map(t => String(t.uuid)))
  try {
    const { tabs_of } = await import('./report_tabs.js')
    return { report_tabs: teams.size ? await tabs_of(ctx, teams) : [] }
  } catch { // the context never fails because of an optional table
    return { report_tabs: [] }
  }
}

const ORDERINGS = new Set(['date', '-date', 'code', '-code', 'value', '-value', 'amount', '-amount'])
const orderSql = (order: string) => (order.startsWith('-') ? `${order.slice(1)} DESC` : `${order} ASC`)

async function records_get(request: Ctx, kind: string, uuid: string | null = null): Promise<unknown> {
  const auth = request.auth, query = request.query
  const qs = await queryset(kind, auth, query)
  if (uuid) {
    const p = [...qs.params, uuid]
    const obj = (await rows(`SELECT * FROM ${qs.table} WHERE ${where(qs)} AND uuid = $${p.length}::uuid LIMIT 1`, p))[0]
    if (!obj) throw no_match(qs.model)
    return payload(obj, auth, true)
  }
  const order = 'ordering' in query ? query.ordering : '-date'
  if (!ORDERINGS.has(order) || (order.includes('value') && kind !== 'orders') || (order.includes('amount') && kind !== 'costs')) {
    throw validationError('Thứ tự sắp xếp không được hỗ trợ.')
  }
  let page: number, size: number
  try {
    page = pyIntStr('page' in query ? query.page : 1); size = pyIntStr('page_size' in query ? query.page_size : 50)
    if (page < 1 || size < 1 || size > 100) throw new Error('ValueError')
  } catch {
    throw validationError('Trang hoặc số dòng không hợp lệ.')
  }
  const w = where(qs)
  const count = Number((await rows(`SELECT count(*)::int AS n FROM ${qs.table} WHERE ${w}`, qs.params))[0].n)
  let extra: Record<string, any> = {}
  if (kind === 'orders') {
    const groups: Record<string, any[]> = {}
    groups.date = (await rows(`SELECT date, count(DISTINCT uuid)::int AS count FROM crm_domain_order WHERE ${w} GROUP BY date ORDER BY date`, qs.params))
      .map(r => ({ date: r.date, count: r.count }))
    groups.team = (await rows(`SELECT team_uuid, team_name, count(DISTINCT uuid)::int AS count FROM crm_domain_order WHERE ${w}
      GROUP BY team_uuid, team_name ORDER BY team_uuid, team_name`, qs.params)).map(r => ({ team_uuid: r.team_uuid, team_name: r.team_name, count: r.count }))
    groups.employee = (await rows(`SELECT employee_uuid, employee_name, count(DISTINCT uuid)::int AS count FROM crm_domain_order WHERE ${w}
      GROUP BY employee_uuid, employee_name ORDER BY employee_uuid, employee_name`, qs.params))
      .map(r => ({ employee_uuid: r.employee_uuid, employee_name: r.employee_name, count: r.count }))
    groups.product = (await rows(`SELECT l2.product AS lines__product, count(DISTINCT crm_domain_order.uuid)::int AS count FROM crm_domain_order
      LEFT JOIN crm_domain_orderline l2 ON l2.order_id = crm_domain_order.uuid
      WHERE crm_domain_order.uuid IN (SELECT uuid FROM crm_domain_order WHERE ${w}) GROUP BY l2.product ORDER BY l2.product`, qs.params))
      .map(r => ({ lines__product: r.lines__product, count: r.count }))
    const { sales_summary } = await import('./combo_pricing.js')
    let review_count = 0
    if (['ceo', 'leader', 'accountant'].includes(auth.role)) {
      const { review_filters } = await import('./review_filters.js')
      const { scoped: webcake_scoped, review_attention } = await import('./webcake_review.js')
      const company = await review_filters('CompanyOrderSource', query, { ctx: auth })
      const inbox = await review_filters('WebcakeWebhookInbox', query, { day_field: 'source_day', ctx: auth })
      review_count = Number((await rows(`SELECT count(*)::int AS n FROM crm_domain_companyordersource WHERE state = 'pending' AND ${scope(null, auth)} AND ${company}`))[0].n)
        + Number((await rows(`SELECT count(*)::int AS n FROM crm_domain_webcakewebhookinbox WHERE ${await webcake_scoped(auth)} AND ${review_attention()} AND ${inbox}`))[0].n)
    }
    const { ninety } = await import('./mkt_sales_display.js')
    // ADR-0075 (user 04/12/2026: 0.9 everywhere): the Doanh số totals of the list show 90%; each order keeps its price.
    const summary = await sales_summary({ sql: `SELECT uuid FROM crm_domain_order WHERE ${w}`, params: qs.params } as any)
    const sales: Record<string, any[]> = {}
    for (const [k, list] of Object.entries(summary)) {
      sales[k] = list.map(b => ({ ...b, currencies: Object.fromEntries(Object.entries(b.currencies as Record<string, unknown>).map(([c, v]) => [c, ninety(v)])) }))
    }
    extra = { sales: plain(sales), groups, review_count }
  }
  const results = await rows(`SELECT * FROM ${qs.table} WHERE ${w} ORDER BY ${orderSql(order)}, uuid ASC LIMIT ${size} OFFSET ${(page - 1) * size}`, qs.params)
  const out: any[] = []
  for (const o of results) out.push(await payload(o, auth))
  return { count, ...extra, page, page_size: size, results: out }
}

export const RecordsView = defineView({
  get: (request: Ctx) => records_get(request, request.params.kind, request.params.uuid ?? null),
})

/** DRF FileField of a multipart upload (request.data[name]). */
function fileField(data: any, name: string, errors: Errors): { filename: string; data: Buffer } | undefined {
  const v = data?.[name]
  if (v === undefined || v === null || v === '') { errors[name] = [MSG['FileField.required']]; return undefined }
  if (typeof v !== 'object' || !Buffer.isBuffer(v.data)) { errors[name] = [MSG['FileField.invalid']]; return undefined }
  if (!v.filename) { errors[name] = [MSG['FileField.no_name']]; return undefined }
  if (!v.data.length) { errors[name] = [MSG['FileField.empty']]; return undefined }
  return v
}

/** UploadInput: kind ChoiceField(MODELS), file FileField. */
export function UploadInput(data: any): { kind: string; file: { filename: string; data: Buffer } } {
  const errors: Errors = {}
  const kinds = Object.keys(MODELS)
  let kind: string | undefined
  if (!data || !('kind' in data)) errors.kind = [MSG['ChoiceField.required']]
  else if (!kinds.includes(String(data.kind))) errors.kind = [MSG['ChoiceField.invalid_choice'].replace('{input}', String(data.kind))]
  else kind = String(data.kind)
  const file = fileField(data, 'file', errors)
  if (Object.keys(errors).length) throw validationError(errors)
  return { kind: kind!, file: file! }
}

/** CommitInput: version IntegerField(min_value=1), reason CharField(required=False, allow_blank, max_length=1000, default=""). */
export function CommitInput(data: any, { order_uuid = false } = {}): { version: number; reason: string; order_uuid?: string } {
  const errors: Errors = {}
  const version = intField(data, 'version', errors, { min: 1 })
  const reason = charField(data, 'reason', errors, { required: false, allowBlank: true, maxLength: 1000, default: '' })
  const out: any = { version, reason: reason ?? '' }
  if (order_uuid) out.order_uuid = uuidField(data, 'order_uuid', errors)
  if (Object.keys(errors).length) throw validationError(errors)
  return out
}
/** ConfirmInput(CommitInput): + order_uuid UUIDField. */
export const ConfirmInput = (data: any) => CommitInput(data, { order_uuid: true }) as { version: number; reason: string; order_uuid: string }

/** request.data with the multipart files merged in, like DRF. */
function request_data(request: Ctx): Record<string, any> {
  const data: Record<string, any> = { ...(request.data && typeof request.data === 'object' ? request.data : {}) }
  for (const f of request.files ?? []) data[f.field] = { filename: f.filename, data: f.data, size: f.data.length, name: f.filename }
  const lists = request.data?.[FORM_LISTS]
  if (lists) setFormLists(data, lists) // keep QueryDict.getlist for ListField (e.g. Sheet `sources`)
  return data
}

async function get_batch(uuid: string): Promise<any> {
  const batch = (await rows('SELECT * FROM crm_domain_importbatch WHERE uuid = $1', [uuid]))[0]
  if (!batch) throw no_match('ImportBatch')
  return batch
}

async function imports_get(request: Ctx, uuid: string | null = null): Promise<unknown> {
  const auth = request.auth
  require_write(auth, 'orders')
  if (uuid) {
    const batch = await get_batch(uuid)
    if (batch.kind === 'company_orders') {
      const { company_payload } = await import('./company_orders.js')
      return await company_payload(batch, auth)
    }
    if (batch.kind === 'sheet_metrics') {
      const { sheet_payload } = await import('./sheet_metrics.js')
      return sheet_payload(batch, auth)
    }
    return batch_payload(batch, auth)
  }
  const conds: string[] = []
  if (request.query.kind === 'sheet_metrics') {
    require_write(auth, 'sheet_metrics')
    conds.push(`kind = 'sheet_metrics'`)
  } else {
    conds.push(`NOT (kind = 'sheet_metrics')`)
  }
  const params: unknown[] = []
  if (auth.role === 'leader') {
    params.push(auth.employee_uuid)
    conds.push(`actor_uuid = $1::uuid`, `NOT (kind = 'settlements')`)
  }
  const result: any[] = []
  const at = now().getTime()
  for (const batch of await rows(`SELECT * FROM crm_domain_importbatch WHERE ${conds.join(' AND ')} ORDER BY created_at DESC LIMIT 100`, params)) {
    try {
      allowed_batch(batch, auth)
    } catch (e: any) {
      if (e?.status === 403) continue
      throw e
    }
    result.push({
      uuid: String(batch.uuid), kind: batch.kind, filename: batch.filename, created_at: drfJsonDateTime(batch.created_at),
      committed_at: drfJsonDateTime(batch.committed_at), error_count: (batch.errors ?? []).length, result: batch.result,
      source_available: !batch.purged_at && PyDateTime.of(batch.expires_at).toDate().getTime() > at,
    })
  }
  return { results: result }
}

async function imports_post(request: Ctx): Promise<unknown> {
  const auth = request.auth
  const data = request_data(request)
  if (data.kind === 'company_orders') {
    const { preview_company } = await import('./company_orders.js')
    const upload = (request.files ?? []).find(f => f.field === 'file')
    if (!upload) throw validationError('Chọn file XLSX.')
    let mapping: unknown
    try {
      mapping = JSON.parse('mapping' in data && typeof data.mapping === 'string' ? data.mapping : '{}')
    } catch {
      throw validationError('Mapping không hợp lệ.')
    }
    if ('mapping' in data && typeof data.mapping !== 'string') throw validationError('Mapping không hợp lệ.')
    return respond(201, plain(await preview_company({ filename: upload.filename, name: upload.filename, data: upload.data, size: upload.data.length },
      'timezone' in data ? data.timezone : 'Asia/Ho_Chi_Minh', mapping, auth)))
  }
  if (data.kind === 'sheet_metrics') {
    const { preview_sheet } = await import('./sheet_metrics.js')
    return respond(201, plain(await preview_sheet(data, auth)))
  }
  const v = UploadInput(data)
  const [batch, changes] = await preview(v.file, v.kind, auth)
  // Preview only echoes uploaded rows; never returns inaccessible database snapshots.
  return respond(201, { uuid: String(batch.uuid), kind: batch.kind, filename: batch.filename, version: batch.version, errors: batch.errors, changes, committed_at: null, result: {} })
}

export const ImportsView = defineView({
  get: (request: Ctx) => imports_get(request, request.params.uuid ?? null),
  post: (request: Ctx) => imports_post(request),
})

/** ImportDetailView(ImportsView): http_method_names = ["get", "head", "options"]. */
export const ImportDetailView = defineView({
  get: (request: Ctx) => imports_get(request, request.params.uuid ?? null),
})

export const CommitView = defineView({
  /** For sheet_metrics, also send complete=true to attest selected sources cover the selected employee/period. */
  async post(request: Ctx) {
    const uuid = request.params.uuid
    const batch = await get_batch(uuid)
    if (batch.kind === 'company_orders') {
      const { commit_company } = await import('./company_orders.js')
      const v = CommitInput(request.data)
      return plain(await commit_company(uuid, v.version, request.auth))
    }
    if (batch.kind === 'sheet_metrics') {
      const { commit_sheet } = await import('./sheet_metrics.js')
      return plain(await commit_sheet(uuid, request.data, request.auth))
    }
    const v = CommitInput(request.data)
    const done = await commit(uuid, v.version, request.auth, v.reason)
    return { uuid: String(done.uuid), committed_at: drfJsonDateTime(done.committed_at), version: done.version, result: done.result }
  },
})

export const ConfirmView = defineView({
  async post(request: Ctx) {
    const item = (await rows('SELECT * FROM crm_domain_settlement WHERE uuid = $1', [request.params.uuid]))[0]
    if (!item) throw no_match('Settlement')
    const v = ConfirmInput(request.data)
    const result = await confirm(item, v.version, v.order_uuid, request.auth, v.reason)
    return payload(result, request.auth, true)
  },
})

export function excel_response(data: Buffer, filename: string) {
  return rawResponse(200, data, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', {
    'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'private, no-store',
  })
}

export const TemplateView = defineView({
  async get(request: Ctx) {
    const kind = request.params.kind
    if (!(kind in COLUMNS)) throw notFound()
    require_write(request.auth, kind)
    return excel_response(await workbook(COLUMNS[kind], [], { ctx: request.auth, kind }), `MRECRM-${kind}-v1.xlsx`)
  },
})

export const ExportView = defineView({
  async get(request: Ctx) {
    const kind = request.params.kind
    const qs = await queryset(kind, request.auth, request.query)
    const w = where(qs)
    if (Number((await rows(`SELECT count(*)::int AS n FROM ${qs.table} WHERE ${w}`, qs.params))[0].n) > 5000) {
      throw validationError('Lọc tối đa 5.000 bản ghi trước khi xuất.')
    }
    let columns: [string, string][] = [['code', 'Mã'], ['date', 'Ngày'], ['team_name', 'Team'], ['employee_name', 'Nhân sự']]
    if (kind === 'orders') {
      columns = [...columns, ['source', 'Nguồn'], ['value', 'Giá trị'], ['processing', 'Xử lý'], ['delivery', 'Giao hàng'], ['payment', 'Thanh toán'], ['waybill', 'Vận đơn']]
      if (request.auth.can_read_contacts || request.auth.role !== 'ads') {
        columns = [...columns, ['customer_name', 'Tên khách'], ['customer_phone', 'Điện thoại'], ['customer_address', 'Địa chỉ']]
      }
    } else if (kind === 'costs') {
      columns = [...columns, ['platform', 'Nền tảng'], ['account', 'Tài khoản'], ['amount', 'Chi phí']]
    } else {
      columns = [...COLUMNS.settlements, ['order_code', 'Đơn khớp'], ['status', 'Đối soát']]
    }
    const data: Record<string, any>[] = []
    for (const o of await rows(`SELECT * FROM ${qs.table} WHERE ${w} ORDER BY date ASC, code ASC`, qs.params)) data.push(await payload(o, request.auth))
    return excel_response(await workbook(columns, data), `MRECRM-export-${kind}.xlsx`)
  },
})

const MIME: Record<string, string> = {
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xls': 'application/vnd.ms-excel',
  '.csv': 'text/csv', '.txt': 'text/plain', '.json': 'application/json', '.zip': 'application/zip', '.pdf': 'application/pdf',
}

/** django.utils.http.content_disposition_header(True, filename) */
function content_disposition(filename: string): string {
  if (/^[\x00-\x7f]*$/.test(filename)) return `attachment; filename="${filename.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  return `attachment; filename*=utf-8''${encodeURIComponent(filename).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`
}

export const SourceView = defineView({
  async get(request: Ctx) {
    const batch = await get_batch(request.params.uuid)
    allowed_batch(batch, request.auth)
    if (batch.purged_at || PyDateTime.of(batch.expires_at).toDate().getTime() <= now().getTime()) {
      return respond(410, { detail: 'File đã hết thời hạn lưu 90 ngày; dữ liệu đã nhập vẫn được giữ.' })
    }
    const root = resolve(crmMediaRoot())
    const path = resolve(root, batch.storage_key)
    let real = path, realRoot = root
    try { realRoot = realpathSync(root) } catch { /* missing root: nothing is inside it */ }
    try { real = realpathSync(path) } catch { /* missing file */ }
    const rel = relative(realRoot, real)
    if (rel.startsWith('..') || isAbsolute(rel) || !existsSync(real) || !statSync(real).isFile()) throw notFound('File nguồn không còn sẵn có.')
    const name: string = batch.filename
    const ext = (/\.[^.]+$/.exec(name.toLowerCase()) ?? [''])[0]
    const content = readFileSync(real)
    return rawResponse(200, content, MIME[ext] ?? 'application/octet-stream', {
      'Content-Length': String(content.length), 'Content-Disposition': content_disposition(name), 'Cache-Control': 'private, no-store',
    })
  },
})

const D0 = () => PyDecimal.of(0)
const decOrNull = (v: unknown): PyDecimal | null => (v === null || v === undefined ? null : PyDecimal.of(String(v)))

async function reports_get(request: Ctx): Promise<unknown> {
  const auth = request.auth, query = request.query
  if (query.report_source === 'facebook_sheet') {
    const { report_cpqc } = await import('./cpqc.js')
    const { filter_ads_report } = await import('./ads_participation.js')
    const report = await report_cpqc(query, auth)
    const { project } = await import('./mkt_sales_display.js')
    return plain(project(await filter_ads_report(report, auth), auth))
  }
  if (query.report_source === 'sheet') {
    const { report_sheet } = await import('./sheet_metrics.js')
    const { filter_ads_report } = await import('./ads_participation.js')
    const { project } = await import('./mkt_sales_display.js')
    return plain(project(await filter_ads_report(await report_sheet(query, auth, true, { by_unit: true }), auth), auth))
  }
  const oqs = await queryset('orders', auth, query)
  const orders = { where: `uuid IN (SELECT uuid FROM crm_domain_order WHERE ${where(oqs)})`, params: oqs.params }
  const cost_params: Record<string, string> = {}
  for (const key of ['from', 'to', 'team', 'unit', 'employee']) if (query[key]) cost_params[key] = query[key]
  const cqs = await queryset('costs', auth, cost_params)
  const costs = { where: where(cqs), params: cqs.params }
  const s = (await rows(`SELECT count(*)::int AS count, sum(value) AS total_value,
      count(*) FILTER (WHERE delivery = 'Giao thành công')::int AS delivered_count,
      sum(value) FILTER (WHERE delivery = 'Giao thành công') AS delivered_value,
      count(*) FILTER (WHERE delivery = 'Hoàn hàng')::int AS returned_count,
      count(*) FILTER (WHERE delivery = 'Đã hủy')::int AS cancelled_count,
      count(*) FILTER (WHERE value IS NULL)::int AS missing,
      count(*) FILTER (WHERE value IS NULL AND delivery = 'Giao thành công')::int AS missing_delivered
    FROM crm_domain_order WHERE ${orders.where}`, orders.params))[0]
  const cs = (await rows(`SELECT count(*)::int AS count, sum(amount) AS amount FROM crm_domain_adcost WHERE ${costs.where}`, costs.params))[0]
  const stats: Record<string, any> = { count: s.count, delivered_count: s.delivered_count, delivered_value: decOrNull(s.delivered_value),
    returned_count: s.returned_count, cancelled_count: s.cancelled_count }
  const n: number = s.count
  let value: PyDecimal | null = decOrNull(s.total_value) ?? D0()
  const spend = decOrNull(cs.amount)
  let delivered: PyDecimal | null = decOrNull(s.delivered_value) ?? D0()
  if (s.missing) value = null
  if (s.missing_delivered) delivered = null
  const { NINETY } = await import('./performance.js') // ADR-0075 (user 04/12/2026): shown sales totals are 90%
  value = value !== null ? value.mul(NINETY) : null
  delivered = delivered !== null ? delivered.mul(NINETY) : null
  const ratio = (a: PyDecimal | null, b: PyDecimal | number | null) => {
    if (a === null || b === null || b === 0 || (isDec(b) && b.isZero())) return null
    return pyDiv(a, isDec(b) ? b : PyDecimal.of(b)).quantize('0.01')
  }
  const result: Record<string, any> = { ...stats, value, delivered_value: delivered, ad_cost: spend, ad_cost_count: cs.count,
    average_order: ratio(value, n), cost_per_order: ratio(spend, n), order_value_to_ads: ratio(value, spend), delivered_value_to_ads: ratio(delivered, spend) }
  for (const state of ['delivered', 'returned', 'cancelled']) {
    result[`${state}_rate`] = ratio(PyDecimal.of(stats[`${state}_count`]).mul(100), n)
  }
  const groups: Record<string, any> = {}
  for (const field of ['date', 'team_uuid']) {
    const grouped = new Map<string, Record<string, any>>()
    for (const row of await rows(`SELECT ${field} AS f, count(*)::int AS count, count(*) FILTER (WHERE value IS NULL)::int AS missing, sum(value) AS value
        FROM crm_domain_order WHERE ${orders.where} GROUP BY ${field} ORDER BY ${field}`, orders.params)) {
      let v = decOrNull(row.value)
      if (row.missing) v = null
      if (v !== null) v = v.mul(NINETY)
      const key = row.f === null ? 'None' : String(row.f)
      grouped.set(key, { key, count: row.count, value: v, ad_cost: null })
    }
    for (const row of await rows(`SELECT ${field} AS f, sum(amount) AS amount FROM crm_domain_adcost WHERE ${costs.where} GROUP BY ${field} ORDER BY ${field}`, costs.params)) {
      const key = row.f === null ? 'None' : String(row.f)
      if (!grouped.has(key)) grouped.set(key, { key, count: 0, value: D0(), ad_cost: null })
      grouped.get(key)!.ad_cost = decOrNull(row.amount)
    }
    groups[field] = [...grouped.values()]
  }
  const { employee_groups, employee_day_groups } = await import('./performance.js')
  groups.employee_uuid = await employee_groups(orders, costs, auth.employees)
  groups.employee_date = await employee_day_groups(orders, costs)
  const { filter_ads_report } = await import('./ads_participation.js')
  const body = { metrics: result, groups, definitions: 'Đơn theo ngày tạo và trạng thái mới nhất; chi phí theo ngày phát sinh. So sánh Team/kỳ, không phải ROAS chiến dịch. Giá trị đã giao không phải tiền thực nhận. Thiếu dữ liệu hiển thị —.' }
  return plain(await filter_ads_report(body, auth))
}

export const ReportsView = defineView({
  /** Default CRM response unchanged. report_source=sheet / facebook_sheet: published aggregates; no source rows or PII. */
  get: cached_statistics(reports_get),
})
