"""Normal synthetic webhooks and duplicate deliveries; no real page/credential."""
import json,time,urllib.request,urllib.error
from pathlib import Path
from datetime import datetime,timezone
m=json.loads(Path('/qa/manifest.json').read_text());c=json.loads(Path('/qa/webcake.json').read_text());n=0;base=int(time.time());stats={'accepted':0,'duplicates_sent':0,'errors':0,'per_person':{},'base':base}
while not Path('/qa/load-start').exists() and not Path('/qa/stop').exists():time.sleep(1)
while not Path('/qa/stop').exists() and not Path('/qa/load-done').exists():
 p=m['people'][n%80];n+=1
 body={'display_id':base*10000+n,'inserted_at':datetime.now(timezone.utc).isoformat(),'location':f'https://example.com/preview/{p["page"]}/','full_name':'Synthetic scale QA','phone_number':f'09{(base+n)%100000000:08d}','status':0,'total_price':10000,'shipping_fee':0}
 def send():
  req=urllib.request.Request('http://crm:8000/api/v1/crm/webcake-test/receive/',data=json.dumps(body).encode(),headers={'Content-Type':'application/json','Authorization':'Bearer '+c['token']})
  with urllib.request.urlopen(req,timeout=20) as r:return r.status
 try:
  status=send();assert status in (200,202)
  stats['accepted']+=1;stats['per_person'][p['uuid']]=stats['per_person'].get(p['uuid'],0)+1
  if n%10==0:assert send()==200;stats['duplicates_sent']+=1
 except Exception as e:
  stats['errors']+=1
  with Path('/qa/feed-errors.ndjson').open('a') as f:f.write(json.dumps({'id':body['display_id'],'error':type(e).__name__,'status':getattr(e,'code',None)})+'\n')
 Path('/qa/webcake-sent.json').write_text(json.dumps(stats));time.sleep(.5)
print(json.dumps({k:v for k,v in stats.items() if k!='per_person'}),flush=True)
