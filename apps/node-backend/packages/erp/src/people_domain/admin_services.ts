// Port of people_domain/admin_services.py
import { atomic, currentDb, loadPermissions, now, permissionDenied, type User, validationError } from '@mrerp/core'
import { MANAGE_ACCESS, VIEW_AUDIT } from './capabilities.js'
import { type Employee, type UserLike, require_employee_profile } from './models.js'
import { audit } from './services.js'

export const BUNDLE_GROUPS: Record<string, string> = {
  staff: 'People Staff',
  leader: 'People Leader',
  hr: 'People HR',
  ceo: 'People CEO',
}

export interface AccessRow {
  employee_uuid: string
  employee_code: string
  display_name: string
  team_name: string | null
  username: string | null
  account_active: boolean
  groups: string[]
  capabilities: string[]
}

/** Python sorted() of str: code point order. */
const pySort = (xs: string[]) => xs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))

export async function access_projection(): Promise<AccessRow[]> {
  const { display_username } = await import('./handover_services.js')
  const db = currentDb()
  const employees = (await db.query<Employee & { team_name: string | null }>(
    `SELECT e.*, t.name AS team_name FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id ORDER BY e.employee_code`)).rows
  const rows: AccessRow[] = []
  for (const employee of employees) {
    const user = employee.identity_user_id
      ? (await db.query<User>('SELECT * FROM auth_user WHERE id = $1', [employee.identity_user_id])).rows[0] ?? null
      : null
    // user.groups.values_list("name") follows the M2M table order (no Group ordering).
    const groups = user
      ? (await db.query<{ name: string }>('SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1 ORDER BY ug.id', [user.id])).rows.map(r => r.name)
      : []
    rows.push({
      employee_uuid: employee.uuid,
      employee_code: employee.employee_code,
      display_name: employee.display_name || employee.employee_code,
      team_name: employee.team_id ? employee.team_name : null,
      username: await display_username(employee),
      account_active: !!(user && user.is_active),
      groups,
      capabilities: user ? pySort([...(await loadPermissions(db, user))]) : [],
    })
  }
  return rows
}

const hasPerm = (user: UserLike, perm: string) => !!user && typeof user === 'object' && typeof (user as any).hasPerm === 'function' && (user as any).hasPerm(perm)

export async function set_access_bundle(o: { actor: UserLike; employee: Employee; bundle: string }): Promise<void> {
  const { actor, bundle } = o
  if (!hasPerm(actor, MANAGE_ACCESS)) throw permissionDenied('Bạn không có capability quản lý access bundle.')
  if (o.employee.uuid === (await require_employee_profile(actor)).uuid) throw permissionDenied('Không được tự thay đổi access bundle của chính mình.')
  if (!o.employee.identity_user_id) throw validationError({ account: 'Employee chưa có account.' })
  const group_name = BUNDLE_GROUPS[bundle]
  if (group_name === undefined) throw new Error(`KeyError: '${bundle}'`)
  const db = currentDb()
  const group = (await db.query<{ id: number }>('SELECT id FROM auth_group WHERE name = $1', [group_name])).rows[0]
  if (!group) throw new Error('Group matching query does not exist.')
  await atomic(async () => {
    const db = currentDb()
    const employee = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [o.employee.uuid])).rows[0]
    const { reject_retired } = await import('./handover_services.js')
    await reject_retired(employee)
    const userId = employee.identity_user_id!
    const before = (await db.query<{ name: string }>(
      'SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1 ORDER BY ug.id', [userId])).rows.map(r => r.name)
    // user.groups.set([group]): drop the others, keep the row if already there.
    await db.query('DELETE FROM auth_user_groups WHERE user_id = $1 AND group_id <> $2', [userId, group.id])
    await db.query(
      `INSERT INTO auth_user_groups (user_id, group_id) SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM auth_user_groups WHERE user_id = $1 AND group_id = $2)`,
      [userId, group.id])
    const changes: Record<string, unknown> = { from: before, to: [group_name] }
    // CEO's explicit Leader grant must permit the existing Leader-Team API.
    // Do not alter other ranks/bundles or create Team membership implicitly.
    const locked = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [employee.uuid])).rows[0]
    if (bundle === 'leader' && locked.rank === 'staff') {
      await db.query(`UPDATE people_domain_employee SET rank = 'leader', version = $1, updated_at = $2 WHERE uuid = $3`, [locked.version + 1, now(), locked.uuid])
      changes.rank = { from: 'staff', to: 'leader' }
    }
    await audit({ actor, action: 'people.access.bundle_changed', target: employee, changes })
  })
}

/** visible_audit_queryset(user) as an SQL condition on people_domain_auditevent aliased `a` (ordering -created_at). */
export interface AuditQuery { where: string; params: unknown[] }

export function visible_audit_queryset(user: UserLike): AuditQuery {
  if (!hasPerm(user, VIEW_AUDIT)) throw permissionDenied('Bạn không có capability xem audit People.')
  if (hasPerm(user, MANAGE_ACCESS)) return { where: `a.action LIKE 'people.%'`, params: [] }
  const allowed_prefixes = ['people.employee.', 'people.account.', 'people.employment.', 'people.membership.']
  return { where: `(${allowed_prefixes.map(p => `a.action LIKE '${p}%'`).join(' OR ')})`, params: [] }
}
