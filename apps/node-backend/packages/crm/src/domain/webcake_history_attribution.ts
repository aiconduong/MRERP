// Port of crm_domain/webcake_history_attribution.py: resolve historical Ads codes without changing an existing
// page's owner.
//
// A page is a WebcakeConnectedPage row with its connection attached as `page.connection` (like Django's
// select_related); model rows carry a non-enumerable `pk`. A page or owner that does not exist yet is a plain
// object (Python's SimpleNamespace) with `pk` null for an owner still to be created.
import { currentDb } from '@mrerp/core'
import { pySplitJoin } from '../../../core/src/extra/crm-sales-py.js'
import { pyStr, pyStrip, pyTruthy, isDict } from '../../../core/src/extra/crm-webcake-a-py.js'
import { tokenHex, withRel } from '../../../core/src/extra/crm-webcake-b-py.js'
import { create } from './models.js'

/** Lazy import of a module that may not be ported yet (Python imports these inside the function). */
const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

const dget = (o: any, k: string, dflt: unknown = null): any => (isDict(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : dflt)
const upper = (v: unknown) => pyStrip(pyStr(v)).toUpperCase()
const cut = (s: string, n: number) => [...s].slice(0, n).join('')

/** A WebcakeEmployeeConnection row with Django's `pk`. */
function connectionRow(row: Record<string, any>): Record<string, any> {
  return withRel(row, 'pk', row.uuid)
}

async function connections(where: string, params: unknown[]): Promise<Record<string, any>[]> {
  return (await currentDb().query(`SELECT * FROM crm_domain_webcakeemployeeconnection WHERE ${where} ORDER BY uuid`, params)).rows.map(connectionRow)
}

/** WebcakeConnectedPage.objects.select_related('connection').filter(pk=page_id).first() */
async function pageRow(page_id: unknown, forUpdate = false): Promise<Record<string, any> | null> {
  const page = (await currentDb().query(
    `SELECT * FROM crm_domain_webcakeconnectedpage WHERE page_id = $1 ORDER BY page_id LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`, [pyStr(page_id)])).rows[0]
  if (!page) return null
  const connection = (await connections('uuid = $1', [page.connection_id]))[0]
  withRel(page, 'pk', page.page_id)
  return withRel(page, 'connection', connection)
}

const runPk = (run: Record<string, any>) => ('pk' in run ? run.pk : run.uuid)

/** 26/11 (backup review): an unseen page is taken only when its form names an eligible person of this
 * Team. A page of another Team sharing the workspace, or a form without a known code, is never taken. */
export async function _team_code(row: Record<string, any>, ctx: any, team: unknown): Promise<boolean> {
  const { ads_code, codes_in_any_field } = await import('./webcake_attribution.js')
  const { references } = await import('./webcake_order_attribution.js')
  const refs = await references(ctx, team)
  const codes = new Set(refs.filter(e => pyStr(team) === pyStr(dget(e, 'team_uuid'))).map(e => {
    const code = dget(e, 'code')
    return pySplitJoin(pyStr(pyTruthy(code) ? code : '').toUpperCase())
  }))
  let [code, error] = ads_code(row.details)
  if (error) return false
  if (!code) {
    const found = codes_in_any_field(row.details, codes)
    code = found.size === 1 ? [...found][0] : ''
  }
  return Boolean(code) && codes.has(code)
}

export async function resolve(run: Record<string, any>, row: Record<string, any>, ctx: any): Promise<[any, any, string | null]> {
  const { ads_code } = await import('./webcake_attribution.js')
  const { historical_owners } = await import('./campaign_identity.js')
  const { effective_config } = await load('webcake_dynamic')
  const { team_policy } = await import('./webcake_team_mapping.js')

  const page = await pageRow(row.page_id)
  if (page && (page.connection.organization_id !== run.organization_id || pyStr(page.connection.team_uuid) !== pyStr(run.team_uuid))) {
    return [null, null, 'page_unmapped']
  }
  const { enabled } = await import('./webcake_order_attribution.js')
  if (enabled() && page) {
    if (!page.connection.enabled) return [null, null, 'reporting_disabled']
    return [page, await effective_config(page), null]
  }
  if (enabled() && !page) {
    // ADR-0107: a page that never sent a webhook joins the Team key, exactly like its first webhook order
    // (webcake_dynamic.resolve); the form Ads code then picks the employee.
    const receivers = await connections('organization_id = $1 AND team_uuid = $2 AND employee_uuid IS NULL AND enabled',
      [run.organization_id, pyStr(run.team_uuid)])
    const raw = dget(row.details, 'location')
    const location = pyStr(pyTruthy(raw) ? raw : '')
    if (receivers.length === 1 && location.startsWith('https://') && await _team_code(row, ctx, run.team_uuid)) {
      const policy = structuredClone(receivers[0].policy)
      const binding = dget(policy, 'report_binding')
      if (isDict(binding)) {
        binding.page_id = row.page_id
        Object.assign(policy, { location, product: '', dynamic_page: true })
        const candidate = { pk: row.page_id, connection: receivers[0], config: policy, name: row.page_name, location }
        return [candidate, await effective_config(candidate), null]
      }
    }
  }
  const [code, error] = ads_code(row.details)
  if (error) return [null, null, page ? error : 'page_unmapped']
  let employee: string | null = page && pyTruthy(page.connection.employee_uuid) ? pyStr(page.connection.employee_uuid) : null
  if (code) {
    const owners = new Set<string>()
    for (const [alias, uid, team] of await historical_owners()) {
      if (upper(pyTruthy(alias) ? alias : '') === code && pyTruthy(uid) && pyTruthy(team)) owners.add(JSON.stringify([pyStr(uid), pyStr(team)]))
    }
    for (const person of dget(ctx, 'employees', []) as any[]) {
      if (upper(dget(person, 'code', '')) === code) owners.add(JSON.stringify([person.uuid, person.team_uuid]))
    }
    for (const owner of await connections('organization_id = $1', [run.organization_id])) {
      if (upper(dget(dget(owner.policy, 'report_binding', {}), 'employee_code', '')) === code) {
        owners.add(JSON.stringify([pyStr(owner.employee_uuid), pyStr(owner.team_uuid)]))
      }
    }
    if (owners.size !== 1) return [null, null, page ? 'unknown_or_ambiguous_ads_code' : 'page_unmapped']
    const [resolved, team] = JSON.parse([...owners][0]) as [string, string]
    if (team !== pyStr(run.team_uuid)) return [null, null, 'page_unmapped']
    if (employee && employee !== resolved) return [null, null, 'page_ads_code_conflict']
    employee = resolved
  }
  if (!employee) return [null, null, page ? 'unassigned_employee' : 'page_unmapped']
  const person = (dget(ctx, 'employees', []) as any[]).find(p => p.uuid === employee && p.team_uuid === pyStr(run.team_uuid)
    && dget(p, 'webcake_eligible') === true)
  if (!person) return [null, null, 'employee_unavailable']
  if (page && pyTruthy(page.connection.employee_uuid)) {
    if (!page.connection.enabled) return [null, null, 'reporting_disabled']
    return [page, await effective_config(page), null]
  }
  // Require an established Team owner/policy; never inherit another Team's configuration.
  const existing = await connections('organization_id = $1 AND employee_uuid = $2', [run.organization_id, employee])
  if (existing.length && (existing.length !== 1 || !existing[0].enabled || pyStr(existing[0].team_uuid) !== pyStr(run.team_uuid))) {
    return [null, null, 'ads_owner_unavailable']
  }
  let owner: Record<string, any> | null = existing.length ? existing[0] : null
  if (!owner) {
    // The code already resolves to one currently eligible ERP UUID. Create no
    // public API key; inherit only the existing Team receiver's live policy.
    const seed = page ? page.connection : (await connections('organization_id = $1 AND team_uuid = $2 AND enabled',
      [run.organization_id, pyStr(run.team_uuid)]))[0] ?? null
    if (!seed) return [null, null, 'ads_owner_unavailable']
    const policy = structuredClone(seed.policy)
    if (!isDict(policy.report_binding)) throw new Error("KeyError: 'report_binding'")
    Object.assign(policy.report_binding, { employee_uuid: employee, employee_code: code })
    owner = { pk: null, employee_uuid: employee, team_uuid: run.team_uuid, organization_id: run.organization_id, enabled: true, policy }
  }
  const policy = structuredClone(owner.policy)
  delete policy.api_configurations
  delete policy.team_receiver
  const location = dget(row.details, 'location')
  Object.assign(policy, {
    dynamic_page: true, require_owner_eligible: true, auto_ads_code: code,
    location: pyTruthy(location) ? location : (page ? page.location : ''),
  })
  if (!isDict(policy.report_binding)) throw new Error("KeyError: 'report_binding'")
  policy.report_binding.page_id = row.page_id
  const mapping = await team_policy(owner.team_uuid)
  if (mapping !== null) policy.form_mapping = mapping
  const candidate = { pk: row.page_id, connection: owner, config: policy, name: page ? page.name : row.page_name, location: policy.location }
  return [candidate, policy, null]
}

export async function materialize(run: Record<string, any>, row: Record<string, any>, candidate: Record<string, any>, policy: Record<string, any>, ctx: any): Promise<string | null> {
  const { lock } = await import('./webcake_blacklist.js')
  const { attach_unassigned } = await import('./webcake_attribution.js')
  await lock('webcake-owner:' + run.organization_id + ':' + pyStr(candidate.connection.employee_uuid))
  if (candidate.connection.pk === null || candidate.connection.pk === undefined) {
    let owner: Record<string, any> | null = (await connections('organization_id = $1 AND employee_uuid = $2',
      [run.organization_id, pyStr(candidate.connection.employee_uuid)]))[0] ?? null
    if (owner && (!owner.enabled || pyStr(owner.team_uuid) !== pyStr(run.team_uuid))) return 'ads_owner_unavailable'
    if (owner === null) {
      const owner_policy = structuredClone(policy)
      delete owner_policy.report_binding.page_id
      owner = connectionRow(await create('WebcakeEmployeeConnection', {
        organization_id: run.organization_id, team_uuid: pyStr(run.team_uuid), employee_uuid: pyStr(candidate.connection.employee_uuid),
        key_digest: tokenHex(32), policy: owner_policy,
      }))
    }
    candidate.connection = owner
  }
  await lock('webcake-page:' + row.page_id)
  const page = await pageRow(row.page_id, true)
  if (page && page.connection_id !== candidate.connection.pk) {
    const error = await attach_unassigned(page.pk, candidate.connection, ctx, dget(policy, 'auto_ads_code', ''))
    if (error) return error
  } else if (!page) {
    await create('WebcakeConnectedPage', {
      page_id: row.page_id, connection_id: candidate.connection.pk, config: policy, name: cut(row.page_name, 200), location: candidate.location,
    })
    await create('Audit', {
      actor_uuid: run.actor_uuid, action: 'webcake_history.page_discovered', kind: 'webcake', object_uuid: row.page_id,
      before: {}, after: { run_uuid: pyStr(runPk(run)), team_uuid: pyStr(run.team_uuid), employee_uuid: pyStr(candidate.connection.employee_uuid) },
    })
  }
  return null
}
