// crm_domain/webcake_history.py — Explicit Webcake API history; never impersonates a webhook or rewrites a ledger.
//
// URL (crm_domain/urls.py): webcake/manage/history/ -> WebcakeHistoryView.
// Python patches module globals in tests (history_config, revision, context, fetch, sanitized, classify, import_one);
// the module's own calls go through `_hooks` so a test can replace them the same way.
// Modules not ported yet when this was written (webcake_manage, webcake_history_attribution, webcake_webhook,
// webcake_reporting) and sheet_backfill (imports this module) are dynamic imports, like Python's local imports.
import { createHash } from 'node:crypto'
import { ApiError, type Errors, MSG, atomic, choiceField, currentDb, dateField, defineView, now, respond, uuidField, validationError } from '@mrerp/core'
import { urlencode } from '../../../core/src/extra/crm-facebook-helpers.js'
import type { PyDateTime } from '../../../core/src/extra/crm-sales-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { parse_datetime } from '../../../core/src/extra/crm-sheet-b-pytime.js'
import { RE_D, RE_W_CHARS, isDict, pyEnv, pyGet, pyStr, pyStrCmp, pyTruthy, pyUUID } from '../../../core/src/extra/crm-webcake-a-py.js'
import { type When, combineMax, combineMin, dateText, drfOf, fromUs, isoOf, localDateOf, whenUs } from '../../../core/src/extra/crm-webcake-c-time.js'
import { automation_context } from './automation_context.js'
import { CURRENCIES, ascii_digits } from './combo_price_v1.js'
import { FOREIGN } from './currencies.js'
import { NoRedirect } from './identity.js'
import { create, get_or_create, save } from './models.js'
import { Request, build_opener } from './source_guard.js' // ADR-0115: GET only to source hosts
import { lock } from './webcake_blacklist.js'
import { customer_issue } from './webcake_customer.js'
import { normalize as form_normalize } from './webcake_form_mapping.js'
import { history_status_issue } from './webcake_history_status.js'
import { enabled as attribution_enabled } from './webcake_order_attribution.js'
import { gate, identity, project } from './webcake_review.js'
import { ENDPOINT, HTTPError, PyError, SyncError, config_revision, exclusive_run, json_loads, read_json_file, normalize as source_normalize, source_date } from './webcake_sync.js'
import { default_policy } from './webcake_team_mapping.js'
import { require_team } from './webcake_teams.js'

export { ENDPOINT, SyncError, source_date }

export const ZONE = 'Asia/Ho_Chi_Minh'
// 23/11: a paused run keeps its place; the worker skips it and it still blocks a second run of the Team.
export const RUNNING = ['queued', 'scanning', 'importing'] as const
export const OPEN = [...RUNNING, 'paused'] as const
export const LABELS: Record<string, string> = {
  ready: 'Có thể bổ sung', imported: 'Đã bổ sung', existing: 'Đã có trong CRM',
  existing_pending: 'Đã có, đang chờ xử lý', existing_conflict: 'Đã có, nội dung khác',
  existing_excluded: 'Đã loại, không cộng doanh số',
  sheet_overlap: 'Trùng ô doanh số Sheet', known_test: 'Đơn thử đã xác định',
  test_page_review: 'Page TEST/QA: cần xác minh', page_unmapped: 'Page chưa gắn Team',
  unassigned_employee: 'Chưa phân bổ nhân sự', employee_unavailable: 'Nhân sự không hợp lệ',
  before_reporting_start: 'Trước mốc báo cáo của page', reporting_disabled: 'Chưa bật doanh số',
  outside_period: 'Ngoài kỳ', unknown_source_status: 'Trạng thái nguồn chưa xác minh',
  source_status_review: 'Đơn hủy/hoàn: chưa cộng doanh số',
  draft_form: 'Đơn nháp', suspected_duplicate: 'Nghi trùng khách/ngày',
  missing_product_mapping: 'Thiếu sản phẩm', missing_customer_name: 'Thiếu tên khách',
  invalid_customer_phone: 'Thiếu/sai điện thoại', price_unverified: 'Chưa xác minh giá/tiền tệ',
  phone_blacklisted: 'Thuộc blacklist', blacklist_unavailable: 'Chưa đọc được blacklist',
  duplicate_auto_excluded: 'Tự loại: trùng đơn', ads_code_missing_excluded: 'Tự loại: form thiếu mã Ads', no_product_auto_excluded: 'Tự loại: không chọn sản phẩm',
  invalid_phone_auto_excluded: 'Tự loại: SĐT sai', pos_canceled: 'Tự loại: POS đã huỷ đơn',
  configuration_changed: 'Cấu hình đã thay đổi',
  page_ads_code_conflict: 'Mã Ads khác nhân sự đã gắn page',
  invalid_ads_code: 'Mã Ads không hợp lệ', conflicting_ads_code: 'Các trường mã Ads mâu thuẫn',
  unknown_or_ambiguous_ads_code: 'Mã Ads chưa xác định duy nhất',
  ads_owner_unavailable: 'Chưa có cấu hình nhân sự hợp lệ',
  no_order_access: 'Khóa đọc thấy page nhưng không xem được đơn',
}

const has = (o: unknown, k: string) => isDict(o) && Object.prototype.hasOwnProperty.call(o, k)
/** An AttributeError/IndexError/KeyError of the Python code that nothing catches (only its class name matters). */
const pyFail = (name: string) => { const e = new Error(name); e.name = name; return e }
const isPyError = (e: unknown, ...names: string[]) => e instanceof PyError && names.includes(e.name)
/** getattr(settings, 'WEBCAKE_HISTORY_CONFIG', '/run/webcake-history/config.json') */
const settings_path = () => pyEnv('WEBCAKE_HISTORY_CONFIG') ?? '/run/webcake-history/config.json'

/** Python iteration over a JSON value (list items, dict keys, str characters); TypeError otherwise. */
function pyIter(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return [...value]
  if (isDict(value)) return Object.keys(value)
  throw new PyError('TypeError')
}

const ORG = /^[A-Za-z0-9-]{1,100}$/

export async function history_config(team: unknown): Promise<Record<string, any>> {
  // User 02/12/2026: the screen key ("Tự đọc đơn", ADR-0107) was removed; only an operator file can enable reading.
  try {
    const root = read_json_file(settings_path())
    if (!isDict(root)) throw new PyError('TypeError') // root['connections'] of a list/str/number/None
    if (!has(root, 'connections')) throw new PyError('KeyError')
    let c: any
    let found = false
    for (const x of pyIter(root.connections)) {
      if (!isDict(x)) throw pyFail('AttributeError')
      if (pyGet(x, 'team_uuid') === pyStr(team) && pyGet(x, 'enabled') === true) { c = x; found = true; break }
    }
    if (!found) throw new PyError('ValueError', 'StopIteration')
    const org = pyGet(c, 'organization_id', '')
    if (typeof pyGet(c, 'token') !== 'string' || [...c.token].length < 40) throw new PyError('ValueError')
    if (typeof org !== 'string') throw new PyError('TypeError')
    if (!ORG.test(org)) throw new PyError('ValueError')
    return c
  } catch (e) {
    if (isPyError(e, 'OSError', 'ValueError', 'KeyError', 'TypeError')) throw new SyncError('history_connection_missing')
    throw e
  }
}

/** hashlib.sha256(json.dumps(c, sort_keys=True).encode()).hexdigest() */
export function revision(c: unknown): string {
  return config_revision(c)
}

export async function context(run: Record<string, any>): Promise<any> {
  const ctx = await automation_context(String(run.actor_uuid), String(run.team_uuid))
  require_team(ctx, run.team_uuid, true)
  return ctx
}

/** datetime.combine(run.date_from, time.min, tzinfo=ZONE).astimezone(utc).isoformat() */
const startIso = (run: Record<string, any>) => isoOf(fromUs(whenUs(combineMin(dateText(run.date_from))), 0))

/** build_opener(NoRedirect).open(Request(url, headers), timeout=45).read(8_000_001); HTTPError for a non-2xx answer. */
async function open_url(url: string, headers: Record<string, string>): Promise<Buffer> {
  const response = await build_opener(NoRedirect).open(Request(url), { headers, timeout: 45, redirect: NoRedirect.redirect })
  if (response.status < 200 || response.status >= 300) throw new HTTPError(response.status)
  return Buffer.from(await response.arrayBuffer())
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

export async function fetch(run: Record<string, any>, c: Record<string, any>): Promise<[any[], number]> {
  const query = urlencode({ page: run.next_page, limit: 25, time: 'date_range', status: 'all', start_time: startIso(run), end_time: isoOf(run.until) })
  let raw: Buffer
  try {
    raw = await open_url(ENDPOINT + '?' + query, { Authorization: 'Bearer ' + c.token, 'x-org-id': c.organization_id, Accept: 'application/json' })
  } catch (e) {
    if (e instanceof HTTPError) throw new SyncError([401, 403].includes(e.code) ? 'auth_required' : 'upstream_unavailable')
    throw e
  }
  if (raw.length > 8_000_000) throw new SyncError('response_too_large')
  const data = json_loads(raw)
  if (!isDict(data)) throw pyFail('AttributeError')
  const block = has(data, 'form_data') ? data.form_data : {}
  if (!isDict(block)) throw pyFail('AttributeError')
  const rows = pyGet(block, 'data'), total = pyGet(block, 'total_entries')
  if (pyGet(data, 'success') === false || !Array.isArray(rows) || !isInt(total) || !(total >= 0 && total <= 10000)) {
    throw new SyncError('invalid_response')
  }
  return [rows, total]
}

export const PAGES_ENDPOINT = 'https://api.webcake.io/api/v1/pages/all'
export const PAGE_ORDERS = 'https://api.webcake.io/api/v1/pages/page/{}/form_data' // 01/12/2026: now returns the page, not its orders
export const ORDERS_ENDPOINT = 'https://api.webcake.io/api/v1/form_data/all'

export async function _get(url: string, query: Record<string, unknown>, c: Record<string, any>): Promise<any> {
  // ADR-0107: real workspace in x-org-id; rows stay in the Team's CRM namespace.
  const headers = { Authorization: 'Bearer ' + c.token, 'x-org-id': pyTruthy(c.webcake_org_id) ? c.webcake_org_id : c.organization_id, Accept: 'application/json' }
  let raw: Buffer
  try {
    raw = await open_url(url + '?' + urlencode(query), headers)
  } catch (e) {
    if (e instanceof HTTPError) throw new SyncError([401, 403].includes(e.code) ? 'auth_required' : e.code === 429 ? 'rate_limited' : 'upstream_unavailable')
    throw e
  }
  if (raw.length > 8_000_000) throw new SyncError('response_too_large')
  try {
    return json_loads(raw)
  } catch (e) {
    if (isPyError(e, 'ValueError')) throw new SyncError('invalid_response')
    throw e
  }
}

/** Every page the read key can see: {page_id: submission count}. */
export async function list_pages(c: Record<string, any>): Promise<Record<string, number>> {
  const seen: Record<string, number> = {}
  let page = 1
  while (true) {
    const data = await _get(PAGES_ENDPOINT, { page, limit: 100, filter: 'all' }, c)
    const block = isDict(data) ? pyGet(data, 'pages') : null
    const b = pyTruthy(block) ? block : {}
    if (!isDict(b)) throw pyFail('AttributeError')
    const rows = pyGet(b, 'data'), total = pyGet(b, 'total_entries')
    if (!isDict(data)) throw pyFail('AttributeError')
    if (pyGet(data, 'success') === false || !Array.isArray(rows) || !isInt(total) || !(total >= 0 && total <= 20000)) {
      throw new SyncError('invalid_response')
    }
    for (const p of rows) {
      let pid: string
      try {
        if (!isDict(p)) throw new Error('AttributeError')
        pid = pyUUID(pyStr(pyGet(p, 'id')))
      } catch {
        throw new SyncError('invalid_response')
      }
      const count = pyGet(p, 'total_submissions')
      seen[pid] = isInt(count) && count >= 0 ? count : -1 // unknown count: always read
    }
    if (!rows.length || Object.keys(seen).length >= total || page >= 200) return seen
    page += 1
  }
}

/** One page of form submissions of one Webcake page (same contract as form_data/all). */
export async function fetch_page(run: Record<string, any>, c: Record<string, any>, page_id: string): Promise<[any[], number]> {
  // 01/12/2026 (prod check): pages/page/{id}/form_data answers with the page itself since ~26/11; the order list
  // of one page is form_data/all filtered by page_id (same block shape). A filter Webcake ignores is caught below
  // (rows of another page raise source_scope_mismatch).
  const data = await _get(ORDERS_ENDPOINT, { page: run.next_page, limit: 25, time: 'date_range', status: 'all', page_id,
    start_time: startIso(run), end_time: isoOf(run.until) }, c)
  const block = isDict(data) ? pyGet(data, 'form_data') : null
  const b = pyTruthy(block) ? block : {}
  if (!isDict(b)) throw pyFail('AttributeError')
  const rows = pyGet(b, 'data'), total = pyGet(b, 'total_entries')
  if ((isDict(data) && pyGet(data, 'success') === false) || !Array.isArray(rows) || !isInt(total) || !(total >= 0 && total <= 10000)) {
    throw new SyncError('invalid_response')
  }
  for (const r of rows) {
    if (isDict(r)) {
      if (!has(r, 'page_id')) r.page_id = page_id
      if (!has(r, 'organization_id')) r.organization_id = pyTruthy(c.webcake_org_id) ? c.webcake_org_id : c.organization_id
    }
  }
  return [rows, total]
}

const DISPLAY = new RegExp(`^${RE_D}{1,120}$`, 'u')

export interface HistoryRow {
  source_id: string; page_id: string; display_id: string; page_name: string; created: string
  amount: string | null; known_test: boolean; details: Record<string, any>
}

export async function sanitized(raw: any, c: Record<string, any>): Promise<HistoryRow> {
  const [sid, values] = source_normalize(raw, c)
  const details = values.details
  const page = pyUUID(pyStr(pyGet(details, 'page_id')))
  if (!DISPLAY.test(pyStr(pyGet(raw, 'display_id', '')))) throw new SyncError('invalid_source_order')
  return {
    source_id: String(sid), page_id: page, display_id: BigInt(ascii_digits(pyStr(raw.display_id))).toString(),
    page_name: values.page_name, created: isoOf(values.source_created_at),
    amount: values.amount !== null ? String(values.amount) : null,
    known_test: values.known_test, details,
  }
}

export async function payload(row: Record<string, any>): Promise<Record<string, any>> {
  const d = structuredClone(row.details)
  d.inserted_at = row.created; d.display_id = row.display_id
  d.page_id = row.page_id; d.page_name = row.page_name
  return d
}

export async function baseline_overlap(team: unknown, employee: unknown, code: unknown, day: string): Promise<boolean> {
  const sheet = (await currentDb().query<{ people: any }>(
    'SELECT people FROM crm_domain_sheetday WHERE team_uuid = $1::uuid AND date = $2 ORDER BY id LIMIT 1', [String(team), day])).rows[0]
  if (!sheet) return false
  const people = pyIter(sheet.people)
  return people.some((p: any) => {
    if (!isDict(p)) throw pyFail('AttributeError')
    return (pyStr(pyGet(p, 'employee_uuid')) === pyStr(employee) || pyGet(p, 'employee_code') === code || pyGet(p, 'code') === code)
      && (pyGet(p, 'value') !== null || pyGet(p, 'count') !== null)
  })
}

const NW = `[^${RE_W_CHARS}]`
const TEST_PAGE = new RegExp(`(?:^|${NW})(?:TEST|QA)(?:${NW}|$)`, 'iu')

/** Python `a < b` of two aware datetimes; a naive one cannot be compared (TypeError). */
function aware(dt: PyDateTime): PyDateTime {
  if (dt.offset === null) throw new TypeError("can't compare offset-naive and offset-aware datetimes")
  return dt
}

/** Read-only checks repeated under identity lock at commit. */
export async function classify(run: Record<string, any>, row: Record<string, any>, ctx: any, c: Record<string, any>): Promise<[Record<string, any>, any, any]> {
  const result: Record<string, any> = {}
  for (const k of ['source_id', 'page_id', 'display_id', 'page_name']) {
    if (!has(row, k)) throw pyFail('KeyError')
    result[k] = row[k]
  }
  const created = source_date(row.created)
  Object.assign(result, { date: localDateOf(created, ZONE), employee: '', reason: 'ready' })
  const reason = (code: string): [Record<string, any>, null, null] => {
    result.reason = code
    if (code === 'page_unmapped') return [{ reason: code }, null, null] // Workspace may include another Team.
    return [result, null, null]
  }
  const day = localDateOf(created, ZONE)
  if (day < dateText(run.date_from) || whenUs(created) > whenUs(run.until)) return reason('outside_period')
  const tests = pyGet(c, 'test_source_ids', []), test_pages = pyGet(c, 'test_page_ids', [])
  if (pyTruthy(row.known_test) || pyIter(tests).includes(row.source_id) || pyIter(test_pages).includes(row.page_id)) return reason('known_test')
  const { resolve } = await import('./webcake_history_attribution.js' as string)
  const [page, policy, error] = await resolve(run, row, ctx)
  if (pyTruthy(error)) return reason(error)
  if (run.page_counts !== null && run.page_counts !== undefined) {
    // ADR-0107 automatic read: never before the day the Team started receiving orders.
    const binding = pyTruthy(pyGet(policy, 'report_binding')) ? policy.report_binding : {}
    const raw = pyGet(binding, 'new_orders_from')
    const start = parse_datetime(pyStr(pyTruthy(raw) ? raw : ''))
    if (start && whenUs(created) < whenUs(aware(start))) return reason('before_reporting_start')
  }
  const employee = page.connection.employee_uuid
  const person = ((pyGet(ctx, 'employees', []) ?? []) as any[]).find(p => p.uuid === pyStr(employee) && p.team_uuid === pyStr(run.team_uuid)
    && pyGet(p, 'webcake_eligible') === true) ?? null
  if (pyTruthy(person)) result.employee = has(person, 'name') ? person.name : pyGet(person, 'source_code', '')
  const db = currentDb()
  const found = (await db.query<any>(
    `SELECT * FROM crm_domain_webcakesourceorder WHERE organization_id = $1
       AND (source_id = $2::uuid OR (details -> 'page_id' = $3::jsonb AND display_id = $4)) ORDER BY id`,
    [run.organization_id, row.source_id, JSON.stringify(row.page_id), row.display_id])).rows
  const receipt = (await db.query<any>(
    'SELECT state FROM crm_domain_webcakewebhookinbox WHERE organization_id = $1 AND page_id = $2::uuid AND display_id = $3 ORDER BY uuid LIMIT 1',
    [run.organization_id, row.page_id, row.display_id])).rows[0]
  if (found.length) {
    if (found.length !== 1) return reason('existing_conflict')
    const old = found[0]
    if (old.known_test) return reason('known_test')
    if (pyStr(pyGet(old.details, 'page_id')) !== row.page_id || String(old.display_id) !== row.display_id || whenUs(old.source_created_at) !== whenUs(created)) {
      return reason('existing_conflict')
    }
    const mine = row.amount !== null ? PyDecimal.of(row.amount) : null
    const same = old.amount === null || mine === null ? old.amount === null && mine === null : PyDecimal.of(old.amount).eq(mine)
    if (!same) return reason('existing_conflict')
    const accepted = (await db.query('SELECT 1 FROM crm_domain_webcakereportorder WHERE source_id = $1 AND state = $2 LIMIT 1', [old.id, 'accepted'])).rows.length
    return reason(accepted ? 'existing' : 'existing_pending')
  }
  if (receipt) return reason(receipt.state === 'accepted' ? 'existing' : 'existing_pending')
  // ADR-0119: the same order already added from the company Sheet (same phone, same minute) is never added twice.
  const { twin } = await import('./sheet_backfill.js')
  if (!pyStr(row.display_id).startsWith('sheet-') && await twin(String(run.team_uuid), await payload(row), true)) return reason('existing')
  // A name is not proof of a test, hence review rather than automatic exclusion/import.
  if (TEST_PAGE.test(row.page_name + ' ' + page.name)) return reason('test_page_review')
  if (!attribution_enabled() && !pyTruthy(employee)) return reason('unassigned_employee')
  if (!attribution_enabled() && !pyTruthy(person)) return reason('employee_unavailable')
  if (!page.connection.enabled || !pyTruthy(pyGet(policy, 'enabled')) || !pyTruthy(pyGet(policy, 'publish_enabled'))) return reason('reporting_disabled')
  if (!has(policy, 'report_binding')) throw pyFail('KeyError')
  const cfg = policy.report_binding
  if (!pyTruthy(has(cfg, 'reporting_enabled') ? cfg.reporting_enabled : true)) return reason('reporting_disabled')
  // Explicit history is bounded by the run, not the later webhook cutover.
  if (!has(cfg, 'employee_code')) throw pyFail('KeyError')
  if (await baseline_overlap(run.team_uuid, employee, cfg.employee_code, day)) return reason('sheet_overlap')
  const d = await payload(row)
  let issue: string | null = history_status_issue(d)
  if (pyTruthy(issue)) return reason(issue!)
  issue = customer_issue(d)
  if (pyTruthy(issue)) return reason(issue!)
  let mapping = pyTruthy(pyGet(policy, 'form_mapping')) ? policy.form_mapping : {}
  if (!pyTruthy(mapping) && pyTruthy(pyGet(policy, 'dynamic_page')) && (FOREIGN as readonly unknown[]).includes(pyGet(d, 'currency'))) {
    // ADR-0108: history, sweep and reconcile read a Team without a price file exactly like the webhook does.
    mapping = default_policy(run.team_uuid, d.currency)
  }
  const n = form_normalize(d, mapping)
  if (pyTruthy(pyGet(n, 'reason')) || pyGet(n, 'amount') === null || !(CURRENCIES as readonly unknown[]).includes(pyGet(n, 'currency'))) {
    return reason('price_unverified')
  }
  Object.assign(result, { amount: n.amount, currency: n.currency })
  return [result, policy, n]
}

const TALLY = (results: any[]) => {
  const counts = new Map<string, number>()
  for (const x of results) {
    if (!has(x, 'reason')) throw pyFail('KeyError')
    counts.set(x.reason, (counts.get(x.reason) ?? 0) + 1)
  }
  return counts
}

export async function summary(run: Record<string, any>): Promise<Record<string, any>> {
  // Import results are an audit snapshot. Show durable receipt progress without
  // rewriting that snapshot or leaving accepted/excluded rows labelled pending.
  const results: any[] = (run.results as any[]).map(row => ({ ...row }))
  const pending = results.filter(row => pyGet(row, 'reason') === 'existing_pending')
  const receipts = new Map<string, any>()
  if (pending.length) {
    const pages = [...new Set(pending.map(row => pyStr(row.page_id)))], numbers = [...new Set(pending.map(row => pyStr(row.display_id)))]
    const found = (await currentDb().query<any>(
      `SELECT page_id::text AS page_id, display_id, state, attribution FROM crm_domain_webcakewebhookinbox
        WHERE organization_id = $1 AND page_id = ANY($2::uuid[]) AND display_id = ANY($3::text[])`,
      [run.organization_id, pages, numbers])).rows
    for (const row of found) receipts.set(JSON.stringify([row.page_id, row.display_id]), row)
  }
  for (const row of pending) {
    const receipt = receipts.get(JSON.stringify([pyStr(row.page_id), pyStr(row.display_id)]))
    if (receipt && receipt.state === 'accepted') {
      row.reason = pyGet(receipt.attribution, 'history_run') === String(run.uuid) ? 'imported' : 'existing'
    } else if (receipt && receipt.state === 'excluded') row.reason = 'existing_excluded'
  }
  const counts = TALLY(results)
  return {
    uuid: String(run.uuid), state: run.state, error_code: run.error_code, date_from: dateText(run.date_from),
    until: drfOf(run.until as When), expected: run.expected ?? null, scanned: run.rows.length, processed: run.import_cursor,
    counts: [...counts.entries()].sort(([a], [b]) => pyStrCmp(pyStr(a), pyStr(b))).map(([k, v]) => ({ code: k, label: has(LABELS, k) ? LABELS[k] : k, count: v })),
    can_import: run.state === 'ready' && (counts.get('ready') ?? 0) > 0,
    results: results.slice(0, 200), result_count: results.length,
    scope: 'Các page của Team trong workspace đã kết nối; không xác nhận bao phủ toàn Team.',
  }
}

export async function import_one(run: Record<string, any>, row: Record<string, any>, ctx: any, c: Record<string, any>,
  trace = 'history-', transport = 'webcake_api_history'): Promise<Record<string, any>> {
  // ADR-0119: the company Sheet backfill imports through this same path (trace 'sheet-', transport 'company_sheet').
  return atomic(async () => {
    const { digest, binding_hash } = await import('./webcake_webhook.js' as string)
    await lock('identity:' + await digest([run.organization_id, row.page_id, row.display_id]))
    // Same global import lock as Sheet commit, so the baseline cannot arrive mid-commit.
    await get_or_create('WriteLock', { id: 1 })
    await currentDb().query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
    const [result, , normalized] = await _hooks.classify(run, row, ctx, c)
    if (result.reason !== 'ready') return result
    const { resolve, materialize } = await import('./webcake_history_attribution.js' as string)
    const [candidate, policy, error] = await resolve(run, row, ctx)
    if (pyTruthy(error)) { result.reason = error; return result }
    const failed = await materialize(run, row, candidate, policy, ctx)
    if (pyTruthy(failed)) { result.reason = failed; return result }
    const d = await payload(row)
    const ident = identity(policy, d)
    if (!has(ident, 'normalized_phone') || !has(ident, 'source_day')) throw pyFail('KeyError')
    const customer_day = createHash('sha256').update(run.organization_id + '|' + ident.normalized_phone + '|' + pyStr(ident.source_day), 'utf8').digest('hex')
    await lock('customer-day:' + customer_day)
    if (pyTruthy(ident.duplicate_group)) await lock('group:' + ident.duplicate_group)
    const at = now()
    const values: Record<string, unknown> = {
      organization_id: run.organization_id, page_id: row.page_id, display_id: row.display_id,
      payload: d, payload_hash: await digest(d), config_hash: await binding_hash(policy), normalized, last_received_at: at,
      last_trace_id: trace + String(run.uuid), ...ident,
    }
    if (attribution_enabled()) values.attribution = { version: 1, history_run: String(run.uuid) }
    const receipt = await create('WebcakeWebhookInbox', values)
    if (!pyTruthy(receipt.attribution) && !await gate(receipt)) {
      receipt.next_attempt_at = null
      await save('WebcakeWebhookInbox', receipt)
      result.reason = receipt.reason
      return result
    }
    // Provider API contract, distinct evidence from verified_form_submission webhook.
    const details = { ...d, normalized, history_run_uuid: String(run.uuid), transport }
    const updated = pyGet(row.details, 'updated_at')
    const source = await create('WebcakeSourceOrder', {
      organization_id: run.organization_id, source_id: row.source_id,
      display_id: row.display_id, page_name: row.page_name, source_created_at: isoOf(source_date(row.created)),
      source_updated_at: isoOf(source_date(pyTruthy(updated) ? updated : row.created)),
      amount: row.amount !== null ? PyDecimal.of(row.amount).toString() : null, currency: normalized.currency,
      details, known_test: false, last_seen_at: at,
    })
    if (pyTruthy(receipt.attribution)) {
      receipt.next_attempt_at = at
      await save('WebcakeWebhookInbox', receipt)
      result.reason = 'existing_pending'
      return result
    }
    const { publish_orders } = await import('./webcake_reporting.js' as string)
    await publish_orders(policy, ctx, { source_ids: [source.source_id], history_run: run })
    const report = (await currentDb().query<any>(
      'SELECT * FROM crm_domain_webcakereportorder WHERE source_id = $1 AND state = $2 ORDER BY id LIMIT 1', [source.id, 'accepted'])).rows[0]
    if (!report) throw new SyncError('publication_not_accepted')
    await project(report, ctx, receipt.product, pyGet(policy, 'location', ''))
    receipt.state = 'accepted'; receipt.reason = 'history_imported'; receipt.processed_at = at
    await save('WebcakeWebhookInbox', receipt)
    await create('Audit', { actor_uuid: run.actor_uuid, action: 'webcake_history.imported', kind: 'webcake_history', object_uuid: run.uuid,
      after: { source_id: row.source_id, page_id: row.page_id, date: result.date } })
    result.reason = 'imported'
    return result
  })
}

const keyOf = (r: Record<string, any>) => JSON.stringify([r.page_id, r.display_id])
const unique = (xs: string[]) => new Set(xs).size === xs.length

/** WebcakeHistoryRun.objects.select_for_update().filter(pk=run.pk, state__in=[...]).exists() */
async function still(run: Record<string, any>, states: readonly string[]): Promise<boolean> {
  return (await currentDb().query('SELECT uuid FROM crm_domain_webcakehistoryrun WHERE uuid = $1 AND state = ANY($2::text[]) FOR UPDATE',
    [run.uuid, [...states]])).rows.length > 0
}

export async function step(run: Record<string, any>): Promise<void> {
  const c = await _hooks.history_config(run.team_uuid)
  if (await _hooks.revision(c) !== run.credential_revision || c.organization_id !== run.organization_id) throw new SyncError('configuration_changed')
  const ctx = await _hooks.context(run)
  if (['queued', 'scanning'].includes(run.state) && pyGet(c, 'mode') === 'pages') {
    return step_pages(run, c, ctx)
  }
  if (['queued', 'scanning'].includes(run.state)) {
    if (run.next_page > 400) throw new SyncError('page_limit')
    const [raw, total] = await _hooks.fetch(run, c)
    if (run.expected !== null && run.expected !== undefined && run.expected !== total) throw new SyncError('source_changed_during_scan')
    const rows: any[] = []
    for (const r of raw) rows.push(await _hooks.sanitized(r, c))
    const combined = [...run.rows, ...rows]
    if (!unique(combined.map(r => r.source_id)) || !unique(combined.map(keyOf))) throw new SyncError('duplicate_page')
    if (combined.length > total || (!rows.length && combined.length < total)) throw new SyncError('incomplete_scan')
    await _hooks.context(run)
    if (await _hooks.revision(await _hooks.history_config(run.team_uuid)) !== run.credential_revision) throw new SyncError('configuration_changed')
    run.rows = combined; run.expected = total; run.next_page += 1
    run.state = combined.length === total ? 'ready' : 'scanning'
    if (run.state === 'ready' && pyTruthy(run.display_ids)) {
      // ADR-0105 (23/11): a pull of chosen numbers keeps only those orders and imports them at once.
      const chosen = run.display_ids as unknown[]
      run.rows = combined.filter(r => chosen.includes(r.display_id))
      run.state = run.rows.length ? 'importing' : 'done'
    }
    if (run.state === 'ready' || run.state === 'importing') {
      const results: any[] = []
      for (const r of run.rows) results.push((await _hooks.classify(run, r, ctx, c))[0])
      run.results = results
    }
    await atomic(async () => {
      // Paused while this page was read: drop the page, resume reads it again.
      if (!await still(run, ['queued', 'scanning'])) return
      await save('WebcakeHistoryRun', run)
    })
  } else if (run.state === 'importing') {
    // One order per transaction/checkpoint. A crash repeats only an idempotent identity.
    if (run.import_cursor < run.rows.length) {
      await atomic(async () => {
        const fresh = (await currentDb().query<any>('SELECT * FROM crm_domain_webcakehistoryrun WHERE uuid = $1 FOR UPDATE', [run.uuid])).rows[0]
        if (!fresh) throw pyFail('DoesNotExist')
        if (fresh.state !== 'importing') return
        if (fresh.import_cursor >= fresh.rows.length) throw pyFail('IndexError')
        const row = fresh.rows[fresh.import_cursor]
        const result = await _hooks.import_one(fresh, row, ctx, c)
        if (fresh.import_cursor >= fresh.results.length) throw pyFail('IndexError')
        fresh.results[fresh.import_cursor] = result; fresh.import_cursor += 1
        if (fresh.import_cursor === fresh.rows.length) fresh.state = 'done'
        await save('WebcakeHistoryRun', fresh)
      })
    } else {
      run.state = 'done'
      await save('WebcakeHistoryRun', run)
    }
  }
}

export async function finish_scan(run: Record<string, any>, c: Record<string, any>, ctx: any, combined: any[]): Promise<void> {
  run.rows = combined; run.state = 'ready'
  if (pyTruthy(run.display_ids)) {
    // ADR-0105 (23/11): a pull of chosen numbers keeps only those orders and imports them at once.
    const chosen = run.display_ids as unknown[]
    run.rows = combined.filter(r => chosen.includes(r.display_id))
    run.state = run.rows.length ? 'importing' : 'done'
  } else if (!run.rows.length) run.state = 'done'
  if (run.state === 'ready' || run.state === 'importing') {
    const results: any[] = []
    for (const r of run.rows) results.push((await _hooks.classify(run, r, ctx, c))[0])
    run.results = results
  }
}

/**
 * 01/12/2026: a key that lists the pages but reads no order of any of them, while the CRM received webhook orders
 * from those pages in the same window, cannot see orders (account without the order permission). Never "no orders".
 */
export async function no_order_access(run: Record<string, any>): Promise<boolean> {
  const start = combineMin(dateText(run.date_from))
  const pages = new Set((run.page_ids as unknown[]).map(p => pyStr(p)))
  const received = (await currentDb().query<{ page_id: string }>(
    `SELECT page_id::text AS page_id FROM crm_domain_webcakewebhookinbox WHERE team_uuid = $1::uuid AND received_at >= $2 AND received_at <= $3 LIMIT 5000`,
    [String(run.team_uuid), isoOf(start), isoOf(run.until)])).rows
  return received.some(r => pages.has(r.page_id))
}

/** ADR-0107: list the workspace pages once, then read one page of orders per worker tick. */
export async function step_pages(run: Record<string, any>, c: Record<string, any>, ctx: any): Promise<void> {
  if (run.expected === null || run.expected === undefined) {
    const seen = await list_pages(c)
    // A key that sees no page is a wrong workspace or an expired key, never "no orders today".
    if (!Object.keys(seen).length) throw new SyncError('no_pages_visible')
    const prev = run.page_counts
    run.page_seen = seen
    run.page_ids = Object.entries(seen).filter(([pid, n]) => n !== 0 && (prev === null || prev === undefined || pyGet(prev, pid) !== n || n < 0)).map(([pid]) => pid)
    run.expected = 0; run.next_page = 1; run.page_cursor = 0; run.state = 'scanning'
    if (!run.page_ids.length) await finish_scan(run, c, ctx, [])
  } else {
    if (run.page_cursor >= run.page_ids.length) throw pyFail('IndexError')
    const pid = run.page_ids[run.page_cursor]
    if (run.next_page > 400) throw new SyncError('page_limit')
    const [raw, total] = await _hooks.fetch_page(run, c, pid)
    const rows: any[] = []
    for (const r of raw) rows.push(await _hooks.sanitized(r, c))
    const combined = [...run.rows, ...rows]
    if (!unique(combined.map(r => r.source_id)) || !unique(combined.map(keyOf))) throw new SyncError('duplicate_page')
    if (rows.some(r => r.page_id !== pid)) throw new SyncError('source_scope_mismatch')
    run.rows = combined
    if (!rows.length || run.next_page * 25 >= total) { run.page_cursor += 1; run.next_page = 1 } else run.next_page += 1
    if (run.page_cursor >= run.page_ids.length) {
      if (!combined.length && await no_order_access(run)) throw new SyncError('no_order_access')
      await finish_scan(run, c, ctx, combined)
    }
  }
  if (await _hooks.revision(await _hooks.history_config(run.team_uuid)) !== run.credential_revision) throw new SyncError('configuration_changed')
  await atomic(async () => {
    if (!await still(run, ['queued', 'scanning'])) return
    await save('WebcakeHistoryRun', run)
  })
}

export async function process_history(): Promise<boolean> {
  return exclusive_run(async locked => {
    if (!locked) return false
    const run = (await currentDb().query<any>(
      'SELECT * FROM crm_domain_webcakehistoryrun WHERE state = ANY($1::text[]) ORDER BY created_at LIMIT 1', [[...RUNNING]])).rows[0]
    if (!run) return false
    try {
      await step(run)
    } catch (exc) {
      const code = exc instanceof SyncError ? exc.message
        : exc instanceof ApiError && exc.status === 403 ? 'permission_denied' : 'history_unavailable'
      await currentDb().query(
        'UPDATE crm_domain_webcakehistoryrun SET state = $3, error_code = $4, updated_at = $5 WHERE uuid = $1 AND state = ANY($2::text[])',
        [run.uuid, [...RUNNING], 'failed', code, now()])
    }
    return true
  }, 8465011)
}

/** Module functions Python tests patch (patch.object(webcake_history, name)); the module calls them through here. */
export const _hooks = { history_config, revision, context, fetch, fetch_page, sanitized, classify, import_one }

// ---------------- HistoryInput + WebcakeHistoryView ----------------

const ACTIONS = ['scan', 'import', 'resume', 'pause'] as const

interface HistoryData { team_uuid: string; action: typeof ACTIONS[number]; run_uuid?: string; date_from?: string; date_to?: string }

function datatype(data: unknown): string {
  return Array.isArray(data) ? 'list' : typeof data === 'string' ? 'str' : data === null || data === undefined ? 'NoneType' : typeof data === 'boolean' ? 'bool' : 'int'
}

/** HistoryInput(data=request.data).is_valid(raise_exception=True) */
function historyInput(data: unknown): HistoryData {
  if (!isDict(data)) throw validationError({ non_field_errors: [MSG['Serializer.invalid'].replace('{datatype}', datatype(data))] })
  const errors: Errors = {}
  const team_uuid = uuidField(data, 'team_uuid', errors)
  const action = choiceField(data, 'action', errors, ACTIONS)
  const run_uuid = uuidField(data, 'run_uuid', errors, { required: false })
  const date_from = dateField(data, 'date_from', errors, { required: false })
  const date_to = dateField(data, 'date_to', errors, { required: false })
  if (Object.keys(errors).length) throw validationError(errors)
  const out: HistoryData = { team_uuid: team_uuid!, action: action! }
  if (run_uuid !== undefined) out.run_uuid = run_uuid as string
  if (date_from !== undefined) out.date_from = date_from as string
  if (date_to !== undefined) out.date_to = date_to as string
  const start = out.date_from, end = out.date_to
  if ((start === undefined) !== (end === undefined) || ((start !== undefined || end !== undefined) && out.action !== 'scan')) {
    throw validationError({ non_field_errors: ['Chọn đủ ngày bắt đầu/kết thúc khi kiểm tra lịch sử.'] })
  }
  const today = localDateOf(now(), ZONE)
  if (start !== undefined && (start > end! || end! > today || (Date.parse(end! + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86_400_000 > 30)) {
    throw validationError({ non_field_errors: ['Kỳ lịch sử tối đa 31 ngày, không vượt ngày hiện tại.'] })
  }
  return out
}

const NO_STORE = { 'Cache-Control': 'no-store' }

async function require_connections(ctx: any): Promise<void> {
  const { require_connections: check } = await import('./webcake_manage.js' as string)
  await check(ctx)
}

async function audit(actor: unknown, action: string, object_uuid: unknown, after: Record<string, unknown>): Promise<void> {
  await create('Audit', { actor_uuid: actor, action, kind: 'webcake_history', object_uuid, after })
}

export const WebcakeHistoryView = defineView({
  async get(ctx) {
    await require_connections(ctx.auth)
    const team = Object.prototype.hasOwnProperty.call(ctx.query, 'team') ? ctx.query.team : null
    require_team(ctx.auth, team)
    let configured: boolean
    try {
      await _hooks.history_config(team); configured = true
    } catch (e) {
      if (!(e instanceof SyncError)) throw e
      configured = false
    }
    const run = (await currentDb().query<any>(
      `SELECT * FROM crm_domain_webcakehistoryrun WHERE team_uuid::text = $1 AND state <> 'sheet' ORDER BY created_at DESC LIMIT 1`, [String(team)])).rows[0] // ADR-0119
    return respond(200, { configured, run: run ? await summary(run) : null }, NO_STORE)
  },

  async post(ctx) {
    return atomic(async () => {
      await require_connections(ctx.auth)
      const s = historyInput(ctx.data)
      const team = s.team_uuid
      require_team(ctx.auth, team, true)
      let c: Record<string, any>
      try {
        c = await _hooks.history_config(team)
      } catch (e) {
        if (e instanceof SyncError) throw validationError('Chưa kết nối quyền đọc lịch sử Webcake cho Team.')
        throw e
      }
      await lock('webcake-history:' + team)
      const action = s.action
      const db = currentDb()
      const actor = ctx.auth.employee_uuid
      let run: any
      if (action === 'scan') {
        const moment = now()
        const first = s.date_from ?? localDateOf(moment, ZONE).slice(0, 8) + '01'
        const end = s.date_to
        let until: When = moment
        if (end) {
          const last = combineMax(end)
          until = whenUs(last) < whenUs(moment) ? last : moment
        }
        run = (await db.query<any>('SELECT * FROM crm_domain_webcakehistoryrun WHERE team_uuid = $1::uuid AND state = ANY($2::text[]) ORDER BY uuid LIMIT 1',
          [team, [...OPEN]])).rows[0]
        if (run && end && (dateText(run.date_from) !== first || whenUs(run.until) !== whenUs(until))) {
          throw validationError('Đang có lượt lấy kỳ khác. Chờ hoàn tất trước khi tạo lượt mới.')
        }
        if (!run) {
          run = await create('WebcakeHistoryRun', { team_uuid: team, actor_uuid: actor, organization_id: c.organization_id,
            date_from: first, until: isoOf(until), credential_revision: await _hooks.revision(c) })
          run.date_from = first; run.until = until // the values Python keeps on the new object
        }
      } else {
        run = s.run_uuid === undefined ? undefined : (await db.query<any>(
          'SELECT * FROM crm_domain_webcakehistoryrun WHERE uuid = $1 AND team_uuid = $2::uuid LIMIT 1 FOR UPDATE', [s.run_uuid, team])).rows[0]
        if (!run) throw validationError('Không tìm thấy lượt đối chiếu.')
        const others = async () => (await db.query('SELECT 1 FROM crm_domain_webcakehistoryrun WHERE team_uuid = $1::uuid AND state = ANY($2::text[]) AND uuid <> $3 LIMIT 1',
          [team, [...OPEN], run.uuid])).rows.length > 0
        if (action === 'import') {
          if (run.state === 'ready' && await _hooks.revision(c) === run.credential_revision) {
            run.state = 'importing'; run.actor_uuid = actor; await save('WebcakeHistoryRun', run)
          } else if (!['importing', 'done'].includes(run.state)) throw validationError('Cần kiểm tra đủ dữ liệu trước khi nhập.')
        } else if (action === 'pause') {
          if (!(RUNNING as readonly string[]).includes(run.state)) throw validationError('Lượt này không còn chạy.')
          run.state = 'paused'; run.actor_uuid = actor; await save('WebcakeHistoryRun', run)
        } else if (run.state === 'paused') {
          if (await _hooks.revision(c) !== run.credential_revision) throw validationError('Kết nối đã thay đổi. Chạy kiểm tra mới.')
          if (await others()) throw validationError('Đang có lượt khác chạy.')
          // Results are filled only once the scan is complete; before that the scan goes on.
          run.state = run.rows.length && run.results.length === run.rows.length ? 'importing' : 'scanning'
          run.actor_uuid = actor; await save('WebcakeHistoryRun', run)
        } else if (run.state === 'failed') {
          if (['source_changed_during_scan', 'duplicate_page', 'invalid_response', 'configuration_changed'].includes(run.error_code)
              || await _hooks.revision(c) !== run.credential_revision) {
            throw validationError('Nguồn đã thay đổi. Chạy kiểm tra mới.')
          }
          if (await others()) throw validationError('Đang có lượt khác chạy.')
          run.state = run.expected !== null && run.expected !== undefined && run.rows.length === run.expected ? 'importing' : 'scanning'
          run.error_code = ''; run.actor_uuid = actor; await save('WebcakeHistoryRun', run)
        }
      }
      await audit(actor, 'webcake_history.' + action, run.uuid, { team_uuid: team })
      return respond(200, await summary(run), NO_STORE)
    })
  },
}, {})
