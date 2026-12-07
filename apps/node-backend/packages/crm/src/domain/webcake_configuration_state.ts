// crm_domain/webcake_configuration_state.py — per-credential labels and revocation; ownership and report policy
// stay intact.
import { apiError } from '@mrerp/core'

export function state(row: { policy: any }, scope: string): Record<string, any> {
  return ((row.policy ?? {}).api_configurations ?? {})[scope] ?? {}
}

/** AuthenticationFailed (no authenticate header on CRM authenticators -> 403). */
export function require_active(row: { policy: any }, scope: string): void {
  if (state(row, scope).deleted_at) {
    throw apiError(403, 'Cấu hình API đã bị xóa.', 'webcake_configuration_deleted')
  }
}
