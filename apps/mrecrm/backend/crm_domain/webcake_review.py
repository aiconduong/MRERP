from drf_spectacular.utils import OpenApiTypes, extend_schema
"""Receipt decisions and order projection share the published Webcake ledger."""
import hashlib
import re
from datetime import timedelta
from zoneinfo import ZoneInfo
from django.db import transaction
from django.db.models import Count, Sum, Max, Q, F
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from .models import Audit, WebcakeWebhookInbox, WebcakeReportOrder, Order, OrderLine
from .services import Conflict
from .webcake_blacklist import check, normalize_phone, BlacklistUnavailable, lock
from .webcake_customer import customer_data, customer_issue
from .webcake_address import address_text, customer_address


SOURCE_TZ = ZoneInfo('Asia/Ho_Chi_Minh')

# ADR-0085: orders the system drops by itself (not recorded, no revenue); they never wait in review.
AUTO_EXCLUDED = {
    'duplicate_auto_excluded': 'Tự loại: trùng đơn',
    'no_product_auto_excluded': 'Tự loại: không chọn sản phẩm',
    'invalid_phone_auto_excluded': 'Tự loại: SĐT sai',
    'phone_blacklisted': 'Tự loại: SĐT trong blacklist',
    'ads_code_missing_excluded': 'Tự loại: form thiếu mã Ads',
    'source_status_cancelled': 'Tự loại: Webcake đã huỷ đơn',
    'pos_canceled': 'Tự loại: POS đã huỷ đơn',
}


def order_moment(inserted_at, fallback):
    """Customer order time; Webcake sends both naive local and UTC strings."""
    try: created = parse_datetime(str(inserted_at or ''))
    except (TypeError, ValueError): created = None
    if created is None: return fallback
    return created.replace(tzinfo=SOURCE_TZ) if timezone.is_naive(created) else created


def newest_pks(qs):
    """Newest order day first, then newest order time; one light query, no payloads."""
    from datetime import date
    from django.db.models.fields.json import KT
    rows = qs.values_list('pk', 'source_day', 'received_at', KT('payload__inserted_at'))
    rows = sorted(rows, key=lambda r: (r[1] or date.min, order_moment(r[3], r[2]), r[2], str(r[0])), reverse=True)
    return [r[0] for r in rows]


def identity(c, payload):
    payload = customer_data(payload)
    mapping = c.get('form_mapping')
    from .currencies import FOREIGN
    if not mapping and c.get('dynamic_page') and payload.get('currency') in FOREIGN:
        from .webcake_team_mapping import default_policy  # 25/11 / ADR-0108: same generic reading as processing
        mapping = default_policy(c.get('team_uuid'), payload.get('currency'))
    if mapping:
        from .webcake_form_mapping import normalize
        product = normalize(payload, mapping).get('product', '')
    else:
        product = payload.get('product', '') if c.get('dynamic_page') else c.get('product', '')
    # 02/12/2026: a long name (several Thai + English titles) is still a product; only the stored column is cut to
    # 200 below, the repeat key keeps the whole name (it used to drop names over 200 and hold the order).
    valid_product = isinstance(product, str) and bool(product.strip()) and product.strip().casefold() not in {'product','undefined','null'}
    try:
        phone = normalize_phone(payload.get('phone_number'))
        created = parse_datetime(payload.get('inserted_at', ''))
        if created is None: return {}
        if timezone.is_naive(created): created = created.replace(tzinfo=ZoneInfo(c['source_timezone']))
        day = created.astimezone(ZoneInfo(c['source_timezone'])).date()
    except (TypeError, ValueError):
        return {}
    if not valid_product:
        return dict(duplicate_group='', normalized_phone=phone, product='', source_day=day,
                    team_uuid=c['team_uuid'], employee_uuid=c['report_binding']['employee_uuid'])
    key = hashlib.sha256(f'{c["organization_id"]}|{phone}|{product.strip().casefold()}|{day}'.encode()).hexdigest()
    return dict(duplicate_group=key, normalized_phone=phone, product=product.strip()[:200], source_day=day,
                team_uuid=c['team_uuid'], employee_uuid=c['report_binding']['employee_uuid'])


def gate(row):
    """Caller holds the group lock until publication commits."""
    if not row.product or not row.duplicate_group:
        row.reason = 'missing_product_mapping'; return False
    try:
        version, blocked = check(row.normalized_phone, row.team_uuid)
        row.blacklist_version = version
    except BlacklistUnavailable:
        row.reason = 'blacklist_unavailable'
        row.next_attempt_at = timezone.now()+timedelta(seconds=60)
        return False
    if blocked:
        row.state, row.reason = 'excluded', 'phone_blacklisted'; return False
    if row.review_decision == 'exclude':
        row.state, row.reason = 'excluded', 'duplicate_rejected'; return False
    if later_duplicate(row):
        row.state, row.reason, row.next_attempt_at = 'excluded', 'duplicate_auto_excluded', None
        return False
    return True


def later_duplicate(row):
    """ADR-0085: a repeat of an earlier or accepted order (same phone, product, day) is dropped.

    Caller holds the group lock. A reviewer's earlier "keep" decision is still honoured."""
    from .webcake_duplicates import matching_orders, first_in_group
    if row.review_decision == 'keep':
        return False
    matches = matching_orders(row)
    return bool(matches) and not first_in_group(row, matches)


def blacklisted(row):
    """Blacklist answer for orders held for another reason; None when the file is unreadable."""
    try:
        version, blocked = check(row.normalized_phone, row.team_uuid)
    except BlacklistUnavailable:
        return None
    row.blacklist_version = version
    return blocked


def inbox_address(source):
    """The address the customer typed, read from the webhook evidence like the review screen does ('' if none)."""
    payload = WebcakeWebhookInbox.objects.filter(organization_id=source.organization_id, display_id=source.display_id) \
        .order_by('-last_received_at').values_list('payload', flat=True).first()
    return address_text(payload) if payload else ''


def project(report, ctx, product, location=''):
    """Create one ordinary Order, not a second revenue counter."""
    if report.state != 'accepted' or report.order_id: return
    source, binding = report.source, report.binding
    person = next((p for p in ctx.get('employees', []) if p['uuid'] == str(binding.employee_uuid)), {})
    from .ads_code_fix import CODE_NAME, person_code
    if person_code(binding.attribution_key):  # ADR-0122: an order counted under an unmapped Ads code
        person = {'name': CODE_NAME + person_code(binding.attribution_key)}
    team = next((t for t in ctx.get('teams', []) if t['uuid'] == str(binding.team_uuid)), {})
    d = source.details
    order = Order.objects.create(customer_address=inbox_address(source), code=f'WC-{source.source_id}', team_uuid=binding.team_uuid, team_name=team.get('name',''),
        employee_uuid=binding.employee_uuid, employee_name=person.get('name', binding.employee_code), date=report.date,
        source='Webcake', customer_name=str(d.get('full_name') or '')[:160], customer_phone=str(d.get('phone_number') or '')[:40],
        processing='Đã tiếp nhận', delivery='Chưa có dữ liệu giao hàng', payment='Chưa có dữ liệu', value=report.amount if report.currency=='VND' else None)
    OrderLine.objects.create(order=order, code='webcake', product=str(product or 'Chưa có mapping sản phẩm')[:200], quantity=None, unit_price=None)
    report.order = order; report.save(update_fields=['order'])


def scoped(ctx):
    if ctx.get('role') not in {'ceo','accountant','leader'}: raise PermissionDenied('Không có quyền xử lý đơn Webcake.')
    qs = WebcakeWebhookInbox.objects.all()
    if ctx['role'] == 'leader' or ctx.get('team_read_access'): qs = qs.filter(team_uuid__in=[t['uuid'] for t in ctx.get('teams',[])])
    from .history_access import visible
    return visible(qs, ctx, 'source_day', fallback='received_at')


def review_attention():
    # ADR-0085: blacklisted and other auto-dropped orders are done; only pending ones need people.
    return Q(state='pending')


def review_diagnosis(row, customer):
    """Explain the observed data, without weakening validation or changing orders."""
    issue = customer_issue(row.payload)
    if issue == 'invalid_customer_phone':
        fields = row.payload.get('fields')
        fields = fields if isinstance(fields, dict) else {}
        raw = row.payload.get('phone_number')
        if raw is None or isinstance(raw, str) and not raw.strip():
            raw = fields.get('phone_number')
        if raw is None or isinstance(raw, str) and not raw.strip():
            return 'Thiếu số điện thoại', 'Webcake chưa gửi số điện thoại của khách.'
        if not isinstance(raw, str):
            return 'Chưa đọc được số điện thoại', 'Trường điện thoại nguồn không phải chuỗi; không tự thêm số 0 hoặc mã quốc gia.'
        digits = re.sub(r'\D', '', customer['phone_number'])
        if 0 < len(digits) < 6:
            return f'Số điện thoại chỉ có {len(digits)} chữ số', 'Cần kiểm tra số khách đã nhập; chưa thể đối chiếu blacklist hoặc đơn trùng.'
        if len(digits) > 20:
            return f'Số điện thoại có {len(digits)} chữ số', 'Trường điện thoại nguồn vượt giới hạn 20 chữ số.'
        return 'Chưa đọc được số điện thoại', 'Trường điện thoại có chữ hoặc dấu không đúng vị trí; không tự sửa dữ liệu khách.'
    if issue == 'missing_customer_name':
        return 'Thiếu họ tên khách', 'Webcake chưa gửi họ tên khách.'
    if row.reason == 'book_selection_missing':
        return 'Chưa đọc được gói sách khách chọn', 'Dữ liệu đơn chưa có lựa chọn sách mà CRM nhận diện được. Kiểm tra gói khách chọn và cách Webcake gửi trường này, rồi bấm Kiểm tra lại.'
    diagnoses = {
        # Meta answers code 100 both for an ad in an account the source cannot read (by far the usual case) and for a deleted ad.
        'ads_lookup_invalid_data': ('Tài khoản quảng cáo chưa cấp quyền', 'CRM không đọc được quảng cáo của đơn: tài khoản quảng cáo chạy quảng cáo này chưa được cấp quyền cho tài khoản nguồn CPQC (thường gặp nhất), hoặc quảng cáo đã bị xóa. Cấp quyền tài khoản trên Business Manager, gắn tài khoản vào Team trong Cấu hình kết nối, rồi bấm Kiểm tra lại.'),
        'ads_identity_unverified': ('Chưa xác định được người chạy quảng cáo', 'Chiến dịch chưa khớp duy nhất một nhân sự trong Team, hoặc lịch sử chiến dịch ghi nhận người khác. Cần đối chiếu mã Ads và người phụ trách chiến dịch trước khi kiểm tra lại đơn.'),
        'employee_left_before_order': ('Nhân sự của mã Ads đã nghỉ trước ngày đơn', 'Mã Ads trên form thuộc một người đã nghỉ việc trước ngày khách đặt đơn. Chọn người nhận đơn này; đơn hiện chưa cộng doanh số.'),
        'radio_identity_unverified': ('Mã Ads trên form chưa khớp nhân sự', 'Mã Ads Webcake gửi chưa khớp duy nhất một nhân sự đủ điều kiện trong Team. Kiểm tra mã Ads trên form và mã đã gắn với hồ sơ nhân sự.'),
        'ads_account_outside_team': ('Tài khoản quảng cáo chưa thuộc nguồn của Team', 'Tài khoản quảng cáo của đơn chưa được cấp cho Team này hoặc đã ngừng khả dụng. Người quản lý cần kiểm tra cấu hình nguồn quảng cáo.'),
        'ads_lookup_network': ('Chưa kết nối được Facebook', 'CRM chưa đọc được thông tin quảng cáo do lỗi kết nối. Khi kết nối phục hồi, kiểm tra lại đơn; đơn hiện chưa cộng doanh số.'),
        'ads_lookup_timeout': ('Facebook chưa trả thông tin quảng cáo', 'Lượt đọc thông tin quảng cáo đã quá thời gian chờ. Kiểm tra lại sau; đơn hiện chưa cộng doanh số.'),
        'ads_lookup_rate_limit': ('Facebook đang giới hạn lượt đọc', 'Chưa thể đối chiếu người chạy quảng cáo. Chờ hết thời gian giới hạn rồi kiểm tra lại đơn.'),
        'ads_lookup_token': ('Kết nối Facebook cần đăng nhập lại', 'Người quản lý cần kiểm tra và cập nhật quyền truy cập Facebook, rồi kiểm tra lại đơn.'),
        'ads_lookup_permission': ('Chưa có quyền đọc quảng cáo Facebook', 'Kết nối hiện tại chưa đọc được quảng cáo của đơn. Người quản lý cần kiểm tra quyền tài khoản quảng cáo, rồi kiểm tra lại đơn.'),
    }
    if row.reason in diagnoses:
        return diagnoses[row.reason]
    return '', ''


def assignment(row, ctx, cache=None):
    """ADR-0085: who the reviewer may record an unidentified-Ads order for; form-code owner first."""
    from .webcake_order_attribution import ASSIGNABLE, references
    if row.state != 'pending' or row.reason not in ASSIGNABLE or not row.attribution or not row.team_uuid:
        return {'assignable': False}
    cache = {} if cache is None else cache
    if row.team_uuid not in cache:
        cache[row.team_uuid] = {str(e['uuid']): e.get('name', '') for e in references(ctx, row.team_uuid)}
    people = cache[row.team_uuid]
    suggested = str((row.attribution.get('radio') or {}).get('uuid') or '')
    return {'assignable': bool(people), 'suggested_employee_uuid': suggested if suggested in people else None,
            'employees': [{'uuid': uuid, 'name': name} for uuid, name in sorted(people.items(), key=lambda p: p[1])]}


class WebcakeVersionView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        import json
        ctx=request.auth
        if ctx.get('team_read_access'):
            qs=WebcakeWebhookInbox.objects.filter(team_uuid__in=[t['uuid'] for t in ctx.get('teams',[])])
        elif ctx.get('role')=='ads':
            qs=WebcakeWebhookInbox.objects.filter(employee_uuid=ctx['employee_uuid'],team_uuid=ctx['team_uuid'])
        else:qs=scoped(ctx)
        stamp=qs.aggregate(count=Count('pk'),version=Sum('review_version'),received=Max('last_received_at'),processed=Max('processed_at'))
        return Response({'version':hashlib.sha256(json.dumps(stamp,sort_keys=True,default=str).encode()).hexdigest()})


class WebcakeReviewView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        from .review_filters import review_filters
        qs = review_filters(scoped(request.auth), request.query_params, day_field='source_day', ctx=request.auth).exclude(state='accepted')
        # Blocked receipts remain excluded from revenue but belong in the review
        # queue. No historical state migration or automatic acceptance is needed.
        attention = review_attention()
        pending_count = qs.filter(attention).count()
        state = request.query_params.get('state', 'pending')
        if state == 'pending': qs = qs.filter(attention)
        elif state == 'excluded': qs = qs.filter(state='excluded').exclude(reason='phone_blacklisted')
        elif state != 'all': qs = qs.filter(state=state)
        if request.query_params.get('exclude_grouped')=='1':
            qs=qs.exclude(state='pending',reason__in=['ads_mismatch','suspected_duplicate'])
        try: page=max(1,int(request.query_params.get('page',1)))
        except ValueError: raise ValidationError('Trang không hợp lệ.') from None
        rows=[]
        from .models import WebcakeConnectedPage
        connections={str(p.page_id):str(p.connection_id) for p in WebcakeConnectedPage.objects.all()}
        ordered = newest_pks(qs)[(page-1)*50:page*50]
        by_pk = {r.pk: r for r in qs.filter(pk__in=ordered)}
        people_by_team = {}
        # 26/11/2026: the short facts shown when a row is opened (page, Ads code, click id, form choice).
        from .review_detail import employee_codes, receipt_facts
        codes = employee_codes(request.auth)
        for r in (by_pk[pk] for pk in ordered):
            customer = customer_data(r.payload)
            reason_label, reason_detail = review_diagnosis(r, customer)
            rows.append({'uuid':str(r.pk),'display_id':r.display_id,'version':r.review_version,'state':r.state,'reason':r.reason,
                'reason_label':reason_label, 'reason_detail':reason_detail,
                'customer_issue':customer_issue(r.payload),
                'source_created_at':r.payload.get('inserted_at'), 'ordered_at':order_moment(r.payload.get('inserted_at'), None), 'received_at':r.received_at,
                'connection_id':connections.get(str(r.page_id)),
                'employee_uuid':str(r.employee_uuid) if r.employee_uuid else None,
                'employee_name':next((p.get('name','') for p in request.auth.get('employees',[]) if str(p.get('uuid'))==str(r.employee_uuid)),''),
                'phone':customer['phone_number'], 'name':customer['full_name'],'address':customer_address(r.payload),'product':r.product,'date':r.source_day,
                'total_price':r.payload.get('total_price'),'shipping_fee':r.payload.get('shipping_fee'),
                'normalized':r.normalized,
                'team_uuid':str(r.team_uuid) if r.team_uuid else None,
                **receipt_facts(r, codes),
                **assignment(r, request.auth, people_by_team),
                'history':list(Audit.objects.filter(object_uuid=r.pk,action='webcake.review').order_by('-created_at').values('action','created_at','reason','after')[:20])})
        # Totals per reason over the whole filtered queue, so a reason section never claims only the loaded page.
        reason_counts = dict(qs.order_by().values_list('reason').annotate(n=Count('pk')))
        return Response({'count':qs.count(),'pending_count':pending_count,'reason_counts':reason_counts,'results':rows,
                         'can_manage_mapping':request.auth.get('role') in {'ceo','accountant'}})


class WebcakeReviewDetailView(APIView):
    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self, request, uuid):
        initial=get_object_or_404(scoped(request.auth),pk=uuid)
        lock('group:'+initial.duplicate_group if initial.duplicate_group else 'order:'+str(initial.pk))
        row=get_object_or_404(scoped(request.auth).select_for_update(),pk=uuid)
        b=request.data
        if type(b.get('version')) is not int or b['version']!=row.review_version: raise Conflict()
        if row.state=='accepted': raise ValidationError('Đơn đã được ghi nhận; không thay đổi lịch sử.')
        if b.get('action') not in {'keep','exclude','retry','confirm_price','assign_employee'} or not isinstance(b.get('reason'),str) or not b['reason'].strip() or len(b['reason'])>1000:
            raise ValidationError('Chọn thao tác và nhập lý do (tối đa 1.000 ký tự).')
        if b['action']=='keep':
            if row.attribution.get('flags'):
                raise ValidationError('Duyệt nhóm để đối chiếu đầy đủ các căn cứ của đơn.')
            if row.reason!='suspected_duplicate': raise ValidationError('Chỉ giữ riêng đơn trùng số điện thoại. Đơn lỗi cần sửa nguyên nhân rồi kiểm tra lại.')
            try: version,blocked=check(row.normalized_phone,row.team_uuid)
            except BlacklistUnavailable: raise ValidationError('Chưa đọc được blacklist.') from None
            if blocked: raise ValidationError('SĐT đang bị chặn; không thể giữ đơn riêng.')
        before={'state':row.state,'reason':row.reason,'version':row.review_version}
        if b['action']=='assign_employee':
            # ADR-0085: the reviewer names the employee of an order whose Ads could not be identified.
            from .webcake_order_attribution import ASSIGNABLE, evidence_hash, references
            from .webcake_review_groups import writable
            if not writable(request.auth).filter(pk=row.pk).exists(): raise PermissionDenied('Đơn ngoài phạm vi xử lý.')
            if row.state!='pending' or row.reason not in ASSIGNABLE or not row.attribution:
                raise ValidationError('Chỉ chọn nhân sự cho đơn chưa nhận diện được Ads.')
            if b.get('employee_uuid') not in {str(e['uuid']) for e in references(request.auth,row.team_uuid)}:
                raise ValidationError('Chọn nhân sự đủ điều kiện trong Team của đơn.')
            row.attribution_decision={'employee_uuid':b['employee_uuid'],'evidence_hash':evidence_hash(row.attribution),'manual':True}
        if b['action']=='confirm_price':
            if request.auth.get('role') not in {'ceo','accountant'}: raise PermissionDenied('Chỉ CEO/Kế toán xác nhận giá.')
            from .webcake_form_mapping import money
            amount, shipping=money(b.get('amount')),money(b.get('shipping'))
            currency = row.normalized.get('currency')
            from .currencies import FOREIGN  # ADR-0108: any non-VND currency read by the books rule
            valid_currency = currency == 'VND' or (currency in FOREIGN and row.normalized.get('version') == 'webcake-books-php-v1' and b.get('currency') == currency)
            if amount is None or (b.get('shipping') is not None and shipping is None) or not valid_currency:
                raise ValidationError('Giá và tiền tệ phải khớp cấu hình đã xác minh.')
            before['normalized']=row.normalized.copy()
            row.normalized={**row.normalized,'manual_override':{'amount':str(amount),'shipping':str(shipping) if shipping is not None else None,'payload_hash':row.payload_hash,'currency':currency,'config_hash':row.normalized.get('config_hash','')}}
        if b['action']=='exclude': row.state,row.reason,row.review_decision,row.next_attempt_at='excluded','duplicate_rejected','exclude',None
        else:
            if row.review_decision=='exclude': raise ValidationError('Đơn đã loại; không tự mở lại.')
            if b['action']=='keep': row.review_decision='keep'
            row.state='pending';row.next_attempt_at=timezone.now()
        row.review_version+=1;row.save()
        Audit.objects.create(actor_uuid=request.auth['employee_uuid'],action='webcake.review',kind='webcake',object_uuid=row.pk,
            before=before,after={'decision':b['action'],'version':row.review_version,
                               'manual_override':row.normalized.get('manual_override'),
                               'employee_uuid':b.get('employee_uuid') if b['action']=='assign_employee' else None},reason=b['reason'].strip())
        return Response({'received':True,'state':row.state,'version':row.review_version})
