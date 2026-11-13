from celery import shared_task
from .ranking_sync import sync_rankings


@shared_task(name='rewards_domain.sync_rankings', soft_time_limit=110, time_limit=120, ignore_result=True)
def refresh_rankings():
    sync_rankings()
