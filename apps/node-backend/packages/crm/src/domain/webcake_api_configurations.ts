// Port of crm_domain/webcake_api_configurations.py: additional credentials and observed transport; never rewrite
// booked money.
import { randomBytes } from 'node:crypto'
import { ApiError, type Ctx, type Errors, atomic, charField, choiceField, currentDb, defineView, localDate, now, permissionDenied, respond, uuidField, validationError } from '@mrerp/core'
import { tsKey } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyEnv, pyStr, pyStrip } from '../../../core/src/extra/crm-webcake-a-py.js'
import { sessionBridge } from '../platform/identity.js'
import { report_display_references } from './campaign_identity.js'
import { create } from './models.js'
import { lock } from './webcake_blacklist.js'

/** Modules not ported yet (or that would import each other in a cycle) are loaded lazily, like Python does. */
const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

const SETUP_HEADERS = { 'cache-control': 'no-store, private', pragma: 'no-cache' } // WebcakeSetupView.finalize_response
const SETUP_OPTIONS = { authenticate: async (ctx: Ctx) => { Object.assign(ctx.responseHeaders, SETUP_HEADERS); await sessionBridge(ctx) } }

const isOSError = (e: unknown) => !(e instanceof ApiError) && typeof e === 'object' && e !== null && ('errno' in e || 'syscall' in e)

/**
 * AuthenticationFailed raised while TestWebhookAuth authenticates (webcake_test): that authenticator has
 * authenticate_header 'Bearer', so DRF answers 401 with WWW-Authenticate.
 */
export const authenticationFailed = (detail: string, code = 'authentication_failed') =>
  new ApiError(401, detail, code, { 'www-authenticate': 'Bearer' })

/** str(uuid) of a nullable UUID column ('None' for NULL). */
const ustr = (v: unknown) => (v === null || v === undefined ? 'None' : String(v))

/** SimpleNamespace(pk='api-<uuid>', policy={}, key_digest=...): the key file of an API configuration. */
export function secret_record(row: { uuid: string; key_digest: string }): { pk: string; uuid: string; policy: Record<string, any>; key_digest: string } {
  return { pk: 'api-' + String(row.uuid), uuid: 'api-' + String(row.uuid), policy: {}, key_digest: row.key_digest }
}

export async function header(row: { uuid: string; key_digest: string; deleted_at: unknown }): Promise<{ Authorization: string }> {
  if (row.deleted_at) throw permissionDenied('Cấu hình API đã bị xóa.')
  const { read_secret } = await load('webcake_setup')
  return { Authorization: 'Bearer ' + await read_secret(secret_record(row), {}) }
}

/** Employees of the Team whose report code is a verified alias of exactly that employee in that Team. */
export async function verified_members(permitted: Record<string, any>, org: string, team: string): Promise<string[]> {
  const labels = await report_display_references(Object.values(permitted))
  const aliases = new Map<string, Set<string>>()
  const add = (code: string, pair: string) => { if (!aliases.has(code)) aliases.set(code, new Set()); aliases.get(code)!.add(pair) }
  const db = currentDb()
  for (const { history } of (await db.query<{ history: any[] }>('SELECT history FROM crm_domain_campaignrecognition')).rows) {
    for (const entry of history) {
      const code = Object.prototype.hasOwnProperty.call(entry, 'employee_code') ? entry['employee_code'] : ''
      add(pyStrip(pyStr(code)).toUpperCase(), pyStr(entry['employee_uuid']) + '|' + pyStr(entry['team_uuid']))
    }
  }
  for (const link of (await db.query('SELECT employee_uuid, team_uuid, policy FROM crm_domain_webcakeemployeeconnection WHERE organization_id = $1', [org])).rows) {
    const binding = link.policy?.['report_binding'] ?? {}
    const code = Object.prototype.hasOwnProperty.call(binding, 'employee_code') ? binding['employee_code'] : ''
    add(pyStrip(code).toUpperCase(), ustr(link.employee_uuid) + '|' + ustr(link.team_uuid))
  }
  return Object.values(permitted).filter((e: any) => {
    if (e['team_uuid'] !== team) return false
    const found = aliases.get(pyStrip(labels[e['uuid']]['code']).toUpperCase())
    return !!found && found.size === 1 && found.has(e['uuid'] + '|' + team)
  }).map((e: any) => e['uuid'])
}

/** Additional API configurations of these connections, as options of "Cấu hình kết nối". */
export async function options(ctx: Record<string, any>, c: Record<string, any>, links: { uuid: string }[], include_deleted = false): Promise<Record<string, any>[]> {
  const { write_people } = await load('webcake_manage')
  const permitted: Record<string, any> = await write_people(ctx)
  const result: Record<string, any>[] = []
  const ids = [...links].map(l => String(l.uuid))
  if (!ids.length) return result
  const db = currentDb()
  const rows = (await db.query('SELECT * FROM crm_domain_webcakeapiconfiguration WHERE anchor_id = ANY($1::uuid[])', [ids])).rows
  const anchors = new Map<string, any>()
  if (rows.length) {
    for (const a of (await db.query('SELECT * FROM crm_domain_webcakeemployeeconnection WHERE uuid = ANY($1::uuid[])', [[...new Set(rows.map(r => String(r.anchor_id)))]])).rows) {
      anchors.set(String(a.uuid), a)
    }
  }
  for (const row of rows) {
    const anchor = anchors.get(String(row.anchor_id))
    if ((row.deleted_at && !include_deleted) || !anchor.enabled) continue
    if (row.scope === 'team') {
      const { teams } = await load('webcake_teams')
      if (new Set((teams(ctx, true) as any[]).map(t => t['uuid'])).has(String(anchor.team_uuid))) {
        result.push({ id: 'api:' + String(row.uuid), name: row.name, scope: 'team', employees: [],
          team_uuid: String(anchor.team_uuid), date_from: row.date_from, version: row.version,
          deleted: Boolean(row.deleted_at), can_manage: true })
        continue
      }
    }
    const owner = ustr(anchor.employee_uuid)
    if (!Object.prototype.hasOwnProperty.call(permitted, owner)) continue
    let members: string[]
    if (row.scope === 'team') {
      if (!['ceo', 'leader'].includes(ctx['role'])) continue
      members = await verified_members(permitted, anchor.organization_id, String(anchor.team_uuid))
    } else {
      members = [owner]
    }
    if (!members.length) continue
    result.push({ id: 'api:' + String(row.uuid), name: row.name, scope: row.scope,
      employees: members, team_uuid: String(anchor.team_uuid), date_from: row.date_from,
      version: row.version, deleted: Boolean(row.deleted_at), can_manage: ['ceo', 'leader'].includes(ctx['role']) })
  }
  return result
}

export async function authenticated(config: Record<string, any>, digest: string): Promise<Record<string, any> | null> {
  const db = currentDb()
  const row = (await db.query('SELECT * FROM crm_domain_webcakeapiconfiguration WHERE key_digest = $1 ORDER BY uuid LIMIT 1', [digest])).rows[0]
  if (!row) return null
  row.anchor = (await db.query('SELECT * FROM crm_domain_webcakeemployeeconnection WHERE uuid = $1', [row.anchor_id])).rows[0]
  require_active(row, config)
  const extra: Record<string, any> = { _api_configuration_id: String(row.uuid) }
  if (row.scope === 'team') {
    const pilot: Record<string, any> = { enabled: true, scope: 'team', anchor_connection: String(row.anchor_id),
      organization_id: row.anchor.organization_id, team_uuid: String(row.anchor.team_uuid),
      new_employee_report_from: row.date_from }
    const { shared_allowed } = await load('webcake_page_access')
    if (!row.anchor.policy?.['team_receiver'] && !['development', 'test'].includes(pyEnv('CRM_ENV') as string) && !await shared_allowed(pilot)) {
      throw authenticationFailed('Phạm vi nhận dữ liệu chưa bật.')
    }
    pilot['team_receiver'] = Boolean(row.anchor.policy?.['team_receiver'])
    extra['_shared_ads_pilot'] = pilot
  } else {
    extra['_connection_id'] = String(row.anchor_id)
  }
  return { ...config, ...extra }
}

export function require_active(row: { deleted_at: unknown; anchor: { enabled: boolean; organization_id: string } }, config: Record<string, any>): void {
  if (row.deleted_at || !row.anchor.enabled || row.anchor.organization_id !== config['report_webhook']['organization_id']) {
    throw authenticationFailed('Cấu hình API không còn hoạt động.', 'webcake_configuration_deleted')
  }
}

export function credential_id(config: Record<string, any>): string | null {
  if (config['_api_configuration_id']) return 'api:' + config['_api_configuration_id']
  if (config['_shared_ads_pilot']) return 'team:' + config['_shared_ads_pilot']['anchor_connection']
  if (config['_connection_id']) return 'personal:' + config['_connection_id']
  return null
}

/** WebcakePageApiEvidence get_or_create by (page, credential); later receipts count up and keep the latest time. */
export async function record_delivery(config: Record<string, any>, page_id: string, received_at: Date | string): Promise<void> {
  const key = credential_id(config)
  if (!key) return
  const db = currentDb()
  const existing = (await db.query('SELECT * FROM crm_domain_webcakepageapievidence WHERE page_id = $1::uuid AND configuration_id = $2 ORDER BY id LIMIT 1', [page_id, key])).rows[0]
  if (!existing) {
    try {
      await atomic(() => db.query(`INSERT INTO crm_domain_webcakepageapievidence (configuration_id, first_received_at, last_received_at, receipt_count, page_id)
        VALUES ($1, $2, $2, 1, $3::uuid)`, [key, received_at, page_id]))
      return
    } catch (e: any) {
      if (e?.code !== '23505') throw e
    }
  }
  const row = existing ?? (await db.query('SELECT * FROM crm_domain_webcakepageapievidence WHERE page_id = $1::uuid AND configuration_id = $2 ORDER BY id LIMIT 1', [page_id, key])).rows[0]
  const last = tsKey(row.last_received_at) >= tsKey(received_at) ? row.last_received_at : received_at
  await db.query('UPDATE crm_domain_webcakepageapievidence SET receipt_count = $1, last_received_at = $2 WHERE id = $3', [row.receipt_count + 1, last, row.id])
}

/** CreateConfigurationInput */
function create_configuration_input(data: any) {
  const errors: Errors = {}
  const name = charField(data, 'name', errors, { minLength: 1, maxLength: 120 })
  const scope = choiceField(data, 'scope', errors, ['personal', 'team'] as const)
  const team_uuid = uuidField(data, 'team_uuid', errors)
  const employee_uuid = uuidField(data, 'employee_uuid', errors, { required: false })
  const request_id = uuidField(data, 'request_id', errors)
  if (Object.keys(errors).length) throw validationError(errors)
  const out: { name: string; scope: 'personal' | 'team'; team_uuid: string; employee_uuid?: string; request_id: string } =
    { name: name!, scope: scope!, team_uuid: team_uuid!, request_id: request_id! }
  if (employee_uuid !== undefined) out.employee_uuid = employee_uuid!
  return out
}

export const WebcakeCreateConfigurationView = defineView({
  async post(request: Ctx) {
    return atomic(async () => {
      const { write_people } = await load('webcake_manage')
      const { key_digest } = await load('webcake_dynamic')
      if (!['ceo', 'leader'].includes(request.auth['role'])) {
        throw permissionDenied('Chỉ CEO/Leader được thêm cấu hình trong Team quản lý.')
      }
      const b = create_configuration_input(request.data)
      if ('webcake_teams' in request.auth) {
        if (b.scope !== 'team') throw validationError('Dùng cấu hình API chung của Team.')
        const { WebcakeTeamConfigurationView } = await load('webcake_teams')
        return WebcakeTeamConfigurationView.methods.post(request)
      }
      const { runtime, save_secret } = await load('webcake_setup')
      const [c] = await runtime()
      const org: string = c['report_webhook']['organization_id']
      const permitted: Record<string, any> = await write_people(request.auth)
      const team = String(b.team_uuid)
      const members = Object.values(permitted).filter((e: any) => e['team_uuid'] === team)
      if (!members.length) throw permissionDenied('Team không thuộc phạm vi cấu hình.')
      const employee = b.employee_uuid === undefined ? '' : String(b.employee_uuid)
      if (b.scope === 'personal' && !members.some((e: any) => e['uuid'] === employee)) {
        throw permissionDenied('Nhân sự không thuộc Team được cấu hình.')
      }
      await lock('webcake-api-create:' + String(b.request_id))
      const db = currentDb()
      const old = (await db.query('SELECT * FROM crm_domain_webcakeapiconfiguration WHERE request_id = $1::uuid ORDER BY uuid LIMIT 1', [b.request_id])).rows[0]
      if (old) {
        const anchor = (await db.query('SELECT * FROM crm_domain_webcakeemployeeconnection WHERE uuid = $1', [old.anchor_id])).rows[0]
        if (String(old.created_by) !== request.auth['employee_uuid'] || String(anchor.team_uuid) !== team
            || old.scope !== b.scope || old.name !== b.name
            || (old.scope === 'personal' && ustr(anchor.employee_uuid) !== employee) || old.deleted_at) {
          throw validationError('Yêu cầu tạo đã thay đổi. Đóng rồi mở lại biểu mẫu.')
        }
        const targets = old.scope === 'personal' ? [ustr(anchor.employee_uuid)] : await verified_members(permitted, org, team)
        if (!anchor.enabled || !targets.length) throw validationError('Phạm vi cấu hình đã thay đổi; cần kiểm tra lại.')
        return { id: 'api:' + String(old.uuid), name: old.name, scope: old.scope, employee_uuid: targets[0] }
      }
      let day = localDate(now())
      let anchor: any
      if (b.scope === 'team') {
        // An additional key may reuse an approved Team receiver, never invent a Team policy.
        const pilot = (c['shared_ads_pilots'] ?? []).find((p: any) => p['scope'] === 'team' && p['enabled'] === true
          && p['team_uuid'] === team && p['organization_id'] === org) ?? null
        anchor = pilot ? (await db.query(
          `SELECT * FROM crm_domain_webcakeemployeeconnection WHERE uuid::text = $1 AND enabled AND organization_id = $2 AND team_uuid = $3::uuid
             AND employee_uuid = ANY($4::uuid[]) ORDER BY uuid LIMIT 1`,
          [String(pilot['anchor_connection'] ?? ''), org, team, members.map((e: any) => e['uuid'])])).rows[0] : null
        if (!anchor) throw validationError('Team chưa có cấu hình nguồn được duyệt. Liên hệ quản trị.')
        if (!(await verified_members(permitted, org, team)).length) throw validationError('Team chưa có mã Ads được nhận diện.')
      } else {
        await lock('webcake-owner:' + org + ':' + employee)
        const rows = (await db.query('SELECT * FROM crm_domain_webcakeemployeeconnection WHERE organization_id = $1 AND employee_uuid = $2::uuid FOR UPDATE', [org, employee])).rows
        if (rows.length > 1 || (rows.length && (!rows[0].enabled || String(rows[0].team_uuid) !== team))) {
          throw validationError('Liên kết nhân sự cần được quản trị kiểm tra.')
        }
        anchor = rows[0] ?? null
        if (!anchor) {
          if ((await db.query('SELECT 1 FROM crm_domain_webcakereportbinding WHERE employee_uuid = $1::uuid LIMIT 1', [employee])).rows.length) {
            throw validationError('Nhân sự có liên kết báo cáo cũ; cần đối chiếu trước khi cấp.')
          }
          for (const old_day of (await db.query<{ people: any[] }>('SELECT people FROM crm_domain_sheetday WHERE team_uuid = $1::uuid AND date >= $2', [team, day])).rows) {
            if (old_day.people.some(p => p['employee_uuid'] === employee && ((p['value'] ?? null) !== null || (p['count'] ?? null) !== null))) {
              throw validationError('Đã có doanh số Sheet trong kỳ; cần đối chiếu trước khi cấp.')
            }
          }
          const code = (await report_display_references([permitted[employee]]))[employee]['code']
          const policy = {
            enabled: true, publish_enabled: true, verified_form_submitted: true,
            source_timezone: 'Asia/Ho_Chi_Minh', organization_id: org, actor_uuid: request.auth['employee_uuid'],
            team_uuid: team, require_owner_eligible: true,
            report_binding: { employee_uuid: employee, employee_code: code, currency: 'VND', price_mode: 'source',
              date_from: day, new_orders_from: day + 'T00:00:00+07:00', reporting_enabled: true },
          }
          anchor = await create('WebcakeEmployeeConnection', { organization_id: org, employee_uuid: employee,
            team_uuid: team, policy, key_digest: randomBytes(32).toString('hex') })
        }
        day = String(anchor.policy['report_binding']['date_from'])
      }
      const value = randomBytes(48).toString('base64url')
      const row = await create('WebcakeApiConfiguration', { anchor_id: anchor.uuid, scope: b.scope, name: b.name,
        key_digest: await key_digest(value), request_id: b.request_id, created_by: request.auth['employee_uuid'], date_from: day })
      try {
        await save_secret(secret_record(row), value)
      } catch (e) {
        if (isOSError(e)) throw validationError('Không lưu được khóa; chưa tạo cấu hình.')
        throw e
      }
      await create('Audit', { actor_uuid: request.auth['employee_uuid'], action: 'webcake.api_created', kind: 'webcake',
        object_uuid: row.uuid, before: {}, after: { name: row.name, scope: row.scope, team_uuid: team } })
      return respond(201, { id: 'api:' + String(row.uuid), name: row.name, scope: row.scope,
        employee_uuid: row.scope === 'personal' ? employee : (await verified_members(permitted, org, team))[0] })
    })
  },
}, SETUP_OPTIONS)
