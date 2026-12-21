// Port of people_domain/attendance_access.py
import { currentDb } from '@mrerp/core'
import { HR_OPERATIONS } from './capabilities.js'
import { explicit_permission_sql } from './roles.js'
import { employee_profile, type UserLike, user_id_of } from './models.js'

export async function can_view_attendance_code(user: UserLike): Promise<boolean> {
  if (!user || typeof user !== 'object' || !('isAuthenticated' in user) || !user.isAuthenticated || !(user as { is_active?: boolean }).is_active) return false
  const employee = await employee_profile(user)
  if (!employee || !['official', 'probation'].includes(employee.employment_status)) return false
  // Explicit grant only: CEO/superuser does not implicitly receive this field.
  const id = user_id_of(user)
  // ADR-0161: HCNS work (hr_operations) or the attendance-code row itself, through a group or a direct grant.
  const r = await currentDb().query(
    `SELECT 1 WHERE ${explicit_permission_sql('$1::int', '$2')} OR ${explicit_permission_sql('$1::int', '$3')}`,
    [id, HR_OPERATIONS, 'people_domain.view_attendance_code'])
  return r.rows.length > 0
}
