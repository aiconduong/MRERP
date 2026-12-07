// Port of crm_domain/sheet_backfill.py.
// ADR-0119 (user 01/12/2026): orders in the company Sheet that the CRM never received are added by themselves.
//
// "các đơn đã nằm trong sheet nhưng CRM không nhận được (lỗi, bị từ chối, chưa gắn webhook) đều phải được cộng tự
// động doanh số và ghi nhận đơn cho nhân sự đó". Webcake stays the main source (webhook, "Tự đọc đơn"); the Sheet only
// fills what Webcake did not deliver.
//
// - The Leader pastes the Sheet link (one tab per month). The CRM reads it read-only through the Google reader with the
//   service account the Sheet was shared with (spreadsheets.readonly, GET only).
// - A Sheet row is the same order as a CRM receipt when the phone matches and the order time is within 2 minutes
//   (Sheet time = Webcake inserted_at to the second, checked on prod 01/12).
// - A row the CRM does not have, older than 30 minutes, goes through the very path a Webcake history order takes
//   (webcake_history.import_one): Ads code -> person, price from the chosen option, duplicate rules, review rules.
//   Nothing new is decided here, and a held or unknown code stays exactly as it would for a Webcake order.
// - A Webcake order that arrives later for the same phone and minute is never counted again (webcake_history.classify).
// This is a deliberate exception to "never manufacture transactional orders" (sheet_history.py): the row is the order
// Webcake made, read from the company's own export of it.
//
// Local imports of Python (inside functions) stay dynamic imports here, so this module loads before the
// modules it calls are ported.
import { createHash } from 'node:crypto'
import { ApiError, type Ctx, atomic, charField, choiceField, currentDb, defineView, now as tzNow, respond, uuidField, validationError } from '@mrerp/core'
import { RE_D, RE_S, isDict, pyStr, pyStrCmp, pyStrip, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { NAMESPACE_URL, uuid5 } from '../../../core/src/extra/crm-cpqc-py.js'
import { urlsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { drfUtc } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import {
  MINUTE_US, type PyDateTime, addDaysIso, addUs, astimezone, dateIso, epochUs, fromDate, isoformat, localize,
  make_aware, parse_datetime, strptime_ymd_hms, toDate,
} from '../../../core/src/extra/crm-sheet-b-pytime.js'
import { type WebcakeSheetSource, create, get_or_create, save } from './models.js'
import { team_key } from './webcake_blacklist.js'

export const ZONE = 'Asia/Ho_Chi_Minh'
/** timedelta(minutes=10), in microseconds. */
export const EVERY = 10 * MINUTE_US
/** timedelta(minutes=30), in microseconds. */
export const SETTLE = 30 * MINUTE_US
/** timedelta(minutes=2), in microseconds. */
export const NEAR = 2 * MINUTE_US
export const LINK = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})(?:[/?#]\S*)?$/
export const GID = /[#?&]gid=(\d{1,12})/
export const TIME = new RegExp(`^${RE_D}{4}-${RE_D}{2}-${RE_D}{2} ${RE_D}{2}:${RE_D}{2}:${RE_D}{2}$`, 'u')
export const CODE = /^[A-Z0-9_ĐÂĂÊÔƠƯ]{2,20}$/u
// Columns of the EDU data Sheet ("12.MR_DATA SP WIN PHIL T12.2026 EDU", seen 01/12/2026).
export const [AT, NAME, PHONE, ADDRESS, PROVINCE, CITY, BARANGAY, CC, OPTION, PRODUCT, ADS, PHONE2, URL] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
export const LIMIT = 200 // orders added per Sheet per round
export const ERRORS: Record<string, string> = {
  no_google_key: 'Chưa có khóa Google (service account) để đọc Sheet.',
  sheet_permission: 'Chưa đọc được Sheet: chia sẻ Sheet quyền Người xem cho email service account.',
  // 02/12/2026: Google answers 403 SERVICE_DISABLED when the key's Cloud project has the Sheets API off; it was
  // shown as a sharing problem although the Sheet was shared.
  sheet_api_disabled: 'Google Sheets API chưa bật trong Google Cloud project của khóa: vào Google Cloud → API → Google Sheets API → Enable, rồi lưu lại.',
  sheet_not_found: 'Không tìm thấy Sheet hoặc trang tính này.',
  sheet_layout: 'Sheet không đúng mẫu cột (A giờ, B tên, C SĐT, I lựa chọn, J sản phẩm, K mã Ads, M link).',
  no_team_key: 'Team chưa có kết nối Webcake (khóa Team).',
  no_actor: 'Team chưa có người chạy tự động cho Webcake.',
  network: 'Chưa kết nối được bộ đọc Google, CRM sẽ đọc lại sau.',
  // ADR-0125: the blacklist tab.
  blacklist_layout: 'Tab danh sách đen không có số điện thoại ở cột A.',
  blacklist_guard: 'Tab danh sách đen trống hoặc mất quá nửa số so với lần đọc trước; CRM giữ danh sách cũ. Kiểm tra lại Sheet.',
}

export const KINDS: Record<string, string> = { orders: 'Đơn hàng', costs: 'Chi phí', blacklist: 'Danh sách đen' } // ADR-0125

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)
const head = (s: string, n: number) => Array.from(s).slice(0, n).join('')

/** ValidationError({'code': ..., 'detail': ...}): a dict detail keeps its string values (DRF). */
export function sheetError(code: string, detail: string = ERRORS[code]): ApiError {
  return new ApiError(400, { code, detail })
}

/** isinstance(e, ValidationError) */
export function isValidationError(e: unknown): e is ApiError {
  return e instanceof ApiError && e.status === 400
}

/** str(e.detail.get('code', 'network')) when e.detail is a dict, else 'network'. */
export function errorCode(e: ApiError): string {
  const detail = isDict(e.data) ? e.data : {}
  let code = has(detail, 'code') ? (detail as any).code : 'network'
  // core validationError(dict) wraps each value in a list; DRF keeps a dict's string values as they are.
  if (Array.isArray(code) && code.length === 1) code = code[0]
  return pyStr(code)
}

/** The CRM organization the Team's webhook orders are recorded under (dedup key). Moved from webcake_sweep. */
export async function namespace(team: string): Promise<string | null> {
  const db = currentDb()
  const orgs = new Set((await db.query<{ organization_id: string }>(
    'SELECT organization_id FROM crm_domain_webcakeemployeeconnection WHERE team_uuid = $1 AND enabled', [team])).rows.map(r => r.organization_id))
  if (orgs.size === 1) return [...orgs][0]
  const receivers = new Set((await db.query<{ organization_id: string }>(
    'SELECT organization_id FROM crm_domain_webcakeemployeeconnection WHERE team_uuid = $1 AND enabled AND employee_uuid IS NULL', [team])).rows.map(r => r.organization_id))
  return receivers.size === 1 ? [...receivers][0] : null
}

export function parse_link(text: unknown): [string, string] {
  const s = pyStrip(pyTruthy(text) ? pyStr(text) : '')
  const m = LINK.exec(s)
  if (!m) throw validationError('Link Sheet không hợp lệ. Dán link dạng https://docs.google.com/spreadsheets/d/…')
  const g = GID.exec(s)
  return [m[1], g ? g[1] : '0']
}

/** The Team's own Google key; a Team without one reads with the company's other key (same service account). */
export async function google_source(team: string): Promise<[string | null, string]> {
  const db = currentDb()
  const own = (await db.query<{ source_id: string; identity: string }>(
    `SELECT source_id, identity FROM crm_domain_googleadsconnection WHERE team_uuid = $1 AND NOT (source_id = '') ORDER BY uuid LIMIT 1`, [team])).rows[0]
  const other = (await db.query<{ source_id: string; identity: string }>(
    `SELECT source_id, identity FROM crm_domain_googleadsconnection WHERE NOT (source_id = '') ORDER BY updated_at ASC LIMIT 1`)).rows[0]
  const row = own ?? other
  return row ? [row.source_id, row.identity] : [null, '']
}

export async function read_sheet(team: string, spreadsheet: string, gid: string): Promise<Record<string, any>> {
  const { ReaderError, read } = await import('./google_ads.js')
  const [source] = await google_source(team)
  if (!source) throw sheetError('no_google_key')
  try {
    return await read(source, 'sheet', { id: spreadsheet, gid })
  } catch (e: any) {
    if (e instanceof ReaderError) {
      const code = has(ERRORS, (e as any).code) ? (e as any).code : 'network'
      throw sheetError(code)
    }
    throw e
  }
}

export function cell(row: unknown[], i: number): string {
  return i < row.length && row[i] !== null && row[i] !== undefined ? pyStrip(pyStr(row[i])) : ''
}

const SEVEN_DIGITS = new RegExp(`${RE_D}{7}`, 'u')

/** Data rows only (a header or blank row is skipped). Raises sheet_layout when the Sheet is not this template. */
export function order_rows(rows: unknown[]): unknown[][] {
  const data = rows.filter((r): r is unknown[] => Array.isArray(r) && TIME.test(cell(r, AT)))
  if (!data.length) throw sheetError('sheet_layout')
  const shaped = data.filter(r => SEVEN_DIGITS.test(cell(r, PHONE)) && CODE.test(cell(r, ADS).toUpperCase())).length
  if (shaped * 2 < data.length) throw sheetError('sheet_layout')
  return data
}

/** datetime.strptime(value, '%Y-%m-%d %H:%M:%S').replace(tzinfo=ZONE); throws a ValueError. */
export function when(value: string): PyDateTime {
  return localize(strptime_ymd_hms(value), ZONE)
}

export function created_of(payload: Record<string, any>): PyDateTime | null {
  const raw = has(payload, 'inserted_at') ? payload.inserted_at : null
  const value = parse_datetime(pyTruthy(raw) ? pyStr(raw) : '')
  if (value === null) return null
  return make_aware(value, ZONE)
}

/** A CRM receipt of the same order: same phone, order time within 2 minutes. */
export async function twin(team: string, payload: Record<string, any>, sheet_only = false): Promise<boolean> {
  const { normalize_phone } = await import('./webcake_blacklist.js')
  const { customer_data } = await import('./webcake_customer.js')
  let phone: string
  try {
    phone = normalize_phone(customer_data(payload).phone_number)
  } catch (e: any) {
    if (e?.name === 'ValueError' || e instanceof TypeError) return false
    throw e
  }
  const created = created_of(payload)
  if (created === null) return false
  const at0 = epochUs(created)
  const rows = (await currentDb().query<{ payload: any }>(
    `SELECT payload FROM crm_domain_webcakewebhookinbox WHERE (team_uuid = $1 OR team_uuid IS NULL) AND normalized_phone = $2
     ${sheet_only ? "AND last_trace_id LIKE 'sheet-%'" : ''} LIMIT 500`, [team, phone])).rows
  for (const { payload: other } of rows) {
    const at = created_of(pyTruthy(other) && isDict(other) ? other : {})
    if (at !== null && Math.abs(epochUs(at) - at0) <= NEAR) return true
  }
  return false
}

const NOT_WORD = '[^\\p{L}\\p{N}_]'

export async function currency_of(team: string, option: string): Promise<any> {
  const { FOREIGN } = await import('./currencies.js')
  const upper = option.toUpperCase()
  const found = FOREIGN.filter((c: string) => new RegExp(`(?<!\\p{L}|\\p{N}|_)${c}(?=${NOT_WORD}|$)`, 'u').test(upper))
  if (found.length === 1) return found[0]
  const recent = (await currentDb().query<{ c: any }>(
    `SELECT payload -> 'currency' AS c FROM crm_domain_webcakewebhookinbox WHERE team_uuid = $1 AND state = 'accepted'
     ORDER BY received_at DESC LIMIT 50`, [team])).rows.map(r => r.c)
  const seen = recent.filter(c => pyTruthy(c))
  if (!seen.length) return ''
  // max(set(seen), key=seen.count): the most frequent value (a tie goes to the first seen).
  const counts = new Map<string, { value: any; n: number }>()
  for (const c of seen) {
    const k = JSON.stringify(c)
    const e = counts.get(k)
    if (e) e.n += 1
    else counts.set(k, { value: c, n: 1 })
  }
  let best: { value: any; n: number } | null = null
  for (const e of counts.values()) if (!best || e.n > best.n) best = e
  return best!.value
}

export interface SheetItem {
  source_id: string; page_id: string; display_id: string; page_name: string; created: string
  amount: null; known_test: boolean; details: Record<string, any>
}

/** A Sheet row in the shape webcake_history.sanitized() gives a Webcake order. */
export function build(src: Pick<WebcakeSheetSource, 'spreadsheet_id' | 'gid' | 'title'>, row: unknown[], currency: unknown): SheetItem {
  const created = when(cell(row, AT))
  const url = cell(row, URL)
  const parts = url.startsWith('https://') ? urlsplit(url) : null
  const base = parts && parts.hostname ? `https://${parts.hostname}${parts.path}` : ''
  const digits = cell(row, PHONE).replace(/[^\p{Nd}]/gu, '')
  const key = createHash('sha256').update([src.spreadsheet_id, src.gid, cell(row, AT), digits, cell(row, OPTION)].join('|'), 'utf8').digest('hex')
  const address = [cell(row, ADDRESS), cell(row, BARANGAY), cell(row, CITY), cell(row, PROVINCE)].filter(x => x).join(', ')
  const radio: Record<string, string> = { radio_input_1: cell(row, OPTION), ads: cell(row, ADS).toUpperCase(), product_name: cell(row, PRODUCT) }
  const details = {
    fields: { radio: Object.fromEntries(Object.entries(radio).filter(([, v]) => v)) }, full_name: cell(row, NAME),
    phone_number: cell(row, PHONE), address, location: base ? url : '',
    currency, status: 0, is_draft: false, total_price: '', shipping_fee: '',
    updated_at: isoformat(created),
    company_sheet: { spreadsheet_id: src.spreadsheet_id, gid: src.gid, title: src.title },
  }
  const page = base ? uuid5(NAMESPACE_URL, 'mrecrm-sheet:' + base.toLowerCase()) : uuid5(NAMESPACE_URL, 'mrecrm-sheet:none')
  const name = head('Sheet · ' + (base ? parts!.hostname! + parts!.path : 'không có link'), 200)
  return {
    source_id: uuid5(NAMESPACE_URL, 'mrecrm-sheet-order:' + key), page_id: page, display_id: 'sheet-' + key.slice(0, 12), page_name: name,
    created: isoformat(created), amount: null, known_test: false, details,
  }
}

/** The ZONE calendar day of an instant. */
function localDay(at: Date): string {
  return dateIso(astimezone(fromDate(at), ZONE))
}

async function audit(values: Record<string, unknown>): Promise<void> {
  await create('Audit', values)
}

/** One read of one Sheet. Returns how many orders were added (sent to the normal processing). */
export async function backfill(src: WebcakeSheetSource & Record<string, any>, now: Date | null = null): Promise<number> {
  const { context, import_one, payload } = await import('./webcake_history.js')
  const { team_actor } = await import('./webcake_reconcile.js')
  now = now ?? tzNow()
  const team = String(src.team_uuid)
  const ns = await namespace(team)
  const actor = (await team_actor(team)) || String(src.created_by)
  if (!ns) throw sheetError('no_team_key')
  const result = await read_sheet(team, src.spreadsheet_id, src.gid)
  const { remember_rows } = await import('./sheet_health.js')
  await remember_rows(src, result, now) // ADR-0126: the Sheet tab compares with this read
  const rows = order_rows(pyTruthy(result.rows) ? result.rows : [])
  const local = astimezone(fromDate(now), ZONE)
  const startDay = addDaysIso(dateIso(local), -1)
  const startUs = epochUs(localize(strptime_ymd_hms(startDay + ' 00:00:00'), ZONE))
  const untilUs = epochUs(fromDate(now)) - SETTLE
  const run = await create('WebcakeHistoryRun', {
    team_uuid: team, actor_uuid: actor, organization_id: ns, date_from: startDay,
    until: toDate(addUs(fromDate(now), -SETTLE)), state: 'sheet', credential_revision: 'sheet:' + String(src.uuid).replace(/-/g, ''),
    page_counts: {},
  })
  const ctx = await context(run)
  let added = 0
  const outcome: Record<string, number> = {}
  for (const row of rows) {
    let at: PyDateTime
    try {
      at = when(cell(row, AT))
    } catch (e: any) {
      if (e?.name === 'ValueError') continue
      throw e
    }
    const atUs = epochUs(at)
    if (!(startUs <= atUs && atUs <= untilUs)) continue
    const currency = await currency_of(team, cell(row, OPTION))
    const item = build(src, row, currency)
    if (await twin(team, await payload(item))) {
      outcome.in_crm = (outcome.in_crm ?? 0) + 1
      continue
    }
    if (added >= LIMIT) break
    const r = await import_one(run, item, ctx, { test_source_ids: [], test_page_ids: [] }, 'sheet-', 'company_sheet')
    outcome[r.reason] = (outcome[r.reason] ?? 0) + 1
    if (r.reason === 'imported' || r.reason === 'existing_pending') added += 1 // a receipt was created (same Sheet row is a twin next round)
  }
  run.results = Object.keys(outcome).sort(pyStrCmp).map(k => ({ reason: k, count: outcome[k] }))
  await save('WebcakeHistoryRun', run, { update_fields: ['results', 'updated_at'] })
  const today = localDay(now)
  src.added_today = (src.added_on === today ? src.added_today : 0) + added
  src.added_on = today
  src.title = head(pyStr(pyTruthy(result.title) ? result.title : src.title), 200)
  src.rows_seen = rows.length
  src.last_ok_at = now as any
  src.last_error = ''
  await audit({
    actor_uuid: actor, action: 'sheet_backfill.read', kind: 'webcake_history', object_uuid: src.uuid,
    after: { team_uuid: team, run: String(run.uuid), added, outcome },
  })
  return added
}

// ---------------- ADR-0125: the Team's phone blacklist tab ----------------

export const NUMBER = new RegExp(`^[+0-9${RE_S.slice(1, -1)}().-]+$`, 'u')

/** Match keys of column A. A cell shown in scientific form (9.27E+09) or holding text is not a number and is
 * skipped; nothing is guessed. */
export function blacklist_keys(rows: unknown[]): Set<string> {
  const keys = new Set<string>()
  for (const row of rows) {
    const value = cell(row as unknown[], 0)
    if (!value || !NUMBER.test(value)) continue
    const digits = value.replace(/[^0-9]/g, '')
    if (digits.length >= 7 && digits.length <= 15) keys.add(team_key(digits))
  }
  return keys
}


/** Mirror one Team's blacklist tab: add new numbers, unblock removed ones (orders already excluded stay excluded).
 * A tab that comes back empty or with less than half of the last list keeps the old list (guard against an
 * accidental clear). Only counts are audited, never numbers. */
export async function sync_blacklist(src: WebcakeSheetSource & Record<string, any>, now: Date | null = null, rows: unknown[] | null = null): Promise<number> {
  now = now ?? tzNow()
  const team = String(src.team_uuid)
  if (rows === null) {
    const result = await read_sheet(team, src.spreadsheet_id, src.gid)
    rows = pyTruthy(result.rows) ? result.rows : []
    src.title = head(pyStr(pyTruthy(result.title) ? result.title : src.title), 200)
  }
  const keys = blacklist_keys(rows!)
  const current = new Set((await currentDb().query<{ key: string }>(
    'SELECT key FROM crm_domain_teamphoneblock WHERE team_uuid = $1', [team])).rows.map(r => r.key))
  if (!keys.size || (current.size && keys.size * 2 < current.size)) {
    src.last_error = 'blacklist_guard'
    await audit({
      actor_uuid: src.created_by, action: 'team_blacklist.guarded', kind: 'webcake', object_uuid: src.uuid,
      after: { team_uuid: team, read: keys.size, kept: current.size },
    })
    return 0
  }
  const added = [...keys].filter(k => !current.has(k))
  const removed = [...current].filter(k => !keys.has(k))
  await atomic(async () => {
    const db = currentDb()
    const at = tzNow()
    for (const k of added) {
      await db.query(`INSERT INTO crm_domain_teamphoneblock (team_uuid, key, source_id, first_seen_at) VALUES ($1, $2, $3, $4)
        ON CONFLICT DO NOTHING`, [team, k, src.uuid, at])
    }
    if (removed.length) await db.query('DELETE FROM crm_domain_teamphoneblock WHERE team_uuid = $1 AND key = ANY($2::text[])', [team, removed])
  })
  src.rows_seen = keys.size
  src.last_ok_at = now as any
  src.last_error = ''
  await audit({
    actor_uuid: src.created_by, action: 'team_blacklist.synced', kind: 'webcake', object_uuid: src.uuid,
    after: { team_uuid: team, added: added.length, removed: removed.length, total: keys.size },
  })
  return added.length
}

async function due(kind: string, now: Date): Promise<(WebcakeSheetSource & Record<string, any>) | null> {
  const limit = toDate(addUs(fromDate(now), -EVERY))
  return (await currentDb().query<any>(
    `SELECT * FROM crm_domain_webcakesheetsource WHERE enabled AND kind = $1 AND (last_read_at IS NULL OR last_read_at <= $2)
     ORDER BY last_read_at ASC LIMIT 1`, [kind, limit])).rows[0] ?? null
}

async function step(kind: string, now: Date | null, work: (src: any, now: Date) => Promise<unknown>): Promise<boolean> {
  now = now ?? tzNow()
  const src = await due(kind, now)
  if (!src) return false
  src.last_read_at = now as any
  await save('WebcakeSheetSource', src, { update_fields: ['last_read_at'] })
  try {
    await work(src, now)
  } catch (e) {
    // one Sheet never stops Webcake order processing (the old list stays)
    src.last_error = isValidationError(e) ? head(errorCode(e), 40) : 'network'
  }
  await save('WebcakeSheetSource', src)
  return true
}

/** Scheduler step (history worker): each enabled blacklist tab once every 10 minutes. True when it read one. */
export async function auto_blacklist(now: Date | null = null): Promise<boolean> {
  return step('blacklist', now, (src, at) => sync_blacklist(src, at))
}

/** Scheduler step (history worker): each enabled Sheet once every 10 minutes. True when it read one. */
export async function auto_backfill(now: Date | null = null): Promise<boolean> {
  return step('orders', now, (src, at) => backfill(src, at)) // a cost Sheet is only compared
}

// ---------------- API (Cấu hình kết nối → Cấu hình chung) ----------------

export async function payload_of(team: string): Promise<Record<string, any>> {
  const [, email] = await google_source(team)
  const rows = (await currentDb().query<any>(
    'SELECT * FROM crm_domain_webcakesheetsource WHERE team_uuid = $1 ORDER BY created_at DESC', [team])).rows
  const today = localDay(tzNow())
  return {
    service_account: email, sources: rows.map(s => ({
      uuid: String(s.uuid), kind: s.kind, kind_label: has(KINDS, s.kind) ? KINDS[s.kind] : s.kind, spreadsheet_id: s.spreadsheet_id, gid: s.gid, title: s.title, enabled: s.enabled,
      last_ok_at: drfUtc(s.last_ok_at), last_error: s.last_error, error: s.last_error ? (ERRORS[s.last_error] ?? '') : '',
      rows_seen: s.rows_seen, added_today: s.added_on === today ? s.added_today : 0,
      link: `https://docs.google.com/spreadsheets/d/${s.spreadsheet_id}/edit#gid=${s.gid}`,
    })),
  }
}

/** serializers SheetInput */
function sheet_input(data: any): { team: string; link: string; kind: string } {
  const errors: Record<string, unknown> = {}
  const team = uuidField(data, 'team', errors)
  const link = charField(data, 'link', errors, { maxLength: 500 })
  const kind = choiceField(data, 'kind', errors, Object.keys(KINDS), { default: 'orders' })
  if (Object.keys(errors).length) throw validationError(errors)
  return { team: team!, link: link!, kind: kind ?? 'orders' }
}

const NO_STORE = { 'Cache-Control': 'no-store' }

async function guard(ctx: Ctx, team: unknown): Promise<void> {
  const { require_team } = await import('./webcake_teams.js')
  await require_team(ctx.auth, team, true)
}

async function connections(ctx: Ctx): Promise<void> {
  const { require_connections } = await import('./webcake_manage.js')
  await require_connections(ctx.auth)
}

export const SheetSourcesView = defineView({
  async get(ctx) {
    await connections(ctx)
    const team = ctx.query.team ?? null
    await guard(ctx, team)
    return respond(200, await payload_of(team as string), NO_STORE)
  },
  async post(ctx) {
    await connections(ctx)
    const s = sheet_input(ctx.data)
    const team = s.team
    await guard(ctx, team)
    const [spreadsheet, gid] = parse_link(s.link)
    const kind = s.kind
    const result = await read_sheet(team, spreadsheet, gid) // proves the share (and, for orders, the template) before saving
    const all: unknown[] = pyTruthy(result.rows) ? result.rows : []
    const rows = kind === 'orders' ? order_rows(all) : all.filter(r => Array.from(r as any[]).some(c => pyStrip(pyStr(c))))
    if (kind === 'blacklist' && !blacklist_keys(rows).size) {
      throw sheetError('blacklist_layout', ERRORS.blacklist_layout + ' Cần cột A là số điện thoại.')
    }
    const [src, created] = await get_or_create('WebcakeSheetSource', { team_uuid: team, spreadsheet_id: spreadsheet, gid }, {
      defaults: { created_by: ctx.auth.employee_uuid, title: head(pyTruthy(result.title) ? pyStr(result.title) : '', 200), kind },
    })
    src.enabled = true
    src.last_error = ''
    src.rows_seen = rows.length
    src.kind = kind
    if (kind === 'costs') src.last_ok_at = tzNow() // read once to prove access; compared later, never added to CPQC
    src.title = head(pyStr(pyTruthy(result.title) ? result.title : src.title), 200)
    await save('WebcakeSheetSource', src)
    if (kind === 'blacklist') {
      // ADR-0125: one list per Team; a new month's tab replaces the old one and is read at once.
      await currentDb().query(`UPDATE crm_domain_webcakesheetsource SET enabled = false WHERE team_uuid = $1 AND kind = 'blacklist' AND enabled AND NOT (uuid = $2)`, [team, src.uuid])
      src.last_read_at = tzNow()
      await sync_blacklist(src, null, all)
      await save('WebcakeSheetSource', src)
    }
    await audit({
      actor_uuid: ctx.auth.employee_uuid, action: 'sheet_backfill.source_saved', kind: 'webcake', object_uuid: src.uuid,
      after: { team_uuid: team, spreadsheet_id: spreadsheet, gid, kind, created },
    })
    return respond(created ? 201 : 200, await payload_of(team), NO_STORE)
  },
})

export const SheetSourceView = defineView({
  async delete(ctx) {
    await connections(ctx)
    const src = (await currentDb().query<any>('SELECT * FROM crm_domain_webcakesheetsource WHERE uuid = $1 ORDER BY uuid LIMIT 1', [ctx.params.uuid])).rows[0]
    if (!src) throw validationError('Không tìm thấy Sheet.')
    const team = String(src.team_uuid)
    await guard(ctx, team)
    await audit({
      actor_uuid: ctx.auth.employee_uuid, action: 'sheet_backfill.source_removed', kind: 'webcake', object_uuid: src.uuid,
      before: { spreadsheet_id: src.spreadsheet_id, gid: src.gid },
    })
    // orders already added stay; they are ordinary receipts now. TeamPhoneBlock.source is SET_NULL (Django collector).
    await atomic(async () => {
      await currentDb().query('UPDATE crm_domain_teamphoneblock SET source_id = NULL WHERE source_id = $1', [src.uuid])
      await currentDb().query('DELETE FROM crm_domain_webcakesheetsource WHERE uuid = $1', [src.uuid])
    })
    return respond(200, await payload_of(team), NO_STORE)
  },
})
