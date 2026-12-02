"""Scoped connection inventory. Checks never send deliveries or change ownership."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from django.conf import settings
from django.db import transaction
from django.db.models import Count, Max, Q
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import (Audit, CampaignRecognition, WebcakeConnectedPage, WebcakeEmployeeConnection,
                     WebcakeReportOrder, WebcakeWebhookInbox, WebcakeUnresolvedDelivery,
                     WebcakeApiConfiguration, WebcakePageApiEvidence)
from .webcake_dynamic import key_digest
from .webcake_setup import WebcakeSetupView, FIELDS, ZONE, json_template, read_secret, runtime, people
from .webcake_configuration_state import state


def read_people(ctx):
    teams = {str(t['uuid']) for t in ctx.get('teams', [])}
    employees = {e['uuid']: e for e in ctx.get('employees', []) if e['team_uuid'] in teams}
    if not ctx.get('team_read_access') and ctx.get('role') == 'ads':
        employees = {k: v for k, v in employees.items() if k == ctx['employee_uuid']}
    if ctx.get('role') not in {'ceo', 'leader', 'accountant', 'ads', 'viewer'}:
        raise PermissionDenied('Không có quyền xem kết nối.')
    return employees


def can_open_connections(ctx):
    """ADR-0090: who may open "Cấu hình kết nối". Accountants and the BackOffice Team may not.

    System admin (superuser claim) and CEO: every Team. Leader: own Teams. Ads and staff
    without a CRM grant (`viewer` under Team read access): read only, as before.
    """
    if ctx.get('mkt_sales_gross') is True or ctx.get('role') == 'ceo':
        return True
    if ctx.get('role') not in {'leader', 'ads', 'viewer'}:
        return False
    home = next((t for t in ctx.get('teams', []) if str(t.get('uuid')) == str(ctx.get('team_uuid'))), None)
    return not (home and str(home.get('code', '')).strip().upper() == 'BACKOFFICE')


def require_connections(ctx):
    if not can_open_connections(ctx):
        raise PermissionDenied('Kế toán và Team BackOffice không dùng màn Cấu hình kết nối.')


def selected_person(ctx, employee):
    person = read_people(ctx).get(str(employee))
    if not person:
        raise PermissionDenied('Nhân sự không thuộc phạm vi được xem.')
    return person


def connections(ctx, c):
    owners = read_people(ctx)
    qs = WebcakeEmployeeConnection.objects.filter(organization_id=c['report_webhook']['organization_id'])
    if 'webcake_teams' in ctx and (ctx.get('team_read_access') or ctx.get('role') in {'ceo','leader','accountant'}):
        from .webcake_teams import teams
        return qs.filter(team_uuid__in=[t['uuid'] for t in teams(ctx)])
    # Match both current Team and employee. A move never exposes the old Team's pages.
    scope = Q(pk__in=[])
    for e in owners.values():
        scope |= Q(employee_uuid=e['uuid'], team_uuid=e['team_uuid'])
    return qs.filter(scope)


def clean_location(raw):
    try:
        p = urlsplit(str(raw).strip())
        if p.scheme != 'https' or not p.hostname or p.username or p.password:
            return ''
        port = p.port
        host = p.hostname.lower() + (f':{port}' if port and port != 443 else '')
        return urlunsplit(('https', host, p.path.rstrip('/') or '/', '', ''))
    except ValueError:
        return ''


def write_people(ctx):
    scoped = dict(ctx)
    if ctx.get('team_read_access'):
        scoped['teams'] = ctx.get('write_teams', [])
    try:
        return {e['uuid']: e for e in people(scoped)}
    except PermissionDenied:
        return {}


def shared_header(c, pilot):
    # Fixed local secret path, never a user-provided file or URL. Verify every read.
    path = Path(settings.WEBCAKE_TEST_CONFIG).parent / 'shared-ads-pilot-header.json'
    try:
        value = json.loads(path.read_text(encoding='utf-8-sig'))['Authorization']
        if not isinstance(value, str) or not value.startswith('Bearer ') or len(value[7:]) < 40:
            raise ValueError()
        if key_digest(value[7:]) != pilot.get('key_digest'):
            raise ValueError()
        return {'Authorization': value}
    except (OSError, ValueError, KeyError, TypeError):
        raise ValidationError('Không đọc được khóa Team hiện tại. Liên hệ quản trị; chưa thay khóa.') from None


def configuration_options(ctx, c, links, *, include_deleted=False):
    permitted = write_people(ctx)
    options = []
    for row in links:
        owner = str(row.employee_uuid)
        if owner not in permitted or not row.enabled:
            continue
        try:
            read_secret(row, c, include_deleted=True)
        except ValidationError:
            continue  # Virtual ownership records have no personal credential.
        options.append({'id': 'personal:' + str(row.pk), 'name': 'CRM - ' + row.policy.get('report_binding', {}).get('employee_code', permitted[owner]['code']),
                        'scope': 'personal', 'employees': [owner], 'team_uuid': str(row.team_uuid),
                        'date_from': row.policy.get('report_binding', {}).get('date_from')})
    if ctx.get('role') not in {'ceo', 'leader'}:
        return decorate_options(ctx, options, links, include_deleted)
    # The shared receiver accepts verified aliases, not arbitrary ERP codes.
    # Do not offer a Team API that would silently quarantine a new employee.
    from .campaign_identity import report_display_references
    labels = report_display_references(list(permitted.values()))
    aliases = {}
    for history in CampaignRecognition.objects.values_list('history', flat=True).iterator(chunk_size=500):
        for entry in history:
            code = str(entry.get('employee_code') or '').strip().upper()
            aliases.setdefault(code, set()).add((str(entry.get('employee_uuid')), str(entry.get('team_uuid'))))
    for link in WebcakeEmployeeConnection.objects.filter(organization_id=c['report_webhook']['organization_id']):
        code = link.policy.get('report_binding', {}).get('employee_code', '').strip().upper()
        aliases.setdefault(code, set()).add((str(link.employee_uuid), str(link.team_uuid)))
    for pilot in c.get('shared_ads_pilots', []):
        if pilot.get('enabled') is not True or pilot.get('scope') != 'team':
            continue
        anchor = next((r for r in links if str(r.pk) == pilot.get('anchor_connection') and r.enabled
                       and str(r.team_uuid) == pilot.get('team_uuid') and r.organization_id == pilot.get('organization_id')), None)
        if not anchor:
            continue
        if os.environ.get('WEBCAKE_PAGE_ACCESS_FILE'):
            from .webcake_page_access import load
            access = load()
            if not access['enabled'] or access.get('mode', 'pages') != 'team' or access['team_uuid'] != str(anchor.team_uuid):
                continue
        members = [e['uuid'] for e in permitted.values() if e['team_uuid'] == str(anchor.team_uuid)
                   and aliases.get(labels[e['uuid']]['code'].strip().upper()) == {(e['uuid'], e['team_uuid'])}]
        from .webcake_teams import teams
        if not members and str(anchor.team_uuid) not in {t['uuid'] for t in teams(ctx,True)}:
            continue
        name = next((t.get('name', 'Team') for t in ctx.get('teams', []) if t['uuid'] == str(anchor.team_uuid)), 'Team')
        options.append({'id': 'team:' + str(anchor.pk), 'name': 'CRM - ' + name,
                        'scope': 'team', 'employees': members, 'team_uuid': str(anchor.team_uuid),
                        'date_from': pilot.get('new_employee_report_from')})
    return decorate_options(ctx, options, links, include_deleted)


def decorate_options(ctx, options, links, include_deleted):
    by_id = {str(row.pk): row for row in links}
    result = []
    for option in options:
        saved = state(by_id[option['id'].split(':', 1)[1]], option['scope'])
        if saved.get('deleted_at') and not include_deleted:
            continue
        result.append({**option, 'name': saved.get('name') or option['name'],
                       'version': saved.get('version', 0), 'deleted': bool(saved.get('deleted_at')),
                       'can_manage': ctx.get('role') in {'ceo', 'leader'}})
    from .webcake_api_configurations import options as additional_options
    return result + additional_options(ctx, {}, links, include_deleted)


def observed_apis(pages, ctx):
    """Metadata only; never infer transport from ownership or historic labels."""
    from .campaign_identity import report_display_references
    labels = report_display_references(list(read_people(ctx).values()))
    evidence = list(WebcakePageApiEvidence.objects.filter(page__in=pages).order_by('-last_received_at', '-pk'))
    keys = {e.configuration_id for e in evidence}
    anchors = {str(p.connection_id): p.connection for p in pages}
    # A Team credential can anchor to another employee in the same permitted Team.
    teams = {str(p.connection.team_uuid) for p in pages}
    orgs = {p.connection.organization_id for p in pages}
    for a in WebcakeEmployeeConnection.objects.filter(team_uuid__in=teams, organization_id__in=orgs):
        anchors[str(a.pk)] = a
    apis = {str(a.pk): a for a in WebcakeApiConfiguration.objects.filter(anchor__in=anchors.keys())}
    metadata = {}
    for key in keys:
        scope, ident = key.split(':', 1)
        if scope == 'api':
            a = apis.get(ident)
            if a:
                metadata[key] = {'id': key, 'name': a.name, 'deleted': bool(a.deleted_at)}
        elif ident in anchors:
            a = anchors[ident]; saved = state(a, scope)
            code = labels.get(str(a.employee_uuid), {}).get('code') or a.policy.get('report_binding', {}).get('employee_code', '')
            team_name = next((t.get('name', 'Team') for t in ctx.get('teams', []) if t['uuid'] == str(a.team_uuid)), 'Team')
            metadata[key] = {'id': key, 'name': saved.get('name') or 'CRM - ' + (team_name if scope == 'team' else code),
                             'deleted': bool(saved.get('deleted_at'))}
    by_page = {}
    for e in evidence:
        by_page.setdefault(str(e.page_id), []).append({**metadata.get(e.configuration_id, {'id': e.configuration_id, 'name': 'API không còn khả dụng', 'deleted': True}),
            'last_received_at': e.last_received_at})
    return by_page


def page_rows(ctx, c):
    pages = list(WebcakeConnectedPage.objects.filter(connection__in=connections(ctx, c)).select_related('connection').order_by('name', 'page_id'))
    ids = [p.pk for p in pages]
    observed = observed_apis(pages, ctx)
    org = c['report_webhook']['organization_id']
    inbox = {str(r['page_id']): r for r in WebcakeWebhookInbox.objects.filter(organization_id=org, page_id__in=ids)
             .values('page_id').annotate(received_at=Max('last_received_at'), pending=Count('uuid', filter=Q(state='pending')))}
    accepted = {(str(r['binding__page_id']), str(r['binding__employee_uuid']), str(r['binding__team_uuid'])): r['last_order_at']
                for r in WebcakeReportOrder.objects.filter(binding__organization_id=org, binding__page_id__in=ids,
                    state='accepted', source__known_test=False).values('binding__page_id', 'binding__employee_uuid', 'binding__team_uuid')
                    .annotate(last_order_at=Max('source__source_created_at'))}
    # 28/11 (user: "bỏ nút phân bổ đi -> tự động sắp xếp tên nhân sự luôn"): a Team-key page has no owner; the form
    # Ads code names the person of each order (ADR-0098), so the page is listed under everyone who has orders on it.
    people, names = {}, read_people(ctx)
    restricted = not ctx.get('team_read_access') and ctx.get('role') == 'ads'
    for r in (WebcakeReportOrder.objects.filter(binding__organization_id=org, binding__page_id__in=ids, state='accepted',
              source__known_test=False).values('binding__page_id', 'binding__team_uuid', 'binding__employee_uuid')
              .annotate(orders=Count('pk'), last_order_at=Max('source__source_created_at')).order_by('-orders')):
        # An Ads account sees only its own orders (read_people), never other people's counts.
        if r['binding__employee_uuid'] and (not restricted or str(r['binding__employee_uuid']) in names):
            people.setdefault((str(r['binding__page_id']), str(r['binding__team_uuid'])), []).append(r)
    result = []
    for p in pages:
        owner, team = str(p.connection.employee_uuid) if p.connection.employee_uuid else None, str(p.connection.team_uuid)
        receipt = inbox.get(str(p.pk), {})
        on_page = people.get((str(p.pk), team), [])
        last = accepted.get((str(p.pk), owner, team)) if owner else max((r['last_order_at'] for r in on_page), default=None)
        state = 'disabled' if not p.connection.enabled else 'attention' if receipt.get('pending') else 'active' if last else 'no_orders' if receipt else 'unverified'
        result.append({'page_id': str(p.pk), 'employee_uuid': owner, 'team_uuid': team,
                       'employee_name': names.get(owner,{}).get('name','Chưa phân bổ' if owner is None else 'Nhân sự cũ'),
                       'name': p.name or 'Page chưa có tên', 'location': clean_location(p.location),
                       'last_received_at': receipt.get('received_at'), 'last_order_at': last,
                       'pending': receipt.get('pending', 0), 'state': state,
                       'source': (p.config or {}).get('source_platform') or 'webcake',  # ADR-0109
                       'order_people': [{'uuid': str(r['binding__employee_uuid']),
                                         'name': names.get(str(r['binding__employee_uuid']), {}).get('name', 'Nhân sự cũ'),
                                         'orders': r['orders'], 'last_order_at': r['last_order_at']} for r in on_page]})
        seen = observed.get(str(p.pk), [])
        result[-1].update(last_api=seen[0] if seen else None, observed_apis=seen)
    return result


class ManageQuery(serializers.Serializer):
    team = serializers.UUIDField(required=False)
    employee = serializers.UUIDField(required=False)
    search = serializers.CharField(required=False, allow_blank=True, max_length=200)
    attention = serializers.BooleanField(required=False, default=False)
    page = serializers.IntegerField(min_value=1, required=False, default=1)
    # The connection tree reads a whole Team at once; the table keeps 20 per page.
    page_size = serializers.IntegerField(min_value=1, max_value=500, required=False, default=20)
    location = serializers.CharField(required=False, max_length=1500)
    configuration = serializers.CharField(required=False, max_length=80, allow_blank=True)


QUERY = [OpenApiParameter(n, type=t) for n, t in [('employee', OpenApiTypes.UUID), ('search', str), ('attention', bool), ('page', int), ('page_size', int), ('location', str), ('configuration', str), ('team', OpenApiTypes.UUID)]]


class WebcakeManageView(WebcakeSetupView):
    http_method_names = ['get', 'head', 'options']

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        require_connections(request.auth)
        c, _ = runtime()
        owners = read_people(request.auth)
        rows = page_rows(request.auth, c)
        from .campaign_identity import report_display_references
        labels = report_display_references(list(owners.values()))
        writable = write_people(request.auth)
        links = list(connections(request.auth, c))
        result = []
        for key, e in owners.items():
            own = [p for p in rows if p['employee_uuid'] == key]
            from .webcake_team_mapping import team_policy
            policy = team_policy(e['team_uuid'])
            if not own and not (e.get('webcake_eligible') and ('webcake_teams' in request.auth or policy is None or policy.get('profile') == 'books_php_v1')):
                continue
            last = [p['last_order_at'] for p in own if p['last_order_at']]
            result.append({'uuid': key, 'name': e.get('name', e.get('code', '')), 'code': e.get('code', ''),
                           'source_code': labels[key]['code'], 'team_uuid': e['team_uuid'], 'pages': len(own),
                           'attention': sum(p['state'] in {'attention', 'disabled'} for p in own),
                           'last_order_at': max(last) if last else None,
                           'page_search': ' '.join(p['name'] + ' ' + p['location'] for p in own),
                           'can_configure': key in writable,
                           'can_create': key in writable and request.auth['role'] in {'ceo', 'leader'} and not any(str(r.employee_uuid) == key for r in links)})
        configs = configuration_options(request.auth, c, links)
        for option in configs:
            option['last_seen_pages'] = sum(p['last_api'] is not None and p['last_api']['id'] == option['id'] for p in rows)
        filters = {p['last_api']['id']: {'id': p['last_api']['id'], 'name': p['last_api']['name']} for p in rows if p['last_api']}
        from .webcake_teams import teams
        writable_teams={t['uuid'] for t in teams(request.auth,True)}
        team_rows=[]
        for t in teams(request.auth):
            # ADR-0109: LadiPage pages have their own tile in Doanh số; Webcake counts stay Webcake only.
            ladi=sum(p['team_uuid']==t['uuid'] and p['source']=='ladipage' for p in rows)
            own=[p for p in rows if p['team_uuid']==t['uuid'] and p['source']!='ladipage']
            last=[p['last_order_at'] for p in own if p['last_order_at']]
            team_rows.append({**t,'pages':len(own),'ladipage_pages':ladi,'unassigned':sum(p['employee_uuid'] is None for p in own),
                'attention':sum(p['state'] in {'attention','disabled'} for p in own),'last_order_at':max(last) if last else None,
                'can_configure':t['uuid'] in writable_teams,'page_search':' '.join(p['name']+' '+p['location'] for p in own)})
        return Response({'teams':team_rows,'people': result, 'configurations': configs, 'api_filters': list(filters.values()),
                         'unverified_pages': sum(p['last_api'] is None for p in rows),
                         'can_create_configuration': request.auth.get('role') in {'ceo', 'leader'} and bool(writable),
                         'create_teams': [t for t in request.auth.get('write_teams', request.auth.get('teams', [])) if any(e['team_uuid'] == t['uuid'] for e in writable.values())],
                         'today': timezone.now().astimezone(ZONE).date()})


class WebcakeManagePagesView(WebcakeManageView):
    @extend_schema(parameters=QUERY, responses=OpenApiTypes.OBJECT)
    def get(self, request):
        require_connections(request.auth)
        query = ManageQuery(data=request.query_params); query.is_valid(raise_exception=True)
        q = query.validated_data
        c, _ = runtime()
        if q.get('team'):
            from .webcake_teams import require_team
            require_team(request.auth,q['team'])
            rows=[p for p in page_rows(request.auth,c) if p['team_uuid']==str(q['team'])]
        else:
            person=selected_person(request.auth,q.get('employee'))
            rows=[p for p in page_rows(request.auth,c) if p['employee_uuid']==person['uuid']]
        rows = [p for p in rows if p['source'] != 'ladipage']  # ADR-0109: the LadiPage tile lists its own pages
        needle = q.get('search', '').casefold()
        rows = [p for p in rows if needle in (p['name'] + ' ' + p['location']).casefold()
                and (not q['attention'] or p['state'] in {'attention', 'disabled'})]
        api_filter = q.get('configuration')
        if api_filter:
            rows = [p for p in rows if (p['last_api'] is None if api_filter == 'unverified' else p['last_api'] is not None and p['last_api']['id'] == api_filter)]
        size = q['page_size']
        start = (q['page'] - 1) * size
        results = rows[start:start + size]
        if q.get('team'):  # user 28/11: orders and sales of the day per page, as in the LadiPage table
            from .page_today import today_by_page
            today = today_by_page(str(q['team']), [p['page_id'] for p in results])
            results = [{**p, 'today_orders': today.get(p['page_id'], {}).get('orders', 0),
                        'today_sales': today.get(p['page_id'], {}).get('sales')} for p in results]
        return Response({'count': len(rows), 'results': results})


class WebcakeCheckView(WebcakeManageView):
    @extend_schema(parameters=QUERY, responses=OpenApiTypes.OBJECT)
    def get(self, request):
        require_connections(request.auth)
        query = ManageQuery(data=request.query_params); query.is_valid(raise_exception=True)
        q = query.validated_data
        person=None
        if q.get('team'):
            from .webcake_teams import require_team
            require_team(request.auth,q['team'])
        else:
            person=selected_person(request.auth,q.get('employee'))
        location = clean_location(q.get('location', ''))
        if not location:
            raise ValidationError('Nhập URL page HTTPS hợp lệ.')
        c, _ = runtime()
        matches = [p for p in page_rows(request.auth, c) if p['location'] == location]
        if len(matches) > 1 or any((p['team_uuid']!=str(q['team']) if q.get('team') else p['employee_uuid']!=person['uuid']) for p in matches):
            return Response({'state': 'conflict', 'message': 'Page đã có liên kết khác. Không thay nhân sự.'})
        if matches:
            p = matches[0]
            messages = {'active': 'Đã nhận đơn đúng Team.' if q.get('team') else 'Đã nhận đơn đúng nhân sự.', 'attention': 'Đã nhận dữ liệu; có đơn cần kiểm tra.',
                        'no_orders': 'Đã nhận dữ liệu, chưa có đơn được ghi nhận.', 'unverified': 'Chưa có dữ liệu gửi về.',
                        'disabled': 'Kết nối đã tắt. Liên hệ quản trị.'}
            return Response({'state': p['state'], 'message': messages[p['state']], 'page': p})
        # Report pending delivery only for the selected owner; never return raw payload/customer data.
        unresolved=WebcakeUnresolvedDelivery.objects.filter(connection__in=connections(request.auth,c))
        unresolved=unresolved.filter(connection__team_uuid=q['team']) if q.get('team') else unresolved.filter(connection__employee_uuid=person['uuid'])
        for row in unresolved.only('payload','reason').iterator():
            if clean_location(row.payload.get('location', '')) == location:
                return Response({'state': 'attention', 'message': 'Đã nhận dữ liệu nhưng chưa xác nhận được liên kết. Liên hệ quản trị.'})
        return Response({'state': 'unverified', 'message': 'Chưa nhận được dữ liệu cho page trong phạm vi này.'})


class ConfigurationInput(serializers.Serializer):
    team_uuid = serializers.UUIDField(required=False)
    employee_uuid = serializers.UUIDField(required=False)
    configuration_id = serializers.CharField(max_length=80)


class ConfigurationEditInput(serializers.Serializer):
    configuration_id = serializers.RegexField(r'^(personal|team|api):[0-9a-fA-F-]{36}$')
    version = serializers.IntegerField(min_value=0)
    name = serializers.CharField(min_length=1, max_length=120, required=False)
    confirm = serializers.BooleanField(required=False, default=False)


class WebcakeConfigurationView(WebcakeSetupView):
    http_method_names = ['post', 'patch', 'delete', 'options']

    def change(self, request, deleting=False):
        if request.auth.get('role') not in {'ceo', 'leader'}:
            raise PermissionDenied('Chỉ CEO/Leader được sửa cấu hình trong Team quản lý.')
        data = ConfigurationEditInput(data=request.data); data.is_valid(raise_exception=True)
        b = data.validated_data
        if deleting and not b['confirm']:
            raise ValidationError('Xác nhận ngừng nhận đơn mới qua cấu hình này.')
        if not deleting and 'name' not in b:
            raise ValidationError({'name': 'Nhập tên cấu hình.'})
        c, _ = runtime()
        with transaction.atomic():
            if b['configuration_id'].startswith('api:'):
                row = WebcakeApiConfiguration.objects.select_for_update().filter(pk=b['configuration_id'][4:]).first()
                options = configuration_options(request.auth, c, list(connections(request.auth, c)), include_deleted=True)
                option = next((o for o in options if o['id'] == b['configuration_id'] and o['can_manage']), None)
                if not row or not option:
                    raise PermissionDenied('Không có quyền sửa cấu hình này.')
                if row.version != b['version'] or row.deleted_at:
                    return Response({'detail': 'Cấu hình đã thay đổi. Làm mới rồi thử lại.'}, status=409)
                before = {'name': row.name, 'version': row.version}
                row.version += 1
                if deleting:
                    row.deleted_at = timezone.now()
                else:
                    row.name = b['name']
                row.save(update_fields=['name', 'deleted_at', 'version'])
                Audit.objects.create(actor_uuid=request.auth['employee_uuid'], kind='webcake', object_uuid=row.pk,
                    action='webcake.configuration_deleted' if deleting else 'webcake.configuration_renamed', before=before,
                    after={'name': row.name, 'version': row.version, 'scope': row.scope, 'deleted': deleting})
                return Response({'id': option['id'], 'name': row.name, 'version': row.version, 'deleted': deleting})
            # Lock the credential owner, shared with incoming-delivery resolution.
            rows = list(connections(request.auth, c).select_for_update().order_by('pk'))
            options = configuration_options(request.auth, c, rows, include_deleted=True)
            option = next((o for o in options if o['id'] == b['configuration_id'] and o['can_manage']), None)
            if not option:
                raise PermissionDenied('Không có quyền sửa cấu hình này.')
            if option['version'] != b['version'] or option['deleted']:
                return Response({'detail': 'Cấu hình đã thay đổi. Làm mới rồi thử lại.'}, status=409)
            row = next(r for r in rows if str(r.pk) == option['id'].split(':', 1)[1])
            previous = {'name': option['name'], 'version': option['version'], 'deleted': False}
            updated = {'name': option['name'] if deleting else b['name'], 'version': option['version'] + 1}
            if deleting:
                updated['deleted_at'] = timezone.now().isoformat()
            row.policy = {**row.policy, 'api_configurations': {**row.policy.get('api_configurations', {}), option['scope']: updated}}
            row.save(update_fields=['policy'])
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], kind='webcake', object_uuid=row.pk,
                action='webcake.configuration_deleted' if deleting else 'webcake.configuration_renamed',
                before=previous, after={**updated, 'scope': option['scope']})
        return Response({'id': option['id'], **updated, 'deleted': deleting})

    @extend_schema(request=ConfigurationEditInput, responses={200: OpenApiTypes.OBJECT, 409: OpenApiTypes.OBJECT})
    def patch(self, request):
        return self.change(request)

    @extend_schema(request=ConfigurationEditInput, responses={200: OpenApiTypes.OBJECT, 409: OpenApiTypes.OBJECT})
    def delete(self, request):
        return self.change(request, deleting=True)

    @extend_schema(request=ConfigurationInput, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        require_connections(request.auth)
        data = ConfigurationInput(data=request.data); data.is_valid(raise_exception=True)
        employee = str(data.validated_data.get('employee_uuid',''))
        team = str(data.validated_data.get('team_uuid',''))
        if team:
            from .webcake_teams import require_team
            require_team(request.auth,team,True)
        c, url = runtime()
        options = configuration_options(request.auth, c, list(connections(request.auth, c)))
        option = next((o for o in options if o['id'] == data.validated_data['configuration_id'] and (o['team_uuid']==team if team else employee in o['employees'])), None)
        if not option:
            raise PermissionDenied('Không có quyền dùng cấu hình này cho nhân sự đã chọn.')
        object_id = option['id'].split(':', 1)[1]
        if option['id'].startswith('api:'):
            from .webcake_api_configurations import header as api_header
            header = api_header(WebcakeApiConfiguration.objects.get(pk=object_id))
        elif option['scope'] == 'team':
            pilot = next(p for p in c['shared_ads_pilots'] if p.get('enabled') is True and p.get('scope') == 'team' and p.get('anchor_connection') == object_id)
            header = shared_header(c, pilot)
        else:
            row = connections(request.auth, c).get(pk=object_id, enabled=True)
            header = {'Authorization': 'Bearer ' + read_secret(row, c)}
        from .campaign_identity import report_display_references
        person = write_people(request.auth).get(employee)
        code = report_display_references([person])[employee]['code'] if person else None
        Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='webcake.configuration_read', kind='webcake',
                             object_uuid=object_id, before={}, after={'employee_uuid': employee, 'scope': option['scope']})
        return Response({**option, 'endpoint': url, 'method': 'POST', 'content_type': 'application/json',
                         'header': header, 'ads_code': code if option['scope'] == 'team' else None,
                         'fields': [{'source': f, 'target': f} for f in FIELDS], 'json_template': json_template()})
