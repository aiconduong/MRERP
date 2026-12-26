// Port of leave_domain/routing.py: who may approve a leave request (Team route -> Leader, Leader route -> CEO).
import { currentDb, validationError } from '@mrerp/core'
import { TEAM_HEADS_SQL, get_actor_employee, headed_team_ids } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { HR_OPERATIONS } from '../people_domain/capabilities.js'
import { explicit_permission_sql } from '../people_domain/roles.js'
import { REVIEW_LEADER_LEAVE, REVIEW_TEAM_LEAVE, VIEW_OWN_LEAVE } from './capabilities.js'

type UserArg = Parameters<typeof get_actor_employee>[0]

/**
 * SQL subquery (selecting employee uuids) of employees whose account holds `permission` directly or through a group.
 * The Administrator login (superuser) is never listed: it does not take part in HR approval (ADR-0162, user 17/12/2026).
 * `p` is the placeholder holding the "app.codename" permission ($n).
 */
export function employees_with_permission_sql(p: string): string {
  return `(SELECT e.uuid FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id
    WHERE NOT u.is_superuser
      AND (EXISTS (SELECT 1 FROM auth_user_user_permissions up JOIN auth_permission ap ON ap.id = up.permission_id
                   JOIN django_content_type ct ON ct.id = ap.content_type_id
                   WHERE up.user_id = u.id AND ct.app_label || '.' || ap.codename = ${p})
       OR EXISTS (SELECT 1 FROM auth_user_groups ug JOIN auth_group_permissions gp ON gp.group_id = ug.group_id
                  JOIN auth_permission ap ON ap.id = gp.permission_id JOIN django_content_type ct ON ct.id = ap.content_type_id
                  WHERE ug.user_id = u.id AND ct.app_label || '.' || ap.codename = ${p})
       OR (u.is_active AND e.employment_status IN ('probation', 'official')
           AND EXISTS (SELECT 1 FROM people_domain_permissiongrant pg
                       WHERE pg.employee_id = e.uuid AND pg.revoked_at IS NULL
                         AND (pg.expires_at IS NULL OR pg.expires_at > now()) AND pg.code = ${p}))))`
}

/** SQL subquery of leader_ids(): REVIEW_TEAM_LEAVE holders plus Leaders of active Teams. `p` holds REVIEW_TEAM_LEAVE. */
export function leader_ids_sql(p: string): string {
  return `(SELECT x.uuid FROM people_domain_employee x WHERE x.uuid IN ${employees_with_permission_sql(p)}
    OR x.uuid IN (SELECT tl.leader_id FROM people_domain_teamleadership tl JOIN people_domain_team t ON t.uuid = tl.team_id WHERE t.is_active))`
}

/** Employee uuids holding `permission` ("app.codename"). */
export async function employees_with_permission(permission: string): Promise<string[]> {
  const r = await currentDb().query<{ uuid: string }>(`SELECT q.uuid FROM ${employees_with_permission_sql('$1')} q`, [permission])
  return r.rows.map(x => x.uuid)
}

/** Employee uuids treated as Leaders for leave routing. */
export async function leader_ids(): Promise<string[]> {
  const r = await currentDb().query<{ uuid: string }>(`SELECT q.uuid FROM ${leader_ids_sql('$1')} q`, [REVIEW_TEAM_LEAVE])
  return r.rows.map(x => x.uuid)
}

/** 'team' = the Leader, 'captain' = the Trưởng nhóm of a Team with no Leader, 'ceo'; eligible approvers ordered by employee_code, uuid. */
export async function approval_options(user: UserArg): Promise<['team' | 'captain' | 'ceo', Employee[]]> {
  const employee = await get_actor_employee(user)
  const db = currentDb()
  const leader = (await db.query(`SELECT 1 FROM people_domain_employee WHERE uuid = $1 AND uuid IN ${leader_ids_sql('$2')}`,
    [employee.uuid, REVIEW_TEAM_LEAVE])).rows.length > 0
  if (!leader && !employee.team_id) return ['team', []]
  // ADR-0182: a Team with no Leader (Trend Ads, Trend Test) asks its Trưởng nhóm; that person, or a Team where none can
  // approve, asks the CEO.
  const noLeaderTeam = !leader && (await db.query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 LIMIT 1', [employee.team_id])).rows.length === 0
  if (noLeaderTeam && !(await headed_team_ids(employee.uuid)).includes(employee.team_id!)) {
    const captains = await db.query<Employee>(
      `SELECT c.* FROM people_domain_employee c JOIN auth_user u ON u.id = c.identity_user_id
       WHERE c.uuid IN (SELECT h.head_id FROM ${TEAM_HEADS_SQL} h WHERE h.team_id = $1) AND u.is_active AND NOT u.is_superuser
         AND c.uuid IN ${employees_with_permission_sql('$2')}
       ORDER BY c.employee_code, c.uuid`, [employee.team_id, VIEW_OWN_LEAVE])
    if (captains.rows.length) return ['captain', captains.rows]
  }
  const toCeo = leader || noLeaderTeam
  const permission = toCeo ? REVIEW_LEADER_LEAVE : REVIEW_TEAM_LEAVE
  const params: unknown[] = [permission, employee.uuid, VIEW_OWN_LEAVE]
  let candidateFilter = `c.uuid IN ${employees_with_permission_sql('$1')}`
  if (!toCeo) {
    // Staff ask the Leader of their own Team only; a Leader asks the CEO only (ADR-0162, user 17/12/2026).
    params.push(employee.team_id)
    candidateFilter += ` AND c.uuid IN (SELECT tl.leader_id FROM people_domain_teamleadership tl JOIN people_domain_team t ON t.uuid = tl.team_id
                                        WHERE tl.team_id = $4 AND t.is_active)`
  }
  const r = await db.query<Employee>(
    `SELECT c.* FROM people_domain_employee c JOIN auth_user u ON u.id = c.identity_user_id
     WHERE ${candidateFilter}
       AND c.employment_status IN ('official', 'probation') AND u.is_active AND c.uuid <> $2
       AND c.uuid IN ${employees_with_permission_sql('$3')}
     ORDER BY c.employee_code, c.uuid`, params)
  return [toCeo ? 'ceo' : 'team', r.rows]
}

/**
 * Active HCNS staff (hr_operations permission, ADR-0161) other than `excludeUuid`, ordered by position, employee_code, uuid.
 * leave_domain_hrfollower names who follows requests; with nobody of that list available, every HCNS person is used.
 */
export async function hr_followers_for(excludeUuid: string | null = null): Promise<Employee[]> {
  const r = await currentDb().query<Employee & { follower_position: number | null }>(
    `SELECT c.*, f.position AS follower_position FROM people_domain_employee c JOIN auth_user u ON u.id = c.identity_user_id
       LEFT JOIN leave_domain_hrfollower f ON f.employee_id = c.uuid
     WHERE c.employment_status IN ('official', 'probation') AND u.is_active AND NOT u.is_superuser
       ${excludeUuid ? 'AND c.uuid <> $2' : ''}
       AND ${explicit_permission_sql('u.id', '$1')}
     ORDER BY f.position NULLS LAST, c.employee_code, c.uuid`, excludeUuid ? [HR_OPERATIONS, excludeUuid] : [HR_OPERATIONS])
  const people = r.rows.map(({ follower_position, ...person }) => ({ person: person as Employee, listed: follower_position !== null }))
  const listed = people.filter(p => p.listed)
  return (listed.length ? listed : people).map(p => p.person)
}

/** Whether `employeeUuid` is a follower (of `requesterId`'s request when given, or in the active follower list). */
export async function is_hr_follower(employeeUuid: string, requesterId: string | null = null): Promise<boolean> {
  return (await hr_followers_for(requesterId)).some(item => item.uuid === employeeUuid)
}

export async function hr_follower_options(user: UserArg): Promise<Employee[]> {
  const employee = await get_actor_employee(user)
  return hr_followers_for(employee.uuid)
}

/** The follower of an edited request: the new choice, else the stored one while still offered, else the default. */
export async function keep_hr_follower(user: UserArg, chosen: string | null | undefined, stored: string | null): Promise<Employee | null> {
  if (chosen) return choose_hr_follower(user, chosen)
  const candidates = await hr_follower_options(user)
  return candidates.find(item => item.uuid === stored) ?? candidates[0] ?? null
}

/** The selected (or default first) HR follower; null only when no HR person is available. */
export async function choose_hr_follower(user: UserArg, hr_follower_uuid: string | null = null): Promise<Employee | null> {
  const candidates = await hr_follower_options(user)
  if (!candidates.length) return null
  if (hr_follower_uuid === null || hr_follower_uuid === undefined) return candidates[0]
  const wanted = String(hr_follower_uuid).toLowerCase()
  const selected = candidates.find(item => item.uuid === wanted)
  if (!selected) throw validationError({ hr_follower_uuid: 'Chỉ chọn được người thuộc Hành chính nhân sự. Tải lại danh sách.' })
  return selected
}

/** The selected (or default first) eligible approver; ValidationError when none or no longer eligible. */
export async function choose_approver(user: UserArg, approver_uuid: string | null = null): Promise<Employee> {
  const [, candidates] = await approval_options(user)
  if (!candidates.length) throw validationError({ approver_uuid: 'Chưa có người duyệt hợp lệ. Liên hệ HR kiểm tra Leader/CEO.' })
  if (approver_uuid === null || approver_uuid === undefined) return candidates[0]
  const wanted = String(approver_uuid).toLowerCase()
  const selected = candidates.find(item => item.uuid === wanted)
  if (!selected) throw validationError({ approver_uuid: 'Người duyệt không còn hợp lệ. Tải lại danh sách người duyệt.' })
  return selected
}
