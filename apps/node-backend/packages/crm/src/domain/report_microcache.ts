// crm_domain/report_microcache.py — 26/11/2026 (user: "làm cả 3", after the production load test): a short answer
// cache for report reads.
//
// A viewer clicking between report tabs asks the same report and freshness again within seconds; each answer cost
// 0.2-0.7 s of a worker just to re-check the data fingerprint. Within a few seconds the same request is answered from
// this cache. The key is the path, every query parameter and the viewer's whole authorized ERP context, so a cached
// answer is only ever served to the same scope that produced it. Only 200 answers are kept; `X-Report-Fresh: 1`
// (the client asking for a rebuilt report) always bypasses it. Data published meanwhile shows up after at most
// `seconds`.
//
// `@micro_cached(seconds=10)` -> `micro_cached(10)(handler)`; the handler takes the request (Ctx) and returns data or Out.
import { Out, currentDb } from '@mrerp/core'
import { pyJsonDumps, sha256hex } from '../../../core/src/extra/crm-cpqc-py.js'
import { cacheGet, cacheSet, encodeValue, header, reportCacheEnabled } from '../../../core/src/extra/crm-reports-py.js'
import { type ReportMethod, type ReportRequest, call_method, query_params, view_request } from './report_cache.js'

export const MAX_BYTES = 4 * 1024 * 1024
export const KEPT_HEADERS = ['Cache-Control'] as const

async function one(sql: string): Promise<Record<string, any>> {
  return (await currentDb().query(sql)).rows[0]
}

/** Cheap change detector: a publication, catalog, rate, Google read or Ads code change makes a new key, so newly
 * published data is never hidden behind this cache (the report then answers stale/fresh exactly as before). */
export async function stamp(team: string, start: unknown, end: unknown): Promise<unknown[]> {
  const { data_stamp } = await import('./report_warm.js')
  const first = await data_stamp(team, start, end)
  return [first,
    (await currentDb().query(`SELECT count(s.id)::int AS n, max(s.finished_at) AS f FROM crm_domain_googleadssync s
      JOIN crm_domain_googleadsaccount a ON a.uuid = s.account_id JOIN crm_domain_googleadsconnection n ON n.uuid = a.connection_id
      WHERE n.team_uuid = $1 AND s.state = 'ok'`, [team])).rows[0],
    await one('SELECT count(uuid)::int AS n, max(created_at) AS c FROM crm_domain_adscodealias'),
    await one('SELECT count(uuid)::int AS n, max(created_at) AS c FROM crm_domain_adscodefix'), // ADR-0118 (undo lowers the count)
    await one('SELECT count(uuid)::int AS n, max(created_at) AS c FROM crm_domain_reporttab')] // ADR-0122
}

const toOut = (result: unknown): Out => (result instanceof Out ? result : new Out(200, result))
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export function micro_cached(seconds = 10) {
  return function decorate(method: ReportMethod) {
    return async function get(...args: any[]): Promise<Out> {
      const [view, request] = view_request(args) as [any, ReportRequest & { queryList?: (k: string) => string[] }]
      const headers = request.headers ?? {}
      const query = query_params(request) ?? {}
      if (!reportCacheEnabled() || header(headers, 'X-Report-Fresh') === '1' || !(query.team && query.from && query.to)) {
        return toOut(await call_method(method, view, request))
      }
      let data: unknown
      try {
        data = await stamp(query.team, query.from, query.to)
      } catch {
        return toOut(await call_method(method, view, request)) // invalid period: the view answers its own error
      }
      const params = Object.keys(query).sort(cmp).map(k => [k, [...(request.queryList ? request.queryList(k) : [query[k]])].sort(cmp)])
      const raw = pyJsonDumps([request.path ?? '', params, request.params ?? {}, request.auth, header(headers, 'X-Report-Stale') ?? '', data], { sort_keys: true })
      const key = 'report-micro:v1:' + sha256hex(raw)
      let hit: any
      try {
        hit = await cacheGet(key)
      } catch {
        hit = undefined
      }
      if (hit !== undefined && hit !== null) return new Out(200, hit.data, { ...hit.headers })
      const response = await call_method(method, view, request)
      const out = toOut(response)
      if (out.status === 200 && out.kind === 'json') {
        try {
          if (Buffer.byteLength(encodeValue(out.body), 'utf8') <= MAX_BYTES) {
            const kept: Record<string, string> = {}
            for (const h of KEPT_HEADERS) {
              const found = Object.entries(out.headers).find(([k]) => k.toLowerCase() === h.toLowerCase())
              if (found) kept[h] = found[1]
            }
            await cacheSet(key, { data: out.body, headers: kept }, seconds)
          }
        } catch {
          // a cache problem never breaks the report
        }
      }
      return out
    }
  }
}
