"""Write-side month boundary; historical report reads are unrestricted."""
from datetime import date
from zoneinfo import ZoneInfo
from django.utils import timezone
from django.db import transaction
from django.db.models import Q
from rest_framework.exceptions import ValidationError
LOCAL = ZoneInfo('Asia/Ho_Chi_Minh')
CODE = 'period_closed'
MESSAGE = 'Chỉ cập nhật tháng hiện tại'

def bounds(now=None):
    today=(now or timezone.now()).astimezone(LOCAL).date()
    return today.replace(day=1),today

def allowed(start,end,now=None):
    first,today=bounds(now)
    start=date.fromisoformat(str(start));end=date.fromisoformat(str(end))
    return first<=start<=end and end.year==today.year and end.month==today.month

def require_current(start,end):
    if not allowed(start,end):
        raise ValidationError({'code':CODE,'detail':MESSAGE})

@transaction.atomic
def stop_closed():
    from .models import CampaignCollection,CampaignReset,CampaignSchedule,WriteLock,Audit,FacebookFetch
    WriteLock.objects.get_or_create(pk=1)
    WriteLock.objects.select_for_update().get(pk=1)
    first,today=bounds()
    last=date(today.year,today.month,__import__('calendar').monthrange(today.year,today.month)[1])
    outside=Q(date_from__lt=first)|Q(date_to__gt=last)|Q(date_from__gt=last)|Q(date_to__lt=first)
    batches=list(CampaignCollection.objects.select_for_update().filter(outside).exclude(status__in=['complete','cancelled','expired']))
    ids=[b.pk for b in batches]
    for b in batches:
        b.status='cancelled';b.error_code=CODE;b.retry_at=None;b.lease_id=None;b.lease_until=None;b.save()
        Audit.objects.create(actor_uuid=b.actor_uuid,action='campaign.period_closed',kind='campaign',object_uuid=b.pk,reason=MESSAGE)
    jobs=CampaignReset.objects.filter(outside|Q(campaigncollectionitem__collection_id__in=ids),status__in=['queued','running','ready','held'])
    count=jobs.update(status='failed',error_code=CODE,finished_at=timezone.now())
    count+=FacebookFetch.objects.filter(outside,status__in=['queued','running']).update(status='failed',error_code=CODE,finished_at=timezone.now())
    for s in CampaignSchedule.objects.select_for_update().all():
        changed=[]
        for attr in ['collection','deferred_collection']:
            b=getattr(s,attr)
            if b and not allowed(b.date_from,b.date_to):
                setattr(s,attr,None);changed.append(attr)
        if s.priority_from and (not s.priority_to or not allowed(s.priority_from,s.priority_to)):
            s.priority_from=s.priority_to=None;changed+=['priority_from','priority_to']
        if changed:
            s.state='waiting' if s.enabled else 'disabled';s.error_code='';s.next_run_at=timezone.now() if s.enabled else None
            s.save(update_fields=changed+['state','error_code','next_run_at'])
    return {'collections':len(ids),'jobs':count}
