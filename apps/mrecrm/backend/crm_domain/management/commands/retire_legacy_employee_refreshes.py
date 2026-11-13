"""Retire pre-known-only Reload jobs without modifying published snapshots."""
from django.core.management.base import BaseCommand
from django.db import transaction
from django.db.models import Q
from crm_domain.models import CampaignCollection, CampaignConnection, WriteLock
from crm_domain.employee_cpqc import retire_legacy


class Command(BaseCommand):
    help = 'Dry-run by default; --apply stops legacy employee Reload jobs only.'

    def add_arguments(self, parser):
        parser.add_argument('--apply', action='store_true')

    def handle(self, *args, **options):
        candidates = CampaignCollection.objects.filter(
            telemetry__kind='employee_day',
            status__in=['collecting', 'ready', 'blocked', 'paused', 'waiting', 'deferred'],
        ).filter(Q(telemetry__known_only__isnull=True) | Q(telemetry__known_only=False))
        count = 0
        for uuid, connection_id in list(candidates.values_list('pk', 'connection_id')):
            with transaction.atomic():
                WriteLock.objects.get_or_create(pk=1)
                WriteLock.objects.select_for_update().get(pk=1)
                CampaignConnection.objects.select_for_update().get(pk=connection_id)
                batch = candidates.select_for_update().filter(pk=uuid).first()
                if not batch:
                    continue
                count += 1
                if options['apply']:
                    retire_legacy(batch)
        self.stdout.write(f"{'Retired' if options['apply'] else 'Would retire'}: {count}")
