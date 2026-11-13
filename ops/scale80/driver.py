"""100 native sessions with actual CRM report polls. No non-QA hosts accepted."""
import json,time,random,threading,concurrent.futures,urllib.request,urllib.error
from pathlib import Path
sessions=json.loads(Path('/qa/sessions.json').read_text());m=json.loads(Path('/qa/manifest.json').read_text());lock=threading.Lock();out=[]
def fetch(s,kind,path):
 at=time.monotonic();status=0;body={}
 try:
  with urllib.request.urlopen(urllib.request.Request('http://crm:8000'+path,headers={'Cookie':s['cookie']}),timeout=20) as r:
   status=r.status
   if kind in ('cpqc_poll','sales_poll','statistics'):
    payload=json.load(r)
    body={'version':payload.get('version'),'webcake_sales':{'version':(payload.get('webcake_sales') or {}).get('version')}}
   else:
    # Consume the entire real response without retaining/decoding a monthly
    # campaign table for every concurrent synthetic browser.
    while r.read(65536):pass
 except urllib.error.HTTPError as e:status=e.code
 except Exception:pass
 with lock:out.append((kind,status,round((time.monotonic()-at)*1000,2)))
 return body

def phase(users,seconds,label):
 global out
 out=[];wall_start=time.time();start=time.monotonic();end=start+seconds
 def browse(i):
  s=sessions[i];rng=random.Random(i);scope=f'team={s["team"]}&from={m["first"]}&to={m["day"]}'
  if i%4==0 and i<80:scope+='&employee='+s['employee']
  report='/api/v1/crm/reports/?report_source=facebook_sheet&'+scope
  version=fetch(s,'cpqc_poll','/api/v1/crm/reports/freshness/?'+scope).get('version')
  data=fetch(s,'statistics',report);web=(data.get('webcake_sales') or {}).get('version');next_web=time.monotonic()+2;next_fb=time.monotonic()+30;next_nav=time.monotonic()+rng.uniform(5,15)
  while time.monotonic()<end and not Path('/qa/stop').exists():
   now=time.monotonic();reload=False
   if now>=next_web:
    current=fetch(s,'sales_poll','/api/v1/crm/reports/webcake-version/?'+scope).get('version');next_web=time.monotonic()+2
    if web and current!=web:reload=True
    web=current
   if now>=next_fb:
    current=fetch(s,'cpqc_poll','/api/v1/crm/reports/freshness/?'+scope).get('version');next_fb=time.monotonic()+30
    if version and current!=version:reload=True
    version=current
   if reload:fetch(s,'statistics_update',report)
   if now>=next_nav:
    kind,path=rng.choice([('campaign','/api/v1/crm/campaigns/report/?'),('costs','/api/v1/crm/campaigns/cost-details/?')]);fetch(s,kind,path+scope);next_nav=time.monotonic()+rng.uniform(5,15)
   time.sleep(.1)
 with concurrent.futures.ThreadPoolExecutor(max_workers=users) as pool:
  pending={pool.submit(browse,i) for i in range(users)}
  while pending:
   done,pending=concurrent.futures.wait(pending,timeout=30)
   for future in done:future.result()
   with lock:progress=list(out)
   times=sorted(r[2] for r in progress)
   Path('/qa/http-progress.json').write_text(json.dumps({'phase':label,'elapsed':round(time.monotonic()-start,1),'requests':len(times),'errors':sum(r[1]!=200 for r in progress),'p95_ms':times[min(len(times)-1,int(len(times)*.95))] if times else None}))
 def summary(rows):
  vals=sorted(v[2] for v in rows);return {'requests':len(rows),'errors':sum(v[1]!=200 for v in rows),'p95_ms':vals[min(len(vals)-1,int(len(vals)*.95))] if vals else None,'statuses':{str(s):sum(v[1]==s for v in rows) for s in set(v[1] for v in rows)}}
 elapsed=time.monotonic()-start;wall=time.time()-wall_start
 Path('/qa/'+label+'-requests.json').write_text(json.dumps(out))
 result={'users':users,'label':label,'elapsed':round(elapsed,2),'wall_elapsed':round(wall,2),'interrupted':elapsed<seconds or abs(wall-elapsed)>10,'total':summary(out),'endpoints':{k:summary([v for v in out if v[0]==k]) for k in {v[0] for v in out}}}
 print(json.dumps(result),flush=True);return result
if __name__=='__main__':
 while not Path('/qa/load-start').exists() and not Path('/qa/stop').exists():time.sleep(1)
 results=[]
 for count,seconds,label in [(25,60,'ramp'),(100,900,'50ads'),(100,900,'80reload')]:
  if Path('/qa/stop').exists():break
  Path('/qa/load-phase').write_text(label);r=phase(count,seconds,label);results.append(r);Path('/qa/load-results.json').write_text(json.dumps(results,indent=2))
 Path('/qa/load-done').write_text('done')
