from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, mixins, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny
from rest_framework.parsers import MultiPartParser, FormParser
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from config.file_storage import delete_stored_file
from people_domain.services import audit
from .models import JobOpening, Candidate, Application, CandidateAttachment
from .uploads import save_cv


class PublicOpeningSerializer(serializers.ModelSerializer):
    jd_url = serializers.SerializerMethodField()
    jd_content = serializers.SerializerMethodField()
    jd_view_url = serializers.SerializerMethodField()

    def get_jd_view_url(self, obj) -> str:
        from .jd import original_jd_view_url
        return original_jd_view_url(self.get_jd_url(obj))

    def get_jd_content(self, obj) -> str:
        item = obj.hiring_request
        return item.description if item.jd_document_id else ''

    def get_jd_url(self, obj) -> str:
        item = obj.hiring_request
        if item.jd_document_id and not item.jd_document.archived_at and item.jd_document.scope == 'company':
            return item.jd_url
        return ''
    team_name = serializers.CharField(source="team.name")
    location = serializers.CharField(source="hiring_request.location")
    employment_type = serializers.CharField(source="hiring_request.employment_type")
    description = serializers.CharField(source="hiring_request.description")
    requirements = serializers.CharField(source="hiring_request.requirements")
    benefits = serializers.CharField(source="hiring_request.benefits")
    headcount = serializers.IntegerField(source="hiring_request.headcount")
    deadline = serializers.DateField(source="hiring_request.deadline")
    class Meta:
        model = JobOpening
        fields = ["slug", "title", "team_name", "location", "employment_type", "description", "requirements", "benefits", "headcount", "deadline", "published_at", "jd_url", "jd_content", "jd_view_url"]


class PublicApplicationSerializer(serializers.Serializer):
    full_name = serializers.CharField(max_length=160)
    email = serializers.EmailField(required=False, allow_blank=True, default="")
    phone = serializers.CharField(max_length=32, required=False, allow_blank=True, default="")
    introduction = serializers.CharField(max_length=3000, required=False, allow_blank=True, default="")
    consent = serializers.BooleanField()
    cv = serializers.FileField()

    def validate(self, data):
        if not data["consent"]:
            raise serializers.ValidationError({"consent": "Cần đồng ý lưu thông tin ứng tuyển."})
        return data


class ApplicationReceiptSerializer(serializers.Serializer):
    detail = serializers.CharField()


class ApplicationThrottle(SimpleRateThrottle):
    scope = "public_applications"
    rate = "5/hour"
    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class PublicOpeningViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    permission_classes = [AllowAny]
    authentication_classes = []
    serializer_class = PublicOpeningSerializer
    lookup_field = "slug"
    queryset = JobOpening.objects.none()

    def get_queryset(self):
        eligible = Q(hiring_request__deadline__gte=timezone.localdate()) | (Q(hiring_request__deadline__isnull=True, hiring_request__jd_document__isnull=False) & ~Q(hiring_request__jd_url=''))
        legacy = Q(hiring_request__jd_document__isnull=True, hiring_request__jd_url='')
        visible_jd = Q(hiring_request__jd_document__isnull=False, hiring_request__jd_document__scope='company', hiring_request__jd_document__archived_at__isnull=True) & ~Q(hiring_request__jd_url='')
        from django.conf import settings
        if settings.MRERP_RECRUITMENT_STATIC_REQUIRED:
            from .static_jds import catalog_entries
            visible_jd &= Q(hiring_request__jd_url__in=list(catalog_entries()))
        return JobOpening.objects.filter(eligible, legacy | visible_jd, status="open", published_at__isnull=False, hiring_request__status='approved', team__is_active=True).select_related("team", "hiring_request", "hiring_request__jd_document")

    @extend_schema(request=PublicApplicationSerializer, responses={201: ApplicationReceiptSerializer})
    @action(detail=True, methods=["post"], parser_classes=[MultiPartParser, FormParser], throttle_classes=[ApplicationThrottle])
    def applications(self, request, slug=None):
        if len(request.FILES.getlist("cv")) != 1:
            raise serializers.ValidationError({"cv": "Chỉ gửi đúng một CV."})
        serializer = PublicApplicationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        metadata = None
        try:
            with transaction.atomic():
                opening = get_object_or_404(self.get_queryset().select_for_update(of=('self', 'team', 'hiring_request')), slug=slug)
                metadata = save_cv(data.pop("cv"))
                data.pop("consent")
                introduction = data.pop("introduction")
                candidate = Candidate.objects.create(**data, source="Trang tuyển dụng")
                application = Application.objects.create(candidate=candidate, opening=opening, introduction=introduction, consent_at=timezone.now())
                CandidateAttachment.objects.create(application=application, **metadata)
                from .services import notify_recruitment_owners
                notify_recruitment_owners(opening.team_id, "Hồ sơ ứng tuyển mới", application.pk)
                audit(actor=None, action="recruitment.application.public_submitted", target=application, changes={"opening_uuid": str(opening.pk), "consent": True})
        except Exception:
            if metadata:
                delete_stored_file(metadata["storage_key"])
            raise
        return Response({"detail": "Đã nhận hồ sơ ứng tuyển."}, status=201)
