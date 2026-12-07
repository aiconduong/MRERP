// Port of people_domain/crm_bridge.py: local-only CRM identity/reference boundary; no CRM business database access.
// Views: CRMContextView (api/v1/integrations/crm/context/) and CRMGrantView (api/v1/people/access/crm/), both mounted
// from config/urls.py.
import {
  type AuthUser, type Ctx, atomic, choiceField, currentDb, defineView, intField, localDate, notFound, now, permissionDenied, respond,
  uuidField, validationError,
} from '@mrerp/core'
import { get_actor_employee } from './access.js'
import { MANAGE_ACCESS } from './capabilities.js'
import { people_settings } from './identity_adapter.js'
import { ADS_FACEBOOK, ADS_GOOGLE } from './job_titles.js'
import type { CRMAccessGrant, Employee, Team } from './models.js'
import { audit } from './services.js'

export function local_gate(): void {
  const s = people_settings()
  if (s.APP_ENV === 'production' && s.IDENTITY_MODE === 'native' && !s.MOCK_IDENTITY_ENABLED) return
  if (!['development', 'test'].includes(s.APP_ENV)) throw notFound()
}

export const UNITS = ['FB', 'GG'] as const

/**
 * `{team_uuid: unit}` when the actor may see only one Ads unit of a split Team (ADR-0092).
 * Leaders, Test and anyone without an Ads Facebook/Google title see every unit of their Team.
 */
export async function unit_scope(actor: Employee): Promise<Record<string, string>> {
  const team = actor.team_id
    ? (await currentDb().query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1', [actor.team_id])).rows[0] ?? null
    : null
  if (!team || !team.ads_unit_split || ['leader', 'manager', 'ceo'].includes(actor.rank)) return {}
  const unit = ({ [ADS_FACEBOOK]: 'FB', [ADS_GOOGLE]: 'GG' } as Record<string, string>)[actor.job_title]
  return unit ? { [String(team.uuid)]: unit } : {}
}

/** `{'market': code, 'markets': [codes]}`; market is empty unless every member with a market agrees. */
export function team_market(markets: Iterable<string>): { market: string; markets: string[] } {
  const codes = [...markets].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return { market: codes.length === 1 ? codes[0] : '', markets: codes }
}

type EmployeeWithUser = Employee & { user_is_active: boolean | null }

/** Active Teams matching `cond` (on alias t), Team.Meta.ordering = name. */
async function activeTeams(cond: string, params: unknown[]): Promise<Team[]> {
  return (await currentDb().query<Team>(`SELECT t.* FROM people_domain_team t WHERE t.is_active AND (${cond}) ORDER BY t.name`, params)).rows
}

export async function crm_context(user: AuthUser): Promise<Record<string, unknown>> {
  local_gate()
  const settings = people_settings()
  const db = currentDb()
  const actor = await get_actor_employee(user)
  const grant = (await db.query<CRMAccessGrant>('SELECT * FROM people_domain_crmaccessgrant WHERE employee_id = $1 LIMIT 1', [actor.uuid])).rows[0] ?? null
  const expanded = settings.CRM_TEAM_READ_ACCESS
  if (!expanded && (!grant || !grant.role)) throw permissionDenied('Bạn chưa được cấp quyền MRECRM. Liên hệ CEO.')
  const role = grant && grant.role ? grant.role : 'viewer'
  if (role === 'ceo' && (actor.rank !== 'ceo' || !user.hasPerm(MANAGE_ACCESS))) throw permissionDenied('Quyền CEO không còn hợp lệ.')
  let teams: Team[]
  if (role === 'leader') {
    teams = await activeTeams('EXISTS (SELECT 1 FROM people_domain_teamleadership tl WHERE tl.team_id = t.uuid AND tl.leader_id = $1)', [actor.uuid])
  } else if (role === 'ads') {
    teams = actor.team_id ? await activeTeams('t.uuid = $1', [actor.team_id]) : []
  } else if (role === 'viewer') {
    teams = []
  } else {
    teams = await activeTeams('TRUE', [])
  }
  let write_teams: Team[] = role !== 'viewer' ? teams : []
  let company_read = role === 'ceo' || role === 'accountant'
  if (expanded) {
    company_read = actor.rank === 'ceo' || settings.CRM_COMPANY_READ_TEAM_UUIDS.includes(actor.team_id ? String(actor.team_id) : 'None')
    if (company_read) {
      teams = await activeTeams('TRUE', [])
    } else if (!actor.team_id) {
      teams = []
    } else if (actor.rank === 'leader') {
      teams = await activeTeams('t.uuid = $1 OR EXISTS (SELECT 1 FROM people_domain_teamleadership tl WHERE tl.team_id = t.uuid AND tl.leader_id = $2)', [actor.team_id, actor.uuid])
    } else {
      teams = await activeTeams('t.uuid = $1', [actor.team_id])
    }
    const readable = new Set(teams.map(t => t.uuid))
    write_teams = write_teams.filter(t => readable.has(t.uuid))
  }
  const team_ids = teams.map(t => t.uuid)
  let employees = (await db.query<EmployeeWithUser>(
    `SELECT e.*, u.is_active AS user_is_active FROM people_domain_employee e LEFT JOIN auth_user u ON u.id = e.identity_user_id
     WHERE e.team_id = ANY($1::uuid[]) AND e.employment_status IN ('probation', 'official') ORDER BY e.employee_code`, [team_ids])).rows
  // User 26/11/2026: the join day lets CRM reports leave a new person out of months before they joined.
  // ADR-0121: ads_code is the code on forms and campaign names (BHANH); CRM's code table follows it.
  const performance_employees = employees.map(e => ({
    uuid: String(e.uuid), code: e.employee_code, ads_code: e.ads_code, name: e.display_name, job_title: e.job_title, market: e.market, rank: e.rank,
    team_uuid: String(e.team_id), joined_on: e.joined_on ? e.joined_on : null,
  }))
  // Plan approved 20/11/2026: people who left (or are paused) keep the costs of the days they ran. Sent for cost
  // attribution, and (ADR-0114) for Webcake/LadiPage orders up to the leave day; never for pickers, rankings or
  // permissions. Codes are never reissued (HR rule).
  const former = (await db.query<Employee>(
    `SELECT e.* FROM people_domain_employee e WHERE e.team_id = ANY($1::uuid[]) AND e.employment_status IN ('terminated', 'paused') ORDER BY e.employee_code`,
    [team_ids])).rows
  const left = new Map<string, string>()
  const transitions = (await db.query<{ employee_id: string; to_status: string; effective_at: string }>(
    `SELECT employee_id, to_status, effective_at FROM people_domain_employmenttransition
     WHERE employee_id = ANY($1::uuid[]) AND to_status IN ('terminated', 'paused') ORDER BY effective_at`, [former.map(e => e.uuid)])).rows
  for (const t of transitions) left.set(`${t.employee_id}|${t.to_status}`, localDate(t.effective_at))
  const former_employees = former.map(e => ({
    uuid: String(e.uuid), code: e.employee_code, ads_code: e.ads_code, name: e.display_name, job_title: e.job_title,
    team_uuid: String(e.team_id), status: e.employment_status,
    left_on: left.get(`${e.uuid}|${e.employment_status}`) ?? null,
  }))
  // ADR-0087: a Team's market is the market its members share; mixed Teams are flagged, never guessed.
  const team_markets = new Map<string, Set<string>>()
  for (const e of employees) {
    if (e.market) {
      const k = String(e.team_id)
      if (!team_markets.has(k)) team_markets.set(k, new Set())
      team_markets.get(k)!.add(e.market)
    }
  }
  // ADR-0092: a split Team is shown as two Ads units; staff with an Ads Facebook/Google title see only their unit.
  const shape = (t: Team) => ({
    uuid: String(t.uuid), code: t.code, name: t.name, units: t.ads_unit_split ? [...UNITS] : [],
    ...team_market(team_markets.get(String(t.uuid)) ?? new Set()),
  })
  if (role === 'ads' && !expanded) employees = employees.filter(e => e.uuid === actor.uuid)
  // Presentation preference only; never extend the authorized team queryset.
  const home = teams.find(t => t.uuid === actor.team_id) ?? null
  let prefer_edu = actor.rank === 'ceo'
  if (!prefer_edu && actor.team_id) {
    const own = (await db.query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1', [actor.team_id])).rows[0]
    prefer_edu = !!own && own.code.toUpperCase() === 'BACKOFFICE'
  }
  const default_team = prefer_edu ? teams.find(t => t.code.toUpperCase() === 'EDU') ?? null : home
  return {
    employee_uuid: String(actor.uuid), display_name: actor.display_name, role,
    unit_scope: await unit_scope(actor),
    mkt_sales_gross: user.is_superuser === true,
    team_uuid: actor.team_id ? String(actor.team_id) : null,
    default_team_uuid: default_team ? String(default_team.uuid) : null,
    company_scope: company_read,
    team_read_access: expanded,
    scope_version: expanded ? 2 : 1,
    can_read_contacts: expanded || role !== 'ads',
    write_teams: write_teams.map(shape),
    webcake_teams: teams.filter(t => !settings.CRM_COMPANY_READ_TEAM_UUIDS.includes(String(t.uuid))).map(shape),
    teams: teams.map(shape),
    employees: employees.map(e => ({
      uuid: String(e.uuid), code: e.employee_code, ads_code: e.ads_code, name: e.display_name, job_title: e.job_title, market: e.market,
      rank: e.rank, team_uuid: String(e.team_id), webcake_eligible: !!(e.identity_user_id && e.user_is_active),
    })),
    performance_employees,
    former_employees,
  }
}

// ---------------------------------------------------------------- views

export const CRMContextView = defineView({
  async get(ctx: Ctx) { return crm_context(ctx.user as AuthUser) },
  // DRF SessionAuthentication enforces CSRF before this read-only POST.
  async post(ctx: Ctx) { return crm_context(ctx.user as AuthUser) },
})

async function check_actor(ctx: Ctx): Promise<Employee> {
  local_gate()
  const actor = await get_actor_employee(ctx.user)
  if (actor.rank !== 'ceo' || !ctx.user.hasPerm(MANAGE_ACCESS)) throw permissionDenied('Chỉ CEO được cấp quyền CRM.')
  return actor
}

export const CRMGrantView = defineView({
  async get(ctx: Ctx) {
    await check_actor(ctx)
    const db = currentDb()
    const grants = new Map((await db.query<CRMAccessGrant>('SELECT * FROM people_domain_crmaccessgrant')).rows.map(g => [g.employee_id, g]))
    const rows = (await db.query<Employee & { team_name: string | null; user_is_active: boolean | null }>(
      `SELECT e.*, t.name AS team_name, u.is_active AS user_is_active FROM people_domain_employee e
       LEFT JOIN people_domain_team t ON t.uuid = e.team_id LEFT JOIN auth_user u ON u.id = e.identity_user_id
       ORDER BY e.employee_code`)).rows
    return rows.map(e => ({
      employee_uuid: String(e.uuid), employee_code: e.employee_code,
      display_name: e.display_name, team_name: e.team_id ? e.team_name : '',
      role: grants.has(e.uuid) ? grants.get(e.uuid)!.role : '',
      version: grants.has(e.uuid) ? grants.get(e.uuid)!.version : 0,
      eligible: !!(e.identity_user_id && e.user_is_active && ['probation', 'official'].includes(e.employment_status)),
    }))
  },
  async post(ctx: Ctx) {
    const actor = await check_actor(ctx)
    // CRMGrantInput
    const errors: Record<string, unknown> = {}
    const employee_uuid = uuidField(ctx.data, 'employee_uuid', errors)
    const role = choiceField(ctx.data, 'role', errors, ['', 'ceo', 'leader', 'accountant', 'ads'], { allowBlank: true })
    const version = intField(ctx.data, 'version', errors, { min: 0 })
    if (Object.keys(errors).length) throw validationError(errors)
    return atomic(async () => {
      const db = currentDb()
      const employee = (await db.query<Employee & { user_is_active: boolean | null }>(
        `SELECT e.*, (SELECT u.is_active FROM auth_user u WHERE u.id = e.identity_user_id) AS user_is_active
         FROM people_domain_employee e WHERE e.uuid = $1 FOR UPDATE`, [employee_uuid])).rows[0]
      if (!employee) throw notFound('No Employee matches the given query.')
      let grant = (await db.query<CRMAccessGrant>('SELECT * FROM people_domain_crmaccessgrant WHERE employee_id = $1 LIMIT 1', [employee.uuid])).rows[0] ?? null
      if (version !== (grant ? grant.version : 0)) return respond(409, { detail: 'Quyền đã thay đổi. Tải lại trước khi lưu.' })
      if (role && (!employee.identity_user_id || !employee.user_is_active || !['probation', 'official'].includes(employee.employment_status))) {
        throw validationError('Nhân sự cần tài khoản và employment hợp lệ.')
      }
      if (role === 'ceo' && employee.rank !== 'ceo') throw validationError('Gói CEO chỉ cấp cho nhân sự CEO.')
      if (employee.uuid === actor.uuid) throw permissionDenied('Không tự thay đổi quyền CRM của chính mình.')
      const before = grant ? grant.role : ''
      if (grant) {
        grant = (await db.query<CRMAccessGrant>(
          'UPDATE people_domain_crmaccessgrant SET role = $1, version = $2, updated_at = $3 WHERE id = $4 RETURNING *',
          [role, grant.version + 1, now(), grant.id])).rows[0]
      } else {
        grant = (await db.query<CRMAccessGrant>(
          `INSERT INTO people_domain_crmaccessgrant (created_at, updated_at, role, version, employee_id) VALUES ($1, $1, $2, 1, $3) RETURNING *`,
          [now(), role, employee.uuid])).rows[0]
      }
      const { user_is_active: _ignored, ...target } = employee
      await audit({ actor: ctx.user, action: 'people.crm_access.changed', target, target_type: 'Employee', changes: { from: before, to: role } })
      return { role: grant.role, version: grant.version }
    })
  },
})
