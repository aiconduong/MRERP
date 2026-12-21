// crm_domain/report_cache.py — short scope-bound cache of published reports, after per-request ERP auth.
//
// Decorators become wrappers: `@cached_report(ttl=60) def get(self, request)` ->
// `get: cached_report(null, { ttl: 60 })(async request => ...)`. The wrapped function takes a ReportRequest (a Ctx
// satisfies it; internal callers pass a plain object like Python's SimpleNamespace) and returns an Out.
// URL kwargs (Python **kwargs) are request.params.
//
// Cache values: Python pickled response.data; Node stores JSON with Decimal tags (crm-reports-py). Each side reads the
// other's entries as a miss, exactly like an unavailable cache. Keys keep Python's layout (sha256 of a JSON list), but
// are not byte-identical to Python's (different JSON of some values), which is harmless for the same reason.
import { type DjangoCache, Out, currentCache, currentDb, respond } from '@mrerp/core'
import { pyJsonDumps, sha256hex } from '../../../core/src/extra/crm-cpqc-py.js'
import { fromIsoDate } from '../../../core/src/extra/crm-facebook-helpers.js'
import { gunzipSync, gzipSync } from 'node:zlib'
import { cacheGet as plainGet, encodeValue, header, reportCacheEnabled, uuids } from '../../../core/src/extra/crm-reports-py.js'
import { report_snapshot } from './report_snapshot.js'
import { remember } from './request_memo.js'

/** The parts of a DRF request the report wrappers read (Ctx has them all). */
export interface ReportRequest {
  auth?: any
  /** request.query_params (last value per key); undefined = a request object without query_params. */
  query?: Record<string, string>
  /** Same as query, for request objects built like Python's SimpleNamespace(query_params=...). */
  query_params?: Record<string, string>
  /** QueryDict.getlist */
  queryList?: (key: string) => string[]
  path?: string
  /** request.get_full_path() */
  fullPath: string
  headers?: Record<string, string | undefined> | null
  /** URL kwargs */
  params?: Record<string, string>
}

/** A view method: Python's (view, request) or just (request); both forms are accepted. */
export type ReportMethod = ((request: any) => Promise<unknown> | unknown) | ((view: any, request: any) => Promise<unknown> | unknown)
/** The wrapped method, callable as (request) or, like Python, (view, request). */
export type CachedMethod = (...args: any[]) => Promise<Out>

/** [view, request] of a wrapper call made as (request) or (view, request). */
export function view_request(args: any[]): [any, any] {
  return args.length >= 2 ? [args[0], args[1]] : [null, args[0]]
}

/** Calls a view method with the arguments it declares: (view, request) or (request). */
export async function call_method(method: ReportMethod, view: any, request: any): Promise<unknown> {
  return method.length >= 2 ? (method as any)(view, request) : (method as any)(request)
}

/** request.query_params of a Ctx (query) or of a Python-like request object (query_params). */
export const query_params = (request: any): Record<string, string> | undefined => request?.query ?? request?.query_params

// ADR-0081: identity parts that never change a Team reader's report. Every other
// ctx field (teams, rosters, read access, history window) stays in the key.
export const VIEWER_ONLY = ['role', 'team_uuid', 'write_teams', 'can_read_contacts', 'company_scope'] as const
export const UI_ONLY_PARAMS = new Set(['tab'])

// Only non-PII calculation inputs. Include shipping and state, not just row count, so corrections cannot keep a
// stale total.
export const SALES_ROW_FIELDS = ['pk', 'binding_id', 'date', 'state', 'reason', 'amount', 'currency', 'revision', 'updated_at',
  'source__details__normalized__version', 'source__details__normalized__shipping', 'source__details__shipping_fee'] as const

/** 26/11/2026 load test: PostgreSQL digests the month's sales rows and returns one short value; any change of any row
 * still changes the key. `where`/`params` select crm_domain_webcakereportorder rows aliased `o`. 18/12/2026: rows are
 * joined in id order (sorting by their JSON text took 1.4 s for Thailand's month, by id 0.4 s). */
export async function sales_fingerprint(rows: { where: string; params: unknown[] }): Promise<[string, number, string]> {
  const sql = `SELECT o.id, o.binding_id, o.date, o.state, o.reason, o.amount, o.currency, o.revision, o.updated_at,
      s.details #> '{normalized,version}' AS source__details__normalized__version,
      s.details #> '{normalized,shipping}' AS source__details__normalized__shipping,
      s.details -> 'shipping_fee' AS source__details__shipping_fee
    FROM crm_domain_webcakereportorder o JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id
    WHERE ${rows.where} ORDER BY o.id`
  const r = (await currentDb().query<{ count: number; digest: string }>(
    `SELECT count(*)::int AS count, md5(coalesce(string_agg(row_to_json(t)::text, chr(10) ORDER BY t.id), '')) AS digest FROM (${sql}) t`,
    rows.params)).rows[0]
  return ['pg-md5-v1', Number(r.count), r.digest]
}

/** 18/12/2026: CRM Redis has a 96 MB cap with noeviction, and a busy Team's cost report is 2.5 MB with a key that
 * changes every few seconds. Values above COMPRESS_FROM bytes are kept gzipped (an older image reads them as a miss). */
const GZIP_PREFIX = 'mrerp-gz1:'
const COMPRESS_FROM = 256 * 1024
async function cacheGet(key: string, cache: DjangoCache = currentCache()): Promise<any> {
  const raw = await cache.get(key)
  if (typeof raw !== 'string' || !raw.startsWith(GZIP_PREFIX)) return plainGet(key, { ...cache, get: async () => raw })
  let text: string
  try { text = gunzipSync(Buffer.from(raw.slice(GZIP_PREFIX.length), 'base64')).toString('utf8') } catch { return undefined }
  return plainGet(key, { ...cache, get: async () => text })
}
async function cacheSet(key: string, value: unknown, timeout: number, cache: DjangoCache = currentCache(), encoded = encodeValue(value)): Promise<void> {
  const stored = encoded.length > COMPRESS_FROM ? GZIP_PREFIX + gzipSync(encoded, { level: 1 }).toString('base64') : encoded
  await cache.set(key, stored, timeout)
}

/** Team readers with an identical scope may share one published result (ADR-0081). */
export function shared_scope(ctx: any, shared: boolean): boolean {
  return Boolean(shared) && ctx?.team_read_access === true
}

const queryItems = (request: ReportRequest): [string, string][] => Object.entries(query_params(request) ?? {})
const pyTupleCmp = (a: [string, string], b: [string, string]) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)

export function report_path(request: ReportRequest, shared: boolean): string {
  if (!shared) return request.fullPath
  const params = queryItems(request).filter(([k]) => !UI_ONLY_PARAMS.has(k)).sort(pyTupleCmp)
  return (request.path ?? '') + '?' + pyJsonDumps(params)
}

// 23/11: a viewer coming back after a break still sees their last table at once (then the fresh one replaces it).
export const STALE_SECONDS = 2 * 24 * 3600

export interface CachedReportOptions {
  ttl?: number
  employee_overlays?: boolean
  max_bytes?: number
  stale_ttl?: number
  shared?: boolean
  stale_opt_in?: boolean
}

const toOut = (result: unknown): Out => (result instanceof Out ? result : new Out(200, result))
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const jsonKey = (value: unknown) => sha256hex(pyJsonDumps(value, { sort_keys: true }))

async function rows<T = any>(sql: string, params: unknown[]): Promise<T[]> {
  return (await currentDb().query<T>(sql, params)).rows
}

/**
 * stale_ttl > 0 lets a viewer see their own last report at once while a fresh one is built: same path and
 * authorization scope, never another viewer's data. The client must then re-request with X-Report-Fresh: 1.
 * stale_opt_in=true: only a client sending X-Report-Stale: 1 gets the stale table (other callers of the same
 * endpoint keep waiting for the exact report).
 *
 * shared=true (ADR-0081): Team readers whose whole report scope is identical share the result; viewer-only identity
 * fields are left out of the key and the Team is authorized before any cache read. Restricted viewers keep own keys.
 */
export function cached_report(method: ReportMethod, options?: CachedReportOptions): CachedMethod
export function cached_report(method: null | undefined, options?: CachedReportOptions): (method: ReportMethod) => CachedMethod
export function cached_report(method: ReportMethod | null | undefined, options: CachedReportOptions = {}): any {
  if (method === null || method === undefined) return (fn: ReportMethod) => cached_report(fn, options)
  const { ttl = 15, employee_overlays = true, max_bytes = 512 * 1024, stale_ttl = 0, shared = false, stale_opt_in = false } = options

  async function read(view: any, request: ReportRequest): Promise<Out> {
    if (!reportCacheEnabled()) return toOut(await call_method(method!, view, request))
    const ctx = request.auth ?? {}
    const kwargs = request.params ?? {}
    const fields = ['role', 'team_uuid', 'own_team_uuids', 'teams', 'employees', 'performance_employees', 'former_employees', 'write_teams',
      'team_read_access', 'can_read_contacts', 'company_scope', 'scope_version', 'mkt_sales_gross',
      'unit_scope'] // ADR-0092: a viewer limited to one Ads unit never shares a whole-Team result
    const scope: Record<string, any> = {}
    for (const k of fields) scope[k] = ctx[k] ?? null
    const { window } = await import('./history_access.js')
    scope.history_window = await window(ctx)
    const { POLICY } = await import('./mkt_sales_display.js')
    scope.mkt_sales_display_policy = POLICY
    const teamIds = uuids((ctx.teams ?? []).map((t: any) => t.uuid))
    const query = query_params(request) ?? {}
    if (query.view === 'product_day' || (request.path ?? '').includes('/reports/products/')) {
      const { VERSION } = await import('./product_mapping.js')
      scope.product_mapping_version = VERSION
      scope.product_cost_detail_schema = 2
      const { PRODUCT_POLICY } = await import('./mkt_sales_display.js')
      scope.product_sales_display_policy = PRODUCT_POLICY
      scope.product_catalog = (await rows(`SELECT uuid, name, aliases, version FROM crm_domain_productreference
        WHERE team_uuid = ANY($1::uuid[]) ORDER BY uuid`, [teamIds])).map(r => [r.uuid, r.name, r.aliases, r.version])
    }
    scope.sales_fx = (await rows(`SELECT team_uuid, month, version FROM crm_domain_salesexchangerate
      WHERE team_uuid = ANY($1::uuid[]) ORDER BY team_uuid, month`, [teamIds])).map(r => [r.team_uuid, r.month, r.version])
    if (!ctx.team_read_access) scope.employee_uuid = ctx.employee_uuid ?? null
    const share = shared_scope(ctx, shared)
    if (share) {
      // Authorize the Team before reading anything another viewer warmed.
      const { allowed_team } = await import('./campaigns.js')
      if (query.team) await allowed_team(ctx, query.team)
      for (const field of VIEWER_ONLY) delete scope[field]
    }
    const path = report_path(request, share)
    const version = share ? 'v3-team' : 'v1'
    // Authorization-only scope (no data fingerprint) for the stale fallback.
    const latest_key = `published-report-latest:${version}:` + jsonKey([path, scope, kwargs])
    const headers = request.headers ?? {}
    const allow_stale = stale_ttl > 0 && header(headers, 'X-Report-Fresh') !== '1' && (
      !stale_opt_in || header(headers, 'X-Report-Stale') === '1')
    // Read the key and report in the same database snapshot (see wrapper below). A committed coverage replacement
    // must bypass the old cache.
    let teams: string[] = (ctx.teams ?? []).map((t: any) => t.uuid)
    if (query_params(request) !== undefined && query_params(request) !== null) {
      const selected_team = query.team
      if (selected_team !== undefined && teams.includes(selected_team)) teams = [selected_team]
      const teamList = uuids(teams)
      let range: [string, string] | null = null
      const start = fromIsoDate(query.from ?? ''), end = fromIsoDate(query.to ?? '')
      if (start !== null && end !== null) range = [start, end] // else: endpoint validation keeps the original error contract
      // 26/11/2026: a product tab builds this key twice (the tab and the shared Team base inside it). Inside one
      // report read (one database snapshot) the same lookups give the same rows, so they run once.
      const period_key = [teams, range ? `(${range[0]}, ${range[1]})` : 'None']
      const dateCond = (col: string, i: number) => (range ? ` AND ${col} BETWEEN $${i} AND $${i + 1}` : '')
      const dateParams = range ? [range[0], range[1]] : []
      scope.publications = await remember(['cache-key-publications', period_key, Boolean(employee_overlays)], async () => [
        (await rows(`SELECT c.id, c.reset_id FROM crm_domain_campaigncoverage c JOIN crm_domain_campaignaccount a ON a.uuid = c.account_id
          JOIN crm_domain_campaignconnection n ON n.uuid = a.connection_id WHERE n.team_uuid = ANY($1::uuid[])${dateCond('c.date', 2)} ORDER BY c.id`,
        [teamList, ...dateParams])).map(r => [r.id, r.reset_id]),
        employee_overlays ? (await rows(`SELECT c.id, c.reset_id FROM crm_domain_employeecampaigncoverage c JOIN crm_domain_campaignaccount a ON a.uuid = c.account_id
          JOIN crm_domain_campaignconnection n ON n.uuid = a.connection_id WHERE n.team_uuid = ANY($1::uuid[])${dateCond('c.date', 2)} ORDER BY c.id`,
        [teamList, ...dateParams])).map(r => [r.id, r.reset_id]) : [],
        // earlier policies carry forward
        (await rows(`SELECT uuid FROM crm_domain_cpqcpolicy WHERE team_uuid = ANY($1::uuid[]) AND committed_at IS NOT NULL${range ? ' AND date_from <= $2' : ''} ORDER BY uuid`,
          [teamList, ...(range ? [range[1]] : [])])).map(r => r.uuid),
        (await rows(`SELECT id, batch_id FROM crm_domain_sheetday WHERE team_uuid = ANY($1::uuid[])${dateCond('date', 2)} ORDER BY id`,
          [teamList, ...dateParams])).map(r => [r.id, r.batch_id]),
      ])
      scope.accounts = await remember(['cache-key-accounts', teams], async () => (await rows(
        `SELECT a.uuid, a.name, a.available, a.currency, a.timezone, n.revision, n.source_revision FROM crm_domain_campaignaccount a
         JOIN crm_domain_campaignconnection n ON n.uuid = a.connection_id WHERE n.team_uuid = ANY($1::uuid[]) ORDER BY a.uuid`, [teamList]))
        .map(r => [r.uuid, r.name, r.available, r.currency, r.timezone, r.revision, r.source_revision]))
      // ADR-0096: the GG unit reads Google Ads reads; a new successful read must bypass the cache.
      scope.google = await remember(['cache-key-google', period_key], async () => (await rows(
        `SELECT s.id, s.finished_at FROM crm_domain_googleadssync s JOIN crm_domain_googleadsaccount a ON a.uuid = s.account_id
         JOIN crm_domain_googleadsconnection n ON n.uuid = a.connection_id WHERE n.team_uuid = ANY($1::uuid[]) AND s.state = 'ok'
         ${range ? 'AND s.date_from <= $3 AND s.date_to >= $2' : ''} ORDER BY s.id`, [teamList, ...dateParams])).map(r => [r.id, r.finished_at]))
      scope.sales_fx_units = await remember(['cache-key-fx-units', teams], async () => (await rows(
        `SELECT id, version, rate, usd_rate, rates FROM crm_domain_salesexchangerate WHERE team_uuid = ANY($1::uuid[]) ORDER BY id`, [teamList]))
        .map(r => [r.id, r.version, r.rate, r.usd_rate, r.rates]))
      // ADR-0112: a typed cost added, edited or deleted changes the CPQC of the period.
      const { fingerprint: manual_fingerprint } = await import('./manual_ad_cost.js')
      scope.manual_costs = await remember(['cache-key-manual-costs', period_key], () => manual_fingerprint(teams, ...(range ?? [null, null])))
      scope.ads_codes = await remember(['cache-key-ads-codes'], async () => {
        const { fingerprint: code_fixes } = await import('./ads_code_fix.js')
        const { fingerprint: tabs } = await import('./report_tabs.js')
        return [(await rows('SELECT code, team_uuid, employee_uuid FROM crm_domain_adscodealias ORDER BY code', []))
          .map(r => [r.code, r.team_uuid, r.employee_uuid]), await code_fixes(), await tabs()] // ADR-0118, ADR-0122
      })
      if (query.report_source === 'facebook_sheet' || (request.path ?? '').includes('/reports/products/')) {
        const { allowed_team } = await import('./campaigns.js')
        const { dates } = await import('./sheet_metrics.js')
        const team = String(await allowed_team(ctx, query.team ?? null))
        const period = dates(query.from ?? null, query.to ?? null)
        const { version: reconciliation } = await import('./sales_reconciliation.js')
        scope.sales_reconciliation = await reconciliation(team, period)
        scope.sales_bindings = await remember(['cache-key-bindings', team], async () => (await rows(
          'SELECT * FROM crm_domain_webcakereportbinding WHERE team_uuid = $1 ORDER BY id', [team])))
        // Only non-PII calculation inputs. Include shipping and state,
        // not just row count, so corrections cannot keep a stale total.
        scope.sales_rows = await remember(['cache-key-sales-rows', team, period[0], period[period.length - 1]], () => sales_fingerprint({
          where: 'o.binding_id IN (SELECT id FROM crm_domain_webcakereportbinding WHERE team_uuid = $1) AND o.date BETWEEN $2 AND $3',
          params: [team, period[0], period[period.length - 1]],
        }))
      }
    }
    const { RATIO_VERSION } = await import('./report_ratios.js')
    const key = (share ? 'published-report:v3-team:' : 'published-report:v2:') + jsonKey([RATIO_VERSION, path, scope, kwargs])
    if (share) {
      const { remember_target } = await import('./report_warm.js')
      await remember_target(request, ctx)
    }
    const cache: DjangoCache = currentCache()
    const cached = (value: unknown) => respond(200, value, { 'Cache-Control': 'private, no-store' })
    let owns_lock = false
    try {
      let value = await cacheGet(key, cache)
      if (value !== undefined && value !== null) return cached(value)
      if (allow_stale) {
        const previous = await cacheGet(latest_key, cache)
        if (previous !== undefined && previous !== null) return cached({ ...previous, stale_report: true })
      }
      if (await cache.add(key + ':lock', 1, 10)) owns_lock = true
      else {
        const until = performance.now() + 2000
        while (performance.now() < until) {
          await sleep(50)
          value = await cacheGet(key, cache)
          if (value !== undefined && value !== null) return cached(value)
          // The builder finished without keeping a value (too large, an error): work it out here at once.
          if ((await cache.get(key + ':lock')) === null) break
        }
      }
    } catch {
      // An unavailable optimization never changes authorization.
    }
    let response: Out
    try {
      response = toOut(await call_method(method!, view, request))
      if (response.status === 200) {
        try {
          const encoded = encodeValue(response.body)
          if (Buffer.byteLength(encoded, 'utf8') <= max_bytes) {
            await cacheSet(key, response.body, ttl, cache, encoded)
            if (stale_ttl > 0) await cacheSet(latest_key, response.body, stale_ttl, cache, encoded)
          }
        } catch {
          // never fail a report on the cache
        }
      }
    } finally {
      // 18/12/2026: a lock left for its 10 s made every next reader wait 2 s when no value was kept.
      if (owns_lock) await cache.delete(key + ':lock').catch(() => undefined)
    }
    response.headers['Cache-Control'] = 'private, no-store'
    return response
  }

  return async function consistent(...args: any[]): Promise<Out> {
    const [view, request] = view_request(args)
    return report_snapshot(() => read(view, request))
  }
}

/** Only the explicitly versioned Facebook/Sheet report, not mutable CRUD reports. */
/** 18/12/2026: Thailand's month of the cost report is 2.5 MB; under the old 512 KB budget it was never kept, not even as
 * the viewer's last table, so every open worked it out again (3-4.6 s). */
export const STATISTICS_MAX_BYTES = 4 * 1024 * 1024

export function cached_statistics(method: ReportMethod): CachedMethod {
  // The key fingerprints every published input, so a longer ttl cannot serve old numbers.
  const cached = cached_report(method, { ttl: 600, shared: true, stale_ttl: STALE_SECONDS, stale_opt_in: true, max_bytes: STATISTICS_MAX_BYTES })
  return async function read(...args: any[]): Promise<Out> {
    const [view, request] = view_request(args)
    if ((query_params(request) ?? {}).report_source !== 'facebook_sheet') return toOut(await call_method(method, view, request))
    return cached(view, request)
  }
}
