"""Domain reconciliation after a safety stop; never resumes collection or calls ERP/Meta."""
import json
from pathlib import Path
from types import SimpleNamespace
from decimal import Decimal
from django.conf import settings
from django.http import QueryDict
from django.db.models import Sum, Count
assert settings.DATABASES['default']['NAME'] == 'qa_crm'
from crm_domain.models import CampaignCollection, CampaignCollectionItem, WebcakeReportOrder, WebcakeWebhookInbox
from crm_domain.cpqc import report_cpqc
from crm_domain.campaign_costs import CostDetailsView
from crm_domain.report_snapshot import report_snapshot

m = json.loads(Path('/qa/manifest.json').read_text())
teams = [t['uuid'] for t in m['teams']]
results = []
with report_snapshot():
    for team in m['teams']:
        refs = [{'uuid': p['uuid'], 'team_uuid': team['uuid'], 'name': p['code'], 'code': p['code'],
                 'job_title': 'Nhân sự chạy Ads', 'rank': 'staff'} for p in m['people'] if p['team'] == team['uuid']]
        ctx = dict(role='leader', employee_uuid=team['actor'], team_uuid=team['uuid'],
                   teams=[{'uuid': team['uuid'], 'name': 'Synthetic QA'}], employees=refs, performance_employees=refs,
                   team_read_access=True)
        query = QueryDict(f'team={team["uuid"]}&from={m["day"]}&to={m["day"]}')
        report = report_cpqc(query, ctx)
        ledger = CostDetailsView().read(SimpleNamespace(query_params=query, auth=ctx))
        orders = {str(r['binding__employee_uuid']): r for r in WebcakeReportOrder.objects.filter(
            binding__team_uuid=team['uuid'], date=m['day'], state='accepted').values('binding__employee_uuid')
            .annotate(total=Sum('amount'), count=Count('pk'))}
        errors = 0
        for person in report['groups']['employee_uuid']:
            source = orders.get(person['employee_uuid'], {'total': 0, 'count': 0})
            errors += Decimal(person.get('value') or 0) != Decimal(source['total'] or 0) or (person.get('count') or 0) != source['count']
        results.append({'statistics_cpqc': report['metrics']['ad_cost'], 'ledger_cpqc': ledger['totals']['cpqc'],
                        'cpqc_equal': Decimal(report['metrics']['ad_cost'] or 0) == Decimal(ledger['totals']['cpqc'] or 0),
                        'sales_errors': errors})
    batches = CampaignCollection.objects.filter(connection__team_uuid__in=teams, telemetry__known_only=True)
    statuses = list(batches.values('status').annotate(count=Count('pk')))
    differences = CampaignCollectionItem.objects.filter(collection__in=batches, evidence__has_key='difference').exclude(evidence__difference='0').count()
    sent = json.loads(Path('/qa/webcake-sent.json').read_text())
    offset = sent['base'] * 10000
    inbox = WebcakeWebhookInbox.objects.filter(team_uuid__in=teams, display_id__startswith=str(sent['base']))
    received = {int(v)-offset for v in inbox.values_list('display_id', flat=True) if int(v)//10000 == sent['base']}
    failed = set()
    if Path('/qa/feed-errors.ndjson').exists():
        for line in Path('/qa/feed-errors.ndjson').read_text().splitlines():
            value = int(json.loads(line)['id'])
            if value//10000 == sent['base']:
                failed.add(value-offset)
    last = max(received | failed, default=0)
result = {'verification': 'domain read with synthetic scope, not final HTTP load acceptance',
          'teams': results, 'collections': statuses, 'source_money_mismatches': differences,
          'main_feed': {'attempted_through': last, 'durable_unique': len(received),
                        'missing_ids': sorted(set(range(1,last+1))-received)}}
Path('/qa/partial-reconciliation.json').write_text(json.dumps(result, default=str, indent=2))
print(json.dumps(result, default=str))
assert all(r['cpqc_equal'] and not r['sales_errors'] for r in results)
assert differences == 0
