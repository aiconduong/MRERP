// crm_domain/services.py: XLSX import preview/commit, COD confirmation and order reconciliation.
// Records are plain rows (Postgres text for numeric/date/timestamp). Money is PyDecimal (Python Decimal semantics).
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type ApiError, apiError, atomic, currentDb, now, permissionDenied, validationError } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { createAudit, drfJsonDateTime, pyStrUtc } from '../../../core/src/extra/crm-facebook-helpers.js'
import { crmMediaRoot, pyDetailStr, pyEqual, pyHead, pyStrip } from '../../../core/src/extra/crm-sales-py.js'
import { type ModelName, create, save } from './models.js'
import { allowed_batch, require_write, scope } from './policy.js'

export const MODELS: Record<string, ModelName> = { orders: 'Order', costs: 'AdCost', settlements: 'Settlement', performance: 'PerformanceSummary' }
const TABLE: Record<string, string> = {
  Order: 'crm_domain_order', AdCost: 'crm_domain_adcost', Settlement: 'crm_domain_settlement', PerformanceSummary: 'crm_domain_performancesummary',
}

/** class Conflict(APIException): 409 */
export const Conflict = (detail = 'Dữ liệu đã thay đổi. Xem trước lại trước khi xác nhận.') => apiError(409, detail, 'error')
export const isConflict = (e: unknown) => (e as ApiError)?.status === 409

const RECORD = ['code', 'team_uuid', 'team_name', 'employee_uuid', 'employee_name', 'date']
/** Model fields in Django order (name, attname) except uuid/version/updated_at. */
const FIELDS: Record<string, [string, string][]> = {
  Order: [...RECORD, 'source', 'customer_name', 'customer_phone', 'customer_address', 'processing', 'delivery', 'payment', 'waybill', 'carrier', 'cod_due', 'value'].map(f => [f, f]),
  AdCost: [...RECORD, 'platform', 'account', 'amount', 'note'].map(f => [f, f]),
  Settlement: [...['code', 'period', 'carrier', 'waybill', 'date', 'collected', 'shipping_fee', 'storage_fee', 'return_fee', 'other_fee', 'received'].map(f => [f, f] as [string, string]),
    ['order', 'order_id'], ['confirmed_at', 'confirmed_at'], ['confirmed_by', 'confirmed_by']],
  PerformanceSummary: [...[...RECORD, 'employee_code', 'personal_sales', 'clearance_target', 'clearance_sales', 'clearance_profit', 'clearance_cost', 'confirmed_at', 'confirmed_by', 'confirmed_name'].map(f => [f, f] as [string, string]),
    ['source_batch', 'source_batch_id']],
}
const TIMESTAMPS = new Set(['confirmed_at'])

/** Which CRM record model a row is (Python reads it from the instance's class). */
function modelOf(obj: Record<string, any>): ModelName {
  if ('customer_phone' in obj) return 'Order'
  if ('platform' in obj && 'account' in obj && 'amount' in obj) return 'AdCost'
  if ('period' in obj && 'collected' in obj) return 'Settlement'
  if ('clearance_target' in obj) return 'PerformanceSummary'
  throw new Error('snapshot: unknown record model')
}

function strValue(attname: string, value: unknown): unknown {
  if (value === null || value === undefined) return null
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (TIMESTAMPS.has(attname)) return pyStrUtc(value as any)
  if (value instanceof PyDecimal) return value.toString()
  return String(value)
}

/** snapshot(obj): {field name: str(value)} (+ the order's lines by code). */
export async function snapshot(obj: Record<string, any>, model: ModelName | null = null): Promise<Record<string, any>> {
  const m = model ?? modelOf(obj)
  const data: Record<string, any> = {}
  for (const [name, attname] of FIELDS[m as string] ?? []) data[name] = strValue(attname, obj[attname])
  if (m === 'Order') {
    const lines = (await currentDb().query<any>('SELECT code, product, quantity, unit_price FROM crm_domain_orderline WHERE order_id = $1 ORDER BY code', [obj.uuid])).rows
    data.lines = lines.map(x => ({ code: x.code, product: x.product, quantity: x.quantity !== null ? String(x.quantity) : null, unit_price: x.unit_price !== null ? String(x.unit_price) : null }))
  }
  return data
}

export function comparable(data: Record<string, any>, kind: string): Record<string, any> {
  const result = { ...data }
  if (kind === 'performance') for (const key of ['confirmed_at', 'confirmed_by', 'confirmed_name', 'source_batch']) delete result[key]
  if (kind === 'orders') result.lines = [...result.lines].sort((a: any, b: any) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
  if (kind === 'settlements') for (const key of ['order', 'confirmed_at', 'confirmed_by']) delete result[key]
  return result
}

/** Order.objects.filter(waybill=row['waybill'], carrier=row['carrier']).order_by('code') */
export async function candidates(row: { waybill: string; carrier: string }): Promise<any[]> {
  return (await currentDb().query('SELECT * FROM crm_domain_order WHERE waybill = $1 AND carrier = $2 ORDER BY code', [row.waybill, row.carrier])).rows
}

async function first(model: ModelName, code: string, { forUpdate = false } = {}): Promise<any | null> {
  const pk = model === 'Settlement' || model === 'Order' || model === 'AdCost' || model === 'PerformanceSummary' ? 'uuid' : 'id'
  return (await currentDb().query(`SELECT * FROM ${TABLE[model]} WHERE code = $1 ORDER BY ${pk} LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`, [code])).rows[0] ?? null
}

async function inScope(model: ModelName, pk: string, ctx: any): Promise<boolean> {
  return (await currentDb().query(`SELECT 1 FROM ${TABLE[model]} WHERE uuid = $1 AND ${scope(null, ctx)} LIMIT 1`, [pk])).rows.length > 0
}

async function hasConfirmedSettlement(order: string): Promise<boolean> {
  return (await currentDb().query('SELECT 1 FROM crm_domain_settlement WHERE order_id = $1 AND confirmed_at IS NOT NULL LIMIT 1', [order])).rows.length > 0
}

/** The upload as Django's UploadedFile exposes it (name, size, read()). */
export interface Upload { filename?: string; name?: string; data: Buffer; size?: number }
export const uploadName = (u: Upload) => u.name ?? u.filename ?? ''
export const uploadSize = (u: Upload) => u.size ?? u.data.length
/** Path(name).name */
export function pathName(name: string): string {
  const parts = name.split('/').filter(p => p !== '')
  const last = parts[parts.length - 1] ?? ''
  return last === '.' ? '' : last
}

/** Writes MEDIA_ROOT/sources/<hex>.xlsx; returns [key, absolute path]. */
export function storeSource(raw: Buffer): [string, string] {
  const key = `sources/${randomUUID().replace(/-/g, '')}.xlsx`
  const path = join(crmMediaRoot(), key)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, raw)
  return [key, path]
}

export async function preview(upload: Upload, kind: string, ctx: any): Promise<[any, any[]]> {
  require_write(ctx, kind)
  if (!(kind in MODELS)) throw validationError('Loại dữ liệu không hợp lệ.')
  if (uploadSize(upload) > 10 * 1024 * 1024) throw validationError('File vượt 10 MB.')
  const raw = upload.data
  const { parse } = await import('./workbooks.js')
  const [rows, errors] = await parse(raw, uploadName(upload), kind, ctx) as [any[], any[]]
  const baseline: Record<string, number> = {}, changes: any[] = []
  const model = MODELS[kind]
  for (const row of rows) {
    const old = await first(model, row.code)
    if (kind === 'orders' && old && (await currentDb().query('SELECT 1 FROM crm_domain_webcakereportorder WHERE order_id = $1 LIMIT 1', [old.uuid])).rows.length) {
      errors.push({ row: row.code, message: 'Đơn Webcake được quản lý từ webhook; không ghi đè bằng file.' })
      continue
    }
    if (old && kind !== 'settlements' && !await inScope(model, old.uuid, ctx)) {
      errors.push({ row: row.code, message: 'Mã bản ghi đã có ngoài phạm vi được phép.' })
      continue
    }
    baseline[row.code] = old ? old.version : 0
    const before = old ? await snapshot(old, model) : {}
    const unchanged = old !== null && pyEqual(comparable(before, kind), comparable(row, kind))
    if (kind === 'performance') {
      const { validate_target_change } = await import('./performance.js')
      try {
        await validate_target_change(old, row.clearance_target, row.date, ctx, 'preview', { preview: true })
      } catch (e: any) {
        if (e?.status === 400 || e?.status === 403) errors.push({ row: row.code, message: pyDetailStr(e) })
        else throw e
      }
    }
    changes.push({ code: row.code, action: unchanged ? 'unchanged' : old ? 'update' : 'create', before, after: row })
    if (old && kind === 'orders' && await hasConfirmedSettlement(old.uuid) && (old.waybill !== row.waybill || old.carrier !== row.carrier)) {
      errors.push({ row: row.code, message: 'Đơn đã có COD xác nhận; không được thay vận đơn/kho vận.' })
    }
  }
  const [key, path] = storeSource(raw)
  let batch: any
  try {
    batch = await create('ImportBatch', {
      kind, actor_uuid: ctx.employee_uuid, filename: pyHead(pathName(uploadName(upload)), 255), storage_key: key,
      sha256: createHash('sha256').update(raw).digest('hex'), rows, errors, baseline,
      team_uuids: [...new Set(rows.filter((r: any) => r.team_uuid).map((r: any) => r.team_uuid as string))].sort(),
      expires_at: new Date(now().getTime() + 90 * 86_400_000),
    })
  } catch (e) {
    try { unlinkSync(path) } catch { /* missing_ok */ }
    throw e
  }
  // The in-memory batch keeps rows/errors as built (dict order), like the Python object.
  return [{ ...batch, rows, errors, baseline }, changes]
}

const tsMs = (v: string | Date) => (v instanceof Date ? v.getTime() : Date.parse(String(v).replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')))

export async function batch_payload(batch: any, ctx: any): Promise<Record<string, any>> {
  allowed_batch(batch, ctx)
  const changes: any[] = []
  const model = MODELS[batch.kind]
  for (const row of batch.rows) {
    const old = await first(model, row.code)
    if (old && batch.kind !== 'settlements' && !await inScope(model, old.uuid, ctx)) throw permissionDenied('Dữ liệu đã chuyển ngoài phạm vi hiện tại.')
    const before = old ? await snapshot(old, model) : {}
    const action = old && pyEqual(comparable(before, batch.kind), comparable(row, batch.kind)) ? 'unchanged' : old ? 'update' : 'create'
    changes.push({ code: row.code, action, before, after: row })
  }
  return {
    uuid: String(batch.uuid), kind: batch.kind, filename: batch.filename, version: batch.version,
    created_at: drfJsonDateTime(batch.created_at), committed_at: drfJsonDateTime(batch.committed_at),
    errors: batch.errors, changes, result: batch.result,
    source_available: !batch.purged_at && tsMs(batch.expires_at) > now().getTime(),
  }
}

export function revalidate_refs(rows: any[], ctx: any): void {
  const teams = new Set((ctx.teams as any[]).map(t => t.uuid))
  const employees = new Map<string, any>((ctx.employees as any[]).map(e => [e.uuid, e]))
  for (const row of rows) {
    if (!teams.has(row.team_uuid)) throw permissionDenied('Team không còn nằm trong phạm vi được phép.')
    const employee = row.employee_uuid
    if (employee && (!employees.has(employee) || employees.get(employee).team_uuid !== row.team_uuid)) {
      throw Conflict('Nhân sự đã đổi Team hoặc employment. Xem trước lại.')
    }
  }
}

async function lockWrite(): Promise<void> {
  const r = await currentDb().query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
  if (!r.rows.length) throw new Error('WriteLock matching query does not exist.')
}

export async function commit(batch_id: string, version: number, ctx: any, reason = ''): Promise<any> {
  return atomic(async () => {
    const db = currentDb()
    await lockWrite()
    const batch = (await db.query('SELECT * FROM crm_domain_importbatch WHERE uuid = $1 FOR UPDATE', [batch_id])).rows[0]
    if (!batch) throw new Error('ImportBatch matching query does not exist.')
    allowed_batch(batch, ctx)
    if (batch.committed_at) return batch
    if (batch.version !== version) throw Conflict()
    if (batch.errors.length) throw validationError('File còn lỗi; sửa file và xem trước lại.')
    if (batch.kind !== 'settlements') revalidate_refs(batch.rows, ctx)
    const model = MODELS[batch.kind]
    const counts = { created: 0, updated: 0, unchanged: 0 }
    for (const row of batch.rows) {
      const old = await first(model, row.code, { forUpdate: true })
      if ((old ? old.version : 0) !== batch.baseline[row.code]) throw Conflict()
      if (old && batch.kind !== 'settlements' && !await inScope(model, old.uuid, ctx)) throw permissionDenied('Bản ghi ngoài phạm vi.')
      const before = old ? await snapshot(old, model) : {}
      if (old && pyEqual(comparable(before, batch.kind), comparable(row, batch.kind))) {
        if (batch.kind !== 'performance' || old.confirmed_at) { counts.unchanged += 1; continue }
      }
      if (batch.kind === 'performance') {
        const { validate_target_change } = await import('./performance.js')
        await validate_target_change(old, row.clearance_target, row.date, ctx, reason)
      }
      if (old && batch.kind === 'settlements' && old.confirmed_at && !pyStrip(reason)) throw validationError('Cần lý do sửa dòng COD đã xác nhận.')
      if (old && batch.kind === 'orders' && await hasConfirmedSettlement(old.uuid) && (old.waybill !== row.waybill || old.carrier !== row.carrier)) {
        throw Conflict('Vận đơn đã có COD xác nhận, không được thay đổi.')
      }
      const columns = new Set((FIELDS[model] ?? []).map(([, attname]) => attname))
      const values: Record<string, any> = {}
      for (const [k, v] of Object.entries(row)) if (k !== 'lines' && columns.has(k)) values[k] = v
      if (batch.kind === 'settlements') Object.assign(values, { order_id: null, confirmed_at: null, confirmed_by: null })
      if (batch.kind === 'performance') {
        values.confirmed_at = now()
        values.confirmed_by = ctx.employee_uuid
        values.confirmed_name = ctx.display_name || (ctx.employees as any[]).find(e => e.uuid === ctx.employee_uuid)?.name || 'Người xác nhận'
        values.source_batch_id = batch.uuid
      }
      values.version = old ? old.version + 1 : 1
      let pk: string
      if (old) {
        const obj = { ...old, ...values }
        await save(model, obj)
        pk = old.uuid
      } else {
        pk = (await create(model, values)).uuid
      }
      if (batch.kind === 'orders') {
        await db.query('DELETE FROM crm_domain_orderline WHERE order_id = $1', [pk])
        for (const line of row.lines) {
          await db.query('INSERT INTO crm_domain_orderline (code, product, quantity, unit_price, order_id) VALUES ($1, $2, $3, $4, $5)',
            [line.code, line.product, line.quantity, line.unit_price, pk])
        }
      }
      const fresh = (await db.query(`SELECT * FROM ${TABLE[model]} WHERE uuid = $1`, [pk])).rows[0]
      await createAudit({ actor_uuid: ctx.employee_uuid, action: old ? 'import.update' : 'import.create', kind: batch.kind, object_uuid: pk, before, after: await snapshot(fresh, model), reason: pyStrip(reason) })
      counts[old ? 'updated' : 'created'] += 1
    }
    return (await db.query('UPDATE crm_domain_importbatch SET committed_at = $1, version = version + 1, result = $2 WHERE uuid = $3 RETURNING *',
      [now(), JSON.stringify(counts), batch.uuid])).rows[0]
  })
}

export async function confirm(settlement: { uuid: string }, version: number, order_uuid: string, ctx: any, reason = ''): Promise<any> {
  return atomic(async () => {
    const db = currentDb()
    require_write(ctx, 'settlements')
    if (ctx.scope_version === 2 && !(await db.query(`SELECT 1 FROM crm_domain_order WHERE uuid = $1 AND ${scope(null, ctx)} LIMIT 1`, [order_uuid])).rows.length) {
      throw permissionDenied('Đơn ngoài phạm vi Team.')
    }
    await lockWrite()
    const item = (await db.query('SELECT * FROM crm_domain_settlement WHERE uuid = $1 FOR UPDATE', [settlement.uuid])).rows[0]
    if (!item) throw new Error('Settlement matching query does not exist.')
    if (item.confirmed_at && String(item.order_id) === String(order_uuid) && version === item.version) return item
    if (item.version !== version) throw Conflict()
    const matches = await candidates({ waybill: item.waybill, carrier: item.carrier })
    if (matches.length !== 1 || String(matches[0].uuid) !== String(order_uuid)) {
      throw validationError('Vận đơn chưa khớp duy nhất. Kiểm tra mã đơn/vận đơn ở nguồn trước.')
    }
    const before = await snapshot(item, 'Settlement')
    const saved = { ...item, order_id: String(order_uuid), confirmed_at: now(), confirmed_by: ctx.employee_uuid, version: item.version + 1 }
    await save('Settlement', saved)
    const after = await snapshot(saved, 'Settlement')
    await createAudit({ actor_uuid: ctx.employee_uuid, action: 'settlement.confirm', kind: 'settlements', object_uuid: item.uuid, before, after, reason })
    return (await db.query('SELECT * FROM crm_domain_settlement WHERE uuid = $1', [item.uuid])).rows[0]
  })
}

/** sum(values, Decimal(0)) when every value is known, else None. */
export function total_known(values: Iterable<PyDecimal | string | null>): PyDecimal | null {
  const list = [...values]
  if (!list.length || list.some(v => v === null || v === undefined)) return null
  let total = PyDecimal.of('0')
  for (const v of list) total = total.add(PyDecimal.of(v as any))
  return total
}

const FEES = ['shipping_fee', 'storage_fee', 'return_fee', 'other_fee'] as const // workbooks.FEES

export async function reconciliation(order: { uuid: string; cod_due: string | null }): Promise<Record<string, any>> {
  const rows = (await currentDb().query<any>('SELECT * FROM crm_domain_settlement WHERE order_id = $1 AND confirmed_at IS NOT NULL ORDER BY uuid', [order.uuid])).rows
  const collected = total_known(rows.map(x => x.collected))
  const received = total_known(rows.map(x => x.received))
  const fees = total_known(rows.map(x => total_known(FEES.map(k => x[k]))))
  const transfer_gap = collected !== null && fees !== null && received !== null ? collected.sub(fees).sub(received) : null
  const cod_due = order.cod_due !== null && order.cod_due !== undefined ? PyDecimal.of(String(order.cod_due)) : null
  const collection_gap = cod_due !== null && collected !== null ? cod_due.sub(collected) : null
  let status: string
  if (!rows.length) status = 'Chưa nhận tiền'
  else if (transfer_gap === null || collection_gap === null || !transfer_gap.isZero() || collection_gap.lt('0')) status = 'Cần kiểm tra'
  else if (collection_gap.isZero()) status = 'Đã nhận đủ'
  else status = 'Đã nhận một phần'
  return { status, cod_due, collected, fees, received, transfer_gap, collection_gap }
}
