// ADR-0161: roles of the permission matrix. Each role (rank, job title, extra) owns one auth_group; a person's account
// holds the groups of the roles matching their profile plus their extra roles. Until adopt_role_matrix --commit seeds the
// roles, the table is empty and nothing here changes anyone's groups.
import { currentDb, permissionDenied } from '@mrerp/core'
import { ASSIGN_SENSITIVE_ROLE, CEO_GROUP, HANDLE_FEEDBACK, HR_GROUP, LEADER_GROUP, MANAGE_ACCESS, STAFF_GROUP, VIEW_ADMIN_PANEL } from './capabilities.js'
import {
  ACCOUNTANT, ADS_FACEBOOK, ADS_GOOGLE, ADS_SHOPEE, ADS_TIKTOK, HR, OPERATIONS, PURCHASING, SALE, TECH, TEST,
  titles_of,
} from './job_titles.js'
import type { Employee, UserLike } from './models.js'
import { catalogByCode } from './permission_catalog.js'

export interface Role { key: string; label: string; kind: 'rank' | 'title' | 'extra'; match_value: string | null; group_id: number; position: number; version: number }

export const OLD_GROUPS = [STAFF_GROUP, LEADER_GROUP, HR_GROUP, CEO_GROUP]
export const ROLE_GROUP_PREFIX = 'Role · '

/** Starting roles. `from` copies the rights of old groups (minus `minus`); `codes` lists rights directly. */
const SEED: { key: string; label: string; kind: Role['kind']; match_value: string | null; from?: string[]; minus?: string[]; codes?: string[] }[] = [
  { key: 'rank:staff', label: 'Nhân viên', kind: 'rank', match_value: 'staff', from: [STAFF_GROUP] },
  { key: 'rank:captain', label: 'Đội trưởng', kind: 'rank', match_value: 'captain', from: [STAFF_GROUP] },
  { key: 'rank:leader', label: 'Leader', kind: 'rank', match_value: 'leader', from: [LEADER_GROUP] },
  { key: 'rank:ceo', label: 'CEO', kind: 'rank', match_value: 'ceo', from: [CEO_GROUP] },
  { key: `title:${HR}`, label: HR, kind: 'title', match_value: HR, from: [HR_GROUP], minus: [STAFF_GROUP] },
  ...[ACCOUNTANT, PURCHASING, OPERATIONS, SALE, ADS_FACEBOOK, ADS_GOOGLE, ADS_TIKTOK, ADS_SHOPEE, TEST]
    .map(title => ({ key: `title:${title}`, label: title, kind: 'title' as const, match_value: title })),
  { key: 'title:Tech', label: TECH, kind: 'title', match_value: TECH, codes: [HANDLE_FEEDBACK] },
  { key: 'extra:admin', label: 'Quản trị hệ thống', kind: 'extra', match_value: null, codes: [VIEW_ADMIN_PANEL, MANAGE_ACCESS, ASSIGN_SENSITIVE_ROLE] },
]

const db = () => currentDb()

export async function roles_adopted(): Promise<boolean> {
  return (await db().query('SELECT 1 FROM people_domain_role LIMIT 1')).rows.length > 0
}

export async function all_roles(): Promise<Role[]> {
  return (await db().query<Role>('SELECT * FROM people_domain_role ORDER BY position, key')).rows
}

const groupPermissionIds = async (names: string[]): Promise<Set<number>> => new Set((await db().query<{ id: number }>(
  'SELECT gp.permission_id AS id FROM auth_group_permissions gp JOIN auth_group g ON g.id = gp.group_id WHERE g.name = ANY($1::text[])',
  [names])).rows.map(r => r.id))

const permissionIdsByCode = async (codes: string[]): Promise<number[]> => (await db().query<{ id: number }>(
  `SELECT p.id FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id
   WHERE ct.app_label || '.' || p.codename = ANY($1::text[])`, [codes])).rows.map(r => r.id)

/** Creates the starting roles and their groups. Roles that already exist are left as they are (their cells may have been edited). */
export async function seed_roles(): Promise<{ created: string[] }> {
  const created: string[] = []
  for (const [position, s] of SEED.entries()) {
    if ((await db().query('SELECT 1 FROM people_domain_role WHERE key = $1', [s.key])).rows.length) continue
    const name = ROLE_GROUP_PREFIX + s.label
    const group = (await db().query<{ id: number }>('SELECT id FROM auth_group WHERE name = $1', [name])).rows[0]
      ?? (await db().query<{ id: number }>('INSERT INTO auth_group (name) VALUES ($1) RETURNING id', [name])).rows[0]
    let ids: number[] = []
    if (s.from) {
      const keep = await groupPermissionIds(s.from)
      const drop = await groupPermissionIds(s.minus ?? [])
      ids = [...keep].filter(id => !drop.has(id))
    }
    if (s.codes) ids = [...ids, ...(await permissionIdsByCode(s.codes))]
    for (const pid of ids) {
      await db().query(
        `INSERT INTO auth_group_permissions (group_id, permission_id) SELECT $1, $2
         WHERE NOT EXISTS (SELECT 1 FROM auth_group_permissions WHERE group_id = $1 AND permission_id = $2)`, [group.id, pid])
    }
    await db().query('INSERT INTO people_domain_role (key, label, kind, match_value, group_id, position) VALUES ($1, $2, $3, $4, $5, $6)',
      [s.key, s.label, s.kind, s.match_value, group.id, position])
    created.push(s.key)
  }
  return { created }
}

/** ADR-0168: both titles of an Ads + Test person give their rights. */
type RoleHolder = Pick<Employee, 'uuid' | 'rank' | 'job_title'> & { second_job_title?: string }

/** Role keys of a person: rank role, job-title roles (when they exist), then extra roles in matrix order. */
export async function roles_of(employee: RoleHolder): Promise<string[]> {
  const r = await db().query<{ key: string }>(
    `SELECT key FROM people_domain_role
     WHERE (kind = 'rank' AND match_value = $1) OR (kind = 'title' AND match_value = ANY($2::text[]))
        OR key IN (SELECT role_key FROM people_domain_roleassignment WHERE employee_id = $3)
     ORDER BY CASE kind WHEN 'rank' THEN 0 WHEN 'title' THEN 1 ELSE 2 END, position, key`,
    [employee.rank, titles_of(employee), employee.uuid])
  return r.rows.map(x => x.key)
}

/** Union of the rights ("app_label.codename") of these roles. */
export async function permissions_of_roles(keys: string[]): Promise<Set<string>> {
  const r = await db().query<{ code: string }>(
    `SELECT DISTINCT ct.app_label || '.' || p.codename AS code FROM people_domain_role ro
     JOIN auth_group_permissions gp ON gp.group_id = ro.group_id JOIN auth_permission p ON p.id = gp.permission_id
     JOIN django_content_type ct ON ct.id = p.content_type_id WHERE ro.key = ANY($1::text[])`, [keys])
  return new Set(r.rows.map(x => x.code))
}

/** Sets the account's role groups from the profile; drops the old People groups. Other groups (debug personas) stay. */
export async function sync_role_groups(employee: RoleHolder & Pick<Employee, 'identity_user_id'> & { employment_status?: string }): Promise<void> {
  if (!employee.identity_user_id || !(await roles_adopted())) return
  // Review 17/12/2026: someone who is not working holds no role group (terminate removes groups; nothing adds them back).
  const working = !employee.employment_status || ['probation', 'official'].includes(employee.employment_status)
  const keys = working ? await roles_of(employee) : []
  const want = (await db().query<{ group_id: number }>('SELECT group_id FROM people_domain_role WHERE key = ANY($1::text[])', [keys])).rows.map(r => r.group_id)
  await db().query(
    `DELETE FROM auth_user_groups ug WHERE ug.user_id = $1 AND NOT (ug.group_id = ANY($2::int[]))
       AND (ug.group_id IN (SELECT group_id FROM people_domain_role) OR ug.group_id IN (SELECT id FROM auth_group WHERE name = ANY($3::text[])))`,
    [employee.identity_user_id, want, OLD_GROUPS])
  for (const gid of want) {
    await db().query(
      `INSERT INTO auth_user_groups (user_id, group_id) SELECT $1, $2
       WHERE NOT EXISTS (SELECT 1 FROM auth_user_groups WHERE user_id = $1 AND group_id = $2)`, [employee.identity_user_id, gid])
  }
}

/**
 * SQL condition: the auth_user id in `userCol` holds `code` ("app_label.codename") through a group or a direct grant.
 * Superusers do not count, so the Admin login is never listed as an HCNS person (same as the old group-name check).
 */
export function explicit_permission_sql(userCol: string, code: string, includeGrants = true): string {
  const grantSql = includeGrants
    ? `OR EXISTS (SELECT 1 FROM people_domain_permissiongrant xpg JOIN people_domain_employee xpe ON xpe.uuid = xpg.employee_id
             WHERE xpe.identity_user_id = ${userCol} AND xpe.employment_status IN ('probation', 'official')
               AND xpg.revoked_at IS NULL AND (xpg.expires_at IS NULL OR xpg.expires_at > now()) AND xpg.code = ${code})`
    : ''
  return `(EXISTS (SELECT 1 FROM auth_user_groups xg JOIN auth_group_permissions xgp ON xgp.group_id = xg.group_id
             JOIN auth_permission xp ON xp.id = xgp.permission_id JOIN django_content_type xct ON xct.id = xp.content_type_id
             WHERE xg.user_id = ${userCol} AND xct.app_label || '.' || xp.codename = ${code})
        OR EXISTS (SELECT 1 FROM auth_user_user_permissions xu JOIN auth_permission xp ON xp.id = xu.permission_id
             JOIN django_content_type xct ON xct.id = xp.content_type_id
             WHERE xu.user_id = ${userCol} AND xct.app_label || '.' || xp.codename = ${code})
        ${grantSql})`
}

export const MSG_SELF_GRANT = 'Không được tự cấp quyền cho chính mình.'
export const MSG_NEEDS_ASSIGN = 'Cần CEO, Quản trị hoặc HR.'
const hasPerm = (user: UserLike, perm: string) => !!user && typeof (user as any).hasPerm === 'function' && (user as any).hasPerm(perm)
export const actor_employee_uuid = async (actor: UserLike): Promise<string | null> => {
  const id = (actor as any)?.id
  if (!id) return null
  return (await db().query<{ uuid: string }>('SELECT uuid FROM people_domain_employee WHERE identity_user_id = $1', [id])).rows[0]?.uuid ?? null
}

/**
 * ADR-0161 (user 16/12/2026: "CEO, Quản trị và HR"): a change that gives a person the rights of more roles (rank, job title,
 * extra role) must not add rights to the actor themself, and may add a sensitive right only if the actor holds
 * assign_sensitive_role. `before` is the person as they are (null = a new person with no roles yet).
 */
export async function assert_may_give_roles(actor: UserLike, before: RoleHolder | null, after: RoleHolder): Promise<void> {
  if (!(await roles_adopted())) return
  const had = before ? await permissions_of_roles(await roles_of(before)) : new Set<string>()
  const added = [...await permissions_of_roles(await roles_of(after))].filter(c => !had.has(c))
  await assert_may_add_rights(actor, added, after.uuid)
}

/** Same rule for a list of rights being added to people (`target_uuid` = the one person, or null for a whole column). */
export async function assert_may_add_rights(actor: UserLike, added: string[], target_uuid: string | null, actorHoldsColumn = false): Promise<void> {
  if (!added.length) return
  if (!(actor as any)?.is_superuser) {
    const own = await actor_employee_uuid(actor)
    if (actorHoldsColumn || (own && target_uuid && own === target_uuid)) throw permissionDenied(MSG_SELF_GRANT)
  }
  if (added.some(c => catalogByCode(c)?.sensitive) && !hasPerm(actor, ASSIGN_SENSITIVE_ROLE)) throw permissionDenied(MSG_NEEDS_ASSIGN)
}
