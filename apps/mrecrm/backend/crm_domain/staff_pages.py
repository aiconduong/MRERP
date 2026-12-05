"""ADR-0139 (user 04/12/2026): "Page theo nhân sự", a second screen beside the Webcake tree of "Cấu hình kết nối →
Doanh số" (the tree stays as it is).

- A Team's Webcake and LadiPage pages are listed under every person who has counted orders on them, as the tree does,
  plus the pages a person added by hand (StaffPage). "Xóa" only takes a page off one person's list (StaffPageHidden);
  orders and sales never change.
- The holder of a hand-added page takes the Team's orders from that page that carry no Ads code at all (form code,
  campaign, POS marketer and link nickname all come first), only orders created after the page was added.
- Staff see and change only their own list; the Team's Leader/CEO see and change everyone's and may move a page.
Never a customer name or phone.
"""
import re
import uuid
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from urllib.parse import urlsplit

from django.db import IntegrityError, transaction
from django.db.models import Count, Max
from django.utils import timezone
from drf_spectacular.utils import OpenApiTypes, extend_schema
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import Audit, StaffPage, StaffPageHidden, WebcakeConnectedPage, WebcakeReportOrder
from .webcake_manage import WebcakeManageView, read_people, require_connections
from .webcake_test import ZONE

KINDS = ('webcake', 'ladipage')
QUIET_AFTER = timedelta(days=3)
DISPLAY = Decimal('0.9')  # ADR-0075: sales are shown at 90 %
HOST = re.compile(r'^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$')


def page_key(link):
    """host/path of a page link: lower-case host, no scheme, www, query, fragment or last slash. '' when unusable."""
    raw = str(link or '').strip()
    if not raw:
        return ''
    if '://' not in raw:
        raw = 'https://' + raw
    try:
        parts = urlsplit(raw)
        host = (parts.netloc.rsplit('@', 1)[-1]).lower()
    except ValueError:
        return ''
    if host.startswith('www.'):
        host = host[4:]
    if not HOST.match(host):
        return ''
    path = re.sub(r'/+', '/', parts.path or '').rstrip('/')
    return (host + path)[:600]


def order_moment(payload, source_timezone='UTC'):
    from zoneinfo import ZoneInfo
    from django.utils.dateparse import parse_datetime
    try:
        moment = parse_datetime(str((payload or {}).get('inserted_at') or ''))
    except ValueError:
        return None
    if moment and timezone.is_naive(moment):
        moment = moment.replace(tzinfo=ZoneInfo(source_timezone or 'UTC'))
    return moment


def page_holder(team, payload, source_timezone='UTC'):
    """The person who holds by hand the page an order came from, when the order was created after the page was added.
    None otherwise (no page, nobody holds it, an older order)."""
    key = page_key((payload or {}).get('location'))
    moment = order_moment(payload, source_timezone)
    if not key or not team or moment is None:
        return None
    try:
        row = StaffPage.objects.filter(team_uuid=team, page_key=key).only('employee_uuid', 'held_since').first()
    except Exception:  # an image without the table (older worker) keeps the usual rules
        return None
    return str(row.employee_uuid) if row and moment >= row.held_since else None


def scope(ctx, team):
    """(manager, people of the Team this caller may see and change). Staff: only themselves."""
    from .webcake_teams import require_team, teams
    require_connections(ctx)
    require_team(ctx, team)
    manager = ctx.get('role') in {'ceo', 'leader'} and any(t['uuid'] == str(team) for t in teams(ctx, True))
    people = {k: v for k, v in read_people(ctx).items() if str(v.get('team_uuid')) == str(team)}
    if not manager:
        me = str(ctx.get('employee_uuid') or '')
        people = {k: v for k, v in people.items() if k == me}
    return manager, people


def month_of(raw):
    today = timezone.now().astimezone(ZONE).date()
    if not raw:
        return today.replace(day=1)
    try:
        first = date.fromisoformat(str(raw) + '-01')
    except ValueError:
        raise ValidationError({'month': 'Tháng không hợp lệ (YYYY-MM).'}) from None
    return first


def listing(ctx, team, first):
    from .sales_amount import rate_config, sales_amount, vnd, webcake_shipping
    from .webcake_setup import runtime
    manager, people = scope(ctx, team)
    c, _ = runtime()
    org = c['report_webhook']['organization_id']
    pages = list(WebcakeConnectedPage.objects.filter(connection__team_uuid=team, connection__organization_id=org)
                 .only('page_id', 'name', 'location', 'config'))
    ids = [p.pk for p in pages]
    accepted = WebcakeReportOrder.objects.filter(binding__organization_id=org, binding__page_id__in=ids, binding__team_uuid=team,
                                                 state='accepted', source__known_test=False)
    # Listed under everyone with counted orders on the page (the Webcake tree's rule).
    on_page = defaultdict(set)
    for page_id, person in accepted.values_list('binding__page_id', 'binding__employee_uuid').distinct():
        if person:
            on_page[str(page_id)].add(str(person))
    last = {str(r['binding__page_id']): r['at'] for r in accepted.values('binding__page_id').annotate(at=Max('source__source_created_at'))}
    end = (first.replace(day=28) + timedelta(days=4)).replace(day=1)
    rate = rate_config(str(team), first.isoformat()[:7])
    cells = defaultdict(lambda: [0, Decimal(0), False])  # (page, person) -> orders, VND, any unknown amount
    for row in accepted.filter(date__gte=first, date__lt=end).values(
            'binding__page_id', 'binding__employee_uuid', 'amount', 'currency', 'source__details__normalized__version',
            'source__details__normalized__shipping', 'source__details__shipping_fee'):
        shipping = webcake_shipping({'normalized': {'version': row['source__details__normalized__version'],
                                                    'shipping': row['source__details__normalized__shipping']},
                                     'shipping_fee': row['source__details__shipping_fee']})
        native, _ = sales_amount(row['amount'], shipping)
        money = vnd(native, row['currency'], rate)
        cell = cells[(str(row['binding__page_id']), str(row['binding__employee_uuid']))]
        cell[0] += 1
        if money is None:
            cell[2] = True
        else:
            cell[1] += money
    shown = lambda money, unknown: None if unknown and not money else format((money * DISPLAY).quantize(Decimal('1')), 'f')
    held = {s.page_key: s for s in StaffPage.objects.filter(team_uuid=team)}
    hidden = set(StaffPageHidden.objects.filter(team_uuid=team).values_list('employee_uuid', 'page_key'))
    hidden = {(str(e), k) for e, k in hidden}
    now = timezone.now()
    out, keys = [], set()

    def add(key, kind, name, link, page_id, listed):
        stats = {}
        for person in listed:
            count, money, unknown = cells.get((page_id, person), (0, Decimal(0), False)) if page_id else (0, Decimal(0), False)
            stats[person] = {'orders': count, 'sales': shown(money, unknown) if count else None}
        at = last.get(page_id) if page_id else None
        sp = held.get(key)
        out.append({'key': key, 'kind': kind, 'name': name, 'link': link, 'people': sorted(listed),
                    'holder': str(sp.employee_uuid) if sp else None, 'staff_page': str(sp.uuid) if sp else None,
                    'held_since': sp.held_since if sp else None, 'stats': stats, 'last_order_at': at,
                    'state': 'active' if at and now - at <= QUIET_AFTER else 'quiet' if at else 'none'})

    for p in pages:
        key = page_key(p.location) or 'id:' + str(p.pk)
        if key in keys:
            continue  # two page records of one link: the first one is listed
        keys.add(key)
        listed = set(on_page.get(str(p.pk), set()))
        if key in held:
            listed.add(str(held[key].employee_uuid))
        listed = {e for e in listed if (e, key) not in hidden and e in people}
        unowned = not on_page.get(str(p.pk)) and key not in held
        if not listed and not (manager and unowned):
            continue
        kind = 'ladipage' if (p.config or {}).get('source_platform') == 'ladipage' else 'webcake'
        add(key, kind, p.name or '', p.location or '', str(p.pk), listed)
    for key, sp in held.items():
        if key in keys:
            continue
        holder = str(sp.employee_uuid)
        if holder in people and (holder, key) not in hidden:
            add(key, sp.kind, '', 'https://' + key, None, {holder})
    for item in out:
        item['manual'] = item['holder'] is not None
    from .campaign_identity import report_display_references
    labels = report_display_references(list(people.values())) if people else {}
    return {'month': first.isoformat()[:7], 'can_manage': manager, 'me': str(ctx.get('employee_uuid') or ''),
            'people': [{'uuid': k, 'name': v.get('name') or v.get('code', ''), 'code': labels.get(k, {}).get('code') or v.get('code', '')}
                       for k, v in sorted(people.items(), key=lambda kv: (kv[1].get('name') or '').casefold())],
            'pages': out}


class StaffPageBody(serializers.Serializer):
    team = serializers.UUIDField()
    employee = serializers.UUIDField(required=False)
    kind = serializers.ChoiceField(choices=KINDS, required=False)
    link = serializers.CharField(required=False, max_length=1500)
    key = serializers.CharField(required=False, max_length=600)
    uuid = serializers.UUIDField(required=False)


def audit(ctx, action, obj, before=None, after=None):
    Audit.objects.create(actor_uuid=uuid.UUID(str(ctx.get('employee_uuid') or uuid.UUID(int=0))), action=action, kind='staff_page',
                         object_uuid=obj, before=before or {}, after=after or {}, reason='ADR-0139 Page theo nhân sự')


def taken_message(ctx, team, sp):
    name = next((e.get('name') for e in ctx.get('employees', []) if str(e.get('uuid')) == str(sp.employee_uuid)), '') or 'người khác'
    return f'Page này đang do {name} giữ. Nhờ Leader chuyển.'


class StaffPagesView(WebcakeManageView):
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        team = request.query_params.get('team') or ''
        try:
            team = str(uuid.UUID(team))
        except ValueError:
            raise ValidationError({'team': 'Team không hợp lệ.'}) from None
        return Response(listing(request.auth, team, month_of(request.query_params.get('month'))),
                        headers={'Cache-Control': 'private, no-store'})

    def body(self, request):
        s = StaffPageBody(data=request.data)
        s.is_valid(raise_exception=True)
        q = s.validated_data
        manager, people = scope(request.auth, str(q['team']))
        return q, str(q['team']), manager, people

    @staticmethod
    def person(q, people):
        employee = str(q.get('employee') or '')
        if employee not in people:
            raise PermissionDenied('Nhân sự không thuộc phạm vi được sửa.')
        return employee

    @extend_schema(request=StaffPageBody, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        q, team, manager, people = self.body(request)
        employee = self.person(q, people)
        key = page_key(q.get('link'))
        if not key:
            raise ValidationError({'link': 'Dán link page, ví dụ ten-mien.com/duong-dan.'})
        with transaction.atomic():
            sp = StaffPage.objects.select_for_update().filter(team_uuid=team, page_key=key).first()
            if sp and str(sp.employee_uuid) != employee:
                raise ValidationError({'link': taken_message(request.auth, team, sp)})
            if not sp:
                try:
                    with transaction.atomic():
                        sp = StaffPage.objects.create(team_uuid=team, employee_uuid=employee, kind=q.get('kind') or 'webcake',
                                                      page_key=key, held_since=timezone.now(), created_by=request.auth['employee_uuid'])
                except IntegrityError:
                    raise ValidationError({'link': 'Page vừa được người khác thêm. Tải lại rồi thử lại.'}) from None
                audit(request.auth, 'staff_page.added', sp.uuid, after={'team': team, 'employee': employee, 'kind': sp.kind, 'page': key})
            StaffPageHidden.objects.filter(team_uuid=team, employee_uuid=employee, page_key=key).delete()
        return Response(listing(request.auth, team, month_of(request.data.get('month'))), status=201)

    @extend_schema(request=StaffPageBody, responses=OpenApiTypes.OBJECT)
    def patch(self, request):
        q, team, manager, people = self.body(request)
        if not q.get('uuid'):
            raise ValidationError({'uuid': 'Thiếu page.'})
        with transaction.atomic():
            sp = StaffPage.objects.select_for_update().filter(uuid=q['uuid'], team_uuid=team).first()
            if not sp or str(sp.employee_uuid) not in people:
                raise PermissionDenied('Page không thuộc phạm vi được sửa.')
            before = {'employee': str(sp.employee_uuid), 'kind': sp.kind, 'page': sp.page_key}
            key = page_key(q['link']) if q.get('link') is not None else sp.page_key
            if not key:
                raise ValidationError({'link': 'Dán link page, ví dụ ten-mien.com/duong-dan.'})
            holder = str(sp.employee_uuid)
            if q.get('employee') and str(q['employee']) != holder:
                if not manager:
                    raise PermissionDenied('Chỉ Leader/CEO chuyển page sang người khác.')
                holder = self.person(q, people)
            other = StaffPage.objects.filter(team_uuid=team, page_key=key).exclude(pk=sp.pk).first()
            if other:
                raise ValidationError({'link': taken_message(request.auth, team, other)})
            if holder != str(sp.employee_uuid) or key != sp.page_key:
                sp.held_since = timezone.now()  # ADR-0139: only orders after the change follow the new holder/page
            sp.employee_uuid, sp.page_key, sp.kind = holder, key, q.get('kind') or sp.kind
            sp.save()
            StaffPageHidden.objects.filter(team_uuid=team, employee_uuid=holder, page_key=key).delete()
            audit(request.auth, 'staff_page.changed', sp.uuid, before=before, after={'employee': holder, 'kind': sp.kind, 'page': key})
        return Response(listing(request.auth, team, month_of(request.data.get('month'))))

    @extend_schema(request=StaffPageBody, responses=OpenApiTypes.OBJECT)
    def delete(self, request):
        q, team, manager, people = self.body(request)
        employee = self.person(q, people)
        key = str(q.get('key') or '')
        if not key:
            raise ValidationError({'key': 'Thiếu page.'})
        with transaction.atomic():
            sp = StaffPage.objects.select_for_update().filter(team_uuid=team, page_key=key, employee_uuid=employee).first()
            if sp:
                audit(request.auth, 'staff_page.removed', sp.uuid, before={'employee': employee, 'kind': sp.kind, 'page': key})
                sp.delete()
            hidden, made = StaffPageHidden.objects.get_or_create(team_uuid=team, employee_uuid=employee, page_key=key,
                                                                 defaults={'created_by': request.auth['employee_uuid']})
            if made:
                audit(request.auth, 'staff_page.hidden', hidden.uuid, after={'employee': employee, 'page': key})
        return Response(listing(request.auth, team, month_of(request.data.get('month'))))
