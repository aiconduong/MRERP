// crm_domain/renderers.py — CRMJSONRenderer: DRF JSON with Decimal values written as str(Decimal).
import { renderJson } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'

/** DecimalEncoder.default: Decimal -> str(Decimal). */
export function DecimalEncoder_default(obj: unknown): unknown {
  if (obj instanceof PyDecimal) return obj.toString()
  throw new TypeError(`Object of type ${typeof obj} is not JSON serializable`)
}

const replaceDecimals = (v: unknown): unknown => {
  if (v instanceof PyDecimal) return v.toString()
  if (Array.isArray(v)) return v.map(replaceDecimals)
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, replaceDecimals(x)]))
  }
  return v
}

/** CRMJSONRenderer.render(data) */
export function CRMJSONRenderer(data: unknown): string {
  return renderJson(replaceDecimals(data))
}
