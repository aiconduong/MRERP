from .capabilities import HR_GROUP


def can_view_attendance_code(user):
    if not user or not user.is_authenticated or not user.is_active:
        return False
    employee = getattr(user, 'employee_profile', None)
    if not employee or employee.employment_status not in ('official', 'probation'):
        return False
    # Explicit grant only: CEO/superuser does not implicitly receive this field.
    return (user.groups.filter(name=HR_GROUP).exists() or
            user.user_permissions.filter(content_type__app_label='people_domain',
                                         codename='view_attendance_code').exists())
