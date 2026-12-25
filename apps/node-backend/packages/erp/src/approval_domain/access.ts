// Port of approval_domain/access.py: who may act on, see and manage official requests (ADR-0093).
// Server-side and fail-closed.
import { type AuthUser, currentDb, localDate, now, permissionDenied } from '@mrerp/core'
import { type PeriodItem, overlaps } from '../leave_domain/periods.js'
import type { Employee } from '../platform/identity.js'
import { TEAM_HEADS_SQL, get_actor_employee } from '../people_domain/access.js'
import { ACCOUNTANT, HR, is_backoffice, titles_of } from '../people_domain/job_titles.js'
import { MANAGE_APPROVAL_SETTINGS } from './capabilities.js'
import {
  BUY_KINDS, type CeoDelegation, FLOWS, type OfficialRequest, OfficialRequest_category, OfficialRequest_current_key, OfficialRequest_flow,
  OfficialRequest_key_at, OfficialRequest_requester, type RequestDecision, SIGNERS, SIGNER_STEPS,
} from './models.js'
import { type When, to_micros } from './worktime.js'

type User = AuthUser

export const FINANCE = ['treasurer', 'payment_accountant', 'general_accountant', 'chief_accountant', 'director']
// Step keys each position takes part in; a holder sees a request once it has reached their first such step.
export const POSITION_KEYS: Record<string, Set<string>> = {
  treasurer: new Set(['treasurer', 'cashier']),
  payment_accountant: new Set(['treasurer', 'receive', 'payment_acc']),
  ceo_assistant: new Set(['ceo', 'assistant']),
  chief_accountant: new Set(['chief', 'lock']),
  general_accountant: new Set(['general_acc']),
  purchase_head: new Set(['purchase_head']),
  director: new Set(['boss']),
  hr_buyer: new Set(['hr_check']), // paying is the keeper's (payer_ids); a payer sees what waits for them and what they paid
}
export const FLOW_KINDS: Record<string, string[]> = {
  legacy: ['payment_request', 'payment_approval', 'signature', 'other'],
  purchase: ['purchase'],
  payment: ['payment'],
  ...Object.fromEntries(BUY_KINDS.map(kind => [kind, [kind]])),
  advance: ['advance'],
  internal: ['doc_sign', 'proposal', 'general'],
}
export const ACTIVE = new Set(['probation', 'official'])

/** SQL condition of _usable() on people_domain_employee aliased `alias`. */
export const usable_sql = (alias = 'e') =>
  `${alias}.employment_status IN ('probation', 'official') AND EXISTS (SELECT 1 FROM auth_user u WHERE u.id = ${alias}.identity_user_id AND u.is_active)`

/**
 * _usable(Employee.objects.filter(...)): working employees with an active login, ordered by employee_code
 * (Employee Meta.ordering). `pks` = filter(pk__in=pks); `exclude` = exclude(pk__in=exclude); `job_title` = filter(job_title=...).
 */
export async function _usable(o: { pks?: string[] | null; exclude?: string[]; job_title?: string } = {}): Promise<Employee[]> {
  const where = [usable_sql('e')]
  const params: unknown[] = []
  if (o.pks) { params.push(o.pks); where.push(`e.uuid = ANY($${params.length}::uuid[])`) }
  if (o.exclude?.length) { params.push(o.exclude); where.push(`NOT (e.uuid = ANY($${params.length}::uuid[]))`) }
  if (o.job_title !== undefined) { params.push(o.job_title); where.push(`e.job_title = $${params.length}`) }
  return (await currentDb().query<Employee>(`SELECT e.* FROM people_domain_employee e WHERE ${where.join(' AND ')} ORDER BY e.employee_code`, params)).rows
}

async function usable_ids(sqlFilter: string, params: unknown[]): Promise<string[]> {
  const r = await currentDb().query<{ uuid: string }>(
    `SELECT e.uuid FROM people_domain_employee e WHERE ${sqlFilter} AND ${usable_sql('e')} ORDER BY e.employee_code`, params)
  return r.rows.map(x => x.uuid)
}

export async function position_holders(position: string): Promise<string[]> {
  return usable_ids('e.uuid IN (SELECT employee_id FROM approval_domain_approvalposition WHERE position = $1)', [position])
}

export async function ceo_ids(): Promise<string[]> {
  return usable_ids("e.rank = 'ceo'", [])
}

/** Who takes the Leader step of a Team: its Leaders, or the Trưởng nhóm of a Team with no Leader (ADR-0182). */
export async function leader_ids(team_id: string | null | undefined): Promise<string[]> {
  if (!team_id) return []
  return usable_ids(`e.uuid IN (SELECT h.head_id FROM ${TEAM_HEADS_SQL} h WHERE h.team_id = $1)`, [team_id])
}

/** Today's CEO delegation (with `delegate` loaded), or null. */
export async function delegation_today(): Promise<CeoDelegation | null> {
  const db = currentDb()
  const row = (await db.query<CeoDelegation>(
    `SELECT * FROM approval_domain_ceodelegation WHERE day = $1 AND revoked_at IS NULL ORDER BY day DESC, created_at DESC LIMIT 1`,
    [localDate(now())])).rows[0]
  if (!row) return null
  row.delegate = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [row.delegate_id])).rows[0]
  return row
}

/** The Leader step is skipped for a CEO/Admin, a Leader of the team, or someone with no team (ADR-0093, ADR-0100). */
export async function skips_leader(request: OfficialRequest): Promise<boolean> {
  return (await is_ceo_or_admin(await OfficialRequest_requester(request))) || !request.requester_team_id
    || (await leader_ids(request.requester_team_id)).includes(request.requester_id)
}

export async function buyer_ids(request: OfficialRequest): Promise<string[]> {
  if (!request.category_id) return []
  const category = await OfficialRequest_category(request)
  if (!category?.buyer_id) return []
  return usable_ids('e.uuid = $1', [category.buyer_id])
}

/**
 * User 27/11/2026: the person the creator picked for a step nobody else could decide (RequestStandIn).
 * User 01/12/2026: in Đề nghị thanh toán the creator may pick the people of each position (several Trợ lý or Thủ quỹ),
 * so a step key may hold more than one person.
 */
export async function stand_in_ids(request: OfficialRequest, key: string): Promise<string[]> {
  if (key === 'hr_pay') return [] // ADR-0203: money leaves a fund only by its payer
  let pending = request._stand_ins
  if (pending === undefined || pending === null) {
    if (!request.uuid || request._adding) return []
    const rows = (await currentDb().query<{ key: string; employee_id: string }>(
      'SELECT key, employee_id FROM approval_domain_requeststandin WHERE request_id = $1 ORDER BY created_at, id', [request.uuid])).rows
    const built: Record<string, string[]> = {}
    for (const { key: k, employee_id } of rows) (built[k] ??= []).push(employee_id)
    request._stand_ins = pending = built
  }
  const raw = pending[key]
  if (!raw || (Array.isArray(raw) && !raw.length)) return []
  const chosen = Array.isArray(raw) ? raw : [raw]
  const usable = new Set(await usable_ids('e.uuid = ANY($1::uuid[])', [chosen]))
  return chosen.filter(pk => usable.has(pk))
}

/**
 * ADR-0203: who pays a purchase: the keeper its fund has right now. Thiết bị is bought by the HCNS buyer, unless Sếp duyệt
 * or the CEO created it and chose the fund. Nobody while the fund is not chosen yet.
 */
export async function payer_ids(request: OfficialRequest): Promise<string[]> {
  if (request.kind === 'buy_device' && !(await position_holders('director')).includes(request.requester_id) && !(await ceo_chose_fund(request))) return position_holders('hr_buyer')
  if (!request.fund_id) return []
  return usable_ids('e.uuid IN (SELECT keeper_id FROM rewards_domain_fund WHERE uuid = $1)', [request.fund_id])
}

/** A Thiết bị of the CEO sent before ADR 20261225-yeu-cau-ceo-va-truong-nhom went through hr_check and stays with the HCNS buyer. */
async function ceo_chose_fund(request: OfficialRequest): Promise<boolean> {
  if ((await OfficialRequest_requester(request)).rank !== 'ceo') return false
  return !(await currentDb().query(
    "SELECT 1 FROM approval_domain_requestdecision WHERE request_id = $1 AND step = $2 AND action = 'approve' LIMIT 1",
    [request.uuid, FLOWS.buy_device.findIndex(([key]) => key === 'hr_check')])).rows.length
}

/** Everyone holding the role of a step key, before the per-request exclusions. */
export async function holders_for_key(request: OfficialRequest, key: string): Promise<string[]> {
  const chosen = await stand_in_ids(request, key)
  if (chosen.length) return chosen
  if (key === 'leader') return leader_ids(request.requester_team_id)
  if (key === 'leader_quote') {
    // A creator whose Leader step is skipped confirms the quote for their own request: choosing, not approving.
    return (await skips_leader(request)) ? [request.requester_id] : leader_ids(request.requester_team_id)
  }
  if (key === 'treasurer') return [...await position_holders('treasurer'), ...await position_holders('payment_accountant')]
  if (key === 'ceo') return [...await ceo_ids(), ...await assistants_at_ceo(request)]
  if (key === 'assistant') return position_holders('ceo_assistant')
  if (key === 'chief' || key === 'lock') return position_holders('chief_accountant')
  if (key === 'buyer') return buyer_ids(request)
  if (key === 'purchase_head') return position_holders('purchase_head')
  if (key === 'receive' || key === 'payment_acc') return position_holders('payment_accountant')
  if (key === 'general_acc') return position_holders('general_accountant')
  if (key === 'cashier') return position_holders('treasurer')
  if (key === 'boss') return position_holders('director')
  if (key === 'hr_check') return position_holders('hr_buyer')
  if (key === 'hr_pay') return payer_ids(request)
  return []
}

/** Trợ lý may stand in for the CEO, except in Đề nghị thanh toán where they have a step of their own (ADR-0104). */
export async function assistants_at_ceo(request: OfficialRequest): Promise<string[]> {
  return OfficialRequest_flow(request) === 'payment' ? [] : position_holders('ceo_assistant')
}

export async function role_holders(request: OfficialRequest, step: number): Promise<string[]> {
  return holders_for_key(request, OfficialRequest_key_at(request, step))
}

export async function is_ceo_or_admin(employee: Employee): Promise<boolean> {
  if (employee.rank === 'ceo') return true
  if (!employee.identity_user_id) return false
  const r = await currentDb().query<{ is_superuser: boolean }>('SELECT is_superuser FROM auth_user WHERE id = $1', [employee.identity_user_id])
  return !!r.rows[0]?.is_superuser
}

export type CreatorRole = 'director' | 'hr' | 'lead' | 'staff'

/**
 * ADR-0205: what the creator of a BUY_KINDS request counts as; the first match wins. Only about creating.
 * ADR 20261225-yeu-cau-ceo-va-truong-nhom: the CEO counts as Sếp duyệt, and a Trưởng nhóm who stands in for a missing Leader as staff.
 */
export async function creator_role(requester: Employee): Promise<CreatorRole> {
  if (requester.rank === 'ceo' || (await position_holders('director')).includes(requester.uuid)) return 'director'
  if (titles_of(requester).includes(HR) || (await position_holders('hr_buyer')).includes(requester.uuid)) return 'hr'
  if (await leads_own_team(requester) || await is_ceo_or_admin(requester)) return 'lead'
  return 'staff'
}

/** A real Leader of the Team they are in, not its Trưởng nhóm (leader_ids has both). */
async function leads_own_team(e: Employee): Promise<boolean> {
  return (await currentDb().query(
    'SELECT 1 FROM people_domain_teamleadership l JOIN people_domain_team t ON t.uuid = l.team_id WHERE t.is_active AND l.team_id = $1 AND l.leader_id = $2 LIMIT 1',
    [e.team_id, e.uuid])).rows.length > 0
}

/** Whether this person is the one a signer value points to (the CEO, or Sếp duyệt). */
export async function holds_signer(signer: 'ceo' | 'director', employee_id: string): Promise<boolean> {
  return (signer === 'ceo' ? await ceo_ids() : await position_holders('director')).includes(employee_id)
}

/** The steps where the person a request is in the name of may act on it: paying, and a tạm ứng nobody asked for by hand. */
export const decides_own = (request: OfficialRequest, key: string): boolean => key === 'hr_pay' || (key === 'boss' && !!request.advance_for_id)

/** Who the given step belongs to, without those who may decide in their place (substitute_ids). */
export async function step_holder_ids(request: OfficialRequest, step: number | null = null): Promise<string[]> {
  step = step === null || step === undefined ? request.current_step : step
  // ADR-0208: a paid amount that differs waits for Sếp duyệt, also on their own request, but never for whoever paid.
  if (request.mismatch_pending && step === request.current_step) return (await position_holders('director')).filter(pk => pk !== request.mismatch_by_id)
  const key = OfficialRequest_key_at(request, step)
  const chosen = await stand_in_ids(request, key)
  if (chosen.length) return chosen.filter(pk => pk !== request.requester_id)
  const delegation = await delegation_today()
  let ids: string[]
  if (key === 'treasurer') {
    let treasurers = await position_holders('treasurer')
    const payment = await position_holders('payment_accountant')
    // A treasurer holding today's CEO delegation leaves the treasurer step to the other treasurer or the payment accountant.
    if (delegation) treasurers = treasurers.filter(pk => pk !== delegation.delegate_id)
    ids = [...treasurers, ...payment]
  } else if (key === 'ceo') {
    // The CEO, any Trợ lý (outside Đề nghị thanh toán), and today's delegate.
    ids = [...await ceo_ids(), ...await assistants_at_ceo(request)]
    if (delegation && !ids.includes(delegation.delegate_id)) {
      const delegate = (await usable_ids('e.uuid = $1', [delegation.delegate_id]))[0]
      if (delegate) ids = [...ids, delegate]
    }
  } else {
    ids = await holders_for_key(request, key)
  }
  if (key === 'leader_quote' && await skips_leader(request)) return ids.filter(pk => pk === request.requester_id)
  // User-confirmed 19/11/2026: someone holding two positions may decide both steps; only the creator is excluded,
  // except at hr_pay where the payer performs the purchase/transfer and uploads the bill, also for their own request,
  // and at a tạm ứng the app made itself: Sếp duyệt decides it also when it is in their name (ADR-0204).
  const seen = new Set<string>(), out: string[] = []
  for (const pk of ids) {
    if ((pk !== request.requester_id || decides_own(request, key)) && !seen.has(pk)) { seen.add(pk); out.push(pk) }
  }
  return out
}

const SUBSTITUTE_AFTER_US = 24 * 60 * 60 * 1_000_000

/** ADR-0209: who decides in place of the holders of a step: Sếp duyệt for the Leader, the CEO for Sếp duyệt. A tạm ứng has nobody. */
function substitute_role(request: OfficialRequest, step: number): 'director' | 'ceo' | null {
  if (request.kind === 'advance') return null
  if (request.mismatch_pending && step === request.current_step) return 'ceo'
  const key = OfficialRequest_key_at(request, step)
  return key === 'leader' || key === 'leader_quote' ? 'director' : key === 'boss' ? 'ceo' : null
}

/** Whether every one of these people has approved leave for the whole day (one request, or a morning and an afternoon). */
async function all_on_leave(ids: string[], day: string): Promise<boolean> {
  if (!ids.length) return false
  const rows = (await currentDb().query<PeriodItem & { requester_id: string }>(
    `SELECT requester_id, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date, start_period, end_period
       FROM leave_domain_leaverequest WHERE status = 'approved' AND kind = 'leave' AND requester_id = ANY($1::uuid[]) AND start_date <= $2 AND end_date >= $2`, [ids, day])).rows
  return ids.every(id => {
    const own = rows.filter(r => r.requester_id === id)
    return overlaps(own, day, day, 'am', 'am') && overlaps(own, day, day, 'pm', 'pm')
  })
}

/**
 * ADR-0209: who may decide the current step besides its holders, while all of them are on leave today or the step has waited
 * more than 24 hours by the clock. Never the creator, nor whoever paid the differing amount.
 */
export async function substitute_ids(request: OfficialRequest, at: When = now()): Promise<string[]> {
  const role = substitute_role(request, request.current_step)
  if (!role || request.status !== 'in_review' || request._adding) return []
  const holders = await step_holder_ids(request)
  const overdue = to_micros(at) - to_micros(request.step_started_at) > SUBSTITUTE_AFTER_US
  if (!overdue && !(await all_on_leave(holders, localDate(new Date(to_micros(at) / 1000))))) return []
  const paid_by = request.mismatch_pending ? request.mismatch_by_id : null
  return (role === 'ceo' ? await ceo_ids() : await position_holders('director'))
    .filter(pk => pk !== request.requester_id && pk !== paid_by && !holders.includes(pk))
}

/** Who may decide the given step of this request right now. */
export async function step_actor_ids(request: OfficialRequest, step: number | null = null): Promise<string[]> {
  const holders = await step_holder_ids(request, step)
  return (step ?? request.current_step) === request.current_step ? [...holders, ...await substitute_ids(request)] : holders
}

/** Returns [via, delegation_day]. */
export async function via_for(request: OfficialRequest, actor_id: string, step: number): Promise<[string, string | null]> {
  if (substitute_role(request, step) && !(await step_holder_ids(request, step)).includes(actor_id)) return ['stand_in', null]
  const key = OfficialRequest_key_at(request, step)
  if (key === 'treasurer' && (await position_holders('payment_accountant')).includes(actor_id)
      && !(await position_holders('treasurer')).includes(actor_id)) return ['assistant', null]
  if (key === 'ceo' && !(await ceo_ids()).includes(actor_id) && (await assistants_at_ceo(request)).includes(actor_id)) return ['ceo_assistant', null]
  if (key === 'ceo' && !(await ceo_ids()).includes(actor_id)) {
    const delegation = await delegation_today()
    if (delegation && delegation.delegate_id === actor_id) return ['delegation', delegation.day]
  }
  return ['direct', null]
}

export async function decided_by(request: OfficialRequest, actor_id: string): Promise<RequestDecision | null> {
  const r = await currentDb().query<RequestDecision>(
    `SELECT * FROM approval_domain_requestdecision
     WHERE request_id = $1 AND round = $2 AND step = $3 AND actor_id = $4 AND action IN ('approve', 'reject', 'refuse')
     ORDER BY created_at LIMIT 1`, [request.uuid, request.round, request.current_step, actor_id])
  return r.rows[0] ?? null
}

export async function can_decide(user: User, request: OfficialRequest): Promise<boolean> {
  const actor = await get_actor_employee(user) as Employee
  if (request.status !== 'in_review') return false
  const curKey = OfficialRequest_current_key(request)
  if (request.requester_id === actor.uuid && !decides_own(request, curKey) && !(curKey === 'leader_quote' && await skips_leader(request))) return false
  if (await decided_by(request, actor.uuid)) return false
  return (await step_actor_ids(request)).includes(actor.uuid)
}

/** ADR-0210: the khoản định kỳ this person sees: SQL on their first request `r` and its fund `f`, params from $1. */
export async function recurring_scope(user: User): Promise<RequestQuery> {
  const actor = await get_actor_employee(user) as Employee
  if (user.is_superuser || actor.rank === 'ceo' || (await position_holders('director')).includes(actor.uuid)
      || (titles_of(actor).includes(ACCOUNTANT) && await is_backoffice(actor))) return { where: 'TRUE', params: [] }
  return { where: '(r.requester_id = $1 OR f.keeper_id = $1)', params: [actor.uuid] }
}

/** Who may stop a khoản định kỳ: its creator, whoever pays from its fund now, and Sếp duyệt. */
export async function can_stop_recurring(source: OfficialRequest, actor_id: string): Promise<boolean> {
  return source.requester_id === actor_id || (await payer_ids(source)).includes(actor_id) || (await position_holders('director')).includes(actor_id)
}

const is_backoffice_accountant = async (employee: Employee) => titles_of(employee).includes(ACCOUNTANT) && await is_backoffice(employee)

/** ADR-0211: Tổng chi and Chi trong tuần are for Sếp duyệt, the CEO and Kế toán BackOffice only. */
export async function can_view_report(user: User): Promise<boolean> {
  const actor = await get_actor_employee(user) as Employee
  return actor.rank === 'ceo' || (await position_holders('director')).includes(actor.uuid) || is_backoffice_accountant(actor)
}

/** Who is told each Monday that the list of last week is ready. */
export async function weekly_report_ids(): Promise<string[]> {
  const ids = await ceo_ids()
  for (const e of await _usable()) if (!ids.includes(e.uuid) && await is_backoffice_accountant(e)) ids.push(e.uuid)
  return ids
}

/** Lưu trữ: Thủ quỹ, Kế toán thanh toán, Kế toán tổng hợp, Kế toán trưởng, CEO and Admin (superuser). */
export async function is_finance(user: User, actor: Employee | null = null): Promise<boolean> {
  actor = actor ?? await get_actor_employee(user) as Employee
  if (user.is_superuser || actor.rank === 'ceo') return true
  const r = await currentDb().query('SELECT 1 FROM approval_domain_approvalposition WHERE employee_id = $1 AND position = ANY($2) LIMIT 1', [actor.uuid, FINANCE])
  return r.rows.length > 0
}

export async function can_manage_settings(user: User): Promise<boolean> {
  await get_actor_employee(user)
  return user.hasPerm(MANAGE_APPROVAL_SETTINGS)
}

export async function can_delegate(user: User): Promise<boolean> {
  const actor = await get_actor_employee(user) as Employee
  return (await ceo_ids()).includes(actor.uuid)
}

/**
 * A queryset over approval_domain_officialrequest: `where` is a SQL condition on the alias `r`, using $1..$n with
 * `params` (put these params first when composing). Rows are distinct (EXISTS, no joins). Order with
 * OfficialRequest.ORDERING ("r.sent_at DESC, r.number DESC").
 */
export interface RequestQuery { where: string; params: unknown[] }

export async function visible_queryset(user: User): Promise<RequestQuery> {
  const actor = await get_actor_employee(user) as Employee
  if (user.is_superuser || actor.rank === 'ceo') return { where: 'TRUE', params: [] }
  const scope = [
    'r.requester_id = $1',
    `r.requester_team_id IN (SELECT h.team_id FROM ${TEAM_HEADS_SQL} h WHERE h.head_id = $1)`,
    'EXISTS (SELECT 1 FROM approval_domain_requestdecision d WHERE d.request_id = r.uuid AND d.actor_id = $1)',
  ]
  const positions = (await currentDb().query<{ position: string }>(
    'SELECT DISTINCT position FROM approval_domain_approvalposition WHERE employee_id = $1', [actor.uuid])).rows.map(x => x.position)
  const keys = new Set<string>()
  for (const position of positions) for (const k of POSITION_KEYS[position] ?? []) keys.add(k)
  for (const [flow, steps] of Object.entries(FLOWS)) {
    if (flow === 'internal') {
      // ADR-0205: only the chosen approver has a step here, so the other position does not see the request.
      for (const signer of SIGNERS) {
        if (keys.has(SIGNER_STEPS[signer])) scope.push(`(r.kind IN (${FLOW_KINDS[flow].map(k => `'${k}'`).join(', ')}) AND r.signer = '${signer}')`)
      }
      continue
    }
    const first = steps.findIndex(([key]) => keys.has(key))
    if (first >= 0) {
      const kinds = FLOW_KINDS[flow].map(k => `'${k}'`).join(', ')
      scope.push(`(r.kind IN (${kinds}) AND r.furthest_step >= ${first})`)
    }
  }
  if (positions.includes('director')) {
    scope.push(`r.kind IN (${[...BUY_KINDS, 'advance'].map(k => `'${k}'`).join(', ')})`)
  }
  if (titles_of(actor).includes(ACCOUNTANT) && await is_backoffice(actor)) {
    scope.push(`r.kind IN (${BUY_KINDS.map(k => `'${k}'`).join(', ')})`)
  }
  // The buyer of an item group sees its chủ trương from the quoting step on.
  scope.push(`(r.kind = 'purchase' AND r.furthest_step >= 1
               AND r.category_id IN (SELECT c.uuid FROM approval_domain_purchasecategory c WHERE c.buyer_id = $1))`)
  // ADR-0208: who sent a differing amount has no decision of their own yet, or ever, and still sees that request.
  scope.push('r.mismatch_by_id = $1')
  // The person a creator picked for a step (RequestStandIn) sees that request.
  scope.push('EXISTS (SELECT 1 FROM approval_domain_requeststandin s WHERE s.request_id = r.uuid AND s.employee_id = $1)')
  return { where: `(${scope.join(' OR ')})`, params: [actor.uuid] }
}

/** Company-wide, but only for the finance group (403 otherwise). */
export async function archive_queryset(user: User): Promise<RequestQuery> {
  const actor = await get_actor_employee(user) as Employee
  if (!(await is_finance(user, actor))) {
    throw permissionDenied('Chỉ Thủ quỹ, Kế toán thanh toán, Kế toán tổng hợp, Kế toán trưởng, CEO và Admin được xem Lưu trữ.')
  }
  return { where: 'TRUE', params: [] }
}
