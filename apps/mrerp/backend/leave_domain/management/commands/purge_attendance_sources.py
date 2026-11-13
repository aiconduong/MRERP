import json

from django.core.management.base import BaseCommand, CommandError

from leave_domain.source_retention import purge_expired_sources


class Command(BaseCommand):
    help = 'Remove attendance source files older than three calendar months; retain workdays/history.'

    def add_arguments(self, parser):
        parser.add_argument('--dry-run', action='store_true')
        parser.add_argument('--limit', type=int, default=500)

    def handle(self, *args, **options):
        if not 1 <= options['limit'] <= 500:
            raise CommandError('Limit must be between 1 and 500.')
        report = purge_expired_sources(dry_run=options['dry_run'], limit=options['limit'])
        self.stdout.write(json.dumps(report))
        if report['failed']:
            raise CommandError('Some source files were not cleaned. Inspect worker logs; retry is safe.')
