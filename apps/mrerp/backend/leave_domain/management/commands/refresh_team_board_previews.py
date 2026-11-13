"""Rebuild derived Excel previews; never change source files or publication versions."""
from pathlib import Path
from django.conf import settings
from django.core.management.base import BaseCommand
from leave_domain.models import TeamAttendancePublication
from leave_domain.team_attendance import sheet_preview
from leave_domain.source_retention import source_available


class Command(BaseCommand):
    help = 'Refresh stale Team XLSX previews from their unchanged private source.'

    def handle(self, *args, **options):
        root = Path(settings.MEDIA_ROOT).resolve()
        count = 0
        for item in TeamAttendancePublication.objects.filter(filename__iendswith='.xlsx').iterator():
            if not source_available(item):
                continue
            if item.preview.get('schema_version') == 3:
                continue
            source = (root / item.storage_key).resolve()
            if root not in source.parents or not source.is_file():
                self.stderr.write(f'Missing source for publication {item.pk}')
                continue
            preview = sheet_preview(source.read_bytes())
            TeamAttendancePublication.objects.filter(pk=item.pk).update(preview=preview)
            count += 1
        self.stdout.write(f'Refreshed {count} derived previews; files and versions unchanged.')
