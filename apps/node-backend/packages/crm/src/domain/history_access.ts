// crm_domain/history_access.py: viewer calendar policy only; never changes ingestion, retention or source money.
// Same rules as ../platform/history.ts, but on the runtime clock (now()) and currentDb() so frozen test clocks
// and transactions apply. visible() returns a SQL condition instead of a filtered queryset.
import { type Ctx, type Permission, currentDb, notFound, now, permissionDenied, validationError } from '@mrerp/core'
import { unrestricted as platformUnrestricted, window as platformWindow } from '../platform/history.js'

export const ZONE = 'Asia/Ho_Chi_Minh'

export function unrestricted(ctx: any): boolean {
  // company_scope comes from authenticated ERP Backoffice/CEO scope, not names.
  return platformUnrestricted(ctx)
}

export function window(ctx: any): { unrestricted: boolean; timezone: string; current_month: string; min: string | null; max: string | null } {
  return platformWindow(ctx, now())
}

/** Python date.fromisoformat (YYYY-MM-DD or YYYYMMDD) -> ISO date, or null when invalid. */
function fromisoformat(raw: string): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(raw)
  if (!m) return null
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() + 1 !== +m[2] || d.getUTCDate() !== +m[3] || +m[1] < 1) return null
  return `${m[1]}-${m[2]}-${m[3]}`
}

export function validate(ctx: any, params: Record<string, unknown>): void {
  const bounds = window(ctx)
  if (bounds.unrestricted) return
  for (const key of ['from', 'to', 'date', 'day', 'date_from', 'date_to', 'month']) {
    const raw = params?.[key]
    if (!raw) continue
    const value = fromisoformat(key === 'month' ? String(raw) + '-01' : String(raw))
    if (value === null) throw validationError('Ngày lọc không hợp lệ.')
    if (!(bounds.min! <= value && value <= bounds.max!)) {
      throw permissionDenied('Chỉ xem tháng hiện tại và hai tháng trước.', 'history_period_forbidden')
    }
  }
}

/**
 * visible(qs, ctx, field='date', *, fallback=None) as a SQL condition on the caller's row:
 * `field` within [min, max], or (with fallback) field NULL and the fallback timestamp's Asia/Ho_Chi_Minh day within.
 * `field`/`fallback` are SQL column expressions (qualify them with the caller's alias when joining).
 */
export function visible(_qs: unknown, ctx: any, field = 'date', { fallback }: { fallback?: string | null } = {}): string {
  const bounds = window(ctx)
  if (bounds.unrestricted) return 'TRUE'
  const range = `'${bounds.min}'::date AND '${bounds.max}'::date`
  const allowed = `(${field} BETWEEN ${range})`
  if (!fallback) return allowed
  return `(${allowed} OR (${field} IS NULL AND (${fallback} AT TIME ZONE '${ZONE}')::date BETWEEN ${range}))`
}

const PREFIXES = ['reports/', 'performance/', 'orders/', 'costs/', 'exports/orders/', 'exports/costs/',
  'campaigns/', 'cpqc/', 'facebook/fetches/', 'webcake/review/', 'company-orders/review/']

/** CRMHistoryPermission.has_permission */
export const CRMHistoryPermission: Permission = async (request: Ctx) => {
  const ctx = request.auth
  if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx) || unrestricted(ctx) || !['GET', 'HEAD'].includes(request.method)) return
  const path = request.path.startsWith('/api/v1/crm/') ? request.path.slice('/api/v1/crm/'.length) : request.path
  if (!PREFIXES.some(p => path.startsWith(p))) return
  validate(ctx, request.query)
  // Provenance URLs must not bypass calendar scope by guessing a job UUID.
  const uid = request.params?.uuid
  if (uid && path.startsWith('performance/')) {
    const row = (await currentDb().query<{ date: string }>('SELECT date FROM crm_domain_performancesummary WHERE uuid = $1 LIMIT 1', [uid])).rows[0]
    if (row) {
      try { validate(ctx, { date: row.date }) } catch (e: any) { if (e?.status === 403) throw notFound(); throw e }
    }
  }
  if (uid && (path.startsWith('campaigns/resets/') || path.startsWith('facebook/fetches/'))) {
    const table = path.startsWith('campaigns/') ? 'crm_domain_campaignreset' : 'crm_domain_facebookfetch'
    const row = (await currentDb().query<{ date_from: string; date_to: string }>(`SELECT date_from, date_to FROM ${table} WHERE uuid = $1 LIMIT 1`, [uid])).rows[0]
    if (row) {
      try { validate(ctx, row) } catch (e: any) { if (e?.status === 403) throw notFound(); throw e }
    }
  }
}
