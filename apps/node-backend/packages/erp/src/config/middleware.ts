// Port of config/middleware.py plus the ERP MIDDLEWARE chain of config/settings.py built from the ported modules.
// createApp already generates request.correlation_id (ctx.correlationId) and sends X-Correlation-ID on every
// response, so CorrelationIdMiddleware only re-states the header.
import { djangoSession, type Middleware } from '@mrerp/core'
import type { ErpConfig } from '../platform/identity.js'
import { ServiceSignatureMiddleware } from '../identity_domain/service_signatures.js'
import { NativeSessionMiddleware } from '../identity_domain/native.js'
import { ViewAsMiddleware } from '../identity_domain/view_as.js'
import { IdentityMiddleware } from '../identity_domain/sessions.js'

export const CorrelationIdMiddleware: Middleware & { header_name: string } = Object.assign(
  async (ctx: Parameters<Middleware>[0], next: Parameters<Middleware>[1]) => {
    const response = await next()
    response.headers['x-correlation-id'] = ctx.correlationId
    return response
  },
  { header_name: 'X-Correlation-ID' },
)

/**
 * settings.MIDDLEWARE as Node middleware, in the same order:
 * CorrelationId -> Session + Authentication -> ServiceSignature -> NativeSession -> ViewAs -> Identity (OIDC).
 * Security/Common/Csrf/Messages/XFrameOptions are handled by createApp. The first entry puts the ErpConfig on
 * ctx.state.erp for platform helpers (erp(ctx)).
 */
export function erp_middleware(cfg: ErpConfig): Middleware[] {
  const config: Middleware = (ctx, next) => { ctx.state.erp = cfg; return next() }
  return [config, CorrelationIdMiddleware, djangoSession, ServiceSignatureMiddleware, NativeSessionMiddleware, ViewAsMiddleware, IdentityMiddleware]
}
