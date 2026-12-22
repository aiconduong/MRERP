// Port of people_domain/account_services.py: account provisioning, password reset/change, lock and employment commands.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, now, permissionDenied, validationError } from '@mrerp/core'
import { MANAGE_ACCESS, MANAGE_ACCOUNT, RESET_PASSWORD } from './capabilities.js'
import { PERMISSION_CATALOG } from './permission_catalog.js'

const SENSITIVE_CODES = PERMISSION_CATALOG.filter(e => e.sensitive).map(e => e.code)
import { account_username, py_strip } from './employee_codes.js'
import {
  change_password as adapter_change_password, people_settings, provision_account as adapter_provision_account,
  reset_password as adapter_reset_password, set_account_active,
} from './identity_adapter.js'
import { type Employee, type EmployeeAccountState, type UserLike, require_employee_profile, user_id_of } from './models.js'
import { explicit_permission_sql } from './roles.js'
import { audit } from './services.js'

const ACTIVE = new Set(['probation', 'official'])

const hasPerm = (user: UserLike, perm: string): boolean =>
  !!user && typeof user === 'object' && typeof (user as any).hasPerm === 'function' && !!(user as any).hasPerm(perm)

const tagged = (e: Employee) => ({ ...e, __class__: 'Employee' })

/** Employee.objects.select_for_update().get(pk=...) (DoesNotExist -> server error, as in Django). */
async function lockEmployee(pk: string): Promise<Employee> {
  const r = await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [pk])
  if (!r.rows[0]) throw new Error('Employee matching query does not exist.')
  return r.rows[0]
}

/** Group.objects.get(name=...) (DoesNotExist -> server error). */
async function groupByName(name: string): Promise<number> {
  const r = await currentDb().query<{ id: number }>('SELECT id FROM auth_group WHERE name = $1', [name])
  if (!r.rows[0]) throw new Error('Group matching query does not exist.')
  return r.rows[0].id
}

async function userGroupNames(userId: number): Promise<string[]> {
  const r = await currentDb().query<{ name: string }>(
    'SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1 ORDER BY ug.id', [userId])
  return r.rows.map(x => x.name)
}

/**
 * Security review 18/12/2026: people only HR/CEO may move between Teams or reset: any rank above Staff, the admin
 * login, and anyone whose roles carry a sensitive right (HR, Quản trị…) from the permission catalog.
 */
export async function is_protected_person(target: Employee): Promise<boolean> {
  if (target.rank !== 'staff') return true
  if (!target.identity_user_id) return false
  const db = currentDb()
  const owner = (await db.query<{ is_superuser: boolean }>('SELECT is_superuser FROM auth_user WHERE id = $1', [target.identity_user_id])).rows[0]
  if (owner?.is_superuser) return true
  return (await db.query(
    `SELECT 1 FROM auth_user_groups ug JOIN auth_group_permissions gp ON gp.group_id = ug.group_id JOIN auth_permission p ON p.id = gp.permission_id
     JOIN django_content_type ct ON ct.id = p.content_type_id WHERE ug.user_id = $1 AND ct.app_label || '.' || p.codename = ANY($2::text[])
     UNION ALL SELECT 1 FROM auth_user_user_permissions up JOIN auth_permission p ON p.id = up.permission_id
     JOIN django_content_type ct ON ct.id = p.content_type_id WHERE up.user_id = $1 AND ct.app_label || '.' || p.codename = ANY($2::text[])
     UNION ALL SELECT 1 FROM people_domain_permissiongrant pg JOIN people_domain_employee pe ON pe.uuid = pg.employee_id
     WHERE pg.employee_id = $3 AND pe.employment_status IN ('probation', 'official')
       AND pg.revoked_at IS NULL AND (pg.expires_at IS NULL OR pg.expires_at > now()) AND pg.code = ANY($2::text[]) LIMIT 1`,
    [target.identity_user_id, SENSITIVE_CODES, target.uuid])).rows.length > 0
}

/**
 * Permission audit 18/12/2026 (user: "Sửa 3 lỗi"): the login of a CEO, the admin or anyone who manages access is only
 * reset, locked, paused or terminated by someone who manages access too (CEO, admin). HR is refused: resetting that
 * password meant signing in with full rights.
 */
export async function can_control_account(actor: UserLike, target: Employee): Promise<boolean> {
  if (hasPerm(actor, MANAGE_ACCESS)) return true
  if (target.rank === 'ceo') return false
  if (!target.identity_user_id) return true
  return !(await currentDb().query(
    `SELECT 1 FROM auth_user u WHERE u.id = $1 AND (u.is_superuser OR ${explicit_permission_sql('u.id', '$2')})`,
    [target.identity_user_id, MANAGE_ACCESS])).rows.length
}

async function require_account_control(actor: UserLike, target: Employee): Promise<void> {
  if (!(await can_control_account(actor, target))) throw permissionDenied('Chỉ CEO hoặc Admin được thao tác tài khoản của người này.')
}

export async function can_reset_password(actor: UserLike, target: Employee): Promise<boolean> {
  const { is_retired } = await import('./handover_services.js')
  if (
    await is_retired(target)
    || !hasPerm(actor, RESET_PASSWORD)
    || target.uuid === (await require_employee_profile(actor)).uuid
    || !target.identity_user_id
    || !ACTIVE.has(target.employment_status)
  ) return false
  if (hasPerm(actor, MANAGE_ACCOUNT)) return can_control_account(actor, target)
  if (!target.team_id) return false
  // Security review 18/12/2026: a Leader never resets the password of a CEO, Leader, HR or the admin login.
  if (await is_protected_person(target)) return false
  const actorEmployee = await require_employee_profile(actor)
  const r = await currentDb().query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2 LIMIT 1', [target.team_id, actorEmployee.uuid])
  return r.rows.length > 0
}

export async function provision_employee_account(o: { actor: UserLike; employee: Employee; username: string; operation_id?: string | null }): Promise<[Employee, string | null]> {
  const { actor, employee } = o
  const username = account_username(employee.employee_code, o.username)
  if (people_settings().IDENTITY_MODE === 'oidc') {
    const { operate } = await import('../identity_domain/accounts.js')
    return operate({ actor: actor as any, employee: employee as any, action: 'provision', username, operation_id: o.operation_id ?? null }) as any
  }
  if (!ACTIVE.has(employee.employment_status)) {
    throw validationError({ employment_status: 'Không thể cấp account cho employment không hoạt động.' })
  }
  return atomic(async () => {
    const db = currentDb()
    const locked = await lockEmployee(employee.uuid)
    const [user, password] = await adapter_provision_account({ employee: locked, username })
    const staff_group = await groupByName('People Staff')
    await db.query(
      `INSERT INTO auth_user_groups (user_id, group_id) SELECT $1, $2
       WHERE NOT EXISTS (SELECT 1 FROM auth_user_groups WHERE user_id = $1 AND group_id = $2)`, [user.id, staff_group])
    const saved = (await db.query<Employee>(
      'UPDATE people_domain_employee SET identity_user_id = $1, version = $2, updated_at = $3 WHERE uuid = $4 RETURNING *',
      [user.id, locked.version + 1, now(), locked.uuid])).rows[0]
    await (await import('./roles.js')).sync_role_groups(saved) // ADR-0161
    await audit({ actor, action: 'people.account.provisioned', target: tagged(saved), changes: { username, temporary_password: 'returned_once' } })
    return [saved, password] as [Employee, string]
  })
}

export async function reset_employee_password(o: { actor: UserLike; employee: Employee; operation_id?: string | null }): Promise<string> {
  if (!['mock', 'native'].includes(people_settings().IDENTITY_MODE)) {
    return _reset_employee_password(o)
  }
  return atomic(async () => {
    const employee = await lockEmployee(o.employee.uuid)
    const { reject_retired } = await import('./handover_services.js')
    await reject_retired(employee)
    return _reset_employee_password({ actor: o.actor, employee, operation_id: o.operation_id })
  })
}

export async function _reset_employee_password(o: { actor: UserLike; employee: Employee; operation_id?: string | null }): Promise<string> {
  const { actor, employee } = o
  if (people_settings().IDENTITY_MODE === 'oidc') {
    const { operate } = await import('../identity_domain/accounts.js')
    return (await operate({ actor: actor as any, employee: employee as any, action: 'reset', operation_id: o.operation_id ?? null }))[1] as string
  }
  if (!(await can_reset_password(actor, employee))) {
    throw permissionDenied('Bạn chỉ được reset mật khẩu account trong scope được quản lý.')
  }
  if (!ACTIVE.has(employee.employment_status)) {
    throw validationError({ employment_status: 'Không reset mật khẩu cho employment không hoạt động.' })
  }
  const password = await adapter_reset_password({ employee })
  await audit({ actor, action: 'people.account.password_reset', target: tagged(employee), changes: { temporary_password: 'returned_once' } })
  return password
}

export async function change_own_password(o: { actor: UserLike; current_password: string; new_password: string }): Promise<void> {
  const employee = await require_employee_profile(o.actor)
  await adapter_change_password({ employee, current_password: o.current_password, new_password: o.new_password })
  await audit({ actor: o.actor, action: 'people.account.password_changed', target: tagged(employee), changes: { self_service: true } })
}

export async function set_employee_account_lock(o: { actor: UserLike; employee: Employee; locked: boolean; operation_id?: string | null }): Promise<void> {
  if (!['mock', 'native'].includes(people_settings().IDENTITY_MODE)) {
    return _set_employee_account_lock(o)
  }
  return atomic(async () => {
    const employee = await lockEmployee(o.employee.uuid)
    const { reject_retired } = await import('./handover_services.js')
    await reject_retired(employee)
    return _set_employee_account_lock({ actor: o.actor, employee, locked: o.locked, operation_id: o.operation_id })
  })
}

export async function _set_employee_account_lock(o: { actor: UserLike; employee: Employee; locked: boolean; operation_id?: string | null }): Promise<void> {
  const { actor, employee, locked } = o
  if (employee.uuid === (await require_employee_profile(actor)).uuid) {
    throw permissionDenied('Không được tự khóa hoặc mở khóa account qua endpoint quản trị.')
  }
  await require_account_control(actor, employee)
  if (!locked && !ACTIVE.has(employee.employment_status)) {
    throw validationError({ employment_status: 'Phải kích hoạt employment trước khi mở account.' })
  }
  if (locked) await (await import('./matrix_services.js')).ensure_someone_manages(employee.uuid)
  if (people_settings().IDENTITY_MODE === 'oidc') {
    const { operate } = await import('../identity_domain/accounts.js')
    await operate({ actor: actor as any, employee: employee as any, action: locked ? 'lock' : 'unlock', operation_id: o.operation_id ?? null })
  } else {
    await set_account_active({ employee, active: !locked })
  }
  await audit({ actor, action: locked ? 'people.account.locked' : 'people.account.unlocked', target: tagged(employee), changes: { is_active: !locked } })
}

/** EmployeeAccountState.objects.select_for_update().get_or_create(employee=locked) */
async function lockAccountState(employee: Employee): Promise<EmployeeAccountState> {
  const db = currentDb()
  const found = await db.query<EmployeeAccountState>('SELECT * FROM people_domain_employeeaccountstate WHERE employee_id = $1 FOR UPDATE', [employee.uuid])
  if (found.rows[0]) return found.rows[0]
  return (await db.query<EmployeeAccountState>(
    `INSERT INTO people_domain_employeeaccountstate (must_change_password, revoked_group_names, previous_active_status, updated_at, employee_id)
     VALUES (false, '[]', NULL, $1, $2) RETURNING *`, [now(), employee.uuid])).rows[0]
}

export async function change_employment(o: { actor: UserLike; employee: Employee; command: string; note: string }): Promise<Employee> {
  const { actor, employee, command, note } = o
  if (employee.uuid === (await require_employee_profile(actor)).uuid) {
    throw permissionDenied('Không được tự thay đổi employment của chính mình.')
  }
  await require_account_control(actor, employee)
  if (!py_strip(note)) throw validationError({ note: 'Ghi chú là bắt buộc.' })
  const mode = people_settings().IDENTITY_MODE
  const locked = await atomic(async () => {
    const db = currentDb()
    // PostgreSQL rejects FOR UPDATE on the nullable side of an outer join: lock only Employee.
    const row = await lockEmployee(employee.uuid)
    const { reject_retired } = await import('./handover_services.js')
    await reject_retired(row)
    const state = await lockAccountState(row)
    let revoked: string[] = typeof state.revoked_group_names === 'string' ? JSON.parse(state.revoked_group_names) : state.revoked_group_names
    let previous_active_status = state.previous_active_status
    const previous = row.employment_status
    let target_status: string
    if (command === 'pause') {
      if (!ACTIVE.has(previous)) throw validationError({ employment_status: 'Chỉ employment đang hoạt động mới có thể tạm nghỉ.' })
      previous_active_status = previous
      target_status = 'paused'
    } else if (command === 'terminate') {
      if (previous === 'terminated') throw validationError({ employment_status: 'Employee đã nghỉ việc.' })
      if (ACTIVE.has(previous)) previous_active_status = previous
      target_status = 'terminated'
    } else if (command === 'reactivate') {
      if (!['paused', 'terminated'].includes(previous)) throw validationError({ employment_status: 'Employment hiện không cần kích hoạt lại.' })
      target_status = previous_active_status || 'probation'
    } else {
      throw validationError({ command: 'Employment command không hợp lệ.' })
    }

    const { roles_adopted, sync_role_groups } = await import('./roles.js')
    const adopted = await roles_adopted()
    // ADR-0161 review 17/12/2026: never leave the company with nobody working who can manage access.
    if (command !== 'reactivate') await (await import('./matrix_services.js')).ensure_someone_manages(row.uuid)
    if (row.identity_user_id) {
      const userId = row.identity_user_id
      if (command === 'terminate') {
        revoked = await userGroupNames(userId)
        await db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [userId])
        if (mode === 'mock' || mode === 'native') await set_account_active({ employee: row, active: false })
      } else if (command === 'pause') {
        if (mode === 'mock' || mode === 'native') await set_account_active({ employee: row, active: false })
      } else if (command === 'reactivate') {
        // After the matrix: groups follow the profile (the job title was approved when it was set), not the names saved at leaving.
        if (previous === 'terminated' && revoked.length && !adopted) {
          // user.groups.set(Group.objects.filter(name__in=revoked))
          const ids = (await db.query<{ id: number }>('SELECT id FROM auth_group WHERE name = ANY($1::text[])', [revoked])).rows.map(r => r.id)
          await db.query('DELETE FROM auth_user_groups WHERE user_id = $1 AND NOT (group_id = ANY($2::int[]))', [userId, ids])
          for (const id of ids) {
            await db.query(
              `INSERT INTO auth_user_groups (user_id, group_id) SELECT $1, $2
               WHERE NOT EXISTS (SELECT 1 FROM auth_user_groups WHERE user_id = $1 AND group_id = $2)`, [userId, id])
          }
        }
        if (mode === 'mock' || mode === 'native') await set_account_active({ employee: row, active: true })
      }
    }
    if (command === 'terminate') {
      await (await import('./grant_services.js')).revoke_all_grants(actor, row.uuid)
    }

    const saved = (await db.query<Employee>(
      'UPDATE people_domain_employee SET employment_status = $1, version = $2, updated_at = $3 WHERE uuid = $4 RETURNING *',
      [target_status, row.version + 1, now(), row.uuid])).rows[0]
    await db.query(
      'UPDATE people_domain_employeeaccountstate SET previous_active_status = $1, revoked_group_names = $2, updated_at = $3 WHERE id = $4',
      [previous_active_status, JSON.stringify(revoked), now(), state.id])
    await db.query(
      `INSERT INTO people_domain_employmenttransition (uuid, from_status, to_status, note, effective_at, actor_id, employee_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`, [randomUUID(), previous, target_status, py_strip(note), now(), user_id_of(actor), saved.uuid])
    if (adopted && command === 'reactivate') await sync_role_groups(saved)
    await audit({ actor, action: 'people.employment.changed', target: tagged(saved), changes: { from: previous, to: target_status, command, note: 'provided' } })
    if (mode === 'oidc' && saved.identity_user_id) {
      const { revoke_user } = await import('../identity_domain/sessions.js')
      await db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [saved.identity_user_id])
      await revoke_user(saved.identity_user_id)
    }
    return saved
  })
  if (mode === 'oidc' && locked.identity_user_id) {
    const { operate } = await import('../identity_domain/accounts.js')
    await operate({ actor: actor as any, employee: locked as any, action: command === 'reactivate' ? 'unlock' : 'lock' })
  }
  return locked
}
