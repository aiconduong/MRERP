"""User 03/12/2026 (ADR-0131): the Bảng tin side column — this month's birthdays and the last 30 days' newcomers.
Since 04/12/2026 only the newest non-admin account of the last 30 days is greeted.

Names and Teams are already listed to every active employee by the audience picker. A birthday gives only day and
month, never the year; people who are paused or have left are not listed.
"""
from datetime import timedelta

from django.utils import timezone

from people_domain.models import Employee

NEWCOMER_DAYS = 30
ACTIVE = [Employee.EmploymentStatus.PROBATION, Employee.EmploymentStatus.OFFICIAL]


def _person(employee):
    return {
        "employee_uuid": str(employee.pk),
        "display_name": employee.display_name or employee.employee_code,
        "team_name": employee.team.name if employee.team else None,
        "job_title": employee.job_title or "",
    }


def feed_highlights():
    today = timezone.localdate()
    active = Employee.objects.filter(employment_status__in=ACTIVE).select_related("team")
    birthdays = sorted(
        active.filter(date_of_birth__month=today.month),
        key=lambda item: (item.date_of_birth.day, item.display_name or item.employee_code),
    )
    # User 04/12/2026: greet only the newest account, never an admin account (superuser or staff login).
    newcomers = (
        active.filter(joined_on__gte=today - timedelta(days=NEWCOMER_DAYS), joined_on__lte=today)
        .exclude(identity_user__is_superuser=True).exclude(identity_user__is_staff=True)
        .order_by("-joined_on", "-created_at", "display_name")[:1]
    )
    return {
        "birthdays": [{**_person(item), "day": item.date_of_birth.day, "month": item.date_of_birth.month, "is_today": item.date_of_birth.day == today.day} for item in birthdays],
        "newcomers": [{**_person(item), "joined_on": item.joined_on.isoformat()} for item in newcomers],
    }
