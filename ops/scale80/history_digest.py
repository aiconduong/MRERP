"""Read-only digest of cloned history and immutable QA seed rows."""
import os, json, hashlib
from pathlib import Path
from django.conf import settings
assert settings.DATABASES['default']['NAME'] == 'qa_crm'
from crm_domain.models import CampaignDay, Order, SheetDay
mode = os.environ.get('QA_DIGEST_MODE', 'before')
record = Path('/qa/history-digest.json')
if mode == 'before':
    bounds = {m.__name__: m.objects.order_by('-pk').values_list('pk', flat=True).first() for m in [CampaignDay, SheetDay]}
    order_ids = list(Order.objects.values_list('pk', flat=True))
else:
    old = json.loads(record.read_text())
    bounds, order_ids = old['bounds'], old['order_ids']
result = {}
for model in [CampaignDay, SheetDay, Order]:
    rows = model.objects.filter(pk__in=order_ids) if model == Order else model.objects.filter(pk__lte=bounds[model.__name__])
    digest, count = hashlib.sha256(), 0
    for row in rows.order_by('pk').values().iterator(chunk_size=2000):
        digest.update(json.dumps(row, sort_keys=True, default=str).encode())
        count += 1
    result[model.__name__] = {'rows': count, 'sha256': digest.hexdigest()}
if mode == 'before':
    record.write_text(json.dumps({'bounds': bounds, 'order_ids': order_ids, 'digest': result}, default=str))
else:
    assert result == old['digest'], 'Historical data changed'
    Path('/qa/history-verified.json').write_text(json.dumps(result))
print(json.dumps({'mode': mode, 'digest': result}))
