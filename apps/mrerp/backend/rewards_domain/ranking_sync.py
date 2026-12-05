"""ERP-owned ranking snapshots; all source access goes through limited APIs."""
import hashlib
import json
import re
import time
from uuid import uuid4
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, build_opener
import jwt
from django.conf import settings
from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone
from drf_spectacular.utils import extend_schema, OpenApiParameter, OpenApiTypes
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from people_domain.models import Employee, Team
from people_domain.access import get_actor_employee
from people_domain.views import require_capability
from .capabilities import VIEW_REWARDS
from .models import RankingSnapshot, RankingSyncState
from .kanban_ranking import NoRedirect, load_config as kanban_config, fetch_projection, aggregate

PATH = '/api/v1/crm/ranking-sync/'
MONTH = re.compile(r'20\d{2}-(0[1-9]|1[0-2])')


def crm_read(payload):
    config = json.loads(Path(settings.RANKING_SYNC_CONFIG).read_text())
    origin = urlsplit(config['origin'])
    if origin.username or origin.password or origin.query or origin.fragment or origin.path not in ('','/'):
        raise ValueError('origin')
    if origin.scheme != 'https' and config['origin'] != 'http://crm-backend:8000':
        raise ValueError('transport')
    raw = json.dumps(payload, separators=(',', ':'), ensure_ascii=False).encode()
    issued = int(time.time()) - 2
    token = jwt.encode({'iss':'mrerp-ranking-sync','aud':'mrecrm-ranking-sync','iat':issued,'exp':issued+30,
        'jti':str(uuid4()), 'scope':'ranking:read','method':'POST','target':PATH,'body_sha256':hashlib.sha256(raw).hexdigest()},
        Path(config['private_key_path']).read_bytes(), algorithm='EdDSA', headers={'kid':config['key_id']})
    request = Request(config['origin'].rstrip('/') + PATH, data=raw, headers={'Content-Type':'application/json','Authorization':'Bearer '+token})
    with build_opener(NoRedirect).open(request, timeout=8) as response:
        data = response.read(2_000_001)
        if len(data) > 2_000_000: raise ValueError('payload too large')
        return json.loads(data)


def company_references():
    return {'teams':[{'uuid':str(t.pk),'name':t.name} for t in Team.objects.all()],
        'employees':[{'uuid':str(e.pk),'code':e.employee_code,'name':e.display_name,'job_title':e.job_title,'rank':e.rank,'team_uuid':str(e.team_id) if e.team_id else None} for e in Employee.objects.all()]}


def ingest_changes(state, response):
    events = response['events']; cursor = response['cursor']
    if not isinstance(events, list) or len(events) > 100 or type(cursor) is not int:
        raise ValueError('events')
    previous = state.cursor
    for event in events:
        if type(event['id']) is not int or event['id'] <= previous or not MONTH.fullmatch(event['month']): raise ValueError('event')
        previous = event['id']
    if cursor != previous: raise ValueError('cursor')
    for month in {event['month'] for event in events}:
        row, created = RankingSnapshot.objects.get_or_create(month=month)
        if not created:
            row.generation += 1
            row.ads_retry_at = row.test_retry_at = None
            row.ads_attempts = row.test_attempts = 0
            row.save()
    state.cursor = cursor
    state.error = False
    state.save(update_fields=['cursor','error'])


def sync_rankings():
    lease = timezone.now() + timedelta(seconds=120)
    with transaction.atomic():
        RankingSyncState.objects.get_or_create(pk=1)
        state = RankingSyncState.objects.select_for_update().get(pk=1)
        if state.lease_until and state.lease_until > timezone.now(): return
        state.lease_until = lease; state.save(update_fields=['lease_until'])
        after = state.cursor
    try:
        try:
            changes = crm_read({'action':'changes','after':after})
            with transaction.atomic():
                state = RankingSyncState.objects.select_for_update().get(pk=1)
                if state.lease_until != lease: return
                ingest_changes(state, changes)
        except Exception:
            RankingSyncState.objects.filter(pk=1,lease_until=lease).update(error=True)
        refs = company_references()
        pending = RankingSnapshot.objects.filter(Q(ads_generation__lt=F('generation')) | Q(test_generation__lt=F('generation'))).order_by('-month')
        handled = 0
        for row in pending:
            due = [kind for kind in ['ads','test'] if getattr(row,kind+'_generation') < row.generation and (not getattr(row,kind+'_retry_at') or getattr(row,kind+'_retry_at') <= timezone.now())]
            if not due: continue
            if handled >= 3: break
            handled += 1
            with ThreadPoolExecutor(max_workers=2) as pool:
                futures = {}
                for kind in due:
                    if kind == 'ads': futures[kind] = pool.submit(crm_read, {'action':'ranking','month':row.month,**refs})
                    else: futures[kind] = pool.submit(lambda month=row.month: fetch_projection(kanban_config(), month))
                for kind, future in futures.items():
                    try:
                        data = future.result()
                        if kind == 'test': data = aggregate(data, kanban_config(), row.month)
                        else:
                            for mode in ['profit','ratio']:
                                if data[mode]['month'] != row.month or data[mode]['source'] != 'facebook_sheet' or data[mode]['sort'] != mode or not isinstance(data[mode]['results'],list): raise ValueError('ranking')
                        changes = {kind+'_data':data, kind+'_generation':row.generation,kind+'_updated_at':timezone.now(),kind+'_failed':False,kind+'_attempts':0,kind+'_retry_at':None}
                    except Exception:
                        attempts = min(getattr(row,kind+'_attempts') + 1, 30)
                        changes = {kind+'_failed':True,kind+'_attempts':attempts,kind+'_retry_at':timezone.now()+timedelta(seconds=min(300,30 * 2 ** min(attempts-1,4)))}
                    with transaction.atomic():
                        state = RankingSyncState.objects.select_for_update().get(pk=1)
                        if state.lease_until != lease: return
                        RankingSnapshot.objects.filter(pk=row.pk,generation=row.generation).update(**changes)
    finally:
        RankingSyncState.objects.filter(pk=1,lease_until=lease).update(lease_until=None)


def revenue_projection(payload):
    """Re-rank already published sales, including snapshots created before revenue mode."""
    if not payload:
        return payload
    rows = [dict(row) for row in payload.get('results', [])]
    def value(row):
        return Decimal(row['sales']) if row.get('sales') is not None else None
    rows.sort(key=lambda row: (value(row) is None, -(value(row) or Decimal(0)), row['employee_code'], row['employee_uuid']))
    previous, rank = None, 0
    for row in rows:
        sales = value(row)
        if sales is None:
            row['rank'] = None
        else:
            if rank == 0 or sales != previous:
                rank += 1
            row['rank'], previous = rank, sales
    return {**payload, 'sort': 'revenue', 'results': rows}


class RankingSnapshotView(APIView):
    @extend_schema(parameters=[OpenApiParameter('month', str, required=True), OpenApiParameter('kind', str, required=True, enum=['ads', 'test']), OpenApiParameter('sort', str, enum=['revenue', 'profit', 'ratio'])], responses=OpenApiTypes.OBJECT)
    def get(self, request):
        get_actor_employee(request.user); require_capability(request.user, VIEW_REWARDS)
        month = request.query_params.get('month',''); kind = request.query_params.get('kind',''); mode = request.query_params.get('sort','revenue')
        if not MONTH.fullmatch(month) or kind not in {'ads','test'} or mode not in {'revenue','profit','ratio'}: raise ValidationError('Bộ lọc không hợp lệ.')
        if not getattr(settings, 'RANKING_SYNC_ENABLED', False):
            # User 04/12/2026: with the sync off a stored snapshot only ages; the board then reads its live source.
            response = Response({'data':None,'updated_at':None,'revision':0,'pending':False,'stale':False})
            response['Cache-Control'] = 'no-store'
            return response
        row = RankingSnapshot.objects.filter(month=month).first()
        state = RankingSyncState.objects.filter(pk=1).first()
        payload = getattr(row,kind+'_data') if row else {}
        if kind == 'ads':
            from people_domain.ads_participation import filter_ads_ranking
            selected = payload.get(mode, payload.get('profit', {}) if mode == 'revenue' else {})
            payload = filter_ads_ranking(selected)
            if mode == 'revenue':
                payload = revenue_projection(payload)
        response = Response({'data':payload or None,'updated_at':getattr(row,kind+'_updated_at') if row else None,
            'revision':getattr(row,kind+'_generation') if row else 0,
            'pending':bool(row and getattr(row,kind+'_generation') < row.generation),
            'stale':bool((state and state.error) or (row and getattr(row,kind+'_failed')))})
        response['Cache-Control'] = 'no-store'
        return response
