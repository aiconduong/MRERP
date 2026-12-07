// Port of config/exceptions.py: the ERP DRF exception handler ({code, detail, correlation_id, errors?}).
// The payload itself is core's errorPayload (identical rules); this module adds the security log line for 401/403.
import { ApiError, type Ctx, errorPayload } from '@mrerp/core'

const STATUS_CODES: Record<number, string> = { 400: 'validation_error', 401: 'not_authenticated', 403: 'permission_denied', 404: 'not_found', 409: 'conflict' }

/** _error_code(exc, response): the exception's own code when its detail is a string, else by status. */
export function _error_code(exc: ApiError): string {
  if (typeof exc.data === 'string' && exc.code) return exc.code
  return STATUS_CODES[exc.status] ?? 'request_failed'
}

/** _detail(data) */
export function _detail(data: unknown): string {
  if (data !== null && typeof data === 'object' && !Array.isArray(data) && 'detail' in data) return String((data as any).detail)
  if (data !== null && typeof data === 'object' && !Array.isArray(data)) return 'Dữ liệu gửi lên không hợp lệ.'
  if (Array.isArray(data)) return data.map(String).join(' ')
  return String(data)
}

/** security_logger = logging.getLogger("mrerp.security"); warnings go to stderr as one JSON line (no secrets). */
export const security_logger = {
  warning(message: string, extra: Record<string, unknown>) {
    console.warn(JSON.stringify({ level: 'WARNING', logger: 'mrerp.security', message, ...extra }))
  },
}

/** api_exception_handler(exc, context): use as createApp({ errorBody: api_exception_handler }). */
export function api_exception_handler(exc: ApiError, ctx: Ctx): Record<string, unknown> {
  const payload = errorPayload(exc, ctx.correlationId)
  if (exc.status === 401 || exc.status === 403) {
    const user = ctx.user
    security_logger.warning('Protected API request denied', {
      correlation_id: ctx.correlationId,
      actor_id: user?.isAuthenticated ? user.id : null,
      method: ctx.method ?? '',
      path: ctx.path ?? '',
      status_code: exc.status,
      error_code: payload.code,
    })
  }
  return payload
}
