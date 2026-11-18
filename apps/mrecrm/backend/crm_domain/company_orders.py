"""Company's headerless XLSX intake. Source rows are not orders until accepted."""
import hashlib
import json
import re
import uuid
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from io import BytesIO
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from zipfile import ZipFile, BadZipFile
from xml.etree.ElementTree import ParseError
from defusedxml.common import DefusedXmlException

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import extend_schema, OpenApiTypes

from .campaign_identity import source_references
from .combo_price_v1 import extract
from .models import CompanyOrderSource, Order, OrderLine, ImportBatch, Audit, WriteLock
from .policy import require_write, allowed_batch, scope
from .services import Conflict, revalidate_refs, snapshot

KIND = 'company_orders'
DUPLICATE_REASON = 'Tự loại: trùng SĐT + sản phẩm + ngày, chỉ nhận đơn đầu tiên'


def normalized(value):
    return ' '.join(str(value or '').split())


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def phone(value):
    return re.sub(r'[\s()+.\-]', '', normalized(value))


def duplicate_key(number, product, day):
    return digest([phone(number), normalized(product).casefold(), str(day)])


def parse(raw, name, zone, mapping, ctx):
    if not name.lower().endswith('.xlsx') or len(raw) > 10 * 1024 * 1024:
        raise ValidationError('Chỉ nhận XLSX tối đa 10 MB.')
    try:
        tz = ZoneInfo(zone)
    except (ZoneInfoNotFoundError, ValueError, TypeError):
        raise ValidationError('Múi giờ nguồn không hợp lệ.') from None
    if not isinstance(mapping, dict) or any(not isinstance(v, str) for v in mapping.values()):
        raise ValidationError('Mapping nhân sự không hợp lệ.')
    try:
        with ZipFile(BytesIO(raw)) as z:
            if sum(i.file_size for i in z.infolist()) > 50 * 1024 * 1024 or any('vbaproject' in i.filename.lower() for i in z.infolist()):
                raise ValueError()
        book = load_workbook(BytesIO(raw), read_only=True, data_only=False, keep_links=False)
        rows = []
        for sheet_index, sheet in enumerate(book):
            for index, cells in enumerate(sheet.iter_rows(), 1):
                if index > 5000 or len(cells) > 100:
                    raise ValidationError('Tối đa 5.000 dòng và 100 cột mỗi sheet.')
                if any(c.data_type == 'f' for c in cells):
                    raise ValidationError('File có công thức. Dán giá trị trước khi nhập.')
                if not any(c.value is not None for c in cells):
                    continue
                if sheet_index:
                    raise ValidationError('File công ty chỉ nhận một sheet dữ liệu không có tiêu đề.')
                values = [c.value for c in cells]
                while values and values[-1] is None:
                    values.pop()
                rows.append((index, values))
        book.close()
    except ValidationError:
        raise
    except (BadZipFile, ValueError, KeyError, OSError, TypeError, ParseError, DefusedXmlException):
        raise ValidationError('Không đọc được XLSX hợp lệ.') from None
    aliases = defaultdict(set)
    people = {e['uuid']: e for e in ctx['employees']}
    teams = {t['uuid']: t for t in ctx['teams']}
    for e in source_references(ctx['employees']):
        aliases[normalized(e['code']).upper()].add(e['uuid'])
    result = []
    for index, values in rows:
        raw_values = [v.isoformat() if isinstance(v, datetime) else str(v) if v is not None else '' for v in values]
        values += [None] * max(0, 20-len(values))
        row = {'row_number': index, 'raw': raw_values, 'timezone': zone,
               'fingerprint': digest(raw_values), 'errors': [], 'state': 'ready'}
        # Drafts must not require identity mapping or become Orders.
        if normalized(values[19]).casefold() == 'draft form':
            row['state'] = 'excluded'; result.append(row); continue
        try:
            stamp = values[0] if isinstance(values[0], datetime) else datetime.fromisoformat(str(values[0]))
            stamp = stamp.replace(tzinfo=tz) if stamp.tzinfo is None else stamp.astimezone(tz)
            row.update(placed_at=stamp.isoformat(), date=stamp.date().isoformat())
        except (ValueError, TypeError):
            row['errors'].append('Ngày/giờ ở cột A không hợp lệ.')
        row.update(customer_name=normalized(values[1]), customer_phone=phone(values[2]),
                   customer_address=', '.join(normalized(v) for v in values[3:7] if normalized(v)),
                   package=normalized(values[8]), product=normalized(values[9]),
                   source_code=normalized(values[10]).upper(), landing_url=normalized(values[12]))
        row['pricing'] = extract(row.get('package'))
        for field, limit in [('customer_name',160),('customer_phone',40),('customer_address',500),('product',200),('package',2000),('landing_url',8000)]:
            if len(row[field]) > limit:
                row['errors'].append(f'{field}: vượt giới hạn {limit} ký tự.')
        if not row['customer_phone'] or not re.fullmatch(r'\d+', row['customer_phone']):
            row['errors'].append('Thiếu/sai điện thoại cột C; cần giữ mã quốc gia và số dạng text.')
        if not row['product']:
            row['errors'].append('Thiếu sản phẩm cột J.')
        candidates = aliases.get(row['source_code'], set())
        eid = mapping.get(row['source_code']) or (next(iter(candidates)) if len(candidates) == 1 else None)
        person = people.get(eid)
        team = teams.get(person['team_uuid']) if person else None
        if not person or not team:
            row['errors'].append('Chọn nhân sự/Team cho mã nguồn.'); row['unmapped'] = True
        else:
            row.update(employee_uuid=eid, employee_name=person['name'], team_uuid=team['uuid'], team_name=team['name'])
        if row['errors']:
            row['state'] = 'error'
        else:
            row['duplicate_key'] = duplicate_key(row['customer_phone'], row['product'], row['date'])
        result.append(row)
    if not result:
        raise ValidationError('File không có dữ liệu.')
    return result


def classify(rows, ctx):
    rows = [dict(r) for r in rows]
    ready = [r for r in rows if r['state'] not in {'error','excluded'}]
    fingerprints = {r['fingerprint'] for r in ready}
    existing = {s.fingerprint: s for s in CompanyOrderSource.objects.filter(fingerprint__in=fingerprints)}
    visible = set(scope(CompanyOrderSource.objects.filter(fingerprint__in=fingerprints), ctx).values_list('fingerprint', flat=True))
    keys = Counter(r['duplicate_key'] for r in ready)
    previous_keys = set(CompanyOrderSource.objects.exclude(state='excluded').filter(duplicate_key__in=keys).values_list('duplicate_key', flat=True))
    # Include legacy CRM orders; never reveal the matching customer's other Team.
    days = {r['date'] for r in ready}
    legacy = Order.objects.filter(date__in=days, company_source__isnull=True).prefetch_related('lines')
    for order in legacy:
        for line in order.lines.all():
            previous_keys.add(duplicate_key(order.customer_phone, line.product, order.date))
    # Same phone + product + day: only the first order counts (user decision 18/11/2026).
    # An order already in CRM is first; otherwise the earliest row of the file wins.
    first = {}
    for row in sorted(ready, key=lambda r: (r.get('placed_at') or '', r['row_number'])):
        first.setdefault(row['duplicate_key'], row['fingerprint'])
    seen = set()
    for row in ready:
        fp = row['fingerprint']
        if fp in existing and fp not in visible:
            row['state'] = 'error'; row['errors'] = ['Dòng đã tồn tại ngoài phạm vi được phép.']
        elif fp in existing or fp in seen:
            row['state'] = 'existing'
        elif row['duplicate_key'] in previous_keys or (keys[row['duplicate_key']] > 1 and first[row['duplicate_key']] != fp):
            row['state'] = 'excluded'; row['excluded_reason'] = DUPLICATE_REASON
        else:
            row['state'] = 'ready'
        seen.add(fp)
    return rows


def company_payload(batch, ctx):
    allowed_batch(batch, ctx)
    return {'uuid':str(batch.pk),'kind':KIND,'filename':batch.filename,'version':batch.version,
            'rows':[{**r, 'pricing':r.get('pricing') or extract(r.get('package'))} for r in batch.rows], 'errors':batch.errors,'counts':dict(Counter(r['state'] for r in batch.rows)),
            'committed_at':batch.committed_at,'result':batch.result}


def preview_company(upload, zone, mapping, ctx):
    require_write(ctx, 'orders')
    if upload.size > 10*1024*1024:
        raise ValidationError('File vượt 10 MB.')
    raw = upload.read()
    rows = classify(parse(raw, upload.name, zone, mapping, ctx), ctx)
    key = f'sources/{uuid.uuid4().hex}.xlsx'
    path = settings.MEDIA_ROOT / key
    path.parent.mkdir(parents=True, exist_ok=True); path.write_bytes(raw)
    try:
        batch = ImportBatch.objects.create(kind=KIND,actor_uuid=ctx['employee_uuid'],filename=Path(upload.name).name[:255],
            storage_key=key,sha256=hashlib.sha256(raw).hexdigest(),rows=rows,
            errors=[{'row':r['row_number'],'message':'; '.join(r['errors'])} for r in rows if r['errors']],
            team_uuids=sorted({r['team_uuid'] for r in rows if r.get('team_uuid')}),expires_at=timezone.now()+timedelta(days=90))
    except Exception:
        path.unlink(missing_ok=True); raise
    return company_payload(batch, ctx)


def create_order(item, ctx):
    r = item.row
    obj = Order.objects.create(code='WC-'+item.pk.hex[:20].upper(),date=item.date,team_uuid=item.team_uuid,
        team_name=r['team_name'],employee_uuid=item.employee_uuid,employee_name=r['employee_name'],source='Webcake file',
        customer_name=r['customer_name'],customer_phone=r['customer_phone'],customer_address=r['customer_address'],
        processing='Mới',delivery='Chưa có dữ liệu giao hàng',payment='Chưa xác định',value=None)
    OrderLine.objects.create(order=obj,code='L1',product=r['product'],quantity=None,unit_price=None)
    item.order=obj; item.state='accepted'
    Audit.objects.create(actor_uuid=ctx['employee_uuid'],action='company_order.create',kind='orders',object_uuid=obj.pk,after=snapshot(obj))


@transaction.atomic
def commit_company(batch_id, version, ctx):
    require_write(ctx,'orders')
    WriteLock.objects.select_for_update().get(pk=1)
    batch = get_object_or_404(ImportBatch.objects.select_for_update(),pk=batch_id,kind=KIND)
    allowed_batch(batch,ctx)
    if batch.committed_at:
        return company_payload(batch,ctx)
    if batch.version != version:
        raise Conflict()
    if batch.errors or batch.expires_at <= timezone.now():
        raise ValidationError('File còn lỗi hoặc đã hết hạn; xem trước lại.')
    revalidate_refs([r for r in batch.rows if r['state'] != 'excluded'],ctx)
    current = classify(batch.rows, ctx)
    if [r['state'] for r in current] != [r['state'] for r in batch.rows]:
        raise Conflict('Có đơn mới trùng sau khi xem trước. Hãy xem trước lại file.')
    counts = {'created':0,'pending':0,'excluded':0,'unchanged':0,'updated':0}
    for r in current:
        state=r['state']
        if state in {'excluded','existing'}:
            counts['excluded' if state=='excluded' else 'unchanged']+=1; continue
        item=CompanyOrderSource(fingerprint=r['fingerprint'],duplicate_key=r['duplicate_key'],batch=batch,
             row_number=r['row_number'],team_uuid=r['team_uuid'],employee_uuid=r['employee_uuid'],date=r['date'],row=r,pricing=r.get('pricing') or extract(r.get('package')))
        if state=='ready':
            create_order(item,ctx); counts['created']+=1
        else:
            counts['pending']+=1
        item.save()
    batch.result=counts;batch.committed_at=timezone.now();batch.version+=1;batch.save()
    Audit.objects.create(actor_uuid=ctx['employee_uuid'],action='company_order.import',kind=KIND,object_uuid=batch.pk,after=counts)
    return company_payload(batch,ctx)


class CompanyReviewView(APIView):
    http_method_names = ['get', 'head', 'options']
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self,request):
        require_write(request.auth,'orders')
        from .history_access import visible
        qs=visible(scope(CompanyOrderSource.objects.filter(state='pending'),request.auth),request.auth).order_by('-date','-uuid')
        from .review_filters import review_filters
        qs=review_filters(qs,request.query_params,ctx=request.auth)
        try:
            page=int(request.query_params.get('page',1))
            if page<1: raise ValueError()
        except ValueError: raise ValidationError('Trang không hợp lệ.') from None
        results=[]
        for x in qs[(page-1)*50:page*50]:
            matches=[]
            for other in visible(scope(CompanyOrderSource.objects.filter(duplicate_key=x.duplicate_key).exclude(pk=x.pk).exclude(state='excluded'),request.auth),request.auth).select_related('order')[:20]:
                matches.append({'uuid':str(other.pk),'code':other.order.code if other.order else 'Chờ kiểm tra',
                    'placed_at':other.row.get('placed_at'),'customer_name':other.row.get('customer_name'),
                    'package':other.row.get('package'),'employee_name':other.row.get('employee_name')})
            for old in scope(Order.objects.filter(date=x.date,company_source__isnull=True),request.auth).prefetch_related('lines'):
                if any(duplicate_key(old.customer_phone,l.product,old.date)==x.duplicate_key for l in old.lines.all()):
                    matches.append({'code':old.code,'placed_at':str(old.date),'customer_name':old.customer_name,'employee_name':old.employee_name})
                    if len(matches)>=20:break
            results.append({'uuid':str(x.pk),'version':x.version,'pricing':x.pricing,'duplicate_group':x.duplicate_key,'row':x.row,'matches':matches})
        return Response({'count':qs.count(),'results':results})

    @extend_schema(request=OpenApiTypes.OBJECT,responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self,request,uuid):
        require_write(request.auth,'orders')
        WriteLock.objects.select_for_update().get(pk=1)
        item=get_object_or_404(scope(CompanyOrderSource.objects.select_for_update(),request.auth),pk=uuid)
        action=request.data.get('action');reason=request.data.get('reason','')
        if action not in {'keep','exclude'} or not isinstance(reason,str) or not 1<=len(reason.strip())<=1000:
            raise ValidationError('Chọn giữ/loại và ghi lý do (tối đa 1.000 ký tự).')
        if item.version!=request.data.get('version') or item.state!='pending': raise Conflict()
        # Historical Team stays fixed; current Team scope still governs review.
        if action=='keep': create_order(item,request.auth)
        else: item.state='excluded'
        item.resolved_by=request.auth['employee_uuid'];item.resolved_at=timezone.now();item.reason=reason.strip();item.version+=1;item.save()
        Audit.objects.create(actor_uuid=request.auth['employee_uuid'],action='company_order.'+action,kind=KIND,
                             object_uuid=item.pk,after={'state':item.state,'order_uuid':str(item.order_id) if item.order_id else None},reason=item.reason)
        return Response({'uuid':str(item.pk),'state':item.state,'version':item.version})


class CompanyReviewDetailView(CompanyReviewView):
    http_method_names = ['post', 'options']
