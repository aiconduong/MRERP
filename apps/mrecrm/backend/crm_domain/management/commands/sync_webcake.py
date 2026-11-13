import json
import time
from django.core.management.base import BaseCommand
from django.db import close_old_connections
from crm_domain.webcake_sync import sync_once


class Command(BaseCommand):
    help = 'Read Webcake history into isolated staging; never creates business orders.'

    def add_arguments(self, parser):
        parser.add_argument('--loop', action='store_true')
        parser.add_argument('--force', action='store_true')

    def handle(self, *args, **options):
        while True:
            close_old_connections()
            result = sync_once(force=options['force'])
            if result['state'] != 'waiting':
                self.stdout.write(json.dumps(result))
            if not options['loop']:
                return
            time.sleep(30)
