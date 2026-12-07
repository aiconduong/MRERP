// Port of identity_domain/service_signatures.py: purpose-bound CRM session bridge; verification never substitutes
// user auth. The verification itself is the platform's verifyServiceSignature (same claims, digest and nonce rules).
import { type Ctx, type Middleware, currentCache, respond } from '@mrerp/core'
import { type ErpConfig, verifyServiceSignature } from '../platform/identity.js'
import { settings } from '../config/settings.js'

export const PATHS = new Set(['/api/v1/integrations/crm/context/', '/api/v1/integrations/crm/rewards-context/'])

/**
 * verify(request): throws when the X-MRERP-Service signature is missing, invalid, expired, bound to another
 * request (method, full path, Cookie/X-CSRFToken/Origin/Referer headers, body) or replayed. Cache outages throw.
 */
export async function verify(request: Pick<Ctx, 'headers' | 'method' | 'fullPath' | 'rawBody'>): Promise<void> {
  const cfg = { crmBridgePublicKeysPath: settings().CRM_BRIDGE_PUBLIC_KEYS, cache: currentCache() } as ErpConfig
  await verifyServiceSignature(request as Ctx, cfg)
}

export const ServiceSignatureMiddleware: Middleware = async (ctx, next) => {
  if (settings().APP_ENV === 'production' && PATHS.has(ctx.path)) {
    try {
      await verify(ctx)
    } catch {
      return respond(403, { detail: 'Kênh xác thực không hợp lệ.', code: 'service_auth_failed' })
    }
  }
  return next()
}
