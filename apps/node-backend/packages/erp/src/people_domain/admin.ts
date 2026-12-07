// Port of people_domain/admin.py. The Django admin site is not part of the Node backend; the list documents which
// models Django registered (admin.site.register) so the admin port, if any, keeps the same set.
export const ADMIN_REGISTERED_MODELS = ['Department', 'Team', 'Employee', 'TeamLeadership', 'EmploymentTransition', 'AuditEvent'] as const
