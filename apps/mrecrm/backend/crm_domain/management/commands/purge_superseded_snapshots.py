from datetime import timedelta

from django.core.management.base import BaseCommand

from crm_domain.snapshot_purge import purge_superseded, superseded_rows


class Command(BaseCommand):
    help = ('ADR-0082: delete CPQC snapshot rows that no report publication points at. '
            'Keeps current coverage/overlays, open collections and identity-repair originals. Safe to repeat.')

    def add_arguments(self, parser):
        parser.add_argument('--dry-run', action='store_true', help='Only count rows that would be deleted.')
        parser.add_argument('--min-age-minutes', type=int, default=10)

    def handle(self, *args, **options):
        min_age = timedelta(minutes=max(10, options['min_age_minutes']))
        if options['dry_run']:
            self.stdout.write(f'superseded_rows={superseded_rows(min_age=min_age).count()}')
            return
        self.stdout.write(f'deleted_rows={purge_superseded(min_age=min_age)}')
