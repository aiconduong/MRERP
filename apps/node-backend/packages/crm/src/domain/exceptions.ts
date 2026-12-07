// crm_domain/exceptions.py: every CRM error body is {"detail": "..."}; validation dicts/lists are flattened.
// The implementation lives in the platform (createApp errorBody); this keeps the Python name.
import type { ApiError } from '@mrerp/core'
import { crmErrorBody } from '../platform/identity.js'

/** crm_exception_handler(exc, context) -> the response body DRF would send. */
export function crm_exception_handler(exc: ApiError, _context?: unknown): unknown {
  return crmErrorBody(exc)
}
