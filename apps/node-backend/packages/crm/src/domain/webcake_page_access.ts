// Port of crm_domain/webcake_page_access.py: optional hot-read deployment boundary, independent of form/price mapping.
import { readFile } from 'node:fs/promises'
import { apiError, currentDb, permissionDenied } from '@mrerp/core'
import { isDict, pyDecodeUtf8, pyEnv, pyGet, pyStr, pyStrip, pyUUID } from '../../../core/src/extra/crm-webcake-a-py.js'
import { page_identity } from './webcake_dynamic.js'

const ADS_CODE = /^[A-Z0-9_-]{1,64}$/

export function configured(): boolean {
  return !!pyEnv('WEBCAKE_PAGE_ACCESS_FILE')
}

class InvalidPageAccess extends Error {
  constructor(msg = 'invalid_page_access') { super(msg); this.name = 'ValueError' }
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

export function validate(value: unknown): Record<string, any> {
  if (!isDict(value) || !isInt(pyGet(value, 'version')) || value.version < 1 || typeof pyGet(value, 'enabled') !== 'boolean'
      || !isDict(pyGet(value, 'pages')) || Object.keys(value.pages).length > 1000) {
    throw new InvalidPageAccess()
  }
  if (!Object.prototype.hasOwnProperty.call(value, 'team_uuid')) throw new InvalidPageAccess('KeyError')
  pyUUID(value.team_uuid)
  if (!['pages', 'team'].includes(pyGet(value, 'mode', 'pages'))) throw new InvalidPageAccess('invalid_page_access_mode')
  for (const [page, policy] of Object.entries(value.pages)) {
    if (pyUUID(page) !== page || !isDict(policy)) throw new InvalidPageAccess()
    if (typeof pyGet(policy, 'enabled') !== 'boolean' || typeof pyGet(policy, 'ads_code') !== 'string' || !ADS_CODE.test(policy.ads_code)) {
      throw new InvalidPageAccess()
    }
  }
  return value
}

/** AuthenticationFailed('Cấu hình page chưa sẵn sàng.', code='page_access_unavailable'): the Webcake
 * authenticators have no authenticate_header, so DRF answers 403. */
export const PageAccessUnavailable = () => apiError(403, 'Cấu hình page chưa sẵn sàng.', 'page_access_unavailable')

export async function load(): Promise<Record<string, any>> {
  try {
    const file = pyEnv('WEBCAKE_PAGE_ACCESS_FILE')
    if (file === undefined) throw new Error('KeyError')
    const raw = await readFile(file)
    if (raw.length > 250000) throw new Error()
    return validate(JSON.parse(pyDecodeUtf8(raw, { sig: true })))
  } catch {
    throw PageAccessUnavailable()
  }
}

export async function shared_allowed(pilot: Record<string, any>): Promise<boolean> {
  if (!configured()) return false
  const access = await load()
  return access.enabled && access.team_uuid === pyGet(pilot, 'team_uuid')
}

export async function check_delivery(payload: Record<string, any>): Promise<void> {
  if (!configured()) return
  const access = await load()
  const [page, reason] = await page_identity(payload)
  const policy = pyGet(access.pages, pyStr(page), {})
  const mode = pyGet(access, 'mode', 'pages')
  if (reason || !access.enabled || (mode === 'pages' && pyGet(policy, 'enabled') !== true)) {
    throw permissionDenied('Page chưa được bật trên máy chủ này.', 'page_not_enabled')
  }
  if (pyGet(access, 'mode') === 'team') {
    // Shared routing validates Ads; personal keys already bind their owner.
    // Both paths must still pass permits_policy and ERP eligibility.
    return
  }
  const fields = pyGet(payload, 'fields')
  const radio = isDict(fields) ? pyGet(fields, 'radio') : null
  const code = isDict(radio) ? pyGet(radio, 'ads') : null
  if (typeof code !== 'string' || !ADS_CODE.test(pyStrip(code).toUpperCase())
      || (mode === 'pages' && pyStrip(code).toUpperCase() !== policy.ads_code)) {
    throw permissionDenied('Mã Ads không khớp cấu hình page.', 'page_ads_mismatch')
  }
}

/** One page_configs() pass reads the Team receiver rows and the access file once (same answers as per page). */
export interface PassMemo { receivers: Map<string, Promise<boolean>>; access?: Promise<Record<string, any>> }

export async function permits_policy(policy: Record<string, any>, memo?: PassMemo): Promise<boolean> {
  const receivers = memo?.receivers
  const organization = pyGet(policy, 'organization_id'), team = pyGet(policy, 'team_uuid')
  if (organization !== null && team !== null) {
    const ask = async () => (await currentDb().query(
      `SELECT 1 FROM crm_domain_webcakeapiconfiguration c JOIN crm_domain_webcakeemployeeconnection a ON a.uuid = c.anchor_id
       WHERE c.scope = 'team' AND c.deleted_at IS NULL AND a.enabled AND a.organization_id = $1 AND a.team_uuid = $2::uuid
         AND (a.policy -> 'team_receiver') = 'true'::jsonb LIMIT 1`,
      [pyStr(organization), pyUUID(String(team))])).rows.length > 0
    const k = JSON.stringify([pyStr(organization), String(team)])
    if (receivers && !receivers.has(k)) receivers.set(k, ask())
    if (await (receivers ? receivers.get(k)! : ask())) return true
  }
  if (!configured()) return true
  if (memo && !memo.access) memo.access = load()
  const access = await (memo ? memo.access! : load())
  const binding = pyGet(policy, 'report_binding', {})
  const page = pyGet(access.pages, pyStr(pyGet(binding, 'page_id')), {})
  if (pyGet(access, 'mode') === 'team') {
    return access.enabled && pyStr(pyGet(policy, 'team_uuid')) === access.team_uuid
      && pyStr(pyGet(binding, 'employee_uuid', '')) !== ''
      && ADS_CODE.test(pyStrip(pyStr(pyGet(binding, 'employee_code', ''))).toUpperCase())
  }
  return access.enabled && pyGet(page, 'enabled') === true
    && pyStr(pyGet(policy, 'team_uuid')) === access.team_uuid
    && pyStrip(pyStr(pyGet(binding, 'employee_code', ''))).toUpperCase() === pyGet(page, 'ads_code')
}
