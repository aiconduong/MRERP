// Port of people_domain/handover_services.py: reuse a login label without reusing a person's identity or history.
import { randomUUID } from 'node:crypto'
import { ApiError, atomic, currentDb, localDate, now, permissionDenied, unusablePassword, validationError } from '@mrerp/core'
import { get_actor_employee } from './access.js'
import {
  ADD_EMPLOYEE, CHANGE_EMPLOYEE, CHANGE_EMPLOYMENT_STATUS, MANAGE_ACCOUNT, PROVISION_ACCOUNT, STAFF_GROUP, VIEW_HR_DETAIL,
} from './capabilities.js'
import { normalize_employee_code, py_strip } from './employee_codes.js'
import { create_user, people_settings, require_mock_adapter, temporary_password } from './identity_adapter.js'
import { type AccountHandover, type Employee, type Team, type UserLike, require_employee_profile, user_id_of } from './models.js'
import { add_user_group, audit, create_employee, isIntegrityError } from './services.js'

export const HANDOVER_CAPABILITIES = [ADD_EMPLOYEE, CHANGE_EMPLOYEE, CHANGE_EMPLOYMENT_STATUS, MANAGE_ACCOUNT, PROVISION_ACCOUNT, VIEW_HR_DETAIL] as const

/** AccountHandover.objects.create(...) (patchable in tests). */
async function createHandover(o: { previous_employee_id: string; successor_id: string; username: string; ended_on: string; joined_on: string; actor_id: number | null; note: string }): Promise<AccountHandover> {
  const r = await currentDb().query<AccountHandover>(
    `INSERT INTO people_domain_accounthandover (uuid, username, ended_on, joined_on, note, created_at, actor_id, previous_employee_id, successor_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [randomUUID(), o.username, o.ended_on, o.joined_on, o.note, now(), o.actor_id, o.previous_employee_id, o.successor_id])
  return r.rows[0]
}
export const _deps = { create_account_handover: createHandover }

export async function is_retired(employee: Pick<Employee, 'uuid'>): Promise<boolean> {
  const r = await currentDb().query('SELECT 1 FROM people_domain_accounthandover WHERE previous_employee_id = $1 LIMIT 1', [employee.uuid])
  return r.rows.length > 0
}

export async function reject_retired(employee: Pick<Employee, 'uuid'>): Promise<void> {
  if (await is_retired(employee)) throw validationError({ account: 'Tên đăng nhập đã bàn giao. Không thể mở lại tài khoản của người cũ.' })
}

export async function display_username(employee: Pick<Employee, 'uuid' | 'identity_user_id'>): Promise<string | null> {
  const db = currentDb()
  const outgoing = (await db.query<{ username: string }>('SELECT username FROM people_domain_accounthandover WHERE previous_employee_id = $1', [employee.uuid])).rows[0]
  if (outgoing) return outgoing.username
  if (!employee.identity_user_id) return null
  return (await db.query<{ username: string }>('SELECT username FROM auth_user WHERE id = $1', [employee.identity_user_id])).rows[0]?.username ?? null
}

const hasPerms = (user: UserLike, perms: readonly string[]) =>
  !!user && typeof user === 'object' && typeof (user as any).hasPerm === 'function' && perms.every(p => (user as any).hasPerm(p))

export async function can_handover(actor: UserLike, employee: Employee): Promise<boolean> {
  const s = people_settings()
  const native = s.IDENTITY_MODE === 'native' && !s.MOCK_IDENTITY_ENABLED
  if (!native && (s.IDENTITY_MODE !== 'mock' || !['development', 'test'].includes(s.APP_ENV) || !s.MOCK_IDENTITY_ENABLED)) return false
  let actor_employee: Employee
  try {
    actor_employee = await get_actor_employee(actor as any)
  } catch (e) {
    if (e instanceof ApiError && e.status === 403) return false
    throw e
  }
  return !!(actor_employee.uuid !== employee.uuid && hasPerms(actor, HANDOVER_CAPABILITIES)
    && employee.identity_user_id && employee.employment_status === 'terminated'
    && !(await is_retired(employee)))
}

export async function handover_account(o: {
  actor: UserLike; employee: Employee; employee_code: string; display_name: string; ended_on: string; joined_on: string
  expected_version: number; note: string; team?: Team | null
}): Promise<[Employee, string]> {
  const { actor } = o
  await get_actor_employee(actor as any)
  if (!hasPerms(actor, HANDOVER_CAPABILITIES) || (await require_employee_profile(actor)).uuid === o.employee.uuid) {
    throw permissionDenied('Chỉ HR/CEO có đủ quyền quản lý hồ sơ và tài khoản mới được bàn giao cho người khác.')
  }
  require_mock_adapter()
  try {
    return await atomic(async () => {
      const db = currentDb()
      const old = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [o.employee.uuid])).rows[0]
      if (!old) throw new Error('Employee matching query does not exist.')
      await reject_retired(old)
      if (old.version !== o.expected_version) throw validationError({ expected_version: 'Hồ sơ đã thay đổi. Hãy tải lại trước khi bàn giao.' })
      if (old.employment_status !== 'terminated' || !old.identity_user_id) {
        throw validationError({ account: 'Phải cho người cũ nghỉ việc và có tài khoản trước khi bàn giao.' })
      }
      if (!(o.ended_on <= o.joined_on && o.joined_on <= localDate(now())) || (old.joined_on && o.ended_on < old.joined_on)) {
        throw validationError({ joined_on: 'Ngày nghỉ phải sau ngày gia nhập cũ, không sau ngày gia nhập mới; ngày gia nhập mới không ở tương lai.' })
      }
      const code = normalize_employee_code(o.employee_code)
      if ((await db.query('SELECT 1 FROM people_domain_employee WHERE UPPER(employee_code::text) = UPPER($1) LIMIT 1', [code])).rows.length) {
        throw validationError({ employee_code: 'Nhập mã riêng cho người mới; mã này đã có hồ sơ.' })
      }
      if (!py_strip(o.display_name) || !py_strip(o.note)) throw validationError({ detail: 'Họ tên và ghi chú bàn giao là bắt buộc.' })
      if (o.team && !(await db.query('SELECT 1 FROM people_domain_team WHERE uuid = $1 AND is_active', [o.team.uuid])).rows.length) {
        throw validationError({ team: 'Team không còn hoạt động.' })
      }
      const old_user = (await db.query<{ id: number; username: string }>('SELECT id, username FROM auth_user WHERE id = $1 FOR UPDATE', [old.identity_user_id])).rows[0]
      const username = old_user.username
      if ((await db.query('SELECT 1 FROM auth_user WHERE UPPER(username::text) = UPPER($1) AND id <> $2 LIMIT 1', [username, old_user.id])).rows.length) {
        throw validationError({ account: 'Tên đăng nhập đang bị trùng; cần xử lý trước khi bàn giao.' })
      }
      // retired.<uuid hex>; set_unusable_password() invalidates every existing Django session hash.
      await db.query('UPDATE auth_user SET username = $1, is_active = false, is_staff = false, is_superuser = false, password = $2 WHERE id = $3',
        [`retired.${old.uuid.replace(/-/g, '')}`, unusablePassword(), old_user.id])
      await db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [old_user.id])
      await db.query('DELETE FROM auth_user_user_permissions WHERE user_id = $1', [old_user.id])
      await (await import('./grant_services.js')).revoke_all_grants(actor, old.uuid)
      const state = await db.query(
        `UPDATE people_domain_employeeaccountstate SET revoked_group_names = '[]', previous_active_status = NULL, must_change_password = false, updated_at = $1
         WHERE employee_id = $2`, [now(), old.uuid])
      if (!state.rowCount) {
        await db.query(`INSERT INTO people_domain_employeeaccountstate (must_change_password, revoked_group_names, previous_active_status, updated_at, employee_id)
          VALUES (false, '[]', NULL, $1, $2)`, [now(), old.uuid])
      }
      const password = temporary_password()
      const new_user = await create_user(username, password, { is_active: true })
      const staff = (await db.query<{ id: number }>('SELECT id FROM auth_group WHERE name = $1', [STAFF_GROUP])).rows[0]
      if (!staff) throw new Error('Group matching query does not exist.')
      await add_user_group(new_user.id, staff.id)
      const successor = await create_employee({
        employee_code: code, display_name: py_strip(o.display_name), joined_on: o.joined_on, team_id: o.team ? o.team.uuid : null, identity_user_id: new_user.id,
      })
      await db.query(`INSERT INTO people_domain_employeeaccountstate (must_change_password, revoked_group_names, previous_active_status, updated_at, employee_id)
        VALUES (false, '[]', NULL, $1, $2)`, [now(), successor.uuid]) // ADR-0089
      await (await import('./roles.js')).sync_role_groups(successor) // ADR-0161
      const handover = await _deps.create_account_handover({
        previous_employee_id: old.uuid, successor_id: successor.uuid, username, ended_on: o.ended_on, joined_on: o.joined_on,
        actor_id: user_id_of(actor), note: py_strip(o.note),
      })
      await db.query('UPDATE people_domain_employee SET version = $1, updated_at = $2 WHERE uuid = $3', [old.version + 1, now(), old.uuid])
      await audit({
        actor, action: 'people.account.handed_over', target: handover, target_type: 'AccountHandover', changes: {
          previous_employee: String(old.uuid), successor: String(successor.uuid), username, ended_on: o.ended_on, joined_on: o.joined_on,
        },
      })
      await audit({ actor, action: 'people.employee.created', target: successor, changes: { account_handover: String(handover.uuid), employment_status: 'probation' } })
      return [successor, password] as [Employee, string]
    })
  } catch (e) {
    if (isIntegrityError(e)) throw validationError({ account: 'Mã hoặc tên đăng nhập đã được sử dụng. Hãy tải lại trước khi bàn giao.' })
    throw e
  }
}
