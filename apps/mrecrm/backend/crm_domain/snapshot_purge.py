"""Keep only the CPQC snapshot rows reports use (ADR-0082).

Every Meta fetch writes a full snapshot (CampaignReset + CampaignDay rows); reports read
only the snapshot that CampaignCoverage / EmployeeCampaignCoverage currently point at for
each account-day. Rows of a superseded snapshot for a day no publication points at are
deleted. The CampaignReset record itself is kept (it is tiny and collection history,
audits and run status refer to it), so nothing but unused cost rows disappears.

Never deleted:
- rows of any (snapshot, day) still referenced by coverage or an employee overlay;
- snapshots that are not complete (queued/running/ready/held/failed);
- snapshots finished less than ``min_age`` ago (a publication may still be moving to them);
- snapshots of a collection that is still open, paused or held by a schedule;
- the original snapshot recorded by a source-code identity repair (audit evidence).
"""
from datetime import timedelta

from django.db.models import Exists, OuterRef
from django.utils import timezone

BATCH = 5000


def protected_resets():
    from .campaign_collection import OPEN
    from .models import Audit, CampaignCollectionItem, CampaignSchedule
    open_jobs = set(CampaignCollectionItem.objects.filter(collection__status__in=OPEN, job__isnull=False)
                    .values_list('job_id', flat=True))
    scheduled = set()
    for collection, deferred in CampaignSchedule.objects.values_list('collection_id', 'deferred_collection_id'):
        scheduled.update(c for c in (collection, deferred) if c)
    if scheduled:
        open_jobs |= set(CampaignCollectionItem.objects.filter(collection_id__in=scheduled, job__isnull=False,
                                                               collection__status__in=OPEN).values_list('job_id', flat=True))
    originals = set()
    for before in Audit.objects.filter(action='campaign.source_code_restore').values_list('before', flat=True):
        if isinstance(before, dict) and before.get('snapshot'):
            originals.add(str(before['snapshot']))
    return open_jobs | originals


def superseded_rows(account_ids=None, dates=None, min_age=timedelta(minutes=10)):
    from .models import CampaignCoverage, CampaignDay, EmployeeCampaignCoverage
    covered = CampaignCoverage.objects.filter(reset_id=OuterRef('reset_id'), date=OuterRef('date'))
    overlaid = EmployeeCampaignCoverage.objects.filter(reset_id=OuterRef('reset_id'), date=OuterRef('date'))
    rows = (CampaignDay.objects.filter(reset__status='complete', reset__finished_at__lt=timezone.now() - min_age)
            .exclude(Exists(covered)).exclude(Exists(overlaid)))
    if account_ids is not None:
        rows = rows.filter(reset__account_id__in=list(account_ids))
    if dates is not None:
        rows = rows.filter(date__in=list(dates))
    keep = protected_resets()
    if keep:
        rows = rows.exclude(reset_id__in=keep)
    return rows


def purge_superseded(account_ids=None, dates=None, min_age=timedelta(minutes=10), limit=None):
    """Delete unused rows in batches; returns the number of rows deleted. Safe to repeat."""
    from .models import CampaignDay
    deleted = 0
    while limit is None or deleted < limit:
        ids = list(superseded_rows(account_ids, dates, min_age).values_list('pk', flat=True)[:BATCH])
        if not ids:
            break
        deleted += CampaignDay.objects.filter(pk__in=ids)._raw_delete(CampaignDay.objects.db)
    return deleted


def purge_after_publication(account_id, days):
    """Called on commit of a publication: drop older rows of the same account-days. Best effort."""
    try:
        purge_superseded(account_ids=[account_id], dates=list(days))
    except Exception:
        pass  # A failed cleanup never affects the publication; the periodic purge retries.
