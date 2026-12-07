// Port of crm_domain/webcake_mapping_views.py: internal, optimistic-concurrency protected shared mapping configuration.
import { randomUUID } from 'node:crypto'
import { type Ctx, atomic, currentDb, defineView, notFound, now, permissionDenied, validationError } from '@mrerp/core'
import { isDict, pyCasefold, pyGet, pyLen, pyStrip } from '../../../core/src/extra/crm-webcake-a-py.js'
import { Conflict } from './services.js'
import { team_policy } from './webcake_team_mapping.js'


interface ConnectionRow { uuid: string; team_uuid: string; policy: Record<string, any> }

/** WebcakeMappingView.connection(request, uuid, *, write=False) */
async function connection(ctx: Ctx, uuid: string, { write = false } = {}): Promise<ConnectionRow> {
  if (!['ceo', 'accountant'].includes(ctx.auth?.role)) throw permissionDenied('Chỉ CEO/Kế toán được quản lý mapping dùng chung.')
  const r = await currentDb().query<ConnectionRow>(
    `SELECT uuid::text AS uuid, team_uuid::text AS team_uuid, policy FROM crm_domain_webcakeemployeeconnection
     WHERE enabled AND uuid = $1${write ? ' FOR UPDATE' : ''}`, [uuid])
  if (!r.rows[0]) throw notFound('No WebcakeEmployeeConnection matches the given query.')
  return r.rows[0]
}

const GENERIC = new Set(['product', 'váy', 'sách', 'combo', 'currency', 'null'])

export const WebcakeMappingView = defineView({
  async get(ctx) {
    const row = await connection(ctx, ctx.params.uuid)
    const configured = await team_policy(row.team_uuid)
    if (configured !== null) return { ...configured, read_only: true, managed_by: 'team_config_file' }
    return pyGet(row.policy, 'form_mapping', { version: 0, product_aliases: {} })
  },
  async post(ctx) {
    return atomic(async () => {
      const row = await connection(ctx, ctx.params.uuid, { write: true })
      if (await team_policy(row.team_uuid) !== null) {
        throw validationError('Team dùng file cấu hình chung; không ghi đè bằng cấu hình nhân sự.')
      }
      const old = pyGet(row.policy, 'form_mapping', { version: 0 })
      const b = ctx.data ?? {}
      if (!isDict(b)) throw new Error("AttributeError: 'list' object has no attribute 'get'")
      const version = pyGet(b, 'version')
      if (!(typeof version === 'number' && Number.isInteger(version)) || version !== old.version) throw Conflict()
      const reason = pyGet(b, 'reason')
      const aliases = pyGet(b, 'product_aliases')
      if (typeof reason !== 'string' || !pyStrip(reason) || pyLen(reason) > 1000) throw validationError('Cần lý do xác nhận mapping.')
      if (!isDict(aliases) || Object.keys(aliases).length > 500) throw validationError('Danh sách alias không hợp lệ.')
      const cleaned = new Map<string, string>()
      for (const [key, value] of Object.entries(aliases)) {
        if (typeof value !== 'string' || !(pyLen(pyStrip(key)) >= 1 && pyLen(pyStrip(key)) <= 200)
            || !(pyLen(pyStrip(value)) >= 1 && pyLen(pyStrip(value)) <= 200) || GENERIC.has(pyCasefold(pyStrip(key)))) {
          throw validationError('Alias phải xác định sản phẩm cụ thể, không dùng tên chung.')
        }
        const canonical = pyCasefold(pyStrip(key))
        if (cleaned.has(canonical) && cleaned.get(canonical) !== pyStrip(value)) throw validationError('Alias mâu thuẫn.')
        cleaned.set(canonical, pyStrip(value))
      }
      const previous = pyGet(old, 'product_aliases', {})
      if (Object.entries(previous).some(([k, v]) => (cleaned.has(k) ? cleaned.get(k) : null) !== v)) {
        throw validationError('Không đổi hoặc xóa alias đã xác nhận; cần đối chiếu lịch sử trước.')
      }
      const currency = pyGet(b, 'default_currency', '')
      const meaning = pyGet(b, 'structured_price_meaning', '')
      if (!['', 'VND'].includes(currency) || !['', 'merchandise', 'includes_shipping', 'zero_shipping_only'].includes(meaning)) {
        throw validationError('Tiền tệ hoặc ý nghĩa giá chưa hỗ trợ.')
      }
      const fresh = { version: old.version + 1, default_currency: currency, structured_price_meaning: meaning, product_aliases: Object.fromEntries(cleaned) }
      const db = currentDb()
      await db.query('UPDATE crm_domain_webcakeemployeeconnection SET policy = $1 WHERE uuid = $2',
        [JSON.stringify({ ...row.policy, form_mapping: fresh }), row.uuid])
      await db.query(
        `INSERT INTO crm_domain_audit (uuid, actor_uuid, action, kind, object_uuid, before, after, reason, created_at)
         VALUES ($1, $2, 'webcake.mapping', 'webcake', $3, $4, $5, $6, $7)`,
        [randomUUID(), ctx.auth.employee_uuid, row.uuid, JSON.stringify(old), JSON.stringify(fresh), pyStrip(reason), now().toISOString()])
      return fresh
    })
  },
})
