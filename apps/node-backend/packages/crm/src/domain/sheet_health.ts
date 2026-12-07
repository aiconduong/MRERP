// Port of crm_domain/sheet_health.py.
// ADR-0126 (user 03/12/2026): the Team's "Sheet" tab shows, per Sheet kind, what is wrong and what to do.
//
// "từ dropdown của sheet đơn hàng hoặc chi phí thì mở ra sẽ thấy các vấn đề tương ứng" and "phải liệt kê ra tài khoản
// quảng cáo đang thiếu so với sheet / liệt kê đơn hàng mà sheet đã nhận nhưng crm không và ngược lại / liệt kê lí do
// doanh số đang lệch có phải do tỉ giá không, nếu không thì vì lí do gì".
//
// Read only. Nothing here changes an order, a cost or a report number:
// - Tasks (codes without a person, people who left, code conflicts, token/MCC faults) come from CRM data alone, so the
//   tab keeps working when the company stops using Sheets. ERP decides who is in the Team; the Sheet only shows a gap.
// - The comparison pairs a Sheet row with a CRM order by the rule ADR-0119 already uses: same phone (Team key) and
//   order time within 2 minutes. The Sheet has no price column, so its row is priced the way the CRM prices the same
//   form choice; both sides use the CRM's rate of the month. The reasons always add up to the whole difference.
//
// Money is PyDecimal (Python Decimal with its exponent). Cached values are JSON (Python pickles them).
import { type Ctx, currentCache, currentDb, defineView, now as tzNow, respond } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { isDict, pyStr, pyStrCmp, pyStrip, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { pyIsoUtc } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import {
  type PyDateTime, addDaysIso, astimezone, dateIso, epochUs, fromDate, isoformat, localize, make_aware, parse_datetime,
  strptime_ymd_hms, MINUTE_US,
} from '../../../core/src/extra/crm-sheet-b-pytime.js'
import * as sheet_backfill from './sheet_backfill.js'
import { ERRORS, NEAR, ZONE, cell } from './sheet_backfill.js'
import type { WebcakeSheetSource } from './models.js'

export const ROWS_SECONDS = 600 // a Sheet is read at most once per 10 minutes (same rhythm as the order backfill)
export const RESULT_SECONDS = 120 // the tab's answer for one Team and month
export const LIST_LIMIT = 200
export const MONTH = /^(\d{4})-(\d{2})$/
export const UNOWNED = ['radio_identity_unverified', 'unknown_or_ambiguous_ads_code'] as const
export const LEFT = ['employee_left_before_order'] as const
export const MISMATCH = ['conflicting_ads_code', 'ads_mismatch', 'page_ads_code_conflict'] as const
export const FB_ID = /^(?:act_)?(\p{Nd}{14,17})$/u
export const GG_ID = /^(\p{Nd}{3})-(\p{Nd}{3})-(\p{Nd}{4})$/u
export const WHY: Record<string, string> = {
  not_received: 'Webcake chưa gửi đơn này về CRM',
  rejected: 'Webcake gửi nhưng CRM từ chối',
  recent: 'Đơn mới, CRM sẽ nhận trong 30 phút',
  pending: 'CRM có, đang chờ kiểm tra (chưa cộng)',
  excluded: 'CRM đã loại',
}

type Source = WebcakeSheetSource & Record<string, any>
const D0 = () => PyDecimal.of('0')
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)

// ---------------- inputs ----------------

export const NINETY = PyDecimal.of('0.9') // ADR-0075 (user 04/12/2026): shown sales totals are 90% of the source

function today(): string {
  return dateIso(astimezone(fromDate(tzNow()), ZONE))
}

/** [first, last] ISO dates of the month named "YYYY-MM" (the current month otherwise). */
export function month_of(text: unknown): [string, string] {
  const m = MONTH.exec(pyTruthy(text) ? pyStr(text) : '')
  let first: string
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) {
    if (Number(m[1]) < 1) throw new Error('ValueError: year 0 is out of range')
    first = `${m[1]}-${m[2]}-01`
  } else {
    first = today().slice(0, 8) + '01'
  }
  const nextFirst = addDaysIso(first.slice(0, 8) + '28', 4).slice(0, 8) + '01'
  return [first, addDaysIso(nextFirst, -1)]
}

export function rows_key(src: Source): string {
  return `sheet-rows:${src.uuid}:${src.spreadsheet_id}:${src.gid}`
}

async function cacheGet(key: string): Promise<any> {
  const raw = await currentCache().get(key)
  return raw === null || raw === undefined ? null : JSON.parse(raw)
}

async function cacheSet(key: string, value: unknown, ttl: number): Promise<void> {
  await currentCache().set(key, JSON.stringify(value), ttl)
}

/** Keep the last read of a Sheet for the tab (the order backfill calls this after each read). */
export async function remember_rows(src: Source, result: Record<string, any>, now: Date | null = null): Promise<void> {
  await cacheSet(rows_key(src), {
    rows: pyTruthy(result.rows) ? result.rows : [], title: pyTruthy(result.title) ? pyStr(result.title) : '',
    read_at: pyIsoUtc(now ?? tzNow()),
  }, ROWS_SECONDS)
}

/** [rows, read_at, error code]. A Sheet that cannot be read gives an error, never an exception. */
export async function sheet_rows(src: Source): Promise<[unknown[] | null, string | null, string]> {
  let got = await cacheGet(rows_key(src))
  if (got === null) {
    let result: Record<string, any>
    try {
      result = await sheet_backfill.read_sheet(String(src.team_uuid), src.spreadsheet_id, src.gid)
    } catch (e) {
      if (sheet_backfill.isValidationError(e)) return [null, null, sheet_backfill.errorCode(e)]
      return [null, null, 'network'] // the tab still shows the CRM tasks
    }
    await remember_rows(src, result)
    got = (await cacheGet(rows_key(src))) ?? { rows: pyTruthy(result.rows) ? result.rows : [], read_at: pyIsoUtc(tzNow()) }
  }
  return [got.rows, got.read_at, '']
}

/** Every enabled Sheet of the kind (a Team with two shops may keep two order Sheets); compared together. */
export async function sources_of(team: string, kind: string): Promise<Source[]> {
  return (await currentDb().query<Source>(
    'SELECT * FROM crm_domain_webcakesheetsource WHERE team_uuid = $1 AND kind = $2 AND enabled ORDER BY created_at DESC', [team, kind])).rows
}

const nonDigits = (value: unknown) => (pyTruthy(value) ? pyStr(value) : '').replace(/[^\p{Nd}]/gu, '')

export function mask(phone: unknown): string {
  const digits = Array.from(nonDigits(phone))
  return digits.length >= 7 ? digits.slice(0, 2).join('') + '•••' + digits.slice(-4).join('') : ''
}

export async function key_of(phone: unknown): Promise<string> {
  const { team_key } = await import('./webcake_blacklist.js')
  const digits = nonDigits(phone)
  return Array.from(digits).length >= 7 ? team_key(digits) : ''
}

/** An aware datetime from a database timestamp, a Webcake text time or a JSON value (naive = Vietnam time). */
export function aware(value: unknown): PyDateTime | null {
  if (value instanceof Date) return fromDate(value)
  const parsed = parse_datetime(pyTruthy(value) ? pyStr(value) : '')
  if (parsed === null) return null
  return make_aware(parsed, ZONE)
}

/** format(value.quantize(Decimal(1)), 'f') for a Decimal, else None. */
export function money(value: unknown): string | null {
  return value instanceof PyDecimal ? value.quantize('1').toFixedPy() : null
}

const dec = (raw: unknown): PyDecimal | null => (raw === null || raw === undefined ? null : PyDecimal.of(String(raw)))

/** collections.Counter with most_common() (ties keep insertion order). */
class Counter {
  readonly m = new Map<string, number>()
  add(k: string, n = 1) { this.m.set(k, (this.m.get(k) ?? 0) + n) }
  get size() { return this.m.size }
  most_common(n?: number): [string, number][] {
    const all = [...this.m.entries()].sort((a, b) => b[1] - a[1])
    return n === undefined ? all : all.slice(0, n)
  }
}

// ---------------- Sheet đơn hàng: tasks from CRM data ----------------

export async function order_tasks(team: string, first: string, last: string): Promise<Record<string, any>[]> {
  const { CODE_KEY, code_targets } = await import('./ads_code_fix.js')
  const { rate_config, vnd } = await import('./sales_amount.js')
  const db = currentDb()
  const rates = await rate_config(team, first.slice(0, 7))
  const pendingWhere = `team_uuid = $1 AND state = 'pending' AND source_day BETWEEN $2 AND $3`
  const tasks: Record<string, any>[] = []
  // 1. Ads codes nobody of the Team holds: counted in the Team's "Chưa nhận diện" row (ADR-0128) or still waiting.
  const codes = new Map<string, { orders: number; amount: PyDecimal }>()
  const slot = (c: string) => {
    let v = codes.get(c)
    if (!v) codes.set(c, v = { orders: 0, amount: D0() })
    return v
  }
  const targets: any = await code_targets(team)
  const target = (k: string) => (targets instanceof Map ? targets.get(k) : targets?.[k]) ?? [null, null, true]
  const counted = (await db.query<{ employee_uuid: string; amount: string | null; currency: string }>(
    `SELECT b.employee_uuid, o.amount, o.currency FROM crm_domain_webcakereportorder o
     JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id
     WHERE o.state = 'accepted' AND b.team_uuid = $1 AND b.attribution_key LIKE $2 AND o.date BETWEEN $3 AND $4`,
    [team, likePrefix(CODE_KEY), first, last])).rows
  for (const { employee_uuid, amount, currency } of counted) {
    const [, right, owned] = target(String(employee_uuid))
    if (owned || !right) continue
    const v = slot(right)
    v.orders += 1
    v.amount = v.amount.add(vnd(dec(amount), currency, rates) ?? D0())
  }
  const radioCodes = async (reasons: readonly string[]) => (await db.query<{ code: any }>(
    `SELECT attribution -> 'radio_code' AS code FROM crm_domain_webcakewebhookinbox WHERE ${pendingWhere} AND reason = ANY($4::text[])`,
    [team, first, last, [...reasons]])).rows.map(r => r.code)
  const codeText = (code: unknown) => pyStrip(pyTruthy(code) ? pyStr(code) : '').toUpperCase() || '(không có mã)'
  for (const code of await radioCodes(UNOWNED)) slot(codeText(code)).orders += 1
  if (codes.size) {
    const rows = [...codes.entries()].map(([c, v]) => ({ code: c, orders: v.orders, amount: money(v.amount.mul(NINETY)) }))
      .sort((a, b) => (b.orders - a.orders) || pyStrCmp(a.code, b.code))
    const total = rows.reduce((s, r) => s + r.orders, 0)
    tasks.push({
      kind: 'unowned_codes', level: 'bad', codes: rows, orders: total,
      title: `${rows.length} mã Ads chưa có nhân sự · ${total} đơn chưa tính cho ai`,
      steps: ['Mở hồ sơ ERP của người chạy mã.', 'Điền ô Mã Ads đúng như trên form.',
        'Lưu: đơn của mã đó tự chuyển sang người này.'],
      action: { label: 'Mở hồ sơ ERP', target: 'erp_people' },
    })
  }
  // 2. Orders after the day the code's person left.
  const left = new Counter()
  for (const code of await radioCodes(LEFT)) left.add(codeText(code))
  for (const [code, n] of left.most_common(3)) {
    tasks.push({
      kind: 'left', level: 'warn', code, orders: n,
      title: `${code}: người giữ mã đã nghỉ, còn ${n} đơn sau ngày nghỉ`,
      detail: 'Mã vẫn chạy sau ngày nghỉ. Chọn người nhận các đơn này.',
      action: { label: `Xem ${n} đơn`, target: 'review', reason: LEFT[0] },
    })
  }
  if (left.size > 3) {
    const rest = left.most_common().slice(3).reduce((s, [, n]) => s + n, 0)
    tasks.push({
      kind: 'left', level: 'warn', code: '', orders: rest,
      title: `${left.size - 3} mã khác của người đã nghỉ · ${rest} đơn`,
      action: { label: `Xem ${rest} đơn`, target: 'review', reason: LEFT[0] },
    })
  }
  // 3. Code conflicts: two codes on one order, or the form code is not the ad's person.
  const n = Number((await db.query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM crm_domain_webcakewebhookinbox WHERE ${pendingWhere} AND reason = ANY($4::text[])`,
    [team, first, last, [...MISMATCH]])).rows[0].n)
  if (n) {
    tasks.push({
      kind: 'mismatch', level: 'warn', orders: n, title: `${n} đơn lệch mã`,
      detail: 'Form ghi một mã, quảng cáo là của người khác, hoặc một đơn có 2 mã. Chọn đúng người cho từng đơn.',
      action: { label: `Xem ${n} đơn`, target: 'review', reason: MISMATCH[0] },
    })
  }
  return tasks
}

/** LIKE pattern of startswith (Django escapes %, _ and \). */
function likePrefix(s: string): string {
  return s.replace(/[\\%_]/g, c => '\\' + c) + '%'
}

// ---------------- Sheet đơn hàng: comparison ----------------

/** [amount VND or None, native amount, currency] of a Sheet row, priced like the CRM prices the same choice. */
export async function priced(team: string, src: Source, row: unknown[], rates: any): Promise<[PyDecimal | null, PyDecimal | null, any]> {
  const { OPTION, build, currency_of } = sheet_backfill
  const { vnd } = await import('./sales_amount.js')
  const { normalize } = await import('./webcake_form_mapping.js')
  const { payload } = await import('./webcake_history.js')
  const { policy_or_default } = await import('./webcake_team_mapping.js')
  const currency = await currency_of(team, cell(row, OPTION))
  let n: Record<string, any>
  try {
    const d = await payload(build(src, row, currency))
    n = normalize(d, (await policy_or_default(team, currency)) as Record<string, any>)
  } catch {
    return [null, null, currency] // an unreadable choice is shown as "không đọc được giá", never guessed
  }
  if (pyTruthy(n.reason) || n.amount === null || n.amount === undefined) return [null, null, currency]
  const native = PyDecimal.of(String(n.amount))
  const cur = pyTruthy(n.currency) ? n.currency : currency
  return [vnd(native, cur, rates), native, cur]
}

interface CrmOrder {
  id: number; key: string; phone: string; at: PyDateTime | null; goods: PyDecimal | null; ship: PyDecimal
  native: PyDecimal | null; currency: string; page: string; used?: boolean
}

/** Counted CRM orders of the month: [{key, at, vnd, goods, ship, …}]. */
export async function crm_orders(team: string, first: string, last: string, rates: any): Promise<CrmOrder[]> {
  const { money: amount_of, vnd } = await import('./sales_amount.js')
  const { customer_data } = await import('./webcake_customer.js')
  const out: CrmOrder[] = []
  const rows = (await currentDb().query<any>(
    `SELECT o.id, o.amount, o.currency, s.source_created_at, s.details, s.page_name FROM crm_domain_webcakereportorder o
     JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id
     WHERE o.state = 'accepted' AND b.team_uuid = $1 AND o.date BETWEEN $2 AND $3`, [team, first, last])).rows
  for (const r of rows) {
    const details = isDict(r.details) ? r.details : {}
    const phone = customer_data(details).phone_number
    const normalized = isDict(details.normalized) ? details.normalized : {}
    const ship = pyTruthy(normalized.version) ? amount_of(normalized.shipping ?? null) : amount_of(has(details, 'shipping_fee') ? details.shipping_fee : null)
    const amount = dec(r.amount)
    const goods = amount !== null ? vnd(amount, r.currency, rates) : null
    const ship_vnd = ship !== null ? vnd(ship, r.currency, rates) : D0()
    out.push({
      id: Number(r.id), key: await key_of(phone), phone: mask(phone), at: aware(r.source_created_at), goods,
      ship: ship_vnd !== null && !ship_vnd.isZero() ? ship_vnd : D0(), native: amount, currency: r.currency,
      page: Array.from(pyStr(pyTruthy(r.page_name) ? r.page_name : '')).slice(0, 80).join(''),
    })
  }
  return out
}

interface OtherReceipt { key: string; at: PyDateTime | null; state: string; reason: string; used?: boolean }

/** CRM receipts of the month that are not counted (waiting review or excluded). */
export async function other_receipts(team: string, first: string, last: string): Promise<OtherReceipt[]> {
  const rows = (await currentDb().query<any>(
    `SELECT normalized_phone, payload -> 'inserted_at' AS at, state, reason FROM crm_domain_webcakewebhookinbox
     WHERE team_uuid = $1 AND source_day BETWEEN $2 AND $3 AND NOT (state = 'accepted')`,
    [team, addDaysIso(first, -1), addDaysIso(last, 1)])).rows
  const out: OtherReceipt[] = []
  for (const r of rows) {
    out.push({ key: await key_of(r.normalized_phone), at: aware(r.at), state: r.state === 'pending' ? 'pending' : 'excluded', reason: r.reason })
  }
  return out
}

export async function rejections(team: string, first: string, last: string): Promise<[PyDateTime, string][]> {
  void last
  const since = localize(strptime_ymd_hms(addDaysIso(first, -1) + ' 00:00:00'), ZONE)
  const out: [PyDateTime, string][] = []
  const rows = (await currentDb().query<{ placed_at: string; ads_code: string }>(
    'SELECT placed_at, ads_code FROM crm_domain_webcakedeliveryrejection WHERE team_uuid = $1 AND first_seen_at >= $2',
    [team, new Date(Math.floor(epochUs(since) / 1000))])).rows
  for (const { placed_at, ads_code } of rows) {
    const when = aware(placed_at)
    if (when) out.push([when, (pyTruthy(ads_code) ? pyStr(ads_code) : '').toUpperCase()])
  }
  return out
}

/** The nearest unused CRM entry of the same phone within 2 minutes. */
export function pick<T extends { at: PyDateTime | null; used?: boolean }>(pool: Map<string, T[]>, key: string, at: PyDateTime): T | null {
  let best: T | null = null
  const t = epochUs(at)
  for (const entry of pool.get(key) ?? []) {
    if (entry.used || entry.at === null) continue
    const gap = Math.abs(epochUs(entry.at) - t)
    if (gap <= NEAR && (best === null || gap < Math.abs(epochUs(best.at!) - t))) best = entry
  }
  if (best) best.used = true
  return best
}

/** `groups`: [(Sheet, its rows)] of every order Sheet of the Team that could be read. */
export async function compare_orders(team: string, first: string, last: string, groups: [Source, unknown[]][]): Promise<Record<string, any>> {
  const { ADS, AT, OPTION, PHONE, PRODUCT, order_rows, when } = sheet_backfill
  const { rate_config } = await import('./sales_amount.js')
  const { LABELS: REASON_LABELS } = await import('./webcake_history.js')
  const label = (reason: string): string => (has(REASON_LABELS, reason) ? (REASON_LABELS as any)[reason] : reason)
  const rates = await rate_config(team, first.slice(0, 7))
  const data: [Source, unknown[]][] = []
  for (const [src, rows] of groups) {
    try {
      for (const r of order_rows(rows)) data.push([src, r])
    } catch (e) {
      if (sheet_backfill.isValidationError(e)) return { error: 'sheet_layout', error_text: `${src.title || 'Sheet'}: ${ERRORS.sheet_layout}` }
      throw e
    }
  }
  const nowUs = epochUs(fromDate(tzNow()))
  const counted = await crm_orders(team, first, last, rates)
  const others = await other_receipts(team, first, last)
  const by_key = new Map<string, CrmOrder[]>(), other_by_key = new Map<string, OtherReceipt[]>()
  for (const o of counted) by_key.set(o.key, [...(by_key.get(o.key) ?? []), o])
  for (const o of others) other_by_key.set(o.key, [...(other_by_key.get(o.key) ?? []), o])
  const refused = await rejections(team, first, last)
  const lines: Record<string, { orders: number; amount: PyDecimal }> = {}
  for (const k of ['sheet_only', 'pending', 'excluded', 'crm_only', 'price', 'shipping', 'unpriced']) lines[k] = { orders: 0, amount: D0() }
  let sheet_total = D0(), sheet_rows_n = 0, unpriced = 0
  const sheet_only: Record<string, any>[] = []
  const excluded_reasons = new Counter()
  const currencies = new Set<string>()
  for (const [src, row] of data) {
    let at: PyDateTime
    try {
      at = when(cell(row, AT))
    } catch (e: any) {
      if (e?.name === 'ValueError') continue
      throw e
    }
    const day = dateIso(at)
    if (!(first <= day && day <= last)) continue
    sheet_rows_n += 1
    const [amount, native, currency] = await priced(team, src, row, rates)
    if (pyTruthy(currency)) currencies.add(currency)
    if (amount === null) unpriced += 1
    else sheet_total = sheet_total.add(amount)
    const key = await key_of(cell(row, PHONE))
    const match = key ? pick(by_key, key, at) : null
    if (match) {
      if (amount === null) {
        lines.unpriced.orders += 1
        lines.unpriced.amount = lines.unpriced.amount.add(match.goods ?? D0())
      } else if (match.goods !== null && !match.goods.eq(amount)) {
        lines.price.orders += 1
        lines.price.amount = lines.price.amount.add(match.goods.sub(amount))
      }
      if (!match.ship.isZero()) {
        lines.shipping.orders += 1
        lines.shipping.amount = lines.shipping.amount.add(match.ship)
      }
      continue
    }
    const other = key ? pick(other_by_key, key, at) : null
    let why: string
    if (other) {
      why = other.state
      if (why === 'excluded') excluded_reasons.add(label(other.reason))
    } else if (nowUs - epochUs(at) < 30 * MINUTE_US) {
      why = 'recent'
    } else if (refused.some(([t, c]) => Math.abs(epochUs(t) - epochUs(at)) <= NEAR && (!c || c === cell(row, ADS).toUpperCase()))) {
      why = 'rejected'
    } else {
      why = 'not_received'
    }
    const line = lines[['not_received', 'rejected', 'recent'].includes(why) ? 'sheet_only' : why]
    line.orders += 1
    line.amount = line.amount.sub(amount !== null && !amount.isZero() ? amount : D0())
    if (sheet_only.length < LIST_LIMIT * 5) {
      const note = other && why === 'excluded' ? label(other.reason) : ''
      sheet_only.push({
        at: isoformat(at), phone: mask(cell(row, PHONE)), code: cell(row, ADS).toUpperCase(),
        product: Array.from(cell(row, PRODUCT)).slice(0, 80).join(''), option: Array.from(cell(row, OPTION)).slice(0, 120).join(''),
        amount: native !== null ? money(native) : null, currency,
        why, why_text: WHY[why], note,
      })
    }
  }
  const crm_only: Record<string, any>[] = []
  for (const o of counted) {
    if (o.used) continue
    const value = (o.goods ?? D0()).add(o.ship)
    lines.crm_only.orders += 1
    lines.crm_only.amount = lines.crm_only.amount.add(value)
    if (crm_only.length < LIST_LIMIT) {
      crm_only.push({
        at: o.at ? isoformat(o.at) : null, phone: o.phone, page: o.page,
        amount: o.native !== null ? money(o.native) : null, currency: o.currency,
      })
    }
  }
  let crm_total = counted.reduce((s, o) => s.add((o.goods ?? D0()).add(o.ship)), D0())
  // ADR-0075 (user 04/12/2026: 0.9 everywhere): both sides' totals show 90%, like Báo cáo; single orders keep their price.
  crm_total = crm_total.mul(NINETY)
  sheet_total = sheet_total.mul(NINETY)
  for (const line of Object.values(lines)) line.amount = line.amount.mul(NINETY)
  const table: Record<string, any> = rates.rates
  const rate_text = [...currencies].sort(pyStrCmp).filter(c => pyTruthy(table[c])).map(c => `1 ${c} = ${pyStr(table[c])} ₫`).join(', ') || 'cùng tỷ giá CRM'
  const reasons: Record<string, any>[] = [{
    kind: 'rate', orders: 0, amount: '0', label: 'Tỷ giá',
    detail: `Không phải lý do: Sheet đơn hàng không có cột tiền, CRM tính giá từ lựa chọn trên form và quy đổi hai bên bằng cùng tỷ giá (${rate_text}).`,
  }]
  const labels: Record<string, [string, string]> = {
    sheet_only: ['{n} đơn Sheet có, CRM không có', 'xem danh sách bên dưới'],
    pending: ['{n} đơn CRM có nhưng đang chờ kiểm tra', 'chưa cộng doanh số cho tới khi kiểm tra xong'],
    excluded: ['{n} đơn CRM đã loại', excluded_reasons.most_common(3).map(([k, v]) => `${k}: ${v}`).join(', ')],
    crm_only: ['{n} đơn CRM có, Sheet không có', 'xem danh sách bên dưới'],
    price: ['{n} đơn cùng đơn nhưng khác tiền', 'CRM giữ giá đã kiểm tra hoặc đã sửa, Sheet giữ giá trên form'],
    shipping: ['Phí ship của {n} đơn', 'CRM cộng phí ship vào doanh số, Sheet không có cột phí ship'],
    unpriced: ['{n} đơn Sheet không đọc được giá', 'lựa chọn trên form không có giá rõ ràng; tính theo tiền CRM'],
  }
  for (const [kind, [text, detail]] of Object.entries(labels)) {
    if (lines[kind].orders) {
      reasons.push({
        kind, orders: lines[kind].orders, amount: money(lines[kind].amount),
        label: text.replace('{n}', String(lines[kind].orders)), detail,
      })
    }
  }
  // sorted(..., reverse=True) is stable: equal keys keep their order.
  sheet_only.sort((a, b) => pyStrCmp(b.at, a.at))
  crm_only.sort((a, b) => pyStrCmp(b.at ?? '', a.at ?? ''))
  return {
    crm_total: money(crm_total), sheet_total: money(sheet_total), difference: money(crm_total.sub(sheet_total)),
    crm_orders: counted.length, sheet_orders: sheet_rows_n, unpriced_rows: unpriced, reasons,
    sheet_only: sheet_only.slice(0, LIST_LIMIT),
    sheet_only_count: ['sheet_only', 'pending', 'excluded'].reduce((s, k) => s + lines[k].orders, 0),
    crm_only, crm_only_count: lines.crm_only.orders,
  }
}

// ---------------- Sheet chi phí ----------------

export async function cost_tasks(ctx: any, team: string, first: string): Promise<Record<string, any>[]> {
  const { MESSAGES: GG_MESSAGES, sync_payload } = await import('./google_ads.js')
  const gg_text = (k: string): string | undefined => (has(GG_MESSAGES, k) ? (GG_MESSAGES as any)[k] : undefined)
  const tasks: Record<string, any>[] = []
  let fb: Record<string, any>
  try {
    const { detail } = await import('./campaign_source.js')
    fb = await detail(ctx, team)
  } catch {
    fb = { accounts: [], tokens: [] } // a Facebook part that fails never hides the other tasks
  }
  for (const t of (pyTruthy(fb.tokens) ? fb.tokens : []) as any[]) {
    if (t.status === 'token_error') {
      const n = pyTruthy(t.accounts) ? t.accounts : 0
      tasks.push({
        kind: 'token', level: 'bad', title: `${pyStr(t.label)} Facebook lỗi · ${pyStr(n)} tài khoản không đọc được chi phí`,
        steps: ['Lấy token mới (quyền ads_read) từ Business Manager.', `Dán vào ô ${pyStr(t.label)} ở tab CPQC.`,
          'CRM tự đọc lại chi phí các ngày bị thiếu.'],
        action: { label: 'Đổi token', target: 'cpqc' },
      })
    }
  }
  const accounts: any[] = pyTruthy(fb.accounts) ? fb.accounts : []
  const lost = accounts.filter(a => a.access === 'missing_permission')
  if (lost.length) {
    tasks.push({
      kind: 'fb_permission', level: 'bad', title: `${lost.length} tài khoản Facebook mất quyền đọc`,
      accounts: lost.slice(0, 20).map(a => ({ id: a.account_id, name: a.name, token: a.token ?? null })),
      detail: 'Token không còn thấy các tài khoản này. Cấp lại quyền trên Business Manager.',
      action: { label: 'Xem tài khoản', target: 'cpqc' },
    })
  }
  const off = accounts.filter(a => a.access === 'inactive')
  if (off.length) {
    tasks.push({
      kind: 'fb_inactive', level: 'warn', title: `${off.length} tài khoản Facebook bị khóa hoặc tạm dừng`,
      accounts: off.slice(0, 20).map(a => ({ id: a.account_id, name: a.name, status: a.account_status ?? null })),
      action: { label: 'Xem tài khoản', target: 'cpqc' },
    })
  }
  const db = currentDb()
  const gg = (await db.query<any>('SELECT * FROM crm_domain_googleadsconnection WHERE team_uuid = $1 ORDER BY uuid LIMIT 1', [team])).rows[0] ?? null
  if (gg) {
    const mccs = (await db.query<any>(
      `SELECT * FROM crm_domain_googleadsmcc WHERE connection_id = $1 AND removed_at IS NULL AND NOT (state = 'ok')`, [gg.uuid])).rows
    for (const m of mccs) {
      tasks.push({
        kind: 'mcc', level: 'bad', title: `MCC Google ${m.name || m.mcc_id} không đọc được`,
        detail: gg_text(m.state) || 'Cấp lại quyền đọc cho email service account trong MCC.',
        action: { label: 'Xem MCC', target: 'cpqc' },
      })
    }
    const sync = (await sync_payload(gg)) || {}
    if (pyTruthy(sync.last_error)) {
      tasks.push({
        kind: 'gg_sync', level: 'warn', title: 'Lần đọc chi phí Google gần nhất bị lỗi',
        detail: gg_text(sync.last_error) ?? sync.last_error,
        action: { label: 'Xem Google', target: 'cpqc' },
      })
    }
  }
  if (first === today().slice(0, 8) + '01') {
    let codes: any[]
    try {
      const { suggested } = await import('./google_ads_codes.js')
      codes = gg ? await suggested(ctx, team) : []
    } catch {
      codes = []
    }
    if (codes.length) {
      tasks.push({
        kind: 'unassigned_cost', level: 'warn', codes: codes.slice(0, 20).map(c => ({ code: c })),
        title: `${codes.length} mã trên tên chiến dịch Google chưa có người`,
        detail: 'Chi phí của các mã này đang ở "Chưa nhận diện". Điền Mã Ads trong hồ sơ ERP như ở Sheet đơn hàng.',
        action: { label: 'Mở hồ sơ ERP', target: 'erp_people' },
      })
    }
  }
  return tasks
}

/** Ad account IDs written anywhere in the cost Sheet: Facebook act_/15-17 digits, Google 123-456-7890. */
export function sheet_accounts(rows: unknown[] | null): [Set<string>, Set<string>] {
  const fb = new Set<string>(), gg = new Set<string>()
  for (const row of rows ?? []) {
    if (!Array.isArray(row)) continue
    for (const value of row) {
      const text = pyStrip(pyTruthy(value) ? pyStr(value) : '')
      let m = FB_ID.exec(text)
      if (m) {
        fb.add(m[1])
        continue
      }
      m = GG_ID.exec(text)
      if (m) gg.add(m[1] + m[2] + m[3])
    }
  }
  return [fb, gg]
}

export async function missing_accounts(team: string, rows: unknown[]): Promise<Record<string, any>[]> {
  const [fb, gg] = sheet_accounts(rows)
  const db = currentDb()
  const known_fb = new Map<string, any>()
  for (const a of (await db.query<any>(
    `SELECT a.* FROM crm_domain_campaignaccount a JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id WHERE c.team_uuid = $1`, [team])).rows) {
    known_fb.set(a.account_id.startsWith('act_') ? a.account_id.slice(4) : a.account_id, a)
  }
  const known_gg = new Map<string, any>()
  for (const a of (await db.query<any>(
    `SELECT a.* FROM crm_domain_googleadsaccount a JOIN crm_domain_googleadsconnection c ON c.uuid = a.connection_id WHERE c.team_uuid = $1`, [team])).rows) {
    known_gg.set(a.customer_id.replace(/-/g, ''), a)
  }
  const out: Record<string, any>[] = []
  for (const i of [...fb].sort(pyStrCmp)) {
    const a = known_fb.get(i)
    if (a === undefined) out.push({ id: 'act_' + i, platform: 'Facebook', why: 'not_added', why_text: 'Chưa thêm vào CRM' })
    else if (!a.available) out.push({ id: 'act_' + i, name: a.name, platform: 'Facebook', why: 'removed', why_text: 'CRM đã gỡ tài khoản này' })
  }
  for (const i of [...gg].sort(pyStrCmp)) {
    const a = known_gg.get(i)
    const label = `${i.slice(0, 3)}-${i.slice(3, 6)}-${i.slice(6)}`
    if (a === undefined) out.push({ id: label, platform: 'Google', why: 'not_seen', why_text: 'MCC của Team không thấy tài khoản này' })
    else if (!a.available) out.push({ id: label, name: a.name, platform: 'Google', why: 'removed', why_text: 'MCC không còn thấy tài khoản này' })
  }
  return out
}

// ---------------- whole answer ----------------

/** ([(Sheet, rows)] of the Sheets that could be read, or None when none could) and the read state shown. */
export async function sheet_state(sources: Source[]): Promise<[[Source, unknown[]][] | null, Record<string, any> | null]> {
  if (!sources.length) return [null, null]
  const groups: [Source, unknown[]][] = []
  let read_at: string | null = null, error = ''
  for (const src of sources) {
    const [rows, at, code] = await sheet_rows(src)
    if (code) {
      error = error || code
      continue
    }
    groups.push([src, rows!])
    read_at = read_at ? (pyStrCmp(at!, read_at) < 0 ? at : read_at) : at
  }
  return [groups.length ? groups : null, { read_at, error, error_text: error ? (ERRORS[error] ?? '') : '' }]
}

export function sources_payload(sources: Source[]): Record<string, any>[] {
  return sources.map(s => ({
    uuid: String(s.uuid), title: s.title,
    link: `https://docs.google.com/spreadsheets/d/${s.spreadsheet_id}/edit#gid=${s.gid}`,
  }))
}

export async function health(ctx: any, team: string, first: string, last: string): Promise<Record<string, any>> {
  const key = `sheet-health:v2:${team}:${first.slice(0, 7)}:${ctx?.role === undefined || ctx?.role === null ? 'None' : pyStr(ctx.role)}`
  const got = await cacheGet(key)
  if (got !== null) return got
  const order_sources = await sources_of(team, 'orders'), cost_sources = await sources_of(team, 'costs')
  const [order_groups, order_state] = await sheet_state(order_sources)
  const [cost_groups, cost_state] = await sheet_state(cost_sources)
  const orders = {
    sources: sources_payload(order_sources), sheet: order_state, tasks: await order_tasks(team, first, last),
    compare: order_groups ? await compare_orders(team, first, last, order_groups) : null,
  }
  const cost_rows = cost_groups ? cost_groups.flatMap(([, rows]) => rows) : null
  const costs = {
    sources: sources_payload(cost_sources), sheet: cost_state, tasks: await cost_tasks(ctx, team, first),
    missing_accounts: cost_rows !== null ? await missing_accounts(team, cost_rows) : null,
    // The cost Sheet's column layout is not known yet (no sample file): totals are not compared.
    compare: null, compare_note: 'Chưa so tổng CPQC: cần mẫu cột của Sheet chi phí (cột ngày, tài khoản, tiền, tỷ giá).',
  }
  const result = { team, month: first.slice(0, 7), orders, costs, built_at: pyIsoUtc(tzNow()) }
  await cacheSet(key, result, RESULT_SECONDS)
  return result
}

export const SheetHealthView = defineView({
  async get(ctx: Ctx) {
    const { require_connections } = await import('./webcake_manage.js')
    const { require_team } = await import('./webcake_teams.js')
    await require_connections(ctx.auth)
    const raw = ctx.query.team
    const team = pyTruthy(raw) ? String(raw) : ''
    await require_team(ctx.auth, team, true)
    const [first, last] = month_of(ctx.query.month ?? null)
    return respond(200, await health(ctx.auth, team, first, last), { 'Cache-Control': 'private, no-store' })
  },
})
