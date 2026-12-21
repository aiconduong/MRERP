// crm_domain/ads_units.py — ADR-0092/ADR-0094: Ads units inside a Team (Facebook / Google), from the ERP context.
//
// ERP marks a Team as split (`teams[].units == ['FB', 'GG']`) and sends `unit_scope` ({team_uuid: unit}) for an
// Ads Facebook/Google employee of a split Team: who sees which unit comes from the HR job title. What a unit
// contains follows Team -> platform -> person (ADR-0094):
// - costs: the Team's own source of that platform (Facebook token -> FB). Google costs are not in the campaign
//   screens, but the CPQC report reads the GG unit from the Team's Google Ads reads (ADR-0096);
// - orders: the platform stored on the order (fbclid / gclid of the Ladipage link); an order of unknown platform
//   follows its Ads person's title (Ads Google -> GG, anyone else -> FB).
// A unit never widens what the Team scope allows.
//
// Node port: the Django Q objects become SQL boolean expressions over the caller's row (two-valued, as Django's
// negation makes nullable lookups two-valued). Values are inlined as quoted literals; column references are
// qualified with `alias` (default: the model's table name).
import { currentDb, permissionDenied, validationError } from '@mrerp/core'
import { teamUnit } from '../platform/identity.js'
import { TABLES } from './models.js'

export const UNIT_TITLES: Record<string, Set<string>> = { FB: new Set(['Ads Facebook']), GG: new Set(['Ads Google']) }
export const NOT_STAFF = new Set(['leader', 'manager', 'ceo'])
// Units whose cost source the campaign screens read (Facebook tables). The CPQC report reads the GG unit
// from Google Ads (ADR-0096, cpqc._report_cpqc); campaign lists stay Facebook only.
export const COST_SOURCES = new Set(['FB'])
// Where each order-like model keeps its platform ('facebook' / 'google' / '').
export const PLATFORM_FIELD: Record<string, string> = { Order: 'webcake_report__source__platform', WebcakeWebhookInbox: 'platform', AdCost: 'platform' }

/** Python str(x) for context values (None -> 'None'). */
const pystr = (v: unknown): string => v === null || v === undefined ? 'None' : v === true ? 'True' : v === false ? 'False' : String(v)
/** SQL string literal. */
export const lit = (v: unknown): string => `'${String(v).replace(/'/g, "''")}'`
const isDict = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
const hasUnits = (t: Record<string, any>) => Array.isArray(t.units) ? t.units.length > 0 : !!t.units

const UUID_HEX = /^[0-9a-f]{32}$/
/** uuid.UUID(value) as Django's UUIDField.to_python: raises on an invalid value. */
function canonicalUuid(v: string): string {
  const hex = v.trim().replace(/^urn:uuid:/i, '').replace(/^\{(.*)\}$/, '$1').replace(/-/g, '').toLowerCase()
  if (!UUID_HEX.test(hex)) throw new Error(`“${v}” is not a valid UUID.`)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** ADR-0108: a Team that connected Google gets its GG unit by itself, as if ERP marked it split.
 * Nothing to switch on in Django admin: the readable Google connection is the input. */
export async function with_google_units(ctx: Record<string, any>): Promise<Record<string, any>> {
  const lists = ['teams', 'write_teams'].map(k => ctx[k]).filter(v => Array.isArray(v)) as any[][]
  const ids = new Set<string>()
  for (const rows of lists) for (const t of rows) if (isDict(t) && !hasUnits(t)) ids.add(pystr(t.uuid))
  if (!ids.size) return ctx
  const params = [...ids].map(canonicalUuid)
  const found = await currentDb().query<{ team_uuid: string }>(
    `SELECT DISTINCT c.team_uuid::text AS team_uuid FROM crm_domain_googleadsaccount a
       JOIN crm_domain_googleadsconnection c ON c.uuid = a.connection_id
      WHERE c.team_uuid = ANY($1::uuid[]) AND a.manager = false AND NOT (c.source_revision = '')`, [params])
  const google = new Set(found.rows.map(r => r.team_uuid))
  for (const rows of lists) {
    for (const t of rows) {
      if (isDict(t) && !hasUnits(t) && google.has(pystr(t.uuid))) t.units = ['FB', 'GG']
    }
  }
  return ctx
}

export function team_units(ctx: Record<string, any>, team: unknown): string[] {
  const entry = (ctx.teams ?? []).find((t: any) => pystr(t?.uuid) === pystr(team))
  const units = (entry ?? {}).units || []
  return [...units].filter((u: string) => u in UNIT_TITLES)
}

/** The unit to show for `team`: the requested one, or the viewer's own when limited; '' = whole Team. */
export function selected_unit(ctx: Record<string, any>, team: unknown, unit: unknown = null): string {
  const t = team ? pystr(team) : ''
  const forced: string = (ctx.unit_scope || {})[t] ?? ''
  const u = (unit ? pystr(unit) : '').toUpperCase() || forced
  if (!u) return ''
  if (!team_units(ctx, t).includes(u)) throw validationError('Khối Ads không hợp lệ cho Team này.')
  if (forced && u !== forced) throw permissionDenied('Bạn chỉ xem được khối Ads của mình.')
  return u
}

/** Cost reports: which people's costs a unit shows. null = no narrowing (whole Team, or FB: the Team's whole
 * Facebook source, unassigned rows included); an empty set = a platform whose costs CRM does not read yet (GG). */
export function unit_people(ctx: Record<string, any>, team: unknown, unit: unknown = null): Set<string> | null {
  const u = selected_unit(ctx, team, unit)
  if (!u || COST_SOURCES.has(u)) return null
  return new Set()
}

/** Employee UUIDs of a Team holding the unit's Ads job title (the fallback for orders). */
export function title_people(ctx: Record<string, any>, team: unknown, unit: string): Set<string> {
  const titles = UNIT_TITLES[unit]
  if (!titles) throw new Error(`KeyError: '${unit}'`)
  const people: any[] = 'performance_employees' in ctx ? ctx.performance_employees : (ctx.employees ?? [])
  return new Set(people.filter(e => pystr(e.team_uuid) === pystr(team) && titles.has(e.job_title) && !NOT_STAFF.has(e.rank)).map(e => pystr(e.uuid)))
}

/** Whether a person-only row (no platform known: Sheet numbers, a confirmed month) belongs to `unit`, as in the CPQC
 * table: GG lists the Ads Google titles, FB everyone else. */
export function person_in_unit(ctx: Record<string, any>, team: unknown, unit: string, employee: unknown): boolean {
  return title_people(ctx, team, 'GG').has(pystr(employee)) === (unit === 'GG')
}

/** `<expr> IN (...)` as a two-valued condition; an empty list matches nothing (Django EmptyResultSet). */
const inList = (expr: string, values: Iterable<string>): string => {
  const v = [...values]
  return v.length ? `COALESCE(${expr} IN (${v.map(lit).join(', ')}), false)` : 'FALSE'
}

/** The platform of an order-like row as SQL ('' / NULL when unknown). */
function platformExpr(model: string, alias: string): string | null {
  if (model === 'Order') {
    return `(SELECT wso.platform FROM crm_domain_webcakereportorder wro JOIN crm_domain_webcakesourceorder wso ON wso.id = wro.source_id WHERE wro.order_id = ${alias}.uuid)`
  }
  if (model === 'WebcakeWebhookInbox') return `${alias}.platform`
  // AdCost.platform is free text from the cost file ("Google Ads", "Meta", "Facebook"…); anything else: the person's title.
  if (model === 'AdCost') return `(CASE WHEN ${alias}.platform ~* '(google|gg)' THEN 'google' WHEN ${alias}.platform ~* '(facebook|meta|fb)' THEN 'facebook' ELSE '' END)`
  return null
}

const modelName = (model: string | { name: string }) => typeof model === 'string' ? model : model.name
const defaultAlias = (model: string) => (TABLES as Record<string, string>)[model] ?? model

/** Q of the orders of `team` that belong to `unit`: platform first, then the person's title.
 * `model`: the model name ('Order', 'WebcakeWebhookInbox', ...). Returns a SQL condition. */
export function order_unit(ctx: Record<string, any>, team: unknown, unit: string, model: string | { name: string }, field = 'employee_uuid', { alias }: { alias?: string } = {}): string {
  const name = modelName(model)
  const a = alias ?? defaultAlias(name)
  const path = name in PLATFORM_FIELD ? platformExpr(name, a) : null
  const byTitle = inList(`${a}.${field}`, title_people(ctx, team, 'GG'))
  const google = path
    ? `(COALESCE(${path} = 'google', false) OR (NOT COALESCE(${path} IN ('google', 'facebook'), false) AND ${byTitle}))`
    : byTitle
  return `(COALESCE(${a}.team_uuid = ${lit(team)}, false) AND ${unit === 'GG' ? google : `NOT ${google}`})`
}

/** Q on WebcakeReportOrder: the orders of `unit` inside `team` (user 01/12/2026, ADR-0094 for the sales tables).
 * The click id the ad platform added to the link decides (gclid… -> GG, fbclid -> FB); an order without one
 * follows its Ads person's title. The caller already limits the orders to the Team's own bindings. */
export function report_order_unit(ctx: Record<string, any>, team: unknown, unit: string, opts: PlatformQOptions = {}): string {
  return platform_q(unit, title_people(ctx, team, 'GG'), opts)
}

export interface PlatformQOptions {
  /** Alias of crm_domain_webcakereportorder in the caller's query. */
  alias?: string
  /** SQL for source__platform (default: a subquery on the report order's source). */
  platform?: string
  /** SQL for binding__employee_uuid (default: a subquery on the report order's binding). */
  employee?: string
}

export function platform_q(unit: string, google_staff: Iterable<string>, { alias = 'crm_domain_webcakereportorder', platform, employee }: PlatformQOptions = {}): string {
  const p = platform ?? `(SELECT wso.platform FROM crm_domain_webcakesourceorder wso WHERE wso.id = ${alias}.source_id)`
  const e = employee ?? `(SELECT wrb.employee_uuid FROM crm_domain_webcakereportbinding wrb WHERE wrb.id = ${alias}.binding_id)`
  const byTitle = inList(e, google_staff)
  const google = `(COALESCE(${p} = 'google', false) OR (NOT COALESCE(${p} IN ('google', 'facebook'), false) AND ${byTitle}))`
  return unit === 'GG' ? google : `NOT ${google}`
}

/** People of `team` with an accepted order of `unit` in `period` (they get a row in that unit's table). */
export async function unit_sellers(ctx: Record<string, any>, team: unknown, unit: string, period: Iterable<string>): Promise<Set<string>> {
  const cond = report_order_unit(ctx, team, unit, { alias: 'ro', platform: 's.platform', employee: 'b.employee_uuid' })
  const rows = await currentDb().query<{ employee_uuid: string }>(
    `SELECT DISTINCT b.employee_uuid::text AS employee_uuid FROM crm_domain_webcakereportorder ro
       JOIN crm_domain_webcakereportbinding b ON b.id = ro.binding_id
       JOIN crm_domain_webcakesourceorder s ON s.id = ro.source_id
      WHERE ${cond} AND b.team_uuid = $1 AND ro.date = ANY($2::date[]) AND ro.state = 'accepted'`,
    [pystr(team), [...period].map(String)])
  return new Set(rows.rows.map(r => r.employee_uuid))
}

/** Orders and review lists: narrow to the selected unit. A viewer limited to one unit is limited in their split
 * Team even when no Team is selected; other Teams are untouched.
 * Node port: `qs` is the model name; returns the SQL condition to AND into the caller's WHERE ('TRUE' = none). */
export function unit_filter(qs: string | { name: string }, ctx: Record<string, any>, params: Record<string, any>, field = 'employee_uuid', { alias }: { alias?: string } = {}): string {
  const team = params.team
  if (team) {
    const unit = selected_unit(ctx, team, params.unit)
    return unit ? order_unit(ctx, team, unit, qs, field, { alias }) : 'TRUE'
  }
  if (params.unit) throw validationError('Chọn Team trước khi chọn khối Ads.')
  const name = modelName(qs)
  const a = alias ?? defaultAlias(name)
  const parts: string[] = []
  for (const [scopedTeam, unit] of Object.entries(ctx.unit_scope || {})) {
    if (team_units(ctx, scopedTeam).includes(unit as string)) {
      parts.push(`NOT (COALESCE(${a}.team_uuid = ${lit(scopedTeam)}, false) AND NOT ${order_unit(ctx, scopedTeam, unit as string, qs, field, { alias: a })})`)
    }
  }
  return parts.length ? `(${parts.join(' AND ')})` : 'TRUE'
}

/** TeamUnitMiddleware: `team=<uuid>:FB` from a unit selector becomes `team=<uuid>&unit=FB` before any view reads it. */
export const TeamUnitMiddleware = teamUnit
