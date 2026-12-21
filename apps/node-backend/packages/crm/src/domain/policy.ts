// crm_domain/policy.py — write permission and Team scope of CRM records.
// scope()/performance_scope() return SQL conditions over the caller's row (Django filtered the queryset);
// `qs` is unused, `alias` qualifies team_uuid/employee_uuid when the caller joins.
import { permissionDenied } from '@mrerp/core'
import { own_teams } from './people_teams.js'
import { truthy } from '../../../core/src/extra/crm-core-urllib.js'

const lit = (v: unknown) => `'${String(v).replace(/'/g, "''")}'`
const col = (alias: string | undefined, name: string) => alias ? `${alias}.${name}` : name
const inTeams = (alias: string | undefined, ids: unknown[]) =>
  ids.length ? `${col(alias, 'team_uuid')} IN (${ids.map(lit).join(', ')})` : 'FALSE'
const teamIds = (ctx: any): unknown[] => (ctx.teams as any[]).map(t => t.uuid)

export function require_write(ctx: Record<string, any>, kind: string): void {
  if (!['ceo', 'accountant', 'leader'].includes(ctx.role)) throw permissionDenied('Bạn không có quyền cập nhật dữ liệu này.')
  if (ctx.scope_version === 2 && (!truthy(ctx.teams) || (kind === 'settlements' && !truthy(ctx.company_scope)))) {
    throw permissionDenied('Dữ liệu chưa có phạm vi Team phù hợp.')
  }
  if (kind === 'sheet_metrics' && !['ceo', 'accountant'].includes(ctx.role)) throw permissionDenied('Chỉ CEO/Kế toán được đọc hoặc nhập nguồn Sheet.')
  if (ctx.role === 'ads' || (kind === 'settlements' && !['ceo', 'accountant'].includes(ctx.role)) || (kind === 'performance' && !['ceo', 'leader'].includes(ctx.role))) {
    throw permissionDenied('Bạn không có quyền cập nhật dữ liệu này.')
  }
}

export function scope(_qs: unknown, ctx: Record<string, any>, { alias }: { alias?: string } = {}): string {
  if (truthy(ctx.team_read_access) || ctx.scope_version === 2) return inTeams(alias, teamIds(ctx))
  if (['ceo', 'accountant'].includes(ctx.role)) return 'TRUE'
  let cond = inTeams(alias, teamIds(ctx))
  if (ctx.role === 'ads') {
    cond = `${cond} AND ${col(alias, 'employee_uuid')} = ${lit(ctx.employee_uuid)} AND ${inTeams(alias, own_teams(ctx))}`
  }
  return `(${cond})`
}

/** Aggregate-only Team permission. Never use for order/cost detail or files. */
export function performance_scope(_qs: unknown, ctx: Record<string, any>, { alias }: { alias?: string } = {}): string {
  if (truthy(ctx.team_read_access) || ctx.scope_version === 2) return inTeams(alias, teamIds(ctx))
  if (['ceo', 'accountant'].includes(ctx.role)) return 'TRUE'
  let teams = teamIds(ctx)
  if (ctx.role === 'ads') teams = own_teams(ctx).filter(t => teams.includes(t))
  return inTeams(alias, teams)
}

export function allowed_batch(batch: { kind: string; team_uuids: unknown[]; actor_uuid: unknown }, ctx: Record<string, any>): void {
  require_write(ctx, batch.kind)
  const ids = new Set(teamIds(ctx))
  if (ctx.scope_version === 2 && !batch.team_uuids.every(t => ids.has(t))) throw permissionDenied('Đợt nhập ngoài phạm vi Team.')
  if (!['ceo', 'accountant'].includes(ctx.role)) {
    if (String(batch.actor_uuid) !== ctx.employee_uuid || !batch.team_uuids.every(t => ids.has(t))) {
      throw permissionDenied('Đợt nhập ngoài phạm vi hiện tại.')
    }
  }
}
