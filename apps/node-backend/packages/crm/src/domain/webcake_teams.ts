// Port of crm_domain/webcake_teams.py: Team-scoped Webcake receiver, independent of employee allocation.
import { randomBytes, randomUUID } from 'node:crypto'
import { ApiError, type Ctx, type Errors, atomic, currentDb, defineView, localDate, now, permissionDenied, respond, uuidField, validationError } from '@mrerp/core'
import { sessionBridge } from '../platform/identity.js'
import { lock } from './webcake_blacklist.js'
import { create } from './models.js'

/** Modules not ported yet (or that would import each other in a cycle) are loaded lazily, like Python does. */
const load = (name: string): Promise<any> => import(/* @vite-ignore */ `./${name}.js`)

/** WebcakeSetupView.finalize_response: every answer (errors too) carries these headers. */
const SETUP_HEADERS = { 'cache-control': 'no-store, private', pragma: 'no-cache' }
const SETUP_OPTIONS = { authenticate: async (ctx: Ctx) => { Object.assign(ctx.responseHeaders, SETUP_HEADERS); await sessionBridge(ctx) } }

/** OSError from writing the key file (fs errors carry errno/syscall). */
const isOSError = (e: unknown) => !(e instanceof ApiError) && typeof e === 'object' && e !== null && ('errno' in e || 'syscall' in e)

export function teams(ctx: Record<string, any>, write = false): Record<string, any>[] {
  // ERP explicitly excludes Backoffice by configured UUID, never its display name.
  let allowed = new Set<string>((ctx['teams'] ?? []).map((t: any) => t['uuid']))
  if (write) {
    if (!['ceo', 'leader'].includes(ctx['role'])) return []
    const w = new Set<string>((ctx['write_teams'] ?? ctx['teams'] ?? []).map((t: any) => t['uuid']))
    allowed = new Set([...allowed].filter(u => w.has(u)))
  }
  return (ctx['webcake_teams'] ?? []).filter((t: any) => allowed.has(t['uuid']))
}

export function require_team(ctx: Record<string, any>, team: unknown, write = false): Record<string, any> {
  const row = teams(ctx, write).find(t => t['uuid'] === String(team))
  if (!row) throw permissionDenied('Team không thuộc phạm vi kết nối Webcake.')
  return row
}

/** An internal Team inbox owner, not an Employee or a public credential. */
export async function unassigned_owner(anchor: { team_uuid: unknown; organization_id: string; policy: Record<string, any> }, day: string | null = null): Promise<any> {
  const team = String(anchor.team_uuid), org = anchor.organization_id
  await lock('webcake-team-owner:' + org + ':' + team)
  const row = (await currentDb().query(
    `SELECT * FROM crm_domain_webcakeemployeeconnection WHERE organization_id = $1 AND team_uuid = $2::uuid AND employee_uuid IS NULL
      ORDER BY uuid LIMIT 1`, [org, team])).rows[0]
  if (row) return row
  day = day || localDate(now())
  const policy = {
    enabled: true, publish_enabled: true, verified_form_submitted: true,
    organization_id: org, team_uuid: team, actor_uuid: anchor.policy['actor_uuid'],
    source_timezone: 'Asia/Ho_Chi_Minh', team_receiver: true, dynamic_page: true,
    report_binding: { employee_uuid: null, employee_code: '', currency: 'VND', price_mode: 'source',
      date_from: day, new_orders_from: day + 'T00:00:00+07:00', reporting_enabled: true },
  }
  return create('WebcakeEmployeeConnection', { organization_id: org, team_uuid: team, employee_uuid: null,
    key_digest: randomBytes(32).toString('hex'), policy })
}

export async function current_team_option(ctx: Record<string, any>, c: Record<string, any>, team: unknown): Promise<Record<string, any> | null> {
  const { configuration_options, connections } = await load('webcake_manage')
  const options: Record<string, any>[] = await configuration_options(ctx, c, [...await connections(ctx, c)])
  return options.find(o => o['scope'] === 'team' && o['team_uuid'] === String(team)) ?? null
}

/** TeamConfigurationInput */
function team_configuration_input(data: any): { team_uuid: string } {
  const errors: Errors = {}
  const team_uuid = uuidField(data, 'team_uuid', errors)
  if (Object.keys(errors).length) throw validationError(errors)
  return { team_uuid: team_uuid! }
}

export const WebcakeTeamConfigurationView = defineView({
  async post(request: Ctx) {
    return atomic(async () => {
      const { team_uuid: team } = team_configuration_input(request.data)
      const [key, created] = await ensure_team_receiver(request.auth, team)
      return respond(created ? 201 : 200, { id: key, team_uuid: team, created })
    })
  },
}, SETUP_OPTIONS)

/**
 * The Team's own receiving key (Webcake / LadiPage / POS orders). Returns [id, created]. Also used when a Leader
 * saves a POS key (01/12/2026: Thái Lan pasted its POS keys before having one, orders could not be written).
 */
export async function ensure_team_receiver(ctx: Record<string, any>, team: string): Promise<[string, boolean]> {
  const { key_digest } = await load('webcake_dynamic')
  const { secret_record } = await load('webcake_api_configurations')
  const { runtime, save_secret } = await load('webcake_setup')
  const ref = require_team(ctx, team, true)
  const [c] = await runtime()
  const org: string = c['report_webhook']['organization_id']
  await lock('webcake-team-api:' + org + ':' + team)
  const existing_option = await current_team_option(ctx, c, team)
  if (existing_option) return [existing_option['id'], false]
  // No fake employee, inherited EDU currency, or historical report cutover.
  const seed = { team_uuid: team, organization_id: org, policy: { actor_uuid: ctx['employee_uuid'] } }
  const anchor = await unassigned_owner(seed)
  const existing = (await currentDb().query(
    `SELECT a.uuid FROM crm_domain_webcakeapiconfiguration a JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = a.anchor_id
      WHERE c.organization_id = $1 AND c.team_uuid = $2::uuid AND a.scope = 'team' AND a.deleted_at IS NULL
      ORDER BY a.uuid LIMIT 1`, [org, team])).rows[0]
  if (existing) return ['api:' + String(existing.uuid), false]
  const token = randomBytes(48).toString('base64url')
  const row = await create('WebcakeApiConfiguration', {
    anchor_id: anchor.uuid, scope: 'team', name: 'CRM - ' + ref['name'],
    key_digest: await key_digest(token), request_id: randomUUID(), created_by: ctx['employee_uuid'],
    date_from: localDate(now()),
  })
  try {
    await save_secret(await secret_record(row), token)
  } catch (e) {
    if (isOSError(e)) throw validationError('Không lưu được khóa; chưa tạo cấu hình.')
    throw e
  }
  await create('Audit', { actor_uuid: ctx['employee_uuid'], action: 'webcake.team_api_created', kind: 'webcake', object_uuid: row.uuid,
    before: {}, after: { team_uuid: team } })
  return ['api:' + String(row.uuid), true]
}

/** AllocationInput */
function allocation_input(data: any): { page_id: string; team_uuid: string; employee_uuid: string } {
  const errors: Errors = {}
  const page_id = uuidField(data, 'page_id', errors)
  const team_uuid = uuidField(data, 'team_uuid', errors)
  const employee_uuid = uuidField(data, 'employee_uuid', errors)
  if (Object.keys(errors).length) throw validationError(errors)
  return { page_id: page_id!, team_uuid: team_uuid!, employee_uuid: employee_uuid! }
}

export const WebcakePageAllocationView = defineView({
  async post(request: Ctx) {
    return atomic(async () => {
      const { effective_config } = await load('webcake_dynamic')
      const { binding_hash } = await load('webcake_webhook')
      const b = allocation_input(request.data)
      const team = String(b.team_uuid)
      require_team(request.auth, team, true)
      const employee = (request.auth['employees'] ?? []).find((e: any) => e['uuid'] === String(b.employee_uuid) && e['team_uuid'] === team && e['webcake_eligible']) ?? null
      if (!employee) throw permissionDenied('Nhân sự không hợp lệ trong Team.')
      const { runtime } = await load('webcake_setup')
      const [c] = await runtime()
      const org: string = c['report_webhook']['organization_id']
      await lock('webcake-owner:' + org + ':' + employee['uuid'])
      await lock('webcake-page:' + String(b.page_id))
      const db = currentDb()
      const page = (await db.query(
        `SELECT p.* FROM crm_domain_webcakeconnectedpage p JOIN crm_domain_webcakeemployeeconnection c ON c.uuid = p.connection_id
          WHERE p.page_id = $1::uuid AND c.team_uuid = $2::uuid AND c.organization_id = $3 FOR UPDATE`, [b.page_id, team, org])).rows[0]
      if (!page) throw permissionDenied('Page ngoài phạm vi.')
      const connection = (await db.query('SELECT * FROM crm_domain_webcakeemployeeconnection WHERE uuid = $1', [page.connection_id])).rows[0]
      if (connection.employee_uuid) {
        if (String(connection.employee_uuid) === employee['uuid']) return { assigned: true }
        throw validationError('Page đã phân bổ; không thay đổi số liệu cũ.')
      }
      if ((await db.query('SELECT 1 FROM crm_domain_webcakereportbinding WHERE organization_id = $1 AND page_id = $2::uuid LIMIT 1', [org, page.page_id])).rows.length) {
        throw validationError('Page đã có báo cáo; cần đối chiếu trước khi đổi.')
      }
      const { report_display_references } = await import('./campaign_identity.js')
      const code = (await report_display_references([employee]))[employee['uuid']]['code']
      let owner = (await db.query(
        `SELECT * FROM crm_domain_webcakeemployeeconnection WHERE organization_id = $1 AND team_uuid = $2::uuid AND employee_uuid = $3::uuid AND enabled
          ORDER BY uuid LIMIT 1`, [org, team, employee['uuid']])).rows[0]
      if (!owner) {
        const policy = structuredClone(connection.policy)
        delete policy['team_receiver']
        Object.assign(policy['report_binding'], { employee_uuid: employee['uuid'], employee_code: code })
        owner = await create('WebcakeEmployeeConnection', { organization_id: org, team_uuid: team, employee_uuid: employee['uuid'],
          key_digest: randomBytes(32).toString('hex'), policy })
      }
      page.connection_id = owner.uuid
      Object.assign(page.config['report_binding'], { employee_uuid: employee['uuid'], employee_code: code })
      Object.assign(page.config, { require_owner_eligible: true, allocation_confirmed: true })
      delete page.config['team_receiver']
      // save(update_fields=['connection', 'config']): auto_now last_received_at is not in update_fields.
      await db.query('UPDATE crm_domain_webcakeconnectedpage SET connection_id = $1, config = $2 WHERE page_id = $3',
        [page.connection_id, JSON.stringify(page.config), page.page_id])
      const policy = await effective_config({ ...page, pk: page.page_id, connection: owner })
      await db.query(
        `UPDATE crm_domain_webcakewebhookinbox SET employee_uuid = $1, config_hash = $2, next_attempt_at = $3
          WHERE organization_id = $4 AND page_id = $5::uuid AND state = 'pending' AND employee_uuid IS NULL`,
        [employee['uuid'], await binding_hash(policy), now(), org, page.page_id])
      await create('Audit', { actor_uuid: request.auth['employee_uuid'], action: 'webcake.page_allocated', kind: 'webcake', object_uuid: page.page_id,
        before: { employee_uuid: null }, after: { team_uuid: team, employee_uuid: employee['uuid'] } })
      return { assigned: true }
    })
  },
}, SETUP_OPTIONS)
