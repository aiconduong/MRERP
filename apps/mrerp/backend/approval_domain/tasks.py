"""Reminders (ADR-0093): every 2 working hours to whoever holds a request, the CEO past 8 working hours,
and the holder on the day payment is needed. Deduplicated by key, so the beat can run as often as it likes."""
from celery import shared_task
from django.utils import timezone

from . import access
from .models import OfficialRequest
from .services import _notify
from .worktime import LIMIT_MINUTES, REMIND_EVERY_MINUTES, working_minutes

R = OfficialRequest


def emit_reminders_now(now=None):
    now = now or timezone.now()
    today = timezone.localdate(now)
    sent = 0
    for item in R.objects.filter(status=R.Status.IN_REVIEW).select_related("requester", "resource_type"):
        holders = access.step_actor_ids(item)
        step_minutes = working_minutes(item.step_started_at, now)
        n = step_minutes // REMIND_EVERY_MINUTES
        if n >= 1 and holders:
            _notify(holders, title=f"Nhắc duyệt {item.code}", body=f"{item.title} · chờ {item.step_label_at(item.current_step)}",
                    request=item, key=f"approval-remind:{item.pk}:{item.round}:{item.current_step}:{n}")
            sent += 1
        if working_minutes(item.sent_at, now) - item.paused_minutes >= LIMIT_MINUTES:
            _notify(access.ceo_ids(), title=f"{item.code} quá 8 giờ làm việc", body=f"{item.title} · đang ở {item.step_label_at(item.current_step)}",
                    request=item, key=f"approval-overdue:{item.pk}")
        if item.due_date and item.due_date <= today and holders:
            _notify(holders, title=f"{item.code} cần xử lý {'hôm nay' if item.due_date == today else 'đã quá ngày'}", body=item.title,
                    request=item, key=f"approval-due:{item.pk}:{today}")
    return sent


@shared_task(name="approval_domain.emit_reminders")
def emit_reminders():
    return emit_reminders_now()
