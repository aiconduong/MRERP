// ADR-0161: switch every account from the old People groups to matrix roles, once. Dry run by default (everything is done
// in a transaction and rolled back) and prints, by employee code only, who would gain or lose which right. --commit writes,
// keeping a snapshot of groups and direct grants; --drop-direct also removes direct grants of non-superusers;
// --rollback puts the snapshot back and removes the roles.
import { atomic, currentDb } from '@mrerp/core'
import { STAFF_GROUP } from '../../capabilities.js'
import { roles_adopted, seed_roles, sync_role_groups } from '../../roles.js'
import type { Employee } from '../../models.js'

export const help = 'Chuyển quyền sang ma trận vai trò (chạy thử mặc định; --commit ghi; --drop-direct; --rollback).'

export interface AdoptResult {
  same: number
  changed: { employee_code: string; added: string[]; removed: string[] }[]
  direct: { employee_code: string; codes: string[] }[]
}

class DryRun extends Error {}
const db = () => currentDb()
const CODE = `ct.app_label || '.' || p.codename`

async function rights_of(userId: number): Promise<Set<string>> {
  return new Set((await db().query<{ code: string }>(
    `SELECT ${CODE} AS code FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id
     WHERE p.id IN (SELECT permission_id FROM auth_user_user_permissions WHERE user_id = $1
                    UNION SELECT gp.permission_id FROM auth_group_permissions gp JOIN auth_user_groups ug ON ug.group_id = gp.group_id WHERE ug.user_id = $1)`,
    [userId])).rows.map(r => r.code))
}

const people_with_accounts = async () => (await db().query<Employee>(
  `SELECT e.* FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id WHERE NOT u.is_superuser ORDER BY e.employee_code`)).rows

async function take_snapshot(): Promise<void> {
  await db().query('DELETE FROM people_domain_rolematrixbackup')
  await db().query(
    `INSERT INTO people_domain_rolematrixbackup (user_id, groups, direct, taken_at)
     SELECT u.id,
       COALESCE((SELECT jsonb_agg(g.name ORDER BY g.name) FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = u.id), '[]'),
       COALESCE((SELECT jsonb_agg(${CODE} ORDER BY ${CODE}) FROM auth_user_user_permissions up JOIN auth_permission p ON p.id = up.permission_id
                 JOIN django_content_type ct ON ct.id = p.content_type_id WHERE up.user_id = u.id), '[]'),
       now()
     FROM auth_user u`)
}

async function restore_snapshot(): Promise<number> {
  const rows = (await db().query<{ user_id: number; groups: string[]; direct: string[] }>('SELECT * FROM people_domain_rolematrixbackup')).rows
  if (!rows.length) throw new Error('Không có bản chụp để quay lui.')
  for (const r of rows) {
    await db().query('DELETE FROM auth_user_groups WHERE user_id = $1', [r.user_id])
    await db().query(
      'INSERT INTO auth_user_groups (user_id, group_id) SELECT $1, id FROM auth_group WHERE name = ANY($2::text[])', [r.user_id, r.groups])
    await db().query('DELETE FROM auth_user_user_permissions WHERE user_id = $1', [r.user_id])
    await db().query(
      `INSERT INTO auth_user_user_permissions (user_id, permission_id)
       SELECT $1, p.id FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id WHERE ${CODE} = ANY($2::text[])`,
      [r.user_id, r.direct])
  }
  const groups = (await db().query<{ group_id: number }>('SELECT group_id FROM people_domain_role')).rows.map(r => r.group_id)
  // Review 17/12/2026: accounts made after the switch have no snapshot; give them the old default group so they keep working.
  await db().query(
    `INSERT INTO auth_user_groups (user_id, group_id)
     SELECT DISTINCT ug.user_id, (SELECT id FROM auth_group WHERE name = $2) FROM auth_user_groups ug
     WHERE ug.group_id = ANY($1::int[]) AND ug.user_id NOT IN (SELECT user_id FROM people_domain_rolematrixbackup)
       AND EXISTS (SELECT 1 FROM auth_group WHERE name = $2)
       AND NOT EXISTS (SELECT 1 FROM auth_user_groups x WHERE x.user_id = ug.user_id AND x.group_id = (SELECT id FROM auth_group WHERE name = $2))`,
    [groups, STAFF_GROUP])
  await db().query('DELETE FROM people_domain_roleassignment')
  await db().query('DELETE FROM people_domain_role')
  await db().query('DELETE FROM auth_group_permissions WHERE group_id = ANY($1::int[])', [groups])
  await db().query('DELETE FROM auth_user_groups WHERE group_id = ANY($1::int[])', [groups])
  await db().query('DELETE FROM auth_group WHERE id = ANY($1::int[])', [groups])
  await db().query('DELETE FROM people_domain_rolematrixbackup')
  return rows.length
}

export async function handle(options: { commit?: boolean; rollback?: boolean; drop_direct?: boolean; actor_user_id: number; stdout?: { write(s: string): unknown } }): Promise<AdoptResult> {
  const out = options.stdout ?? process.stdout
  if (options.rollback) {
    const n = await atomic(restore_snapshot)
    out.write(`Đã quay lui: ${n} tài khoản về nhóm và quyền cấp riêng như trước; đã xóa vai trò.\n`)
    return { same: 0, changed: [], direct: [] }
  }
  let result: AdoptResult = { same: 0, changed: [], direct: [] }
  try {
    await atomic(async () => {
      if (await roles_adopted()) throw new Error('Đã chuyển sang ma trận; dùng --rollback trước nếu muốn chạy lại.')
      const people = await people_with_accounts()
      const before = new Map<string, Set<string>>()
      for (const e of people) before.set(e.uuid, await rights_of(e.identity_user_id!))
      await take_snapshot()
      await seed_roles()
      for (const e of people) await sync_role_groups(e)
      const directRows = (await db().query<{ employee_code: string; code: string }>(
        `SELECT e.employee_code, ${CODE} AS code FROM auth_user_user_permissions up JOIN auth_user u ON u.id = up.user_id
         JOIN people_domain_employee e ON e.identity_user_id = u.id JOIN auth_permission p ON p.id = up.permission_id
         JOIN django_content_type ct ON ct.id = p.content_type_id WHERE NOT u.is_superuser ORDER BY 1, 2`)).rows
      const direct = new Map<string, string[]>()
      for (const r of directRows) direct.set(r.employee_code, [...(direct.get(r.employee_code) ?? []), r.code])
      result.direct = [...direct].map(([employee_code, codes]) => ({ employee_code, codes }))
      if (options.drop_direct) {
        await db().query('DELETE FROM auth_user_user_permissions WHERE user_id IN (SELECT id FROM auth_user WHERE NOT is_superuser)')
      }
      for (const e of people) {
        const was = before.get(e.uuid)!
        const now = await rights_of(e.identity_user_id!)
        const added = [...now].filter(c => !was.has(c)).sort()
        const removed = [...was].filter(c => !now.has(c)).sort()
        if (added.length || removed.length) result.changed.push({ employee_code: e.employee_code, added, removed })
        else result.same += 1
      }
      if (!options.commit) throw new DryRun()
    })
  } catch (exc) {
    if (!(exc instanceof DryRun)) throw exc
  }
  out.write(`${options.commit ? 'Đã chuyển' : 'Chạy thử'}: ${result.same} người giữ nguyên quyền, ${result.changed.length} người đổi.\n`)
  for (const c of result.changed) out.write(`  ${c.employee_code}: thêm [${c.added.join(', ')}] bớt [${c.removed.join(', ')}]\n`)
  for (const d of result.direct) out.write(`  Quyền cấp riêng ${d.employee_code}: ${d.codes.join(', ')}${options.drop_direct ? ' (đã xóa)' : ''}\n`)
  return result
}
