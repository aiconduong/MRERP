// crm_domain/webcake_setup.py — Local employee provisioning; secrets never appear in list/status responses.
//
// URL (crm_domain/urls.py): webcake/setup/ -> WebcakeSetupView.
import { by_person } from './people_teams.js'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ApiError, type Ctx, type Errors, atomic, choiceField, currentDb, dateField, defineView, now, permissionDenied, respond, uuidField, validationError } from '@mrerp/core'
import { urlsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { isDict, pyDecodeUtf8, pyEnv, pyGet, pyLen } from '../../../core/src/extra/crm-webcake-a-py.js'
import { localDateOf } from '../../../core/src/extra/crm-webcake-c-time.js'
import { sessionBridge } from '../platform/identity.js'
import { report_display_references } from './campaign_identity.js'
import { create } from './models.js'
import { lock } from './webcake_blacklist.js'
import { key_digest } from './webcake_dynamic.js'
import { team_policy } from './webcake_team_mapping.js'
import { config } from './webcake_test.js'

export const ZONE = 'Asia/Ho_Chi_Minh'
// Source -> outgoing field. No page-specific fields or owner values.
export const FIELDS = ['display_id', 'inserted_at', 'location', 'status', 'full_name',
  'phone_number', 'total_price', 'shipping_fee', 'page_id', 'page_name',
  'is_draft', 'fields', 'variations', 'currency', 'product']
// Webcake "Trường tùy chỉnh JSON" (user 27/11): the body is a template; a quoted {{x}} is sent as text, an unquoted one
// keeps the value's own type. Objects stay unquoted; the receiver also accepts them as text
// (webcake_webhook.from_json_template).
export const OBJECT_FIELDS = new Set(['fields', 'variations'])

/** WebcakeSetupView.finalize_response: every answer (errors too) carries these headers. */
export const SETUP_HEADERS = { 'cache-control': 'no-store, private', pragma: 'no-cache' }
/** WebcakeSetupView (and its subclasses): session bridge authentication plus the no-store headers. */
export const SETUP_OPTIONS = { authenticate: async (ctx: Ctx) => { Object.assign(ctx.responseHeaders, SETUP_HEADERS); await sessionBridge(ctx) } }

const has = (o: Record<string, any>, k: string) => Object.prototype.hasOwnProperty.call(o, k)
/** d[k] (KeyError -> a plain error, a 500 like Python). */
const key = (o: any, k: string) => {
  if (!isDict(o) || !has(o, k)) throw new Error(`KeyError: '${k}'`)
  return o[k]
}

export function json_template(fields: string[] = FIELDS): string {
  const rows = fields.map(f => (OBJECT_FIELDS.has(f) ? `  "${f}": {{${f}}}` : `  "${f}": "{{${f}}}"`))
  return '{\n' + rows.join(',\n') + '\n}'
}

/** [webhook configuration, public receiving URL] */
export async function runtime(): Promise<[Record<string, any>, string]> {
  const c = await config()
  if (!c['dynamic_webhook_connections'] || !pyGet(pyGet(c, 'report_webhook', {}), 'enabled')) {
    throw validationError('Kết nối Webcake chưa bật trên máy chủ.')
  }
  const url = pyGet(c, 'webhook_public_url', '')
  const p = urlsplit(url)
  if (p.scheme !== 'https' || !p.hostname || p.username || p.password || p.query || p.fragment || p.path !== '/api/v1/crm/webcake-test/receive/') {
    throw validationError('Chưa cấu hình URL webhook HTTPS hiện hành. Liên hệ quản trị.')
  }
  return [c, url]
}

export async function people(ctx: Record<string, any>): Promise<Record<string, any>[]> {
  if (!['ceo', 'leader', 'ads'].includes(pyGet(ctx, 'role'))) {
    throw permissionDenied('Chỉ CEO, Leader và nhân sự Ads được dùng cấu hình kết nối.')
  }
  const teams = new Set<string>(((pyGet(ctx, pyGet(ctx, 'team_read_access') ? 'write_teams' : 'teams', []) ?? []) as any[]).map(t => key(t, 'uuid')))
  const result: Record<string, any>[] = []
  for (const e of (pyGet(ctx, 'employees', []) ?? []) as any[]) {
    if (!teams.has(key(e, 'team_uuid')) || !pyGet(e, 'webcake_eligible', false)) continue
    if (ctx['role'] === 'ads' && e['uuid'] !== key(ctx, 'employee_uuid')) continue
    // ADR-0108: a Team without a price file reads orders with the generic rule, so its people are listed too.
    const policy = await team_policy(e['team_uuid'])
    if (policy === null || policy === undefined || pyGet(policy, 'profile') === 'books_php_v1') result.push(e)
  }
  return [...by_person(result).values()] // ADR-0168: one connection per person
}

/** Path(WEBCAKE_CONNECTION_KEYS_DIR) / (str(row.pk) + '.json') */
export function secret_path(row: { pk?: unknown; uuid?: unknown }): string {
  const root = pyEnv('WEBCAKE_CONNECTION_KEYS_DIR') ?? ''
  if (!root) throw validationError('Chưa cấu hình nơi lưu khóa kết nối.')
  return join(root, String(row.pk ?? row.uuid) + '.json')
}

/** Atomic write of {"token": value} (tempfile + fsync + os.replace). fs errors are Python OSErrors. */
export async function save_secret(row: { pk?: unknown; uuid?: unknown }, value: string): Promise<void> {
  const path = secret_path(row)
  const parent = dirname(path)
  mkdirSync(parent, { recursive: true })
  const temporary = join(parent, '.key-' + randomBytes(6).toString('hex'))
  const fd = openSync(temporary, 'wx', 0o600)
  try {
    try {
      writeSync(fd, '{"token": ' + JSON.stringify(value) + '}')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temporary, path)
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary)
  }
}

export async function read_secret(row: Record<string, any>, c: Record<string, any>, { include_deleted = false }: { include_deleted?: boolean } = {}): Promise<string> {
  const { state } = await import('./webcake_configuration_state.js')
  if (!include_deleted && state(row as any, 'personal')['deleted_at']) {
    throw validationError('Cấu hình API đã bị xóa. Không tự cấp lại khóa cũ.')
  }
  let value: unknown
  let found = true
  const path = secret_path(row)
  let parsed: unknown
  try {
    parsed = JSON.parse(pyDecodeUtf8(readFileSync(path)))
  } catch {
    found = false // OSError / ValueError
  }
  if (found) {
    if (isDict(parsed)) {
      if (has(parsed, 'token')) value = parsed['token']
      else found = false // KeyError
    } else {
      throw new TypeError('the key file is not a JSON object') // TypeError is not caught in Python either
    }
  }
  if (!found) {
    // Preserve the pilot credential; never rotate an existing connection on read.
    const candidates = [pyGet(c, 'token', ''), ...((pyGet(c, 'webhook_connections', []) as any[]).map(a => pyGet(a, 'token', '')))]
    value = candidates.find(s => {
      if (typeof s !== 'string') throw new TypeError("'s' has no attribute 'encode'")
      return key_digest(s) === row.key_digest
    }) ?? ''
  }
  if (typeof value !== 'string' || pyLen(value) < 40 || key_digest(value) !== row.key_digest) {
    throw validationError('Không đọc được khóa hiện tại. Chưa thay khóa; liên hệ quản trị.')
  }
  return value
}

/** SetupInput */
function setup_input(data: any): { action: 'create' | 'configuration'; employee_uuid: string; date_from?: string } {
  const errors: Errors = {}
  const action = choiceField(data, 'action', errors, ['create', 'configuration'] as const)
  const employee_uuid = uuidField(data, 'employee_uuid', errors)
  const date_from = dateField(data, 'date_from', errors, { required: false })
  if (Object.keys(errors).length) throw validationError(errors)
  const out: { action: 'create' | 'configuration'; employee_uuid: string; date_from?: string } = { action: action!, employee_uuid: employee_uuid! }
  if (date_from !== undefined) out.date_from = date_from!
  return out
}

/** OSError of a key file write (fs errors carry errno/syscall). */
const isOSError = (e: unknown) => !(e instanceof ApiError) && typeof e === 'object' && e !== null && ('errno' in e || 'syscall' in e)

export const WebcakeSetupView = defineView({
  async get(request: Ctx) {
    const eligible = await people(request.auth)
    const [c, url] = await runtime()
    const org = c['report_webhook']['organization_id']
    const labels = await report_display_references(eligible)
    const db = currentDb()
    const rows: Record<string, any>[] = []
    for (const e of eligible) {
      const links = (await db.query('SELECT * FROM crm_domain_webcakeemployeeconnection WHERE organization_id = $1 AND employee_uuid = $2::uuid', [org, e['uuid']])).rows
      const row = links.length === 1 ? links[0] : null
      const pages = row ? Number((await db.query('SELECT COUNT(*) AS n FROM crm_domain_webcakeconnectedpage WHERE connection_id = $1', [row.uuid])).rows[0].n) : 0
      rows.push({ ...e, source_code: labels[e['uuid']]['code'],
        connection_id: row ? String(row.uuid) : null,
        state: links.length > 1 || (row && String(row.team_uuid) !== e['team_uuid']) ? 'conflict' : row && !row.enabled ? 'disabled' : row ? 'ready' : 'unconfigured',
        date_from: row ? pyGet(pyGet(row.policy, 'report_binding', {}), 'date_from') : null,
        pages })
    }
    return respond(200, { results: rows, can_create: ['ceo', 'leader'].includes(key(request.auth, 'role')),
      today: localDateOf(now(), ZONE), endpoint: url })
  },

  async post(request: Ctx) {
    return atomic(async () => {
      const b = setup_input(request.data)
      const e = (await people(request.auth)).find(e => e['uuid'] === String(b.employee_uuid)) ?? null
      if (!e) throw permissionDenied('Nhân sự không hợp lệ hoặc ngoài phạm vi Team được cấp.')
      if (b.action === 'create' && !['ceo', 'leader'].includes(key(request.auth, 'role'))) {
        throw permissionDenied('Chỉ CEO/Leader được cấp kết nối trong phạm vi Team.')
      }
      const [c, url] = await runtime()
      const org: string = c['report_webhook']['organization_id']
      await lock('webcake-owner:' + org + ':' + e['uuid'])
      const db = currentDb()
      const links = (await db.query('SELECT * FROM crm_domain_webcakeemployeeconnection WHERE organization_id = $1 AND employee_uuid = $2::uuid FOR UPDATE', [org, e['uuid']])).rows
      if (links.length > 1) throw validationError('Có nhiều kết nối cho nhân sự; cần quản trị đối chiếu.')
      let row = links[0] ?? null
      if (row && (String(row.team_uuid) !== e['team_uuid'] || !row.enabled)) {
        throw permissionDenied('Kết nối đã tắt hoặc nhân sự đã đổi Team. Không tự chuyển dữ liệu cũ.')
      }
      if (!row) {
        if (b.action !== 'create') throw validationError('Chưa được cấp kết nối. Liên hệ CEO/Leader.')
        const day = b.date_from
        const today = localDateOf(now(), ZONE)
        if (!day || day < today) throw validationError('Chọn ngày bắt đầu từ hôm nay; không thay lịch sử.')
        if ((await db.query('SELECT 1 FROM crm_domain_webcakereportbinding WHERE employee_uuid = $1::uuid LIMIT 1', [e['uuid']])).rows.length) {
          throw validationError('Nhân sự có liên kết báo cáo cũ; cần đối chiếu trước khi cấp.')
        }
        for (const old of (await db.query<{ people: any[] }>('SELECT people FROM crm_domain_sheetday WHERE team_uuid = $1::uuid AND date >= $2', [e['team_uuid'], day])).rows) {
          if (old.people.some(p => pyGet(p, 'employee_uuid') === e['uuid'] && (pyGet(p, 'value') !== null || pyGet(p, 'count') !== null))) {
            throw validationError('Đã có doanh số/số đơn Sheet trong kỳ này. Chọn ngày bắt đầu sau kỳ đã có dữ liệu.')
          }
        }
        const code = (await report_display_references([e]))[e['uuid']]['code']
        const policy = {
          enabled: true, publish_enabled: true, verified_form_submitted: true,
          source_timezone: 'Asia/Ho_Chi_Minh', organization_id: org, actor_uuid: key(request.auth, 'employee_uuid'), team_uuid: e['team_uuid'],
          require_owner_eligible: true,
          report_binding: { employee_uuid: e['uuid'], employee_code: code, currency: 'VND', price_mode: 'source',
            date_from: day, new_orders_from: day + 'T00:00:00+07:00', reporting_enabled: true },
        }
        const value = randomBytes(48).toString('base64url')
        row = await create('WebcakeEmployeeConnection', { organization_id: org, employee_uuid: e['uuid'], team_uuid: e['team_uuid'], policy, key_digest: key_digest(value) })
        try {
          await save_secret(row, value)
        } catch (err) {
          if (isOSError(err)) throw validationError('Không lưu được khóa; chưa cấp kết nối. Thử lại sau.')
          throw err
        }
        await create('Audit', { actor_uuid: request.auth['employee_uuid'], action: 'webcake.connection_created', kind: 'webcake', object_uuid: row.uuid,
          before: {}, after: { employee_uuid: e['uuid'], team_uuid: e['team_uuid'], date_from: day } })
      }
      const value = await read_secret(row, c)
      await create('Audit', { actor_uuid: key(request.auth, 'employee_uuid'), action: 'webcake.configuration_read', kind: 'webcake', object_uuid: row.uuid,
        before: {}, after: { employee_uuid: e['uuid'] } })
      const binding = pyGet(row.policy, 'report_binding', {})
      const fallback = key(e, 'code') // .get('employee_code', e['code']) evaluates e['code'] first
      return respond(200, { connection_id: String(row.uuid), name: 'CRM - ' + pyGet(binding, 'employee_code', fallback),
        endpoint: url, method: 'POST', content_type: 'application/json', header: { Authorization: 'Bearer ' + value },
        fields: FIELDS.map(f => ({ source: f, target: f })), json_template: json_template(), date_from: key(key(row.policy, 'report_binding'), 'date_from') })
    })
  },
}, SETUP_OPTIONS)
