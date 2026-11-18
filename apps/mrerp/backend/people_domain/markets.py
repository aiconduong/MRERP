"""Market of an employee (user-confirmed 18/11/2026): one of Philippines, Thailand, Malaysia.

CEO and the BackOffice Team (operations) have no market.
"""
MARKETS = {'PH': 'Philippines', 'TH': 'Thái Lan', 'MY': 'Malaysia'}


def market_options(employee):
    from .job_titles import is_backoffice
    if employee.rank == 'ceo' or is_backoffice(employee):
        return []
    return list(MARKETS)
