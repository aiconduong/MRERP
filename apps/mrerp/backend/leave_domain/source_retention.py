"""Expire private attendance source files, retaining attendance and version history."""
import calendar
import logging
import re
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from people_domain.models import AuditEvent
from .models import TeamAttendanceBoard, TeamAttendancePublication

MONTHS = 3
logger = logging.getLogger('mrerp.attendance_retention')


def expires_at(item):
    start = timezone.localtime(item.published_at or item.created_at)
    index = start.year * 12 + start.month - 1 + MONTHS
    year, zero_month = divmod(index, 12)
    month = zero_month + 1
    return start.replace(year=year, month=month,
                         day=min(start.day, calendar.monthrange(year, month)[1]))


def source_available(item, now=None):
    return not item.file_deleted_at and expires_at(item) > (now or timezone.now())


def retained_preview(item):
    return {key: value for key, value in item.preview.items()
            if key in {'monthly_grid', 'attendance_notice'}}


def source_path(key):
    if not re.fullmatch(r'attendance-team/[0-9a-f]{32}\.(?:png|jpg|jpeg|xlsx)', key):
        raise ValueError('Invalid attendance source namespace.')
    root = Path(settings.MEDIA_ROOT).resolve()
    target = (root / key).resolve()
    if root not in target.parents or target.parent != root / 'attendance-team':
        raise ValueError('Attendance source resolves outside its namespace.')
    return target


def purge_expired_sources(*, dry_run=False, limit=500, now=None):
    now = now or timezone.now()
    # Three calendar months last at least 89 days. Check the exact calendar
    # expiry per item to handle Jan 31 -> Apr 30 and leap years correctly.
    latest_candidate = now - timedelta(days=89)
    candidates = list(TeamAttendancePublication.objects.filter(file_deleted_at__isnull=True).filter(
        Q(published_at__lte=latest_candidate) |
        Q(published_at__isnull=True, created_at__lte=latest_candidate)
    ).order_by('created_at').values_list('pk', 'board_id')[:limit])
    report = {'expired': 0, 'purged': 0, 'bytes_removed': 0, 'deferred_shared': 0, 'failed': 0}
    for item_id, board_id in candidates:
        try:
            with transaction.atomic():
                # Match publish's lock order so cleanup cannot race a draft's
                # first publication, which starts a fresh retention window.
                TeamAttendanceBoard.objects.select_for_update().get(pk=board_id)
                item = TeamAttendancePublication.objects.select_for_update().get(pk=item_id)
                if source_available(item, now) or item.file_deleted_at:
                    continue
                report['expired'] += 1
                if any(source_available(other, now) for other in TeamAttendancePublication.objects.filter(
                        storage_key=item.storage_key).exclude(pk=item.pk)):
                    report['deferred_shared'] += 1
                    continue
                path = source_path(item.storage_key)
                size = path.stat().st_size if path.is_file() else 0
                if dry_run:
                    continue
                path.unlink(missing_ok=True)
                item.preview = retained_preview(item)
                item.file_deleted_at = now
                item.save(update_fields=['preview', 'file_deleted_at'])
                AuditEvent.objects.create(action='attendance.source.expired',
                    target_type='TeamAttendancePublication', target_uuid=str(item.pk),
                    changes={'retention_months': MONTHS, 'file_bytes': size})
                report['purged'] += 1
                report['bytes_removed'] += size
        except Exception:
            report['failed'] += 1
            logger.exception('Attendance source cleanup failed', extra={'publication_uuid': str(item_id)})
    return report
