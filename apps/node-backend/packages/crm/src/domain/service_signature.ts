// crm_domain/service_signature.py — sign_context(headers, method, url, body=b'') for the ERP session bridge.
import { currentConfig } from '@mrerp/core'
import { type CrmConfig, signContext } from '../platform/identity.js'

export function sign_context(headers: Record<string, string>, method: string, url: string, body: Buffer<ArrayBuffer> = Buffer.alloc(0)): string {
  return signContext(currentConfig<CrmConfig>(), headers, method, url, body)
}
