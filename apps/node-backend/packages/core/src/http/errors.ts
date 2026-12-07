// DRF exceptions + MRERP config.exceptions.api_exception_handler, byte-for-byte in the JSON they produce.
import messages from '../drf-messages.vi.json' with { type: 'json' }

export const MSG = messages as Record<string, string>

/** DRF error "detail" data: a string, a list of strings or a {field: [messages]} object. */
export type ErrorData = string | string[] | Record<string, unknown>

export class ApiError extends Error {
  constructor(public status: number, public data: ErrorData, public code?: string, public headers: Record<string, string> = {}) {
    super(typeof data === 'string' ? data : JSON.stringify(data))
  }
}

const STATUS_CODES: Record<number, string> = { 400: 'validation_error', 401: 'not_authenticated', 403: 'permission_denied', 404: 'not_found', 409: 'conflict' }

/** DRF ValidationError(detail): strings become lists; dict values become lists of strings. */
export function validationError(detail: ErrorData): ApiError {
  const norm = (v: unknown): unknown => typeof v === 'string' ? [v] : Array.isArray(v) ? v.map(x => typeof x === 'object' && x !== null ? norm(x) : String(x)) : (typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(x)])) : [String(v)])
  return new ApiError(400, norm(detail) as ErrorData)
}
export const permissionDenied = (detail = MSG['exception.PermissionDenied'], code = 'permission_denied') => new ApiError(403, detail, code)
export const notAuthenticated = () => new ApiError(403, MSG['exception.NotAuthenticated'], 'not_authenticated')
export const notFound = (detail = MSG['exception.NotFound'], code = 'not_found') => new ApiError(404, detail, code)
export const methodNotAllowed = (method: string) => new ApiError(405, MSG['exception.MethodNotAllowed'].replace('{method}', method), 'method_not_allowed')
export const parseError = (detail = MSG['exception.ParseError']) => new ApiError(400, detail, 'parse_error')
/** A plain APIException subclass with its own status/code (e.g. Conflict 409). */
export const apiError = (status: number, detail: string, code?: string) => new ApiError(status, detail, code)

/** config.exceptions.api_exception_handler output. */
export function errorPayload(e: ApiError, correlationId: string) {
  const original = typeof e.data === 'string' ? { detail: e.data } : e.data
  const code = typeof e.data === 'string' && e.code ? e.code : (STATUS_CODES[e.status] ?? 'request_failed')
  let detail: string
  if (!Array.isArray(original) && 'detail' in original) detail = String(original.detail)
  else if (Array.isArray(original)) detail = original.map(String).join(' ')
  else detail = 'Dữ liệu gửi lên không hợp lệ.'
  const payload: Record<string, unknown> = { code, detail, correlation_id: correlationId }
  if (!Array.isArray(original) && !(Object.keys(original).length === 1 && 'detail' in original)) payload.errors = original
  return payload
}
