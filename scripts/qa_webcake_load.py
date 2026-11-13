"""Synthetic local HTTP load; isolated PostgreSQL test DB, no real Webcake/ERP calls.

Run in a disposable Docker container with /app CRM source and /results writable.
Gateway companion must point crm-backend alias at this QA container, never live CRM.
"""
import os
import sys
import json
import time
import random
import threading
import statistics
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from decimal import Decimal
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from uuid import uuid4
from unittest.mock import patch

sys.path.insert(0, '/app')
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'crm_config.settings')
os.environ['WEBCAKE_BLACKLIST_PATH'] = '/tmp/qa-blacklist.json'
import django
django.setup()
from django.conf import settings
from django.test.utils import setup_databases, teardown_databases
from django.core.servers.basehttp import ThreadedWSGIServer, WSGIRequestHandler
from django.core.wsgi import get_wsgi_application
from django.db import close_old_connections, connections
from django.db.models import Sum, Count
from django.utils import timezone
from crm_domain.models import WebcakeWebhookInbox as Inbox, WebcakeReportOrder as Report, Order
from crm_domain.webcake_webhook import process_pending


def distribution(values):
    values = sorted(values)
    if not values: return {}
    return {key: round(value, 3) for key, value in {
        'mean': statistics.mean(values), 'p50': values[len(values)//2],
        'p95': values[min(len(values)-1, int(len(values)*.95))], 'max': values[-1]}.items()}


class QuietHandler(WSGIRequestHandler):
    def log_message(self, *args): pass


def main():
    if os.getenv('CRM_DB_HOST') != 'cpqc-scope-qa-db' or os.getenv('CRM_ENV') != 'test':
        raise RuntimeError('QA database and environment required')
    settings.DATABASES['default'].setdefault('TEST', {})['NAME'] = 'test_webcake_load_20261105'
    db = setup_databases(verbosity=0, interactive=False)
    Path('/tmp/qa-blacklist.json').write_text(json.dumps({'version':1,'entries':[
        {'phone':f'099{i:08d}','blocked':True,'reason':'Synthetic QA'} for i in range(1000)]}))
    pages, credentials, contexts = [], [], {}
    for account in range(20):
        team, employee, actor = str(uuid4()), str(uuid4()), str(uuid4())
        credential={'id':f'qa-{account}', 'enabled':True, 'token':f'synthetic-{account}-'+'x'*48,'page_ids':[]}
        for index in range(2):
            page=str(uuid4()); credential['page_ids'].append(page)
            pages.append({'enabled':True,'publish_enabled':True,'verified_form_submitted':True,
                'source_timezone':'Asia/Ho_Chi_Minh','product':'Synthetic shared product','organization_id':'qa-load',
                'actor_uuid':actor,'team_uuid':team,'location':f'https://example.com/preview/{page}/',
                'report_binding':{'employee_uuid':employee,'employee_code':f'QA{account:02}', 'page_id':page,
                    'currency':'VND','price_mode':'source','verified_page_currency':'VND',
                    'date_from':'2026-01-01','new_orders_from':'2026-01-01T00:00:00Z'}})
        contexts[actor]={'role':'leader','teams':[{'uuid':team}], 'employees':[{'uuid':employee,'team_uuid':team}]}
        credentials.append(credential)
    config={'enabled':True,'token':'legacy-synthetic-'*4,'webhook_connections':credentials,
        'report_webhook':{**pages[0],'additional_pages':pages[1:]}}
    def authorize(c):
        time.sleep(.02)  # Explicit simulated ERP RTT; no real employee or permission mutation.
        return contexts[c['actor_uuid']]
    stop=threading.Event(); worker_errors=[]
    def worker():
        while not stop.is_set():
            close_old_connections()
            try: process_pending(config)
            except Exception as exc: worker_errors.append(type(exc).__name__)
            stop.wait(1)  # Matches current management command batch=20 / pause=1s.
        connections.close_all()
    expected={}; sequence=0; evidence=[]
    def scenario(name, amount, concurrency, copies, url):
        nonlocal sequence
        deliveries=[]; expected_ids=set(); placed=timezone.now().isoformat()
        for _ in range(amount):
            sequence+=1; account=sequence%20; page_index=account*2+(sequence//20)%2
            page=pages[page_index]; price=10000*(account+1)
            payload={'display_id':sequence,'location':page['location'],'inserted_at':placed,'status':'New form',
                'full_name':'SYNTHETIC LOAD','phone_number':f'08{sequence:09d}', 'total_price':price,'shipping_fee':0}
            expected_ids.add(str(sequence))
            deliveries.extend([(account,payload,price)]*copies)
        random.Random(42).shuffle(deliveries)
        durations=[]; statuses=Counter(); ack_ids=set(); lock=threading.Lock()
        def send(item):
            account,payload,price=item; started=time.perf_counter()
            request=Request(url,data=json.dumps(payload).encode(),method='POST',headers={
                'Content-Type':'application/json','Authorization':'Bearer '+credentials[account]['token']})
            code=0
            try:
                with urlopen(request,timeout=25) as response:
                    code=response.status; response.read()
            except HTTPError as exc: code=exc.code;exc.read()
            except Exception: code=0
            with lock:
                durations.append(time.perf_counter()-started);statuses[code]+=1
                if code in (200,202): ack_ids.add(str(payload['display_id']))
        started=time.perf_counter()
        with ThreadPoolExecutor(max_workers=concurrency) as pool: list(pool.map(send,deliveries))
        send_seconds=time.perf_counter()-started
        deadline=time.monotonic()+180
        while Inbox.objects.filter(display_id__in=expected_ids,state='pending',next_attempt_at__isnull=False).exists():
            if time.monotonic()>deadline: break
            time.sleep(.25)
        rows=list(Inbox.objects.filter(display_id__in=expected_ids))
        saved_ids={r.display_id for r in rows}
        ledger=Report.objects.filter(source__display_id__in=expected_ids)
        got={r['binding__employee_code']:(r['n'],str(r['total'])) for r in ledger.values('binding__employee_code').annotate(n=Count('pk'),total=Sum('amount'))}
        wanted={}
        for source_id in saved_ids:
            account=int(source_id)%20; code=f'QA{account:02}';count,money=wanted.get(code,(0,Decimal(0)))
            wanted[code]=(count+1,money+10000*(account+1))
        wanted={k:(n,str(v.quantize(Decimal('.01')))) for k,(n,v) in wanted.items()}
        result={'name':name,'accounts':20,'pages':40,'unique_sent':amount,'requests':len(deliveries),
            'concurrency':concurrency,'status_counts':dict(statuses),'send_seconds':round(send_seconds,3),
            'requests_per_second':round(len(deliveries)/send_seconds,2), 'response_seconds':distribution(durations),
            'drained_seconds':round(time.perf_counter()-started,3),
            'received_unique':len(rows),'accepted_unique':sum(r.state=='accepted' for r in rows),
            'never_received':len(expected_ids-saved_ids),'acknowledged_but_missing':len(ack_ids-saved_ids),
            'ledger_rows':ledger.count(),'canonical_orders':ledger.filter(order__isnull=False).count(),
            'money':str(ledger.aggregate(total=Sum('amount'))['total']), 'employee_totals_match':got==wanted,
            'states':dict(Counter((r.state+':'+r.reason) for r in rows)),
            'processing_seconds':distribution([(r.processed_at-r.received_at).total_seconds() for r in rows if r.processed_at]),
            'receive_count_sum':sum(r.receive_count for r in rows), 'worker_errors':list(worker_errors)}
        evidence.append(result)
        Path('/results/results.json').write_text(json.dumps(evidence,indent=2))
        print(json.dumps(result),flush=True)
        assert not (ack_ids-saved_ids), 'Acknowledged receipt missing from durable inbox'
        assert got == wanted, 'Per-employee revenue mismatch'
        assert result['ledger_rows'] == result['accepted_unique'] == result['canonical_orders'], 'Projection mismatch'
        assert not worker_errors, 'Worker errors occurred'
        if name.startswith('backend-') or os.getenv('QA_REQUIRE_ALL') == '1':
            assert saved_ids == expected_ids and result['accepted_unique'] == amount, 'Backend lost or stalled orders'
            assert result['receive_count_sum'] == len(deliveries), 'Delivery count mismatch'
    with patch('crm_domain.webcake_test.config',return_value=config), patch('crm_domain.webcake_sync.authorize',side_effect=authorize):
        server=ThreadedWSGIServer(('0.0.0.0',8000),QuietHandler,allow_reuse_address=True)
        server.set_app(get_wsgi_application())
        threading.Thread(target=server.serve_forever,daemon=True).start()
        thread=threading.Thread(target=worker);thread.start()
        try:
            if os.getenv('QA_GATEWAY_ONLY') != '1':
                for n, concurrency in [(100,5),(300,20),(600,50)]:
                    scenario(f'backend-{concurrency}',n,concurrency,2,'http://127.0.0.1:8000/api/v1/crm/webcake-test/receive/')
            scenario('gateway-current',100,20,int(os.getenv('QA_DELIVERY_COPIES','1')),
                     'http://webcake-load-gateway:8080/api/v1/crm/webcake-test/receive/')
        finally:
            stop.set();thread.join(timeout=30);server.shutdown()
            connections.close_all();teardown_databases(db,verbosity=0)


if __name__=='__main__': main()
