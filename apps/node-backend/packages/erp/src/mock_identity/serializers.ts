// Port of mock_identity/serializers.py. Request serializers become field parsers; response serializers document the
// JSON shapes (DRF only used them for the OpenAPI schema).
import { charField, validationError } from '@mrerp/core'

/** LoginRequestSerializer: username, password (write-only). */
export interface LoginRequest { username: string; password: string }

export interface DebugPersona { username: string; label: string }

/** DebugSwitchRequestSerializer(data).is_valid(raise_exception=True) */
export function DebugSwitchRequestSerializer(data: unknown): { username: string } {
  const errors: Record<string, unknown> = {}
  const username = charField(data, 'username', errors)
  if (Object.keys(errors).length) throw validationError(errors)
  return { username: username as string }
}

export interface LogoutResponse { logout_url?: string; detail?: string }

export interface SessionResponse {
  auth_method?: string
  csrf_cookie_name?: string
  debug_available?: boolean
  must_change_password?: boolean
  profile_confirmed?: boolean
  start_screen?: string
  authenticated: boolean
  username?: string
  employee_uuid?: string | null
  employee_code?: string | null
  display_name?: string
  rank?: string | null
  capabilities?: string[]
  product_entitlements?: string[]
  csrf_token?: string
  mock_identity?: boolean
  debug_personas?: DebugPersona[]
  can_view_as?: boolean
  view_as?: Record<string, unknown> | null
}
