// ADR-0161: permission matrix reads and changes. Reading needs view_people_admin_panel (checked in the view); every change
// needs manage_people_access, runs in one transaction, is audited, and is rolled back if nobody working could still manage access.
import { apiError, atomic, currentDb, permissionDenied, validationError } from '@mrerp/core'
import { MANAGE_ACCESS } from './capabilities.js'
import { not_admin_sql } from './access.js'
import type { Employee, UserLike } from './models.js'
import { require_employee_profile } from './models.js'
import { LOCKED_CELLS, MODULE_ORDER, NO_EFFECT_CODES, PERMISSION_CATALOG, type CatalogEntry, catalogByCode } from './permission_catalog.js'
import { actor_employee_uuid, all_roles, assert_may_add_rights, explicit_permission_sql, permissions_of_roles, roles_adopted, roles_of, sync_role_groups, type Role } from './roles.js'
import { audit } from './services.js'

export const MSG_STALE = 'Bảng vừa được người khác đổi, tải lại.'
export const MSG_LOCKOUT = 'Phải còn ít nhất một người đang làm quản lý được phân quyền.'
export const MSG_SELF = 'Không được tự cấp quyền cho chính mình.'

const db = () => currentDb()
const hasPerm = (user: UserLike, perm: string) => !!user && typeof (user as any).hasPerm === 'function' && (user as any).hasPerm(perm)
const WORKING = `e.employment_status IN ('probation', 'official')`

/** People working, with an active non-superuser account, who hold role `r` (alias of people_domain_role). */
const ROLE_MEMBER_SQL = (r: string) => `(${WORKING} AND u.is_active AND NOT u.is_superuser AND (
  (${r}.kind = 'rank' AND e.rank = ${r}.match_value) OR (${r}.kind = 'title' AND ${r}.match_value IN (e.job_title, e.second_job_title))
  OR EXISTS (SELECT 1 FROM people_domain_roleassignment ra WHERE ra.employee_id = e.uuid AND ra.role_key = ${r}.key)))`

export interface MatrixRole { key: string; label: string; kind: Role['kind']; version: number; members: number; cells: string[] }
export interface MatrixData { adopted: boolean; modules: string[]; rows: CatalogEntry[]; hidden_count: number; roles: MatrixRole[]; locked: { role_key: string; code: string }[] }

async function role_cells(group_id: number): Promise<string[]> {
  return (await db().query<{ code: string }>(
    `SELECT ct.app_label || '.' || p.codename AS code FROM auth_group_permissions gp JOIN auth_permission p ON p.id = gp.permission_id
     JOIN django_content_type ct ON ct.id = p.content_type_id WHERE gp.group_id = $1 ORDER BY 1`, [group_id])).rows.map(r => r.code)
}

async function member_count(key: string): Promise<number> {
  return (await db().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM people_domain_role r, people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id
     WHERE r.key = $1 AND ${ROLE_MEMBER_SQL('r')}`, [key])).rows[0].n
}

export async function matrix_projection(): Promise<MatrixData> {
  const roles: MatrixRole[] = []
  let hidden = new Set<string>()
  for (const r of await all_roles()) {
    const all = await role_cells(r.group_id)
    hidden = new Set([...hidden, ...all.filter(c => !catalogByCode(c) && !NO_EFFECT_CODES.has(c))])
    roles.push({ key: r.key, label: r.label, kind: r.kind, version: r.version, members: await member_count(r.key), cells: all.filter(c => catalogByCode(c)) })
  }
  return { adopted: roles.length > 0, modules: MODULE_ORDER, rows: PERMISSION_CATALOG, hidden_count: hidden.size, roles, locked: LOCKED_CELLS }
}

export interface AdminOverview { working: number; active_accounts: number; teams: number; roles: number; last_change: { at: string; actor_name: string } | null }

export async function admin_overview(): Promise<AdminOverview> {
  const n = async (sql: string) => (await db().query<{ n: number }>(sql)).rows[0].n
  const last = (await db().query<{ at: string; actor_name: string | null; username: string | null }>(
    `SELECT a.created_at AS at, e.display_name AS actor_name, u.username FROM people_domain_auditevent a
     LEFT JOIN auth_user u ON u.id = a.actor_id LEFT JOIN people_domain_employee e ON e.identity_user_id = a.actor_id
     WHERE a.action LIKE 'people.access.%' ORDER BY a.created_at DESC LIMIT 1`)).rows[0]
  return {
    working: await n(`SELECT count(*)::int AS n FROM people_domain_employee e WHERE ${WORKING} AND ${not_admin_sql()}`),
    active_accounts: await n(`SELECT count(*)::int AS n FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id
                              WHERE ${WORKING} AND u.is_active AND NOT u.is_superuser`),
    teams: await n('SELECT count(*)::int AS n FROM people_domain_team WHERE is_active'),
    roles: await n('SELECT count(*)::int AS n FROM people_domain_role'),
    last_change: last ? { at: String(last.at), actor_name: last.actor_name || last.username || 'Hệ thống' } : null,
  }
}

export interface RoleMember { employee_uuid: string; employee_code: string; display_name: string; team_name: string | null; via: 'profile' | 'extra' }

export async function role_members(key: string): Promise<RoleMember[]> {
  const r = await db().query<RoleMember>(
    `SELECT e.uuid AS employee_uuid, e.employee_code, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS display_name, t.name AS team_name,
            CASE WHEN (ro.kind = 'rank' AND e.rank = ro.match_value) OR (ro.kind = 'title' AND ro.match_value IN (e.job_title, e.second_job_title)) THEN 'profile' ELSE 'extra' END AS via
     FROM people_domain_role ro, people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id
     LEFT JOIN people_domain_team t ON t.uuid = e.team_id
     WHERE ro.key = $1 AND ${ROLE_MEMBER_SQL('ro')} ORDER BY e.employee_code`, [key])
  return r.rows.map(x => ({ ...x, employee_uuid: String(x.employee_uuid) }))
}

/** Throws (rolling back the transaction) when nobody working, active and not a superuser still holds manage_people_access. */
/** `without`: count as if this person had already left or been locked (checked before an outside call that cannot roll back). */
export async function ensure_someone_manages(without: string | null = null): Promise<void> {
  if (!(await roles_adopted())) return
  const r = await db().query(
    `SELECT 1 FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id
     WHERE ${WORKING} AND u.is_active AND NOT u.is_superuser AND ${explicit_permission_sql('u.id', '$1', false)}
       AND ($2::uuid IS NULL OR e.uuid <> $2::uuid) LIMIT 1`, [MANAGE_ACCESS, without])
  if (!r.rows.length) throw validationError(MSG_LOCKOUT)
}

async function lock_role(key: string): Promise<Role> {
  const role = (await db().query<Role>('SELECT * FROM people_domain_role WHERE key = $1 FOR UPDATE', [key])).rows[0]
  if (!role) throw validationError({ role_key: 'Không có vai trò này.' })
  return role
}

export async function set_matrix_cell(o: { actor: UserLike; role_key: string; code: string; on: boolean; version: number }): Promise<{ version: number; affected: number }> {
  if (!hasPerm(o.actor, MANAGE_ACCESS)) throw permissionDenied('Bạn không có quyền quản lý phân quyền.')
  if (!catalogByCode(o.code)) throw validationError({ code: 'Quyền này không có trong ma trận.' })
  if (LOCKED_CELLS.some(c => c.role_key === o.role_key && c.code === o.code)) throw validationError('Ô này bị khóa.')
  return atomic(async () => {
    const role = await lock_role(o.role_key)
    if (role.version !== o.version) throw apiError(409, MSG_STALE)
    if (o.on) {
      // Review 17/12/2026: a sensitive cell needs assign_sensitive_role; a cell of a column the actor is in is self-granting.
      const own = await actor_employee_uuid(o.actor)
      const self = own ? (await roles_of((await db().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [own])).rows[0])).includes(role.key) : false
      await assert_may_add_rights(o.actor, [o.code], null, self)
    }
    const perm = (await db().query<{ id: number }>(
      `SELECT p.id FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id WHERE ct.app_label || '.' || p.codename = $1`,
      [o.code])).rows[0]
    if (o.on) {
      await db().query(
        `INSERT INTO auth_group_permissions (group_id, permission_id) SELECT $1, $2
         WHERE NOT EXISTS (SELECT 1 FROM auth_group_permissions WHERE group_id = $1 AND permission_id = $2)`, [role.group_id, perm.id])
    } else {
      await db().query('DELETE FROM auth_group_permissions WHERE group_id = $1 AND permission_id = $2', [role.group_id, perm.id])
      if (o.code === MANAGE_ACCESS) await ensure_someone_manages()
    }
    const version = role.version + 1
    await db().query('UPDATE people_domain_role SET version = $1 WHERE key = $2', [version, role.key])
    const affected = await member_count(role.key)
    await audit({ actor: o.actor, action: 'people.access.matrix_changed', target: { pk: role.key, target_type: 'Role' }, target_type: 'Role',
      changes: { role_key: role.key, code: o.code, on: o.on, affected } })
    return { version, affected }
  })
}

export async function set_role_member(o: { actor: UserLike; role_key: string; employee_uuid: string; on: boolean }): Promise<void> {
  if (!hasPerm(o.actor, MANAGE_ACCESS)) throw permissionDenied('Bạn không có quyền quản lý phân quyền.')
  const own = await require_employee_profile(o.actor)
  if (o.on && own.uuid === o.employee_uuid) throw permissionDenied(MSG_SELF)
  await atomic(async () => {
    const role = await lock_role(o.role_key)
    if (role.kind === 'rank') throw validationError('Cấp bậc đổi trong hồ sơ, không kiêm nhiệm.')
    const employee = (await db().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [o.employee_uuid])).rows[0]
    if (!employee) throw validationError({ employee_uuid: 'Không có nhân sự này.' })
    if (o.on && !['probation', 'official'].includes(employee.employment_status)) throw validationError('Chỉ gán cho người đang làm việc.')
    if (o.on) {
      const had = await permissions_of_roles(await roles_of(employee))
      const added = [...await permissions_of_roles([role.key])].filter(c => !had.has(c))
      await assert_may_add_rights(o.actor, added, employee.uuid)
      await db().query(
        `INSERT INTO people_domain_roleassignment (employee_id, role_key, created_at, created_by_id) VALUES ($1, $2, now(), $3)
         ON CONFLICT (employee_id, role_key) DO NOTHING`, [employee.uuid, role.key, (o.actor as any).id ?? null])
    } else {
      await db().query('DELETE FROM people_domain_roleassignment WHERE employee_id = $1 AND role_key = $2', [employee.uuid, role.key])
    }
    await sync_role_groups(employee)
    if (!o.on) await ensure_someone_manages()
    await audit({ actor: o.actor, action: 'people.access.role_assigned', target: employee, changes: { role_key: role.key, on: o.on } })
  })
}

export { roles_adopted }
