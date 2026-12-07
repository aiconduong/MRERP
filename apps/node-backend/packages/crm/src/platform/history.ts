// crm_domain.history_access: viewer calendar policy (current month + two previous) for non-CEO/accountant roles.
import { type Ctx, type Permission, apiError, notFound, permissionDenied, validationError } from '@mrerp/core'

const pad = (n: number) => String(n).padStart(2, '0')

export function unrestricted(ctx: any): boolean {
  return ctx?.history_unrestricted === true || ctx?.company_scope === true || ['ceo', 'accountant'].includes(ctx?.role)
}

/** Today in Asia/Ho_Chi_Minh (+07:00, no DST). */
export function todayVN(now = new Date()): { y: number; m: number; d: number; iso: string } {
  const t = new Date(now.getTime() + 7 * 3600_000)
  const y = t.getUTCFullYear(), m = t.getUTCMonth() + 1, d = t.getUTCDate()
  return { y, m, d, iso: `${y}-${pad(m)}-${pad(d)}` }
}

export function window(ctx: any, now = new Date()) {
  const today = todayVN(now)
  const free = unrestricted(ctx)
  const idx = today.y * 12 + today.m - 1 - 2
  const minY = Math.floor(idx / 12), minM = (idx % 12) + 1
  const last = new Date(Date.UTC(today.y, today.m, 0)).getUTCDate()
  return {
    unrestricted: free, timezone: 'Asia/Ho_Chi_Minh', current_month: `${today.y}-${pad(today.m)}`,
    min: free ? null : `${minY}-${pad(minM)}-01`,
    max: free ? null : `${today.y}-${pad(today.m)}-${pad(last)}`,
  }
}

/** Python date.fromisoformat for YYYY-MM-DD (also accepts YYYYMMDD like Python 3.11+). */
function isoDate(raw: string): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(raw)
  if (!m) return null
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() + 1 !== +m[2] || d.getUTCDate() !== +m[3]) return null
  return `${m[1]}-${m[2]}-${m[3]}`
}

export function validate(ctx: any, params: Record<string, unknown>) {
  const b = window(ctx)
  if (b.unrestricted) return
  for (const key of ['from', 'to', 'date', 'day', 'date_from', 'date_to', 'month']) {
    const raw = params[key]
    if (!raw) continue
    const value = isoDate(key === 'month' ? `${raw}-01` : String(raw))
    if (!value) throw validationError('Ngày lọc không hợp lệ.')
    if (!(b.min! <= value && value <= b.max!)) throw permissionDenied('Chỉ xem tháng hiện tại và hai tháng trước.', 'history_period_forbidden')
  }
}

/** history_access.visible as a SQL condition: `${field} BETWEEN min AND max` (with the received-day fallback). */
export function visibleSql(ctx: any, field = 'date', fallback?: string): string {
  const b = window(ctx)
  if (b.unrestricted) return 'TRUE'
  const range = `'${b.min}'::date AND '${b.max}'::date`
  if (!fallback) return `(${field} BETWEEN ${range})`
  return `((${field} BETWEEN ${range}) OR (${field} IS NULL AND (${fallback} AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN ${range}))`
}

const PREFIXES = ['reports/', 'performance/', 'orders/', 'costs/', 'exports/orders/', 'exports/costs/', 'campaigns/', 'cpqc/', 'facebook/fetches/', 'webcake/review/', 'company-orders/review/']

/** CRMHistoryPermission */
export const historyPermission: Permission = async (ctx: Ctx) => {
  const c = ctx.auth
  if (!c || typeof c !== 'object' || unrestricted(c) || !['GET', 'HEAD'].includes(ctx.method)) return
  const path = ctx.path.replace(/^\/api\/v1\/crm\//, '')
  if (!PREFIXES.some(p => path.startsWith(p))) return
  validate(c, ctx.query)
  const uid = ctx.params.uuid
  if (uid && path.startsWith('performance/')) {
    const row = (await ctx.db.query<{ date: string }>('SELECT date FROM crm_domain_performancesummary WHERE uuid = $1', [uid])).rows[0]
    if (row) { try { validate(c, { date: row.date }) } catch { throw notFound() } }
  }
  if (uid && (path.startsWith('campaigns/resets/') || path.startsWith('facebook/fetches/'))) {
    const table = path.startsWith('campaigns/') ? 'crm_domain_campaignreset' : 'crm_domain_facebookfetch'
    const row = (await ctx.db.query<{ date_from: string; date_to: string }>(`SELECT date_from, date_to FROM ${table} WHERE uuid = $1`, [uid])).rows[0]
    if (row) { try { validate(c, row) } catch { throw notFound() } }
  }
}

void apiError
