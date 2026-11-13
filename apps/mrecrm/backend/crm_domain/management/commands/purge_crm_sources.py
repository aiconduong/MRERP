from django.core.management.base import BaseCommand
from crm_domain.tasks import purge_sources


class Command(BaseCommand):
    help = "Remove expired CRM source files only; retain imported data and audit."

    def handle(self, *args, **options):
        self.stdout.write(str(purge_sources()))
