// Port of people_domain/attendance_access.py
import { currentDb } from '@mrerp/core'
import { HR_GROUP } from './capabilities.js'
import { employee_profile, type UserLike, user_id_of } from './models.js'

export async function can_view_attendance_code(user: UserLike): Promise<boolean> {
  if (!user || typeof user !== 'object' || !('isAuthenticated' in user) || !user.isAuthenticated || !(user as { is_active?: boolean }).is_active) return false
  const employee = await employee_profile(user)
  if (!employee || !['official', 'probation'].includes(employee.employment_status)) return false
  // Explicit grant only: CEO/superuser does not implicitly receive this field.
  const id = user_id_of(user)
  const r = await currentDb().query(
    `SELECT 1 FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1 AND g.name = $2
     UNION ALL
     SELECT 1 FROM auth_user_user_permissions up JOIN auth_permission p ON p.id = up.permission_id
       JOIN django_content_type ct ON ct.id = p.content_type_id
     WHERE up.user_id = $1 AND ct.app_label = 'people_domain' AND p.codename = 'view_attendance_code'
     LIMIT 1`, [id, HR_GROUP])
  return r.rows.length > 0
}
