from drf_spectacular.utils import OpenApiTypes, extend_schema
"""Read-only provenance for the published employee/day sales cell."""
from django.db.models import Count, Sum
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.exceptions import PermissionDenied, ValidationError
from .campaigns import allowed_team, identifier
from .sheet_metrics import dates, report_sheet
from .report_snapshot import report_snapshot
from .mkt_sales_display import ninety
from .models import WebcakeReportBinding, WebcakeReportOrder, WebcakeWebhookInbox
import json
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit
from django.conf import settings


def page_metadata():
    """Read configured page labels/URLs, never expose integration credentials."""
    try:
        config = json.loads(Path(settings.WEBCAKE_TEST_CONFIG).read_text(encoding='utf-8'))
        root = config.get('report_webhook', {})
        pages = [root, *root.get('additional_pages', [])]
        if config.get('dynamic_webhook_connections'):
            from .models import WebcakeConnectedPage
            pages = [{**p.config, 'page_name':p.name, 'location':p.location} for p in WebcakeConnectedPage.objects.all()]
        result = {}
        for page in pages:
            binding = page.get('report_binding', {})
            key = (str(page.get('organization_id', root.get('organization_id', ''))), str(binding.get('page_id', '')))
            url = urlsplit(page.get('location', ''))
            safe_url = urlunsplit((url.scheme, url.netloc, url.path, '', '')) if url.scheme == 'https' and url.hostname and not url.username and not url.password else ''
            result[key] = {'name': page.get('page_name', ''), 'url': safe_url, 'product_field': page.get('product_field', '')}
        return result
    except (OSError, ValueError, TypeError, AttributeError):
        return {}


class RevenueTraceView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        ctx = request.auth
        if ctx.get('role') not in {'ceo', 'accountant', 'leader', 'ads', 'viewer'}:
            raise PermissionDenied()
        team = allowed_team(ctx, request.query_params.get('team'))
        employee = identifier(request.query_params.get('employee'))
        refs = ctx.get('performance_employees', ctx['employees'])
        if not any(e['uuid'] == employee and e['team_uuid'] == team for e in refs):
            raise PermissionDenied()
        if ctx['role'] == 'ads' and not ctx.get('team_read_access') and employee != ctx['employee_uuid']:
            raise PermissionDenied()
        day = request.query_params.get('date')
        if not day:
            raise ValidationError('Cần chọn ngày.')
        period = dates(day, day)
        try:
            page = int(request.query_params.get('page', 1))
            review_page = int(request.query_params.get('review_page', 1))
            assert page > 0 and review_page > 0
        except (ValueError, AssertionError):
            raise ValidationError('Trang không hợp lệ.') from None
        with report_snapshot():
            from .webcake_reporting import period_bindings
            bindings = list(period_bindings(team,period).filter(employee_uuid=employee))
            from .models import SheetDay
            from .sheet_history import POLICY as HISTORY_POLICY
            if not bindings or SheetDay.objects.filter(team_uuid=team,date=day,batch__result__history_policy=HISTORY_POLICY).exists():
                base = report_sheet({'team': team, 'employee': employee, 'from': day, 'to': day}, ctx)
                row = next(iter(base['groups']['employee_date']), {})
                return Response({'source': 'sheet', 'amount': ninety(row.get('value')), 'count': row.get('count'),
                    'published_at': row.get('published_at'), 'version': row.get('version'),
                    'rows': [], 'review': [], 'review_count': 0, 'page': page})
            accepted = WebcakeReportOrder.objects.filter(binding__in=bindings, date=day, state='accepted')
            from django.db.models import Q
            from .sales_amount import sales_amount, webcake_shipping
            summary = {'count': 0, 'priced': 0, 'amount': None}
            native = {}
            for item in accepted.values('amount', 'currency', 'source__details').iterator(chunk_size=500):
                total, complete = sales_amount(item['amount'], webcake_shipping(item['source__details']))
                group = native.setdefault(item['currency'], {'currency': item['currency'], 'amount': None, 'count': 0})
                group['count'] += 1
                summary['count'] += 1
                if total is not None:
                    group['amount'] = (group['amount'] or 0) + total
                    if item['currency'] == 'VND':
                        summary['amount'] = (summary['amount'] or 0) + total
                        summary['priced'] += int(complete)
            # ADR-0075 (user 04/12/2026): the totals show 90% like the cell clicked; each order keeps its real price.
            summary['native_totals'] = [{**r, 'amount': ninety(r['amount'])} for r in native.values()]
            summary['amount'] = ninety(summary['amount'])
            deliveries = WebcakeWebhookInbox.objects.filter(team_uuid=team, employee_uuid=employee, source_day=day)
            # Only deliveries from this person's configured pages may appear.
            from django.db.models import Q
            scopes = Q(pk__in=[])
            for binding in bindings:
                scopes |= Q(organization_id=binding.organization_id, page_id=binding.page_id)
            deliveries = deliveries.filter(scopes)
            rows = []
            metadata = page_metadata()
            selected = list(accepted.select_related('source', 'binding', 'order').order_by('source__source_created_at', 'pk')[(page-1)*50:page*50])
            delivery_index = {(r.organization_id, str(r.page_id), r.display_id): r for r in
                deliveries.filter(display_id__in=[r.source.display_id for r in selected])}
            from .product_mapping import load_catalog, resolve_webcake
            product_catalog = load_catalog(team)
            for r in selected:
                source = r.source
                delivery = delivery_index.get((source.organization_id, str(r.binding.page_id), source.display_id))
                details = source.details
                meta = metadata.get((source.organization_id, str(r.binding.page_id)), {})
                fields = details.get('fields')
                product = fields.get(meta.get('product_field')) if isinstance(fields, dict) and meta.get('product_field') else None
                if not isinstance(product, str):
                    product = ''
                item = {'id': str(r.pk), 'display_id': source.display_id,
                    'placed_at': source.source_created_at, 'page_name': meta.get('name') or source.page_name,
                    'page_url': meta.get('url', ''),
                    'page_id': str(r.binding.page_id), 'amount': str(r.amount) if r.amount is not None else None, 'currency': r.currency,
                    'product': product.strip() or (delivery.product if delivery else ''),
                    'report_product': resolve_webcake(delivery.payload if delivery else details, product_catalog),
                    'shipping_fee': details.get('normalized', {}).get('shipping', details.get('shipping_fee')), 'price_mode': r.binding.price_mode,
                    'receive_count': delivery.receive_count if delivery else None,
                    'received_at': delivery.last_received_at if delivery else None,
                    'channel': 'webhook' if delivery else 'source_import'}
                if ctx.get('can_read_contacts') or ctx['role'] != 'ads':
                    item['customer_name'] = r.order.customer_name if r.order_id else str(details.get('full_name') or '')
                rows.append(item)
            review = deliveries.exclude(state='accepted')
            return Response({'source': 'webcake', **summary, 'rows': rows, 'page': page,
                'review_count': review.count(), 'review_page': review_page,
                'review': [{'id': str(r.pk), 'display_id': r.display_id, 'state': r.state,
                    'reason': r.reason, 'product': r.product} for r in review.order_by('received_at', 'pk')[(review_page-1)*50:review_page*50]]})
