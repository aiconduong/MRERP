"""100 independent HTTP sessions, cloned actors; no production URLs accepted."""
import concurrent.futures,json,time,random,threading,urllib.request,urllib.error,os
from pathlib import Path
sessions=json.loads(Path('/qa/sessions.json').read_text())
lock=threading.Lock()
for attempt in range(30):
    try:
        ready=urllib.request.Request('http://crm:8000/api/v1/crm/context/',headers={'Cookie':sessions[0]['cookie']})
        with urllib.request.urlopen(ready,timeout=5) as response:
            assert response.status==200
        break
    except Exception:
        if attempt==29:raise RuntimeError('QA API not ready before load') from None
        time.sleep(1)
def phase(users,seconds):
    start=time.monotonic();end=start+seconds;results=[]
    def user(i):
        rng=random.Random(i);session=sessions[i];team=session['team']
        paths=[('report',f'http://crm:8000/api/v1/crm/performance/?team={team}&month=2026-10'),
            ('campaign',f'http://crm:8000/api/v1/crm/campaigns/report/?team={team}&from=2026-10-01&to=2026-10-15'),
            ('costs',f'http://crm:8000/api/v1/crm/campaigns/cost-details/?team={team}&from=2026-10-01&to=2026-10-15'),
            ('session','http://erp:8000/api/v1/auth/session/')]
        while time.monotonic()<end and not Path('/qa/stop').exists():
            kind,url=rng.choices(paths,weights=[4,3,2,1])[0];at=time.monotonic();status=0
            try:
                req=urllib.request.Request(url,headers={'Cookie':session['cookie']})
                with urllib.request.urlopen(req,timeout=20) as response:
                    body=json.load(response);status=response.status
                    if not isinstance(body,dict):status=998
            except urllib.error.HTTPError as error:status=error.code
            except Exception:status=0
            with lock:results.append((kind,status,round((time.monotonic()-at)*1000,2)))
            time.sleep(rng.uniform(1,3))
    with concurrent.futures.ThreadPoolExecutor(max_workers=users) as pool:list(pool.map(user,range(users)))
    def summary(rows):
        values=sorted(r[2] for r in rows)
        return {'requests':len(rows),'p95_ms':values[min(len(values)-1,int(len(values)*.95))] if values else None,
                'errors':sum(r[1]!=200 for r in rows),'statuses':{str(s):sum(r[1]==s for r in rows) for s in set(r[1] for r in rows)}}
    result={'users':users,'elapsed_seconds':round(time.monotonic()-start,1),'total':summary(results),
        'endpoints':{k:summary([r for r in results if r[0]==k]) for k in set(r[0] for r in results)}}
    print(json.dumps(result),flush=True)
    return result
all_results=[]
for users,seconds in json.loads(os.getenv('LOAD_PHASES','[[1,10],[25,45],[50,45],[100,120]]')):
    if Path('/qa/stop').exists():break
    result=phase(users,seconds);all_results.append(result)
    Path('/qa/results.json').write_text(json.dumps(all_results,indent=2))
    if result['total']['errors'] or result['total']['p95_ms']>5000:
        Path('/qa/load_failed').write_text('Ramp stopped on error or p95 > 5s')
        break
