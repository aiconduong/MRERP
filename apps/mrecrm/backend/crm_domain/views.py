from datetime import date
from decimal import Decimal
from pathlib import Path
from uuid import UUID
from django.conf import settings
from django.db.models import Q, Sum, Count
from django.http import FileResponse, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import extend_schema, PolymorphicProxySerializer, OpenApiParameter
from drf_spectacular.types import OpenApiTypes
from rest_framework import serializers
from rest_framework.exceptions import ValidationError, PermissionDenied, NotFound
from rest_framework.response import Response
from rest_framework.views import APIView
from .models import Order, AdCost, Settlement, ImportBatch, Audit
from .policy import scope, require_write, allowed_batch
from .services import MODELS, preview, batch_payload, commit, snapshot, confirm, candidates, reconciliation
from .workbooks import workbook, COLUMNS
from .sheet_metrics import SheetInput


def filtered(qs, params, kind, allow_customer_search=False):
    for key, lookup in (("from", "date__gte"), ("to", "date__lte")):
        if params.get(key):
            try:
                value = date.fromisoformat(params[key])
            except ValueError:
                raise ValidationError("Ngày lọc không hợp lệ.") from None
            qs = qs.filter(**{lookup: value})
    if params.get("from") and params.get("to") and params["from"] > params["to"]:
        raise ValidationError("Ngày bắt đầu phải trước ngày kết thúc.")
    if kind != "settlements":
        for key in ("team", "employee"):
            if params.get(key):
                if key == 'employee' and params[key] == 'unassigned':
                    # ADR-0128: "Chưa nhận diện" also holds the orders under an Ads code no ERP profile holds yet.
                    from .ads_code_fix import code_targets
                    unowned = [s for s, (_, _, owned) in code_targets(params.get('team')).items() if not owned] if params.get('team') else []
                    qs = qs.filter(Q(employee_uuid__isnull=True) | Q(employee_uuid__in=unowned))
                    continue
                try:
                    value = UUID(params[key])
                except ValueError:
                    raise ValidationError("Bộ lọc Team/nhân sự không hợp lệ.") from None
                qs = qs.filter(**{f"{key}_uuid": value})
    if kind == "orders":
        if params.get("product"):
            qs = qs.filter(lines__product__iexact=params['product']).distinct()
        if params.get("source"):
            qs = qs.filter(source=params["source"])
        if params.get("status"):
            qs = qs.filter(delivery=params["status"])
    if kind == "settlements" and params.get("status"):
        qs = qs.filter(confirmed_at__isnull=params["status"] != "confirmed")
    search = params.get("search", "").strip()[:200]
    if search:
        if kind == "orders":
            term = Q(code__icontains=search) | Q(lines__product__icontains=search) | Q(waybill__icontains=search)
            if allow_customer_search:
                term |= Q(customer_name__icontains=search) | Q(customer_phone__icontains=search)
            qs = qs.filter(term).distinct()
        elif kind == "costs":
            qs = qs.filter(Q(code__icontains=search) | Q(account__icontains=search) | Q(platform__icontains=search))
        else:
            qs = qs.filter(Q(code__icontains=search) | Q(waybill__icontains=search) | Q(period__icontains=search))
    return qs


def queryset(kind, ctx, params):
    if kind not in MODELS:
        raise NotFound()
    if kind == "performance":
        # The aggregate-only API must never fall through to generic records/export.
        raise NotFound()
    if kind == "settlements":
        if ctx["role"] in {"ads", "viewer"}:
            raise PermissionDenied("Bạn không có quyền xem đối soát.")
        qs = Settlement.objects.select_related("order")
        if (ctx["role"] == "leader" or ctx.get('team_read_access')) and not ctx.get('company_scope'):
            qs = qs.filter(order__in=scope(Order.objects.all(), ctx), confirmed_at__isnull=False)
    else:
        qs = scope(MODELS[kind].objects.all(), ctx)
        if kind == "orders":
            qs = qs.select_related("company_source", "webcake_report__source", "webcake_report__binding").prefetch_related("lines")
    if kind == 'orders' and params.get('report_product'):
        from .product_report import order_ids
        qs = qs.filter(pk__in=order_ids(params, ctx))
    if kind in {'orders', 'costs'}:
        from .history_access import visible, validate
        validate(ctx, params)
        qs = visible(qs, ctx)
    if kind == 'orders':
        from .ads_units import unit_filter
        qs = unit_filter(qs, ctx, params)  # ADR-0092
    return filtered(qs, params, kind, allow_customer_search=ctx.get('can_read_contacts', ctx['role'] != 'ads'))


def payload(obj, ctx, detail=False):
    data = snapshot(obj)
    data.update(uuid=str(obj.pk), version=obj.version)
    if isinstance(obj, Order) and hasattr(obj, 'webcake_report'):
        r=obj.webcake_report
        data['pricing']={'amount':str(r.amount) if r.amount is not None else None,'currency':r.currency,
            'shipping':r.source.details.get('shipping_fee'),'source':'webcake'}
        data['marketing']={'campaign_name':r.binding.employee_code,'landing_url':r.source.details.get('location','')}
        data['can_edit_price']=False
        # 28/11 (user): the orders table column "Nguồn" shows only Ladipage or Webcake (ADR-0109).
        details=r.source.details
        # ADR-0119: an order Webcake never sent, added from the company Sheet.
        data['source_platform']=('Sheet' if details.get('transport')=='company_sheet' or details.get('company_sheet') else
                                 'Ladipage' if details.get('source_platform')=='ladipage' else 'Webcake')
        data['order_context']={'placed_at':r.source.source_created_at.isoformat(),'package':None}
        normalized=r.source.details.get('normalized')
        if normalized:
            data['pricing'].update(shipping=normalized.get('shipping'),source=normalized.get('price_source'),
                source_amount=normalized.get('raw_amount'),source_shipping=normalized.get('raw_shipping'),
                warnings=normalized.get('warnings',[]),difference=normalized.get('difference'))
            data['order_context']['package']=normalized.get('combo')
    if isinstance(obj, Order) and hasattr(obj, 'company_source'):
        from .order_marketing import marketing_summary
        data['marketing'] = marketing_summary(obj.company_source.row)
        data['pricing'] = {**obj.company_source.pricing, 'version':obj.company_source.version}
        data['can_edit_price'] = ctx['role'] in {'ceo', 'leader', 'accountant'} and (not ctx.get('team_read_access') or str(obj.team_uuid) in {t['uuid'] for t in ctx.get('write_teams', [])})
        data['order_context'] = {key:obj.company_source.row.get(key) for key in ('placed_at','package')}
    if ctx["role"] == "ads" and not ctx.get('can_read_contacts'):
        for field in ("customer_name", "customer_phone", "customer_address", "cod_due"):
            data.pop(field, None)
    if isinstance(obj, Order) and detail and (ctx.get('can_read_contacts') or ctx["role"] != "ads"):
        data["reconciliation"] = reconciliation(obj)
        if hasattr(obj, 'company_source'):
            source = obj.company_source
            data['company_import'] = {key: source.row.get(key) for key in ('row_number','placed_at','timezone','source_code','package','landing_url')}
            data['company_import']['batch_uuid'] = str(source.batch_id)
    if isinstance(obj, Settlement):
        data["order_code"] = obj.order.code if obj.order else None
        data["status"] = "Đã xác nhận" if obj.confirmed_at else "Cần kiểm tra"
        if ctx["role"] in {"ceo", "accountant"} and not obj.confirmed_at:
            matches = candidates({"waybill": obj.waybill, "carrier": obj.carrier})
            data["candidates"] = [{"uuid": str(o.pk), "code": o.code, "value": o.value, "team_name": o.team_name} for o in matches[:20]]
            data["can_confirm"] = matches.count() == 1
    if detail and (ctx.get('can_read_contacts') or ctx["role"] != "ads"):
        data["history"] = [{"action": a.action, "created_at": a.created_at, "reason": a.reason, "before": a.before, "after": a.after} for a in Audit.objects.filter(object_uuid=obj.pk).order_by("-created_at")[:100]]
    return data


class ContextView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        from .campaign_identity import report_display_references, report_tab_labels
        ctx = request.auth
        refs = ctx.get('performance_employees', ctx.get('employees', []))
        labels = report_display_references(refs)
        tabs = report_tab_labels(refs, labels)
        from .history_access import window
        from .webcake_manage import can_open_connections
        return Response({**ctx, 'history_window': window(ctx), 'can_open_connections': can_open_connections(ctx), 'report_employees': [
            # User 01/12/2026: erp_code orders the report tabs (MRE2 before MRE10); tab_label names them.
            {**person, 'code': labels[person['uuid']]['code'], 'erp_code': person.get('code', ''),
             'tab_label': tabs[person['uuid']]} for person in refs
        ], **manual_tabs(ctx)})


def manual_tabs(ctx):
    """ADR-0122: report tabs added by hand (an Ads code or an ERP person of any job title), per readable Team."""
    from .report_tabs import tabs_of
    teams = {str(t.get('uuid')) for t in ctx.get('teams', []) if t.get('uuid')}
    try:
        return {'report_tabs': tabs_of(ctx, teams) if teams else []}
    except Exception:  # noqa: BLE001 - the context never fails because of an optional table
        return {'report_tabs': []}


class RecordsView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, kind, uuid=None):
        qs = queryset(kind, request.auth, request.query_params)
        if uuid:
            return Response(payload(get_object_or_404(qs, pk=uuid), request.auth, True))
        order = request.query_params.get("ordering", "-date")
        if order not in {"date", "-date", "code", "-code", "value", "-value", "amount", "-amount"} or ("value" in order and kind != "orders") or ("amount" in order and kind != "costs"):
            raise ValidationError("Thứ tự sắp xếp không được hỗ trợ.")
        try:
            page, size = int(request.query_params.get("page", 1)), int(request.query_params.get("page_size", 50))
            if page < 1 or size < 1 or size > 100:
                raise ValueError()
        except ValueError:
            raise ValidationError("Trang hoặc số dòng không hợp lệ.") from None
        count = qs.count()
        extra = {}
        if kind == 'orders':
            from .models import CompanyOrderSource
            groups = {}
            for fields, name in [(('date',),'date'),(('team_uuid','team_name'),'team'),(('employee_uuid','employee_name'),'employee'),(('lines__product',),'product')]:
                groups[name] = list(qs.order_by().values(*fields).annotate(count=Count('pk',distinct=True)))
            from .combo_pricing import sales_summary
            from .webcake_review import scoped as webcake_scoped, review_attention
            from .review_filters import review_filters
            review_count = (review_filters(scope(CompanyOrderSource.objects.filter(state='pending'),request.auth),request.query_params,ctx=request.auth).count()+review_filters(webcake_scoped(request.auth).filter(review_attention()),request.query_params,day_field='source_day',ctx=request.auth).count()) if request.auth['role'] in {'ceo', 'leader', 'accountant'} else 0
            from .mkt_sales_display import ninety
            # ADR-0075 (user 04/12/2026: 0.9 everywhere): the Doanh số totals of the list show 90%; each order keeps its price.
            sales = {kind: [{**b, 'currencies': {c: ninety(v) for c, v in b['currencies'].items()}} for b in rows]
                     for kind, rows in sales_summary(qs).items()}
            extra = {'sales': sales, 'groups':groups,'review_count':review_count}
        return Response({"count": count, **extra, "page": page, "page_size": size, "results": [payload(o, request.auth) for o in qs.order_by(order, "pk")[(page - 1) * size:page * size]]})


class UploadInput(serializers.Serializer):
    kind = serializers.ChoiceField(choices=list(MODELS))
    file = serializers.FileField()


class CompanyUploadInput(serializers.Serializer):
    kind = serializers.ChoiceField(choices=['company_orders'])
    file = serializers.FileField()
    timezone = serializers.CharField(default='Asia/Ho_Chi_Minh')
    mapping = serializers.CharField(default='{}', help_text='JSON object: source code to authorized employee UUID.')


class CommitInput(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)
    reason = serializers.CharField(required=False, allow_blank=True, max_length=1000, default="")


class ConfirmInput(CommitInput):
    order_uuid = serializers.UUIDField()


class ImportsView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, uuid=None):
        require_write(request.auth, "orders")
        if uuid:
            batch = get_object_or_404(ImportBatch, pk=uuid)
            if batch.kind == 'company_orders':
                from .company_orders import company_payload
                return Response(company_payload(batch, request.auth))
            if batch.kind == "sheet_metrics":
                from .sheet_metrics import sheet_payload
                return Response(sheet_payload(batch, request.auth))
            return Response(batch_payload(batch, request.auth))
        qs = ImportBatch.objects.all().order_by("-created_at")
        if request.query_params.get("kind") == "sheet_metrics":
            require_write(request.auth, "sheet_metrics")
            qs = qs.filter(kind="sheet_metrics")
        else:
            qs = qs.exclude(kind="sheet_metrics")
        if request.auth["role"] == "leader":
            qs = qs.filter(actor_uuid=request.auth["employee_uuid"]).exclude(kind="settlements")
        result = []
        for batch in qs[:100]:
            try:
                allowed_batch(batch, request.auth)
            except PermissionDenied:
                continue
            result.append({"uuid": str(batch.pk), "kind": batch.kind, "filename": batch.filename, "created_at": batch.created_at, "committed_at": batch.committed_at, "error_count": len(batch.errors), "result": batch.result, "source_available": not batch.purged_at and batch.expires_at > timezone.now()})
        return Response({"results": result})

    @extend_schema(request=PolymorphicProxySerializer(component_name="CRMImportInput", serializers=[UploadInput, SheetInput, CompanyUploadInput], resource_type_field_name="kind"), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        if request.data.get('kind') == 'company_orders':
            import json
            from .company_orders import preview_company
            upload = request.FILES.get('file')
            if not upload:
                raise ValidationError('Chọn file XLSX.')
            try:
                mapping = json.loads(request.data.get('mapping', '{}'))
            except (ValueError, TypeError):
                raise ValidationError('Mapping không hợp lệ.') from None
            return Response(preview_company(upload, request.data.get('timezone','Asia/Ho_Chi_Minh'), mapping, request.auth), status=201)
        if request.data.get("kind") == "sheet_metrics":
            from .sheet_metrics import preview_sheet
            return Response(preview_sheet(request.data, request.auth), status=201)
        data = UploadInput(data=request.data)
        data.is_valid(raise_exception=True)
        batch, changes = preview(data.validated_data["file"], data.validated_data["kind"], request.auth)
        # Preview only echoes uploaded rows; never returns inaccessible database snapshots.
        return Response({"uuid": str(batch.pk), "kind": batch.kind, "filename": batch.filename, "version": batch.version, "errors": batch.errors, "changes": changes, "committed_at": None, "result": {}}, status=201)


class ImportDetailView(ImportsView):
    http_method_names = ["get", "head", "options"]


class CommitView(APIView):
    @extend_schema(request=CommitInput, responses=OpenApiTypes.OBJECT, description="For sheet_metrics, also send complete=true to attest selected sources cover the selected employee/period, or both sources cover the Team in legacy mode. Missing confirmation fails 400; stale range fails 409. Other imports keep their existing contract.")
    def post(self, request, uuid):
        batch = get_object_or_404(ImportBatch, pk=uuid)
        if batch.kind == 'company_orders':
            from .company_orders import commit_company
            data = CommitInput(data=request.data)
            data.is_valid(raise_exception=True)
            return Response(commit_company(uuid, data.validated_data['version'], request.auth))
        if batch.kind == "sheet_metrics":
            from .sheet_metrics import commit_sheet
            return Response(commit_sheet(uuid, request.data, request.auth))
        data = CommitInput(data=request.data)
        data.is_valid(raise_exception=True)
        batch = commit(uuid, ctx=request.auth, **data.validated_data)
        return Response({"uuid": str(batch.pk), "committed_at": batch.committed_at, "version": batch.version, "result": batch.result})


class ConfirmView(APIView):
    @extend_schema(request=ConfirmInput, responses=OpenApiTypes.OBJECT)
    def post(self, request, uuid):
        item = get_object_or_404(Settlement, pk=uuid)
        data = ConfirmInput(data=request.data)
        data.is_valid(raise_exception=True)
        result = confirm(item, ctx=request.auth, **data.validated_data)
        return Response(payload(result, request.auth, True))


def excel_response(data, filename):
    response = HttpResponse(data, content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    response["Content-Disposition"] = f'attachment; filename="{filename}"'
    response["Cache-Control"] = "private, no-store"
    return response


class TemplateView(APIView):
    @extend_schema(responses=OpenApiTypes.BINARY)
    def get(self, request, kind):
        if kind not in COLUMNS:
            raise NotFound()
        require_write(request.auth, kind)
        return excel_response(workbook(COLUMNS[kind], [], ctx=request.auth, kind=kind), f"MRECRM-{kind}-v1.xlsx")


class ExportView(APIView):
    @extend_schema(responses=OpenApiTypes.BINARY)
    def get(self, request, kind):
        qs = queryset(kind, request.auth, request.query_params)
        if qs.count() > 5000:
            raise ValidationError("Lọc tối đa 5.000 bản ghi trước khi xuất.")
        columns = [("code", "Mã"), ("date", "Ngày"), ("team_name", "Team"), ("employee_name", "Nhân sự")]
        if kind == "orders":
            columns += [("source", "Nguồn"), ("value", "Giá trị"), ("processing", "Xử lý"), ("delivery", "Giao hàng"), ("payment", "Thanh toán"), ("waybill", "Vận đơn")]
            if request.auth.get('can_read_contacts') or request.auth["role"] != "ads":
                columns += [("customer_name", "Tên khách"), ("customer_phone", "Điện thoại"), ("customer_address", "Địa chỉ")]
        elif kind == "costs":
            columns += [("platform", "Nền tảng"), ("account", "Tài khoản"), ("amount", "Chi phí")]
        else:
            columns = COLUMNS["settlements"] + [("order_code", "Đơn khớp"), ("status", "Đối soát")]
        return excel_response(workbook(columns, [payload(o, request.auth) for o in qs.order_by("date", "code")]), f"MRECRM-export-{kind}.xlsx")


class SourceView(APIView):
    @extend_schema(responses=OpenApiTypes.BINARY)
    def get(self, request, uuid):
        batch = get_object_or_404(ImportBatch, pk=uuid)
        allowed_batch(batch, request.auth)
        if batch.purged_at or batch.expires_at <= timezone.now():
            return Response({"detail": "File đã hết thời hạn lưu 90 ngày; dữ liệu đã nhập vẫn được giữ."}, status=410)
        path = (settings.MEDIA_ROOT / batch.storage_key).resolve()
        if not path.is_relative_to(settings.MEDIA_ROOT.resolve()) or not path.is_file():
            raise NotFound("File nguồn không còn sẵn có.")
        response = FileResponse(path.open("rb"), as_attachment=True, filename=batch.filename)
        response["Cache-Control"] = "private, no-store"
        return response


from .report_cache import cached_statistics


class ReportsView(APIView):
    @extend_schema(parameters=[OpenApiParameter("report_source", str, enum=["crm", "sheet", "facebook_sheet"]), OpenApiParameter("view", str, description="product_day adds scoped product_costs for facebook_sheet; Sheet stays unchanged."), OpenApiParameter("from", str), OpenApiParameter("to", str), OpenApiParameter("team", str), OpenApiParameter("employee", str), OpenApiParameter("account", str, description="facebook_sheet only: scoped CampaignAccount UUID; filters CPQC, not Sheet orders/revenue.")], responses=OpenApiTypes.OBJECT, description="Default CRM response unchanged. report_source=sheet: published Team/Employee/day aggregates, observed partial totals with per-metric coverage, source/coverage/publication metadata; no source rows or PII.")
    @cached_statistics
    def get(self, request):
        if request.query_params.get("report_source") == "facebook_sheet":
            from .cpqc import report_cpqc
            from .ads_participation import filter_ads_report
            report = report_cpqc(request.query_params, request.auth)
            from .mkt_sales_display import project
            return Response(project(filter_ads_report(report, request.auth), request.auth))
        if request.query_params.get("report_source") == "sheet":
            from .sheet_metrics import report_sheet
            from .ads_participation import filter_ads_report
            from .mkt_sales_display import project
            return Response(project(filter_ads_report(report_sheet(request.query_params, request.auth), request.auth), request.auth))
        orders = Order.objects.filter(pk__in=queryset("orders", request.auth, request.query_params).values("pk"))
        cost_params = {key: request.query_params[key] for key in ("from", "to", "team", "employee") if request.query_params.get(key)}
        costs = queryset("costs", request.auth, cost_params)
        stats = orders.aggregate(count=Count("pk"), total_value=Sum("value"), delivered_count=Count("pk", filter=Q(delivery="Giao thành công")), delivered_value=Sum("value", filter=Q(delivery="Giao thành công")), returned_count=Count("pk", filter=Q(delivery="Hoàn hàng")), cancelled_count=Count("pk", filter=Q(delivery="Đã hủy")))
        cost_stats = costs.aggregate(count=Count("pk"), amount=Sum("amount"))
        n, value, spend = stats["count"], stats.pop("total_value") or Decimal(0), cost_stats["amount"]
        delivered = stats["delivered_value"] or Decimal(0)
        if orders.filter(value__isnull=True).exists(): value = None
        if orders.filter(value__isnull=True, delivery='Giao thành công').exists(): delivered = None
        from .performance import NINETY  # ADR-0075 (user 04/12/2026): shown sales totals are 90%
        value = value * NINETY if value is not None else None
        delivered = delivered * NINETY if delivered is not None else None
        def ratio(a, b):
            return (a / Decimal(b)).quantize(Decimal("0.01")) if a is not None and b else None
        result = {**stats, "value": value, "delivered_value": delivered, "ad_cost": spend, "ad_cost_count": cost_stats["count"], "average_order": ratio(value, n), "cost_per_order": ratio(spend, n), "order_value_to_ads": ratio(value, spend), "delivered_value_to_ads": ratio(delivered, spend)}
        for state in ("delivered", "returned", "cancelled"):
            result[f"{state}_rate"] = ratio(Decimal(stats[f"{state}_count"]) * 100, n)
        groups = {}
        for field in ("date", "team_uuid"):
            grouped = {}
            for row in orders.values(field).annotate(count=Count("pk"), missing=Count('pk',filter=Q(value__isnull=True)), value=Sum("value")).order_by(field):
                if row['missing']: row['value'] = None
                if row['value'] is not None: row['value'] = row['value'] * NINETY
                key = str(row[field]);grouped[key] = {"key": key, "count": row["count"], "value": row["value"], "ad_cost": None}
            for row in costs.values(field).annotate(amount=Sum("amount")).order_by(field):
                key = str(row[field]);entry = grouped.setdefault(key, {"key": key, "count": 0, "value": Decimal(0), "ad_cost": None});entry["ad_cost"] = row["amount"]
            groups[field] = list(grouped.values())
        from .performance import employee_groups, employee_day_groups
        groups["employee_uuid"] = employee_groups(orders, costs, request.auth["employees"])
        groups["employee_date"] = employee_day_groups(orders, costs)
        from .ads_participation import filter_ads_report
        payload = {"metrics": result, "groups": groups, "definitions": "Đơn theo ngày tạo và trạng thái mới nhất; chi phí theo ngày phát sinh. So sánh Team/kỳ, không phải ROAS chiến dịch. Giá trị đã giao không phải tiền thực nhận. Thiếu dữ liệu hiển thị —."}
        return Response(filter_ads_report(payload, request.auth))
