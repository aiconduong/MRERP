// crm_domain/webcake_manage.py — Scoped connection inventory. Checks never send deliveries or change ownership.
//
// URLs (crm_domain/urls.py): webcake/manage/ -> WebcakeManageView, webcake/manage/pages/ -> WebcakeManagePagesView,
// webcake/manage/check/ -> WebcakeCheckView, webcake/manage/configuration/ -> WebcakeConfigurationView.
import { by_person } from './people_teams.js'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ApiError, type Ctx, type Errors, MSG, atomic, boolField, charField, currentDb, defineView, intField, now, permissionDenied, respond, uuidField, validationError } from '@mrerp/core'
import { urlsplit, urlunsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { drfJsonDateTime, pyIsoUtc, tsKey } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyCasefold } from '../../../core/src/extra/crm-sales-py.js'
import { isDict, pyDecodeUtf8, pyEnv, pyGet, pyLen, pyStr, pyStrip, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { localDateOf } from '../../../core/src/extra/crm-webcake-c-time.js'
import { report_display_references } from './campaign_identity.js'
import { create } from './models.js'
import { state } from './webcake_configuration_state.js'
import { key_digest } from './webcake_dynamic.js'
import { FIELDS, SETUP_OPTIONS, ZONE, json_template, people, read_secret, runtime } from './webcake_setup.js'
// Python module namespace exposes these imported names (e.g. connection_search uses webcake_manage.runtime).
export { FIELDS, ZONE, json_template, people, read_secret, runtime } from './webcake_setup.js'
export { key_digest } from './webcake_dynamic.js'
export { state } from './webcake_configuration_state.js'

/** Modules imported inside Python functions (cycles) are loaded lazily, like Python does. */
const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

const has = (o: Record<string, any>, k: string) => Object.prototype.hasOwnProperty.call(o, k)
/** d[k]: KeyError is a plain error (a 500, as in Python). */
const key = (o: any, k: string) => {
  if (!isDict(o) || !has(o, k)) throw new Error(`KeyError: '${k}'`)
  return o[k]
}
/** str(uuid) of a nullable UUID column ('None' for NULL). */
const ustr = (v: unknown) => (v === null || v === undefined ? 'None' : String(v))
const UUID_TEXT = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i
/** filter(pk=value): Django checks the UUID first (a bad one is a 500). */
function pkParam(value: unknown): string {
  const text = pyStr(value)
  if (!UUID_TEXT.test(text)) throw new Error(`“${text}” is not a valid UUID.`)
  return text
}
/** max() of database timestamps (None when empty). */
function latest(values: unknown[]): any {
  let best: any = null
  for (const v of values) if (best === null || tsKey(v as string) > tsKey(best)) best = v
  return best
}

/** Everyone the viewer reads, one row per person and Team (ADR-0168). */
export function read_rows(ctx: Record<string, any>): Record<string, any>[] {
  const teams = new Set<string>(((pyGet(ctx, 'teams', []) ?? []) as any[]).map(t => pyStr(key(t, 'uuid'))))
  let employees = ((pyGet(ctx, 'employees', []) ?? []) as any[]).filter(e => teams.has(key(e, 'team_uuid')))
  if (!pyTruthy(pyGet(ctx, 'team_read_access')) && pyGet(ctx, 'role') === 'ads') {
    employees = employees.filter(e => key(e, 'uuid') === key(ctx, 'employee_uuid'))
  }
  if (!['ceo', 'leader', 'accountant', 'ads', 'viewer'].includes(pyGet(ctx, 'role'))) {
    throw permissionDenied('Không có quyền xem kết nối.')
  }
  return employees
}

/** The same people by uuid, each once (the main Team's row). */
export const read_people = (ctx: Record<string, any>): Record<string, Record<string, any>> => Object.fromEntries(by_person(read_rows(ctx)))

/**
 * ADR-0090: who may open "Cấu hình kết nối". Accountants and the BackOffice Team may not.
 *
 * System admin (superuser claim) and CEO: every Team. Leader: own Teams. Ads and staff
 * without a CRM grant (`viewer` under Team read access): read only, as before.
 */
export function can_open_connections(ctx: Record<string, any>): boolean {
  if (pyGet(ctx, 'mkt_sales_gross') === true || pyGet(ctx, 'role') === 'ceo') return true
  if (!['leader', 'ads', 'viewer'].includes(pyGet(ctx, 'role'))) return false
  const home = ((pyGet(ctx, 'teams', []) ?? []) as any[]).find(t => pyStr(pyGet(t, 'uuid')) === pyStr(pyGet(ctx, 'team_uuid'))) ?? null
  return !(home && pyStrip(pyStr(pyGet(home, 'code', ''))).toUpperCase() === 'BACKOFFICE')
}

export function require_connections(ctx: Record<string, any>): void {
  if (!can_open_connections(ctx)) throw permissionDenied('Kế toán và Team BackOffice không dùng màn Cấu hình kết nối.')
}

export function selected_person(ctx: Record<string, any>, employee: unknown): Record<string, any> {
  const person = read_people(ctx)[pyStr(employee)]
  if (!person) throw permissionDenied('Nhân sự không thuộc phạm vi được xem.')
  return person
}

/** WHERE clause (on crm_domain_webcakeemployeeconnection) of connections(ctx, c). */
async function connections_where(ctx: Record<string, any>, c: Record<string, any>): Promise<{ where: string; params: unknown[] }> {
  const owners = read_rows(ctx)
  const params: unknown[] = [c['report_webhook']['organization_id']]
  if (has(ctx, 'webcake_teams') && (pyTruthy(pyGet(ctx, 'team_read_access')) || ['ceo', 'leader', 'accountant'].includes(pyGet(ctx, 'role')))) {
    const { teams } = await load('webcake_teams')
    params.push((await teams(ctx) as any[]).map(t => t['uuid']))
    return { where: 'organization_id = $1 AND team_uuid = ANY($2::uuid[])', params }
  }
  // Match both current Team and employee. A move never exposes the old Team's pages.
  const pairs: string[] = []
  for (const e of owners) {
    params.push(e['uuid'], e['team_uuid'])
    pairs.push(`(employee_uuid = $${params.length - 1}::uuid AND team_uuid = $${params.length}::uuid)`)
  }
  return { where: `organization_id = $1 AND (${pairs.length ? pairs.join(' OR ') : 'FALSE'})`, params }
}

/** The connections a viewer may see (WebcakeEmployeeConnection rows). */
export async function connections(ctx: Record<string, any>, c: Record<string, any>, { forUpdate = false }: { forUpdate?: boolean } = {}): Promise<any[]> {
  const { where, params } = await connections_where(ctx, c)
  const tail = forUpdate ? ' ORDER BY uuid ASC FOR UPDATE' : ''
  return (await currentDb().query(`SELECT * FROM crm_domain_webcakeemployeeconnection WHERE ${where}${tail}`, params)).rows
}

/** SplitResult.port (Python 3.12): ValueError when not an ASCII number in 0..65535. */
function split_port(netloc: string): number | null {
  const hostinfo = netloc.slice(netloc.lastIndexOf('@') + 1)
  let port: string
  const open = hostinfo.indexOf('[')
  if (open >= 0) {
    const bracketed = hostinfo.slice(open + 1)
    const close = bracketed.indexOf(']')
    const after = close >= 0 ? bracketed.slice(close + 1) : ''
    const colon = after.indexOf(':')
    port = colon >= 0 ? after.slice(colon + 1) : ''
  } else {
    const colon = hostinfo.indexOf(':')
    port = colon >= 0 ? hostinfo.slice(colon + 1) : ''
  }
  if (!port) return null
  if (!/^[0-9]+$/.test(port)) throw new Error('ValueError: Port could not be cast to integer value')
  const n = Number(port)
  if (n < 0 || n > 65535) throw new Error('ValueError: Port out of range 0-65535')
  return n
}

export function clean_location(raw: unknown): string {
  try {
    const p = urlsplit(pyStrip(pyStr(raw)))
    if (p.scheme !== 'https' || !p.hostname || p.username || p.password) return ''
    const port = split_port(p.netloc)
    const host = p.hostname.toLowerCase() + (port && port !== 443 ? `:${port}` : '')
    return urlunsplit(['https', host, p.path.replace(/\/+$/, '') || '/', '', ''])
  } catch {
    return ''
  }
}

export async function write_people(ctx: Record<string, any>): Promise<Record<string, Record<string, any>>> {
  const scoped = { ...ctx }
  if (pyTruthy(pyGet(ctx, 'team_read_access'))) scoped['teams'] = pyGet(ctx, 'write_teams', [])
  try {
    return Object.fromEntries((await people(scoped)).map(e => [e['uuid'], e]))
  } catch (e) {
    if (e instanceof ApiError && e.status === 403 && e.code === 'permission_denied') return {}
    throw e
  }
}

export async function shared_header(c: Record<string, any>, pilot: Record<string, any>): Promise<{ Authorization: string }> {
  // Fixed local secret path, never a user-provided file or URL. Verify every read.
  const path = join(dirname(pyEnv('WEBCAKE_TEST_CONFIG') ?? '/run/webcake-test/config.json'), 'shared-ads-pilot-header.json')
  try {
    const data = JSON.parse(pyDecodeUtf8(readFileSync(path), { sig: true }))
    const value = key(data, 'Authorization')
    if (typeof value !== 'string' || !value.startsWith('Bearer ') || pyLen(value.slice(7)) < 40) throw new Error()
    if (key_digest(value.slice(7)) !== pyGet(pilot, 'key_digest')) throw new Error()
    return { Authorization: value }
  } catch {
    throw validationError('Không đọc được khóa Team hiện tại. Liên hệ quản trị; chưa thay khóa.')
  }
}

export async function configuration_options(ctx: Record<string, any>, c: Record<string, any>, links: any[], { include_deleted = false }: { include_deleted?: boolean } = {}): Promise<Record<string, any>[]> {
  const permitted = await write_people(ctx)
  const options: Record<string, any>[] = []
  for (const row of links) {
    const owner = ustr(row.employee_uuid)
    if (!has(permitted, owner) || !row.enabled) continue
    try {
      await read_secret(row, c, { include_deleted: true })
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) continue // Virtual ownership records have no personal credential.
      throw e
    }
    const binding = pyGet(row.policy ?? {}, 'report_binding', {})
    const fallback = key(permitted[owner], 'code')
    options.push({ id: 'personal:' + String(row.uuid), name: 'CRM - ' + pyGet(binding, 'employee_code', fallback),
      scope: 'personal', employees: [owner], team_uuid: String(row.team_uuid),
      date_from: pyGet(binding, 'date_from') })
  }
  if (!['ceo', 'leader'].includes(pyGet(ctx, 'role'))) return decorate_options(ctx, options, links, include_deleted)
  // The shared receiver accepts verified aliases, not arbitrary ERP codes.
  // Do not offer a Team API that would silently quarantine a new employee.
  const labels = await report_display_references(Object.values(permitted))
  const aliases = new Map<string, Set<string>>()
  const add = (code: string, pair: string) => { if (!aliases.has(code)) aliases.set(code, new Set()); aliases.get(code)!.add(pair) }
  const db = currentDb()
  for (const { history } of (await db.query<{ history: any[] }>('SELECT history FROM crm_domain_campaignrecognition')).rows) {
    for (const entry of history) {
      const raw = pyGet(entry, 'employee_code')
      add(pyStrip(pyStr(pyTruthy(raw) ? raw : '')).toUpperCase(), pyStr(pyGet(entry, 'employee_uuid')) + '|' + pyStr(pyGet(entry, 'team_uuid')))
    }
  }
  for (const link of (await db.query('SELECT employee_uuid, team_uuid, policy FROM crm_domain_webcakeemployeeconnection WHERE organization_id = $1',
    [c['report_webhook']['organization_id']])).rows) {
    const code = pyStrip(pyGet(pyGet(link.policy ?? {}, 'report_binding', {}), 'employee_code', '')).toUpperCase()
    add(code, ustr(link.employee_uuid) + '|' + ustr(link.team_uuid))
  }
  for (const pilot of (pyGet(c, 'shared_ads_pilots', []) ?? []) as any[]) {
    if (pyGet(pilot, 'enabled') !== true || pyGet(pilot, 'scope') !== 'team') continue
    const anchor = links.find(r => String(r.uuid) === pyGet(pilot, 'anchor_connection') && r.enabled
      && String(r.team_uuid) === pyGet(pilot, 'team_uuid') && r.organization_id === pyGet(pilot, 'organization_id')) ?? null
    if (!anchor) continue
    if (pyEnv('WEBCAKE_PAGE_ACCESS_FILE')) {
      const { load: load_access } = await load('webcake_page_access')
      const access = await load_access()
      if (!access['enabled'] || pyGet(access, 'mode', 'pages') !== 'team' || access['team_uuid'] !== String(anchor.team_uuid)) continue
    }
    const members = Object.values(permitted).filter(e => {
      if (e['team_uuid'] !== String(anchor.team_uuid)) return false
      const found = aliases.get(pyStrip(labels[e['uuid']]['code']).toUpperCase())
      return !!found && found.size === 1 && found.has(e['uuid'] + '|' + e['team_uuid'])
    }).map(e => e['uuid'])
    const { teams } = await load('webcake_teams')
    if (!members.length && !(await teams(ctx, true) as any[]).some(t => t['uuid'] === String(anchor.team_uuid))) continue
    const team = ((pyGet(ctx, 'teams', []) ?? []) as any[]).find(t => t['uuid'] === String(anchor.team_uuid))
    const name = team ? pyGet(team, 'name', 'Team') : 'Team'
    options.push({ id: 'team:' + String(anchor.uuid), name: 'CRM - ' + name,
      scope: 'team', employees: members, team_uuid: String(anchor.team_uuid),
      date_from: pyGet(pilot, 'new_employee_report_from') })
  }
  return decorate_options(ctx, options, links, include_deleted)
}

export async function decorate_options(ctx: Record<string, any>, options: Record<string, any>[], links: any[], include_deleted: boolean): Promise<Record<string, any>[]> {
  const by_id = new Map<string, any>(links.map(row => [String(row.uuid), row]))
  const result: Record<string, any>[] = []
  for (const option of options) {
    const id: string = option['id']
    const row = by_id.get(id.slice(id.indexOf(':') + 1))
    if (!row) throw new Error(`KeyError: '${id}'`)
    const saved = state(row, option['scope'])
    if (saved['deleted_at'] && !include_deleted) continue
    result.push({ ...option, name: pyTruthy(saved['name']) ? saved['name'] : option['name'],
      version: pyGet(saved, 'version', 0), deleted: pyTruthy(saved['deleted_at']),
      can_manage: ['ceo', 'leader'].includes(pyGet(ctx, 'role')) })
  }
  const { options: additional_options } = await load('webcake_api_configurations')
  return [...result, ...await additional_options(ctx, {}, links, include_deleted)]
}

/** Metadata only; never infer transport from ownership or historic labels. Page uuid -> observed APIs (newest first). */
export async function observed_apis(pages: any[], ctx: Record<string, any>): Promise<Record<string, Record<string, any>[]>> {
  const labels = await report_display_references(Object.values(read_people(ctx)))
  const db = currentDb()
  const ids = pages.map(p => String(p.page_id))
  const evidence = ids.length ? (await db.query(
    'SELECT * FROM crm_domain_webcakepageapievidence WHERE page_id = ANY($1::uuid[]) ORDER BY last_received_at DESC, id DESC', [ids])).rows : []
  const keys = new Set<string>(evidence.map(e => e.configuration_id))
  const anchors = new Map<string, any>(pages.map(p => [String(p.connection_id), p.connection]))
  // A Team credential can anchor to another employee in the same permitted Team.
  const teams = [...new Set(pages.map(p => String(p.connection.team_uuid)))]
  const orgs = [...new Set(pages.map(p => p.connection.organization_id))]
  if (teams.length && orgs.length) {
    for (const a of (await db.query('SELECT * FROM crm_domain_webcakeemployeeconnection WHERE team_uuid = ANY($1::uuid[]) AND organization_id = ANY($2::text[])', [teams, orgs])).rows) {
      anchors.set(String(a.uuid), a)
    }
  }
  const apis = new Map<string, any>()
  if (anchors.size) {
    for (const a of (await db.query('SELECT * FROM crm_domain_webcakeapiconfiguration WHERE anchor_id = ANY($1::uuid[])', [[...anchors.keys()]])).rows) {
      apis.set(String(a.uuid), a)
    }
  }
  const metadata = new Map<string, Record<string, any>>()
  for (const k of keys) {
    const colon = k.indexOf(':')
    if (colon < 0) throw new Error('ValueError: not enough values to unpack (expected 2, got 1)')
    const scope = k.slice(0, colon), ident = k.slice(colon + 1)
    if (scope === 'api') {
      const a = apis.get(ident)
      if (a) metadata.set(k, { id: k, name: a.name, deleted: Boolean(a.deleted_at) })
    } else if (anchors.has(ident)) {
      const a = anchors.get(ident)
      const saved = state(a, scope)
      const code = pyGet(labels[ustr(a.employee_uuid)] ?? {}, 'code') || pyGet(pyGet(a.policy ?? {}, 'report_binding', {}), 'employee_code', '')
      const team = ((pyGet(ctx, 'teams', []) ?? []) as any[]).find(t => t['uuid'] === String(a.team_uuid))
      const team_name = team ? pyGet(team, 'name', 'Team') : 'Team'
      metadata.set(k, { id: k, name: pyTruthy(saved['name']) ? saved['name'] : 'CRM - ' + (scope === 'team' ? team_name : code),
        deleted: pyTruthy(saved['deleted_at']) })
    }
  }
  const by_page: Record<string, Record<string, any>[]> = {}
  for (const e of evidence) {
    const meta = metadata.get(e.configuration_id) ?? { id: e.configuration_id, name: 'API không còn khả dụng', deleted: true }
    ;(by_page[String(e.page_id)] ??= []).push({ ...meta, last_received_at: e.last_received_at })
  }
  return by_page
}

/** The pages of the viewer's connections (datetimes stay database values; present() writes them as DRF does). */
export async function page_rows(ctx: Record<string, any>, c: Record<string, any>): Promise<Record<string, any>[]> {
  const db = currentDb()
  const links = await connections(ctx, c)
  const link_ids = links.map(l => String(l.uuid))
  const pages = link_ids.length ? (await db.query(
    `SELECT p.*, to_jsonb(c.*) AS _connection FROM crm_domain_webcakeconnectedpage p
       INNER JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = p.connection_id
      WHERE p.connection_id = ANY($1::uuid[]) ORDER BY p.name ASC, p.page_id ASC`, [link_ids])).rows : []
  for (const p of pages) { p.connection = p._connection; delete p._connection }
  const ids = pages.map(p => String(p.page_id))
  const observed = await observed_apis(pages, ctx)
  const org = c['report_webhook']['organization_id']
  const inbox = new Map<string, any>()
  const accepted = new Map<string, any>()
  // 28/11 (user: "bỏ nút phân bổ đi -> tự động sắp xếp tên nhân sự luôn"): a Team-key page has no owner; the form
  // Ads code names the person of each order (ADR-0098), so the page is listed under everyone who has orders on it.
  const people_on = new Map<string, any[]>()
  const names = read_people(ctx)
  if (ids.length) {
    for (const r of (await db.query(
      `SELECT page_id, MAX(last_received_at) AS received_at, COUNT(uuid) FILTER (WHERE state = 'pending') AS pending
         FROM crm_domain_webcakewebhookinbox WHERE organization_id = $1 AND page_id = ANY($2::uuid[]) GROUP BY page_id`, [org, ids])).rows) {
      inbox.set(String(r.page_id), { page_id: r.page_id, received_at: r.received_at, pending: Number(r.pending) })
    }
    const grouped = (await db.query(
      `SELECT b.page_id, b.team_uuid, b.employee_uuid, COUNT(o.id) AS orders, MAX(s.source_created_at) AS last_order_at
         FROM crm_domain_webcakereportorder o
         INNER JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id
         INNER JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id
        WHERE b.organization_id = $1 AND b.page_id = ANY($2::uuid[]) AND o.state = 'accepted' AND NOT s.known_test
        GROUP BY b.page_id, b.team_uuid, b.employee_uuid ORDER BY orders DESC`, [org, ids])).rows
    for (const r of grouped) accepted.set([String(r.page_id), ustr(r.employee_uuid), ustr(r.team_uuid)].join('|'), r.last_order_at)
    const restricted = !pyTruthy(pyGet(ctx, 'team_read_access')) && pyGet(ctx, 'role') === 'ads'
    for (const r of grouped) {
      // An Ads account sees only its own orders (read_people), never other people's counts.
      if (r.employee_uuid && (!restricted || has(names, String(r.employee_uuid)))) {
        const k = String(r.page_id) + '|' + String(r.team_uuid)
        if (!people_on.has(k)) people_on.set(k, [])
        people_on.get(k)!.push({ ...r, orders: Number(r.orders) })
      }
    }
  }
  const result: Record<string, any>[] = []
  for (const p of pages) {
    const owner = p.connection.employee_uuid ? String(p.connection.employee_uuid) : null
    const team = ustr(p.connection.team_uuid)
    const receipt = inbox.get(String(p.page_id)) ?? {}
    const on_page = people_on.get(String(p.page_id) + '|' + team) ?? []
    const last = owner ? (accepted.get([String(p.page_id), owner, team].join('|')) ?? null) : latest(on_page.map(r => r.last_order_at))
    const page_state = !p.connection.enabled ? 'disabled' : receipt['pending'] ? 'attention' : last ? 'active' : Object.keys(receipt).length ? 'no_orders' : 'unverified'
    const holder = owner === null ? undefined : names[owner]
    const seen = observed[String(p.page_id)] ?? []
    result.push({ page_id: String(p.page_id), employee_uuid: owner, team_uuid: team,
      employee_name: holder ? pyGet(holder, 'name', owner === null ? 'Chưa phân bổ' : 'Nhân sự cũ') : (owner === null ? 'Chưa phân bổ' : 'Nhân sự cũ'),
      name: p.name || 'Page chưa có tên', location: clean_location(p.location),
      last_received_at: pyGet(receipt, 'received_at'), last_order_at: last,
      pending: pyGet(receipt, 'pending', 0), state: page_state,
      source: pyGet(p.config ?? {}, 'source_platform') || 'webcake', // ADR-0109
      order_people: on_page.map(r => ({ uuid: String(r.employee_uuid),
        name: pyGet(names[String(r.employee_uuid)] ?? {}, 'name', 'Nhân sự cũ'),
        orders: r.orders, last_order_at: r.last_order_at })),
      last_api: seen.length ? seen[0] : null, observed_apis: seen })
  }
  return result
}

/** A page row as DRF's JSONEncoder writes it (datetimes as ISO text, UTC as "Z"). */
export function present(p: Record<string, any>): Record<string, any> {
  const api = (a: Record<string, any>) => ({ ...a, last_received_at: drfJsonDateTime(a['last_received_at']) })
  return { ...p, last_received_at: drfJsonDateTime(p['last_received_at']), last_order_at: drfJsonDateTime(p['last_order_at']),
    order_people: (p['order_people'] as any[]).map(r => ({ ...r, last_order_at: drfJsonDateTime(r['last_order_at']) })),
    last_api: p['last_api'] ? api(p['last_api']) : null, observed_apis: (p['observed_apis'] as any[]).map(api) }
}

/** ManageQuery */
export function ManageQuery(query: Record<string, any>): { team?: string; employee?: string; search?: string; attention: boolean; page: number; page_size: number; location?: string; configuration?: string } {
  // Field.get_value for QueryDict input: an empty value of a non-required field without allow_blank counts as missing.
  const data: Record<string, any> = {}
  for (const [k, v] of Object.entries(query)) {
    if (v === '' && ['team', 'employee', 'attention', 'page', 'page_size', 'location'].includes(k)) continue
    data[k] = v
  }
  const errors: Errors = {}
  const team = uuidField(data, 'team', errors, { required: false })
  const employee = uuidField(data, 'employee', errors, { required: false })
  const search = charField(data, 'search', errors, { required: false, allowBlank: true, maxLength: 200 })
  const attention = boolField(data, 'attention', errors, { required: false, default: false })
  const page = intField(data, 'page', errors, { min: 1, required: false, default: 1 })
  // The connection tree reads a whole Team at once; the table keeps 20 per page.
  const page_size = intField(data, 'page_size', errors, { min: 1, max: 500, required: false, default: 20 })
  const location = charField(data, 'location', errors, { required: false, maxLength: 1500 })
  const configuration = charField(data, 'configuration', errors, { required: false, maxLength: 80, allowBlank: true })
  if (Object.keys(errors).length) throw validationError(errors)
  const out: ReturnType<typeof ManageQuery> = { attention: attention as boolean, page: page as number, page_size: page_size as number }
  if (team !== undefined) out.team = team!
  if (employee !== undefined) out.employee = employee!
  if (search !== undefined) out.search = search!
  if (location !== undefined) out.location = location!
  if (configuration !== undefined) out.configuration = configuration!
  return out
}

export const QUERY = [['employee', 'uuid'], ['search', 'str'], ['attention', 'bool'], ['page', 'int'], ['page_size', 'int'], ['location', 'str'], ['configuration', 'str'], ['team', 'uuid']]

async function manage_get(request: Ctx) {
  require_connections(request.auth)
  const [c] = await runtime()
  const owners = read_people(request.auth)
  const rows = await page_rows(request.auth, c)
  const labels = await report_display_references(Object.values(owners))
  const writable = await write_people(request.auth)
  const links = await connections(request.auth, c)
  const { team_policy } = await load('webcake_team_mapping')
  const result: Record<string, any>[] = []
  for (const [k, e] of Object.entries(owners)) {
    const own = rows.filter(p => p['employee_uuid'] === k)
    const policy = await team_policy(e['team_uuid'])
    if (!own.length && !(pyTruthy(pyGet(e, 'webcake_eligible')) && (has(request.auth, 'webcake_teams') || policy === null || policy === undefined || pyGet(policy, 'profile') === 'books_php_v1'))) continue
    const last = own.map(p => p['last_order_at']).filter(Boolean)
    result.push({ uuid: k, name: pyGet(e, 'name', pyGet(e, 'code', '')), code: pyGet(e, 'code', ''),
      source_code: labels[k]['code'], team_uuid: e['team_uuid'], pages: own.length,
      attention: own.filter(p => ['attention', 'disabled'].includes(p['state'])).length,
      last_order_at: last.length ? drfJsonDateTime(latest(last)) : null,
      page_search: own.map(p => p['name'] + ' ' + p['location']).join(' '),
      can_configure: has(writable, k),
      can_create: has(writable, k) && ['ceo', 'leader'].includes(key(request.auth, 'role')) && !links.some(r => ustr(r.employee_uuid) === k) })
  }
  const configs = await configuration_options(request.auth, c, links)
  for (const option of configs) {
    option['last_seen_pages'] = rows.filter(p => p['last_api'] !== null && p['last_api']['id'] === option['id']).length
  }
  const filters = new Map<string, Record<string, any>>()
  for (const p of rows) if (p['last_api']) filters.set(p['last_api']['id'], { id: p['last_api']['id'], name: p['last_api']['name'] })
  const { teams } = await load('webcake_teams')
  const writable_teams = new Set<string>((await teams(request.auth, true) as any[]).map(t => t['uuid']))
  const team_rows: Record<string, any>[] = []
  for (const t of await teams(request.auth) as any[]) {
    // ADR-0109: LadiPage pages have their own tile in Doanh số; Webcake counts stay Webcake only.
    const ladi = rows.filter(p => p['team_uuid'] === t['uuid'] && p['source'] === 'ladipage').length
    const own = rows.filter(p => p['team_uuid'] === t['uuid'] && p['source'] !== 'ladipage')
    const last = own.map(p => p['last_order_at']).filter(Boolean)
    team_rows.push({ ...t, pages: own.length, ladipage_pages: ladi, unassigned: own.filter(p => p['employee_uuid'] === null).length,
      attention: own.filter(p => ['attention', 'disabled'].includes(p['state'])).length, last_order_at: last.length ? drfJsonDateTime(latest(last)) : null,
      can_configure: writable_teams.has(t['uuid']), page_search: own.map(p => p['name'] + ' ' + p['location']).join(' ') })
  }
  const write_teams = has(request.auth, 'write_teams') ? request.auth['write_teams'] : pyGet(request.auth, 'teams', [])
  return respond(200, { teams: team_rows, people: result, configurations: configs, api_filters: [...filters.values()],
    unverified_pages: rows.filter(p => p['last_api'] === null).length,
    can_create_configuration: ['ceo', 'leader'].includes(pyGet(request.auth, 'role')) && Object.keys(writable).length > 0,
    create_teams: (write_teams as any[]).filter(t => Object.values(writable).some(e => e['team_uuid'] === t['uuid'])),
    today: localDateOf(now(), ZONE) })
}

export const WebcakeManageView = defineView({ get: manage_get }, SETUP_OPTIONS)

export const WebcakeManagePagesView = defineView({
  async get(request: Ctx) {
    require_connections(request.auth)
    const q = ManageQuery(request.query)
    const [c] = await runtime()
    let rows: Record<string, any>[]
    if (q.team) {
      const { require_team } = await load('webcake_teams')
      await require_team(request.auth, q.team)
      rows = (await page_rows(request.auth, c)).filter(p => p['team_uuid'] === String(q.team))
    } else {
      const person = selected_person(request.auth, q.employee ?? null)
      rows = (await page_rows(request.auth, c)).filter(p => p['employee_uuid'] === person['uuid'])
    }
    rows = rows.filter(p => p['source'] !== 'ladipage') // ADR-0109: the LadiPage tile lists its own pages
    const needle = pyCasefold(q.search ?? '')
    rows = rows.filter(p => pyCasefold(p['name'] + ' ' + p['location']).includes(needle)
      && (!q.attention || ['attention', 'disabled'].includes(p['state'])))
    const api_filter = q.configuration
    if (api_filter) {
      rows = rows.filter(p => (api_filter === 'unverified' ? p['last_api'] === null : p['last_api'] !== null && p['last_api']['id'] === api_filter))
    }
    const size = q.page_size
    const start = (q.page - 1) * size
    let results = rows.slice(start, start + size).map(present)
    if (q.team) { // user 28/11: orders and sales of the day per page, as in the LadiPage table
      const { today_by_page } = await load('page_today')
      const today: Record<string, any> = await today_by_page(String(q.team), results.map(p => p['page_id']))
      results = results.map(p => ({ ...p, today_orders: pyGet(today[p['page_id']] ?? {}, 'orders', 0),
        today_sales: pyGet(today[p['page_id']] ?? {}, 'sales') }))
    }
    return respond(200, { count: rows.length, results })
  },
}, SETUP_OPTIONS)

const CHECK_MESSAGES = (team: boolean): Record<string, string> => ({
  active: team ? 'Đã nhận đơn đúng Team.' : 'Đã nhận đơn đúng nhân sự.', attention: 'Đã nhận dữ liệu; có đơn cần kiểm tra.',
  no_orders: 'Đã nhận dữ liệu, chưa có đơn được ghi nhận.', unverified: 'Chưa có dữ liệu gửi về.',
  disabled: 'Kết nối đã tắt. Liên hệ quản trị.',
})

export const WebcakeCheckView = defineView({
  async get(request: Ctx) {
    require_connections(request.auth)
    const q = ManageQuery(request.query)
    let person: Record<string, any> | null = null
    if (q.team) {
      const { require_team } = await load('webcake_teams')
      await require_team(request.auth, q.team)
    } else {
      person = selected_person(request.auth, q.employee ?? null)
    }
    const location = clean_location(q.location ?? '')
    if (!location) throw validationError('Nhập URL page HTTPS hợp lệ.')
    const [c] = await runtime()
    const matches = (await page_rows(request.auth, c)).filter(p => p['location'] === location)
    if (matches.length > 1 || matches.some(p => (q.team ? p['team_uuid'] !== String(q.team) : p['employee_uuid'] !== person!['uuid']))) {
      return { state: 'conflict', message: 'Page đã có liên kết khác. Không thay nhân sự.' }
    }
    if (matches.length) {
      const p = matches[0]
      return { state: p['state'], message: CHECK_MESSAGES(!!q.team)[p['state']], page: present(p) }
    }
    // Report pending delivery only for the selected owner; never return raw payload/customer data.
    const ids = (await connections(request.auth, c)).map(r => String(r.uuid))
    if (ids.length) {
      const extra = q.team ? 'c.team_uuid = $2::uuid' : 'c.employee_uuid = $2::uuid'
      const unresolved = (await currentDb().query(
        `SELECT u.uuid, u.payload, u.reason FROM crm_domain_webcakeunresolveddelivery u
           INNER JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = u.connection_id
          WHERE u.connection_id = ANY($1::uuid[]) AND ${extra}`, [ids, q.team ? q.team : person!['uuid']])).rows
      for (const row of unresolved) {
        if (clean_location(pyGet(row.payload ?? {}, 'location', '')) === location) {
          return { state: 'attention', message: 'Đã nhận dữ liệu nhưng chưa xác nhận được liên kết. Liên hệ quản trị.' }
        }
      }
    }
    return { state: 'unverified', message: 'Chưa nhận được dữ liệu cho page trong phạm vi này.' }
  },
}, SETUP_OPTIONS)

/** ConfigurationInput */
export function ConfigurationInput(data: any): { team_uuid?: string; employee_uuid?: string; configuration_id: string } {
  const errors: Errors = {}
  const team_uuid = uuidField(data, 'team_uuid', errors, { required: false })
  const employee_uuid = uuidField(data, 'employee_uuid', errors, { required: false })
  const configuration_id = charField(data, 'configuration_id', errors, { maxLength: 80 })
  if (Object.keys(errors).length) throw validationError(errors)
  const out: { team_uuid?: string; employee_uuid?: string; configuration_id: string } = { configuration_id: configuration_id! }
  if (team_uuid !== undefined) out.team_uuid = team_uuid!
  if (employee_uuid !== undefined) out.employee_uuid = employee_uuid!
  return out
}

const CONFIGURATION_ID = /^(personal|team|api):[0-9a-fA-F-]{36}$/

/** ConfigurationEditInput */
export function ConfigurationEditInput(data: any): { configuration_id: string; version: number; name?: string; confirm: boolean } {
  const errors: Errors = {}
  let configuration_id = charField(data, 'configuration_id', errors)
  if (typeof configuration_id === 'string' && !CONFIGURATION_ID.test(configuration_id)) {
    errors['configuration_id'] = [MSG['RegexField.invalid']]
    configuration_id = undefined
  }
  const version = intField(data, 'version', errors, { min: 0 })
  const name = charField(data, 'name', errors, { minLength: 1, maxLength: 120, required: false })
  const confirm = boolField(data, 'confirm', errors, { required: false, default: false })
  if (Object.keys(errors).length) throw validationError(errors)
  const out: { configuration_id: string; version: number; name?: string; confirm: boolean } = { configuration_id: configuration_id!, version: version!, confirm: confirm as boolean }
  if (name !== undefined) out.name = name!
  return out
}

async function change(request: Ctx, deleting = false) {
  if (!['ceo', 'leader'].includes(pyGet(request.auth, 'role'))) {
    throw permissionDenied('Chỉ CEO/Leader được sửa cấu hình trong Team quản lý.')
  }
  const b = ConfigurationEditInput(request.data)
  if (deleting && !b.confirm) throw validationError('Xác nhận ngừng nhận đơn mới qua cấu hình này.')
  if (!deleting && !has(b, 'name')) throw validationError({ name: 'Nhập tên cấu hình.' })
  const [c] = await runtime()
  return atomic(async () => {
    const db = currentDb()
    if (b.configuration_id.startsWith('api:')) {
      const row = (await db.query('SELECT * FROM crm_domain_webcakeapiconfiguration WHERE uuid = $1 ORDER BY uuid LIMIT 1 FOR UPDATE',
        [pkParam(b.configuration_id.slice(4))])).rows[0] ?? null
      const options = await configuration_options(request.auth, c, await connections(request.auth, c), { include_deleted: true })
      const option = options.find(o => o['id'] === b.configuration_id && o['can_manage']) ?? null
      if (!row || !option) throw permissionDenied('Không có quyền sửa cấu hình này.')
      if (row.version !== b.version || row.deleted_at) return respond(409, { detail: 'Cấu hình đã thay đổi. Làm mới rồi thử lại.' })
      const before = { name: row.name, version: row.version }
      row.version += 1
      if (deleting) row.deleted_at = pyIsoUtc(now())
      else row.name = b.name
      await db.query('UPDATE crm_domain_webcakeapiconfiguration SET name = $1, deleted_at = $2, version = $3 WHERE uuid = $4',
        [row.name, row.deleted_at, row.version, row.uuid])
      await create('Audit', { actor_uuid: key(request.auth, 'employee_uuid'), kind: 'webcake', object_uuid: row.uuid,
        action: deleting ? 'webcake.configuration_deleted' : 'webcake.configuration_renamed', before,
        after: { name: row.name, version: row.version, scope: row.scope, deleted: deleting } })
      return { id: option['id'], name: row.name, version: row.version, deleted: deleting }
    }
    // Lock the credential owner, shared with incoming-delivery resolution.
    const rows = await connections(request.auth, c, { forUpdate: true })
    const options = await configuration_options(request.auth, c, rows, { include_deleted: true })
    const option = options.find(o => o['id'] === b.configuration_id && o['can_manage']) ?? null
    if (!option) throw permissionDenied('Không có quyền sửa cấu hình này.')
    if (option['version'] !== b.version || option['deleted']) return respond(409, { detail: 'Cấu hình đã thay đổi. Làm mới rồi thử lại.' })
    const id: string = option['id']
    const row = rows.find(r => String(r.uuid) === id.slice(id.indexOf(':') + 1))
    if (!row) throw new Error('StopIteration')
    const previous = { name: option['name'], version: option['version'], deleted: false }
    const updated: Record<string, any> = { name: deleting ? option['name'] : b.name, version: option['version'] + 1 }
    if (deleting) updated['deleted_at'] = pyIsoUtc(now())
    const policy = row.policy ?? {}
    row.policy = { ...policy, api_configurations: { ...pyGet(policy, 'api_configurations', {}), [option['scope']]: updated } }
    await db.query('UPDATE crm_domain_webcakeemployeeconnection SET policy = $1 WHERE uuid = $2', [JSON.stringify(row.policy), row.uuid])
    await create('Audit', { actor_uuid: key(request.auth, 'employee_uuid'), kind: 'webcake', object_uuid: row.uuid,
      action: deleting ? 'webcake.configuration_deleted' : 'webcake.configuration_renamed',
      before: previous, after: { ...updated, scope: option['scope'] } })
    return { id: option['id'], ...updated, deleted: deleting }
  })
}

export const WebcakeConfigurationView = defineView({
  async patch(request: Ctx) {
    return change(request)
  },
  async delete(request: Ctx) {
    return change(request, true)
  },
  async post(request: Ctx) {
    require_connections(request.auth)
    const data = ConfigurationInput(request.data)
    const employee = data.employee_uuid ?? ''
    const team = data.team_uuid ?? ''
    if (team) {
      const { require_team } = await load('webcake_teams')
      await require_team(request.auth, team, true)
    }
    const [c, url] = await runtime()
    const options = await configuration_options(request.auth, c, await connections(request.auth, c))
    const option = options.find(o => o['id'] === data.configuration_id && (team ? o['team_uuid'] === team : (o['employees'] as string[]).includes(employee))) ?? null
    if (!option) throw permissionDenied('Không có quyền dùng cấu hình này cho nhân sự đã chọn.')
    const id: string = option['id']
    const object_id = id.slice(id.indexOf(':') + 1)
    let header: { Authorization: string }
    if (id.startsWith('api:')) {
      const { header: api_header } = await load('webcake_api_configurations')
      const row = (await currentDb().query('SELECT * FROM crm_domain_webcakeapiconfiguration WHERE uuid = $1', [pkParam(object_id)])).rows[0]
      if (!row) throw new Error('WebcakeApiConfiguration matching query does not exist.')
      header = await api_header(row)
    } else if (option['scope'] === 'team') {
      const pilot = ((key(c, 'shared_ads_pilots') ?? []) as any[]).find(p => pyGet(p, 'enabled') === true && pyGet(p, 'scope') === 'team'
        && pyGet(p, 'anchor_connection') === object_id)
      if (!pilot) throw new Error('StopIteration')
      header = await shared_header(c, pilot)
    } else {
      const found = (await connections(request.auth, c)).filter(r => String(r.uuid) === object_id && r.enabled)
      if (found.length !== 1) throw new Error(found.length ? 'MultipleObjectsReturned' : 'WebcakeEmployeeConnection matching query does not exist.')
      header = { Authorization: 'Bearer ' + await read_secret(found[0], c) }
    }
    const person = (await write_people(request.auth))[employee]
    const code = person ? (await report_display_references([person]))[employee]['code'] : null
    await create('Audit', { actor_uuid: key(request.auth, 'employee_uuid'), action: 'webcake.configuration_read', kind: 'webcake',
      object_uuid: object_id, before: {}, after: { employee_uuid: employee, scope: option['scope'] } })
    return respond(200, { ...option, endpoint: url, method: 'POST', content_type: 'application/json',
      header, ads_code: option['scope'] === 'team' ? code : null,
      fields: FIELDS.map(f => ({ source: f, target: f })), json_template: json_template() })
  },
}, SETUP_OPTIONS)
