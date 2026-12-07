// Port of crm_domain/webcake_customer.py: read verified customer fields without rewriting webhook evidence.
import { isDict, pyStrip } from '../../../core/src/extra/crm-webcake-a-py.js'
import { normalize_phone } from './webcake_blacklist.js'

export function customer_data(payload: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = { ...payload }
  const fields = isDict(payload.fields) ? payload.fields : {}
  for (const key of ['full_name', 'phone_number']) {
    let value = Object.prototype.hasOwnProperty.call(payload, key) ? payload[key] : null
    if (value === null || value === undefined || (typeof value === 'string' && !pyStrip(value))) {
      value = Object.prototype.hasOwnProperty.call(fields, key) ? fields[key] : null
    }
    result[key] = typeof value === 'string' ? pyStrip(value) : ''
  }
  return result
}

export function customer_issue(payload: Record<string, any>): string {
  const data = customer_data(payload)
  if (!data.full_name) return 'missing_customer_name'
  try {
    normalize_phone(data.phone_number)
  } catch {
    return 'invalid_customer_phone'
  }
  return ''
}
