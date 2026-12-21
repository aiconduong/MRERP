// Port of identity_domain/accounts.py: durable local gates around remote identity operations; no credential is persisted.
import { randomUUID } from 'node:crypto'
import { ApiError, type AuthUser, type RequestUser, atomic, currentDb, now, permissionDenied, unusablePassword, validationError } from '@mrerp/core'
import type { Employee } from '../platform/identity.js'
import { settings } from '../config/settings.js'
import { type AccountOperation, type IdentityLink, LATEST_OPERATION_ORDER } from './models.js'
import { IdentityUnavailable, admin, urlencode, user_path } from './provider.js'
import { revoke_user } from './sessions.js'
import { _audit as audit } from './view_as.js'

export class SupersededOperation extends Error {
  constructor(public operation_id: string) { super(operation_id) }
}

/** django.db.IntegrityError: Postgres SQLSTATE class 23. */
export function is_integrity_error(e: unknown): boolean {
  const code = (e as any)?.code
  return typeof code === 'string' && code.startsWith('23')
}

/** conflict_response(function): superseded or conflicting operations become ValidationErrors. */
export function conflict_response<A extends unknown[], R>(fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return async (...args: A) => {
    try {
      return await fn(...args)
    } catch (exc) {
      if (exc instanceof SupersededOperation) {
        await currentDb().query("UPDATE identity_domain_accountoperation SET status = 'superseded' WHERE id = $1", [exc.operation_id])
        throw validationError('Đã có thao tác mới hơn. Tải lại trạng thái tài khoản.')
      }
      if (is_integrity_error(exc)) {
        throw validationError('Thao tác tài khoản bị xung đột. Tải lại hồ sơ để kiểm tra trạng thái trước khi thử lại.')
      }
      throw exc
    }
  }
}

/** people_domain.capabilities.MANAGE_ACCOUNT */
const MANAGE_ACCOUNT = 'people_domain.manage_employee_account'

type Actor = RequestUser | AuthUser | null | undefined

const ACTIVE = new Set(['probation', 'official'])
const actorPk = (actor: Actor) => (actor && actor.isAuthenticated ? actor.id : null)

async function lockEmployee(uuid: string): Promise<Employee> {
  const r = await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [uuid])
  if (!r.rows[0]) throw new Error('Employee matching query does not exist.')
  return r.rows[0]
}

export async function latest_operation(employee_uuid: string): Promise<AccountOperation | null> {
  const r = await currentDb().query<AccountOperation>(
    `SELECT * FROM identity_domain_accountoperation WHERE employee_id = $1 ORDER BY ${LATEST_OPERATION_ORDER} LIMIT 1`, [employee_uuid])
  return r.rows[0] ?? null
}

async function userRow(id: number | null) {
  const r = await currentDb().query<{ id: number; username: string; is_active: boolean; password: string }>('SELECT * FROM auth_user WHERE id = $1', [id])
  if (!r.rows[0]) throw new Error('User matching query does not exist.')
  return r.rows[0]
}

/**
 * operate(*, actor, employee, action, username='', expected_operation=None, operation_id=None)
 * -> [employee, temporary password or null]. action: provision | lock | unlock | reset.
 */
export const operate = conflict_response(async function operate(o: {
  actor: Actor; employee: Employee; action: string; username?: string; expected_operation?: string | null; operation_id?: string | null
}): Promise<[Employee, string | null]> {
  const { actor, employee, action } = o
  let username = o.username ?? ''
  if (action === 'reset') {
    const { can_reset_password } = await import('../people_domain/account_services.js' as string)
    if (!(await can_reset_password(actor, employee))) throw permissionDenied('Không có quyền reset tài khoản này.')
  }
  let error: ApiError | null = null
  let password: string | null = null
  // Commit a fail-closed gate BEFORE network I/O, so IdP/transaction failure cannot retain access.
  const first = await atomic(async (): Promise<{ replay: Employee } | { op: AccountOperation }> => {
    const db = currentDb()
    const target = await lockEmployee(employee.uuid)
    if (o.operation_id) {
      const previous = (await db.query<AccountOperation>('SELECT * FROM identity_domain_accountoperation WHERE id = $1', [o.operation_id])).rows[0]
      if (previous) {
        if (previous.employee_id !== target.uuid || previous.action !== action || previous.actor_id !== actorPk(actor)) {
          throw validationError('Mã xử lý đã được dùng cho thao tác khác.')
        }
        if (previous.status === 'succeeded') return { replay: target } // Temporary passwords are never replayed.
        throw new IdentityUnavailable('Thao tác đã được ghi nhận; tải lại trạng thái và dùng Thử lại đồng bộ.')
      }
    }
    if (o.expected_operation) {
      const current = await latest_operation(target.uuid)
      if (!current || String(current.id) !== String(o.expected_operation) || !['pending', 'retry_required'].includes(current.status)) {
        throw validationError('Trạng thái đã thay đổi. Tải lại hồ sơ trước khi thử lại.')
      }
    }
    if (actor && actor.isAuthenticated && actor.id === target.identity_user_id && (action === 'lock' || action === 'reset')) {
      throw permissionDenied('Không thực hiện thao tác quản trị này với tài khoản của mình.')
    }
    if (['provision', 'unlock', 'reset'].includes(action) && !ACTIVE.has(target.employment_status)) {
      throw validationError('Trạng thái nhân sự không cho phép thao tác tài khoản.')
    }
    let link: IdentityLink | undefined
    const at = () => now().toISOString()
    if (action === 'provision') {
      if (target.identity_user_id) {
        link = (await db.query<IdentityLink>('SELECT * FROM identity_domain_identitylink WHERE user_id = $1 ORDER BY id LIMIT 1', [target.identity_user_id])).rows[0]
        if (!link || link.sync_state === 'ready') throw validationError('Nhân sự đã có tài khoản.')
        username = (await userRow(target.identity_user_id)).username
      } else {
        username = username.trim()
        if (!username || (await db.query('SELECT 1 FROM auth_user WHERE UPPER(username::text) = UPPER($1) LIMIT 1', [username])).rows.length) {
          throw validationError('Tên tài khoản trống hoặc đã tồn tại.')
        }
        // create_user(username=username, password=None, is_active=False)
        const user = (await db.query<{ id: number }>(
          `INSERT INTO auth_user (password, last_login, is_superuser, username, first_name, last_name, email, is_staff, is_active, date_joined)
           VALUES ($1, NULL, false, $2, '', '', '', false, false, $3) RETURNING id`, [unusablePassword(), username.normalize('NFKC'), at()])).rows[0]
        const group = (await db.query<{ id: number }>("SELECT id FROM auth_group WHERE name = 'People Staff'")).rows[0]
        if (!group) throw new Error('Group matching query does not exist.')
        await db.query('INSERT INTO auth_user_groups (user_id, group_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [user.id, group.id])
        await db.query('UPDATE people_domain_employee SET identity_user_id = $1, updated_at = $2 WHERE uuid = $3', [user.id, at(), target.uuid])
        target.identity_user_id = user.id
        await (await import('../people_domain/roles.js')).sync_role_groups(target) // ADR-0161
        link = (await db.query<IdentityLink>(
          `INSERT INTO identity_domain_identitylink (issuer, subject, sync_state, desired_active, user_id)
           VALUES ($1, $2, 'pending', true, $3) RETURNING *`, [settings().OIDC_ISSUER, 'pending:' + target.uuid, user.id])).rows[0]
      }
    } else {
      link = (await db.query<IdentityLink>('SELECT * FROM identity_domain_identitylink WHERE user_id = $1 ORDER BY id LIMIT 1', [target.identity_user_id])).rows[0]
      if (!link) throw validationError('Chưa có liên kết Identity cho tài khoản.')
    }
    await userRow(target.identity_user_id)
    await db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [target.identity_user_id])
    await revoke_user(target.identity_user_id)
    await db.query("UPDATE identity_domain_identitylink SET desired_active = $1, sync_state = 'pending' WHERE id = $2", [action !== 'lock', link.id])
    const version = target.version + 1
    await db.query('UPDATE people_domain_employee SET version = $1, updated_at = $2 WHERE uuid = $3', [version, at(), target.uuid])
    const created = at()
    const op = (await db.query<AccountOperation>(
      `INSERT INTO identity_domain_accountoperation (id, action, status, error, created_at, updated_at, actor_id, employee_id, sequence)
       VALUES ($1, $2, 'pending', '', $3, $3, $4, $5, $6) RETURNING *`,
      [o.operation_id ? String(o.operation_id) : randomUUID(), action, created, actorPk(actor), target.uuid, version])).rows[0]
    await audit({ actor: actor ?? null, action: 'identity.account.requested', target, changes: { operation: String(op.id), action } })
    return { op }
  })
  if ('replay' in first) return [first.replay, null]
  const op = first.op
  // Serialize competing operations across the remote call; stale operations never overwrite newer intent.
  await atomic(async () => {
    const db = currentDb()
    const target = await lockEmployee(employee.uuid)
    const link = (await db.query<IdentityLink>('SELECT * FROM identity_domain_identitylink WHERE user_id = $1 FOR UPDATE', [target.identity_user_id])).rows[0]
    if (!link) throw new Error('IdentityLink matching query does not exist.')
    const latest = await latest_operation(target.uuid)
    if (!latest || latest.id !== op.id) throw new SupersededOperation(op.id)
    let status = op.status, opError = op.error
    try {
      if (action === 'provision') {
        let users = await admin('/users?' + urlencode({ username, exact: 'true' }))
        if (isEmpty(users)) {
          await admin('/users', { username, enabled: false, firstName: target.display_name || target.employee_code, attributes: { mrerp_employee_uuid: [target.uuid] } }, 'POST')
          users = await admin('/users?' + urlencode({ username, exact: 'true' }))
        }
        const owner = Array.isArray(users) && users.length === 1 ? (users[0]?.attributes ?? {}).mrerp_employee_uuid : undefined
        if (!Array.isArray(users) || users.length !== 1 || !(Array.isArray(owner) && owner.length === 1 && owner[0] === target.uuid)) {
          throw validationError('Username đã thuộc danh tính khác; không tự liên kết.')
        }
        link.subject = users[0].id
        await db.query('UPDATE identity_domain_identitylink SET subject = $1 WHERE id = $2', [link.subject, link.id])
      }
      const path = user_path(link.subject)
      if (action === 'provision' || action === 'reset') {
        const adapter = await import('../people_domain/identity_adapter.js' as string)
        password = action === 'reset' ? await adapter.reset_password_value() : await adapter.temporary_password() // ADR-0099
        // ADR-0089: the password is not temporary; nobody is forced to change it at first login.
        await admin(path + '/reset-password', { type: 'password', value: password, temporary: false }, 'PUT')
        await db.query(
          `INSERT INTO people_domain_employeeaccountstate (must_change_password, revoked_group_names, previous_active_status, updated_at, employee_id)
           VALUES (false, '[]', NULL, $1, $2)
           ON CONFLICT (employee_id) DO UPDATE SET must_change_password = false, updated_at = EXCLUDED.updated_at`, [now().toISOString(), target.uuid])
      }
      await admin(path, { enabled: link.desired_active }, 'PUT')
      await admin(path + '/logout', null, 'POST')
      link.sync_state = 'ready'
      await db.query('UPDATE auth_user SET is_active = $1, password = $2 WHERE id = $3', [link.desired_active, unusablePassword(), target.identity_user_id])
      status = 'succeeded'
    } catch (exc) {
      if (!(exc instanceof ApiError)) throw exc
      password = null
      link.sync_state = 'retry_required'
      status = 'retry_required'
      opError = 'identity_sync_failed'
      error = exc
    }
    await db.query('UPDATE identity_domain_identitylink SET sync_state = $1 WHERE id = $2', [link.sync_state, link.id])
    await db.query('UPDATE identity_domain_accountoperation SET status = $1, error = $2, updated_at = $3 WHERE id = $4', [status, opError, now().toISOString(), op.id])
    await audit({ actor: actor ?? null, action: 'identity.account.result', target, changes: { operation: String(op.id), action, status } })
  })
  if (error) throw new IdentityUnavailable('Tài khoản đang bị chặn; đồng bộ đăng nhập chưa hoàn tất. Tải lại hồ sơ và thử lại.')
  const target = (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [employee.uuid])).rows[0]
  return [target, password]
})

/** Python truthiness of the admin API result (empty list/dict/None are falsy). */
function isEmpty(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === '' || v === 0) return true
  if (Array.isArray(v)) return v.length === 0
  if (typeof v === 'object') return Object.keys(v as object).length === 0
  return false
}

/** retry(*, actor, employee): repeat the pending/failed operation of the employee. */
export async function retry(o: { actor: AuthUser; employee: Employee }): Promise<[Employee, string | null]> {
  if (!o.actor.hasPerm(MANAGE_ACCOUNT)) throw permissionDenied('Chỉ người quản lý tài khoản được thử lại đồng bộ.')
  const op = await latest_operation(o.employee.uuid)
  if (!op || !['pending', 'retry_required'].includes(op.status)) throw validationError('Không có đồng bộ cần thử lại.')
  const username = (await userRow(o.employee.identity_user_id)).username
  return operate({ actor: o.actor, employee: o.employee, action: op.action, username, expected_operation: op.id })
}
