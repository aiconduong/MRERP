"""Working-time arithmetic for the 8-hour approval limit and 2-hour reminders.

User-confirmed 19/11/2026 (closes OD-31): Monday–Saturday, 08:00–12:00 and 13:30–17:30, minus ERP public holidays.
"""
from datetime import datetime, time, timedelta

from django.utils import timezone

WINDOWS = ((time(8, 0), time(12, 0)), (time(13, 30), time(17, 30)))
WORKDAYS = {0, 1, 2, 3, 4, 5}
LIMIT_MINUTES = 8 * 60
REMIND_EVERY_MINUTES = 2 * 60


def _holidays(start, end):
    from leave_domain.models import PublicHoliday

    return set(PublicHoliday.objects.filter(is_active=True, date__range=(start, end)).values_list("date", flat=True))


def _is_workday(day, holidays):
    return day.weekday() in WORKDAYS and day not in holidays


def working_minutes(start, end, holidays=None):
    """Whole working minutes between two aware datetimes (0 if end <= start)."""
    if start is None or end is None or end <= start:
        return 0
    tz = timezone.get_current_timezone()
    start, end = timezone.localtime(start, tz), timezone.localtime(end, tz)
    holidays = _holidays(start.date(), end.date()) if holidays is None else holidays
    total, day = 0, start.date()
    while day <= end.date():
        if _is_workday(day, holidays):
            for open_at, close_at in WINDOWS:
                a = max(start, timezone.make_aware(datetime.combine(day, open_at), tz))
                b = min(end, timezone.make_aware(datetime.combine(day, close_at), tz))
                if b > a:
                    total += int((b - a).total_seconds() // 60)
        day += timedelta(days=1)
    return total


def add_working_minutes(start, minutes, holidays=None):
    """The moment `minutes` working minutes after `start` (used to show the next reminder)."""
    tz = timezone.get_current_timezone()
    current = timezone.localtime(start, tz)
    holidays = _holidays(current.date(), current.date() + timedelta(days=40)) if holidays is None else holidays
    left = minutes
    for _ in range(60):
        day = current.date()
        if _is_workday(day, holidays):
            for open_at, close_at in WINDOWS:
                a = max(current, timezone.make_aware(datetime.combine(day, open_at), tz))
                b = timezone.make_aware(datetime.combine(day, close_at), tz)
                if b <= a:
                    continue
                span = int((b - a).total_seconds() // 60)
                if left <= span:
                    return a + timedelta(minutes=left)
                left -= span
        current = timezone.make_aware(datetime.combine(day + timedelta(days=1), time(0, 0)), tz)
    return current
