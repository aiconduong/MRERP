import json
import uuid
from django.core.management.base import BaseCommand
from crm_domain.webcake_attribution import recover_unassigned


class Command(BaseCommand):
    help = 'Recover only pending unassigned Webcake receipts from explicit Ads fields.'
    def add_arguments(self, parser):
        parser.add_argument('--team', type=uuid.UUID, required=True)
        parser.add_argument('--apply', action='store_true')
    def handle(self, *args, **options):
        self.stdout.write(json.dumps(recover_unassigned(options['team'], apply=options['apply'])))
