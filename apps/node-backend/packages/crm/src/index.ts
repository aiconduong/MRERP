// CRM modules registered by services/crm-api (crm_config/urls.py -> crm_domain/urls.py).
import type { App } from '@mrerp/core'
import type { CrmConfig } from './platform/identity.js'
import { context_enrichers } from './domain/identity.js'
import { register as crm_urls } from './domain/urls.js'
export { crmMiddleware, crmErrorBody, crmDefaultPermissions, sessionBridge, rewardsBridge, fetchContext } from './platform/identity.js'
export type { CrmConfig } from './platform/identity.js'

/**
 * identity.fetch_context steps after history_unrestricted (ads_units.with_google_units, erp_ads_codes.sync_quietly).
 * The middleware reads config.contextEnrichers per request, so installing them here reaches every request.
 */
export function install_context_enrichers(_app: App, config: CrmConfig): void {
  for (const step of context_enrichers) if (!config.contextEnrichers.includes(step)) config.contextEnrichers.push(step)
}

/** crm_config/urls.py: healthz/ and crm_domain/urls.py under api/v1/crm/, in urls.py order (domain/urls.ts). */
export { crm_urls }

export const modules: ((app: App, config: CrmConfig) => void)[] = [install_context_enrichers, crm_urls]
