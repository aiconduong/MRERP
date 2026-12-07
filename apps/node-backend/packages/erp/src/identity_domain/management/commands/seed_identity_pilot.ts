// Port of identity_domain/management/commands/seed_identity_pilot.py: synthetic OIDC pilot accounts only (local,
// isolated database "mrerp_identity_pilot"); never resets existing credentials.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { currentDb, now } from '@mrerp/core'
import type { Employee } from '../../../platform/identity.js'
import { settings } from '../../../config/settings.js'
import { operate } from '../../accounts.js'

export const help = 'Initialize synthetic OIDC pilot accounts only; never reset existing credentials.'

export class CommandError extends Error {}

const CEO_GROUP = 'People CEO', HR_GROUP = 'People HR', LEADER_GROUP = 'People Leader', STAFF_GROUP = 'People Staff'
const CREDENTIALS_PATH = '/run/pilot/credentials.json'

async function groupId(name: string): Promise<number> {
  const db = currentDb()
  const found = (await db.query<{ id: number }>('SELECT id FROM auth_group WHERE name = $1', [name])).rows[0]
  if (found) return found.id
  return (await db.query<{ id: number }>('INSERT INTO auth_group (name) VALUES ($1) RETURNING id', [name])).rows[0].id
}

async function teamGetOrCreate(code: string, name: string): Promise<string> {
  const db = currentDb()
  const found = (await db.query<{ uuid: string }>('SELECT uuid FROM people_domain_team WHERE code = $1', [code])).rows[0]
  if (found) return found.uuid
  const uuid = randomUUID(), at = now().toISOString()
  await db.query(`INSERT INTO people_domain_team (created_at, updated_at, uuid, code, name, is_active, department_id, ads_unit_split)
    VALUES ($1, $1, $2, $3, $4, true, NULL, false)`, [at, uuid, code, name])
  return uuid
}

async function employeeGetOrCreate(code: string, d: { display_name: string; team_id: string | null; rank?: string; employment_status: string }): Promise<Employee> {
  const db = currentDb()
  const found = (await db.query<Employee>('SELECT * FROM people_domain_employee WHERE employee_code = $1', [code])).rows[0]
  if (found) return found
  const at = now().toISOString()
  return (await db.query<Employee>(`INSERT INTO people_domain_employee (created_at, updated_at, uuid, employee_code, display_name, national_id,
      date_of_birth, address, job_title, rank, employment_status, version, department_id, identity_user_id, team_id, joined_on, market, ads_code)
    VALUES ($1, $1, $2, $3, $4, NULL, NULL, '', '', $5, $6, 1, NULL, NULL, $7, NULL, '', '') RETURNING *`,
  [at, randomUUID(), code, d.display_name, d.rank ?? 'staff', d.employment_status, d.team_id])).rows[0]
}

export async function handle(_options: Record<string, unknown> = {}): Promise<string> {
  const s = settings()
  if (s.IDENTITY_MODE !== 'oidc' || !['development', 'test'].includes(s.APP_ENV) || s.DATABASES.default.NAME !== 'mrerp_identity_pilot') {
    throw new CommandError('Refusing to seed outside isolated Identity pilot database.')
  }
  const db = currentDb()
  const { GROUP_PERMISSIONS } = await import('../../../people_domain/management/commands/seed_demo.js' as string) as { GROUP_PERMISSIONS: Record<string, string[]> }
  mkdirSync(dirname(CREDENTIALS_PATH), { recursive: true })
  const credentials: Record<string, string | null> = existsSync(CREDENTIALS_PATH) ? JSON.parse(readFileSync(CREDENTIALS_PATH, 'utf8')) : {}
  for (const [name, codes] of Object.entries(GROUP_PERMISSIONS)) {
    const gid = await groupId(name)
    await db.query('DELETE FROM auth_group_permissions WHERE group_id = $1', [gid])
    await db.query('INSERT INTO auth_group_permissions (group_id, permission_id) SELECT $1, id FROM auth_permission WHERE codename = ANY($2)', [gid, codes])
  }
  const alpha = await teamGetOrCreate('PILOT-A', 'Pilot Alpha')
  const beta = await teamGetOrCreate('PILOT-B', 'Pilot Beta')
  const specs: [string, string, string, string | null, string][] = [
    ['ceo.pilot', 'Nguyễn Hoàng Minh', CEO_GROUP, null, 'ceo'], ['hr.pilot', 'Trần Thu Trang', HR_GROUP, null, 'staff'],
    ['leader.pilot', 'Lê Quốc Huy', LEADER_GROUP, alpha, 'leader'], ['staff.pilot', 'Nguyễn Minh Anh', STAFF_GROUP, alpha, 'staff'],
    ['other.pilot', 'Phạm Ngọc Mai', STAFF_GROUP, beta, 'staff'], ['locked.pilot', 'Hoàng Đức Long', STAFF_GROUP, alpha, 'staff'],
    ['ended.pilot', 'Trần Hải Yến', STAFF_GROUP, beta, 'staff'],
  ]
  ;['Đỗ Thanh Tùng', 'Nguyễn Bảo Ngọc', 'Lê Thảo Vy', 'Trần Quang Khải'].forEach((name, i) => specs.push([`test${String(i + 1).padStart(2, '0')}.pilot`, name, STAFF_GROUP, alpha, 'staff']))
  for (const [i, [username, name, group, team, rank]] of specs.entries()) {
    let employee = await employeeGetOrCreate(`PILOT-${String(i + 1).padStart(3, '0')}`, { display_name: name, team_id: team, rank, employment_status: 'official' })
    const syncState = employee.identity_user_id
      ? (await db.query<{ sync_state: string }>('SELECT sync_state FROM identity_domain_identitylink WHERE user_id = $1', [employee.identity_user_id])).rows[0]?.sync_state
      : undefined
    if (employee.identity_user_id && syncState === undefined) throw new Error('User has no identitylink.')
    if (!employee.identity_user_id || syncState !== 'ready') {
      let password: string | null
      ;[employee, password] = await operate({ actor: null, employee, action: 'provision', username })
      await db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [employee.identity_user_id])
      await db.query('INSERT INTO auth_user_groups (user_id, group_id) VALUES ($1, $2)', [employee.identity_user_id, await groupId(group)])
      credentials[username] = password
      writeFileSync(CREDENTIALS_PATH, JSON.stringify(credentials, null, 2))
      if (username === 'locked.pilot' || username === 'ended.pilot') {
        await operate({ actor: null, employee, action: 'lock' })
        if (username === 'ended.pilot') {
          await db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [employee.uuid])
        }
      }
    }
    if (rank === 'leader' && !(await db.query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2', [alpha, employee.uuid])).rows.length) {
      const at = now().toISOString()
      await db.query('INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id) VALUES ($1, $1, $2, $3, $4)', [at, randomUUID(), employee.uuid, alpha])
    }
    if (rank === 'ceo' && !(await db.query('SELECT 1 FROM people_domain_crmaccessgrant WHERE employee_id = $1', [employee.uuid])).rows.length) {
      const at = now().toISOString()
      await db.query("INSERT INTO people_domain_crmaccessgrant (created_at, updated_at, role, version, employee_id) VALUES ($1, $1, 'ceo', 1, $2)", [at, employee.uuid])
    }
  }
  await employeeGetOrCreate('PILOT-NOACCOUNT', { display_name: 'Đỗ Quang Hưng', team_id: alpha, employment_status: 'probation' })
  await employeeGetOrCreate('PILOT-NOACCOUNT-02', { display_name: 'Nguyễn Hải Nam', team_id: beta, employment_status: 'probation' })
  const message = 'Pilot synthetic accounts ready. Existing passwords were not reset.'
  console.log(message)
  return message
}
