from celery import shared_task
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from .models import ImportBatch
from .facebook import collect_facebook  # noqa: F401: register worker task
from .campaigns import collect_campaigns  # noqa: F401
from .campaign_collection import advance_collection, dispatch_collections  # noqa: F401
from .employee_cpqc import publish_employee_collection  # noqa: F401
from .webcake_test import process_webcake_receipts  # noqa: F401


@shared_task(name="crm_domain.purge_sources", ignore_result=True)
def purge_sources():
    count = 0
    for batch_id in ImportBatch.objects.filter(expires_at__lte=timezone.now(), purged_at__isnull=True).values_list("pk", flat=True):
        with transaction.atomic():
            batch = ImportBatch.objects.select_for_update().get(pk=batch_id)
            if batch.purged_at:
                continue
            if batch.kind == "sheet_metrics":
                batch.rows = []
                batch.purged_at = timezone.now()
                batch.save(update_fields=["rows", "purged_at"])
                count += 1
                continue
            path = (settings.MEDIA_ROOT / batch.storage_key).resolve()
            if not path.is_relative_to(settings.MEDIA_ROOT.resolve()):
                continue
            path.unlink(missing_ok=True)
            batch.purged_at = timezone.now()
            batch.save(update_fields=["purged_at"])
            count += 1
    return {"purged": count}
