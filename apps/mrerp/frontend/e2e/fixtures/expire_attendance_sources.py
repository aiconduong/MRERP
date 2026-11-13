"""Age only named synthetic publications in an isolated SQLite E2E database."""
import sys
from datetime import timedelta
from pathlib import Path

import django
django.setup()
from django.conf import settings
from django.utils import timezone
from leave_domain.models import TeamAttendancePublication
from leave_domain.source_retention import purge_expired_sources

root = Path(__file__).resolve().parents[5]
from scratch_database import require_scratch_database
require_scratch_database(settings.DATABASES['default'], root / 'tmp')
items = TeamAttendancePublication.objects.filter(pk__in=sys.argv[1:])
if items.count() != len(sys.argv[1:]) or not sys.argv[1:]:
    raise SystemExit('Every synthetic publication UUID must exist.')
items.update(published_at=timezone.now()-timedelta(days=110))
report = purge_expired_sources()
assert not report['failed']
print('Synthetic source expiry completed in scratch database/media only.')
