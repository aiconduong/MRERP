// CRM request platform: crm_domain.identity (MRERP session bridge), crm_domain.exceptions, crm_config middleware
// (TeamUnitMiddleware) and the default permissions (IsAuthenticated + CRMHistoryPermission).
import { createHash, createPrivateKey, randomUUID, sign as signRaw } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { type ApiError, type Ctx, type Middleware, type Permission, apiError, isAuthenticated, permissionDenied } from '@mrerp/core'
import { unrestricted } from './history.js'
import { CRMHistoryPermission } from '../domain/history_access.js'

export interface CrmConfig {
  /** CRM_ENV */
  env: string
  /** MRERP_CONTEXT_URL (fixed path /api/v1/integrations/crm/context/) */
  contextUrl: string
  mrerpSessionCookieName: string
  mrerpCsrfCookieName: string
  /** CRM_BRIDGE_SIGNING_CONFIG: {"key_id": ..., "private_key_path": ...} */
  bridgeSigningConfigPath: string
  /**
   * Sends the context request to ERP. Default: HTTP (no redirects, 5 s timeout). Tests replace it.
   * Returns status and the parsed JSON body (or undefined when not JSON).
   */
  transport?: (url: string, init: { method: string; headers: Record<string, string> }) => Promise<{ status: number; body: any }>
  /**
   * Steps run on a fresh non-rewards context after validation (identity.py: history_unrestricted,
   * ads_units.with_google_units, erp_ads_codes.sync_quietly). Modules push their step here at registration.
   */
  contextEnrichers: ((ctx: Ctx, data: any) => Promise<void> | void)[]
  /** Other CRM_* / module settings read from the environment as in crm_config/settings.py. */
  extra: Record<string, string | undefined>
}

export const crm = (ctx: Ctx): CrmConfig => ctx.state.crm

/** AuthenticationFailed: DRF turns it into 403 for this authenticator (no WWW-Authenticate). */
const authFailed = (detail: string) => apiError(403, detail, 'authentication_failed')
const identityUnavailable = () => apiError(503, 'Chưa xác minh được phiên MRERP. Thử lại sau.', 'error')

function b64url(buf: Buffer) { return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }

/** crm_domain.service_signature.sign_context (EdDSA JWT, PyJWT layout). */
export function signContext(cfg: CrmConfig, headers: Record<string, string>, method: string, url: string, body = Buffer.alloc(0)): string {
  const config = JSON.parse(readFileSync(cfg.bridgeSigningConfigPath, 'utf8'))
  const issued = Math.floor(Date.now() / 1000)
  const raw = Buffer.concat([Buffer.from(['Cookie', 'X-CSRFToken', 'Origin', 'Referer'].map(k => headers[k] ?? '').join('\n') + '\n'), body])
  const header = { alg: 'EdDSA', kid: config.key_id, typ: 'JWT' }
  const payload = { iss: 'mrecrm-session', aud: 'mrerp-session-context', iat: issued, exp: issued + 30, jti: randomUUID(), method, target: new URL(url).pathname, digest: createHash('sha256').update(raw).digest('hex') }
  const input = `${b64url(Buffer.from(JSON.stringify(header)))}.${b64url(Buffer.from(JSON.stringify(payload)))}`
  const sig = signRaw(null, Buffer.from(input), createPrivateKey(readFileSync(config.private_key_path)))
  return `${input}.${b64url(sig)}`
}

async function httpTransport(url: string, init: { method: string; headers: Record<string, string> }) {
  const r = await fetch(url, { method: init.method, headers: init.headers, redirect: 'manual', signal: AbortSignal.timeout(5000), body: init.method === 'POST' ? '' : undefined })
  const text = await r.text()
  let body: any
  try { body = JSON.parse(text) } catch { body = undefined }
  return { status: r.status, body }
}

/** Python http.cookies.SimpleCookie.load, enough for cookie headers browsers send. */
function parseCookieHeader(header: string): Map<string, string> | null {
  const out = new Map<string, string>()
  for (const part of header.split(';')) {
    const t = part.trim()
    if (!t) continue
    const i = t.indexOf('=')
    if (i <= 0) continue
    const k = t.slice(0, i).trim(), v = t.slice(i + 1).trim().replace(/^"(.*)"$/, '$1')
    if (!/^[\w!#$%&'*+\-.^`|~]+$/.test(k)) return null
    if (!out.has(k)) out.set(k, v)
  }
  return out
}

/** ADR-0167: the one write a CRM viewer may have, and only for the Teams ERP lists in camp_rule_teams (Kế toán, admin). */
const CAMP_RULES_PATH = '/api/v1/crm/campaigns/name-rules/'

const ROLES = new Set(['ceo', 'leader', 'accountant', 'ads', 'viewer'])

/** crm_domain.identity.fetch_context */
export async function fetchContext(ctx: Ctx, cfg: CrmConfig, { rewards = false } = {}): Promise<any> {
  const jar = parseCookieHeader(ctx.headers.cookie ?? '')
  if (!jar) throw authFailed('Phiên đăng nhập không hợp lệ.')
  if (!jar.has(cfg.mrerpSessionCookieName)) throw authFailed('Đăng nhập MRERP để tiếp tục.')
  const cookies = [cfg.mrerpSessionCookieName, cfg.mrerpCsrfCookieName].filter(k => jar.has(k)).map(k => `${k}=${jar.get(k)}`).join('; ')
  const headers: Record<string, string> = { Cookie: cookies, Accept: 'application/json' }
  for (const [key, h] of [['X-CSRFToken', 'x-csrftoken'], ['Origin', 'origin'], ['Referer', 'referer']] as const) if (ctx.headers[h]) headers[key] = ctx.headers[h]!
  const method = ['GET', 'HEAD', 'OPTIONS'].includes(ctx.method) ? 'GET' : 'POST'
  let url = cfg.contextUrl
  if (rewards) url = url.slice(0, url.lastIndexOf('/context/')) + '/rewards-context/'
  if (cfg.env === 'production') {
    try { headers['X-MRERP-Service'] = signContext(cfg, headers, method, url) } catch { throw identityUnavailable() }
  }
  let res: { status: number; body: any }
  try { res = await (cfg.transport ?? httpTransport)(url, { method, headers }) } catch { throw identityUnavailable() }
  if (res.status === 401 || res.status === 403) {
    const denial = res.body && typeof res.body === 'object' ? res.body : {}
    if (['not_authenticated', 'authentication_failed'].includes(denial.code) || res.status === 401) {
      throw authFailed('Phiên đăng nhập đã hết hiệu lực. Vui lòng đăng nhập lại; bộ lọc báo cáo được giữ nguyên.')
    }
    if (method === 'POST' && String(denial.detail ?? '').startsWith('CSRF Failed')) throw permissionDenied('Chưa xác minh được thao tác. Tải lại trang rồi thử lại.')
    // ADR-0166: CEO/Admin paused CRM; say so instead of sending people to check their rights.
    if (denial.code === 'crm_paused') throw permissionDenied('CRM tạm khóa', 'crm_paused')
    throw permissionDenied('ERP từ chối quyền truy cập CRM. Kiểm tra quyền CRM và trạng thái nhân sự của tài khoản hiện tại.')
  }
  if (res.status < 200 || res.status >= 300 || res.body === undefined) throw identityUnavailable()
  const data = res.body
  const roles = rewards ? new Set(['rewards_reader']) : ROLES
  if (!data || typeof data !== 'object' || Array.isArray(data) || !roles.has(data.role) || !data.employee_uuid || !Array.isArray(data.teams) || !Array.isArray(data.employees)) throw identityUnavailable()
  if (rewards && data.purpose !== 'rewards_leaderboard') throw identityUnavailable()
  if (!rewards) {
    data.history_unrestricted = unrestricted(data)
    for (const step of cfg.contextEnrichers) {
      try { await step(ctx, data) } catch { /* presentation-only steps never block sign-in (identity.py) */ }
    }
  }
  const camp_rules_only = data.role === 'viewer' && ctx.path === CAMP_RULES_PATH && Array.isArray(data.camp_rule_teams) && data.camp_rule_teams.length > 0
  if (!rewards && method === 'POST' && data.team_read_access && !camp_rules_only) {
    // Broader read access never grants mutation access.
    if (data.role === 'viewer') throw permissionDenied('Chỉ có quyền xem dữ liệu CRM.')
    data.teams = data.write_teams ?? []
    const ids = new Set(data.teams.map((t: any) => t.uuid))
    for (const key of ['employees', 'performance_employees', 'former_employees']) data[key] = (data[key] ?? []).filter((e: any) => ids.has(e.team_uuid))
    data.team_read_access = false
    data.company_scope = (data.company_scope ?? false) && ['ceo', 'accountant'].includes(data.role)
  }
  return data
}

function bridgeUser(data: any) {
  return { isAuthenticated: true as const, id: data.employee_uuid, perms: new Set<string>(), hasPerm: () => false, context: data } as any
}

/** MRERPSessionBridge */
export const sessionBridge = async (ctx: Ctx) => {
  const data = await fetchContext(ctx, crm(ctx))
  ctx.user = bridgeUser(data)
  ctx.auth = data
}

/** RewardsSessionBridge */
export const rewardsBridge = async (ctx: Ctx) => {
  const data = await fetchContext(ctx, crm(ctx), { rewards: true })
  ctx.user = bridgeUser(data)
  ctx.auth = data
}

/** crm_domain.exceptions.crm_exception_handler: always {"detail": "..."}; validation dicts flattened. */
export function crmErrorBody(e: ApiError): unknown {
  const data = e.data
  if (typeof data === 'string') return { detail: data }
  if (!Array.isArray(data) && 'detail' in data) return data
  const message = (v: unknown): string => Array.isArray(v) ? v.map(message).join('; ') : v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}: ${message(x)}`).join('; ') : String(v)
  return { detail: message(data) }
}

/** crm_domain.ads_units.TeamUnitMiddleware: "team=<uuid>:FB" -> team=<uuid>&unit=FB. */
export const teamUnit: Middleware = (ctx, next) => {
  const raw = ctx.query.team ?? ''
  if (raw.includes(':')) {
    const i = raw.indexOf(':'), team = raw.slice(0, i), unit = raw.slice(i + 1)
    ctx.query.team = team
    if (unit && !ctx.query.unit) ctx.query.unit = unit
  }
  return next()
}

export function crmMiddleware(cfg: CrmConfig): Middleware[] {
  return [(ctx, next) => { ctx.state.crm = cfg; return next() }, teamUnit]
}

// REST_FRAMEWORK DEFAULT_PERMISSION_CLASSES: IsAuthenticated, crm_domain.history_access.CRMHistoryPermission (runtime clock + currentDb()).
export const crmDefaultPermissions: Permission[] = [isAuthenticated, CRMHistoryPermission]
