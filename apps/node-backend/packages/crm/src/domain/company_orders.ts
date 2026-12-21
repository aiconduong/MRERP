// crm_domain/company_orders.py: company's headerless XLSX intake. Source rows are not orders until accepted.
import { by_person } from './people_teams.js'
import { createHash, randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { type Ctx, atomic, currentDb, defineView, notFound, now, respond, validationError } from '@mrerp/core'
import { createAudit, drfJsonDateTime, validZone } from '../../../core/src/extra/crm-facebook-helpers.js'
import { type XlValue, XlDateTime, load_workbook, pyStr, zipInfolist } from '../../../core/src/extra/erp-leave-a-xlsx.js'
import {
  isDict, pyAstimezone, pyCasefold, pyDateOf, pyDatetimeFromIso, pyEqual, pyHead, pyInt, pyIsoformat, pyJsonDumpsUnicode,
  pyLength, pyLocalize, pySplitJoin, pyStrip, pyTruthy,
} from '../../../core/src/extra/crm-sales-py.js'
import { source_references } from './campaign_identity.js'
import { extract } from './combo_price_v1.js'
import { visible } from './history_access.js'
import { allowed_batch, require_write, scope } from './policy.js'
import { review_filters } from './review_filters.js'
import { Conflict, type Upload, pathName, revalidate_refs, snapshot, storeSource, uploadName, uploadSize } from './services.js'

export const KIND = 'company_orders'
export const DUPLICATE_REASON = 'Tự loại: trùng SĐT + sản phẩm + ngày, chỉ nhận đơn đầu tiên'

/** str(value or '') for cell / JSON values. */
function strOrEmpty(value: unknown): string {
  if (!pyTruthy(value) || value === 0n) return ''
  return pyStr(value as XlValue)
}

export function normalized(value: unknown): string {
  return pySplitJoin(strOrEmpty(value))
}

export function digest(value: unknown): string {
  return createHash('sha256').update(pyJsonDumpsUnicode(value, { sort_keys: true }), 'utf8').digest('hex')
}

export function phone(value: unknown): string {
  return normalized(value).replace(/[\s()+.\-]/g, '')
}

export function duplicate_key(number: unknown, product: unknown, day: unknown): string {
  return digest([phone(number), pyCasefold(normalized(product)), String(day)])
}

const isDatetime = (v: unknown): v is XlDateTime => v instanceof XlDateTime

export async function parse(raw: Buffer, name: string, zone: unknown, mapping: unknown, ctx: any): Promise<any[]> {
  if (!name.toLowerCase().endsWith('.xlsx') || raw.length > 10 * 1024 * 1024) throw validationError('Chỉ nhận XLSX tối đa 10 MB.')
  if (!validZone(zone)) throw validationError('Múi giờ nguồn không hợp lệ.')
  if (!isDict(mapping) || Object.values(mapping).some(v => typeof v !== 'string')) throw validationError('Mapping nhân sự không hợp lệ.')
  const rows: [number, XlValue[]][] = []
  let unreadable = false
  try {
    const info = await zipInfolist(raw)
    if (info.reduce((n, i) => n + i.file_size, 0) > 50 * 1024 * 1024 || info.some(i => i.name.toLowerCase().includes('vbaproject'))) throw new Error()
    const book = await load_workbook(raw, { data_only: false })
    for (const [sheet_index, sheet] of book.worksheets.entries()) {
      let index = 0
      for (const cells of sheet.iter_rows()) {
        index += 1
        if (index > 5000 || cells.length > 100) throw validationError('Tối đa 5.000 dòng và 100 cột mỗi sheet.')
        if (cells.some(c => c.data_type === 'f')) throw validationError('File có công thức. Dán giá trị trước khi nhập.')
        if (!cells.some(c => c.value !== null)) continue
        if (sheet_index) throw validationError('File công ty chỉ nhận một sheet dữ liệu không có tiêu đề.')
        const values = cells.map(c => c.value)
        while (values.length && values[values.length - 1] === null) values.pop()
        rows.push([index, values])
      }
    }
    book.close()
  } catch (e: any) {
    if (e?.status === 400) throw e
    unreadable = true
  }
  if (unreadable) throw validationError('Không đọc được XLSX hợp lệ.')
  const aliases = new Map<string, Set<string>>()
  const people = by_person<any>(ctx.employees)
  const teams = new Map<string, any>((ctx.teams as any[]).map(t => [t.uuid, t]))
  for (const e of await source_references(ctx.employees)) {
    const key = normalized(e.code).toUpperCase()
    if (!aliases.has(key)) aliases.set(key, new Set())
    aliases.get(key)!.add(e.uuid)
  }
  const result: any[] = []
  for (const [index, cellValues] of rows) {
    const raw_values = cellValues.map(v => isDatetime(v) ? v.isoformat() : v !== null ? pyStr(v) : '')
    const values: XlValue[] = [...cellValues, ...new Array(Math.max(0, 20 - cellValues.length)).fill(null)]
    const row: Record<string, any> = { row_number: index, raw: raw_values, timezone: zone, fingerprint: digest(raw_values), errors: [], state: 'ready' }
    // Drafts must not require identity mapping or become Orders.
    if (pyCasefold(normalized(values[19])) === 'draft form') { row.state = 'excluded'; result.push(row); continue }
    const first = values[0]
    let stamp = isDatetime(first)
      ? { y: first.year, mo: first.month, d: first.day, h: first.hour, mi: first.minute, s: first.second, us: first.microsecond, offset: null }
      : pyDatetimeFromIso(first === null ? 'None' : pyStr(first))
    if (stamp) {
      stamp = stamp.offset === null ? pyLocalize(stamp, zone) : pyAstimezone(stamp, zone)
      row.placed_at = pyIsoformat(stamp)
      row.date = pyDateOf(stamp)
    } else {
      row.errors.push('Ngày/giờ ở cột A không hợp lệ.')
    }
    Object.assign(row, {
      customer_name: normalized(values[1]), customer_phone: phone(values[2]),
      customer_address: values.slice(3, 7).map(normalized).filter(Boolean).join(', '),
      package: normalized(values[8]), product: normalized(values[9]),
      source_code: normalized(values[10]).toUpperCase(), landing_url: normalized(values[12]),
    })
    row.pricing = extract(row.package)
    for (const [field, limit] of [['customer_name', 160], ['customer_phone', 40], ['customer_address', 500], ['product', 200], ['package', 2000], ['landing_url', 8000]] as const) {
      if (pyLength(row[field]) > limit) row.errors.push(`${field}: vượt giới hạn ${limit} ký tự.`)
    }
    if (!row.customer_phone || !/^\p{Nd}+$/u.test(row.customer_phone)) row.errors.push('Thiếu/sai điện thoại cột C; cần giữ mã quốc gia và số dạng text.')
    if (!row.product) row.errors.push('Thiếu sản phẩm cột J.')
    const candidates = aliases.get(row.source_code) ?? new Set<string>()
    const mapped = Object.prototype.hasOwnProperty.call(mapping, row.source_code) ? (mapping as any)[row.source_code] : null
    const eid = mapped || (candidates.size === 1 ? [...candidates][0] : null)
    const person = eid !== null ? people.get(eid) : undefined
    const team = person ? teams.get(person.team_uuid) : undefined
    if (!person || !team) {
      row.errors.push('Chọn nhân sự/Team cho mã nguồn.'); row.unmapped = true
    } else {
      Object.assign(row, { employee_uuid: eid, employee_name: person.name, team_uuid: team.uuid, team_name: team.name })
    }
    if (row.errors.length) row.state = 'error'
    else row.duplicate_key = duplicate_key(row.customer_phone, row.product, row.date)
    result.push(row)
  }
  if (!result.length) throw validationError('File không có dữ liệu.')
  return result
}

/** Phone + product keys of legacy CRM orders on these days (orders that did not come from a company file). */
async function legacyKeys(days: string[], where = 'TRUE'): Promise<{ order: any; keys: string[] }[]> {
  if (!days.length) return []
  const db = currentDb()
  const orders = (await db.query<any>(
    `SELECT o.* FROM crm_domain_order o WHERE o.date = ANY($1::date[])
       AND NOT EXISTS (SELECT 1 FROM crm_domain_companyordersource c WHERE c.order_id = o.uuid) AND ${where}`, [days])).rows
  if (!orders.length) return []
  const lines = (await db.query<any>('SELECT order_id, product FROM crm_domain_orderline WHERE order_id = ANY($1::uuid[]) ORDER BY id', [orders.map(o => o.uuid)])).rows
  return orders.map(order => ({ order, keys: lines.filter(l => l.order_id === order.uuid).map(l => duplicate_key(order.customer_phone, l.product, order.date)) }))
}

export async function classify(rows: any[], ctx: any): Promise<any[]> {
  const db = currentDb()
  rows = rows.map(r => ({ ...r }))
  const ready = rows.filter(r => !['error', 'excluded'].includes(r.state))
  const fingerprints = [...new Set(ready.map(r => r.fingerprint as string))]
  const existing = new Set((await db.query<{ fingerprint: string }>('SELECT fingerprint FROM crm_domain_companyordersource WHERE fingerprint = ANY($1::text[])', [fingerprints])).rows.map(r => r.fingerprint))
  const visibleFps = new Set((await db.query<{ fingerprint: string }>(
    `SELECT fingerprint FROM crm_domain_companyordersource WHERE fingerprint = ANY($1::text[]) AND ${scope(null, ctx)}`, [fingerprints])).rows.map(r => r.fingerprint))
  const keys = new Map<string, number>()
  for (const r of ready) keys.set(r.duplicate_key, (keys.get(r.duplicate_key) ?? 0) + 1)
  const previous_keys = new Set((await db.query<{ duplicate_key: string }>(
    `SELECT duplicate_key FROM crm_domain_companyordersource WHERE NOT (state = 'excluded') AND duplicate_key = ANY($1::text[])`, [[...keys.keys()]])).rows.map(r => r.duplicate_key))
  // Include legacy CRM orders; never reveal the matching customer's other Team.
  const days = [...new Set(ready.map(r => r.date as string))]
  for (const { keys: found } of await legacyKeys(days)) for (const k of found) previous_keys.add(k)
  // Same phone + product + day: only the first order counts (user decision 18/11/2026).
  // An order already in CRM is first; otherwise the earliest row of the file wins.
  const firstOf = new Map<string, string>()
  const sorted = [...ready].sort((a, b) => {
    const pa = a.placed_at || '', pb = b.placed_at || ''
    return pa < pb ? -1 : pa > pb ? 1 : a.row_number - b.row_number
  })
  for (const row of sorted) if (!firstOf.has(row.duplicate_key)) firstOf.set(row.duplicate_key, row.fingerprint)
  const seen = new Set<string>()
  for (const row of ready) {
    const fp = row.fingerprint
    if (existing.has(fp) && !visibleFps.has(fp)) {
      row.state = 'error'; row.errors = ['Dòng đã tồn tại ngoài phạm vi được phép.']
    } else if (existing.has(fp) || seen.has(fp)) {
      row.state = 'existing'
    } else if (previous_keys.has(row.duplicate_key) || ((keys.get(row.duplicate_key) ?? 0) > 1 && firstOf.get(row.duplicate_key) !== fp)) {
      row.state = 'excluded'; row.excluded_reason = DUPLICATE_REASON
    } else {
      row.state = 'ready'
    }
    seen.add(fp)
  }
  return rows
}

/** dict(Counter(states)) in first-seen order. */
function counter(values: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const v of values) out[v] = (out[v] ?? 0) + 1
  return out
}

export function company_payload(batch: any, ctx: any): Record<string, any> {
  allowed_batch(batch, ctx)
  return {
    uuid: String(batch.uuid), kind: KIND, filename: batch.filename, version: batch.version,
    rows: (batch.rows as any[]).map(r => ({ ...r, pricing: pyTruthy(r.pricing) ? r.pricing : extract(r.package ?? null) })), errors: batch.errors,
    counts: counter((batch.rows as any[]).map(r => r.state)),
    committed_at: drfJsonDateTime(batch.committed_at), result: batch.result,
  }
}

export async function preview_company(upload: Upload, zone: unknown, mapping: unknown, ctx: any): Promise<Record<string, any>> {
  require_write(ctx, 'orders')
  if (uploadSize(upload) > 10 * 1024 * 1024) throw validationError('File vượt 10 MB.')
  const raw = upload.data
  const rows = await classify(await parse(raw, uploadName(upload), zone, mapping, ctx), ctx)
  const [key, path] = storeSource(raw)
  const errors = rows.filter(r => r.errors.length).map(r => ({ row: r.row_number, message: r.errors.join('; ') }))
  const team_uuids = [...new Set(rows.filter(r => r.team_uuid).map(r => r.team_uuid as string))].sort()
  let batch: any
  try {
    batch = (await currentDb().query(
      `INSERT INTO crm_domain_importbatch (uuid, kind, actor_uuid, filename, storage_key, sha256, created_at, expires_at, purged_at, rows, errors, baseline, team_uuids, committed_at, version, result)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, $9, $10, '{}', $11, NULL, 1, '{}') RETURNING *`,
      [randomUUID(), KIND, ctx.employee_uuid, pyHead(pathName(uploadName(upload)), 255), key, createHash('sha256').update(raw).digest('hex'),
        now(), new Date(now().getTime() + 90 * 86_400_000), JSON.stringify(rows), JSON.stringify(errors), JSON.stringify(team_uuids)])).rows[0]
  } catch (e) {
    try { unlinkSync(path) } catch { /* missing_ok */ }
    throw e
  }
  // The in-memory batch keeps the rows as built (dict order), like the Python object.
  return company_payload({ ...batch, rows, errors, team_uuids }, ctx)
}

/** create_order(item, ctx): the accepted source row becomes an Order with one unknown-price line. */
export async function create_order(item: any, ctx: any): Promise<void> {
  const db = currentDb()
  const r = item.row
  const obj = (await db.query<any>(
    `INSERT INTO crm_domain_order (uuid, code, team_uuid, team_name, employee_uuid, employee_name, date, version, updated_at, source,
       customer_name, customer_phone, customer_address, processing, delivery, payment, waybill, carrier, cod_due, value)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, 'Webcake file', $9, $10, $11, 'Mới', 'Chưa có dữ liệu giao hàng', 'Chưa xác định', '', '', NULL, NULL) RETURNING *`,
    [randomUUID(), 'WC-' + String(item.uuid).replace(/-/g, '').slice(0, 20).toUpperCase(), item.team_uuid, r.team_name, item.employee_uuid, r.employee_name,
      String(item.date), now(), r.customer_name, r.customer_phone, r.customer_address])).rows[0]
  await db.query('INSERT INTO crm_domain_orderline (code, product, quantity, unit_price, order_id) VALUES ($1, $2, NULL, NULL, $3)', ['L1', r.product, obj.uuid])
  item.order_id = obj.uuid; item.state = 'accepted'
  await createAudit({ actor_uuid: ctx.employee_uuid, action: 'company_order.create', kind: 'orders', object_uuid: obj.uuid, after: await snapshot(obj, 'Order') })
}

async function lockWrite(): Promise<void> {
  const r = await currentDb().query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
  if (!r.rows.length) throw new Error('WriteLock matching query does not exist.')
}

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i

export async function commit_company(batch_id: string, version: unknown, ctx: any): Promise<Record<string, any>> {
  return atomic(async () => {
    const db = currentDb()
    require_write(ctx, 'orders')
    await lockWrite()
    const batch = UUID_RE.test(String(batch_id))
      ? (await db.query<any>('SELECT * FROM crm_domain_importbatch WHERE uuid = $1 AND kind = $2 FOR UPDATE', [String(batch_id), KIND])).rows[0]
      : undefined
    if (!batch) throw notFound()
    allowed_batch(batch, ctx)
    if (batch.committed_at) return company_payload(batch, ctx)
    if (!pyEqual(batch.version, version)) throw Conflict()
    if (batch.errors.length || Date.parse(String(batch.expires_at).replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')) <= now().getTime()) {
      throw validationError('File còn lỗi hoặc đã hết hạn; xem trước lại.')
    }
    revalidate_refs((batch.rows as any[]).filter(r => r.state !== 'excluded'), ctx)
    const current = await classify(batch.rows, ctx)
    if (!pyEqual(current.map(r => r.state), (batch.rows as any[]).map(r => r.state))) {
      throw Conflict('Có đơn mới trùng sau khi xem trước. Hãy xem trước lại file.')
    }
    const counts = { created: 0, pending: 0, excluded: 0, unchanged: 0, updated: 0 }
    for (const r of current) {
      const state = r.state
      if (state === 'excluded' || state === 'existing') { counts[state === 'excluded' ? 'excluded' : 'unchanged'] += 1; continue }
      const item: any = {
        uuid: randomUUID(), fingerprint: r.fingerprint, duplicate_key: r.duplicate_key, batch_id: batch.uuid, row_number: r.row_number,
        team_uuid: r.team_uuid, employee_uuid: r.employee_uuid, date: r.date, row: r,
        pricing: pyTruthy(r.pricing) ? r.pricing : extract(r.package ?? null), state: 'pending', order_id: null,
      }
      if (state === 'ready') { await create_order(item, ctx); counts.created += 1 } else counts.pending += 1
      await db.query(
        `INSERT INTO crm_domain_companyordersource (uuid, fingerprint, duplicate_key, row_number, team_uuid, employee_uuid, date, "row", state, version,
           resolved_by, resolved_at, reason, batch_id, order_id, pricing)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, NULL, NULL, '', $10, $11, $12)`,
        [item.uuid, item.fingerprint, item.duplicate_key, item.row_number, item.team_uuid, item.employee_uuid, item.date, JSON.stringify(item.row),
          item.state, item.batch_id, item.order_id, JSON.stringify(item.pricing)])
    }
    const committed = now()
    const saved = (await db.query<any>('UPDATE crm_domain_importbatch SET result = $1, committed_at = $2, version = version + 1 WHERE uuid = $3 RETURNING *',
      [JSON.stringify(counts), committed, batch.uuid])).rows[0]
    await createAudit({ actor_uuid: ctx.employee_uuid, action: 'company_order.import', kind: KIND, object_uuid: batch.uuid, after: counts })
    return company_payload({ ...saved, rows: batch.rows, result: counts, committed_at: committed }, ctx)
  })
}

async function reviewList(ctx: Ctx) {
  const auth = ctx.auth
  require_write(auth, 'orders')
  const base = `s.state = 'pending' AND ${scope(null, auth, { alias: 's' })} AND ${visible(null, auth, 's.date')}`
  const filters = await review_filters('CompanyOrderSource', ctx.query, { ctx: auth, alias: 's' })
  const where = `${base} AND ${filters}`
  const pageRaw = ctx.query.page === undefined ? 1 : pyInt(ctx.query.page)
  if (pageRaw === null || pageRaw < 1) throw validationError('Trang không hợp lệ.')
  const db = currentDb()
  const items = (await db.query<any>(`SELECT s.* FROM crm_domain_companyordersource s WHERE ${where} ORDER BY s.date DESC, s.uuid DESC OFFSET $1 LIMIT 50`, [(pageRaw - 1) * 50])).rows
  const results: any[] = []
  for (const x of items) {
    const matches: any[] = []
    const others = (await db.query<any>(
      `SELECT o.*, ord.code AS _order_code FROM crm_domain_companyordersource o LEFT JOIN crm_domain_order ord ON ord.uuid = o.order_id
       WHERE o.duplicate_key = $1 AND NOT (o.uuid = $2) AND NOT (o.state = 'excluded') AND ${scope(null, auth, { alias: 'o' })} AND ${visible(null, auth, 'o.date')}
       LIMIT 20`, [x.duplicate_key, x.uuid])).rows
    for (const other of others) {
      matches.push({
        uuid: String(other.uuid), code: other.order_id ? other._order_code : 'Chờ kiểm tra',
        placed_at: other.row?.placed_at ?? null, customer_name: other.row?.customer_name ?? null,
        package: other.row?.package ?? null, employee_name: other.row?.employee_name ?? null,
      })
    }
    for (const { order: old, keys } of await legacyKeys([x.date], scope(null, auth, { alias: 'o' }))) {
      if (keys.some(k => k === x.duplicate_key)) {
        matches.push({ code: old.code, placed_at: String(old.date), customer_name: old.customer_name, employee_name: old.employee_name })
        if (matches.length >= 20) break
      }
    }
    results.push({ uuid: String(x.uuid), version: x.version, pricing: x.pricing, duplicate_group: x.duplicate_key, row: x.row, matches })
  }
  const count = Number((await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM crm_domain_companyordersource s WHERE ${where}`)).rows[0].n)
  return respond(200, { count, results })
}

async function reviewDecide(ctx: Ctx) {
  const auth = ctx.auth
  return atomic(async () => {
    const db = currentDb()
    require_write(auth, 'orders')
    await lockWrite()
    const item = (await db.query<any>(`SELECT * FROM crm_domain_companyordersource WHERE uuid = $1 AND ${scope(null, auth)} FOR UPDATE`, [ctx.params.uuid])).rows[0]
    if (!item) throw notFound()
    const data = isDict(ctx.data) ? ctx.data : {}
    const action = data.action ?? null
    const reason = 'reason' in data ? data.reason : ''
    if (!['keep', 'exclude'].includes(action) || typeof reason !== 'string' || !(1 <= pyLength(pyStrip(reason)) && pyLength(pyStrip(reason)) <= 1000)) {
      throw validationError('Chọn giữ/loại và ghi lý do (tối đa 1.000 ký tự).')
    }
    if (!pyEqual(item.version, data.version ?? null) || item.state !== 'pending') throw Conflict()
    // Historical Team stays fixed; current Team scope still governs review.
    if (action === 'keep') await create_order(item, auth)
    else item.state = 'excluded'
    item.resolved_by = auth.employee_uuid; item.resolved_at = now(); item.reason = pyStrip(reason); item.version += 1
    await db.query('UPDATE crm_domain_companyordersource SET state = $1, order_id = $2, resolved_by = $3, resolved_at = $4, reason = $5, version = $6 WHERE uuid = $7',
      [item.state, item.order_id, item.resolved_by, item.resolved_at, item.reason, item.version, item.uuid])
    await createAudit({
      actor_uuid: auth.employee_uuid, action: 'company_order.' + action, kind: KIND, object_uuid: item.uuid,
      after: { state: item.state, order_uuid: item.order_id ? String(item.order_id) : null }, reason: item.reason,
    })
    return respond(200, { uuid: String(item.uuid), state: item.state, version: item.version })
  })
}

/** class CompanyReviewView(APIView): GET/HEAD/OPTIONS */
export const CompanyReviewView = defineView({ get: reviewList })
/** class CompanyReviewDetailView(CompanyReviewView): POST/OPTIONS */
export const CompanyReviewDetailView = defineView({ post: reviewDecide })
