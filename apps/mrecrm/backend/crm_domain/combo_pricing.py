from drf_spectacular.utils import OpenApiTypes, extend_schema
from collections import defaultdict
from decimal import Decimal
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.exceptions import ValidationError
from .models import CompanyOrderSource, ImportBatch, Audit, WriteLock
from .policy import require_write, scope, allowed_batch
from .services import Conflict
from .combo_price_v1 import CURRENCIES, extract


class PriceInput(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)
    amount = serializers.DecimalField(max_digits=18, decimal_places=2, min_value=Decimal(0))
    currency = serializers.ChoiceField(choices=CURRENCIES)
    shipping = serializers.DecimalField(max_digits=18, decimal_places=2, min_value=Decimal(0), allow_null=True, default=None)
    reason = serializers.CharField(max_length=1000, allow_blank=False)


def validated(request):
    form = PriceInput(data=request.data); form.is_valid(raise_exception=True)
    v = form.validated_data
    price = {'amount': str(v['amount']), 'currency': v['currency'],
             'shipping': str(v['shipping']) if v['shipping'] is not None else None,
             'source': 'manual', 'confirmed_by': request.auth['employee_uuid'], 'confirmed_at': timezone.now().isoformat()}
    return v, price


class OrderPriceView(APIView):
    @extend_schema(request=PriceInput, responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self, request, uuid, source=False):
        require_write(request.auth, 'orders')
        v, price = validated(request)
        WriteLock.objects.select_for_update().get(pk=1)
        s = get_object_or_404(scope(CompanyOrderSource.objects.select_for_update(), request.auth), **({'pk':uuid, 'state__in':['accepted','pending']} if source else {'order_id':uuid,'state':'accepted'}))
        if s.version != v['version']: raise Conflict()
        before = s.pricing
        s.pricing = price; s.version += 1; s.save(update_fields=['pricing', 'version'])
        Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='company_order.price', kind='orders' if s.order_id else 'company_orders',
            object_uuid=s.order_id or s.pk, before=before, after=price, reason=v['reason'])
        from .views import payload
        return Response({'pricing':s.pricing,'version':s.version} if source else payload(s.order, request.auth, True))


class PreviewPriceView(APIView):
    @extend_schema(request=PriceInput, responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self, request, uuid, row_number):
        require_write(request.auth, 'orders')
        v, price = validated(request)
        batch = get_object_or_404(ImportBatch.objects.select_for_update(), pk=uuid, kind='company_orders')
        allowed_batch(batch, request.auth)
        if batch.version != v['version']: raise Conflict()
        if batch.committed_at or batch.expires_at <= timezone.now(): raise ValidationError('Đợt nhập đã xác nhận hoặc hết hạn.')
        row = next((r for r in batch.rows if r['row_number'] == row_number and r['state'] in {'ready','pending'}), None)
        if row is None: raise ValidationError('Dòng không thể sửa giá.')
        before = row.get('pricing', extract(row.get('package')))
        row['pricing'] = price; batch.version += 1; batch.save(update_fields=['rows','version'])
        Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='company_order.preview_price', kind='company_orders',
            object_uuid=batch.pk, before={'row_number':row_number, **before}, after={'row_number':row_number, **price}, reason=v['reason'])
        from .company_orders import company_payload
        return Response(company_payload(batch, request.auth))


from .sales_amount import sales_amount, webcake_shipping


def sales_summary(qs):
    """One accepted order once, separate currency totals; never mutate VND reports.

    Reads only the columns the totals need. Loading whole orders with their Webcake source `details`
    and company source `row` JSON made the orders list take ~2 s on a few thousand orders (23/11/2026)."""
    from django.db.models.fields.json import KeyTransform
    from .models import OrderLine
    buckets = {k:{} for k in ('total','employee','employee_day','team','date','product')}
    ids = qs.order_by().values('pk')
    products_of = defaultdict(set)
    for order_id, product in OrderLine.objects.filter(order_id__in=ids).values_list('order_id', 'product').iterator(chunk_size=2000):
        products_of[order_id].add(product)
    rows = (qs.model.objects.filter(pk__in=ids).order_by()
            .annotate(_normalized=KeyTransform('normalized', 'webcake_report__source__details'),
                      _shipping_fee=KeyTransform('shipping_fee', 'webcake_report__source__details'))
            .values('pk', 'date', 'employee_uuid', 'employee_name', 'team_uuid', 'team_name', 'company_source__pricing',
                    'webcake_report__id', 'webcake_report__amount', 'webcake_report__currency', '_normalized', '_shipping_fee'))
    for o in rows.iterator(chunk_size=2000):
        p = o['company_source__pricing'] or {}
        if o['webcake_report__id'] is not None:
            p = {'amount':o['webcake_report__amount'], 'currency':o['webcake_report__currency'],
                 'shipping':webcake_shipping({'normalized':o['_normalized'], 'shipping_fee':o['_shipping_fee']})}
        # A multi-product order has no allocation: keep it as one basket.
        products = sorted(products_of.get(o['pk'], ()))
        day, employee = o['date'], o['employee_uuid']
        dimensions = {'total':('all','Tất cả'), 'employee':(str(employee),o['employee_name'] or 'Chưa phân công'),
                      'employee_day':(f'{day}:{employee}',o['employee_name'] or 'Chưa phân công'),
                      'team':(str(o['team_uuid']),o['team_name']), 'date':(str(day),str(day)),
                      'product':(' / '.join(products),' / '.join(products) or 'Chưa có sản phẩm')}
        for kind,(key,label) in dimensions.items():
            b=buckets[kind].setdefault(key,{'key':key,'name':label,'count':0,'priced_count':0,'currencies':defaultdict(Decimal)})
            if kind == 'employee_day':
                b.update(date=str(day), employee_uuid=str(employee) if employee else None)
            b['count']+=1
            if p.get('amount') is not None and p.get('currency'):
                total, complete = sales_amount(p['amount'], p.get('shipping'))
                b['priced_count'] += int(complete)
                b['currencies'][p['currency']] += total
    buckets['employee_day'] = dict(sorted(buckets['employee_day'].items(), reverse=True))
    return {kind:[{**b,'currencies':{c:format(v,'f') for c,v in b['currencies'].items()}} for b in values.values()] for kind,values in buckets.items()}
