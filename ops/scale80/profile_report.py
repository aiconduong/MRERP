"""Single synthetic report profile; no authorization bypass or published writes."""
import sys,json,time,cProfile,pstats,resource
from pathlib import Path
sys.argv=['runtime','control'];exec(Path('/load/runtime.py').read_text())
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.http import QueryDict
from crm_domain.cpqc import report_cpqc
t=manifest['teams'][0];ctx=context(t['actor'],t['uuid']);profile=cProfile.Profile();at=time.monotonic();cpu=time.process_time()
with CaptureQueriesContext(connection) as queries:
 profile.enable()
 result=report_cpqc(QueryDict(f'team={t["uuid"]}&from={manifest["first"]}&to={manifest["day"]}'),ctx)
 profile.disable()
summary={'wall_seconds':round(time.monotonic()-at,3),'cpu_seconds':round(time.process_time()-cpu,3),'queries':len(queries),'sql_seconds':round(sum(float(q['time']) for q in queries),3),'max_rss_kib':resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,'people':len(result['groups']['employee_uuid'])}
Path('/qa/report-profile.json').write_text(json.dumps(summary))
with Path('/qa/report-profile.txt').open('w') as f:pstats.Stats(profile,stream=f).strip_dirs().sort_stats('cumulative').print_stats(25)
print(json.dumps(summary),flush=True)
