from django.core.management.base import BaseCommand
from crm_domain.webcake_test import config
from crm_domain.webcake_dynamic import import_existing


class Command(BaseCommand):
    help = 'Import existing page ownership without changing orders or enabling dynamic mode.'

    def add_arguments(self, parser):
        parser.add_argument('--refresh-policy', action='store_true', help='Refresh connection template and dynamic-page publication flag, with audit.')

    def handle(self, *args, **options):
        connections, pages = import_existing(config(), refresh=options['refresh_policy'])
        self.stdout.write(f'Connections: {connections}; pages: {pages}')
