// Port of people_domain/management/commands/seed_demo.py: deterministic fake People/HR accounts and organization for
// local development (forbidden in production).
import { randomUUID } from 'node:crypto'
import { currentDb, makePassword, now } from '@mrerp/core'
import { settings } from '../../../config/settings.js'
import { CEO_GROUP, HR_GROUP, LEADER_GROUP, STAFF_GROUP } from '../../capabilities.js'
import { DEMO_ACCOUNT_NAMES, PROBATION_DEMO_NAME } from '../../demo_names.js'
import type { Employee } from '../../models.js'

export const help = 'Create deterministic fake People/HR accounts and organization for local development.'

export class CommandError extends Error {}

/** Test seam (unittest.mock.patch style): user.set_password hashing. */
export const _deps = { make_password: (raw: string) => makePassword(raw) }

export const GROUP_PERMISSIONS: Record<string, string[]> = {
  [HR_GROUP]: [
    'manage_gift_catalog',
    'view_team_attendance_board', 'view_company_attendance_board', 'publish_team_attendance_board',
    'import_attendance', 'view_own_actual_attendance',
    'view_company_reviews', 'reopen_reviews', 'view_own_reviews',
    'view_employee', 'add_employee', 'change_employee', 'view_hr_detail',
    'submit_leave_request', 'view_own_leave_request', 'view_company_attendance', 'adjust_company_attendance',
    'change_own_profile', 'change_own_password', 'provision_employee_account',
    'manage_employee_account', 'reset_employee_password', 'change_employment_status',
    'import_export_employee', 'view_people_audit',
    // ADR-0161: HCNS work (leave follower, attendance codes, clock notices) and moving people into sensitive roles.
    'hr_operations', 'assign_sensitive_role',
    // ADR-0084: HCNS edits every employee like CEO (status, Team).
    'promote_employee', 'promote_any_employee', 'manage_membership', 'view_company_directory',
    'view_post', 'add_post', 'add_comment', 'add_postreaction', 'share_post',
    'moderate_post', 'publish_official_post',
    'view_task', 'add_task', 'update_task_progress',
    'manage_own_preferences',
    'create_hiring_request', 'approve_hiring_request', 'view_scoped_recruitment',
    'view_company_recruitment', 'manage_candidates', 'convert_candidate',
    'view_documents', 'upload_documents', 'view_hr_confidential_documents', 'manage_all_documents',
    'view_rewards', 'recognize_scoped', 'recognize_company', 'grant_stars_scoped',
    'grant_stars_company', 'moderate_recognition',
  ],
  [LEADER_GROUP]: [
    'view_team_attendance_board',
    'view_team_actual_attendance', 'view_own_actual_attendance',
    'manage_team_reviews', 'view_own_reviews', 'manage_candidates',
    'view_employee',
    'view_company_directory',
    'promote_employee',
    'manage_organization',
    'manage_membership',
    'add_team',
    'change_team',
    'view_team',
    'submit_leave_request',
    'view_own_leave_request',
    'review_team_leave_request',
    'change_own_profile',
    'change_own_password',
    'reset_employee_password',
    'view_post', 'add_post', 'add_comment', 'add_postreaction', 'share_post',
    'view_task', 'add_task', 'update_task_progress', 'accept_task', 'view_team_tasks',
    'manage_goals', 'manage_recurrences',
    'manage_own_preferences',
    'create_hiring_request', 'view_scoped_recruitment',
    'view_documents', 'upload_documents',
    'view_rewards', 'recognize_scoped', 'grant_stars_scoped',
    'access_assetcontrol',
  ],
  [STAFF_GROUP]: [
    'view_team_attendance_board',
    'view_own_actual_attendance',
    'view_own_reviews',
    'view_employee', 'submit_leave_request', 'view_own_leave_request',
    'change_own_profile', 'change_own_password',
    'view_post', 'add_post', 'add_comment', 'add_postreaction', 'share_post',
    'view_task', 'add_task', 'update_task_progress',
    'manage_own_preferences', 'view_documents', 'view_rewards',
  ],
  [CEO_GROUP]: [
    'review_leader_leave_request',
    'view_team_attendance_board', 'view_company_attendance_board',
    'view_own_actual_attendance',
    'view_company_reviews', 'reopen_reviews', 'view_own_reviews',
    'view_employee',
    'view_company_directory',
    'view_hr_detail',
    'add_employee',
    'change_employee',
    'promote_employee',
    'promote_any_employee',
    'manage_organization',
    'manage_membership',
    'view_people_audit',
    'add_team',
    'change_team',
    'view_team',
    'submit_leave_request',
    'view_own_leave_request',
    'view_company_attendance',
    'adjust_company_attendance',
    'change_own_profile',
    'change_own_password',
    'provision_employee_account',
    'manage_employee_account',
    'reset_employee_password',
    'change_employment_status',
    'import_export_employee',
    'view_people_admin_panel',
    'manage_people_access',
    'assign_sensitive_role',
    'view_post', 'add_post', 'add_comment', 'add_postreaction', 'share_post',
    'moderate_post', 'publish_official_post',
    'view_task', 'add_task', 'update_task_progress', 'accept_task', 'view_team_tasks',
    'view_company_tasks', 'manage_goals', 'manage_company_goals', 'manage_recurrences',
    'manage_own_preferences',
    'create_hiring_request', 'approve_hiring_request', 'view_scoped_recruitment',
    'view_company_recruitment', 'manage_candidates', 'convert_candidate',
    'view_documents', 'view_company_documents', 'upload_documents', 'view_hr_confidential_documents', 'manage_all_documents',
    'view_rewards', 'recognize_scoped', 'recognize_company', 'grant_stars_scoped',
    'grant_stars_company', 'moderate_recognition',
    'access_assetcontrol',
    'manage_approval_settings',
  ],
}

const APP_LABELS = [
  'people_domain', 'leave_domain', 'feed_domain', 'task_domain',
  'performance_domain', 'preferences_domain', 'recruitment_domain', 'documents_domain', 'rewards_domain', 'approval_domain',
]

/** Group.objects.get_or_create(name=...) */
async function groupGetOrCreate(name: string): Promise<number> {
  const db = currentDb()
  const found = (await db.query<{ id: number }>('SELECT id FROM auth_group WHERE name = $1', [name])).rows[0]
  if (found) return found.id
  return (await db.query<{ id: number }>('INSERT INTO auth_group (name) VALUES ($1) RETURNING id', [name])).rows[0].id
}

/** Team.objects.update_or_create(code=..., defaults={name, department: None}) */
async function teamUpdateOrCreate(code: string, name: string): Promise<string> {
  const db = currentDb()
  const at = now()
  const found = (await db.query<{ uuid: string }>('SELECT uuid FROM people_domain_team WHERE code = $1 FOR UPDATE', [code])).rows[0]
  if (found) {
    await db.query('UPDATE people_domain_team SET name = $1, department_id = NULL, updated_at = $2 WHERE uuid = $3', [name, at, found.uuid])
    return found.uuid
  }
  const uuid = randomUUID()
  await db.query(
    `INSERT INTO people_domain_team (created_at, updated_at, uuid, code, name, is_active, department_id, ads_unit_split)
     VALUES ($1, $1, $2, $3, $4, true, NULL, false)`, [at, uuid, code, name])
  return uuid
}

/** user.groups.set([group]) */
async function setGroups(userId: number, groupIds: number[]): Promise<void> {
  const db = currentDb()
  await db.query('DELETE FROM auth_user_groups WHERE user_id = $1 AND NOT (group_id = ANY($2::int[]))', [userId, groupIds])
  for (const id of groupIds) {
    await db.query(
      `INSERT INTO auth_user_groups (user_id, group_id) SELECT $1, $2
       WHERE NOT EXISTS (SELECT 1 FROM auth_user_groups WHERE user_id = $1 AND group_id = $2)`, [userId, id])
  }
}

/** Employee.objects.update_or_create(<lookup>, defaults=...) */
async function employeeUpdateOrCreate(lookup: { column: 'identity_user_id' | 'employee_code'; value: unknown }, defaults: Partial<Employee>): Promise<Employee> {
  const db = currentDb()
  const at = now()
  const found = (await db.query<Employee>(`SELECT * FROM people_domain_employee WHERE ${lookup.column} = $1 FOR UPDATE`, [lookup.value])).rows[0]
  const cols = Object.keys(defaults) as (keyof Employee)[]
  if (found) {
    const sets = cols.map((c, i) => `${c} = $${i + 1}`)
    return (await db.query<Employee>(
      `UPDATE people_domain_employee SET ${sets.join(', ')}, updated_at = $${cols.length + 1} WHERE uuid = $${cols.length + 2} RETURNING *`,
      [...cols.map(c => defaults[c]), at, found.uuid])).rows[0]
  }
  const row: Record<string, unknown> = {
    created_at: at, updated_at: at, uuid: randomUUID(), employee_code: '', display_name: '', national_id: null, date_of_birth: null,
    address: '', job_title: '', rank: 'staff', employment_status: 'probation', version: 1, department_id: null, identity_user_id: null,
    team_id: null, joined_on: null, market: '', ads_code: '', [lookup.column]: lookup.value, ...defaults,
  }
  const names = Object.keys(row)
  return (await db.query<Employee>(
    `INSERT INTO people_domain_employee (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    names.map(k => row[k]))).rows[0]
}

export async function handle(options: { password: string; stdout?: { write(s: string): unknown } }) {
  if (settings().APP_ENV === 'production') throw new CommandError('Demo accounts are forbidden in production.')
  if (!options.password) throw new CommandError('Error: the following arguments are required: --password')
  const db = currentDb()
  const password = options.password
  const groups: Record<string, number> = {}
  for (const [group_name, codenames] of Object.entries(GROUP_PERMISSIONS)) {
    const group = await groupGetOrCreate(group_name)
    const permissions = (await db.query<{ id: number }>(
      `SELECT p.id FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id
       WHERE p.codename = ANY($1::text[]) AND ct.app_label = ANY($2::text[])`, [codenames, APP_LABELS])).rows.map(r => r.id)
    // group.permissions.set(permissions)
    await db.query('DELETE FROM auth_group_permissions WHERE group_id = $1 AND NOT (permission_id = ANY($2::int[]))', [group, permissions])
    for (const pid of permissions) {
      await db.query(
        `INSERT INTO auth_group_permissions (group_id, permission_id) SELECT $1, $2
         WHERE NOT EXISTS (SELECT 1 FROM auth_group_permissions WHERE group_id = $1 AND permission_id = $2)`, [group, pid])
    }
    groups[group_name] = group
  }

  const team_alpha = await teamUpdateOrCreate('ALPHA', 'Alpha')
  const team_beta = await teamUpdateOrCreate('BETA', 'Beta')

  const demos: [string, string, string, number, string | null, string][] = [
    ['ceo.demo', 'CEO01', 'ceo', groups[CEO_GROUP], null, DEMO_ACCOUNT_NAMES['ceo.demo']],
    ['hr.demo', 'HRA01', 'staff', groups[HR_GROUP], null, DEMO_ACCOUNT_NAMES['hr.demo']],
    ['leader.demo', 'LDR01', 'leader', groups[LEADER_GROUP], team_alpha, DEMO_ACCOUNT_NAMES['leader.demo']],
    ['staff.demo', 'STF01', 'staff', groups[STAFF_GROUP], team_alpha, DEMO_ACCOUNT_NAMES['staff.demo']],
    ['other.demo', 'OTH01', 'staff', groups[STAFF_GROUP], team_beta, DEMO_ACCOUNT_NAMES['other.demo']],
  ]
  const employees: Record<string, Employee> = {}
  for (const [username, code, rank, group, team, display_name] of demos) {
    // user_model.objects.get_or_create(username=..., defaults={"is_active": True})
    let user = (await db.query<{ id: number }>('SELECT id FROM auth_user WHERE username = $1', [username])).rows[0]
    if (!user) {
      user = (await db.query<{ id: number }>(
        `INSERT INTO auth_user (password, last_login, is_superuser, username, first_name, last_name, email, is_staff, is_active, date_joined)
         VALUES ('', NULL, false, $1, '', '', '', false, true, $2) RETURNING id`, [username, now()])).rows[0]
    }
    await db.query('UPDATE auth_user SET password = $1, is_active = true WHERE id = $2', [_deps.make_password(password), user.id])
    await setGroups(user.id, [group])
    const employee = await employeeUpdateOrCreate({ column: 'identity_user_id', value: user.id }, {
      employee_code: code, display_name, rank, department_id: null, team_id: team, employment_status: 'official',
    })
    employees[username] = employee
    // NotificationPreference.objects.update_or_create(employee=..., defaults={"social_notifications_enabled": True})
    const updated = await db.query(
      'UPDATE preferences_domain_notificationpreference SET social_notifications_enabled = true, updated_at = $1 WHERE employee_id = $2', [now(), employee.uuid])
    if (!updated.rowCount) {
      await db.query('INSERT INTO preferences_domain_notificationpreference (social_notifications_enabled, updated_at, employee_id) VALUES (true, $1, $2)', [now(), employee.uuid])
    }
  }

  await employeeUpdateOrCreate({ column: 'employee_code', value: 'TRY-ALPHA-01' }, {
    identity_user_id: null, display_name: PROBATION_DEMO_NAME, rank: 'staff', department_id: null, team_id: team_alpha, employment_status: 'probation',
  })

  // TeamLeadership.objects.get_or_create(team=team_alpha, leader=employees["leader.demo"])
  const leader = employees['leader.demo']
  const link = await db.query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2', [team_alpha, leader.uuid])
  if (!link.rows.length) {
    const at = now()
    await db.query('INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id) VALUES ($1, $1, $2, $3, $4)',
      [at, randomUUID(), leader.uuid, team_alpha])
  }
  const out = options.stdout ?? process.stdout
  out.write('Created fake local accounts: ceo.demo, hr.demo, leader.demo, staff.demo, other.demo\n')
}
