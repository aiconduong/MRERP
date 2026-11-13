"""QA adapter only: real jobs/publication/identity, simulated external Meta/Webcake."""
import os,sys,json,time
from pathlib import Path
from types import SimpleNamespace
sys.path.insert(0,'/app');os.environ.setdefault('DJANGO_SETTINGS_MODULE','crm_config.settings')
import django
django.setup()
from django.conf import settings
assert settings.DATABASES['default']['NAME']=='qa_crm' and os.getenv('CRM_DB_HOST')=='db'
from redis import Redis
redis=Redis.from_url(os.environ['CRM_REDIS_URL'])
manifest=json.loads(Path('/qa/manifest.json').read_text());people={p['uuid']:p for p in manifest['people']};accounts={a['id']:a for a in manifest['accounts']}
def source():return json.loads(Path('/qa/source.json').read_text())
class Meta:
 def __init__(self,deadline=None,expected_revision=None,**kwargs):
  self.revision='a'*64;self.request_count=0;self.page_count=0;self.operation_seconds={};self.source_metrics={};self.fetch_period=None
 def record(self,kind):
  self.request_count+=1;redis.incr('qa:meta:'+kind);time.sleep(.05)
 def verify_read_only(self):self.record('verify');return {'revision':self.revision}
 def get(self,account,params=None):
  if account not in accounts:raise RuntimeError('QA account required')
  self.record('account');redis.hincrby('qa:account_fetches',account,1)
  return {'id':account,'name':account,'currency':'USD','timezone_name':'Asia/Ho_Chi_Minh'}
 def pages(self,path,params):
  from datetime import date,timedelta
  from crm_domain.facebook_client import MetaError
  account=path.split('/')[0];a=accounts[account];current=source();period=json.loads(params['time_range'])
  start=date.fromisoformat(period['since']);end=date.fromisoformat(period['until']);key='qa:active:'+account
  if redis.incr(key)>1:redis.incr('qa:overlapping_fetches')
  try:
   for offset in range((end-start).days+1):
    day=start+timedelta(days=offset)
    for n in range(current.get('campaign_count',200)):
     if n%50==0:self.record('page');self.page_count+=1
     if n==100 and current.get('fail_account')==account and redis.set('qa:fault:'+str(current['version']),1,nx=True):raise MetaError('network')
     p=people[a['people'][n%len(a['people'])]]
     if current.get('active_count',80)==50 and not p['ads']:continue
     yield {'account_id':account.removeprefix('act_'),'campaign_id':str(n+1),'campaign_name':f'{p["code"]} - VIT - QA product {n%20}','date_start':str(day),'date_stop':str(day),'spend':current['spend'],'website_leads':'1','account_currency':'USD'}
  finally:redis.decr(key)
def context(actor,team):
 from crm_domain.identity import fetch_context
 sessions=json.loads(Path('/qa/sessions.json').read_text());s=next(s for s in sessions if s['employee']==str(actor) and s['leader'])
 ctx=fetch_context(SimpleNamespace(headers={'Cookie':s['cookie']},method='GET'))
 assert str(team) in {t['uuid'] for t in ctx['teams']}
 return ctx
import crm_domain.campaigns as campaigns,crm_domain.facebook_client as fb,crm_domain.reader_client as reader,crm_domain.campaign_collection as collection
for module in [campaigns,fb,reader,collection]:module.MetaClient=Meta
import crm_domain.automation_context as automation
import crm_domain.campaign_schedule as schedule
import crm_domain.webcake_sync as websync
import crm_domain.webcake_test as webtest
automation.automation_context=context;schedule.automation_context=context
websync.authorize=lambda c:context(c['actor_uuid'],c['team_uuid'])
webtest.config=lambda:json.loads(Path('/qa/webcake.json').read_text())
from crm_config.celery import app
app.conf.beat_schedule={k:v for k,v in app.conf.beat_schedule.items() if k!='crm-source-retention'}
mode=sys.argv[1]
if mode=='web':
 from django.core.wsgi import get_wsgi_application
 from gunicorn.app.base import BaseApplication
 class Server(BaseApplication):
  def load_config(self):
   for k,v in {'bind':'0.0.0.0:8000','workers':4,'threads':int(os.environ.get('QA_HTTP_THREADS','2')),'timeout':60,'accesslog':None}.items():self.cfg.set(k,v)
  def load(self):return get_wsgi_application()
 Server().run()
elif mode=='worker':app.worker_main(['worker','--loglevel=WARNING','--concurrency=2'])
elif mode=='beat':app.start(['beat','--loglevel=WARNING','--schedule=/tmp/qa-beat'])
elif mode=='webcake':
 from crm_domain.webcake_webhook import process_pending
 from django.db import close_old_connections
 while not Path('/qa/stop').exists():
  close_old_connections()
  try:process_pending(webtest.config())
  except Exception as e:
   with Path('/qa/worker-errors.log').open('a') as f:f.write('webcake:'+type(e).__name__+'\n')
  time.sleep(1)
elif mode=='control':pass
else:raise ValueError('Unknown QA mode')
