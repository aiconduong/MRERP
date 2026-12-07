// crm_domain/schema.py — drf-spectacular extensions (OpenAPI only; no runtime behaviour).

export const SessionBridgeScheme = {
  target_class: 'crm_domain.identity.MRERPSessionBridge',
  name: 'MRERPLocalSession',
  get_security_definition: () => ({ type: 'apiKey', in: 'cookie', name: 'sessionid', description: 'Shared ERP native session (ADR-0069). Mutations require X-CSRFToken; CRM verifies current ERP scope over a signed internal bridge. Read scope never grants write capabilities.' }),
}

/** CRMSchema.get_operation: adds the period_closed 400 answer to month-bound POSTs. */
export function CRMSchema_get_operation(operation: any, method: string, path: string): any {
  if (operation && method === 'POST' && (path === '/api/v1/crm/facebook/fetches/' || (path.startsWith('/api/v1/crm/campaigns/') && (path.includes('collections') || path.includes('resets'))))) {
    operation.responses['400'] = {
      description: 'period_closed: Chỉ cập nhật tháng hiện tại (Asia/Ho_Chi_Minh). Historical GET remains available; no role override.',
      content: { 'application/json': { schema: { type: 'object', properties: {
        code: { type: 'string', example: 'period_closed' },
        detail: { type: 'string', example: 'Chỉ cập nhật tháng hiện tại' },
      } } } },
    }
  }
  return operation
}

/** CRMSchema.get_operation_id */
export function CRMSchema_get_operation_id(path: string, method: string): string {
  const parts = path.replace(/^\/+|\/+$/g, '').replace(/[{}]/g, '').replace(/\//g, '_')
  return `${parts}_${method.toLowerCase()}`
}

export const RankingSyncScheme = {
  target_class: 'crm_domain.ranking_sync.RankingServiceAuthentication',
  name: 'RankingSyncSignature',
  get_security_definition: () => ({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Dedicated read-only ranking signature; Ed25519, maximum 30 seconds, body/method/path bound. Production requires a one-use jti (ADR-0069).' }),
}

export const RewardsSessionScheme = { ...SessionBridgeScheme, target_class: 'crm_domain.identity.RewardsSessionBridge', name: 'MRERPRewardsSession' }

export const WebcakeWebhookScheme = {
  target_class: 'crm_domain.webcake_test.TestWebhookAuth',
  name: 'WebcakeConnectionKey',
  get_security_definition: () => ({ type: 'http', scheme: 'bearer', description: 'Dedicated Webcake connection key, scoped by server configuration. Never a user login token.' }),
}
