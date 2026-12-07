// Port of crm_domain/webcake_attribution.py.
// Explicit Ads field contract; no inference from page/customer names.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, now } from '@mrerp/core'
import { pySplitJoin } from '../../../core/src/extra/crm-sales-py.js'
import { pyIsoUtc } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { isDict, pyLen, pyStr, pyStrip } from '../../../core/src/extra/crm-webcake-a-py.js'
import { withRel } from '../../../core/src/extra/crm-webcake-b-py.js'
import { create } from './models.js'
import { lock } from './webcake_blacklist.js'

/** (code, error): the form's explicit Ads code, upper-cased; ('', None) when absent. */
export function ads_code(payload: Record<string, any>): [string, string | null] {
  const fields = payload?.fields
  if (!isDict(fields)) return ['', null]
  const radio = fields.radio
  const containers: Record<string, any>[] = [fields, ...(isDict(radio) ? [radio] : [])]
  const codes = new Set<string>()
  for (const container of containers) {
    // 25/11: Trend forms call the Ads code field "marketer".
    for (const key of ['radio_input_3', 'ads', 'marketer']) {
      const value = Object.prototype.hasOwnProperty.call(container, key) ? container[key] : null
      if (value === null || value === undefined || value === '') continue
      if (typeof value !== 'string' || pyLen(value) > 100) return ['', 'invalid_ads_code']
      if (pyStrip(value)) codes.add(pyStrip(value).toUpperCase())
    }
  }
  if (codes.size > 1) return ['', 'conflicting_ads_code']
  return [codes.size ? [...codes][0] : '', null]
}

const sameUuid = (a: unknown, b: unknown) => pyStr(a).toLowerCase() === pyStr(b).toLowerCase()
/** model.pk of a plain DB row or of a SimpleNamespace stand-in. */
const pkOf = (obj: any) => (obj && 'pk' in obj ? obj.pk : obj?.uuid)

/** Attach only an unbooked page; replay existing inbox without forging delivery. */
export async function attach_unassigned(page_id: string, owner: any, ctx: any, code: string): Promise<string | null> {
  return atomic(async () => {
    const { require_team } = await import('./webcake_teams.js')
    const { effective_config } = await import('./webcake_dynamic.js')
    const { binding_hash } = await import('./webcake_webhook.js')
    await (require_team as any)(ctx, owner.team_uuid, true)
    const employees: any[] = ctx?.employees ?? []
    if (!employees.some(e => e.uuid === pyStr(owner.employee_uuid) && e.team_uuid === pyStr(owner.team_uuid) && e.webcake_eligible === true)) {
      return 'ads_owner_unavailable'
    }
    await lock('webcake-owner:' + owner.organization_id + ':' + pyStr(owner.employee_uuid))
    await lock('webcake-page:' + pyStr(page_id))
    const db = currentDb()
    const page = (await db.query('SELECT * FROM crm_domain_webcakeconnectedpage WHERE page_id = $1 FOR UPDATE', [pyStr(page_id)])).rows[0]
    if (!page) throw new Error('WebcakeConnectedPage matching query does not exist.')
    const connection = (await db.query('SELECT * FROM crm_domain_webcakeemployeeconnection WHERE uuid = $1 FOR UPDATE', [page.connection_id])).rows[0]
    if (connection.organization_id !== owner.organization_id || !sameUuid(connection.team_uuid, owner.team_uuid)) return 'page_owner_conflict'
    if (connection.employee_uuid) return sameUuid(page.connection_id, pkOf(owner)) ? null : 'page_owner_conflict'
    if ((await db.query('SELECT 1 FROM crm_domain_webcakereportbinding WHERE organization_id = $1 AND page_id = $2 LIMIT 1',
      [owner.organization_id, pyStr(page_id)])).rows.length) return 'page_owner_conflict'
    const receipts = [owner.organization_id, pyStr(page_id)]
    if ((await db.query(`SELECT 1 FROM crm_domain_webcakewebhookinbox WHERE organization_id = $1 AND page_id = $2
         AND NOT (state = 'pending' AND employee_uuid IS NULL) LIMIT 1`, receipts)).rows.length) return 'page_owner_conflict'
    for (const { payload } of (await db.query('SELECT payload FROM crm_domain_webcakewebhookinbox WHERE organization_id = $1 AND page_id = $2', receipts)).rows) {
      const [previous, error] = ads_code(payload)
      if (error || (previous && previous !== code)) return 'page_ads_code_conflict'
    }
    page.connection_id = pkOf(owner)
    withRel(page, 'connection', owner)
    Object.assign(page.config.report_binding, { employee_uuid: pyStr(owner.employee_uuid), employee_code: code })
    Object.assign(page.config, { require_owner_eligible: true, auto_ads_code: code })
    delete page.config.team_receiver
    await db.query('UPDATE crm_domain_webcakeconnectedpage SET connection_id = $1, config = $2 WHERE page_id = $3',
      [page.connection_id, JSON.stringify(page.config), page.page_id])
    const policy = await (effective_config as any)(page)
    const resumed = (await db.query(
      `UPDATE crm_domain_webcakewebhookinbox SET employee_uuid = $3, config_hash = $4, next_attempt_at = $5
        WHERE organization_id = $1 AND page_id = $2 AND state = 'pending' AND employee_uuid IS NULL AND reason IN ('', 'unassigned_employee')`,
      [...receipts, pyStr(owner.employee_uuid), await binding_hash(policy), pyIsoUtc(now())])).rowCount
    await create('Audit', {
      uuid: randomUUID(), actor_uuid: ctx.employee_uuid, action: 'webcake.page_auto_allocated', kind: 'webcake',
      object_uuid: page.page_id, before: { employee_uuid: null },
      after: { employee_uuid: pyStr(owner.employee_uuid), ads_code: code, resumed },
    })
    return null
  })
}

/** Counter -> dict, keys in first-increment order. */
function counter() {
  const out: Record<string, number> = {}
  return { add(key: string, n: number) { out[key] = (out[key] ?? 0) + n }, out }
}

export async function recover_unassigned(team: string, { apply = false }: { apply?: boolean } = {}): Promise<Record<string, number>> {
  const { team_owner } = await import('./webcake_shared_ads.js')
  const { authorize } = await import('./webcake_sync.js')
  const result = counter()
  const db = currentDb()
  const pages = (await db.query(
    `SELECT p.* FROM crm_domain_webcakeconnectedpage p JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = p.connection_id
      WHERE c.team_uuid = $1 AND c.employee_uuid IS NULL ORDER BY p.page_id`, [pyStr(team)])).rows
  for (const page of pages) {
    const connection = (await db.query('SELECT * FROM crm_domain_webcakeemployeeconnection WHERE uuid = $1', [page.connection_id])).rows[0]
    withRel(page, 'connection', connection)
    const rows = (await db.query(
      `SELECT payload FROM crm_domain_webcakewebhookinbox
        WHERE page_id = $1 AND state = 'pending' AND employee_uuid IS NULL AND reason = 'unassigned_employee'`, [page.page_id])).rows.map(r => r.payload)
    if (!rows.length) continue
    const codes = new Set<string>(), errors = new Set<string>()
    for (const payload of rows) {
      const [code, error] = ads_code(payload)
      if (code) codes.add(code)
      if (error) errors.add(error)
    }
    if (errors.size || codes.size !== 1) {
      result.add('conflict_or_missing', rows.length)
      continue
    }
    const code = [...codes][0]
    if (!apply) {
      result.add('candidate_receipts', rows.length)
      result.add('candidate_pages', 1)
      continue
    }
    // Permission is refreshed before each page, not trusted from a prior run.
    const ctx = await (authorize as any)(connection.policy)
    await atomic(async () => {
      let [owner, reason] = await team_owner(connection, code, { new_employee_report_from: page.config.report_binding.date_from })
      if (!reason) reason = await attach_unassigned(page.page_id, owner, ctx, code)
      result.add(reason || 'resumed', rows.length)
    })
  }
  return result.out
}

export const CUSTOMER_KEYS = ['name', 'phone', 'address', 'note', 'email', 'mail', 'comment', 'message', 'discount', 'country',
  'province', 'district', 'commune', 'city', 'ward', 'zip', 'bill', 'shipping'] as const

/** 25/11 (user: "Sửa cả 4"): a new Team may name the Ads code field anything ("marketer", "mkt"...).
 * Return the known codes of the Team that some form field holds EXACTLY (case/spacing ignored).
 * Free text such as "Buy 1 PCS = 599 PHP" never equals a code, so it is never read as one. */
export function codes_in_any_field(payload: Record<string, any>, codes: Iterable<unknown>): Set<string> {
  const fields = payload?.fields
  const list = [...(codes ?? [])]
  if (!isDict(fields) || !list.length) return new Set()
  const wanted = new Set(list.filter(c => pyStrip(pyStr(c))).map(c => pySplitJoin(pyStr(c).toUpperCase())))
  const found = new Set<string>()
  const containers: Record<string, any>[] = [fields, ...Object.values(fields).filter(isDict)]
  for (const container of containers) {
    for (const [key, value] of Object.entries(container)) {
      // Never read what the customer typed about themselves (name, phone, address, note...).
      if (CUSTOMER_KEYS.some(word => key.toLowerCase().includes(word))) continue
      if (typeof value === 'string' && pyLen(value) <= 100) {
        const text = pySplitJoin(value.toUpperCase())
        if (wanted.has(text)) found.add(text)
      }
    }
  }
  return found
}
