// Port of crm_domain/webcake_review.py: receipt decisions and order projection share the published Webcake ledger.
// Querysets are WHERE fragments over crm_domain_webcakewebhookinbox (no alias), like history_access.visible and
// review_filters. Missing modules are imported lazily, where Python imports them inside the function.
import { own_teams } from './people_teams.js'
import { createHash } from 'node:crypto'
import { type Ctx, atomic, currentDb, defineView, notFound, now, permissionDenied, validationError } from '@mrerp/core'
import { drfJsonDateTime, pyStrUtc, tsKey } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyAstimezone, pyDateOf, pyInt, pyJsonDumpsUnicode, pyLocalize, type PyDateTime } from '../../../core/src/extra/crm-sales-py.js'
import { epochUs, parse_datetime, PyDateValueError } from '../../../core/src/extra/crm-sheet-b-pytime.js'
import { isDict, pyCasefold, pyGet, pyLen, pyStr, pyStrCmp, pyStrip, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { drfPyDateTime, pyIn, sqlLit, sqlUuidIn } from '../../../core/src/extra/crm-webcake-d-py.js'
import { create, get, save } from './models.js'
import { Conflict } from './services.js'
import { BlacklistUnavailable, check, InvalidPhone, lock, normalize_phone } from './webcake_blacklist.js'
import { customer_data, customer_issue } from './webcake_customer.js'
import { address_text, customer_address } from './webcake_address.js'

export const INBOX = 'crm_domain_webcakewebhookinbox'
export const SOURCE_TZ = 'Asia/Ho_Chi_Minh'

// ADR-0085: orders the system drops by itself (not recorded, no revenue); they never wait in review.
export const AUTO_EXCLUDED: Record<string, string> = {
  duplicate_auto_excluded: 'Tự loại: trùng đơn',
  no_product_auto_excluded: 'Tự loại: không chọn sản phẩm',
  invalid_phone_auto_excluded: 'Tự loại: SĐT sai',
  phone_blacklisted: 'Tự loại: SĐT trong blacklist',
  ads_code_missing_excluded: 'Tự loại: form thiếu mã Ads',
  source_status_cancelled: 'Tự loại: Webcake đã huỷ đơn',
  pos_canceled: 'Tự loại: POS đã huỷ đơn',
}

/** Customer order time; Webcake sends both naive local and UTC strings. */
export function order_moment<F>(inserted_at: unknown, fallback: F): PyDateTime | F {
  let created: PyDateTime | null
  try {
    created = parse_datetime(pyTruthy(inserted_at) ? pyStr(inserted_at) : '')
  } catch (e) {
    if (!(e instanceof PyDateValueError)) throw e
    created = null
  }
  if (created === null) return fallback
  return created.offset === null ? pyLocalize(created, SOURCE_TZ) : created
}

const DATE_MIN = '0001-01-01'
const cmp = (a: string | bigint, b: string | bigint) => (a < b ? -1 : a > b ? 1 : 0)

/** Newest order day first, then newest order time; one light query, no payloads. */
export async function newest_pks(qs: string, params: unknown[] = []): Promise<string[]> {
  const rows = (await currentDb().query<any>(
    `SELECT uuid::text AS pk, source_day::text AS source_day, received_at, payload ->> 'inserted_at' AS inserted_at FROM ${INBOX} WHERE ${qs}`, params)).rows
  const keyed = rows.map(r => {
    const moment = order_moment(r.inserted_at, null as PyDateTime | null)
    return {
      pk: String(r.pk), day: r.source_day ?? DATE_MIN,
      moment: moment === null ? tsKey(r.received_at) : BigInt(epochUs(moment)), received: tsKey(r.received_at),
    }
  })
  // sorted(..., reverse=True): a full key is unique (the pk), so a plain descending sort matches.
  keyed.sort((a, b) => cmp(b.day, a.day) || cmp(b.moment, a.moment) || cmp(b.received, a.received) || pyStrCmp(b.pk, a.pk))
  return keyed.map(r => r.pk)
}

export function identity(c: Record<string, any>, payload: Record<string, any>): Record<string, any> {
  payload = customer_data(payload)
  let mapping = pyGet(c, 'form_mapping')
  // Lazy like Python (from .currencies import FOREIGN); currencies is loaded statically through the mappings.
  if (!pyTruthy(mapping) && pyTruthy(pyGet(c, 'dynamic_page')) && pyIn(FOREIGN_LIST(), pyGet(payload, 'currency'))) {
    mapping = default_policy(pyGet(c, 'team_uuid'), pyGet(payload, 'currency')) // 25/11 / ADR-0108: same generic reading as processing
  }
  let product: unknown
  if (pyTruthy(mapping)) product = pyGet(normalize(payload, mapping), 'product', '')
  else product = pyTruthy(pyGet(c, 'dynamic_page')) ? pyGet(payload, 'product', '') : pyGet(c, 'product', '')
  // 02/12/2026: a long name (several Thai + English titles) is still a product; only the stored column is cut to
  // 200 below, the repeat key keeps the whole name (it used to drop names over 200 and hold the order).
  const valid_product = typeof product === 'string' && !!pyStrip(product) && !['product', 'undefined', 'null'].includes(pyCasefold(pyStrip(product)))
  let phone: string, day: string
  try {
    phone = normalize_phone(pyGet(payload, 'phone_number'))
    const raw = pyGet(payload, 'inserted_at', '')
    if (typeof raw !== 'string') throw new TypeError('fromisoformat: argument must be str')
    let created = parse_datetime(raw)
    if (created === null) return {}
    if (created.offset === null) created = pyLocalize(created, c.source_timezone)
    day = pyDateOf(pyAstimezone(created, c.source_timezone))
  } catch (e) {
    if (e instanceof TypeError || e instanceof InvalidPhone || e instanceof PyDateValueError) return {}
    throw e
  }
  if (!valid_product) {
    return { duplicate_group: '', normalized_phone: phone, product: '', source_day: day, team_uuid: c.team_uuid, employee_uuid: c.report_binding.employee_uuid }
  }
  const name = pyStrip(product as string)
  const key = createHash('sha256').update(`${c.organization_id}|${phone}|${pyCasefold(name)}|${day}`, 'utf8').digest('hex')
  return { duplicate_group: key, normalized_phone: phone, product: [...name].slice(0, 200).join(''), source_day: day, team_uuid: c.team_uuid, employee_uuid: c.report_binding.employee_uuid }
}

/** Caller holds the group lock until publication commits. */
export async function gate(row: Record<string, any>): Promise<boolean> {
  if (!row.product || !row.duplicate_group) { row.reason = 'missing_product_mapping'; return false }
  let version: number, blocked: boolean
  try {
    [version, blocked] = await check(row.normalized_phone, row.team_uuid)
    row.blacklist_version = version
  } catch (e) {
    if (!(e instanceof BlacklistUnavailable)) throw e
    row.reason = 'blacklist_unavailable'
    row.next_attempt_at = new Date(now().getTime() + 60_000)
    return false
  }
  if (blocked) { row.state = 'excluded'; row.reason = 'phone_blacklisted'; return false }
  if (row.review_decision === 'exclude') { row.state = 'excluded'; row.reason = 'duplicate_rejected'; return false }
  if (await later_duplicate(row)) {
    row.state = 'excluded'; row.reason = 'duplicate_auto_excluded'; row.next_attempt_at = null
    return false
  }
  return true
}

/**
 * ADR-0085: a repeat of an earlier or accepted order (same phone, product, day) is dropped.
 * Caller holds the group lock. A reviewer's earlier "keep" decision is still honoured.
 */
export async function later_duplicate(row: Record<string, any>): Promise<boolean> {
  const { matching_orders, first_in_group } = await import('./webcake_duplicates.js')
  if (row.review_decision === 'keep') return false
  const matches = await matching_orders(row)
  return matches.length > 0 && !first_in_group(row, matches)
}

/** Blacklist answer for orders held for another reason; null when the file is unreadable. */
export async function blacklisted(row: Record<string, any>): Promise<boolean | null> {
  let version: number, blocked: boolean
  try {
    [version, blocked] = await check(row.normalized_phone, row.team_uuid)
  } catch (e) {
    if (e instanceof BlacklistUnavailable) return null
    throw e
  }
  row.blacklist_version = version
  return blocked
}

/** The address the customer typed, read from the webhook evidence like the review screen does ('' if none). */
export async function inbox_address(source: Record<string, any>): Promise<string> {
  const payload = (await currentDb().query<any>(
    `SELECT payload FROM ${INBOX} WHERE organization_id = $1 AND display_id = $2 ORDER BY last_received_at DESC LIMIT 1`,
    [source.organization_id, source.display_id])).rows[0]?.payload
  return pyTruthy(payload) ? address_text(payload) : ''
}

const cut = (s: string, n: number) => [...s].slice(0, n).join('')

/** Create one ordinary Order, not a second revenue counter. `report` is a WebcakeReportOrder row (source/binding
 * are loaded when not attached as report.source / report.binding). */
export async function project(report: Record<string, any>, ctx: any, product: unknown, location = ''): Promise<void> {
  void location
  if (report.state !== 'accepted' || report.order_id) return
  const source = isDict(report.source) ? report.source : await get('WebcakeSourceOrder', { id: report.source_id })
  const binding = isDict(report.binding) ? report.binding : await get('WebcakeReportBinding', { id: report.binding_id })
  let person: Record<string, any> = (pyGet(ctx, 'employees', []) as any[]).find(p => p.uuid === pyStr(binding.employee_uuid)) ?? {}
  const { CODE_NAME, person_code } = await import('./ads_code_fix.js')
  if (person_code(binding.attribution_key)) person = { name: CODE_NAME + person_code(binding.attribution_key) } // ADR-0122: an order counted under an unmapped Ads code
  const team: Record<string, any> = (pyGet(ctx, 'teams', []) as any[]).find(t => t.uuid === pyStr(binding.team_uuid)) ?? {}
  const d = source.details ?? {}
  const order = await create('Order', {
    customer_address: await inbox_address(source), code: `WC-${source.source_id}`, team_uuid: binding.team_uuid, team_name: pyGet(team, 'name', ''),
    employee_uuid: binding.employee_uuid, employee_name: pyGet(person, 'name', binding.employee_code), date: report.date,
    source: 'Webcake', customer_name: cut(pyTruthy(d.full_name) ? pyStr(d.full_name) : '', 160), customer_phone: cut(pyTruthy(d.phone_number) ? pyStr(d.phone_number) : '', 40),
    processing: 'Đã tiếp nhận', delivery: 'Chưa có dữ liệu giao hàng', payment: 'Chưa có dữ liệu', value: report.currency === 'VND' ? report.amount : null,
  })
  await create('OrderLine', { order_id: order.uuid, code: 'webcake', product: cut(pyStr(pyTruthy(product) ? product : 'Chưa có mapping sản phẩm'), 200), quantity: null, unit_price: null })
  report.order_id = order.uuid; report.order = order
  await currentDb().query('UPDATE crm_domain_webcakereportorder SET order_id = $1 WHERE id = $2', [order.uuid, report.id])
}

/** Receipts the viewer may handle (a WHERE fragment over crm_domain_webcakewebhookinbox). */
export async function scoped(ctx: any): Promise<string> {
  if (!['ceo', 'accountant', 'leader'].includes(pyGet(ctx, 'role'))) throw permissionDenied('Không có quyền xử lý đơn Webcake.')
  const parts: string[] = []
  if (ctx.role === 'leader' || pyTruthy(pyGet(ctx, 'team_read_access'))) {
    parts.push(sqlUuidIn('team_uuid', (pyGet(ctx, 'teams', []) as any[]).map(t => t.uuid)))
  }
  const { visible } = await import('./history_access.js')
  parts.push(visible(null, ctx, 'source_day', { fallback: 'received_at' }))
  return `(${parts.join(' AND ')})`
}

/** ADR-0085: blacklisted and other auto-dropped orders are done; only pending ones need people. */
export function review_attention(): string {
  return "(state = 'pending')"
}

/** Explain the observed data, without weakening validation or changing orders. */
export function review_diagnosis(row: Record<string, any>, customer: Record<string, any>): [string, string] {
  const issue = customer_issue(row.payload)
  if (issue === 'invalid_customer_phone') {
    const fields = isDict(pyGet(row.payload, 'fields')) ? row.payload.fields : {}
    let raw = pyGet(row.payload, 'phone_number')
    if (raw === null || (typeof raw === 'string' && !pyStrip(raw))) raw = pyGet(fields, 'phone_number')
    if (raw === null || (typeof raw === 'string' && !pyStrip(raw))) return ['Thiếu số điện thoại', 'Webcake chưa gửi số điện thoại của khách.']
    if (typeof raw !== 'string') return ['Chưa đọc được số điện thoại', 'Trường điện thoại nguồn không phải chuỗi; không tự thêm số 0 hoặc mã quốc gia.']
    const digits = (customer.phone_number as string).replace(/\P{Nd}/gu, '')
    const n = pyLen(digits)
    if (n > 0 && n < 6) return [`Số điện thoại chỉ có ${n} chữ số`, 'Cần kiểm tra số khách đã nhập; chưa thể đối chiếu blacklist hoặc đơn trùng.']
    if (n > 20) return [`Số điện thoại có ${n} chữ số`, 'Trường điện thoại nguồn vượt giới hạn 20 chữ số.']
    return ['Chưa đọc được số điện thoại', 'Trường điện thoại có chữ hoặc dấu không đúng vị trí; không tự sửa dữ liệu khách.']
  }
  if (issue === 'missing_customer_name') return ['Thiếu họ tên khách', 'Webcake chưa gửi họ tên khách.']
  if (row.reason === 'book_selection_missing') {
    return ['Chưa đọc được gói sách khách chọn', 'Dữ liệu đơn chưa có lựa chọn sách mà CRM nhận diện được. Kiểm tra gói khách chọn và cách Webcake gửi trường này, rồi bấm Kiểm tra lại.']
  }
  const diagnoses: Record<string, [string, string]> = {
    // Meta answers code 100 both for an ad in an account the source cannot read (by far the usual case) and for a deleted ad.
    ads_lookup_invalid_data: ['Tài khoản quảng cáo chưa cấp quyền', 'CRM không đọc được quảng cáo của đơn: tài khoản quảng cáo chạy quảng cáo này chưa được cấp quyền cho tài khoản nguồn CPQC (thường gặp nhất), hoặc quảng cáo đã bị xóa. Cấp quyền tài khoản trên Business Manager, gắn tài khoản vào Team trong Cấu hình kết nối, rồi bấm Kiểm tra lại.'],
    ads_identity_unverified: ['Chưa xác định được người chạy quảng cáo', 'Chiến dịch chưa khớp duy nhất một nhân sự trong Team, hoặc lịch sử chiến dịch ghi nhận người khác. Cần đối chiếu mã Ads và người phụ trách chiến dịch trước khi kiểm tra lại đơn.'],
    employee_left_before_order: ['Nhân sự của mã Ads đã nghỉ trước ngày đơn', 'Mã Ads trên form thuộc một người đã nghỉ việc trước ngày khách đặt đơn. Chọn người nhận đơn này; đơn hiện chưa cộng doanh số.'],
    radio_identity_unverified: ['Mã Ads trên form chưa khớp nhân sự', 'Mã Ads Webcake gửi chưa khớp duy nhất một nhân sự đủ điều kiện trong Team. Kiểm tra mã Ads trên form và mã đã gắn với hồ sơ nhân sự.'],
    ads_account_outside_team: ['Tài khoản quảng cáo chưa thuộc nguồn của Team', 'Tài khoản quảng cáo của đơn chưa được cấp cho Team này hoặc đã ngừng khả dụng. Người quản lý cần kiểm tra cấu hình nguồn quảng cáo.'],
    ads_lookup_network: ['Chưa kết nối được Facebook', 'CRM chưa đọc được thông tin quảng cáo do lỗi kết nối. Khi kết nối phục hồi, kiểm tra lại đơn; đơn hiện chưa cộng doanh số.'],
    ads_lookup_timeout: ['Facebook chưa trả thông tin quảng cáo', 'Lượt đọc thông tin quảng cáo đã quá thời gian chờ. Kiểm tra lại sau; đơn hiện chưa cộng doanh số.'],
    ads_lookup_rate_limit: ['Facebook đang giới hạn lượt đọc', 'Chưa thể đối chiếu người chạy quảng cáo. Chờ hết thời gian giới hạn rồi kiểm tra lại đơn.'],
    ads_lookup_token: ['Kết nối Facebook cần đăng nhập lại', 'Người quản lý cần kiểm tra và cập nhật quyền truy cập Facebook, rồi kiểm tra lại đơn.'],
    ads_lookup_permission: ['Chưa có quyền đọc quảng cáo Facebook', 'Kết nối hiện tại chưa đọc được quảng cáo của đơn. Người quản lý cần kiểm tra quyền tài khoản quảng cáo, rồi kiểm tra lại đơn.'],
  }
  if (Object.prototype.hasOwnProperty.call(diagnoses, row.reason)) return diagnoses[row.reason]
  return ['', '']
}

/** ADR-0085: who the reviewer may record an unidentified-Ads order for; form-code owner first. */
export async function assignment(row: Record<string, any>, ctx: any, cache: Record<string, Record<string, string>> | null = null): Promise<Record<string, any>> {
  const { ASSIGNABLE, references } = await import('./webcake_order_attribution.js')
  if (row.state !== 'pending' || !pyIn(ASSIGNABLE, row.reason) || !pyTruthy(row.attribution) || !row.team_uuid) return { assignable: false }
  cache = cache === null ? {} : cache
  if (!(row.team_uuid in cache)) {
    const people: Record<string, string> = {}
    for (const e of await references(ctx, row.team_uuid) as any[]) people[pyStr(e.uuid)] = pyGet(e, 'name', '')
    cache[row.team_uuid] = people
  }
  const people = cache[row.team_uuid]
  const radio = pyTruthy(pyGet(row.attribution, 'radio')) ? row.attribution.radio : {}
  const uid = pyGet(radio, 'uuid')
  const suggested = pyTruthy(uid) ? pyStr(uid) : ''
  const sorted = Object.entries(people).map((p, i) => [p, i] as const)
    .sort((a, b) => pyStrCmp(String(a[0][1]), String(b[0][1])) || a[1] - b[1]).map(x => x[0])
  return {
    assignable: Object.keys(people).length > 0, suggested_employee_uuid: suggested in people ? suggested : null,
    employees: sorted.map(([uuid, name]) => ({ uuid, name })),
  }
}

async function inboxRows(where: string, params: unknown[] = [], suffix = ''): Promise<any[]> {
  return (await currentDb().query<any>(`SELECT * FROM ${INBOX} WHERE ${where}${suffix}`, params)).rows
}

async function count(where: string, params: unknown[] = []): Promise<number> {
  return (await currentDb().query<{ n: number }>(`SELECT count(*)::int AS n FROM ${INBOX} WHERE ${where}`, params)).rows[0].n
}

export const WebcakeVersionView = defineView({
  async get(request: Ctx) {
    const ctx = request.auth
    let qs: string
    if (pyTruthy(pyGet(ctx, 'team_read_access'))) qs = sqlUuidIn('team_uuid', (pyGet(ctx, 'teams', []) as any[]).map(t => t.uuid))
    else if (pyGet(ctx, 'role') === 'ads') qs = `(employee_uuid = ${sqlLit(ctx.employee_uuid)}::uuid AND ${sqlUuidIn('team_uuid', own_teams(ctx))})`
    else qs = await scoped(ctx)
    const s = (await currentDb().query<any>(`SELECT count(uuid)::int AS count, sum(review_version)::text AS version,
      max(last_received_at) AS received, max(processed_at) AS processed FROM ${INBOX} WHERE ${qs}`)).rows[0]
    const stamp = { count: s.count, version: s.version === null ? null : BigInt(s.version), received: pyStrUtc(s.received), processed: pyStrUtc(s.processed) }
    return { version: createHash('sha256').update(pyJsonDumpsUnicode(stamp, { sort_keys: true }), 'utf8').digest('hex') }
  },
})

export const WebcakeReviewView = defineView({
  async get(request: Ctx) {
    const { review_filters } = await import('./review_filters.js')
    const params = request.query
    const base = `(${await scoped(request.auth)} AND ${review_filters('WebcakeWebhookInbox', params, { day_field: 'source_day', ctx: request.auth })} AND NOT (state = 'accepted'))`
    // Blocked receipts remain excluded from revenue but belong in the review
    // queue. No historical state migration or automatic acceptance is needed.
    const attention = review_attention()
    const pending_count = await count(`${base} AND ${attention}`)
    const state = params.state ?? 'pending'
    let qs = base
    if (state === 'pending') qs = `${qs} AND ${attention}`
    else if (state === 'excluded') qs = `${qs} AND state = 'excluded' AND NOT (reason = 'phone_blacklisted')`
    else if (state !== 'all') qs = `${qs} AND state = ${sqlLit(state)}`
    if (params.exclude_grouped === '1') qs = `${qs} AND NOT (state = 'pending' AND reason IN ('ads_mismatch', 'suspected_duplicate'))`
    const n = pyInt(params.page ?? 1)
    if (n === null) throw validationError('Trang không hợp lệ.')
    const page = Math.max(1, n)
    const rows: any[] = []
    const connections: Record<string, string> = {}
    for (const p of (await currentDb().query<any>('SELECT page_id::text AS page_id, connection_id::text AS connection_id FROM crm_domain_webcakeconnectedpage')).rows) connections[p.page_id] = p.connection_id
    const ordered = (await newest_pks(qs)).slice((page - 1) * 50, page * 50)
    const by_pk = new Map<string, any>()
    if (ordered.length) for (const r of await inboxRows(`${qs} AND uuid = ANY($1::uuid[])`, [ordered])) by_pk.set(String(r.uuid), r)
    const people_by_team: Record<string, Record<string, string>> = {}
    // 26/11/2026: the short facts shown when a row is opened (page, Ads code, click id, form choice).
    const { employee_codes, receipt_facts } = await import('./review_detail.js')
    const codes = employee_codes(request.auth)
    for (const r of ordered.map(pk => by_pk.get(pk))) {
      const customer = customer_data(r.payload)
      const [reason_label, reason_detail] = review_diagnosis(r, customer)
      const history = (await currentDb().query<any>(
        `SELECT action, created_at, reason, after FROM crm_domain_audit WHERE object_uuid = $1 AND action = 'webcake.review' ORDER BY created_at DESC LIMIT 20`, [r.uuid])).rows
      rows.push({
        uuid: String(r.uuid), display_id: r.display_id, version: r.review_version, state: r.state, reason: r.reason,
        reason_label, reason_detail,
        customer_issue: customer_issue(r.payload),
        source_created_at: pyGet(r.payload, 'inserted_at'), ordered_at: drfPyDateTime(order_moment(pyGet(r.payload, 'inserted_at'), null)), received_at: drfJsonDateTime(r.received_at),
        connection_id: connections[String(r.page_id)] ?? null,
        employee_uuid: r.employee_uuid ? String(r.employee_uuid) : null,
        employee_name: ((pyGet(request.auth, 'employees', []) as any[]).find(p => pyStr(pyGet(p, 'uuid')) === pyStr(r.employee_uuid)) as any)?.name ?? (((pyGet(request.auth, 'employees', []) as any[]).some(p => pyStr(pyGet(p, 'uuid')) === pyStr(r.employee_uuid))) ? '' : ''),
        phone: customer.phone_number, name: customer.full_name, address: customer_address(r.payload), product: r.product, date: r.source_day,
        total_price: pyGet(r.payload, 'total_price'), shipping_fee: pyGet(r.payload, 'shipping_fee'),
        normalized: r.normalized,
        team_uuid: r.team_uuid ? String(r.team_uuid) : null,
        ...receipt_facts(r, codes),
        ...await assignment(r, request.auth, people_by_team),
        history: history.map(a => ({ action: a.action, created_at: drfJsonDateTime(a.created_at), reason: a.reason, after: a.after })),
      })
    }
    // Totals per reason over the whole filtered queue, so a reason section never claims only the loaded page.
    const reason_counts: Record<string, number> = {}
    for (const x of (await currentDb().query<any>(`SELECT reason, count(uuid)::int AS n FROM ${INBOX} WHERE ${qs} GROUP BY reason`)).rows) reason_counts[x.reason] = x.n
    return {
      count: await count(qs), pending_count, reason_counts, results: rows,
      can_manage_mapping: ['ceo', 'accountant'].includes(pyGet(request.auth, 'role')),
    }
  },
})

export const WebcakeReviewDetailView = defineView({
  post(request: Ctx) {
    return atomic(async () => {
      const ctx = request.auth
      const uuid = request.params.uuid
      const initial = (await inboxRows(`${await scoped(ctx)} AND uuid = $1`, [uuid]))[0]
      if (!initial) throw notFound()
      await lock(initial.duplicate_group ? 'group:' + initial.duplicate_group : 'order:' + String(initial.uuid))
      const row = (await inboxRows(`${await scoped(ctx)} AND uuid = $1`, [uuid], ' FOR UPDATE'))[0]
      if (!row) throw notFound()
      const b = isDict(request.data) ? request.data : {}
      const version = pyGet(b, 'version')
      if (typeof version !== 'number' || !Number.isInteger(version) || version !== row.review_version) throw Conflict()
      if (row.state === 'accepted') throw validationError('Đơn đã được ghi nhận; không thay đổi lịch sử.')
      const action = pyGet(b, 'action'), reason = pyGet(b, 'reason')
      if (!['keep', 'exclude', 'retry', 'confirm_price', 'assign_employee'].includes(action) || typeof reason !== 'string' || !pyStrip(reason) || pyLen(reason) > 1000) {
        throw validationError('Chọn thao tác và nhập lý do (tối đa 1.000 ký tự).')
      }
      if (action === 'keep') {
        if (pyTruthy(pyGet(row.attribution, 'flags'))) throw validationError('Duyệt nhóm để đối chiếu đầy đủ các căn cứ của đơn.')
        if (row.reason !== 'suspected_duplicate') throw validationError('Chỉ giữ riêng đơn trùng số điện thoại. Đơn lỗi cần sửa nguyên nhân rồi kiểm tra lại.')
        let blocked: boolean
        try {
          [, blocked] = await check(row.normalized_phone, row.team_uuid)
        } catch (e) {
          if (e instanceof BlacklistUnavailable) throw validationError('Chưa đọc được blacklist.')
          throw e
        }
        if (blocked) throw validationError('SĐT đang bị chặn; không thể giữ đơn riêng.')
      }
      const before: Record<string, any> = { state: row.state, reason: row.reason, version: row.review_version }
      if (action === 'assign_employee') {
        // ADR-0085: the reviewer names the employee of an order whose Ads could not be identified.
        const { ASSIGNABLE, evidence_hash, references } = await import('./webcake_order_attribution.js')
        const { writable } = await import('./webcake_review_groups.js')
        if (!(await currentDb().query(`SELECT 1 FROM ${INBOX} WHERE ${await writable(ctx)} AND uuid = $1 LIMIT 1`, [row.uuid])).rows.length) {
          throw permissionDenied('Đơn ngoài phạm vi xử lý.')
        }
        if (row.state !== 'pending' || !pyIn(ASSIGNABLE, row.reason) || !pyTruthy(row.attribution)) throw validationError('Chỉ chọn nhân sự cho đơn chưa nhận diện được Ads.')
        const allowed = new Set((await references(ctx, row.team_uuid) as any[]).map(e => pyStr(e.uuid)))
        if (!allowed.has(pyGet(b, 'employee_uuid'))) throw validationError('Chọn nhân sự đủ điều kiện trong Team của đơn.')
        row.attribution_decision = { employee_uuid: b.employee_uuid, evidence_hash: await evidence_hash(row.attribution), manual: true }
      }
      if (action === 'confirm_price') {
        if (!['ceo', 'accountant'].includes(pyGet(ctx, 'role'))) throw permissionDenied('Chỉ CEO/Kế toán xác nhận giá.')
        const { money } = await import('./webcake_form_mapping.js')
        const amount = money(pyGet(b, 'amount')), shipping = money(pyGet(b, 'shipping'))
        const currency = pyGet(row.normalized, 'currency')
        const { FOREIGN } = await import('./currencies.js') // ADR-0108: any non-VND currency read by the books rule
        const valid_currency = currency === 'VND' || (pyIn(FOREIGN, currency) && pyGet(row.normalized, 'version') === 'webcake-books-php-v1' && pyGet(b, 'currency') === currency)
        if (amount === null || (pyGet(b, 'shipping') !== null && shipping === null) || !valid_currency) throw validationError('Giá và tiền tệ phải khớp cấu hình đã xác minh.')
        before.normalized = { ...row.normalized }
        row.normalized = {
          ...row.normalized,
          manual_override: { amount: amount.toString(), shipping: shipping !== null ? shipping.toString() : null, payload_hash: row.payload_hash, currency, config_hash: pyGet(row.normalized, 'config_hash', '') },
        }
      }
      if (action === 'exclude') {
        row.state = 'excluded'; row.reason = 'duplicate_rejected'; row.review_decision = 'exclude'; row.next_attempt_at = null
      } else {
        if (row.review_decision === 'exclude') throw validationError('Đơn đã loại; không tự mở lại.')
        if (action === 'keep') row.review_decision = 'keep'
        row.state = 'pending'; row.next_attempt_at = now()
      }
      row.review_version += 1
      await save('WebcakeWebhookInbox', row)
      await create('Audit', {
        actor_uuid: ctx.employee_uuid, action: 'webcake.review', kind: 'webcake', object_uuid: row.uuid,
        before, after: { decision: action, version: row.review_version, manual_override: pyGet(row.normalized, 'manual_override'), employee_uuid: action === 'assign_employee' ? pyGet(b, 'employee_uuid') : null },
        reason: pyStrip(reason),
      })
      return { received: true, state: row.state, version: row.review_version }
    })
  },
})

// Python imports these lazily inside identity(); they are pure and already ported.
import { default_policy } from './webcake_team_mapping.js'
import { normalize } from './webcake_form_mapping.js'
import { FOREIGN } from './currencies.js'
const FOREIGN_LIST = () => FOREIGN
