// crm_domain/identity.py under its Python names. The MRERP session bridge itself lives in
// ../platform/identity.ts (fetchContext, sessionBridge, rewardsBridge); this module adapts it.
import { type Ctx, ApiError, apiError } from '@mrerp/core'
import { crm, fetchContext, rewardsBridge, sessionBridge } from '../platform/identity.js'

/** IdentityUnavailable (APIException 503). */
export const IdentityUnavailable = (): ApiError => apiError(503, 'Chưa xác minh được phiên MRERP. Thử lại sau.', 'error')
export const isIdentityUnavailable = (e: unknown): boolean => e instanceof ApiError && e.status === 503

/**
 * NoRedirect: urllib redirect handler that refuses redirects. In Node, fetch(..., {redirect: 'manual'})
 * gives the same behaviour; a 3xx is then a non-2xx answer (Python: HTTPError -> IdentityUnavailable).
 */
export const NoRedirect = { redirect: 'manual' as const }

/** fetch_context(request, *, rewards=False) */
export async function fetch_context(request: Ctx, { rewards = false }: { rewards?: boolean } = {}): Promise<any> {
  return fetchContext(request, crm(request), { rewards })
}

/** MRERPSessionBridge.authenticate */
export const MRERPSessionBridge = sessionBridge
/** RewardsSessionBridge.authenticate */
export const RewardsSessionBridge = rewardsBridge

/**
 * The steps fetch_context runs on a fresh (non-rewards) context after history_unrestricted, in Python order:
 * ads_units.with_google_units (ADR-0108, errors ignored) then erp_ads_codes.sync_quietly (ADR-0121).
 * The integration pushes these into CrmConfig.contextEnrichers.
 */
export const context_enrichers: ((ctx: Ctx, data: any) => Promise<void>)[] = [
  async (_ctx, data) => {
    const { with_google_units } = await import('./ads_units.js')
    try { await with_google_units(data) } catch { /* a unit list is presentation; never block sign-in on it */ }
  },
  async (_ctx, data) => {
    const { sync_quietly } = await import('./erp_ads_codes.js')
    await sync_quietly(data)
  },
]
