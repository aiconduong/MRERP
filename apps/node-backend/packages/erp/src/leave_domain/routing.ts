// Port of leave_domain/routing.py: who may approve a leave request (Team route -> Leader, Leader route -> CEO).
import { currentDb, validationError } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import type { Employee } from '../people_domain/models.js'
import { REVIEW_LEADER_LEAVE, REVIEW_TEAM_LEAVE, VIEW_OWN_LEAVE } from './capabilities.js'

type UserArg = Parameters<typeof get_actor_employee>[0]

/**
 * SQL subquery (selecting employee uuids) of employees whose account holds `permission` directly, through a group,
 * or as superuser. `p` is the placeholder holding the "app.codename" permission ($n).
 */
export function employees_with_permission_sql(p: string): string {
  return `(SELECT e.uuid FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id
    WHERE u.is_superuser
       OR EXISTS (SELECT 1 FROM auth_user_user_permissions up JOIN auth_permission ap ON ap.id = up.permission_id
                  JOIN django_content_type ct ON ct.id = ap.content_type_id
                  WHERE up.user_id = u.id AND ct.app_label || '.' || ap.codename = ${p})
       OR EXISTS (SELECT 1 FROM auth_user_groups ug JOIN auth_group_permissions gp ON gp.group_id = ug.group_id
                  JOIN auth_permission ap ON ap.id = gp.permission_id JOIN django_content_type ct ON ct.id = ap.content_type_id
                  WHERE ug.user_id = u.id AND ct.app_label || '.' || ap.codename = ${p}))`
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

/** ('team' | 'ceo', eligible approvers ordered by employee_code, uuid) */
export async function approval_options(user: UserArg): Promise<['team' | 'ceo', Employee[]]> {
  const employee = await get_actor_employee(user)
  const db = currentDb()
  const leader = (await db.query(`SELECT 1 FROM people_domain_employee WHERE uuid = $1 AND uuid IN ${leader_ids_sql('$2')}`,
    [employee.uuid, REVIEW_TEAM_LEAVE])).rows.length > 0
  const permission = leader ? REVIEW_LEADER_LEAVE : REVIEW_TEAM_LEAVE
  if (!leader && !employee.team_id) return ['team', []]
  const params: unknown[] = [permission, employee.uuid, VIEW_OWN_LEAVE]
  let teamFilter = ''
  if (!leader) {
    params.push(employee.team_id)
    teamFilter = `AND c.uuid IN (SELECT tl.leader_id FROM people_domain_teamleadership tl JOIN people_domain_team t ON t.uuid = tl.team_id
                                 WHERE tl.team_id = $4 AND t.is_active)`
  }
  const r = await db.query<Employee>(
    `SELECT c.* FROM people_domain_employee c JOIN auth_user u ON u.id = c.identity_user_id
     WHERE c.uuid IN ${employees_with_permission_sql('$1')}
       AND c.employment_status IN ('official', 'probation') AND u.is_active AND c.uuid <> $2
       ${teamFilter}
       AND c.uuid IN ${employees_with_permission_sql('$3')}
     ORDER BY c.employee_code, c.uuid`, params)
  return [leader ? 'ceo' : 'team', r.rows]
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
