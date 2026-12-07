// crm_domain/report_warm.py — keep recently viewed Team reports warm in the shared report cache (ADR-0081).
//
// Readers' requests record which report pages were viewed (path, parameters and the viewer's own authenticated
// scope). A background loop re-requests exactly those pages through the normal cached views after published data
// changes, so the next viewer with the same scope reads a ready result. The loop never serves anything itself: a viewer
// only gets a result whose key matches their own authorized scope and current data.
import { Out, currentCache, currentDb, localDate, now } from '@mrerp/core'
import { pyJsonDumps, sha256hex } from '../../../core/src/extra/crm-cpqc-py.js'
import { urlencode } from '../../../core/src/extra/crm-facebook-helpers.js'
import { cacheGet, cacheSet, pyJsonValue, reportCacheEnabled } from '../../../core/src/extra/crm-reports-py.js'
import type { ReportRequest } from './report_cache.js'

export const TARGETS_KEY = 'report-warm:targets:v1'
export const STAMPS_KEY = 'report-warm:stamps:v1'
export const LOCK_KEY = 'report-warm:lock'
export const KEEP_SECONDS = 24 * 3600
export const MAX_TARGETS = 60
export const TOUCH_SECONDS = 60
export const WARM_PATHS = ['/api/v1/crm/reports/products/', '/api/v1/crm/reports/'] as const

export function _digest(value: unknown): string {
  return sha256hex(pyJsonDumps(pyJsonValue(value), { sort_keys: true }))
}

const time = () => now().getTime() / 1000

/** Best effort; a cache problem never affects the report request. */
export async function remember_target(request: ReportRequest, ctx: any): Promise<void> {
  try {
    const path = request.path ?? ''
    if (!(WARM_PATHS as readonly string[]).includes(path)) return
    const { UI_ONLY_PARAMS } = await import('./report_cache.js')
    const params: Record<string, string> = {}
    for (const [k, v] of Object.entries(request.query ?? {})) if (!UI_ONLY_PARAMS.has(k)) params[k] = v
    if (!params.team || !params.from || !params.to) return
    if (path === '/api/v1/crm/reports/' && params.report_source !== 'facebook_sheet') return
    const ctx_id = _digest(ctx)
    const ident = _digest([path, Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)), ctx_id])
    const t = time()
    const targets: Record<string, any> = (await cacheGet(TARGETS_KEY)) || {}
    if (t - (targets[ident]?.seen ?? 0) < TOUCH_SECONDS) return
    await cacheSet('report-warm:ctx:' + ctx_id, ctx, KEEP_SECONDS)
    targets[ident] = { path, params, ctx: ctx_id, seen: t }
    const fresh = Object.entries(targets).filter(([, x]) => t - x.seen < KEEP_SECONDS)
      .sort((a, b) => b[1].seen - a[1].seen).slice(0, MAX_TARGETS)
    await cacheSet(TARGETS_KEY, Object.fromEntries(fresh), KEEP_SECONDS)
  } catch {
    // best effort
  }
}

async function one(sql: string, params: unknown[]): Promise<Record<string, any>> {
  return (await currentDb().query(sql, params)).rows[0]
}

/** Cheap change detector for one Team/period. It only decides when to re-warm;
 * the report key itself still fingerprints every input exactly. */
export async function data_stamp(team: string, start: unknown, end: unknown): Promise<string> {
  const { dates } = await import('./sheet_metrics.js')
  const period = dates(start, end)
  const first = period[0], last = period[period.length - 1]
  const { version } = await import('./sales_reconciliation.js')
  return _digest([
    localDate(now()),
    await one(`SELECT count(c.id)::int AS n, max(r.finished_at) AS r, max(r.fetched_at) AS f FROM crm_domain_campaigncoverage c
      JOIN crm_domain_campaignaccount a ON a.uuid = c.account_id JOIN crm_domain_campaignconnection n ON n.uuid = a.connection_id
      JOIN crm_domain_campaignreset r ON r.uuid = c.reset_id WHERE n.team_uuid = $1 AND c.date BETWEEN $2 AND $3`, [team, first, last]),
    await one(`SELECT count(c.id)::int AS n, max(r.finished_at) AS r FROM crm_domain_employeecampaigncoverage c
      JOIN crm_domain_campaignaccount a ON a.uuid = c.account_id JOIN crm_domain_campaignconnection n ON n.uuid = a.connection_id
      JOIN crm_domain_campaignreset r ON r.uuid = c.reset_id WHERE n.team_uuid = $1 AND c.date BETWEEN $2 AND $3`, [team, first, last]),
    await one(`SELECT count(d.id)::int AS n, max(b.committed_at) AS b FROM crm_domain_sheetday d
      JOIN crm_domain_importbatch b ON b.uuid = d.batch_id WHERE d.team_uuid = $1 AND d.date BETWEEN $2 AND $3`, [team, first, last]),
    await one(`SELECT count(uuid)::int AS n, max(committed_at) AS c FROM crm_domain_cpqcpolicy
      WHERE team_uuid = $1 AND committed_at IS NOT NULL`, [team]),
    await one(`SELECT count(a.uuid)::int AS n, max(n.revision) AS r, count(a.uuid) FILTER (WHERE a.available)::int AS a
      FROM crm_domain_campaignaccount a JOIN crm_domain_campaignconnection n ON n.uuid = a.connection_id WHERE n.team_uuid = $1`, [team]),
    await one(`SELECT count(id)::int AS n, max(id) AS u FROM crm_domain_webcakereportbinding WHERE team_uuid = $1`, [team]),
    await one(`SELECT count(o.id)::int AS n, max(o.updated_at) AS u, sum(o.revision)::int AS r FROM crm_domain_webcakereportorder o
      JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id WHERE b.team_uuid = $1 AND o.date BETWEEN $2 AND $3`, [team, first, last]),
    await version(team, period),
    await one('SELECT sum(version)::int AS v, count(id)::int AS n FROM crm_domain_salesexchangerate WHERE team_uuid = $1', [team]),
    await one('SELECT sum(version)::int AS v, count(uuid)::int AS n FROM crm_domain_productreference WHERE team_uuid = $1', [team]),
  ])
}

function _request(target: any, ctx: any): ReportRequest & { queryList(k: string): string[] } {
  const path: string = target.path
  const params: Record<string, string> = { ...target.params }
  const query = urlencode(Object.fromEntries(Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))))
  return {
    auth: ctx, query: params, queryList: (k: string) => (k in params ? [params[k]] : []), path,
    headers: { 'X-Report-Fresh': '1' }, fullPath: path + '?' + query, params: {},
  }
}

/** Re-request every recently viewed page whose Team data changed. Returns pages warmed. */
export async function warm_once(log: ((msg: string) => void) | null = null): Promise<number> {
  if (!reportCacheEnabled()) return 0
  const cache = currentCache()
  if (!(await cache.add(LOCK_KEY, 1, 600))) return 0
  let warmed = 0
  try {
    const { ProductReportView } = await import('./product_report.js')
    const { ReportsView } = await import('./views.js')
    const targets: Record<string, any> = (await cacheGet(TARGETS_KEY)) || {}
    const stamps: Record<string, string> = (await cacheGet(STAMPS_KEY)) || {}
    const t = time()
    const groups = new Map<string, { team: string; start: string; end: string; items: any[] }>()
    for (const [, target] of Object.entries(targets).sort((a, b) => b[1].seen - a[1].seen)) {
      if (t - target.seen >= KEEP_SECONDS) continue
      const p = target.params
      const k = JSON.stringify([p.team, p.from, p.to])
      if (!groups.has(k)) groups.set(k, { team: p.team, start: p.from, end: p.to, items: [] })
      groups.get(k)!.items.push(target)
    }
    for (const { team, start, end, items } of groups.values()) {
      let stamp: string
      try {
        stamp = await data_stamp(team, start, end)
      } catch {
        continue
      }
      const group_key = `${team}/${start}/${end}`
      if (stamps[group_key] === stamp) continue
      let complete = true
      for (const target of items) {
        const ctx = await cacheGet('report-warm:ctx:' + target.ctx)
        if (ctx === undefined || ctx === null) continue
        const view = String(target.path).endsWith('/products/') ? ProductReportView : ReportsView
        const started = performance.now()
        let ok: boolean
        try {
          const response = await (view as any).methods.get(_request(target, ctx))
          ok = (response instanceof Out ? response.status : 200) === 200
        } catch {
          ok = false // Permission or validation now refuses this scope: nothing is warmed.
        }
        complete = complete && ok
        warmed += Number(ok)
        if (log) {
          log(`report_warm team=${String(team).slice(0, 8)} path=${String(target.path).slice(-10)} ok=${ok ? 'True' : 'False'} ` +
            `seconds=${((performance.now() - started) / 1000).toFixed(2)}`)
        }
      }
      if (complete) stamps[group_key] = stamp
    }
    await cacheSet(STAMPS_KEY, stamps, KEEP_SECONDS)
  } finally {
    await cache.delete(LOCK_KEY)
  }
  return warmed
}
