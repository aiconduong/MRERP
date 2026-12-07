// Port of leave_domain/admin.py: admin.site.register(LeaveRequest). The Node backend has no Django admin;
// the registration is kept as data so an admin/back-office port can pick it up.
export const ADMIN_MODELS = ['LeaveRequest'] as const
