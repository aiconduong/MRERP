"""Transactional outbox: only published reports invalidate rankings."""
from datetime import date
from .models import ReportPublication


def record_publication(kind, source_id, start, end):
    day = date.fromisoformat(str(start)).replace(day=1)
    end = date.fromisoformat(str(end))
    while day <= end:
        month = day.strftime('%Y-%m')
        ReportPublication.objects.get_or_create(key=f'{kind}:{source_id}:{month}', defaults={'month': month})
        day = date(day.year + (day.month == 12), day.month % 12 + 1, 1)
