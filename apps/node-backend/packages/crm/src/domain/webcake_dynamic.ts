// crm_domain/webcake_dynamic.py — Authenticated employee connections discover pages, never owners from payloads.
//
// URL (crm_domain/urls.py): webcake/connections/ -> WebcakeConnectionsView.
import { own_teams } from './people_teams.js'
import { createHash, timingSafeEqual } from 'node:crypto'
import { type Ctx, type Out, atomic, currentDb, defineView, now, permissionDenied, respond } from '@mrerp/core'
import { urlsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { drfJsonDateTime } from '../../../core/src/extra/crm-facebook-helpers.js'
import { type PyDateTime, pyIsoformat } from '../../../core/src/extra/crm-sales-py.js'
import { parse_datetime } from '../../../core/src/extra/crm-sheet-b-pytime.js'
import { pyEnv, pyGet, pyStr, pyTruthy, pyUUID } from '../../../core/src/extra/crm-webcake-a-py.js'
import { whenUs } from '../../../core/src/extra/crm-webcake-c-time.js'
import { authenticationFailed } from '../../../core/src/extra/crm-webcake-f-py.js'
import { digest } from './company_orders.js'
import { create, get_or_create } from './models.js'
import { lock } from './webcake_blacklist.js'

/** Modules imported inside Python functions (cycles or not ported yet) are loaded lazily, like Python does. */
const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

/** Python ValueError raised by import_existing. */
export class ValueError extends Error {
  constructor(msg: string) { super(msg); this.name = 'ValueError' }
}

const has = (o: Record<string, any>, k: string) => Object.prototype.hasOwnProperty.call(o, k)
/** str(uuid) of a nullable UUID column ('None' for NULL). */
const ustr = (v: unknown) => (v === null || v === undefined ? 'None' : String(v))
/** s[:n] by code points. */
const head = (s: string, n: number) => Array.from(s).slice(0, n).join('')
const UUID_TEXT = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i

/** Model.objects.filter(pk=value): Django validates the value as a UUID first (a bad one is a 500). */
function pkParam(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const text = pyStr(value)
  if (!UUID_TEXT.test(text.replace(/^\{|\}$/g, ''))) throw new Error(`“${text}” is not a valid UUID.`)
  return text.replace(/^\{|\}$/g, '')
}

/** hmac.compare_digest(a, b) of two str. */
function compare_digest(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8'), y = Buffer.from(b, 'utf8')
  return x.length === y.length && timingSafeEqual(x, y)
}

export function key_digest(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex')
}

async function connection_by_pk(pk: unknown, { forUpdate = false } = {}): Promise<any | null> {
  const id = pkParam(pk)
  if (id === null) return null
  return (await currentDb().query(
    `SELECT * FROM crm_domain_webcakeemployeeconnection WHERE uuid = $1 ORDER BY uuid LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`, [id])).rows[0] ?? null
}

export async function authenticate(config: Record<string, any>, authorization: string): Promise<Record<string, any>> {
  if (!authorization.startsWith('Bearer ') || Array.from(authorization.slice(7)).length < 40) {
    throw authenticationFailed('Không xác thực được kết nối.')
  }
  const digest_ = key_digest(authorization.slice(7))
  const { authenticated } = await load('webcake_api_configurations')
  const additional = await authenticated(config, digest_)
  if (pyTruthy(additional)) return additional
  // Production shared transport requires a separate fail-closed page boundary.
  const pilots = ((pyGet(config, 'shared_ads_pilots', []) ?? []) as any[]).filter(p => p['enabled'] === true
    && compare_digest(pyStr(pyGet(p, 'key_digest', '')), digest_))
  if (pilots.length === 1) {
    const { require_active } = await load('webcake_configuration_state')
    const anchor = await connection_by_pk(pyGet(pilots[0], 'anchor_connection'))
    if (!anchor) throw authenticationFailed('Không xác thực được kết nối.')
    require_active(anchor, 'team')
    const { shared_allowed } = await load('webcake_page_access')
    if (['development', 'test'].includes(pyEnv('CRM_ENV') as string) || await shared_allowed(pilots[0])) {
      return { ...config, _shared_ads_pilot: pilots[0] }
    }
  }
  const connection = (await currentDb().query(
    'SELECT * FROM crm_domain_webcakeemployeeconnection WHERE key_digest = $1 AND enabled ORDER BY uuid LIMIT 1', [digest_])).rows[0]
  if (!connection) throw authenticationFailed('Không xác thực được kết nối.')
  const { require_active } = await load('webcake_configuration_state')
  require_active(connection, 'personal')
  return { ...config, _connection_id: String(connection.uuid) }
}

/** WebcakeConnectedPage rows joined with their connection (select_related('connection')). */
async function pages_with_connection(where: string, params: unknown[], tail = ''): Promise<any[]> {
  const rows = (await currentDb().query(
    `SELECT p.*, to_jsonb(c.*) AS _connection FROM crm_domain_webcakeconnectedpage p
       INNER JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = p.connection_id WHERE ${where} ${tail}`, params)).rows
  for (const r of rows) { r.connection = r._connection; delete r._connection }
  return rows
}

export async function page_configs(config: Record<string, any>): Promise<Record<string, any>[]> {
  const params: unknown[] = []
  let where = 'c.enabled'
  if (pyTruthy(pyGet(config, '_connection_id'))) {
    params.push(pkParam(config['_connection_id']))
    where += ' AND p.connection_id = $1'
  }
  // for_page(): one page only (its stored binding page_id is the page_id column). Same policy as the full list.
  if (pyTruthy(pyGet(config, '_page_id'))) {
    params.push(pkParam(config['_page_id']))
    where += ` AND p.page_id = $${params.length}`
  }
  const { permits_policy } = await load('webcake_page_access')
  // One snapshot per call: the Team mapping file and the Team receiver row are read once per Team and the page access file once, not once per page
  // (1,328 pages took ~2 s per call, twice per inbox row). Same result as reading them for every page.
  const teams = new Map<string, Promise<Record<string, any> | null>>()
  const memo = { receivers: new Map<string, Promise<boolean>>() }
  const policies: Record<string, any>[] = []
  for (const p of await pages_with_connection(where, params)) policies.push(await effective_config(p, teams))
  const out: Record<string, any>[] = []
  for (const policy of policies) if (pyTruthy(pyGet(policy, 'team_receiver')) || await permits_policy(policy, memo)) out.push(policy)
  return out
}

export async function effective_config(page: Record<string, any>, teams?: Map<string, Promise<Record<string, any> | null>>): Promise<Record<string, any>> {
  const connection = page.connection ?? await connection_by_pk(page.connection_id)
  const policy = structuredClone(page.config)
  const connection_policy = connection.policy ?? {}
  if (pyTruthy(pyGet(connection_policy, 'form_mapping'))) {
    policy['form_mapping'] = structuredClone(connection_policy['form_mapping'])
  }
  const { team_policy } = await load('webcake_team_mapping')
  const team = String(connection.team_uuid)
  if (teams && !teams.has(team)) teams.set(team, team_policy(connection.team_uuid))
  const configured = teams ? structuredClone(await teams.get(team)!) : await team_policy(connection.team_uuid)
  if (configured !== null && configured !== undefined) policy['form_mapping'] = configured
  return policy
}

const PREVIEW = /^\/preview\/([0-9a-fA-F-]{36})\/?$/

/** [page uuid (canonical text) or null, reason or null] */
export function page_identity(payload: Record<string, any>): [string | null, string | null] {
  const raw = pyGet(payload, 'page_id')
  let explicit: string | null = null
  if (raw !== null && raw !== '') {
    try { explicit = pyUUID(pyStr(raw)) } catch { return [null, 'invalid_page_identity'] }
  }
  let location
  try {
    const value = pyGet(payload, 'location')
    location = urlsplit(pyStr(pyTruthy(value) ? value : ''))
  } catch {
    return [null, 'invalid_page_location']
  }
  // This is the preview URL shape observed in the real pilot deliveries.
  const match = PREVIEW.exec(location.path)
  let inferred: string | null = null
  if (location.scheme === 'https' && location.netloc === 'www.webcake.me' && match) {
    try { inferred = pyUUID(match[1]) } catch { /* ValueError: not a UUID */ }
  }
  if (explicit && inferred && explicit !== inferred) return [null, 'conflicting_page_identity']
  return [explicit || inferred, explicit || inferred ? null : 'missing_page_identity']
}

export async function quarantine(connection: Record<string, any>, payload: Record<string, any>, reason: string): Promise<Out> {
  // webcake_webhook.digest is the same json.dumps(sort_keys, ensure_ascii=False) sha256 as company_orders.digest.
  const fingerprint = digest(payload)
  await lock('unresolved:' + String(connection.uuid) + ':' + fingerprint)
  const [row, created] = await get_or_create('WebcakeUnresolvedDelivery', { connection_id: connection.uuid, fingerprint },
    { defaults: { payload, reason } })
  if (!created) {
    row.receive_count += 1
    // save(update_fields=['receive_count', 'last_received_at']): auto_now refreshes last_received_at.
    await currentDb().query('UPDATE crm_domain_webcakeunresolveddelivery SET receive_count = $1, last_received_at = $2 WHERE uuid = $3',
      [row.receive_count, now(), row.uuid])
  }
  return respond(created ? 202 : 200, { received: true, receipt_id: String(row.uuid), duplicate: !created,
    state: 'pending', reason: row.reason })
}

/** Caller keeps this transaction open through durable receipt creation. Returns [policy, null] or [null, response]. */
export async function resolve(config: Record<string, any>, payload: Record<string, any>): Promise<[Record<string, any> | null, Out | null]> {
  const { check_delivery, permits_policy } = await load('webcake_page_access')
  const { require_active } = await load('webcake_configuration_state')
  const db = currentDb()
  const pilot = pyGet(config, '_shared_ads_pilot')
  if (pyTruthy(pyGet(config, '_api_configuration_id'))) {
    const { require_active: require_api_active } = await load('webcake_api_configurations')
    const api = (await db.query('SELECT * FROM crm_domain_webcakeapiconfiguration WHERE uuid = $1 FOR UPDATE', [pkParam(config['_api_configuration_id'])])).rows[0]
    if (!api) throw new Error('WebcakeApiConfiguration matching query does not exist.')
    api.anchor = await connection_by_pk(api.anchor_id)
    require_api_active(api, config)
  }
  if (!pilot && !has(config, '_connection_id')) throw new Error("KeyError: '_connection_id'")
  const credential_id = pilot ? pyGet(pilot, 'anchor_connection') : config['_connection_id']
  const credential = await connection_by_pk(credential_id, { forUpdate: true })
  if (!credential) throw authenticationFailed('Không xác thực được kết nối.')
  if (!pyTruthy(pyGet(config, '_api_configuration_id'))) require_active(credential, pilot ? 'team' : 'personal')
  if (pilot && pyTruthy(pyGet(pilot, 'team_receiver'))) {
    const { authorize } = await load('webcake_sync')
    const { require_team } = await load('webcake_teams')
    const ctx = await authorize(credential.policy)
    await require_team(ctx, String(credential.team_uuid), true)
  } else {
    await check_delivery(payload)
  }
  if (pyTruthy(pyGet(config, '_shared_ads_pilot'))) {
    const { route } = await load('webcake_shared_ads')
    const [routed, held] = await route(config, payload)
    config = routed
    if (held !== null && held !== undefined) return [null, held]
  }
  if (!has(config, '_connection_id')) throw new Error("KeyError: '_connection_id'")
  const connection = await connection_by_pk(config['_connection_id'])
  if (!connection) throw new Error('WebcakeEmployeeConnection matching query does not exist.')
  if (!connection.enabled) throw authenticationFailed('Kết nối đã tắt.')
  const [page_id, reason] = page_identity(payload)
  if (reason) return [null, await quarantine(connection, payload, reason)]
  await lock('webcake-page:' + String(page_id))
  let page = (await db.query('SELECT * FROM crm_domain_webcakeconnectedpage WHERE page_id = $1 ORDER BY page_id LIMIT 1 FOR UPDATE', [page_id])).rows[0] ?? null
  if (page && String(page.connection_id) !== String(connection.uuid)) {
    return [null, await quarantine(connection, payload, 'page_owner_conflict')]
  }
  const raw_location = pyGet(payload, 'location')
  const location = pyStr(pyTruthy(raw_location) ? raw_location : '')
  let parsed
  try {
    parsed = urlsplit(location)
  } catch {
    return [null, await quarantine(connection, payload, 'invalid_page_location')]
  }
  if (parsed.scheme !== 'https' || !parsed.netloc || parsed.username || parsed.password) {
    return [null, await quarantine(connection, payload, 'invalid_page_location')]
  }
  if (page === null) {
    const policy = structuredClone(connection.policy ?? {})
    let binding = pyGet(policy, 'report_binding')
    if (!pyTruthy(binding)) {
      // Store real orders without switching historical report cells.
      binding = policy['report_binding'] = { employee_uuid: ustr(connection.employee_uuid),
        employee_code: pyGet(policy, 'employee_code', ''), currency: 'VND', price_mode: 'source',
        date_from: '1970-01-01', new_orders_from: '1970-01-01T00:00:00Z', reporting_enabled: false }
    }
    // Only an approved employee cutover is inherited. Product and currency
    // must come from the new page's delivery, not a previous pilot page.
    binding['page_id'] = String(page_id)
    Object.assign(policy, { location, product: '', dynamic_page: true })
    if (pyGet(payload, 'source_platform') === 'ladipage') {
      policy['source_platform'] = 'ladipage' // ADR-0109: listed under LadiPage, not Webcake
    }
    const page_name = pyGet(payload, 'page_name')
    page = await create('WebcakeConnectedPage', { page_id, connection_id: connection.uuid, config: policy, location,
      name: head(pyStr(pyTruthy(page_name) ? page_name : ''), 200) })
  } else {
    page.location = location
    if (pyTruthy(pyGet(payload, 'page_name'))) page.name = head(pyStr(payload['page_name']), 200)
    page.last_received_at = now()
    await db.query('UPDATE crm_domain_webcakeconnectedpage SET location = $1, name = $2, last_received_at = $3 WHERE page_id = $4',
      [page.location, page.name, page.last_received_at, page.page_id])
  }
  const shared = pyGet(config, '_shared_ads_pilot', {})
  if (pyGet(shared, 'scope') === 'team' && !pyTruthy(pyGet(page.config, 'require_owner_eligible'))) {
    page.config['require_owner_eligible'] = true
    await db.query('UPDATE crm_domain_webcakeconnectedpage SET config = $1 WHERE page_id = $2', [JSON.stringify(page.config), page.page_id])
  }
  page.connection = connection
  const policy = await effective_config(page)
  if (!pyTruthy(pyGet(policy, 'team_receiver')) && !await permits_policy(policy)) {
    throw permissionDenied('Page không thuộc phạm vi kết nối.', 'page_scope_mismatch')
  }
  return [policy, null]
}

const ownerKey = (org: unknown, employee: unknown, team: unknown) => JSON.stringify([org, employee, team])

/** Explicit deployment action; leaves every old page policy and receipt intact. Returns [connections, pages]. */
export async function import_existing(config: Record<string, any>, { refresh = false }: { refresh?: boolean } = {}): Promise<[number, number]> {
  return atomic(async () => {
    const db = currentDb()
    const { page_configs: configured_pages } = await load('webcake_webhook')
    const legacy: Record<string, any> = {}
    for (const [k, v] of Object.entries(config)) if (k !== 'dynamic_webhook_connections' && k !== '_connection_id') legacy[k] = v
    const pages: Record<string, any>[] = await configured_pages(legacy)
    let accounts = pyGet(config, 'webhook_connections')
    if (!pyTruthy(accounts)) {
      if (!has(config, 'token')) throw new Error("KeyError: 'token'")
      accounts = [{ token: config['token'], enabled: true, page_ids: pages.map(p => p['report_binding']['page_id']) }]
    }
    for (const account of accounts as Record<string, any>[]) {
      const owned = pages.filter(p => (account['page_ids'] as unknown[]).includes(p['report_binding']['page_id']))
      const owners = new Map<string, [any, any, any]>()
      for (const p of owned) {
        const t: [any, any, any] = [p['organization_id'], p['report_binding']['employee_uuid'], p['team_uuid']]
        owners.set(ownerKey(...t), t)
      }
      if (owners.size !== 1) throw new ValueError('connection_requires_one_owner')
      const [org, employee, team] = [...owners.values()][0]
      // Once imported, the registry owns verified page settings. The legacy
      // bootstrap file may still contain an older timezone or publication flag.
      const effective: Record<string, any>[] = []
      for (const original of owned) {
        const stored = (await pages_with_connection('p.page_id = $1', [pkParam(original['report_binding']['page_id'])], 'ORDER BY p.page_id LIMIT 1'))[0]
        if (stored) {
          const owner = stored.connection
          if (ownerKey(owner.organization_id, ustr(owner.employee_uuid), ustr(owner.team_uuid)) !== ownerKey(org, employee, team)) {
            throw new ValueError('page_owner_conflict')
          }
        }
        effective.push(stored ? stored.config : original)
      }
      // Reject conflicting historical windows rather than silently moving cutover.
      const windows = new Set(effective.map(p => JSON.stringify(p['report_binding']['date_from'])))
      if (windows.size !== 1) throw new ValueError('employee_cutover_conflict')
      const policy = structuredClone(effective.find(p => pyTruthy(pyGet(p, 'publish_enabled'))) ?? effective[0])
      delete policy['additional_pages']
      delete policy['product']
      delete policy['product_field']
      const binding = policy['report_binding']
      let earliest: PyDateTime | null = null
      for (const p of effective) {
        const value = parse_datetime(p['report_binding']['new_orders_from'])
        if (value === null) throw new TypeError("'<' not supported between instances of 'NoneType' and 'datetime.datetime'")
        if (earliest === null || whenUs(value) < whenUs(earliest)) earliest = value
      }
      binding['new_orders_from'] = pyIsoformat(earliest!)
      for (const field of ['page_id', 'verified_page_currency', 'amount', 'include_source_ids', 'replace_fixed_test_price']) delete binding[field]
      binding['price_mode'] = 'source'
      const [connection, created] = await get_or_create('WebcakeEmployeeConnection', { key_digest: key_digest(account['token']) }, {
        defaults: { organization_id: org, employee_uuid: employee, team_uuid: team, enabled: pyGet(account, 'enabled') === true, policy } })
      if (ownerKey(connection.organization_id, ustr(connection.employee_uuid), ustr(connection.team_uuid)) !== ownerKey(org, employee, team)) {
        throw new ValueError('connection_owner_conflict')
      }
      if (created) {
        await create('Audit', { actor_uuid: policy['actor_uuid'], action: 'webcake.connection_imported', kind: 'webcake',
          object_uuid: connection.uuid, before: {}, after: { employee_uuid: employee, team_uuid: team, pages: owned.length } })
      } else if (refresh) {
        connection.policy = policy
        await db.query('UPDATE crm_domain_webcakeemployeeconnection SET policy = $1 WHERE uuid = $2', [JSON.stringify(policy), connection.uuid])
        for (const dynamic of (await db.query('SELECT * FROM crm_domain_webcakeconnectedpage WHERE connection_id = $1', [connection.uuid])).rows) {
          if (!pyTruthy(pyGet(dynamic.config, 'dynamic_page'))) continue
          dynamic.config['publish_enabled'] = pyGet(policy, 'publish_enabled', false)
          await db.query('UPDATE crm_domain_webcakeconnectedpage SET config = $1 WHERE page_id = $2', [JSON.stringify(dynamic.config), dynamic.page_id])
        }
        await create('Audit', { actor_uuid: policy['actor_uuid'], action: 'webcake.connection_policy_refreshed', kind: 'webcake',
          object_uuid: connection.uuid, before: {}, after: { publish_enabled: pyGet(policy, 'publish_enabled', false) } })
      }
      for (const c of owned) {
        if (!has(c, 'location')) throw new Error("KeyError: 'location'")
        const [page] = await get_or_create('WebcakeConnectedPage', { page_id: pkParam(c['report_binding']['page_id']) }, {
          defaults: { connection_id: connection.uuid, config: c, location: c['location'], name: pyGet(c, 'page_name', '') } })
        if (String(page.connection_id) !== String(connection.uuid)) throw new ValueError('page_owner_conflict')
      }
    }
    const count = async (table: string) => Number((await db.query(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n)
    return [await count('crm_domain_webcakeemployeeconnection'), await count('crm_domain_webcakeconnectedpage')]
  })
}

/** Internal status only: never includes secrets or customer payloads. */
export const WebcakeConnectionsView = defineView({
  async get(request: Ctx) {
    const ctx = request.auth
    const role = pyGet(ctx, 'role')
    let where = 'TRUE'
    const params: unknown[] = []
    if (['ceo', 'accountant'].includes(role)) {
      // every connection
    } else if (role === 'leader') {
      params.push(((pyGet(ctx, 'teams', []) ?? []) as any[]).map(t => t['uuid']))
      where = 'c.team_uuid = ANY($1::uuid[])'
    } else if (role === 'ads') {
      if (!has(ctx, 'employee_uuid')) throw new Error("KeyError: 'employee_uuid'")
      if (!has(ctx, 'team_uuid')) throw new Error("KeyError: 'team_uuid'")
      params.push(ctx['employee_uuid'], own_teams(ctx))
      where = 'c.employee_uuid = $1::uuid AND c.team_uuid = ANY($2::uuid[])'
    } else {
      throw permissionDenied('Không có quyền xem kết nối.')
    }
    const pages = await pages_with_connection(where, params, 'ORDER BY p.last_received_at DESC LIMIT 100')
    const pending = (await currentDb().query(
      `SELECT u.uuid, u.reason, u.receive_count, u.last_received_at FROM crm_domain_webcakeunresolveddelivery u
         INNER JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = u.connection_id WHERE ${where}
         ORDER BY u.last_received_at DESC LIMIT 100`, params)).rows
    return respond(200, {
      pages: pages.map(p => ({ page_id: String(p.page_id), connection_id: String(p.connection_id),
        employee_uuid: ustr(p.connection.employee_uuid), team_uuid: ustr(p.connection.team_uuid),
        name: p.name, location: p.location, last_received_at: drfJsonDateTime(p.last_received_at) })),
      pending: pending.map(r => ({ uuid: String(r.uuid), reason: r.reason, receive_count: r.receive_count,
        last_received_at: drfJsonDateTime(r.last_received_at) })),
    })
  },
})
