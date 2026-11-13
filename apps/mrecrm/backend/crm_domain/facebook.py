from .current_month import require_current, stop_closed, allowed
import re
import time
import json
from django.utils.decorators import method_decorator
from django.views.decorators.debug import sensitive_variables, sensitive_post_parameters
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from celery import shared_task
from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.exceptions import PermissionDenied, ValidationError
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from .models import FacebookAccount, FacebookFetch, FacebookRow, WriteLock
from .facebook_client import MetaClient, MetaError, MESSAGES


def expire_fetches():
    FacebookFetch.objects.filter(status__in=["queued", "running"], created_at__lte=timezone.now() - timedelta(minutes=10)).update(status="failed", error_code="timeout", finished_at=timezone.now())


def account_data(a):
    today = timezone.now().astimezone(ZoneInfo(a.timezone)).date()
    return {"id": a.pk, "name": a.name, "currency": a.currency, "timezone": a.timezone, "today": str(today), "default_from": str(today - timedelta(days=7)), "default_to": str(today - timedelta(days=1))}


def fetch_data(f):
    return {"uuid": str(f.pk), "account_id": f.account_id, "account_name": f.account_name, "currency": f.currency, "timezone": f.timezone, "from": str(f.date_from), "to": str(f.date_to), "status": f.status, "created_at": f.created_at, "finished_at": f.finished_at, "error_code": f.error_code, "error": MESSAGES.get(f.error_code, ""), "total": str(f.total) if f.status == "complete" else None, "row_count": f.row_count if f.status == "complete" else None, "api_version": f.api_version}


def paginated(qs, request, serialize):
    try:
        page = int(request.query_params.get("page", 1))
        if page < 1:
            raise ValueError()
    except ValueError:
        raise ValidationError("Trang không hợp lệ.") from None
    return {"count": qs.count(), "page": page, "results": [serialize(x) for x in qs[(page - 1) * 50:page * 50]]}


class CEOView(APIView):
    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if request.auth["role"] != "ceo":
            raise PermissionDenied("Chỉ CEO có quyền xem dữ liệu nguồn Facebook.")


class FacebookStatusView(CEOView):
    @extend_schema(responses={200: dict})
    def get(self, request):
        try:
            state = MetaClient(deadline=time.monotonic()+30).verify_read_only()
        except MetaError as error:
            return Response({"configured": False, "detail": str(error)}, status=503)
        return Response({"configured": state["configured"], "source_id": "legacy", "revision": state["revision"], "api_version": settings.FACEBOOK_API_VERSION, "accounts_checked_at": FacebookAccount.objects.order_by("-checked_at").values_list("checked_at", flat=True).first()})


class FacebookTokenView(CEOView):
    @extend_schema(request=None, responses={410: dict})
    def post(self, request):
        return Response({'detail':'Nhập token qua CRM đã tắt. Nguồn do dịch vụ đọc quản lý.'}, status=410)


class FacebookAccountsView(CEOView):
    @extend_schema(responses={200: dict})
    def get(self, request):
        return Response({"results": [account_data(a) for a in FacebookAccount.objects.filter(available=True).order_by("name", "id")]})


class FacebookRefreshView(CEOView):
    @extend_schema(request=None, responses={200: dict})
    def post(self, request):
        try:
            client = MetaClient(deadline=time.monotonic() + 45)
            accounts = {}
            for row in client.pages("me/adaccounts", {"fields": "id,name,currency,timezone_name"}):
                if not isinstance(row, dict) or not re.fullmatch(r"act_\d+", str(row.get("id", ""))) or not re.fullmatch(r"[A-Z]{3}", str(row.get("currency", ""))) or not isinstance(row.get("name"), str) or len(row["name"]) > 255:
                    raise MetaError("invalid_data")
                try:
                    ZoneInfo(row["timezone_name"])
                except (KeyError, ValueError, TypeError, ZoneInfoNotFoundError):
                    raise MetaError("invalid_data") from None
                accounts[row["id"]] = row
            with transaction.atomic():
                WriteLock.objects.get_or_create(pk=1)
                WriteLock.objects.select_for_update().get(pk=1)
                FacebookAccount.objects.all().update(available=False)
                for key, row in accounts.items():
                    FacebookAccount.objects.update_or_create(pk=key, defaults={"name": row["name"], "currency": row["currency"], "timezone": row["timezone_name"], "available": True})
            return Response({"results": [account_data(a) for a in FacebookAccount.objects.filter(available=True).order_by("name", "id")]})
        except MetaError as exc:
            return Response({"detail": str(exc), "code": exc.code}, status=502)


class FacebookFetchesView(CEOView):
    @extend_schema(responses={200: dict})
    def get(self, request):
        expire_fetches()
        return Response(paginated(FacebookFetch.objects.order_by("-created_at"), request, fetch_data))

    @extend_schema(request=inline_serializer(name="FacebookFetchRequest", fields={"account_id": serializers.CharField(), "from": serializers.DateField(), "to": serializers.DateField()}), responses={202: dict})
    def post(self, request):
        account = get_object_or_404(FacebookAccount, pk=request.data.get("account_id"), available=True)
        try:
            start, end = date.fromisoformat(request.data["from"]), date.fromisoformat(request.data["to"])
            if not 0 <= (end - start).days <= 30 or end > timezone.now().astimezone(ZoneInfo(account.timezone)).date():
                raise ValueError()
        except (KeyError, TypeError, ValueError):
            raise ValidationError("Chọn khoảng ngày hợp lệ, tối đa 31 ngày và không vượt hôm nay của tài khoản.") from None
        require_current(start,end)
        try:
            source_revision = MetaClient(deadline=time.monotonic()+30).verify_read_only()["revision"]
        except MetaError as error:
            return Response({"detail":str(error)},status=503)
        with transaction.atomic():
            FacebookAccount.objects.select_for_update().get(pk=account.pk)
            expire_fetches()
            job = FacebookFetch.objects.filter(account=account, status__in=["queued", "running"]).first()
            if job:
                return Response(fetch_data(job), status=202)
            require_current(start,end)
            job = FacebookFetch.objects.create(account=account, account_name=account.name, currency=account.currency, timezone=account.timezone, date_from=start, date_to=end, actor_uuid=request.auth["employee_uuid"], api_version=settings.FACEBOOK_API_VERSION, source_revision=source_revision)
        try:
            collect_facebook.apply_async(args=[str(job.pk)], retry=False)
        except Exception:
            FacebookFetch.objects.filter(pk=job.pk, status="queued").update(status="failed", error_code="queue", finished_at=timezone.now())
            job.refresh_from_db()
        return Response(fetch_data(job), status=202)


class FacebookFetchView(CEOView):
    @extend_schema(responses={200: dict})
    def get(self, request, uuid):
        expire_fetches()
        return Response(fetch_data(get_object_or_404(FacebookFetch, pk=uuid)))


class FacebookRowsView(CEOView):
    @extend_schema(responses={200: dict})
    def get(self, request, uuid):
        expire_fetches()
        job = get_object_or_404(FacebookFetch, pk=uuid)
        if job.status != "complete":
            return Response({"detail": "Lần lấy dữ liệu chưa hoàn tất."}, status=409)
        return Response(paginated(job.rows.order_by("date", "campaign_id"), request, lambda r: {"campaign_id": r.campaign_id, "campaign_name": r.campaign_name, "date": str(r.date), "spend": str(r.spend)}))


@shared_task(name="crm_domain.collect_facebook", ignore_result=True, acks_late=True, reject_on_worker_lost=True, soft_time_limit=590, time_limit=600)
def collect_facebook(job_id):
    stop_closed()
    expire_fetches()
    if not FacebookFetch.objects.filter(pk=job_id, status="queued").update(status="running"):
        return
    job = FacebookFetch.objects.get(pk=job_id)
    remaining = 600 - (timezone.now() - job.created_at).total_seconds()
    try:
        client = MetaClient(deadline=time.monotonic() + remaining, version=job.api_version, expected_revision=job.source_revision or "invalid")
        client.fetch_period=(job.date_from,job.date_to)
        require_current(job.date_from,job.date_to)
        metadata = client.get(job.account_id, {"fields": "id,currency,timezone_name"})
        if metadata.get("id") != job.account_id or metadata.get("currency") != job.currency or metadata.get("timezone_name") != job.timezone:
            raise MetaError("invalid_data")
        rows = {}
        params = {"fields": "account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency", "level": "campaign", "time_increment": 1, "time_range": json.dumps({"since": str(job.date_from), "until": str(job.date_to)})}
        for row in client.pages(job.account_id + "/insights", params):
            try:
                day = date.fromisoformat(row["date_start"])
                value = Decimal(row["spend"])
                campaign = row["campaign_id"]
                name = row["campaign_name"]
                if not value.is_finite() or value < 0 or value >= Decimal("1e18") or value != value.quantize(Decimal(".000001")) or not job.date_from <= day <= job.date_to or row["date_stop"] != row["date_start"] or row["account_currency"] != job.currency or "act_" + row["account_id"] != job.account_id or not re.fullmatch(r"\d{1,80}", campaign) or not isinstance(name, str):
                    raise ValueError()
                key = (campaign, day)
                if key in rows and rows[key] != (name, value):
                    raise ValueError()
                rows[key] = (name, value)
                if len(rows) > 100000:
                    raise MetaError("invalid_data")
            except (KeyError, ValueError, TypeError, InvalidOperation):
                raise MetaError("invalid_data") from None
        total = sum((v for _, v in rows.values()), Decimal(0))
        if total >= Decimal("1e18") or timezone.now() >= job.created_at + timedelta(minutes=10):
            raise MetaError("timeout" if timezone.now() >= job.created_at + timedelta(minutes=10) else "invalid_data")
        client.verify_read_only()
        with transaction.atomic():
            WriteLock.objects.get_or_create(pk=1)
            WriteLock.objects.select_for_update().get(pk=1)
            locked = FacebookFetch.objects.select_for_update().get(pk=job.pk)
            if locked.status != "running":
                return
            client.verify_read_only()
            require_current(job.date_from,job.date_to)
            FacebookRow.objects.bulk_create([FacebookRow(fetch=job, campaign_id=key[0], date=key[1], campaign_name=name, spend=value) for key, (name, value) in rows.items()], batch_size=500)
            locked.status, locked.total, locked.row_count, locked.finished_at = "complete", total, len(rows), timezone.now()
            locked.save()
            require_current(job.date_from,job.date_to)
    except Exception as exc:
        code = exc.code if isinstance(exc, MetaError) else "timeout" if type(exc).__name__ == "SoftTimeLimitExceeded" else "internal"
        if not allowed(job.date_from,job.date_to): code='period_closed'
        FacebookFetch.objects.filter(pk=job_id, status="running").update(status="failed", error_code=code, finished_at=timezone.now())
