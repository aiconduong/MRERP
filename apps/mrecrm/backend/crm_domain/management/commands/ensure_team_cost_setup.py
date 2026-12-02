"""ADR-0108: give every Team that already connected Facebook (own or shared source) the read schedule it would
get today (team_cost_setup). Safe to run again; changes nothing already set."""
from django.core.management.base import BaseCommand
from django.db import transaction

from crm_domain.models import Audit, CampaignAccount, CampaignConnection, WriteLock
from crm_domain.team_cost_setup import ensure


class Command(BaseCommand):
    help = 'Create the missing Facebook read schedule of every Team whose source lists accounts.'

    def handle(self, *args, **options):
        for connection in CampaignConnection.objects.all():
            if not CampaignAccount.objects.filter(connection=connection, available=True).exists():
                continue
            last = (Audit.objects.filter(object_uuid=connection.pk, action__startswith='facebook_source').order_by('-created_at').first()
                    or Audit.objects.filter(object_uuid=connection.pk, kind__in=['campaign', 'facebook']).order_by('-created_at').first())
            if not last:
                self.stdout.write(f'{connection.team_uuid}: no configuring person found, skipped')
                continue
            with transaction.atomic():
                WriteLock.objects.get_or_create(pk=1)
                WriteLock.objects.select_for_update().get(pk=1)
                ensure(CampaignConnection.objects.select_for_update().get(pk=connection.pk), last.actor_uuid)
            self.stdout.write(f'{connection.team_uuid}: ok')
