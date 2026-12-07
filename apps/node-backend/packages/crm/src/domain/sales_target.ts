// crm_domain/sales_target.py: monthly target and ADS % shown beside the MKT report. Display only, never part of a total.
import { type Ctx, apiError, atomic, currentDb, defineView, permissionDenied, respond, validationError } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { createAudit, writeLock } from '../../../core/src/extra/crm-facebook-helpers.js'
import { isDict, pyStrip } from '../../../core/src/extra/crm-sales-py.js'
import { allowed_team } from './campaigns.js'
import { get_or_create, save } from './models.js'
import { system_admin } from './sales_fx.js'

/** class TargetConflict(APIException): 409 */
export const TargetConflict = (detail = 'Target đã đổi. Tải lại trước khi lưu.') => apiError(409, detail, 'error')

interface TargetRow { id: number; team_uuid: string; month: string; target: string; ads_percent: string; version: number; updated_at: string }

export async function target_config(team: string, month: string): Promise<Record<string, any>> {
  const db = currentDb()
  const row = (await db.query<TargetRow>('SELECT * FROM crm_domain_salesmonthtarget WHERE team_uuid = $1 AND month = $2 ORDER BY id LIMIT 1', [team, month])).rows[0] ?? null
  // Like the FX box, a new month shows the latest earlier month until someone edits it.
  const source = row ?? (await db.query<TargetRow>('SELECT * FROM crm_domain_salesmonthtarget WHERE team_uuid = $1 AND month < $2 ORDER BY month DESC LIMIT 1', [team, month])).rows[0] ?? null
  return {
    month, version: row ? row.version : 0,
    target: source ? PyDecimal.of(source.target).toString() : null,
    ads_percent: source ? normalize(PyDecimal.of(source.ads_percent)).toString() : null,
    carried_from: source && !row ? source.month : null,
  }
}

/** Decimal.normalize(): strip trailing zeros (zero becomes 0). */
function normalize(d: PyDecimal): PyDecimal {
  if (!d.isFinite()) return d
  if (d.coef === 0n) return new PyDecimal(d.sign, 0n, 0)
  let coef = d.coef, exp = d.exp
  while (coef % 10n === 0n) { coef /= 10n; exp += 1 }
  return new PyDecimal(d.sign, coef, exp)
}

export function can_edit_target(ctx: any, team: string): boolean {
  // User-confirmed 18/11/2026: Leader edits any time; CEO and the system administrator too.
  if (system_admin(ctx)) return true
  if (!['ceo', 'leader'].includes(ctx?.role)) return false
  const writeTeams = ctx && 'write_teams' in ctx ? ctx.write_teams : []
  return (writeTeams as any[]).some(t => t.uuid === team)
}

/** number(value, places, limit): a non-negative Decimal below `limit` with at most `places` decimals, else null. */
export function number(value: unknown, places: number, limit: PyDecimal | string | number): PyDecimal | null {
  if (typeof value === 'boolean' || !(typeof value === 'string' || (typeof value === 'number' && Number.isInteger(value)))) return null
  let result: PyDecimal
  try {
    result = PyDecimal.of(pyStrip(String(value)))
  } catch {
    return null
  }
  if (!result.isFinite() || !(result.ge('0') && result.lt(PyDecimal.of(limit as any)))) return null
  if (!result.eq(result.quantize(new PyDecimal(0, 1n, -places)))) return null
  return result
}

const MONTH = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/

/** SalesTargetView.scope */
async function scope(ctx: Ctx, data: Record<string, any>): Promise<[string, string]> {
  const team = await allowed_team(ctx.auth, data.team)
  const month = data.month === undefined ? '' : data.month
  if (typeof month !== 'string' || !MONTH.test(month)) throw validationError('Tháng không hợp lệ.')
  return [team, month]
}

async function get(ctx: Ctx) {
  const [team, month] = await scope(ctx, ctx.query)
  return respond(200, { ...await target_config(team, month), can_edit: can_edit_target(ctx.auth, team) }, { 'Cache-Control': 'private, no-store' })
}

async function put(ctx: Ctx) {
  if (!['ceo', 'leader'].includes(ctx.auth?.role) && !system_admin(ctx.auth)) throw permissionDenied()
  const data = ctx.data
  const wanted = ['team', 'month', 'target', 'ads_percent', 'version']
  if (!isDict(data) || Object.keys(data).length !== wanted.length || !wanted.every(k => k in data)) throw validationError('Dữ liệu không hợp lệ.')
  const [team, month] = await scope(ctx, data)
  if (!can_edit_target(ctx.auth, team)) throw permissionDenied('Team ngoài phạm vi được sửa.')
  const target = number(data.target, 0, '1e15')
  const ads = number(data.ads_percent, 2, '1000')
  if (target === null || ads === null) throw validationError('Target là số tiền VND, %ADS từ 0 đến 999,99.')
  if (!(typeof data.version === 'number' && Number.isInteger(data.version)) || data.version < 0) throw validationError('Phiên bản không hợp lệ.')
  const after = await atomic(async () => {
    await writeLock()
    const before = await target_config(team, month)
    if (data.version !== before.version) throw TargetConflict()
    const [row] = await get_or_create('SalesMonthTarget', { team_uuid: team, month })
    row.target = target.toFixedPy()
    row.ads_percent = ads.toFixedPy()
    row.version += 1
    await save('SalesMonthTarget', row)
    const result = await target_config(team, month)
    await createAudit({ actor_uuid: ctx.auth.employee_uuid, action: 'sales_target.update', kind: 'sales_target', object_uuid: team, before, after: result })
    return result
  })
  return respond(200, { ...after, can_edit: true })
}

/** class SalesTargetView(APIView) */
export const SalesTargetView = defineView({ get, put })
