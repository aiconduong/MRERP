"""Selective scheduling over the existing reader and immutable publication path."""
from datetime import datetime, timedelta, time
from decimal import Decimal
from zoneinfo import ZoneInfo
from django.db import transaction
from django.db.models import F, Max
from django.utils import timezone
from .models import (CampaignCollection, CampaignCollectionItem, CampaignCoverage, CampaignDay)

LOCAL = ZoneInfo('Asia/Ho_Chi_Minh')
# User-confirmed 17/11/2026: nine Vietnam-time slots; 19/11/2026: add 08:00, 10:00, 14:00, 16:00 and
# move 13:00 to 13:30. 23:50 is the last word on a day before the month lock (most accounts are UTC+8,
# their day ends at 23:00 VN).
SLOTS = (time(3), time(7, 30), time(8), time(9), time(10), time(11), time(13, 30), time(14), time(15), time(16),
         time(17), time(20), time(23, 50))
# Yesterday is refreshed at the first slot and at 20:00; 23:50 stays short (today only).
REFRESH_YESTERDAY = (time(3), time(20))


def current_slot(now):
    """Latest slot already started today (Vietnam time), or None before the first one."""
    clock = now.astimezone(LOCAL).time().replace(tzinfo=None)
    return max((s for s in SLOTS if s <= clock), default=None)


def label(slot):
    return slot.strftime('%H:%M')


@transaction.atomic
def record_evidence(item_id, values, additive=False):
    item=CampaignCollectionItem.objects.select_for_update().get(pk=item_id)
    update={k:(item.evidence.get(k,[])+v if isinstance(v,list) else float(item.evidence.get(k,0))+v) for k,v in values.items()} if additive else values
    item.evidence={**item.evidence,**update}
    item.save(update_fields=['evidence'])


def audit_quiet_until(now):
    """ADR-0078: audits neither start nor continue this close to the next slot."""
    import os
    if os.getenv('FACEBOOK_CPQC_RUN_READ', '0') != '1':
        return now
    try:
        minutes = max(0, min(120, int(os.getenv('FACEBOOK_AUDIT_QUIET_MINUTES', '30'))))
    except ValueError:
        minutes = 30
    return now + timedelta(minutes=minutes)


def next_slot(now):
    local = now.astimezone(LOCAL)
    for slot in SLOTS:
        candidate = datetime.combine(local.date(), slot, LOCAL)
        if candidate > now:
            return candidate
    return datetime.combine(local.date()+timedelta(days=1), SLOTS[0], LOCAL)


def inventory(accounts, today):
    """Zero is evidence only with complete published coverage on all seven days."""
    ids = [a.pk for a in accounts]
    first, last = today-timedelta(days=7), today-timedelta(days=1)
    covered = {}
    for aid, day in CampaignCoverage.objects.filter(account_id__in=ids, date__range=(first,last), reset__status='complete').values_list('account_id','date'):
        covered.setdefault(aid,set()).add(day)
    active = set(CampaignDay.objects.filter(reset__account_id__in=ids, date__range=(first,today), spend__gt=0,
        reset__campaigncoverage__date=F('date'), reset__campaigncoverage__account_id=F('reset__account_id')).values_list('reset__account_id',flat=True))
    return {a.pk: ('recent_spend' if a.pk in active else 'unknown_history' if len(covered.get(a.pk,set()))<7 else 'rotation') for a in accounts}


def build_batch(row, ctx, now, *, force_full=False):
    from .campaigns import accounts_in_scope
    from .campaign_collection import dispatch
    accounts = list(accounts_in_scope(ctx,str(row.connection.team_uuid)).order_by('account_id'))
    if not accounts:
        raise ValueError('No scoped accounts')
    today = now.astimezone(LOCAL).date()
    started = current_slot(now)
    hour = started or SLOTS[0]
    slot = SLOTS.index(hour)
    reasons = inventory(accounts,today)
    due = force_full or not row.next_run_at or row.next_run_at <= now
    chosen = []
    # Retry missing recent snapshots at the next slot, including rotation accounts.
    failed = CampaignCollectionItem.objects.filter(
        collection__connection=row.connection, collection__status='partial',
        job__status='failed', job__finished_at__gte=datetime.combine(today-timedelta(days=1), time(), LOCAL),
    )
    if due:
        recent = today-timedelta(days=1)
        retry_starts = {}
        for failure in failed.filter(date_to__gte=recent).select_related('job'):
            start = max(failure.date_from or failure.job.date_from, recent)
            expected = (failure.date_to - start).days + 1
            refreshed = CampaignCoverage.objects.filter(
                account_id=failure.account_id, date__range=(start, failure.date_to),
                reset__status='complete', reset__fetched_at__gt=failure.job.finished_at,
            ).count()
            if refreshed < expected:
                retry_starts[failure.account_id] = min(start, retry_starts.get(failure.account_id, start))
        # Slots already missed today are folded into this sweep; no replay storm.
        for i,a in enumerate(accounts):
            retry_start = retry_starts.get(a.pk)
            if force_full or retry_start is not None or reasons[a.pk]!='rotation' or i % len(SLOTS) <= slot:
                # Skip a rotation account already checked today, but refresh priority at every slot.
                checked = CampaignCoverage.objects.filter(account=a,date=today,reset__fetched_at__gte=datetime.combine(today,time(),LOCAL)).exists()
                if reasons[a.pk]=='rotation' and checked and not force_full and retry_start is None:
                    continue
                end = min(today,now.astimezone(ZoneInfo(a.timezone)).date())
                start = min(end,today-timedelta(days=1)) if force_full or hour in REFRESH_YESTERDAY or reasons[a.pk]=='rotation' else end
                if retry_start is not None:
                    start = min(start, retry_start)
                reason = 'retry_account' if retry_start is not None else reasons[a.pk]
                chosen.append((a,start,end,0 if reason!='rotation' else 1,reason))
        kind = 'full' if force_full else 'slot'
    elif row.next_run_at <= audit_quiet_until(now):
        return None  # ADR-0078: leave the Meta usage budget to the coming slot.
    else:
        # Yesterday is a required daily sweep; older coverage is rechecked on a seven-day rolling basis.
        first = today.replace(day=1)
        periods = [(today-timedelta(days=1),today-timedelta(days=1),'daily_audit')]
        cursor = first
        while cursor < today-timedelta(days=1):
            end = min(cursor+timedelta(days=6),today-timedelta(days=2))
            periods.append((cursor,end,'history_audit'));cursor=end+timedelta(days=1)
        for start,end,kind in periods:
            threshold = datetime.combine(today,time(),LOCAL) if kind=='daily_audit' else now-timedelta(days=7)
            slot_started = datetime.combine(today, started or time(0), LOCAL)
            deferred = set(failed.filter(
                job__finished_at__gte=slot_started, date_from__lte=end, date_to__gte=start,
            ).values_list('account_id', flat=True))
            for a in accounts:
                if a.pk in deferred:
                    continue
                # An idle (rotation) account is read once a day by its rotation slot, which already
                # covers yesterday and today; a second daily read of yesterday only spends Meta quota.
                # Any spend found moves it to recent_spend, and then this daily check applies again.
                if kind == 'daily_audit' and reasons.get(a.pk) == 'rotation':
                    continue
                count = CampaignCoverage.objects.filter(account=a,date__range=(start,end),reset__status='complete',reset__fetched_at__gte=threshold).count()
                if count < (end-start).days+1:
                    chosen.append((a,start,end,2,kind))
                    # Small bounded background units yield to the next scheduled slot.
                    if len(chosen)==4:break
            if chosen:break
        if not chosen:return None
    chosen = [(a,max(start,today.replace(day=1)),min(end,now.astimezone(ZoneInfo(a.timezone)).date()),priority,reason) for a,start,end,priority,reason in chosen if min(end,now.astimezone(ZoneInfo(a.timezone)).date()) >= max(start,today.replace(day=1))]
    if not chosen:
        row.next_run_at=next_slot(now);row.save(update_fields=['next_run_at']);return None
    batch=CampaignCollection.objects.create(connection=row.connection,actor_uuid=row.actor_uuid,
        revision=row.connection.revision,source_revision=row.connection.source_revision,
        date_from=min(v[1] for v in chosen),date_to=max(v[2] for v in chosen),selective=True,
        telemetry={'kind':kind,'slot':label(hour),'total_accounts':len(accounts),'priority_expected':sum(v[3]==0 for v in chosen)})
    CampaignCollectionItem.objects.bulk_create([CampaignCollectionItem(collection=batch,account=a,date_from=start,date_to=end,priority=priority,evidence={'reason':reason}) for a,start,end,priority,reason in chosen])
    row.collection=batch;row.collection_kind=kind;row.last_run_at=now;row.state='collecting';row.error_code=''
    if due:row.next_run_at=next_slot(now)
    row.save(update_fields=['collection','collection_kind','last_run_at','next_run_at','state','error_code'])
    transaction.on_commit(lambda:dispatch(batch.pk))
    return batch


@transaction.atomic
def reconcile_and_publish(batch, ctx):
    """Rollback one account if source and stored campaign/date amounts differ."""
    from .campaigns import publish_ready
    from .facebook_client import MetaClient
    from .campaigns import accounts_in_scope, cooldown
    import time as clock
    from .current_month import require_current
    require_current(batch.date_from,batch.date_to)
    items=list(batch.items.filter(job__status='ready').select_related('job','account'))
    if not items:return
    publication_started=clock.monotonic()
    publication_wall_started=timezone.now()
    connection=batch.connection
    connection.refresh_from_db()
    if connection.revision != batch.revision or connection.source_revision != batch.source_revision:
        raise ValueError('Source revision changed')
    if set(batch.items.values_list('account_id',flat=True)) - set(accounts_in_scope(ctx,str(connection.team_uuid)).values_list('pk',flat=True)):
        raise ValueError('Source scope changed')
    from .facebook_tokens import account_source, team_cooldown, verify_sources
    if team_cooldown(connection):
        return
    # ADR-0124: one read-only check per token of the batch's jobs (Token 1 when all accounts use it).
    tokens={(account_source(i.account)[0],i.job.source_revision) for i in items}
    source_metrics={}
    for verifier in verify_sources(tokens,MetaClient,150):
        for key,value in getattr(verifier,'source_metrics',{}).items():
            source_metrics[key]=max(source_metrics.get(key,0),value) if key == 'max_interval_seconds' else source_metrics.get(key,0)+value
    for item in items:
        with transaction.atomic():
            # Caller holds the connection/global locks; shared publication uses the same order.
            job=item.job
            source={k:Decimal(str(v)) for k,v in job.payload.get('spend',{}).items()}
            if any(not v.is_finite() or v<0 for v in source.values()):raise ValueError('Invalid source money')
            started=timezone.now()
            result=publish_ready(job,ctx,batch_source_revision=batch.source_revision,employee_scope=batch.telemetry.get('employee') if batch.telemetry.get('kind')=='employee_day' and not batch.telemetry.get('shared_scope') else None)
            if result.status_code!=200:raise ValueError('Publication refused')
            stored={f'{r.campaign_id}:{r.date}':r.spend for r in CampaignDay.objects.filter(reset=job)}
            if {k:v for k,v in source.items() if v} != {k:v for k,v in stored.items() if v}:
                raise ValueError('Source reconciliation mismatch')
            record_evidence(item.pk, {'source_total':str(sum(source.values(),Decimal(0))),
                'stored_total':str(sum(stored.values(),Decimal(0))),'currency':job.currency,
                'difference':'0','rows':len(stored),'checked_at':timezone.now().isoformat(),
                'publication_seconds':round((timezone.now()-started).total_seconds(),3)})
    # Credential verification after writing rolls back the enclosing transaction on failure.
    for verifier in verify_sources(tokens,MetaClient,150):
        for key,value in getattr(verifier,'source_metrics',{}).items():
            source_metrics[key]=max(source_metrics.get(key,0),value) if key == 'max_interval_seconds' else source_metrics.get(key,0)+value
    for key,value in source_metrics.items():
        previous=float(batch.telemetry.get('publication_source_'+key,0))
        batch.telemetry['publication_source_'+key]=round(max(previous,value) if key == 'max_interval_seconds' else previous+value,3)
    batch.telemetry={**batch.telemetry,'publication_seconds':round(float(batch.telemetry.get('publication_seconds',0))+clock.monotonic()-publication_started,3),
        'publication_intervals':batch.telemetry.get('publication_intervals',[])+[[publication_wall_started.isoformat(),timezone.now().isoformat()]]}
    require_current(batch.date_from,batch.date_to)
    batch.save(update_fields=['telemetry'])


def in_slot_window(when):
    """A retry inside the hour after a slot keeps its time (same as before, per slot)."""
    local = when.astimezone(LOCAL)
    return any(datetime.combine(local.date(), s, LOCAL) <= local < datetime.combine(local.date(), s, LOCAL)+timedelta(hours=1)
               for s in SLOTS)


def tick(row,ctx,now):
    from .campaign_collection import OPEN, dispatch, isolated_failure
    from .campaigns import accounts_in_scope
    batch=row.collection
    if row.next_run_at and row.next_run_at > now and not in_slot_window(row.next_run_at):
        row.next_run_at = next_slot(now)
        row.save(update_fields=['next_run_at'])
    # An employee refresh can resume a manual collection after replacing the
    # schedule's pointer. Reattach only the same owner's compatible collection
    # at a safe boundary, so the existing handover can preserve its checkpoints.
    # Otherwise the collector yields to an overdue slot while the slot waits
    # for that detached collector forever.
    if (not batch or batch.status not in OPEN) and not row.deferred_collection_id and row.next_run_at and row.next_run_at <= now:
        detached = CampaignCollection.objects.select_for_update().filter(
            connection=row.connection, status='collecting', selective=False,
            actor_uuid=row.actor_uuid, revision=row.connection.revision,
            source_revision=row.connection.source_revision).first()
        if (detached and not (detached.lease_until and detached.lease_until > now)
                and not detached.items.filter(job__status__in=['queued','running']).exists()
                and not (set(detached.items.values_list('account_id',flat=True)) -
                         set(accounts_in_scope(ctx,str(row.connection.team_uuid)).values_list('pk',flat=True)))):
            from .current_month import require_current
            require_current(detached.date_from, detached.date_to)
            row.collection=detached
            row.save(update_fields=['collection'])
            batch=detached
    if batch and batch.status in OPEN:
        if not batch.selective:
            if (batch.status=='collecting' and row.next_run_at and row.next_run_at<=now
                    and not row.deferred_collection_id and not (batch.lease_until and batch.lease_until>now)
                    and not batch.items.filter(job__status__in=['queued','running']).exists()):
                from .models import CampaignReset, Audit
                CampaignReset.objects.filter(campaigncollectionitem__collection=batch,status='ready').update(status='held')
                batch.status='deferred';batch.save(update_fields=['status'])
                row.deferred_collection=batch;row.collection=None;row.save(update_fields=['deferred_collection','collection'])
                Audit.objects.create(actor_uuid=row.actor_uuid,action='campaign.selective_handover',kind='campaign',object_uuid=batch.pk,
                    reason='Preserve legacy checkpoints and prioritize the current selective slot.')
                build_batch(row,ctx,now)
                return True
            return False
        if batch.status == 'paused':
            row.state=batch.status;row.save(update_fields=['state']);return True
        # Recover batches left blocked by the previous worker on an account error.
        if batch.status == 'blocked' and batch.error_code in {'invalid_data', 'account_permission', 'network', 'timeout', 'internal'}:
            failed = list(batch.items.filter(job__status='failed').select_related('job'))
            # 27/11/2026: a non-shared error still under 3 tries is retried (bounded by attempts), not left blocked.
            from .campaign_collection import FATAL
            if failed and all(isolated_failure(batch, item) or (item.job.error_code not in FATAL and item.attempts < 3)
                              for item in failed):
                batch.status = 'collecting'
                batch.retry_at = None
                batch.save(update_fields=['status', 'retry_at'])
                transaction.on_commit(lambda: dispatch(batch.pk))
        try:
            reconcile_and_publish(batch,ctx)
            now=timezone.now()
        except Exception:
            row.state='error';row.error_code='reconciliation_or_source';row.save(update_fields=['state','error_code']);return True
        priority=batch.items.filter(priority=0)
        if priority.exists() and not priority.exclude(job__status='complete').exists() and not batch.telemetry.get('priority_completed_at'):
            batch.telemetry={**batch.telemetry,'priority_completed_at':now.isoformat(),'priority_seconds':round((now-batch.created_at).total_seconds(),3)};batch.save(update_fields=['telemetry'])
        remaining = list(batch.items.exclude(job__status='complete').select_related('job').defer(
            'job__payload', 'job__resolved'))
        pending = any(not isolated_failure(batch, item) for item in remaining)
        if not pending:
            check=money_check(str(row.connection.team_uuid),batch.date_from,batch.date_to,ctx)
            now=timezone.now()
            check['from']=str(check['from']);check['to']=str(check['to'])
            if remaining:
                batch.status = 'partial'
                batch.error_code = remaining[0].job.error_code
                check['status'] = 'incomplete'
                check['coverage_complete'] = False
            else:
                batch.status = 'complete'
                batch.error_code = ''
            batch.telemetry={**batch.telemetry,'completed_at':now.isoformat(),
                'failed_accounts':len(remaining),
                'elapsed_seconds':round((now-batch.created_at).total_seconds(),3),'reconciliation':check};batch.save()
            if not remaining:
                row.last_success_at=now
            fetched = batch.items.filter(job__status='complete').aggregate(value=Max('job__fetched_at'))['value']
            if fetched and (not row.last_fetched_at or fetched > row.last_fetched_at):
                row.last_fetched_at = fetched
            row.state=batch.status;row.error_code=batch.error_code
            row.save(update_fields=['last_success_at','last_fetched_at','state','error_code'])
        else:
            row.state=batch.status;row.error_code=batch.error_code;row.save(update_fields=['state','error_code'])
            if (batch.status=='collecting' and batch.telemetry.get('kind') in {'daily_audit','history_audit'}
                    and row.next_run_at and row.next_run_at<=now and not row.deferred_collection_id
                    and not (batch.lease_until and batch.lease_until>now)
                    and not batch.items.filter(job__status__in=['queued','running','ready']).exists()):
                batch.status='deferred';batch.save(update_fields=['status'])
                row.deferred_collection=batch;row.collection=None
                row.save(update_fields=['deferred_collection','collection'])
                build_batch(row,ctx,now)
        return True
    if CampaignCollection.objects.filter(connection=row.connection,status__in=OPEN).exists():
        row.state='waiting';row.save(update_fields=['state']);return True
    if row.deferred_collection_id and row.next_run_at and row.next_run_at>now:
        deferred=row.deferred_collection
        if (deferred.status!='deferred' or deferred.revision!=row.connection.revision
                or deferred.source_revision!=row.connection.source_revision
                or deferred.actor_uuid!=row.actor_uuid
                or set(deferred.items.values_list('account_id',flat=True)) - set(accounts_in_scope(ctx,str(row.connection.team_uuid)).values_list('pk',flat=True))):
            raise ValueError('Deferred source changed')
        deferred.status='collecting';deferred.save(update_fields=['status'])
        from .models import CampaignReset
        CampaignReset.objects.filter(campaigncollectionitem__collection=deferred,status='held').update(status='ready')
        row.collection=deferred;row.deferred_collection=None;row.state='collecting'
        row.save(update_fields=['collection','deferred_collection','state'])
        transaction.on_commit(lambda:dispatch(deferred.pk))
        return True
    build_batch(row,ctx,now)
    return True


def outside_processing_seconds(created_at, completed_at, intervals):
    end=datetime.fromisoformat(completed_at)
    spans=sorted((max(created_at,datetime.fromisoformat(a)),min(end,datetime.fromisoformat(b))) for a,b in intervals)
    occupied=0.0;cursor=created_at
    for start,stop in spans:
        if stop>max(cursor,start):occupied+=(stop-max(cursor,start)).total_seconds()
        cursor=max(cursor,stop)
    return max(0,round((end-created_at).total_seconds()-occupied,3))


def status_data(row,ctx):
    from .campaigns import accounts_in_scope
    now=timezone.now();today=now.astimezone(LOCAL).date();midnight=datetime.combine(today,time(),LOCAL)
    freshness_threshold=datetime.combine(today,current_slot(now) or time(0),LOCAL)
    accounts=list(accounts_in_scope(ctx,str(row.connection.team_uuid)).order_by('name'))
    reasons=inventory(accounts,today);data=[]
    covers=list(CampaignCoverage.objects.filter(account__in=accounts,date__range=(today-timedelta(days=1),today)).select_related('reset').defer('reset__payload','reset__resolved'))
    index={(c.account_id,c.date):c for c in covers}
    batch=row.collection
    items={i.account_id:i for i in batch.items.select_related('job').defer('job__payload','job__resolved')} if batch else {}
    for a in accounts:
        c=index.get((a.pk,today));old=index.get((a.pk,today-timedelta(days=1)));i=items.get(a.pk);j=i.job if i else None
        data.append({'uuid':str(a.pk),'name':a.name,'priority':reasons[a.pk]!='rotation','reason':reasons[a.pk],
            'date':str(c.date if c else old.date) if c or old else None,'fetched_at':(c or old).reset.fetched_at if c or old else None,
            'fresh':bool(c and c.reset.fetched_at and c.reset.fetched_at>=freshness_threshold),
            'checked_today':bool(c and c.reset.fetched_at and c.reset.fetched_at>=midnight),
            'yesterday_checked':bool(old and old.reset.fetched_at and old.reset.fetched_at>=midnight),
            'state':j.status if j else 'old','error_code':j.error_code if j else '', 'retry_at':j.retry_at if j else None,
            'evidence':i.evidence if i else {}})
    history=[]
    for b in CampaignCollection.objects.filter(connection=row.connection,selective=True,telemetry__kind__in=['slot','full']).order_by('-created_at')[:20]:
        jobs=list(b.items.select_related('job').defer('job__payload','job__resolved'))
        fetch_seconds=sum(float(i.evidence.get('collection_seconds',0)) for i in jobs)
        publication_seconds=float(b.telemetry.get('publication_seconds',sum(float(i.evidence.get('publication_seconds',0)) for i in jobs)))
        elapsed=b.telemetry.get('elapsed_seconds')
        intervals=b.telemetry.get('publication_intervals',[])+[span for i in jobs for span in i.evidence.get('collection_intervals',[])]
        timing_complete=bool(b.telemetry.get('publication_intervals')) and all(i.evidence.get('collection_intervals') for i in jobs)
        outside=outside_processing_seconds(b.created_at,b.telemetry['completed_at'],intervals) if elapsed is not None and timing_complete else None
        history.append({'uuid':str(b.pk),'created_at':b.created_at,'from':b.date_from,'to':b.date_to,'status':b.status,
            'accounts':len(jobs),'published':sum(i.job is not None and i.job.status=='complete' for i in jobs),
            'collection_seconds':round(fetch_seconds,3),'publication_seconds':publication_seconds,
            'other_elapsed_seconds':outside,'phase_timing_complete':timing_complete,
            'rows':sum(i.evidence.get('rows',0) for i in jobs),'reader_requests':sum(i.evidence.get('reader_requests',0) for i in jobs),'pages':sum(i.evidence.get('pages',0) for i in jobs),**b.telemetry})
    return {'slots':[label(s) for s in SLOTS],'accounts':data,'checked':sum(d['checked_today'] for d in data),
        'fresh_count':sum(d['fresh'] for d in data),
        'expected':len(data),'yesterday_checked':sum(d['yesterday_checked'] for d in data),
        'priority_expected':sum(d['priority'] for d in data),'priority_checked':sum(d['priority'] and d['fresh'] for d in data),
        'history':history,'measurement_note':'Thời gian thu thập gồm giao tiếp reader; request là lượt CRM gọi reader, không phải số request Meta nội bộ.'}


def money_check(team, start, end, ctx):
    from .cpqc import sources, converted, policy_for, is_vit
    accounts,covers,policies,signature=sources(team,start,end)
    from .employee_cpqc import overlays, scoped_rows
    extra=overlays(accounts,start,end,covers)
    by_key={(c.reset_id,c.date):c for c in [*covers,*extra]}
    rows=scoped_rows(covers,extra,start,end)
    refs={str(e['uuid']):e for e in ctx['employees'] if str(e['team_uuid'])==str(team)}
    sums={k:Decimal(0) for k in ('source','assigned','unassigned','excluded')};missing=set()
    for cover in covers:
        account=next(a for a in accounts if a.pk==cover.account_id)
        policy=policy_for(policies,cover.date)
        config=next((c for c in policy.rules['accounts'] if c['account_id']==account.account_id),None) if policy else None
        if not config or config['currency']!=cover.reset.currency:
            missing.add('missing_policy_or_currency')
    for r in rows:
        cover=by_key.get((r.reset_id,r.date))
        if not cover:continue
        account=next(a for a in accounts if a.pk==cover.account_id)
        policy=policy_for(policies,r.date)
        config=next((c for c in policy.rules['accounts'] if c['account_id']==account.account_id),None) if policy else None
        if not config or config['currency']!=cover.reset.currency:
            missing.add('missing_policy_or_currency');continue
        amount=r.spend*Decimal(config['rate']);sums['source']+=amount
        if policy.rules['mode']=='selected' and account.account_id+'/'+r.campaign_id not in policy.rules['campaigns']:
            sums['excluded']+=amount
        elif policy.rules['mode']=='vit_only' and not is_vit(r.name):
            sums['excluded']+=amount
        elif not r.employee_uuid:sums['unassigned']+=amount
        elif str(r.team_uuid)!=str(team):sums['excluded']+=amount
        else:
            sums['assigned']+=amount
            refs.setdefault(str(r.employee_uuid),{'uuid':str(r.employee_uuid),'team_uuid':str(team)})
    result,_,_,_=converted(str(team),start,end,list(refs.values()),include_traces=False,include_unassigned=True)
    reported=sum((Decimal(v['ad_cost']) for v in result.values() if v['ad_cost'] is not None),Decimal(0))
    expected=sums['assigned']+sums['unassigned']
    if sources(team,start,end)[3]!=signature:missing.add('snapshot_changed')
    coverage=len(covers)==len(accounts)*((end-start).days+1) and bool(accounts)
    return {**{k:str(v) for k,v in sums.items()},'report':str(reported),'difference':str(expected-reported),
        'coverage_complete':coverage,'status':'matched' if coverage and not missing and expected==reported else 'incomplete' if missing or not coverage else 'mismatch',
        'issues':sorted(missing),'from':start,'to':end,'version':signature,
        'note':'Đối chiếu snapshot Facebook đã lưu với phép tính CPQC; không xác nhận tài khoản ngoài cấu hình hoặc số liệu Sheet.'}
