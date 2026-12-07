// Port of crm_domain/webcake_shared_ads.py: bounded local shared-key experiment; no automatic production enrollment.
//
// Authentication identifies the permitted producer scope. The explicit Ads field
// declares attribution, not the identity of a Webcake logged-in user.
//
// Connections are WebcakeEmployeeConnection rows (uuid is Django's pk). route() returns [config, held]: held is the
// quarantine Response (an Out) or null.
import { currentDb } from '@mrerp/core'
import { pyDateFromIso } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { isDict, pyStr, pyStrip, pyTruthy, pyUUID } from '../../../core/src/extra/crm-webcake-a-py.js'
import { tokenHex } from '../../../core/src/extra/crm-webcake-b-py.js'
import { authenticationFailed } from '../../../core/src/extra/crm-webcake-f-py.js'
import { create } from './models.js'

/** Lazy import of a module that may not be ported yet (Python imports these inside the function). */
const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

const has = (o: unknown, k: string) => isDict(o) && Object.prototype.hasOwnProperty.call(o, k)
const dget = (o: any, k: string, dflt: unknown = null): any => (has(o, k) ? o[k] : dflt)
const pkOf = (o: Record<string, any>) => ('pk' in o ? o.pk : o.uuid)

async function connections(where: string, params: unknown[]): Promise<Record<string, any>[]> {
  return (await currentDb().query(`SELECT * FROM crm_domain_webcakeemployeeconnection WHERE ${where} ORDER BY uuid`, params)).rows
}

/** Resolve verified aliases, never customer names or the shared key owner.
 *
 * Current employment/Team eligibility is checked by the worker before money
 * is published. Historical conflicting owners remain ambiguous. */
export async function team_owner(anchor: Record<string, any>, code: string, settings: Record<string, any>): Promise<[Record<string, any> | null, string | null]> {
  const { lock } = await import('./webcake_blacklist.js')
  const owners = new Set<string>()
  const db = currentDb()
  for (const { history } of (await db.query<{ history: any }>('SELECT history FROM crm_domain_campaignrecognition')).rows) {
    for (const entry of history) {
      if (pyStrip(pyStr(dget(entry, 'employee_code', ''))).toUpperCase() === code) {
        try {
          if (!has(entry, 'employee_uuid') || !has(entry, 'team_uuid')) throw new Error('KeyError')
          owners.add(JSON.stringify([pyUUID(entry.employee_uuid), pyUUID(entry.team_uuid)]))
        } catch {
          return [null, 'unknown_or_ambiguous_ads_code']
        }
      }
    }
  }
  for (const connection of await connections('organization_id = $1', [anchor.organization_id])) {
    if (pyStrip(pyStr(dget(dget(connection.policy, 'report_binding', {}), 'employee_code', ''))).toUpperCase() === code) {
      owners.add(JSON.stringify([pyStr(connection.employee_uuid), pyStr(connection.team_uuid)]))
    }
  }
  if (!owners.size) return [null, 'unrecognized_ads_code']
  if (owners.size !== 1) return [null, 'unknown_or_ambiguous_ads_code']
  const [employee, team] = JSON.parse([...owners][0]) as [string, string]
  if (team !== pyStr(anchor.team_uuid)) return [null, 'ads_owner_outside_team']
  await lock('webcake-owner:' + anchor.organization_id + ':' + employee)
  const found = await connections('organization_id = $1 AND employee_uuid = $2', [anchor.organization_id, employee])
  if (found.length) {
    if (found.length !== 1 || !found[0].enabled || pyStr(found[0].team_uuid) !== team) return [null, 'ads_owner_unavailable']
    return [found[0], null]
  }
  // date.fromisoformat(settings['new_employee_report_from']): KeyError / TypeError / ValueError hold the order.
  let day: string
  try {
    if (!has(settings, 'new_employee_report_from')) throw new Error('KeyError')
    day = pyDateFromIso(settings.new_employee_report_from)
  } catch {
    return [null, 'team_reporting_window_unconfigured']
  }
  const policy = structuredClone(anchor.policy)
  delete policy.api_configurations
  delete policy.product
  Object.assign(policy, { require_owner_eligible: true, dynamic_page: true })
  policy.report_binding = {
    employee_uuid: employee, employee_code: code, currency: 'VND', price_mode: 'source', reporting_enabled: true,
    date_from: day, new_orders_from: day + 'T00:00:00+07:00', // datetime.combine(day, time.min, Asia/Ho_Chi_Minh)
  }
  if (!has(policy, 'actor_uuid')) throw new Error("KeyError: 'actor_uuid'")
  // Internal ownership record only: no individual credential is issued.
  const connection = await create('WebcakeEmployeeConnection', {
    organization_id: anchor.organization_id, employee_uuid: employee, team_uuid: team, key_digest: tokenHex(32), policy,
  })
  await create('Audit', {
    actor_uuid: policy.actor_uuid, action: 'webcake.team_owner_enrolled', kind: 'webcake', object_uuid: connection.uuid,
    before: {}, after: { employee_uuid: employee, team_uuid: team, ads_code: code },
  })
  return [connection, null]
}

export async function route(config: Record<string, any>, payload: Record<string, any>): Promise<[Record<string, any>, unknown]> {
  const { page_identity, quarantine } = await load('webcake_dynamic')
  const pilot = config._shared_ads_pilot
  const db = currentDb()
  // .filter(pk=..., organization_id=..., team_uuid=...): a missing value is a None lookup (no row).
  const anchorId = dget(pilot, 'anchor_connection'), org = dget(pilot, 'organization_id'), anchorTeam = dget(pilot, 'team_uuid')
  const anchor = anchorId === null || org === null || anchorTeam === null ? null : (await db.query(
    `SELECT * FROM crm_domain_webcakeemployeeconnection WHERE uuid = $1 AND enabled AND organization_id = $2 AND team_uuid = $3
      ORDER BY uuid LIMIT 1`, [pyStr(anchorId), pyStr(org), pyStr(anchorTeam)])).rows[0] ?? null
  if (anchor === null) throw authenticationFailed('Kết nối thử đã tắt hoặc sai phạm vi.')

  const hold = async (reason: string): Promise<[Record<string, any>, unknown]> => [config, await quarantine(anchor, payload, reason)]
  const pass = (connection_id: unknown): [Record<string, any>, unknown] => [{ ...config, _connection_id: pyStr(connection_id) }, null]

  const [page, reason] = await page_identity(payload)
  if (reason) return hold(reason)
  if (dget(pilot, 'scope') !== 'team' && !(dget(pilot, 'test_page_ids', []) as unknown[]).includes(pyStr(page))) {
    return hold('ads_pilot_page_out_of_scope')
  }
  let existing: Record<string, any> | null = null
  // Team credential receives pages before employee attribution.
  if (dget(pilot, 'scope') === 'team') {
    existing = (await db.query('SELECT * FROM crm_domain_webcakeconnectedpage WHERE page_id = $1 ORDER BY page_id LIMIT 1', [pyStr(page)])).rows[0] ?? null
    if (existing) {
      existing.connection = (await connections('uuid = $1', [existing.connection_id]))[0]
      if (existing.connection.organization_id !== anchor.organization_id || existing.connection.team_uuid !== anchor.team_uuid) {
        return hold('page_owner_conflict')
      }
    }
    const { enabled } = await import('./webcake_order_attribution.js')
    if (enabled()) {
      if (existing) return pass(existing.connection_id)
      const { unassigned_owner } = await import('./webcake_teams.js')
      const owner = await unassigned_owner(anchor as any, dget(pilot, 'new_employee_report_from'))
      return pass(pkOf(owner))
    }
    if (existing) {
      if (pyTruthy(dget(existing.config, 'allocation_confirmed')) && pyTruthy(existing.connection.employee_uuid)) return pass(existing.connection_id)
    }
  }
  const { ads_code, attach_unassigned } = await import('./webcake_attribution.js')
  let [code, error] = ads_code(payload)
  if (error) return hold(error)
  if (!code) {
    if (dget(pilot, 'scope') === 'team') {
      if (existing && pyTruthy(existing.connection.employee_uuid)) return pass(existing.connection_id)
      const { unassigned_owner } = await import('./webcake_teams.js')
      const owner = await unassigned_owner(anchor as any, dget(pilot, 'new_employee_report_from'))
      return pass(pkOf(owner))
    }
    return hold('missing_ads_code')
  }
  code = pyStrip(code).toUpperCase()
  if (dget(pilot, 'scope') === 'team') {
    let [owner, why] = await team_owner(anchor, code, pilot)
    if (why === 'unrecognized_ads_code' && !existing) {
      const { unassigned_owner } = await import('./webcake_teams.js')
      owner = await unassigned_owner(anchor as any, dget(pilot, 'new_employee_report_from'))
    } else if (why) {
      return hold(why === 'unrecognized_ads_code' ? 'unknown_or_ambiguous_ads_code' : why)
    }
    if (existing && (existing.connection.employee_uuid ?? null) === null && pyTruthy(owner!.employee_uuid)) {
      const { authorize } = await import('./webcake_sync.js')
      const held = await attach_unassigned(existing.page_id, owner, await authorize(owner!.policy), code)
      if (held) return hold(held)
    }
    return pass(pkOf(owner!))
  }
  // Never scan arbitrary customer text, guess names, or fall back to the key owner.
  const matches = (dget(pilot, 'members', []) as any[]).filter(m => dget(m, 'ads_code') === code)
  if (matches.length !== 1) return hold('unknown_or_ambiguous_ads_code')
  const member = matches[0]
  const memberId = dget(member, 'connection_id'), memberEmployee = dget(member, 'employee_uuid')
  const owner = memberId === null || memberEmployee === null ? null : (await db.query(
    `SELECT * FROM crm_domain_webcakeemployeeconnection WHERE uuid = $1 AND enabled AND employee_uuid = $2 AND organization_id = $3
       AND team_uuid = $4 ORDER BY uuid LIMIT 1`, [pyStr(memberId), pyStr(memberEmployee), anchor.organization_id, anchor.team_uuid])).rows[0] ?? null
  if (owner === null) return hold('ads_owner_unavailable')
  // Existing resolver still locks/checks page ownership; worker rechecks ERP eligibility.
  return pass(owner.uuid)
}
