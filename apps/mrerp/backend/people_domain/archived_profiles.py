"""Archived (former) employee profiles (plan approved 20/11/2026).

HR records someone who already left and never had an ERP profile (for example an Ads person whose campaigns
still carry costs). The profile is created directly as "Nghỉ việc": no login account, no group, no permission.
It only keeps the person's code, name, Team and leave day so reports can attribute past costs. HR rule: a code
is kept by its person until they leave, then it is retired and never issued again (the unique code constraint).
"""
from datetime import datetime, time

from django.db import IntegrityError, transaction
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from .capabilities import ADD_EMPLOYEE
from .employee_codes import normalize_employee_code
from .models import Employee, EmploymentTransition, Team
from .services import audit
from .serializers import EmployeeHRSerializer
from .views import require_capability

RETIRED = "Mã đã dùng, không cấp lại."


class ArchivedEmployeeSerializer(serializers.Serializer):
    employee_code = serializers.CharField(max_length=64)
    display_name = serializers.CharField(max_length=160)
    team = serializers.PrimaryKeyRelatedField(queryset=Team.objects.filter(is_active=True))
    job_title = serializers.CharField(max_length=120, required=False, allow_blank=True)
    left_on = serializers.DateField()

    def validate_employee_code(self, value):
        value = normalize_employee_code(value)
        if Employee.objects.filter(employee_code__iexact=value).exists():
            raise serializers.ValidationError(RETIRED)
        return value

    def validate_display_name(self, value):
        value = " ".join(value.split())
        if not value:
            raise serializers.ValidationError("Nhập họ tên.")
        return value

    def validate_left_on(self, value):
        if value > timezone.localdate():
            raise serializers.ValidationError("Ngày nghỉ không được ở tương lai.")
        return value


class ArchivedEmployeeView(APIView):
    @extend_schema(request=ArchivedEmployeeSerializer, responses={201: OpenApiTypes.OBJECT})
    def post(self, request):
        require_capability(request.user, ADD_EMPLOYEE)
        serializer = ArchivedEmployeeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        left_at = timezone.make_aware(datetime.combine(data["left_on"], time(12)))
        try:
            with transaction.atomic():
                employee = Employee.objects.create(
                    employee_code=data["employee_code"], display_name=data["display_name"], team=data["team"],
                    job_title=data.get("job_title", ""), employment_status=Employee.EmploymentStatus.TERMINATED)
                EmploymentTransition.objects.create(
                    employee=employee, from_status=Employee.EmploymentStatus.OFFICIAL,
                    to_status=Employee.EmploymentStatus.TERMINATED, note="Hồ sơ đã nghỉ (lưu trữ)",
                    actor=request.user, effective_at=left_at)
                audit(actor=request.user, action="people.employee.archived_created", target=employee,
                      changes={"employment_status": "terminated", "left_on": data["left_on"].isoformat(),
                               "team": str(data["team"].pk), "account_created": False})
        except IntegrityError:
            return Response({"employee_code": [RETIRED]}, status=status.HTTP_400_BAD_REQUEST)
        return Response(EmployeeHRSerializer(employee, context={"request": request}).data, status=status.HTTP_201_CREATED)
