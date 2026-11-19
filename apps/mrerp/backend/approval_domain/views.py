import calendar as cal
from datetime import date

from django.db.models import Count, Q, Sum
from django.http import FileResponse, Http404
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, OpenApiTypes, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from config.file_storage import protected_file_response
from people_domain.access import get_actor_employee
from people_domain.serializers import ApiErrorSerializer

from . import access, services
from .models import OfficialRequest, RequestFile, ResourceType
from .serializers import (
    ArchiveSerializer, DecideSerializer, DelegationSerializer, FormOptionsSerializer, OfficialRequestDetailSerializer,
    OfficialRequestSerializer, PositionsSerializer, PositionsViewSerializer, RequestCreateSerializer, ResourceTypeSerializer,
    ResubmitSerializer, VersionSerializer, detail, person, positions_view, summary,
)

R = OfficialRequest
ERRORS = {400: ApiErrorSerializer, 403: ApiErrorSerializer, 404: ApiErrorSerializer, 409: ApiErrorSerializer}


def actionable_ids(user):
    """Open requests the caller can decide now (covers a CEO delegate who otherwise sees nothing)."""
    actor = get_actor_employee(user)
    ids = []
    for item in R.objects.filter(status=R.Status.IN_REVIEW).exclude(requester=actor).select_related("requester"):
        if actor.pk in access.step_actor_ids(item) and not access.decided_by(item, actor.pk):
            ids.append(item.pk)
    return ids


def visible_for(user):
    base = access.visible_queryset(user)
    extra = actionable_ids(user)
    if not extra:
        return base
    return R.objects.select_related("requester", "requester_team", "resource_type").filter(Q(pk__in=base.values("pk")) | Q(pk__in=extra))


def readable_for(user):
    """Detail and files: what the caller may see in lists, plus the whole archive for the finance group."""
    actor = get_actor_employee(user)
    if access.is_finance(user, actor):
        return R.objects.select_related("requester", "requester_team", "resource_type")
    return visible_for(user)


def _files(request):
    files = request.FILES.getlist("files")
    return files


class OfficialRequestViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    queryset = R.objects.none()
    serializer_class = OfficialRequestSerializer
    parser_classes = [JSONParser, MultiPartParser, FormParser]
    lookup_field = "pk"

    def get_queryset(self):
        return readable_for(self.request.user)

    @extend_schema(parameters=[OpenApiParameter("scope", OpenApiTypes.STR, enum=["todo", "mine", "all"])],
                   responses={200: OfficialRequestSerializer(many=True), 403: ApiErrorSerializer})
    def list(self, request):
        actor = get_actor_employee(request.user)
        scope = request.query_params.get("scope", "all")
        if scope == "todo":
            ids = actionable_ids(request.user)
            qs = R.objects.filter(Q(pk__in=ids) | Q(requester=actor, status=R.Status.REJECTED)).order_by("due_date", "sent_at")
        elif scope == "mine":
            qs = R.objects.filter(requester=actor)
        else:
            qs = visible_for(request.user)
        qs = qs.select_related("requester", "requester_team", "resource_type").annotate(n_files=Count("files", distinct=True))
        page = self.paginate_queryset(qs)
        return self.get_paginated_response([summary(item, item.n_files) for item in page])

    @extend_schema(responses={200: OfficialRequestDetailSerializer, 403: ApiErrorSerializer, 404: ApiErrorSerializer})
    def retrieve(self, request, pk=None):
        return Response(detail(self.get_object(), request.user))

    @extend_schema(request={"multipart/form-data": RequestCreateSerializer}, responses={201: OfficialRequestDetailSerializer, **ERRORS})
    def create(self, request):
        data = request.data.copy() if hasattr(request.data, "copy") else dict(request.data)
        serializer = RequestCreateSerializer(data={k: v for k, v in data.items() if k != "files"})
        serializer.is_valid(raise_exception=True)
        clean = {k: v for k, v in serializer.validated_data.items() if v not in (None, "")}
        item = services.create_request(user=request.user, data=clean, uploads=_files(request))
        return Response(detail(R.objects.get(pk=item.pk), request.user), status=status.HTTP_201_CREATED)

    @extend_schema(request=DecideSerializer, responses={200: OfficialRequestDetailSerializer, **ERRORS})
    @action(detail=True, methods=["post"])
    def decide(self, request, pk=None):
        item = self.get_object()
        payload = DecideSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        updated = services.decide(user=request.user, request=item, decision=payload.validated_data["decision"],
                                  note=payload.validated_data.get("note", ""), expected_version=payload.validated_data.get("expected_version"))
        return Response(detail(updated, request.user))

    @extend_schema(request={"multipart/form-data": ResubmitSerializer}, responses={200: OfficialRequestDetailSerializer, **ERRORS})
    @action(detail=True, methods=["post"])
    def resubmit(self, request, pk=None):
        item = self.get_object()
        payload = ResubmitSerializer(data={k: v for k, v in request.data.items() if k != "files"})
        payload.is_valid(raise_exception=True)
        updated = services.resubmit(user=request.user, request=item, note=payload.validated_data["note"], uploads=_files(request),
                                    expected_version=payload.validated_data.get("expected_version"))
        return Response(detail(updated, request.user))

    @extend_schema(request=VersionSerializer, responses={200: OfficialRequestDetailSerializer, **ERRORS})
    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        item = self.get_object()
        payload = VersionSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        updated = services.cancel(user=request.user, request=item, expected_version=payload.validated_data.get("expected_version"))
        return Response(detail(updated, request.user))


class FormOptionsView(APIView):
    @extend_schema(responses={200: FormOptionsSerializer, 403: ApiErrorSerializer})
    def get(self, request):
        actor = get_actor_employee(request.user)
        probe = R(requester=actor, requester_team=actor.team, kind=R.Kind.PAYMENT_REQUEST)
        from people_domain.models import Employee
        route = []
        for step, label in enumerate(R.STEP_LABELS):
            skipped = services._skip_reason(probe, step) is not None
            ids = [] if skipped else access.step_actor_ids(probe, step)
            route.append({"step": step, "label": label, "skipped": skipped,
                          "people": [person(e) for e in Employee.objects.filter(pk__in=ids).order_by("employee_code")]})
        sees_others = access.visible_queryset(request.user).exclude(requester=actor).exists() or bool(actionable_ids(request.user))
        todo = len(actionable_ids(request.user)) + R.objects.filter(requester=actor, status=R.Status.REJECTED).count()
        return Response({
            "resource_types": ResourceTypeSerializer(ResourceType.objects.filter(is_active=True), many=True).data,
            "route": route, "missing": services.missing_positions(probe),
            "team_name": actor.team.name if actor.team_id else None, "stock_connected": False,
            "can_view_archive": access.is_finance(request.user, actor), "can_manage_settings": access.can_manage_settings(request.user),
            "can_delegate": access.can_delegate(request.user), "todo_count": todo, "sees_others": sees_others,
        })


def _file_for(request, file_uuid):
    item = RequestFile.objects.select_related("request").filter(pk=file_uuid, request__in=readable_for(request.user)).first()
    if item is None:
        raise Http404
    return item


class FileDownloadView(APIView):
    @extend_schema(responses={(200, "application/octet-stream"): OpenApiResponse(description="Protected evidence file"), 403: ApiErrorSerializer, 404: ApiErrorSerializer})
    def get(self, request, file_uuid):
        item = _file_for(request, file_uuid)
        try:
            return protected_file_response(item.storage_key, item.original_name, item.content_type)
        except FileNotFoundError as exc:
            raise Http404 from exc


class FilePreviewView(APIView):
    @extend_schema(responses={(200, "image/*"): OpenApiResponse(description="Inline image preview"), 403: ApiErrorSerializer, 404: ApiErrorSerializer})
    def get(self, request, file_uuid):
        item = _file_for(request, file_uuid)
        if not item.is_image:
            raise Http404
        try:
            response = protected_file_response(item.storage_key, item.original_name, item.content_type)
        except FileNotFoundError as exc:
            raise Http404 from exc
        response["Content-Disposition"] = "inline"
        return response


def _archive_filter(request):
    qs = access.archive_queryset(request.user)
    params = request.query_params
    try:
        year = int(params.get("year") or date.today().year)
        month = int(params["month"]) if params.get("month") else None
        day = int(params["day"]) if params.get("day") else None
        if month is not None and not 1 <= month <= 12 or day is not None and (month is None or not 1 <= day <= cal.monthrange(year, month)[1]):
            raise ValueError
    except (TypeError, ValueError):
        raise ValidationError({"period": "Kỳ không hợp lệ."})
    period = qs.filter(sent_at__year=year)
    if month:
        period = period.filter(sent_at__month=month)
    if day:
        period = period.filter(sent_at__day=day)
    st, q = params.get("status"), (params.get("q") or "").strip()
    if st == "open":
        period = period.filter(status__in=[R.Status.IN_REVIEW, R.Status.REJECTED])
    elif st in {R.Status.APPROVED, R.Status.CANCELLED}:
        period = period.filter(status=st)
    if q:
        number = q.upper().removeprefix("YC-").lstrip("0")
        period = period.filter(Q(content__icontains=q) | Q(requester__display_name__icontains=q) | Q(requester__employee_code__iexact=q)
                               | Q(files__original_name__icontains=q) | Q(resource_type__name__icontains=q)
                               | (Q(number=int(number)) if number.isdigit() else Q(pk__in=[]))).distinct()
    kind = params.get("kind")
    rows = period.filter(kind=kind) if kind in R.Kind.values else period
    return qs, period, rows, year, month, day


class ArchiveView(APIView):
    @extend_schema(parameters=[OpenApiParameter(n, OpenApiTypes.STR) for n in ("year", "month", "day", "kind", "status", "q")],
                   responses={200: ArchiveSerializer, 400: ApiErrorSerializer, 403: ApiErrorSerializer})
    def get(self, request):
        qs, period, rows, year, month, day = _archive_filter(request)
        by_kind = [{"kind": k, "label": label, **period.filter(kind=k).aggregate(count=Count("pk"), amount=Sum("amount"))} for k, label in R.Kind.choices]
        money = rows.filter(kind__in=[R.Kind.PAYMENT_REQUEST, R.Kind.PAYMENT_APPROVAL])
        by_group = [{"group": g, "label": label, **money.filter(group=g).aggregate(count=Count("pk"), amount=Sum("amount"))} for g, label in R.Group.choices]
        resources = list(money.filter(group=R.Group.RESOURCE).values("resource_type__code", "resource_type__name").annotate(quantity=Sum("quantity")).order_by("-quantity")[:6])
        # Calendar: days of the month in month/day mode, months of the year in year mode. Tone marks open or refused items.
        base = qs.filter(sent_at__year=year)
        cells = []
        if month:
            month_rows = base.filter(sent_at__month=month)
            for d in range(1, cal.monthrange(year, month)[1] + 1):
                day_rows = month_rows.filter(sent_at__day=d)
                n = day_rows.count()
                if n:
                    tone = "bad" if day_rows.filter(status=R.Status.CANCELLED).exists() or day_rows.filter(status=R.Status.REJECTED).exists() else "open" if day_rows.filter(status=R.Status.IN_REVIEW).exists() else "ok"
                    cells.append({"key": d, "count": n, "tone": tone})
        else:
            for m in range(1, 13):
                n = base.filter(sent_at__month=m).count()
                if n:
                    cells.append({"key": m, "count": n, "tone": "ok"})
        items = list(rows.annotate(n_files=Count("files", distinct=True)).order_by("-sent_at")[:501])
        return Response({
            "summary": {"by_kind": by_kind, "by_group": by_group,
                        "resources": [{"code": r["resource_type__code"], "name": r["resource_type__name"], "quantity": r["quantity"]} for r in resources],
                        "years": sorted({d.year for d in qs.dates("sent_at", "year")} | {year})},
            "calendar": cells, "results": [summary(i, i.n_files) for i in items[:500]], "truncated": len(items) > 500,
        })


class ArchiveZipView(APIView):
    @extend_schema(parameters=[OpenApiParameter(n, OpenApiTypes.STR) for n in ("year", "month", "day", "kind", "status", "q")],
                   responses={(200, "application/zip"): OpenApiResponse(description="Evidence files of the period"), 400: ApiErrorSerializer, 403: ApiErrorSerializer, 404: ApiErrorSerializer})
    def get(self, request):
        _, _, rows, year, month, day = _archive_filter(request)
        handle = services.build_zip(user=request.user, requests=rows)
        name = f"bang-chung-{year}{f'-{month:02d}' if month else ''}{f'-{day:02d}' if day else ''}.zip"
        response = FileResponse(handle, content_type="application/zip", as_attachment=True, filename=name)
        response["Cache-Control"] = "private, no-store"
        return response


class PositionsView(APIView):
    @extend_schema(responses={200: PositionsViewSerializer, 403: ApiErrorSerializer})
    def get(self, request):
        if not access.can_manage_settings(request.user):
            raise PermissionDenied("Chỉ CEO hoặc Admin được xem cài đặt người duyệt.")
        return Response(positions_view(request.user))

    @extend_schema(request=PositionsSerializer, responses={200: PositionsViewSerializer, 400: ApiErrorSerializer, 403: ApiErrorSerializer})
    def put(self, request):
        payload = PositionsSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        services.set_positions(user=request.user, **{k: payload.validated_data.get(k) for k in ("treasurers", "payment_accountant", "chief_accountant", "assistants")})
        return Response(positions_view(request.user))


class ResourceTypesView(APIView):
    @extend_schema(responses={200: ResourceTypeSerializer(many=True), 403: ApiErrorSerializer})
    def get(self, request):
        if not access.can_manage_settings(request.user):
            raise PermissionDenied("Chỉ CEO hoặc Admin được sửa loại tài nguyên.")
        return Response(ResourceTypeSerializer(ResourceType.objects.all(), many=True).data)

    @extend_schema(request=ResourceTypeSerializer, responses={201: ResourceTypeSerializer, 400: ApiErrorSerializer, 403: ApiErrorSerializer})
    def post(self, request):
        item = services.save_resource_type(user=request.user, code=request.data.get("code"), name=request.data.get("name"))
        return Response(ResourceTypeSerializer(item).data, status=status.HTTP_201_CREATED)


class ResourceTypeDetailView(APIView):
    @extend_schema(request=ResourceTypeSerializer, responses={200: ResourceTypeSerializer, 400: ApiErrorSerializer, 403: ApiErrorSerializer, 404: ApiErrorSerializer})
    def patch(self, request, type_uuid):
        if not access.can_manage_settings(request.user):
            raise PermissionDenied("Chỉ CEO hoặc Admin được sửa loại tài nguyên.")
        item = ResourceType.objects.filter(pk=type_uuid).first()
        if item is None:
            raise Http404
        item = services.save_resource_type(user=request.user, instance=item, name=request.data.get("name"), is_active=request.data.get("is_active"))
        return Response(ResourceTypeSerializer(item).data)


class DelegationView(APIView):
    @extend_schema(request=DelegationSerializer, responses={200: PositionsViewSerializer, 400: ApiErrorSerializer, 403: ApiErrorSerializer})
    def post(self, request):
        payload = DelegationSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        services.delegate_today(user=request.user, delegate_uuid=payload.validated_data["delegate_uuid"])
        return Response({"delegation": positions_view(request.user)["delegation"]})

    @extend_schema(responses={204: None, 403: ApiErrorSerializer})
    def delete(self, request):
        services.revoke_delegation(user=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)
