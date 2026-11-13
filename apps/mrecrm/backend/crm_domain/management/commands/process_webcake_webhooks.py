import time
from django.core.management.base import BaseCommand
from django.db import close_old_connections
from crm_domain.webcake_test import config
from crm_domain.webcake_webhook import process_pending


class Command(BaseCommand):
    help = 'Process durable Webcake inbox; no browser/session token or provider polling.'

    def add_arguments(self,parser):
        parser.add_argument('--loop',action='store_true')

    def handle(self,*args,**options):
        while True:
            close_old_connections()
            try:
                count=process_pending(config())
                if count: self.stdout.write(f'webcake_inbox_checked={count}')
            except Exception:
                # No payloads, credentials or raw upstream errors in logs.
                self.stderr.write('webcake_inbox_retry_required')
            if not options['loop']: return
            time.sleep(1)
