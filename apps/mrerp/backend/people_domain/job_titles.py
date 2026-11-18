"""Business positions are independent of rank and access grants.

User-confirmed 18/11/2026: positions name the advertising platform directly
(Ads Facebook / Shopee / Google / TikTok); Leader and CEO have no position.
"""
ADS_FACEBOOK = 'Ads Facebook'
ADS_SHOPEE = 'Ads Shopee'
ADS_GOOGLE = 'Ads Google'
ADS_TIKTOK = 'Ads TikTok'
ACCOUNTANT = 'Kế toán'
HR = 'HCNS'
SALE = 'Sale'
OPERATIONS = 'Vận hành'
PURCHASING = 'Mua hàng'
TEST = 'Test'
# Old label kept until HR re-assigns each person to a platform-specific Ads position.
LEGACY_ADS = 'Nhân sự chạy Ads'
ADS_TITLES = {ADS_FACEBOOK, ADS_SHOPEE, ADS_GOOGLE, ADS_TIKTOK, LEGACY_ADS}
NO_POSITION_RANKS = {'leader', 'ceo'}
ADS = ADS_FACEBOOK  # default Ads position for callers that need one


def is_backoffice(employee):
    return bool(employee.team_id and employee.team.code.upper() == 'BACKOFFICE')


def job_title_options(employee):
    if employee.rank in NO_POSITION_RANKS:
        return []
    if is_backoffice(employee):
        return [ACCOUNTANT, HR, SALE, OPERATIONS, PURCHASING]
    return [ADS_FACEBOOK, ADS_GOOGLE, ADS_TIKTOK, ADS_SHOPEE, TEST]


def ads_employee_ids():
    from .models import Employee
    return {str(pk) for pk in Employee.objects.filter(job_title__in=ADS_TITLES).exclude(
        rank__in=['leader', 'manager', 'ceo']).values_list('pk', flat=True)}
