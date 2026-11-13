"""Profile a scoped ledger read on the isolated clone; no mutations."""
import sys,json,time,cProfile,pstats
from pathlib import Path
from types import SimpleNamespace
sys.argv=['runtime','control'];exec(Path('/load/runtime.py').read_text())
from django.http import QueryDict
from crm_domain.campaign_costs import CostDetailsView
from crm_domain.report_snapshot import report_snapshot
from django.db import connection
from django.test.utils import CaptureQueriesContext
t=manifest['teams'][0];ctx=context(t['actor'],t['uuid'])
for label in ('cold','warm'):
 p=cProfile.Profile();at=time.monotonic()
 with report_snapshot(), CaptureQueriesContext(connection) as queries:
  p.enable();result=CostDetailsView().read(SimpleNamespace(query_params=QueryDict(f'team={t["uuid"]}&from={manifest["first"]}&to={manifest["day"]}'),auth=ctx));p.disable()
 with Path('/qa/cost-profile-'+label+'.txt').open('w') as f:pstats.Stats(p,stream=f).strip_dirs().sort_stats('cumulative').print_stats(25)
 print(label,round(time.monotonic()-at,3),result['totals'],flush=True)
 Path('/qa/cost-sql-'+label+'.json').write_text(json.dumps(sorted(queries.captured_queries,key=lambda q:float(q['time']),reverse=True)))
