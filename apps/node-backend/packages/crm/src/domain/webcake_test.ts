// crm_domain/webcake_test.py — Isolated, durable Webcake pilot inbox. Never writes business orders/reports.
//
// URLs (crm_domain/urls.py): webcake-test/receive/ -> WebcakeTestReceiveView, webcake-test/result/ ->
// WebcakeTestResultView, webcake-test/receipts/<uuid:uuid>/reprocess/ -> WebcakeTestReprocessView.
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { ApiError, type Ctx, Out, atomic, currentDb, defineView, notFound, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { urlsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { drfJsonDateTime } from '../../../core/src/extra/crm-facebook-helpers.js'
import { type PyDateTime, pyCasefold, pyLocalize } from '../../../core/src/extra/crm-sales-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { parse_datetime } from '../../../core/src/extra/crm-sheet-b-pytime.js'
import { isDict, pyDecodeUtf8, pyEnv, pyGet, pyLen, pyStrip, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { addUsTo, inZone, isoOf, localDateOf, whenUs } from '../../../core/src/extra/crm-webcake-c-time.js'
import { asBearer401, authenticationFailed, isAuthenticationFailed, pyIsDigit } from '../../../core/src/extra/crm-webcake-f-py.js'
import { pyFloatJson } from '../../../core/src/extra/manage-pyfloat.js'
import { crmErrorBody } from '../platform/identity.js'
import { automation_context } from './automation_context.js'
import { digest, phone } from './company_orders.js'
import * as ladipage from './ladipage.js'
import { WebcakeTestReceipt_defaults, create } from './models.js'

/** Modules imported inside Python functions (cycles or not ported yet) are loaded lazily, like Python does. */
const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

export const ZONE = 'Asia/Ho_Chi_Minh'
export const RULE_VERSION = 2
/** logging.getLogger('crm_domain.webcake_test'): INFO lines without customer data. */
export const logger = { info: (..._args: unknown[]) => {} }

const has = (o: Record<string, any>, k: string) => Object.prototype.hasOwnProperty.call(o, k)
const keyOf = (o: any, k: string) => {
  if (!isDict(o)) throw new TypeError('object is not subscriptable')
  if (!has(o, k)) throw new Error(`KeyError: '${k}'`)
  return o[k]
}

/** settings.WEBCAKE_TEST_CONFIG */
const config_path = () => pyEnv('WEBCAKE_TEST_CONFIG') ?? '/run/webcake-test/config.json'
/** settings.SECRET_KEY */
const secret_key = () => pyEnv('CRM_SECRET_KEY') ?? 'local-only-crm-development'

class Invalid extends Error {}

async function read_config(): Promise<Record<string, any>> {
  let c: any
  try {
    try {
      c = JSON.parse(pyDecodeUtf8(readFileSync(config_path())))
    } catch {
      throw new Invalid() // OSError / ValueError
    }
    if (!isDict(c)) throw new Invalid() // TypeError (list/str indices) or KeyError
    const raw = keyOf(c, 'amount')
    let amount: PyDecimal
    if (typeof raw === 'number' || typeof raw === 'string') {
      try { amount = PyDecimal.of(String(raw)) } catch { throw new Error('decimal.InvalidOperation') }
    } else {
      throw new Invalid() // Decimal(None/list/dict): TypeError
    }
    const token = pyGet(c, 'token', '')
    if (!pyTruthy(pyGet(c, 'enabled'))) throw new Invalid()
    if (typeof token !== 'string' && !Array.isArray(token) && !isDict(token)) throw new Invalid() // len(int): TypeError
    const length = typeof token === 'string' ? pyLen(token) : Array.isArray(token) ? token.length : Object.keys(token).length
    if (length < 40 || keyOf(c, 'currency') !== 'VND' || !amount.isFinite() || amount.le(0)) throw new Invalid()
    return c
  } catch (e) {
    if (e instanceof Invalid || (e instanceof Error && e.message.startsWith('KeyError')) || e instanceof TypeError) {
      throw authenticationFailed('Kết nối thử chưa bật.')
    }
    throw e
  }
}

/**
 * Indirection that lets tests patch crm_domain.webcake_test.config for every caller (this module, webcake_setup,
 * webcake_webhook), as unittest.mock.patch does in Python.
 */
export const _impl = { config: read_config }

export async function config(): Promise<Record<string, any>> {
  return _impl.config()
}

export async function audit(row: Record<string, any>, actor: unknown, action: string, before: Record<string, any> | null = null, after: Record<string, any> = {}): Promise<void> {
  await create('Audit', { actor_uuid: actor, action: 'webcake_test.' + action, kind: 'webcake_test',
    object_uuid: row.uuid, before: pyTruthy(before) ? before : {}, after })
}

const FIELDS = new Set(['display_id', 'inserted_at', 'location', 'status', 'full_name', 'phone_number'])

/** [source id, status, local date, phone hash, business hash, legacy payload digest] */
export function normalize(data: unknown, c: Record<string, any>, { check_window = true }: { check_window?: boolean } = {}): [string, string, string, string, string, string] {
  if (!isDict(data)) throw validationError({ code: 'invalid_body' })
  // Unused default/custom fields do not define order identity. Never trust prices/owners from clients.
  const d: Record<string, any> = {}
  for (const [k, v] of Object.entries(data)) if (FIELDS.has(k)) d[k] = v
  if (typeof d['display_id'] === 'number' && Number.isInteger(d['display_id']) && d['display_id'] >= 0) {
    d['display_id'] = String(d['display_id'])
  }
  if (Object.values(d).some(v => typeof v !== 'string' || pyLen(v) > 1500)) throw validationError({ code: 'invalid_field_type' })
  const sid = pyStrip(pyGet(d, 'display_id', ''))
  const number = phone(pyGet(d, 'phone_number'))
  if (!sid || pyLen(sid) > 120 || !pyIsDigit(number) || !(pyLen(number) >= 6 && pyLen(number) <= 20) || !pyStrip(pyGet(d, 'full_name', ''))) {
    throw validationError({ code: 'required_fields' })
  }
  const status = pyStrip(pyGet(d, 'status', ''))
  if (pyLen(status) > 120) throw validationError({ code: 'invalid_status' })
  const loc = urlsplit(pyGet(d, 'location', ''))
  const expected = urlsplit(c['location'])
  const rstrip = (s: string) => s.replace(/\/+$/, '')
  if (loc.scheme !== 'https' || loc.netloc !== expected.netloc || rstrip(loc.path) !== rstrip(expected.path)) {
    throw validationError({ code: 'wrong_page' })
  }
  let placed: PyDateTime | null
  try {
    placed = parse_datetime(pyGet(d, 'inserted_at', ''))
  } catch {
    placed = null
  }
  if (placed === null) throw validationError({ code: 'invalid_date' })
  if (placed.offset === null) placed = pyLocalize(placed, ZONE)
  if (check_window) {
    const current = now().getTime() * 1000
    if (whenUs(placed) > current + 5 * 60_000_000 || whenUs(placed) < current - 7 * 86_400_000_000) {
      throw validationError({ code: 'date_outside_pilot' })
    }
  }
  // Webhook credential rotation must not change order identity / duplicate detection.
  const identity_key = createHash('sha256').update('webcake-test-identity:' + secret_key(), 'utf8').digest()
  const number_hash = createHmac('sha256', identity_key).update(number, 'utf8').digest('hex')
  const business_hash = digest({ id: sid, placed: isoOf(inZone(placed, 'UTC')), phone: number_hash,
    name: pyStrip(d['full_name']), page: c['page_id'] })
  // Retain the previous algorithm only to recover pre-migration receipts from an exact retry.
  const legacy: Record<string, any> = {}
  for (const [k, v] of Object.entries(data)) if (k !== 'email') legacy[k] = v
  legacy['display_id'] = d['display_id']
  return [sid, status, localDateOf(placed, ZONE), number_hash, business_hash, digest(legacy)]
}

export function form_evidence(c: Record<string, any>, status: string): Record<string, any> {
  // This server-side declaration must come from inspected Webcake configuration/payload evidence.
  const contract = pyGet(c, 'verified_form_contract', {})
  const accepted = pyGet(contract, 'accepted_statuses', [])
  return { completed: pyGet(contract, 'event') === 'form_completed' && (Array.isArray(accepted) ? accepted.includes(pyCasefold(status)) : String(accepted).includes(pyCasefold(status))),
    contract_version: pyGet(contract, 'version', ''), actor_uuid: keyOf(c, 'actor_uuid') }
}

export function result(row: Record<string, any>, duplicate = false): Record<string, any> {
  return { test: true, receipt_id: String(row.uuid), received: true, duplicate,
    state: row.state, reason: row.reason, trace_id: row.last_trace_id }
}

/** obj.save(): every column of the receipt. */
async function save_receipt(row: Record<string, any>): Promise<void> {
  await currentDb().query(
    `UPDATE crm_domain_webcaketestreceipt SET page_id = $2, source_id = $3, payload_hash = $4, phone_hash = $5, employee_uuid = $6,
       team_uuid = $7, date = $8, state = $9, amount = $10, received_at = $11, attempts = $12, business_hash = $13, evidence = $14,
       last_received_at = $15, last_trace_id = $16, next_attempt_at = $17, reason = $18, receive_count = $19, rule_version = $20,
       source_status = $21 WHERE uuid = $1`,
    [row.uuid, row.page_id, row.source_id, row.payload_hash, row.phone_hash, row.employee_uuid, row.team_uuid, row.date, row.state,
      row.amount, row.received_at, row.attempts, row.business_hash, JSON.stringify(row.evidence), row.last_received_at, row.last_trace_id,
      row.next_attempt_at, row.reason, row.receive_count, row.rule_version, row.source_status])
}

async function write_lock(): Promise<void> {
  const r = await currentDb().query('SELECT id FROM crm_domain_writelock WHERE id = 2 FOR UPDATE')
  if (!r.rows.length) throw new Error('WriteLock matching query does not exist.')
}

/** The HTTP status of a urllib HTTPError raised by automation_context, or null for any other error. */
function http_error_code(e: unknown): number | null {
  if (!(e instanceof Error)) return null
  const code = (e as any).code
  if (e.name === 'HTTPError' && typeof code === 'number') return code
  const m = /^HTTP Error (\d+)/.exec(e.message)
  return m ? Number(m[1]) : null
}

const VALUE_ERRORS = new Set(['Invalid automation origin', 'Context too large', 'Context scope mismatch'])
/** isinstance(exc, ValueError) for what automation_context raises (json.loads errors are ValueErrors too). */
const is_value_error = (e: unknown) => e instanceof Error && (e.name === 'ValueError' || e instanceof SyntaxError || VALUE_ERRORS.has(e.message))

export async function process_receipt(receipt_id: string, { force = false }: { force?: boolean } = {}): Promise<Record<string, any>> {
  const c = await config()
  return atomic(async () => {
    const db = currentDb()
    // One lock also serializes same-phone review checks; no remote money increments.
    await write_lock()
    const row = (await db.query('SELECT * FROM crm_domain_webcaketestreceipt WHERE uuid = $1 FOR UPDATE', [receipt_id])).rows[0]
    if (!row) throw new Error('WebcakeTestReceipt matching query does not exist.')
    if (row.state === 'accepted' || row.reason === 'content_conflict') return row
    if (!force && (!row.next_attempt_at || whenUs(row.next_attempt_at) > now().getTime() * 1000)) return row
    const before = { state: row.state, reason: row.reason }
    row.next_attempt_at = null
    row.rule_version = RULE_VERSION
    const actor = pyGet(row.evidence ?? {}, 'actor_uuid', keyOf(c, 'actor_uuid'))
    if (row.page_id !== c['page_id'] || String(row.employee_uuid) !== c['employee_uuid']
        || String(row.team_uuid) !== c['team_uuid'] || actor !== c['actor_uuid']) {
      row.reason = 'configuration_changed'
    } else if (!row.business_hash) {
      row.reason = 'legacy_evidence_missing'
    } else if (pyCasefold(row.source_status).includes('draft')) {
      row.state = 'excluded'; row.reason = 'draft_form'
    } else if (!form_evidence(c, row.source_status)['completed']) {
      row.reason = 'unknown_source_status'
    } else {
      row.evidence = form_evidence(c, row.source_status)
      row.attempts += 1
      let ctx: any = null
      try {
        ctx = await automation_context(actor, c['team_uuid'])
      } catch (e) {
        ctx = null
        const code = http_error_code(e)
        if (code !== null) row.reason = [401, 403].includes(code) ? 'permission_denied' : 'erp_unavailable'
        else if (is_value_error(e)) row.reason = 'permission_denied'
        else row.reason = 'erp_unavailable'
      }
      if (ctx !== null) {
        const valid = ['ceo', 'leader'].includes(pyGet(ctx, 'role')) && ((pyGet(ctx, 'employees', []) ?? []) as any[]).some(
          e => e['uuid'] === String(row.employee_uuid) && e['team_uuid'] === String(row.team_uuid))
        if (!valid) {
          row.reason = 'permission_denied'
        } else if ((await db.query(
          `SELECT 1 FROM crm_domain_webcaketestreceipt WHERE page_id = $1 AND phone_hash = $2 AND date = $3 AND state = 'accepted'
             AND NOT (uuid = $4) LIMIT 1`, [row.page_id, row.phone_hash, row.date, row.uuid])).rows.length) {
          row.reason = 'suspected_duplicate'
        } else {
          row.state = 'accepted'; row.reason = 'form_completed'
        }
      }
      if (row.reason === 'erp_unavailable') {
        if (row.attempts < 5) {
          row.next_attempt_at = isoOf(addUsTo(now(), [30, 120, 300, 900][row.attempts - 1] * 1_000_000))
        } else {
          row.reason = 'retry_exhausted'
        }
      }
    }
    await save_receipt(row)
    await audit(row, actor, 'processed', before, { state: row.state, reason: row.reason, rule_version: RULE_VERSION })
    return row
  })
}

/** Celery task crm_domain.process_webcake_receipts */
export async function process_webcake_receipts(): Promise<{ checked: number }> {
  // DB outbox scan recovers after broker/worker restarts. No need for webhook enqueue to succeed.
  const ids = (await currentDb().query<{ uuid: string }>(
    `SELECT uuid FROM crm_domain_webcaketestreceipt WHERE state = 'pending' AND next_attempt_at <= $1
       ORDER BY next_attempt_at ASC LIMIT 20`, [now()])).rows.map(r => r.uuid)
  for (const pk of ids) {
    try {
      await process_receipt(pk)
    } catch (e) {
      if (isAuthenticationFailed(e)) break // Pilot disabled; leave receipts intact.
      throw e
    }
  }
  return { checked: ids.length }
}

/** TestWebhookAuth.authenticate: the authenticated configuration becomes request.auth. */
export async function TestWebhookAuth(request: Ctx): Promise<Record<string, any>> {
  const { authenticated_config } = await load('webcake_connections')
  const c = await authenticated_config(await config(), request.headers['authorization'] ?? '')
  request.user = { isAuthenticated: true, id: 'webcake', perms: new Set(), hasPerm: () => false } as any // SimpleNamespace(is_authenticated=True)
  request.auth = c
  return c
}

/** DRF APIView.handle_exception with TestWebhookAuth (authenticate_header 'Bearer'): authentication errors are 401. */
function as_response_error(e: unknown): unknown {
  if (e instanceof ApiError && e.status !== 401 && isAuthenticationFailed(e)) return asBearer401(e)
  return e
}

/** The `code` finalize_response reads from response.data (after crm_exception_handler). */
function error_code(e: ApiError): string {
  const body = crmErrorBody(e) as Record<string, any>
  // ErrorDetail of a plain APIException keeps its code; ValidationError data becomes a plain message string.
  if (typeof e.data === 'string' && e.code) return e.code
  return String(pyGet(body, 'code', pyGet(body, 'detail', '')))
}

async function record_rejection(request: Ctx, status: number, code: string): Promise<void> {
  // ADR-0105: Webcake does not resend after a 4xx, so keep a summary of every refused delivery.
  try {
    const { record_backend } = await load('webcake_rejections')
    await record_backend(request, status, code)
  } catch {
    // the log must never change the answer Webcake gets
  }
}

async function receive_post(request: Ctx): Promise<unknown> {
  if (request.rawBody.length > 16384) throw validationError({ code: 'body_too_large' })
  const c = request.auth
  if (ladipage.is_ladipage(request.data)) {
    // ADR-0109: a LadiPage form delivery on the same URL and Team key becomes a Webcake-shaped order.
    if (!(pyTruthy(pyGet(pyGet(c, 'report_webhook', {}), 'enabled')) && pyGet(c, 'dynamic_webhook_connections') === true)) {
      throw validationError({ code: 'ladipage_requires_team_key' })
    }
    const [converted, error] = ladipage.to_webcake(request.data)
    if (error) throw validationError({ code: error })
    const { receive } = await load('webcake_webhook')
    return receive(request, c, converted)
  }
  if (pyTruthy(pyGet(pyGet(c, 'report_webhook', {}), 'enabled'))) {
    const { receive } = await load('webcake_webhook')
    return receive(request, c)
  }
  const [sid, status, day, phone_hash, business_hash, fingerprint] = normalize(request.data, c)
  let trace = request.headers['x-request-id'] ?? ''
  if (!/^[a-zA-Z0-9-]{1,64}$/.test(trace)) trace = randomUUID().replace(/-/g, '')
  const [row, duplicate] = await atomic(async () => {
    const db = currentDb()
    await write_lock()
    let row: Record<string, any> | null = (await db.query(
      'SELECT * FROM crm_domain_webcaketestreceipt WHERE page_id = $1 AND source_id = $2 ORDER BY uuid LIMIT 1', [c['page_id'], sid])).rows[0] ?? null
    const duplicate = row !== null
    if (row === null) {
      row = { ...WebcakeTestReceipt_defaults(), page_id: c['page_id'], source_id: sid, payload_hash: fingerprint,
        business_hash, phone_hash, employee_uuid: c['employee_uuid'], team_uuid: c['team_uuid'], date: day,
        state: 'pending', amount: PyDecimal.of(String(c['amount'])).toString(), last_received_at: null, next_attempt_at: null }
    } else {
      row.receive_count += 1
    }
    const r = row!
    r.last_received_at = now()
    r.last_trace_id = trace
    let conflict = duplicate && ((pyTruthy(r.business_hash) && r.business_hash !== business_hash)
      || (!pyTruthy(r.business_hash) && r.payload_hash !== fingerprint))
    // A previously accepted order cannot be silently revoked by a later conflicting status.
    conflict = conflict || (duplicate && r.state === 'accepted' && status !== r.source_status && !form_evidence(c, status)['completed'])
    const store = async () => {
      if (duplicate) await save_receipt(r)
      else Object.assign(r, await create('WebcakeTestReceipt', { ...r, evidence: r.evidence }))
    }
    if (conflict) {
      r.reason = 'content_conflict'; r.next_attempt_at = null
      await store()
      await audit(r, c['actor_uuid'], 'conflict', null, { source_status: status, trace_id: trace })
    } else {
      if (!pyTruthy(r.business_hash)) r.phone_hash = phone_hash // Exact legacy retry upgrades the old token-derived hash.
      r.business_hash = business_hash; r.payload_hash = fingerprint; r.source_status = status
      if (pyTruthy(pyGet(r.evidence ?? {}, 'pull_source'))) {
        r.evidence['last_webhook_contract'] = form_evidence(c, status)
      } else {
        r.evidence = form_evidence(c, status)
      }
      if (r.state !== 'accepted' && r.reason !== 'content_conflict') {
        // Only newly received/changed evidence is queued. An identical retry cannot reset the retry budget.
        if (!duplicate || r.reason === 'legacy_evidence_missing' || ['unknown_source_status', 'draft_form'].includes(r.reason)) {
          r.state = 'pending'; r.reason = 'received'
          r.next_attempt_at = now()
        }
      }
      await store()
      await audit(r, c['actor_uuid'], 'received', null, { source_status: status, state: r.state, trace_id: trace, duplicate })
    }
    return [r, duplicate] as const
  })
  logger.info('webcake_test_received trace=%s receipt=%s duplicate=%s state=%s reason=%s', trace, row.uuid, duplicate, row.state, row.reason)
  return respond(duplicate ? 200 : 201, result(row, duplicate), { 'X-Request-ID': trace })
}

export const WebcakeTestReceiveView = defineView({
  async post(request: Ctx) {
    // authentication_classes = [TestWebhookAuth]; finalize_response records every 4xx (ADR-0105).
    let out: unknown
    try {
      await TestWebhookAuth(request)
      out = await receive_post(request)
    } catch (e) {
      const error = as_response_error(e)
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        await record_rejection(request, error.status, error_code(error))
      }
      throw error
    }
    if (out instanceof Out && out.status >= 400 && out.status < 500) {
      const body = isDict(out.body) ? out.body : null
      const raw = body ? pyGet(body, 'code', pyGet(body, 'detail', '')) : ''
      await record_rejection(request, out.status, Array.isArray(raw) ? String(raw[0] ?? '') : String(raw))
    }
    return out
  },
}, {
  // POST authenticates inside the handler so refusals are recorded; other methods still authenticate
  // before the 405, as DRF initial() does (GET without a key is 401, not 405).
  authenticate: async (request: Ctx) => {
    if (request.method === 'POST') return
    try { await TestWebhookAuth(request) } catch (e) { throw as_response_error(e) }
  },
  permissions: [],
})

export async function scoped_config(ctx: Record<string, any>, { manage = false }: { manage?: boolean } = {}): Promise<Record<string, any>> {
  const c = await config()
  const roles = manage ? ['ceo', 'leader'] : ['ceo', 'leader', 'accountant']
  if (!roles.includes(pyGet(ctx, 'role')) || !((pyGet(ctx, 'teams', []) ?? []) as any[]).some(t => t['uuid'] === c['team_uuid'])) {
    throw permissionDenied()
  }
  return c
}

/** int(text) of a query parameter (ValueError -> null). */
function py_int(text: string): number | null {
  const m = /^\s*([+-]?)(\d+(?:_\d+)*)\s*$/u.exec(text)
  return m ? Number(m[1] + m[2].replace(/_/g, '')) : null
}

/** Decimal text of a numeric column (str(Decimal)). */
const dec = (v: unknown) => PyDecimal.of(String(v)).toString()

export const WebcakeTestResultView = defineView({
  async get(request: Ctx) {
    const c = await scoped_config(request.auth)
    const db = currentDb()
    const since = addUsTo(now(), -7 * 86_400_000_000)
    const where = 'page_id = $1 AND team_uuid = $2::uuid AND employee_uuid = $3::uuid AND received_at >= $4'
    const params = [c['page_id'], c['team_uuid'], c['employee_uuid'], isoOf(since)]
    const raw_page = has(request.query, 'page') ? request.query['page'] : '1'
    const parsed = py_int(raw_page)
    if (parsed === null) throw validationError({ code: 'invalid_page' })
    const page = Math.max(1, parsed)
    const totals = (await db.query(`SELECT SUM(amount) AS sales, COUNT(uuid) AS order_count FROM crm_domain_webcaketestreceipt
      WHERE ${where} AND state = 'accepted'`, params)).rows[0]
    const count_state = async (state: string) => Number((await db.query(
      `SELECT COUNT(*) AS n FROM crm_domain_webcaketestreceipt WHERE ${where} AND state = $5`, [...params, state])).rows[0].n)
    const accepted = await count_state('accepted')
    const pending = await count_state('pending')
    const excluded = await count_state('excluded')
    const days = (await db.query(`SELECT date, SUM(amount) AS sales, COUNT(uuid) AS order_count FROM crm_domain_webcaketestreceipt
      WHERE ${where} AND state = 'accepted' GROUP BY date ORDER BY date ASC`, params)).rows
    const count = Number((await db.query(`SELECT COUNT(*) AS n FROM crm_domain_webcaketestreceipt WHERE ${where}`, params)).rows[0].n)
    const rows = (await db.query(`SELECT * FROM crm_domain_webcaketestreceipt WHERE ${where} ORDER BY received_at DESC
      LIMIT 50 OFFSET $5`, [...params, (page - 1) * 50])).rows
    return respond(200, {
      test: true, employee_code: keyOf(c, 'employee_code'), currency: c['currency'],
      order_count: Number(totals.order_count),
      accepted, pending, excluded,
      sales: totals.sales === null ? '0' : dec(totals.sales),
      // DRF's JSONEncoder writes a Decimal placed directly in Response data as a float.
      days: days.map(d => ({ date: d.date, sales: pyFloatJson(d.sales), order_count: Number(d.order_count) })),
      count, page, receipts: rows.map(r => {
        const evidence = isDict(r.evidence) ? r.evidence : {}
        const pull = pyGet(evidence, 'pull_source', {})
        return { ...result(r), source_id: r.source_id, source_status: r.source_status, receive_count: r.receive_count,
          last_received_at: drfJsonDateTime(r.last_received_at),
          pull_count: pyGet(evidence, 'pull_count', 0), last_pulled_at: pyGet(evidence, 'pulled_at'),
          source_uuid: pyGet(pull, 'source_uuid'), price_source: pyGet(evidence, 'price_source'),
          contribution: r.state === 'accepted' ? dec(r.amount) : '0', next_attempt_at: drfJsonDateTime(r.next_attempt_at) }
      }),
    }, { 'Cache-Control': 'no-store' })
  },
})

export const WebcakeTestReprocessView = defineView({
  async post(request: Ctx) {
    const c = await scoped_config(request.auth, { manage: true })
    const db = currentDb()
    const found = (await db.query(
      `SELECT uuid FROM crm_domain_webcaketestreceipt WHERE uuid = $1 AND page_id = $2 AND team_uuid = $3::uuid AND employee_uuid = $4::uuid`,
      [request.params['uuid'], c['page_id'], c['team_uuid'], c['employee_uuid']])).rows[0]
    if (!found) throw notFound()
    await atomic(async () => {
      const row = (await currentDb().query('SELECT * FROM crm_domain_webcaketestreceipt WHERE uuid = $1 FOR UPDATE', [found.uuid])).rows[0]
      await audit(row, request.auth['employee_uuid'], 'reprocess_requested', null, { reason: row.reason })
      // A bounded fresh retry budget, only via an authorized explicit action.
      await currentDb().query('UPDATE crm_domain_webcaketestreceipt SET attempts = 0 WHERE uuid = $1', [row.uuid])
    })
    return result(await process_receipt(found.uuid, { force: true }))
  },
})
