"""Monthly confirmed totals and aggregate-only Team reporting (ADR-0031)."""
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from uuid import UUID
from django.db import transaction
from django.db.models import Count, Q, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import extend_schema, OpenApiParameter
from drf_spectacular.types import OpenApiTypes
from .models import AdCost, Audit, Order, PerformanceSummary, WriteLock
from .policy import performance_scope, require_write
from .workbooks import month_day, performance_code
from .services import Conflict, snapshot, revalidate_refs

FIELDS = ("personal_sales", "clearance_target", "clearance_sales", "clearance_profit", "clearance_cost")
METRICS = ("personal_sales", "clearance_sales", "clearance_profit", "completion")
ORDER_STATS = {
    'missing_value': Count('pk', filter=Q(value__isnull=True)),
    'missing_delivered': Count('pk', filter=Q(value__isnull=True, delivery='Giao thành công')),
    "count": Count("pk"), "total_value": Sum("value"),
    "delivered_count": Count("pk", filter=Q(delivery="Giao thành công")),
    "delivered_value": Sum("value", filter=Q(delivery="Giao thành công")),
    "returned_count": Count("pk", filter=Q(delivery="Hoàn hàng")),
    "cancelled_count": Count("pk", filter=Q(delivery="Đã hủy")),
}


NINETY = Decimal('0.9')  # ADR-0075 (user 04/12/2026): every shown sales total is 90% of the source


def ratio(a, b):
    return (Decimal(a) / Decimal(b)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) if a is not None and b else None


def metrics(stats, spend):
    n = stats.get("count", 0)
    result = {"count": n, "value": stats.get("total_value") or Decimal(0),
              "delivered_value": stats.get("delivered_value") or Decimal(0),
              **{k: stats.get(k, 0) for k in ("delivered_count", "returned_count", "cancelled_count")},
              "ad_cost": spend}
    if stats.get('missing_value'): result['value'] = None
    if stats.get('missing_delivered'): result['delivered_value'] = None
    # ADR-0075 (user 04/12/2026: 0.9 everywhere): order value totals show 90%; the ratios use the shown value.
    for key in ('value', 'delivered_value'):
        if result[key] is not None:
            result[key] = result[key] * NINETY
    result.update(average_order=ratio(result["value"], n), cost_per_order=ratio(spend, n),
                  order_value_to_ads=ratio(result["value"], spend), delivered_value_to_ads=ratio(result["delivered_value"], spend))
    for state in ("delivered", "returned", "cancelled"):
        result[f"{state}_rate"] = ratio(Decimal(result[f"{state}_count"]) * 100, n)
    return result


def employee_groups(orders, costs, refs):
    grouped = {}
    for row in orders.order_by().values("employee_uuid").annotate(**ORDER_STATS):
        key = str(row.pop("employee_uuid") or "unassigned")
        grouped[key] = {"stats": row, "spend": None}
    for row in costs.order_by().values("employee_uuid").annotate(amount=Sum("amount")):
        key = str(row["employee_uuid"] or "unassigned")
        grouped.setdefault(key, {"stats": {}, "spend": None})["spend"] = row["amount"]
    names = {str(r["employee_uuid"]): r["employee_name"] for qs in (orders, costs) for r in qs.order_by().values("employee_uuid", "employee_name").distinct() if r["employee_uuid"]}
    current = {e["uuid"]: e for e in refs}
    return [{"key": key, "name": current.get(key, {}).get("name") or names.get(key) or "Đơn chưa phân công / Chi phí chung Team",
             "employee_code": current.get(key, {}).get("code", ""), **metrics(v["stats"], v["spend"])}
            for key, v in sorted(grouped.items())]


def employee_day_groups(orders, costs):
    """Aggregate only; callers supply the already-authorized, filtered querysets."""
    grouped = {}
    for row in orders.order_by().values("employee_uuid", "date").annotate(count=Count("pk"), missing=Count('pk', filter=Q(value__isnull=True)), value=Sum("value")):
        if row['missing']: row['value'] = None
        if row['value'] is not None: row['value'] = row['value'] * NINETY  # ADR-0075
        key = (str(row["employee_uuid"] or "unassigned"), row["date"].isoformat())
        grouped[key] = {"key": key[0], "date": key[1], "count": row["count"], "value": row["value"], "ad_cost": None}
    for row in costs.order_by().values("employee_uuid", "date").annotate(amount=Sum("amount")):
        key = (str(row["employee_uuid"] or "unassigned"), row["date"].isoformat())
        grouped.setdefault(key, {"key": key[0], "date": key[1], "count": 0, "value": Decimal(0), "ad_cost": None})["ad_cost"] = row["amount"]
    return [grouped[key] for key in sorted(grouped)]


def validate_target_change(old, target, month, ctx, reason, *, preview=False):
    before = old.clearance_target if old else None
    after = Decimal(str(target)) if target is not None else None
    if before == after:
        return
    month = date.fromisoformat(month) if isinstance(month, str) else month
    if month < timezone.localdate().replace(day=1) and ctx["role"] != "ceo":
        raise PermissionDenied("Chỉ CEO được thay đổi mục tiêu tháng đã kết thúc.")
    if old and not preview and not reason.strip():
        raise ValidationError("Cần lý do sửa mục tiêu, kể cả khi nhập Excel.")


def selected_team(ctx, value):
    try:
        team = str(UUID(str(value)))
    except (ValueError, TypeError, AttributeError):
        raise ValidationError("Chọn một Team hợp lệ để xem hiệu suất.") from None
    if team not in {t["uuid"] for t in ctx["teams"]} or (ctx["role"] == "ads" and not ctx.get('team_read_access') and team != ctx.get("team_uuid")):
        raise PermissionDenied("Team ngoài phạm vi được phép.")
    return team


def month_range(value):
    try:
        month = month_day(value)
        end = (month.replace(day=28) + timedelta(days=4)).replace(day=1)
        return month, end
    except (ValueError, OverflowError):
        raise ValidationError("Tháng cần định dạng YYYY-MM hợp lệ.") from None


def summary_payload(obj, ctx, *, detail=False):
    confirmed = bool(obj.confirmed_at)
    result = {"uuid": str(obj.pk), "version": obj.version, "month": obj.date.strftime("%Y-%m"),
              "team_uuid": str(obj.team_uuid), "employee_uuid": str(obj.employee_uuid),
              "employee_code": obj.employee_code, "employee_name": obj.employee_name,
              "clearance_target": obj.clearance_target, "confirmed_at": obj.confirmed_at,
              "confirmed_name": obj.confirmed_name, "confirmed": confirmed,
              **{key: getattr(obj, key) if confirmed else None for key in FIELDS if key != "clearance_target"}}
    result["completion"] = ratio(obj.clearance_sales * 100, obj.clearance_target) if confirmed and obj.clearance_sales is not None else None
    if detail:
        result["source"] = "Excel do Leader/CEO xác nhận" if confirmed else "Mục tiêu do Leader/CEO đặt"
        if ctx["role"] != "ads" and obj.source_batch_id:
            result["source_batch_uuid"] = str(obj.source_batch_id)
            result["source_filename"] = obj.source_batch.filename
        allowed = (*FIELDS, "date", "confirmed_name", "confirmed_at", "employee_name", "team_name")
        result["history"] = [{"action": a.action, "created_at": a.created_at, "reason": a.reason,
                             "actor_name": a.after.get("_actor_name") or a.after.get("confirmed_name") or "Người quản lý",
                             "before": {k: v for k, v in a.before.items() if k in allowed},
                             "after": {k: v for k, v in a.after.items() if k in allowed}}
                            for a in Audit.objects.filter(kind="performance", object_uuid=obj.pk).order_by("-created_at", "-pk")[:100]]
    return result


from .report_cache import cached_report


class PerformanceView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT, parameters=[
        OpenApiParameter("team", str, description="One Team UUID; mandatory for the monthly table, ignored on detail."),
        OpenApiParameter("month", str, description="YYYY-MM, defaults to Vietnam current month."),
        OpenApiParameter("metric", str, enum=list(METRICS), description="Descending dense ranking; null values excluded."),
    ], description="Team aggregates and confirmed monthly totals. Ads has no customer/contact or source-file access. Detail includes redacted audit history.")
    @cached_report
    def get(self, request, uuid=None):
        ctx = request.auth
        if uuid:
            obj = get_object_or_404(performance_scope(PerformanceSummary.objects.select_related("source_batch"), ctx), pk=uuid)
            return Response(summary_payload(obj, ctx, detail=True))
        team = selected_team(ctx, request.query_params.get("team"))
        month, end = month_range(request.query_params.get("month", timezone.localdate().strftime("%Y-%m")))
        metric = request.query_params.get("metric", "personal_sales")
        if metric not in METRICS:
            raise ValidationError("Chỉ số xếp hạng không hợp lệ.")
        refs = [e for e in ctx.get("performance_employees", ctx["employees"]) if e["team_uuid"] == team]
        stored = {str(o.employee_uuid): o for o in performance_scope(PerformanceSummary.objects.filter(team_uuid=team, date=month), ctx)}
        orders = Order.objects.filter(team_uuid=team, date__gte=month, date__lt=end)
        costs = AdCost.objects.filter(team_uuid=team, date__gte=month, date__lt=end)
        computed = {row["key"]: row for row in employee_groups(orders, costs, refs)}
        people = {e["uuid"]: e for e in refs}
        for key, obj in stored.items():
            people.setdefault(key, {"uuid": key, "name": obj.employee_name, "code": obj.employee_code})
        for key, row in computed.items():
            if key != "unassigned":
                people.setdefault(key, {"uuid": key, "name": row["name"], "code": row["employee_code"]})
        rows = []
        from .ads_participation import ads_employee_ids
        allowed = ads_employee_ids(ctx)
        for key, person in people.items():
            if key not in allowed:
                continue
            obj = stored.get(key)
            row = summary_payload(obj, ctx) if obj else {"uuid": None, "version": 0, "confirmed": False, "confirmed_at": None, "confirmed_name": "", **{k: None for k in FIELDS}, "completion": None}
            row.update(employee_uuid=key, employee_name=person["name"], employee_code=person["code"], computed={k: v for k, v in computed.get(key, metrics({}, None)).items() if k not in {"key", "name", "employee_code"}})
            rows.append(row)
        rows.sort(key=lambda r: (r[metric] is None, -(r[metric] or Decimal(0)), r["employee_name"], r["employee_uuid"]))
        previous, rank = None, 0
        for row in rows:
            value = row[metric]
            if value is None:
                row["rank"] = None
            else:
                if previous is None or value != previous:
                    rank += 1
                row["rank"], previous = rank, value
        total = metrics(orders.aggregate(**ORDER_STATS), costs.aggregate(total=Sum("amount"))["total"])
        return Response({"month": month.strftime("%Y-%m"), "team_uuid": team, "metric": metric, "results": rows,
                         "computed_totals": total, "unassigned": computed.get("unassigned"),
                         "definitions": "Xếp hạng theo tổng kết Leader/CEO xác nhận; cùng Team và tháng. Số tự tính theo ngày tạo đơn và trạng thái mới nhất, chi phí theo ngày phát sinh; không phải doanh số cá nhân đã chốt hoặc lợi nhuận."})


class TargetInput(serializers.Serializer):
    team_uuid = serializers.UUIDField()
    employee_uuid = serializers.UUIDField()
    month = serializers.CharField(max_length=7)
    target = serializers.DecimalField(max_digits=18, decimal_places=2, min_value=Decimal(0), allow_null=True)
    version = serializers.IntegerField(min_value=0)
    reason = serializers.CharField(max_length=1000, required=False, allow_blank=True, default="")


@transaction.atomic
def save_target(ctx, data):
    require_write(ctx, "performance")
    team = selected_team(ctx, str(data["team_uuid"]))
    employee = str(data["employee_uuid"])
    month, _ = month_range(data["month"])
    revalidate_refs([{"team_uuid": team, "employee_uuid": employee}], ctx)
    person = next(e for e in ctx["employees"] if e["uuid"] == employee)
    WriteLock.objects.select_for_update().get(pk=1)
    code = performance_code(team, employee, month)
    obj = PerformanceSummary.objects.select_for_update().filter(code=code).first()
    if (obj.version if obj else 0) != data["version"]:
        raise Conflict()
    validate_target_change(obj, data["target"], month, ctx, data["reason"])
    if obj and obj.clearance_target == data["target"]:
        return obj
    before = snapshot(obj) if obj else {}
    if not obj:
        team_ref = next(t for t in ctx["teams"] if t["uuid"] == team)
        obj = PerformanceSummary(code=code, team_uuid=team, team_name=team_ref["name"], employee_uuid=employee, employee_name=person["name"], employee_code=person["code"], date=month, version=0)
    obj.clearance_target = data["target"]
    obj.version += 1
    obj.save()
    Audit.objects.create(actor_uuid=ctx["employee_uuid"], action="performance.target", kind="performance", object_uuid=obj.pk,
                         before=before, after={**snapshot(obj), "_actor_name": ctx.get("display_name", "Người quản lý")}, reason=data["reason"].strip())
    return obj


class TargetView(APIView):
    @extend_schema(request=TargetInput, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        data = TargetInput(data=request.data)
        data.is_valid(raise_exception=True)
        return Response(summary_payload(save_target(request.auth, data.validated_data), request.auth, detail=True))
