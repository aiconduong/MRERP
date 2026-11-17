import os
import time

from django.core.management.base import BaseCommand
from django.db import close_old_connections

from crm_domain.report_warm import warm_once


class Command(BaseCommand):
    help = 'Keep recently viewed Team reports warm in the shared report cache (ADR-0081). Read-only on business data.'

    def add_arguments(self, parser):
        parser.add_argument('--loop', action='store_true')

    def handle(self, *args, **options):
        interval = max(30, int(os.environ.get('CRM_REPORT_WARM_SECONDS', '60')))
        while True:
            close_old_connections()
            started = time.monotonic()
            try:
                count = warm_once(log=self.stdout.write)
                if count:
                    self.stdout.write(f'report_warm_pages={count} seconds={time.monotonic() - started:.1f}')
            except Exception:
                # No report data or identities in logs.
                self.stderr.write('report_warm_retry_required')
            if not options['loop']:
                return
            time.sleep(max(1.0, interval - (time.monotonic() - started)))
