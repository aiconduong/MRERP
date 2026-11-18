"""Business positions are independent of rank and access grants."""
ADS = 'Nhân sự chạy Ads'
TEST = 'Nhân sự Test'
ACCOUNTANT = 'Kế toán'
HR = 'Hành chính nhân sự'


def job_title_options(employee):
    if employee.team_id and employee.team.code.upper() == 'BACKOFFICE':
        return [ACCOUNTANT, HR]
    return [ADS, TEST]


def ads_employee_ids():
    from .models import Employee
    return {str(pk) for pk in Employee.objects.filter(job_title=ADS).exclude(
        rank__in=['leader', 'manager', 'ceo']).values_list('pk', flat=True)}
