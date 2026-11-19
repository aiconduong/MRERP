"""ADR-0096: read Google Ads costs at the Facebook slots. `--loop` checks every 60 seconds (own service,
so the Facebook worker is never touched); without it, one pass for the current slot."""
import logging
import time

from django.core.management.base import BaseCommand
from django.db import close_old_connections

from crm_domain.google_sync import tick

log = logging.getLogger(__name__)


class Command(BaseCommand):
    help = 'Read Google Ads costs owed by the current slot (ADR-0096).'

    def add_arguments(self, parser):
        parser.add_argument('--loop', action='store_true')
        parser.add_argument('--interval', type=int, default=60)

    def handle(self, *args, loop=False, interval=60, **options):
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
