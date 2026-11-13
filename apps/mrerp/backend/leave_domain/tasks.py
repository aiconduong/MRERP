from celery import shared_task

from .source_retention import purge_expired_sources


@shared_task(name='leave_domain.purge_expired_sources')
def expire_attendance_sources():
    return purge_expired_sources()
