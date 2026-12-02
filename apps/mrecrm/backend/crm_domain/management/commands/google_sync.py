"""ADR-0096: read Google Ads costs at the Facebook slots. `--loop` checks every 60 seconds (own service,
so the Facebook worker is never touched); without it, one pass for the current slot. `--since YYYY-MM-DD`: one
backfill pass from that date (inside the current month) to today."""
import logging
import time
from datetime import date

from django.core.management.base import BaseCommand
from django.db import close_old_connections

from crm_domain.google_sync import backfill, tick

log = logging.getLogger(__name__)


class Command(BaseCommand):
    help = 'Read Google Ads costs owed by the current slot (ADR-0096).'

    def add_arguments(self, parser):
        parser.add_argument('--loop', action='store_true')
        parser.add_argument('--interval', type=int, default=60)
        parser.add_argument('--since', type=date.fromisoformat, help='One pass from this date (current month) to today.')

    def handle(self, *args, loop=False, interval=60, since=None, **options):
        if since:
            ok, failed = backfill(since)
            self.stdout.write(f'google_backfill ok={ok} failed={failed}')
            return
        while True:
            try:
                close_old_connections()
                done = tick()
                if done or not loop:
                    self.stdout.write(f'google_sync read={done}')
            except Exception:
                log.exception('google_sync_pass_failed')  # the next pass tries again
            if not loop:
                return
            time.sleep(max(15, min(600, interval)))
