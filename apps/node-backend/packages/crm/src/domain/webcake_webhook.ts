// Port of crm_domain/webcake_webhook.py: authenticated Webcake form deliveries into the normal report ledger.
//
// The provider's page + display_id is the business identity. A delivery is durable before acknowledgement. No login
// credential or upstream API call is required.
//
// Rows are plain DB rows (SELECT *): timestamps are Postgres text, written back as they came; times this module sets
// are Dates. Modules Python imports inside a function are imported lazily here too (webcake_dynamic, webcake_test and
// webcake_reporting through `load`, so this file compiles before they are ported).
import { createHash, randomUUID } from 'node:crypto'
import { ApiError, atomic, currentDb, now, respond, validationError } from '@mrerp/core'
import { urlsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { NAMESPACE_URL, pyJsonDumps, uuid5 } from '../../../core/src/extra/crm-cpqc-py.js'
import { tsKey } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyEqual, pyIsoformat, pyLocalize, type PyDateTime } from '../../../core/src/extra/crm-sales-py.js'
import { PyDecimal, PyInvalidOperation } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { epochUs, parse_datetime } from '../../../core/src/extra/crm-sheet-b-pytime.js'
import { RE_S, RE_W_CHARS, isDict, pyCasefold, pyLen, pyStr, pyStrip, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { headerValue, pyTypeName, sortedJsonDigest } from '../../../core/src/extra/crm-webcake-b-py.js'
import { pyReprStr } from '../../../core/src/extra/crm-webcake-d-py.js'
import { CURRENCIES } from './combo_price_v1.js'
import { FOREIGN } from './currencies.js'
import { create, get_or_create, save } from './models.js'
import { lock, normalize_phone } from './webcake_blacklist.js'
import { customer_data, customer_issue } from './webcake_customer.js'
import { AUTO_EXCLUDED, blacklisted, gate, identity, later_duplicate, project } from './webcake_review.js'

/** Lazy import of a module that may not be ported yet (Python imports these inside the function). */
const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

const has = (o: unknown, k: string) => isDict(o) && Object.prototype.hasOwnProperty.call(o, k)
/** dict.get(key, default) */
const dget = (o: any, k: string, dflt: unknown = null): any => (has(o, k) ? o[k] : dflt)
/** dict[key]: KeyError when missing. */
function key(o: any, k: string): any {
  if (!has(o, k)) throw new Error(`KeyError: '${k}'`)
  return o[k]
}
const cut = (s: string, n: number) => [...s].slice(0, n).join('')
const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const usOf = (v: string | Date) => tsKey(v)

/** A DRF Request (or a stand-in): headers, data and the POS reader's pos_source marker. */
export interface WebhookRequest {
  headers?: Record<string, unknown> | null
  data?: any
  pos_source?: unknown
}

export function digest(value: unknown): string {
  return sortedJsonDigest(value)
}

export const UNFILLED = new RegExp(`^${RE_S}*\\{\\{${RE_S}*[${RE_W_CHARS}.]*${RE_S}*\\}\\}${RE_S}*$`, 'u')

/** Webcake "Trường tùy chỉnh JSON" (user 27/11/2026): a quoted {{x}} arrives as text. Give the values back the
 * types the field list sends, so a JSON-mode order reads exactly like the same order sent the old way. */
export function from_json_template(payload: Record<string, any>): Record<string, any> {
  for (const [k, value] of Object.entries(payload)) {
    if (typeof value !== 'string') continue
    if ((value === '' && (k === 'fields' || k === 'variations')) || UNFILLED.test(value)) {
      delete payload[k] // nothing filled in: same as the field list leaving it out
    } else if (k === 'fields' || k === 'variations') {
      let parsed: unknown
      try {
        parsed = JSON.parse(value)
      } catch {
        continue // left as text: validate_fields refuses it
      }
      if (typeof parsed === 'object' && parsed !== null) payload[k] = parsed
    } else if (k === 'is_draft' && ['true', 'false'].includes(pyStrip(value).toLowerCase())) {
      payload[k] = pyStrip(value).toLowerCase() === 'true'
    } else if (k === 'status' && /^-?[0-9]{1,6}$/.test(pyStrip(value))) {
      payload[k] = Number(pyStrip(value)) + 0 // int(value); "+ 0" turns -0 into 0
    }
  }
  return payload
}

export function binding_hash(c: Record<string, any>): string {
  const out: Record<string, unknown> = {}
  for (const k of ['organization_id', 'actor_uuid', 'team_uuid', 'report_binding', 'product']) out[k] = dget(c, k)
  return digest(out)
}

export async function page_configs(config: Record<string, any>): Promise<Record<string, any>[]> {
  if (dget(config, 'dynamic_webhook_connections') === true) {
    const { page_configs: dynamic_pages } = await load('webcake_dynamic')
    return dynamic_pages(config)
  }
  // Explicit server bindings only; never infer the owner from form fields.
  const root = key(config, 'report_webhook')
  const base: Record<string, any> = {}
  for (const [k, v] of Object.entries(root)) if (k !== 'additional_pages') base[k] = v
  return [base, ...((dget(root, 'additional_pages', []) as any[]).map(page => ({ ...base, ...page })))]
}

export async function for_page(config: Record<string, any>, page_id: unknown): Promise<Record<string, any> | null> {
  // Dynamic connections: read only this page (a full pass rebuilt all 1,328 pages twice per inbox row).
  let scoped = config
  if (dget(config, 'dynamic_webhook_connections') === true) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(pyStr(page_id))) return null // matches no stored page
    scoped = { ...config, _page_id: pyStr(page_id) }
  }
  const matches = (await page_configs(scoped)).filter(c => c.report_binding.page_id === pyStr(page_id))
  return matches.length === 1 ? matches[0] : null
}

export function same_field(k: string, left: unknown, right: unknown): boolean {
  const none = (v: unknown) => v === null || v === undefined
  if ((k === 'total_price' || k === 'shipping_fee') && !none(left) && !none(right)) {
    try {
      return typeof left !== 'boolean' && typeof right !== 'boolean' && PyDecimal.of(pyStr(left)).eq(PyDecimal.of(pyStr(right)))
    } catch (e) {
      if (e instanceof PyInvalidOperation) return false
      throw e
    }
  }
  return pyEqual(none(left) ? null : left, none(right) ? null : right)
}

/** True when two payloads differ only in the form's Ads code (fields.radio.ads). */
export function only_ads_differs(old: unknown, new_: unknown): boolean {
  const without = (payload: unknown) => {
    const raw = dget(pyTruthy(payload) ? payload : {}, 'fields')
    const fields: Record<string, any> = { ...(pyTruthy(raw) ? raw : {}) }
    const radio = dget(fields, 'radio')
    fields.radio = Object.fromEntries(Object.entries(pyTruthy(radio) ? radio : {}).filter(([k]) => k !== 'ads'))
    return fields
  }
  return pyEqual(without(old), without(new_))
}

/** str(ValidationError.detail.get('code', 'invalid_payload')) */
function detailCode(exc: ApiError): string {
  const detail: any = exc.data
  if (!isDict(detail)) throw new Error(`AttributeError: '${Array.isArray(detail) ? 'list' : 'str'}' object has no attribute 'get'`)
  if (!has(detail, 'code')) return 'invalid_payload'
  const value = detail.code
  const code = exc.code ?? 'invalid'
  const repr = (x: unknown) => `ErrorDetail(string=${pyReprStr(pyStr(x))}, code=${pyReprStr(code)})`
  return Array.isArray(value) ? '[' + value.map(repr).join(', ') + ']' : pyStr(value)
}

/** except rest_framework.exceptions.ValidationError */
const isValidationError = (e: unknown): e is ApiError => e instanceof ApiError && e.status === 400 && e.code !== 'parse_error'

export async function receive(request: WebhookRequest, config: Record<string, any>, data: unknown = null): Promise<unknown> {
  try {
    return await atomic(() => _receive(request, config, data))
  } catch (exc) {
    if (!isValidationError(exc)) throw exc
    const source = isDict(data) ? data : isDict(request.data) ? request.data : {}
    const field_types: Record<string, string> = {}
    for (const k of ['display_id', 'inserted_at', 'status', 'total_price', 'shipping_fee', 'location']) {
      if (has(source, k)) field_types[k] = pyTypeName(source[k])
    }
    const code = detailCode(exc)
    await create('Audit', {
      actor_uuid: key(key(config, 'report_webhook'), 'actor_uuid'), action: 'webcake_webhook.rejected', kind: 'webcake_webhook',
      object_uuid: randomUUID(), before: {}, after: { code, field_types },
    })
    throw exc
  }
}

const FIELDS = ['display_id', 'inserted_at', 'location', 'status', 'full_name', 'phone_number', 'total_price', 'shipping_fee', 'currency', 'is_draft']
const DYNAMIC_FIELDS = ['page_id', 'page_name', 'product', 'combo', 'variations', 'fields', 'source_platform']

async function _receive(request: WebhookRequest, config: Record<string, any>, data: unknown = null): Promise<unknown> {
  data = data === null || data === undefined ? request.data : data
  if (!isDict(data)) throw validationError({ code: 'invalid_body' })
  const dynamic = dget(config, 'dynamic_webhook_connections') === true
  const fields = new Set(dynamic ? [...FIELDS, ...DYNAMIC_FIELDS] : FIELDS)
  // A LadiPage order (converted by to_webcake) carries the address at top level; Webcake keeps it in `fields`.
  if (dynamic && dget(data, 'source_platform') === 'ladipage') fields.add('address')
  const payload = from_json_template(Object.fromEntries(Object.entries(data).filter(([k]) => fields.has(k))))
  if (dget(payload, 'status') === 'pos_canceled' && request.pos_source !== true) {
    delete payload.status // ADR-0134: only CRM's own POS reader says an order was canceled on POS
  }
  if (Object.entries(payload).some(([k, v]) => k !== 'variations' && k !== 'fields'
      && ((typeof v === 'object' && v !== null) || (typeof v === 'string' && pyLen(v) > 1500)))) {
    throw validationError({ code: 'invalid_field_type' })
  }
  if (has(payload, 'variations') && pyJsonDumps(payload.variations).length > 8000) throw validationError({ code: 'invalid_field_type' })
  if (has(payload, 'fields')) {
    const { validate_fields } = await import('./webcake_form_mapping.js')
    try {
      validate_fields(payload.fields)
    } catch (e: any) {
      if (e?.name === 'ValueError') throw validationError({ code: 'invalid_extended_fields' })
      throw e
    }
  }
  const raw_display = dget(payload, 'display_id')
  if (typeof raw_display === 'boolean' || !/^[0-9]{1,120}$/.test(pyStr(raw_display))) throw validationError({ code: 'invalid_order_id' })
  const display = BigInt(pyStr(raw_display)).toString()
  let c: Record<string, any>
  if (dynamic) {
    const { resolve } = await load('webcake_dynamic')
    const [resolved, held] = await resolve(config, payload)
    if (held !== null && held !== undefined) return held
    c = resolved
  } else {
    const location = urlsplit(pyStr(dget(payload, 'location', '')))
    const matches = (await page_configs(config)).filter(candidate => {
      if (!pyTruthy(dget(candidate, 'enabled')) || location.scheme !== 'https') return false
      const target = urlsplit(key(candidate, 'location'))
      return location.netloc === target.netloc && location.path.replace(/\/+$/, '') === target.path.replace(/\/+$/, '')
    })
    if (matches.length !== 1) throw validationError({ code: 'wrong_page' })
    c = matches[0]
  }
  payload.display_id = display
  let trace = headerValue(request.headers, 'X-Request-ID')
  if (!/^[a-zA-Z0-9-]{1,64}$/.test(trace)) trace = randomUUID().replace(/-/g, '')
  const at = now()
  const fingerprint = digest(payload)
  let ident = identity(c, payload)
  if (!pyTruthy(ident)) ident = { team_uuid: c.team_uuid, employee_uuid: c.report_binding.employee_uuid }
  return atomic(async () => {
    if (pyTruthy(ident.duplicate_group)) await lock('group:' + ident.duplicate_group)
    const page_id = c.report_binding.page_id
    await lock('identity:' + digest([c.organization_id, page_id, display]))
    const found: Record<string, any> | null = (await currentDb().query(
      `SELECT * FROM crm_domain_webcakewebhookinbox WHERE organization_id = $1 AND page_id = $2 AND display_id = $3
        ORDER BY uuid LIMIT 1 FOR UPDATE`, [c.organization_id, page_id, display])).rows[0] ?? null
    const duplicate = found !== null
    let row: Record<string, any>
    if (found === null) {
      const fresh: Record<string, any> = {
        organization_id: c.organization_id, page_id, display_id: display, payload, payload_hash: fingerprint,
        config_hash: binding_hash(c), next_attempt_at: at, ...ident,
      }
      const { platform_of } = await import('./ads_platform.js')
      fresh.platform = platform_of(dget(payload, 'location')) // ADR-0094
      const { enabled } = await import('./webcake_order_attribution.js')
      if (dynamic && enabled()) fresh.attribution = { version: 1 }
      if (pyTruthy(dget(c, 'form_mapping'))) {
        const { normalize } = await import('./webcake_form_mapping.js')
        // Persist classification before ACK so another pending receipt
        // can compare explicit product evidence before publication.
        fresh.normalized = normalize(payload, c.form_mapping)
      }
      fresh.last_received_at = at
      fresh.last_trace_id = trace
      row = await create('WebcakeWebhookInbox', fresh)
    } else {
      row = found
      await get_or_create('WebcakeDeliveryEvidence', { receipt_id: row.uuid, payload_hash: row.payload_hash }, { defaults: { payload: row.payload } })
      row.receive_count += 1
      // Processing status changes are not a second order. A contradictory
      // price, date or customer must never silently overwrite booked money.
      // `address` is not money, date or customer identity: orders received before it was kept must not conflict.
      const skip = new Set(['status', 'is_draft', 'location', 'page_id', 'page_name', 'address'])
      if (!pyTruthy(dget(c, 'dynamic_page'))) for (const k of ['product', 'combo', 'variations']) skip.add(k)
      const business = [...fields].filter(k => !skip.has(k))
      // A new transport mapping may add absent fields to a pending receipt.
      // Never replace an existing selection, customer, date or amount.
      const changes = business.filter(k => !same_field(k, dget(row.payload, k), dget(payload, k)))
      const blank = (v: unknown, k: string) => v === null || v === undefined || v === '' || v === k
      const enrichment = changes.every(k => ['fields', 'product', 'currency', 'combo'].includes(k)
        && blank(dget(row.payload, k), k) && !blank(dget(payload, k), k))
      // ADR-0111 (user 02/12/2026, "Sửa 2 lỗi đơn POS"): POS is where the order lives. A re-read that fills the
      // package in (first read had only the Ads code) or a sale that changed it (Buy 1 -> Buy 2) is the order,
      // not a conflict: while no money is counted and no reviewer decided, the newest POS version is used and
      // the order is checked again (an automatic exclusion of the older version too). Money already counted
      // still never changes silently. Only CRM's own POS reader sets pos_source; a webhook cannot.
      const pos_update = changes.length > 0 && request.pos_source === true && row.state !== 'accepted' && !pyTruthy(row.review_decision)
      // ADR-0130: a counted POS order read again whose only change is the Ads code the POS marketer now gives keeps
      // the person it was counted for (never a conflict, never moved silently); the stored version stays.
      const counted_code_only = request.pos_source === true && row.state === 'accepted'
        && changes.length === 1 && changes[0] === 'fields' && only_ads_differs(row.payload, payload)
      if (counted_code_only) {
        // keep the stored version
      } else if (changes.length && !enrichment && !pos_update) {
        row.reason = 'content_conflict'; row.next_attempt_at = null
      } else if (pos_update || (!['accepted', 'excluded'].includes(row.state) && !pyTruthy(row.review_decision))) {
        if (pos_update) {
          await create('Audit', {
            actor_uuid: c.actor_uuid, action: 'webcake_webhook.pos_updated', kind: 'webcake', object_uuid: row.uuid,
            before: { payload_hash: row.payload_hash, state: row.state, reason: row.reason },
            after: { payload_hash: fingerprint, fields: [...changes].sort() },
          })
          row.reason = 'received'
        } else if (enrichment && changes.length) {
          await create('Audit', {
            actor_uuid: c.actor_uuid, action: 'webcake_webhook.enriched', kind: 'webcake', object_uuid: row.uuid,
            before: { payload_hash: row.payload_hash }, after: { payload_hash: fingerprint, fields: changes },
          })
        }
        row.payload = payload; row.payload_hash = fingerprint
        Object.assign(row, ident)
        if (row.reason !== 'content_conflict') row.state = 'pending'
        row.next_attempt_at = row.reason !== 'content_conflict' ? at : null
      }
      row.last_received_at = at; row.last_trace_id = trace
      await save('WebcakeWebhookInbox', row)
    }
    await get_or_create('WebcakeDeliveryEvidence', { receipt_id: row.uuid, payload_hash: fingerprint }, { defaults: { payload } })
    if (dynamic) {
      const { record_delivery } = await import('./webcake_api_configurations.js')
      await record_delivery(config, row.page_id, at)
    }
    await create('Audit', {
      actor_uuid: c.actor_uuid, action: 'webcake_webhook.received', kind: 'webcake_webhook', object_uuid: row.uuid,
      before: {}, after: {
        duplicate, trace_id: trace, receive_count: row.receive_count, reason: row.reason,
        transport_mode: pyTruthy(dget(config, '_shared_ads_pilot')) ? 'shared_ads_pilot' : 'existing_connection',
      },
    })
    return respond(duplicate ? 200 : 202, {
      received: true, receipt_id: String(row.uuid), duplicate, state: row.state, reason: row.reason, trace_id: trace,
    })
  })
}

/** Python ValueError (and the urllib HTTPError 401/403 of ERP) means permission; anything else is an outage. */
function permissionKind(exc: any): 'permission_denied' | 'erp_unavailable' {
  const code = exc?.code
  if (exc?.name === 'ValueError' || exc instanceof SyntaxError || code === 401 || code === 403 || String(exc?.message ?? exc) === 'permission_denied') {
    return 'permission_denied'
  }
  // automation_context.ts raises plain Errors where Python raises ValueError (JSONDecodeError included) or HTTPError.
  const message = String(exc?.message ?? '')
  if (['Invalid automation origin', 'Context too large', 'Context scope mismatch', 'No automation actor'].includes(message)
      || /^HTTP Error 40[13]$/.test(message)) return 'permission_denied'
  return 'erp_unavailable'
}

const INBOX_ROW = 'SELECT * FROM crm_domain_webcakewebhookinbox WHERE uuid = $1'

async function inboxRow(pk: string, forUpdate = false): Promise<Record<string, any>> {
  const row = (await currentDb().query(INBOX_ROW + (forUpdate ? ' FOR UPDATE' : ''), [pk])).rows[0]
  if (!row) throw new Error('WebcakeWebhookInbox matching query does not exist.')
  return row
}

/** Django parse_datetime of d.get('inserted_at', ''): TypeError for a non-string. */
function parseInserted(value: unknown): PyDateTime | null {
  if (typeof value !== 'string') throw new TypeError('expected string or bytes-like object')
  return parse_datetime(value)
}

export async function process_one(pk: string, config: Record<string, any>): Promise<void> {
  const { authorize } = await import('./webcake_sync.js')
  const { publish_orders } = await load('webcake_reporting')
  const receipt = await inboxRow(pk)
  if (receipt.state === 'accepted' || receipt.state === 'excluded') return
  const page_id = receipt.page_id
  let c = await for_page(config, page_id)
  if (!c || !pyTruthy(dget(c, 'enabled')) || !pyTruthy(dget(c, 'publish_enabled'))) return
  if (!pyTruthy(receipt.attribution) && (dget(c.report_binding, 'employee_uuid') ?? null) === null) {
    await currentDb().query(
      `UPDATE crm_domain_webcakewebhookinbox SET reason = 'unassigned_employee', next_attempt_at = NULL
        WHERE uuid = $1 AND state = 'pending' AND employee_uuid IS NULL`, [pk])
    return
  }
  // Network permission check outside the database transaction.
  let ctx: any = null
  let permission_error: string | null = null
  try {
    ctx = await authorize(c)
    const cc = c
    if (!pyTruthy(receipt.attribution) && !((dget(ctx, 'employees', []) as any[]).some(e => e.uuid === cc.report_binding.employee_uuid
        && e.team_uuid === cc.team_uuid && (!pyTruthy(dget(cc, 'require_owner_eligible')) || dget(e, 'webcake_eligible') === true)))) {
      throw Object.assign(new Error('permission_denied'), { name: 'ValueError' })
    }
  } catch (exc) {
    permission_error = permissionKind(exc)
    ctx = null
  }
  let evidence: Record<string, any> | null = null
  let ads_error: string | null = null
  if (pyTruthy(receipt.attribution) && pyTruthy(ctx)) {
    const { evaluate } = await import('./webcake_order_attribution.js')
    evidence = await evaluate(receipt, c, ctx)
  }
  await atomic(async () => {
    const db = currentDb()
    const initial = await inboxRow(pk)
    let current_identity = identity(c!, initial.payload)
    const group = current_identity.duplicate_group || initial.duplicate_group
    // Serialize customer/day publication across pages; product evidence is
    // checked separately, so different products do not block one another.
    if (pyTruthy(current_identity.normalized_phone) && pyTruthy(current_identity.source_day)) {
      const customer_day = sha256(initial.organization_id + '|' + current_identity.normalized_phone + '|' + pyStr(current_identity.source_day))
      await lock('customer-day:' + customer_day)
    }
    if (pyTruthy(group)) await lock('group:' + group)
    const row = await inboxRow(pk, true)
    if (row.state === 'accepted' || row.reason === 'content_conflict' || !row.next_attempt_at || usOf(row.next_attempt_at) > usOf(now())) return
    row.attempts += 1; row.next_attempt_at = null
    row.processed_at = now()
    const saveRow = () => save('WebcakeWebhookInbox', row)
    const { config: current_config } = await load('webcake_test')
    if (binding_hash(c!) !== row.config_hash || !pyEqual(await for_page(await current_config(), row.page_id), c)) {
      row.reason = 'configuration_changed'; await saveRow(); return
    }
    if (permission_error) {
      row.reason = permission_error
      if (permission_error === 'erp_unavailable') row.next_attempt_at = retry_at(row.attempts)
      await saveRow(); return
    }
    let resolved: Record<string, any> | null = null
    if (pyTruthy(row.attribution)) {
      if (receipt.payload_hash !== row.payload_hash) {
        row.next_attempt_at = retry_at(row.attempts); await saveRow(); return
      }
      const { policy_for } = await import('./webcake_order_attribution.js')
      row.attribution = evidence
      resolved = await policy_for(row, c!, ctx, evidence!)
      // ADR-0085: an unidentified order still goes through the drop rules (phone,
      // product, blacklist, repeat) before it waits for a reviewer to choose the employee.
      ads_error = resolved ? null : dget(evidence, 'error')
      if (resolved) {
        c = resolved
        current_identity = identity(c, row.payload)
      }
    }
    const cfg = c!
    if (!pyTruthy(dget(cfg, 'verified_form_submitted'))) {
      row.reason = 'form_contract_unverified'; await saveRow(); return
    }
    if (pyStr(row.page_id) !== cfg.report_binding.page_id || row.organization_id !== cfg.organization_id) {
      row.reason = 'configuration_changed'; await saveRow(); return
    }
    const d = customer_data(row.payload)
    Object.assign(row, current_identity)
    if (dget(row.payload, 'status') === 'pos_canceled') {
      // ADR-0134 (user 04/12/2026): canceled on POS before it was counted: no revenue, nobody checks it.
      await auto_exclude(row, cfg, 'pos_canceled'); return
    }
    let normalized: Record<string, any> | null = null
    let mapping = dget(cfg, 'form_mapping')
    if (!pyTruthy(mapping) && pyTruthy(dget(cfg, 'dynamic_page')) && (FOREIGN as readonly unknown[]).includes(dget(d, 'currency'))) {
      // 25/11 (user: "Sửa cả 4"): a Team without a price file reads choices the generic way.
      // ADR-0108: any non-VND page currency (MYR, THB…), the same rule for every Team.
      const { default_policy } = await import('./webcake_team_mapping.js')
      mapping = default_policy(dget(cfg, 'team_uuid'), dget(d, 'currency'))
    }
    if (pyTruthy(mapping)) {
      const { normalize, selected_fields } = await import('./webcake_form_mapping.js')
      const previous = row.normalized
      normalized = normalize(d, mapping)
      if (pyTruthy(dget(mapping, 'default')) && pyTruthy(dget(normalized, 'reason'))) {
        // Generic reading was not sure: hold as "Team chưa có cấu hình giá" and retry; never drop.
        normalized.reason = 'team_mapping_unavailable'
      }
      const override = dget(previous, 'manual_override')
      if (pyTruthy(override) && dget(override, 'payload_hash') === row.payload_hash
          && dget(override, 'currency', 'VND') === key(normalized, 'currency')
          && dget(override, 'config_hash', '') === dget(normalized, 'config_hash', '')
          && (CURRENCIES as readonly unknown[]).includes(normalized.currency)) {
        Object.assign(normalized, { amount: key(override, 'amount'), shipping: key(override, 'shipping'), price_source: 'manual', manual_override: override })
        if (['team_mapping_unavailable', 'price_needs_confirmation'].includes(dget(normalized, 'reason'))) {
          // ADR-0108: the CEO/accountant's confirmed price releases an order the generic reading held.
          const chosen = pyTruthy(dget(normalized, 'combo')) ? normalized.combo
            : (selected_fields(d).find(([, v]) => String(v).includes('=')) ?? [null, ''])[1]
          const label = cut(pyStrip(pyStr(chosen).split('=')[0].replace(new RegExp(`${RE_S}+`, 'gu'), ' ')), 200)
          normalized.product = pyTruthy(dget(normalized, 'product')) ? normalized.product : label
          normalized.reason = pyTruthy(normalized.product) ? '' : 'missing_product_mapping'
        }
      }
      row.normalized = normalized
      row.product = cut(pyStr(pyTruthy(normalized.product) ? normalized.product : ''), 200) // 02/12/2026: varchar(200); normalized keeps the whole name
      if (!row.product) row.duplicate_group = ''
      else if (!row.duplicate_group && dget(normalized, 'price_source') === 'manual' && row.normalized_phone && row.source_day) {
        // ADR-0108: the product named by a confirmed price gets the same repeat key identity() would give it.
        row.duplicate_group = sha256(`${cfg.organization_id}|${row.normalized_phone}|${pyCasefold(pyStrip(pyStr(normalized.product)))}|${row.source_day}`)
      }
    }
    if (customer_phone_invalid(row.payload)) {
      await auto_exclude(row, cfg, 'invalid_phone_auto_excluded'); return
    }
    const issue = customer_issue(row.payload)
    if (issue) {
      row.reason = issue; await saveRow(); return
    }
    if (dget(d, 'is_draft') === true || pyStr(dget(d, 'status', '')).toLowerCase().includes('draft')) {
      row.state = 'excluded'; row.reason = 'draft_form'; await saveRow(); return
    }
    if (normalized && dget(normalized, 'reason') === 'book_selection_missing' && !pyTruthy(dget(normalized, 'selection_unread'))) {
      await auto_exclude(row, cfg, 'no_product_auto_excluded'); return
    }
    if (pyTruthy(ads_error)) {
      if (row.normalized_phone && await blacklisted(row)) {
        await auto_exclude(row, cfg, 'phone_blacklisted'); return
      }
      if (row.duplicate_group && await later_duplicate(row)) {
        await auto_exclude(row, cfg, 'duplicate_auto_excluded'); return
      }
      // ADR-0098 (user, 19/11): the employee left the form's Ads code empty, so nobody gets the
      // order, exactly as in the Sheet. An unknown code keeps retrying hourly (ERP may add it).
      if (evidence !== null && !pyTruthy(dget(evidence, 'radio_code')) && !pyTruthy(dget(evidence, 'radio'))) {
        await auto_exclude(row, cfg, 'ads_code_missing_excluded'); return
      }
      await hold_unidentified(row, ads_error!); return
    }
    const held_bare = normalized ? dget(normalized, 'reason') === 'currency_unverified' : pyTruthy(dget(cfg, 'dynamic_page'))
    if (held_bare && !pyStrip(pyStr(pyTruthy(dget(d, 'currency')) ? d.currency : '')) && await bare_repeat(row)) {
      // User 02/12/2026: the package-less repeat of a submission (no price, no currency) is not a second order.
      await auto_exclude(row, cfg, 'duplicate_auto_excluded'); return
    }
    if (normalized && ['unsupported_currency', 'currency_unverified', 'currency_conflict', 'team_mapping_unavailable'].includes(dget(normalized, 'reason'))) {
      row.reason = normalized.reason
      // 25/11: once the currency/price setup exists the order flows in by itself.
      row.next_attempt_at = row.reason === 'team_mapping_unavailable' ? retry_at(row.attempts) : slow_retry(row.attempts)
      await saveRow(); return
    }
    if (!normalized && pyTruthy(dget(cfg, 'dynamic_page')) && dget(d, 'currency') !== 'VND') {
      row.reason = !pyTruthy(dget(d, 'currency')) ? 'currency_unverified' : 'unsupported_currency'
      row.next_attempt_at = slow_retry(row.attempts)
      await saveRow(); return
    }
    let created: PyDateTime
    let amount: PyDecimal | null = null
    try {
      const parsed = parseInserted(dget(d, 'inserted_at', ''))
      if (parsed === null) throw new Error('ValueError')
      created = parsed.offset === null ? pyLocalize(parsed, key(cfg, 'source_timezone')) : parsed
      const price = dget(d, 'total_price')
      if (price !== null && price !== '') {
        if (normalized) {
          const { money } = await import('./webcake_form_mapping.js')
          amount = money(price)
          if (amount === null) normalized.warnings.push('invalid_structured_price')
        } else {
          amount = PyDecimal.of(pyStr(price))
          if (typeof price === 'boolean' || !amount.isFinite() || amount.lt(0) || amount.ge('1e16') || !amount.eq(amount.quantize('.01'))) throw new Error('ValueError')
        }
      }
      if (epochUs(created) > (now().getTime() + 5 * 60_000) * 1000) throw new Error('ValueError')
    } catch (e) {
      if (e instanceof ApiError) throw e
      row.reason = 'invalid_date_or_price'; await saveRow(); return
    }
    const old = (await db.query(
      `SELECT * FROM crm_domain_webcakesourceorder WHERE organization_id = $1 AND display_id = $2 AND details -> 'page_id' = to_jsonb($3::text)
        ORDER BY id`, [cfg.organization_id, row.display_id, pyStr(row.page_id)])).rows
    if (old.length > 1) {
      row.reason = 'ambiguous_order_identity'; await saveRow(); return
    }
    let source: Record<string, any> | null = old[0] ?? null
    // Previously accepted orders keep their result when the policy is enabled.
    const booked = source ? (await db.query(
      `SELECT o.*, b.employee_uuid::text AS binding_employee_uuid FROM crm_domain_webcakereportorder o
         JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id
        WHERE o.source_id = $1 AND o.state = 'accepted' ORDER BY o.id LIMIT 1`, [source.id])).rows[0] ?? null : null
    if (booked && pyTruthy(row.attribution)) {
      // The source may have arrived by history before this webhook.
      row.state = 'accepted'; row.reason = booked.reason; row.employee_uuid = booked.binding_employee_uuid
      row.review_version += 1; await saveRow(); return
    }
    if (pyTruthy(row.attribution) && !booked) {
      // ADR-0085: a repeat is dropped whoever ran the ad; a blacklisted phone is never kept waiting.
      if (row.duplicate_group && await later_duplicate(row)) {
        await auto_exclude(row, cfg, 'duplicate_auto_excluded'); return
      }
      if (!resolved) {
        if (await blacklisted(row)) {
          await auto_exclude(row, cfg, 'phone_blacklisted'); return
        }
        row.reason = 'ads_mismatch'
        row.review_version += 1; await saveRow(); return
      }
    }
    if (!booked && !(await gate(row))) {
      row.review_version += 1; row.processed_at = now(); await saveRow()
      await create('Audit', {
        actor_uuid: cfg.actor_uuid, action: 'webcake_webhook.decision', kind: 'webcake', object_uuid: row.uuid,
        before: {}, after: { state: row.state, reason: row.reason, blacklist_version: row.blacklist_version ?? null },
      })
      if (row.state === 'excluded' && has(AUTO_EXCLUDED, row.reason)) await review_note(row, cfg)
      return
    }
    const amountDiffers = (stored: unknown) => (stored === null || stored === undefined || amount === null)
      ? (stored === null || stored === undefined) !== (amount === null)
      : !PyDecimal.of(String(stored)).eq(amount)
    if (source && (usOf(source.source_created_at) !== BigInt(epochUs(created)) || amountDiffers(source.amount))) {
      row.reason = 'content_conflict'; await saveRow(); return
    }
    let details: Record<string, any>
    if (source) {
      const text = (v: unknown) => pyStrip(pyStr(pyTruthy(v) ? v : ''))
      if (['full_name', 'phone_number'].some(k => text(dget(source!.details, k)) !== text(dget(d, k)))) {
        row.reason = 'content_conflict'; await saveRow(); return
      }
      // Keep the original source representation: its existing fingerprint
      // and report row remain unchanged when the transport is switched.
      details = { ...source.details }
    } else {
      details = {}
      for (const k of ['full_name', 'phone_number', 'inserted_at', 'status', 'shipping_fee', 'currency']) details[k] = dget(d, k)
      details.page_id = pyStr(row.page_id)
      if (pyTruthy(dget(row.payload, 'source_platform'))) {
        details.source_platform = cut(pyStr(row.payload.source_platform), 20) // ADR-0109: LadiPage
      }
      source = {
        organization_id: cfg.organization_id,
        source_id: uuid5(NAMESPACE_URL, `webcake-order:${cfg.organization_id}:${row.page_id}:${row.display_id}`),
        display_id: row.display_id, source_created_at: pyIsoformat(created), source_updated_at: pyIsoformat(created),
        amount: amount === null ? null : amount.toFixedPy(), currency: pyTruthy(dget(d, 'currency')) ? d.currency : '',
        page_name: '', platform: '',
      }
    }
    const src = source!
    // This is evidence from the verified Form Submitted configuration, not
    // an invented provider order/payment/delivery status.
    if (!pyTruthy(dget(row.attribution, 'history_run'))) details.verified_form_submission = true
    if (normalized) {
      details.normalized = normalized
      src.currency = normalized.currency
    }
    if (pyTruthy(dget(cfg, 'dynamic_page'))) {
      const fallback = key(cfg, 'location')
      details.location = has(d, 'location') ? d.location : fallback
    } else details.location = key(cfg, 'location')
    if (pyTruthy(dget(cfg, 'dynamic_page')) && pyTruthy(dget(d, 'page_name'))) src.page_name = cut(pyStr(d.page_name), 200)
    if (dget(d, 'shipping_fee') !== null) details.shipping_fee = d.shipping_fee
    if (!pyTruthy(src.platform)) {
      const { platform_of } = await import('./ads_platform.js')
      src.platform = row.platform || platform_of(dget(d, 'location')) // ADR-0094
    }
    src.details = details; src.last_seen_at = now()
    if (src.id === undefined) source = await create('WebcakeSourceOrder', src)
    else await save('WebcakeSourceOrder', src)
    let history_run: Record<string, any> | null = null
    if (pyTruthy(dget(row.attribution, 'history_run'))) {
      history_run = (await db.query(
        'SELECT * FROM crm_domain_webcakehistoryrun WHERE uuid = $1 AND organization_id = $2 AND team_uuid = $3 ORDER BY uuid LIMIT 1',
        [row.attribution.history_run, cfg.organization_id, cfg.team_uuid])).rows[0] ?? null
    }
    await publish_orders(cfg, ctx, { source_ids: [source!.source_id], history_run })
    const report = (await db.query('SELECT * FROM crm_domain_webcakereportorder WHERE source_id = $1 ORDER BY id LIMIT 1', [source!.id])).rows[0] ?? null
    if (report) await project(report, ctx, row.product, key(cfg, 'location'))
    row.state = report ? report.state : 'pending'
    row.reason = report ? report.reason : 'outside_binding_window'
    if (report && (report.amount === null || report.amount === undefined)) row.reason = 'price_needs_confirmation'
    row.review_version += 1; row.processed_at = now(); await saveRow()
    await create('Audit', {
      actor_uuid: cfg.actor_uuid, action: 'webcake_webhook.processed', kind: 'webcake_webhook', object_uuid: row.uuid,
      before: {}, after: { state: row.state, reason: row.reason, source_id: String(source!.source_id), trace_id: row.last_trace_id },
    })
  })
}

/** Missing or malformed customer phone (format, too few or too many digits), or an obvious fake.
 *
 * ADR-0098 (19/11): a number whose last nine digits are one repeated digit (999999999) or a plain
 * run (123456789) is a test/fake entry; the Sheet never counts it either. */
export function customer_phone_invalid(payload: Record<string, any>): boolean {
  let number: string
  try {
    number = normalize_phone(customer_data(payload).phone_number)
  } catch (e: any) {
    if (e?.name === 'ValueError') return true
    throw e
  }
  const tail = [...number].slice(-9)
  return new Set(tail).size === 1 || ['123456789', '987654321'].includes(tail.join(''))
}

export async function hold_unidentified(row: Record<string, any>, error: string): Promise<void> {
  // Ads lookups that keep failing (no account access, unknown owner) re-query Meta at
  // most hourly; a reviewer can choose the employee or retry at once from review.
  row.reason = error; row.next_attempt_at = retry_at(row.attempts, 3600); await save('WebcakeWebhookInbox', row)
}

/** History entry of an automatic drop, shown with reviewer decisions (ADR-0085). */
export async function review_note(row: Record<string, any>, c: Record<string, any>): Promise<void> {
  await create('Audit', {
    actor_uuid: c.actor_uuid, action: 'webcake.review', kind: 'webcake', object_uuid: row.uuid,
    before: {}, after: { decision: 'auto_exclude', reason_code: row.reason, auto: true, version: row.review_version },
    reason: key(AUTO_EXCLUDED, row.reason),
  })
}

/** User 02/12/2026 ("Loại trùng, giữ 7 đơn"): LadiPage sometimes sends one submission twice, once with the package
 * (price and currency) and once with only the Ads code. A receipt with no currency is that bare repeat when the same
 * phone sent a receipt with a currency on the same page within minutes; a bare order alone still waits for review.
 * Minutes count on the customer's submission time (inserted_at), never on CRM's receipt time (a backfill receives
 * orders of different days in the same minute). */
export async function bare_repeat(row: Record<string, any>, minutes = 10): Promise<boolean> {
  const submitted = (payload: unknown): number | null => {
    const raw = dget(pyTruthy(payload) ? payload : {}, 'inserted_at')
    const when = parse_datetime(pyStr(pyTruthy(raw) ? raw : ''))
    if (when === null) return null
    return epochUs(when.offset === null ? { ...when, offset: 0 } : when)
  }
  const mine = submitted(row.payload)
  if (!row.normalized_phone || mine === null) return false
  const team = row.team_uuid ?? null
  const near = (await currentDb().query<{ payload: any }>(
    `SELECT payload FROM crm_domain_webcakewebhookinbox
      WHERE ${team === null ? 'team_uuid IS NULL' : 'team_uuid = $4'} AND page_id = $1 AND normalized_phone = $2 AND NOT uuid = $3
      LIMIT 50`, team === null ? [row.page_id, row.normalized_phone, row.uuid] : [row.page_id, row.normalized_phone, row.uuid, team])).rows
  for (const { payload } of near) {
    const other = isDict(payload) && pyStrip(pyStr(pyTruthy(dget(payload, 'currency')) ? payload.currency : '')) ? submitted(payload) : null
    if (other !== null && Math.abs(other - mine) <= minutes * 60 * 1_000_000) return true
  }
  return false
}

/** ADR-0085: not recorded and no revenue; the receipt and its evidence stay for audit. */
export async function auto_exclude(row: Record<string, any>, c: Record<string, any>, reason: string): Promise<void> {
  row.state = 'excluded'; row.reason = reason; row.next_attempt_at = null
  row.review_version += 1; row.processed_at = now(); await save('WebcakeWebhookInbox', row)
  await create('Audit', {
    actor_uuid: c.actor_uuid, action: 'webcake_webhook.decision', kind: 'webcake', object_uuid: row.uuid,
    before: {}, after: { state: row.state, reason: row.reason, auto: true, blacklist_version: row.blacklist_version ?? null },
  })
  await review_note(row, c)
}

export function slow_retry(attempts: number): Date {
  // 25/11: setup the order waits for (price file, currency rate) may arrive days later. Hourly for two days,
  // then daily, so a THB/MYR order never spins forever.
  return new Date(now().getTime() + (attempts < 48 ? 1 : 24) * 3600_000)
}

export function retry_at(attempts: number, cap = 900): Date {
  // Temporary outages remain recoverable; cap both delay and exponent.
  // Permanent business/permission holds do not enter this retry path.
  return new Date(now().getTime() + Math.min(30 * 2 ** Math.min(Math.max(attempts - 1, 0), 7), cap) * 1000)
}

/** process_pending calls process_one through here, so a test can stand in for it (patch('...process_one')). */
export const _impl = { process_one }

export async function process_pending(config: Record<string, any>): Promise<number> {
  if (!pyTruthy(dget(config, 'report_webhook'))) return 0
  const configured = await page_configs(config)
  const pages = configured.filter(c => pyTruthy(dget(c, 'enabled')) && pyTruthy(dget(c, 'publish_enabled'))).map(c => c.report_binding.page_id)
  const policies = new Map<string, Record<string, any> | null>()
  for (const policy of configured) {
    const k = pyStr(policy.report_binding.page_id)
    policies.set(k, policies.has(k) ? null : policy)
  }
  const db = currentDb()
  // User 07/12/2026: orders of today and yesterday (Vietnam days) go first, so a month reload in the inbox
  // never holds back the live report; older receipts keep their arrival order.
  const recent = new Date(now().getTime() + 7 * 3600_000 - 86400_000).toISOString().slice(0, 10)
  let candidates: any[] = (await db.query(
    `SELECT * FROM crm_domain_webcakewebhookinbox WHERE page_id = ANY($1::uuid[]) AND state = 'pending' AND next_attempt_at <= $2
      ORDER BY (source_day >= $3::date) IS TRUE DESC, next_attempt_at, uuid LIMIT 200`, [pages, now(), recent])).rows
  const { prefetch_ads, cached_priority } = await import('./webcake_order_attribution.js')
  const { authorize } = await import('./webcake_sync.js')
  const allowed: any[] = []
  const contexts = new Map<string, boolean>()
  for (const row of candidates) {
    if (!pyTruthy(row.attribution)) continue
    const policy = policies.get(pyStr(row.page_id))
    if (!policy || !pyTruthy(dget(policy, 'enabled')) || !pyTruthy(dget(policy, 'publish_enabled'))) continue
    const k = JSON.stringify([dget(policy, 'actor_uuid'), dget(policy, 'team_uuid')])
    if (!contexts.has(k)) {
      try {
        await authorize(policy); contexts.set(k, true)
      } catch {
        contexts.set(k, false)
      }
    }
    if (contexts.get(k)) allowed.push(row)
  }
  const readCache = async () => {
    const out = new Map<string, any>()
    for (const x of (await db.query<{ key: string; evidence: any }>(
      'SELECT key, evidence FROM crm_domain_webcakeadsidentity WHERE expires_at > $1', [now()])).rows) out.set(x.key, x.evidence)
    return out
  }
  let cache = await readCache()
  // Drain verified receipts before waiting for another slow metadata batch.
  const ready = candidates.filter(row => !pyTruthy(row.attribution) || cached_priority(row, cache) === 0)
  if (ready.length) candidates = ready
  else {
    await prefetch_ads(allowed)
    cache = await readCache()
  }
  const priority = (row: any) => (pyTruthy(row.attribution) ? cached_priority(row, cache) : 0)
  candidates = [...candidates].sort((a, b) => priority(a) - priority(b))
  const selected: string[] = []
  let uncached = 0
  for (const row of candidates) {
    if (pyTruthy(row.attribution) && cached_priority(row, cache) === 2) {
      if (uncached) continue
      uncached += 1
    }
    selected.push(row.uuid)
    if (selected.length === 20) break
  }
  const ids = selected
  for (const pk of ids) {
    try {
      await _impl.process_one(pk, config)
    } catch {
      // process_one's transaction rolled back. Isolate this receipt so
      // another employee's delivery can still progress. Never log payload.
      await atomic(async () => {
        const row = await inboxRow(pk, true)
        if (row.state === 'pending' && row.next_attempt_at && usOf(row.next_attempt_at) <= usOf(now())) {
          row.attempts += 1
          row.reason = 'processing_retry'
          row.next_attempt_at = retry_at(row.attempts)
          await save('WebcakeWebhookInbox', row, { update_fields: ['attempts', 'reason', 'next_attempt_at'] })
        }
      })
    }
  }
  return ids.length
}
