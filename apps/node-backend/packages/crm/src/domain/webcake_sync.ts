// crm_domain/webcake_sync.py — Read-only Webcake pull into isolated CRM staging, never business orders.
//
// URL (crm_domain/urls.py): webcake-sync/result/ -> WebcakeSyncResultView.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { atomic, currentDb, defineView, now, permissionDenied, respond, runWith, runtime, validationError } from '@mrerp/core'
import { pyJsonDumps } from '../../../core/src/extra/crm-cpqc-py.js'
import { NAMESPACE_URL, uuid5 } from '../../../core/src/extra/crm-cpqc-py.js'
import { urlencode } from '../../../core/src/extra/crm-facebook-helpers.js'
import { type PyDateTime, pyEqual, pyInt } from '../../../core/src/extra/crm-sales-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { parse_datetime } from '../../../core/src/extra/crm-sheet-b-pytime.js'
import { isDict, pyDecodeUtf8, pyEnv, pyLen, pyStr, pyStrip, pyTruthy, pyUUID } from '../../../core/src/extra/crm-webcake-a-py.js'
import { type When, addUsTo, drfOf, isoOf, toPy, whenUs } from '../../../core/src/extra/crm-webcake-c-time.js'
import { automation_context, team_automation } from './automation_context.js'
import { NoRedirect } from './identity.js'
import { create, get, get_or_create, save } from './models.js'
import { Request, build_opener } from './source_guard.js' // ADR-0115: GET only to source hosts

export const ENDPOINT = 'https://api.webcake.io/api/v1/form_data/all'
export const FIELDS = new Set(['page_id', 'display_id', 'first_name', 'last_name', 'full_name', 'phone_number', 'address',
  'inserted_at', 'updated_at', 'status', 'payment_status', 'is_draft', 'total_price', 'currency',
  'shipping_fee', 'variations', 'fields', 'p_utm_source', 'p_utm_medium', 'p_utm_campaign',
  'p_utm_content', 'p_utm_term', 'pke_mkter', 'location'])

/** SyncError(Exception): str(exc) is the code (here .message). */
export class SyncError extends Error {
  constructor(code: string) { super(code); this.name = 'SyncError' }
}

/** urllib.error.HTTPError of a source answer (code = HTTP status). */
export class HTTPError extends Error {
  constructor(readonly code: number) { super(`HTTP Error ${code}`); this.name = 'HTTPError' }
}

/** Python exception classes the ported code tells apart (OSError, ValueError, KeyError, TypeError). */
export class PyError extends Error {
  constructor(name: 'OSError' | 'ValueError' | 'KeyError' | 'TypeError' | 'AttributeError', msg = '') { super(msg || name); this.name = name }
}

const pyErr = (name: 'OSError' | 'ValueError' | 'KeyError' | 'TypeError' | 'AttributeError', msg = '') => new PyError(name, msg)

/** Path(p).read_text(encoding='utf-8') + json.loads: OSError when unreadable, ValueError when not UTF-8/JSON. */
export function read_json_file(path: string): any {
  let raw: Buffer
  try {
    raw = readFileSync(path)
  } catch {
    throw pyErr('OSError')
  }
  try {
    return JSON.parse(pyDecodeUtf8(raw))
  } catch {
    throw pyErr('ValueError')
  }
}

/** urlopen(Request(url, headers), timeout) through the source guard (NoRedirect): the body, or HTTPError. */
export async function open_source(url: string, headers: Record<string, string>, timeout: number): Promise<Buffer> {
  const response = await build_opener(NoRedirect).open(Request(url), { headers, timeout, redirect: NoRedirect.redirect })
  if (response.status < 200 || response.status >= 300) throw new HTTPError(response.status)
  return Buffer.from(await response.arrayBuffer())
}

/** json.loads(raw) of a source answer: ValueError when the bytes are not JSON. */
export function json_loads(raw: Buffer): any {
  try {
    return JSON.parse(pyDecodeUtf8(raw, { sig: true }))
  } catch {
    throw pyErr('ValueError')
  }
}

const settings_path = () => pyEnv('WEBCAKE_SYNC_CONFIG') ?? '/run/webcake-sync/config.json'
const ORG = /^[A-Za-z0-9-]{1,100}$/

export async function load_config(): Promise<Record<string, any>> {
  const c = read_json_file(settings_path())
  if (!isDict(c)) throw pyErr('AttributeError')
  if (!pyTruthy(c.enabled)) throw new SyncError('disabled')
  if (typeof c.token !== 'string' || pyLen(c.token) < 40) throw new SyncError('invalid_configuration')
  const org = Object.prototype.hasOwnProperty.call(c, 'organization_id') ? c.organization_id : ''
  if (typeof org !== 'string') throw pyErr('TypeError')
  if (!ORG.test(org)) throw new SyncError('invalid_configuration')
  for (const key of ['actor_uuid', 'team_uuid']) {
    if (!Object.prototype.hasOwnProperty.call(c, key)) throw pyErr('KeyError', key)
    if (typeof c[key] !== 'string') throw pyErr(c[key] === null ? 'TypeError' : 'AttributeError')
    try { pyUUID(c[key]) } catch { throw pyErr('ValueError') }
  }
  return c
}

export async function authorize(c: Record<string, any>): Promise<any> {
  // ADR-0108: the Team's Webcake setup keeps working when the person who created it loses CEO/Leader rights.
  const ctx = await team_automation(c.actor_uuid, c.team_uuid, 6, automation_context)
  const teams = new Set(((ctx?.teams ?? []) as any[]).map(t => t.uuid))
  if (!['ceo', 'leader'].includes(ctx?.role) || !teams.has(c.team_uuid)) throw new SyncError('permission_denied')
  return ctx
}

export async function fetch_page(c: Record<string, any>, page: number, until: When): Promise<[any[], number]> {
  const query = urlencode({ page, limit: 100, time: 'date_range', status: 'all',
    start_time: '1970-01-01T00:00:00.000Z', end_time: isoOf(until) })
  let data: any
  try {
    const raw = await open_source(ENDPOINT + '?' + query, {
      Authorization: 'Bearer ' + c.token, 'x-org-id': c.organization_id, Accept: 'application/json' }, 20)
    if (raw.length > 8_000_000) throw new SyncError('response_too_large')
    data = json_loads(raw)
  } catch (e) {
    if (e instanceof HTTPError) throw new SyncError([401, 403].includes(e.code) ? 'auth_required' : 'upstream_unavailable')
    throw e
  }
  if (!isDict(data) || data.success === false) throw new SyncError('invalid_response')
  const block = Object.prototype.hasOwnProperty.call(data, 'form_data') ? data.form_data : {}
  if (!isDict(block)) throw pyErr('AttributeError')
  const rows = block.data, total = block.total_entries
  if (!Array.isArray(rows) || typeof total !== 'number' || !Number.isInteger(total) || total < 0) throw new SyncError('invalid_response')
  return [rows, total]
}

/** Aware datetime of a Webcake date; a naive one is UTC. */
export function source_date(value: unknown): PyDateTime {
  let parsed: PyDateTime | null
  try {
    parsed = typeof value === 'string' ? parse_datetime(value) : null
  } catch {
    parsed = null
  }
  if (parsed === null) throw new SyncError('invalid_source_date')
  // API date 04:33:24 matched UI 11:33:24 Vietnam. Webhook has a separate contract.
  return parsed.offset === null ? { ...parsed, offset: 0 } : parsed
}

export interface SourceValues {
  display_id: string
  page_name: string
  source_created_at: PyDateTime
  source_updated_at: PyDateTime
  /** str(Decimal) or null */
  amount: string | null
  currency: string
  details: Record<string, any>
  known_test: boolean
}

const head = (s: string, n: number) => Array.from(s).slice(0, n).join('')

export function normalize(row: unknown, c: Record<string, any>): [string, SourceValues] {
  // ADR-0107: a page-by-page read carries the real workspace; rows stay in the CRM namespace.
  const allowed = new Set([c.organization_id, pyTruthy(c.webcake_org_id) ? c.webcake_org_id : c.organization_id])
  if (!isDict(row) || !allowed.has(pyStr(Object.prototype.hasOwnProperty.call(row, 'organization_id') ? row.organization_id : null))) {
    throw new SyncError('source_scope_mismatch')
  }
  let sid: string, amount: string | null, currency: unknown
  try {
    if (!Object.prototype.hasOwnProperty.call(row, 'id')) throw pyErr('KeyError')
    if (row.id !== null && typeof row.id !== 'string') throw new Error('AttributeError') // uuid.UUID(<int>) is not caught
    sid = pyUUID(row.id)
    const price = Object.prototype.hasOwnProperty.call(row, 'total_price') ? row.total_price : null
    let dec: PyDecimal | null = null
    if (price !== null) dec = PyDecimal.of(pyStr(price))
    if (dec !== null && (!dec.isFinite() || (!dec.isZero() && dec.adjusted() >= 18) || dec.exp < -6)) throw pyErr('ValueError')
    amount = dec === null ? null : dec.toString()
    currency = pyTruthy(row.currency) ? row.currency : ''
    if (typeof currency !== 'string' || pyLen(currency) > 8) throw pyErr('ValueError')
  } catch (e) {
    if (e instanceof Error && e.message === 'AttributeError') throw e
    throw new SyncError('invalid_source_order')
  }
  const details: Record<string, any> = {}
  for (const [k, v] of Object.entries(row)) if (FIELDS.has(k)) details[k] = v
  const page = pyTruthy(row.page) ? row.page : {}
  if (!isDict(page)) throw pyErr('AttributeError')
  const tests = Object.prototype.hasOwnProperty.call(c, 'test_source_ids') ? c.test_source_ids : []
  return [sid, {
    display_id: head(pyStr(Object.prototype.hasOwnProperty.call(row, 'display_id') ? row.display_id : ''), 120),
    page_name: head(pyStr(Object.prototype.hasOwnProperty.call(page, 'name') ? page.name : ''), 500),
    source_created_at: source_date(row.inserted_at ?? null),
    source_updated_at: source_date(pyTruthy(row.updated_at) ? row.updated_at : (row.inserted_at ?? null)),
    amount, currency: currency as string, details,
    known_test: Array.isArray(tests) ? tests.includes(sid) : false,
  }]
}

/**
 * Session advisory lock as Python's exclusive_run(): the Node pool has no session to keep, so the same key is held as a
 * transaction lock on its own connection while `fn` runs on ordinary connections (no long transaction on the work).
 */
export async function exclusive_run<T>(fn: (locked: boolean) => Promise<T>, key = 8465001): Promise<T> {
  const rt = runtime()
  return rt.db.tx(async lockDb => {
    const locked = (await lockDb.query<{ locked: boolean }>(`SELECT pg_try_advisory_xact_lock(${key}) AS locked`)).rows[0].locked
    return runWith(rt, () => fn(locked))
  })
}

/** hashlib.sha256(json.dumps(c, sort_keys=True).encode()).hexdigest() */
export const config_revision = (c: unknown): string => createHash('sha256').update(pyJsonDumps(c, { sort_keys: true }), 'utf8').digest('hex')

const isLoadError = (e: unknown) => e instanceof SyncError || (e instanceof PyError && ['OSError', 'ValueError', 'KeyError'].includes(e.name))

/** values of a WebcakeSourceOrder for the database */
function sourceRow(values: SourceValues): Record<string, unknown> {
  return { ...values, source_created_at: isoOf(values.source_created_at), source_updated_at: isoOf(values.source_updated_at) }
}

export async function sync_once({ force = false }: { force?: boolean } = {}): Promise<Record<string, any>> {
  let c: Record<string, any>
  try {
    c = await load_config()
  } catch (e) {
    if (isLoadError(e)) return { state: 'disabled_or_invalid_configuration' }
    throw e
  }
  const revision = config_revision(c)
  return exclusive_run(async locked => {
    if (!locked) return { state: 'busy' }
    const [state] = await get_or_create('WebcakeSyncState', { organization_id: c.organization_id })
    const same = revision === state.credential_revision
    if (same && state.state === 'auth_required') return { state: 'auth_required' }
    if (same && !force && state.next_run_at && whenUs(state.next_run_at) > whenUs(now())) return { state: 'waiting' }
    state.credential_revision = revision
    try {
      await authorize(c)
      const until = toPy(now())
      const received = new Map<string, SourceValues>()
      let expected: number | null = null
      let done = false
      for (let page = 1; page < 101; page++) {
        if (!pyEqual(await load_config(), c)) throw new SyncError('configuration_changed')
        const [rows, total] = await fetch_page(c, page, until)
        if (expected === null) expected = total
        if (total !== expected) throw new SyncError('source_changed_during_scan')
        for (const row of rows) {
          const [sid, values] = normalize(row, c)
          if (received.has(sid)) throw new SyncError('duplicate_page')
          received.set(sid, values)
        }
        if (received.size === expected) { done = true; break }
        if (!rows.length || received.size > expected) throw new SyncError('incomplete_scan')
      }
      if (!done) throw new SyncError('page_limit')
      const ctx = await authorize(c)
      if (!pyEqual(await load_config(), c)) throw new SyncError('configuration_changed')
      await atomic(async () => {
        const db = currentDb()
        await get_or_create('WriteLock', { id: 2 })
        await db.query('SELECT id FROM crm_domain_writelock WHERE id = 2 FOR UPDATE')
        for (const [first, values] of received) {
          let sid = first
          let old = await get('WebcakeSourceOrder', { organization_id: c.organization_id, source_id: sid })
          if (old === null && pyTruthy(values.details.page_id) && values.display_id) {
            const identities = (await db.query(
              `SELECT * FROM crm_domain_webcakesourceorder WHERE organization_id = $1 AND display_id = $2 AND details -> 'page_id' = $3::jsonb ORDER BY id`,
              [c.organization_id, values.display_id, JSON.stringify(values.details.page_id)])).rows
            if (identities.length > 1) throw new SyncError('ambiguous_order_identity')
            if (identities.length) {
              old = identities[0]
              sid = old.source_id // Preserve the canonical ledger identity across transports.
            }
          }
          if (old && whenUs(old.source_updated_at) > whenUs(values.source_updated_at)) continue
          if (old && pyTruthy(old.details?.verified_form_submission) && whenUs(old.source_created_at) === whenUs(values.source_created_at)) {
            const text = (d: Record<string, any>, k: string) => pyStrip(pyStr(pyTruthy(d[k]) ? d[k] : ''))
            const same_person = ['full_name', 'phone_number'].every(k => text(old.details, k) === text(values.details, k))
            if (same_person) {
              values.details.inserted_at = Object.prototype.hasOwnProperty.call(old.details, 'inserted_at') ? old.details.inserted_at : null
              values.details.verified_form_submission = true
            }
          }
          values.known_test = values.known_test || !!(old && old.known_test)
          // update_or_create(organization_id, source_id=sid, defaults={**values, 'last_seen_at': until})
          const current = (await db.query('SELECT * FROM crm_domain_webcakesourceorder WHERE organization_id = $1 AND source_id = $2 ORDER BY id LIMIT 1 FOR UPDATE',
            [c.organization_id, sid])).rows[0]
          const defaults = { ...sourceRow(values), last_seen_at: isoOf(until) }
          if (current) await save('WebcakeSourceOrder', { ...current, ...defaults })
          else await create('WebcakeSourceOrder', { organization_id: c.organization_id, source_id: sid, ...defaults })
        }
        const { apply_pilot } = await import('./webcake_pilot.js')
        await apply_pilot(c, received, ctx)
        const { publish_orders } = await import('./webcake_reporting.js')
        await (publish_orders as any)(c, ctx)
        state.state = 'ready'; state.error_code = ''; state.failures = 0
        state.last_success_at = isoOf(now()); state.source_count = expected
        state.next_run_at = isoOf(addUsTo(now(), 5 * 60_000_000))
        await save('WebcakeSyncState', state)
        await create('Audit', { actor_uuid: c.actor_uuid, action: 'webcake_sync.completed', kind: 'webcake_sync',
          object_uuid: uuid5(NAMESPACE_URL, 'webcake:' + c.organization_id), before: {}, after: { count: expected, test: true } })
      })
    } catch (exc) {
      // Never log raw HTTP exception, credentials, response body or customer information.
      const code = exc instanceof SyncError ? exc.message : 'sync_unavailable'
      state.failures += 1
      state.state = code === 'auth_required' ? 'auth_required' : 'retry_wait'
      state.error_code = code
      state.next_run_at = code === 'auth_required' ? null : isoOf(addUsTo(now(), Math.min(3600, 60 * 2 ** Math.min(state.failures, 6)) * 1_000_000))
      await save('WebcakeSyncState', state)
    }
    return { state: state.state, count: state.source_count, error_code: state.error_code }
  })
}

const NO_STORE = { 'Cache-Control': 'no-store' }

export const WebcakeSyncResultView = defineView({
  /** CEO only; isolated Webcake staging metadata; no PII or secrets. */
  async get(ctx) {
    if (ctx.auth?.role !== 'ceo') throw permissionDenied()
    const raw = Object.prototype.hasOwnProperty.call(ctx.query, 'page') ? ctx.query.page : '1'
    const page = pyInt(raw)
    if (page === null || page < 1) throw validationError({ code: 'invalid_page' })
    const db = currentDb()
    const count = Number((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM crm_domain_webcakesourceorder')).rows[0].n)
    const connections = (await db.query('SELECT state, last_success_at, next_run_at, error_code, source_count FROM crm_domain_webcakesyncstate')).rows
      .map((r: any) => ({ state: r.state, last_success_at: drfOf(r.last_success_at), next_run_at: drfOf(r.next_run_at), error_code: r.error_code, source_count: r.source_count }))
    const orders = (await db.query(
      `SELECT source_id::text AS source_id, display_id, page_name, source_created_at, source_updated_at, amount, currency, known_test
         FROM crm_domain_webcakesourceorder ORDER BY source_created_at DESC, id DESC LIMIT 50 OFFSET $1`, [(page - 1) * 50])).rows
      .map((r: any) => ({
        source_id: r.source_id, display_id: r.display_id, page_name: r.page_name,
        source_created_at: drfOf(r.source_created_at), source_updated_at: drfOf(r.source_updated_at),
        // DRF's JSONEncoder writes a Decimal as a float.
        amount: r.amount === null ? null : Number(r.amount), currency: r.currency, known_test: r.known_test,
      }))
    return respond(200, { test: true, count, page, connections, orders }, NO_STORE)
  },
}, {})
