import hashlib
import re
import unicodedata
from copy import deepcopy
from collections import defaultdict
from datetime import date
from decimal import Decimal
from xml.etree.ElementTree import ParseError

from defusedxml.common import DefusedXmlException

from django.db import IntegrityError, transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema, inline_serializer
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response

from people_domain.access import get_actor_employee
from people_domain.models import AuditEvent, Employee, Team
from .attendance_parser import MAX_BYTES, METRICS, parse_workbook
from .models import AttendanceEmployeeMapping, AttendanceImport, AttendanceRecord
from .services import month_bounds
from .hr_month_parser import timing, name_key, attach_hr_summary
from .attendance_summary import FIELDS, revision, summary_values, workday_limit

IMPORT = "leave_domain.import_attendance"
OWN = "leave_domain.view_own_actual_attendance"
TEAM = "leave_domain.view_team_actual_attendance"
COMPANY = "leave_domain.view_company_attendance"


class ImportConflict(APIException):
    status_code = 409
    default_detail = "Dữ liệu đã thay đổi. Hãy tải file để xem trước lại."
    default_code = "attendance_conflict"


class UploadSerializer(serializers.Serializer):
    file = serializers.FileField()
    team_uuid = serializers.UUIDField(required=False)
    month = serializers.RegexField(r"^\d{4}-\d{2}$", required=False)


class AttendanceTeamOptionSerializer(serializers.Serializer):
    uuid = serializers.UUIDField()
    name = serializers.CharField()


class CommitSerializer(serializers.Serializer):
    mappings = serializers.DictField(child=serializers.UUIDField())
    replace_existing = serializers.BooleanField(default=False)
    summary_mappings = serializers.DictField(child=serializers.CharField(allow_blank=True), required=False, default=dict)
    selected_codes = serializers.ListField(child=serializers.CharField(), required=False)


class DraftMappingSerializer(serializers.Serializer):
    mappings = serializers.DictField(child=serializers.UUIDField())
    summary_mappings = serializers.DictField(child=serializers.CharField(allow_blank=True), required=False, default=dict)


class AttendanceResultSerializer(serializers.Serializer):
    month = serializers.CharField()
    employees = serializers.ListField(child=serializers.DictField())
    can_edit_summary = serializers.BooleanField()


class MonthSummaryResultSerializer(serializers.Serializer):
    month_summary = serializers.DictField()
    summary_revision = serializers.CharField()


class MonthSummaryChangesSerializer(serializers.Serializer):
    workdays = serializers.DecimalField(max_digits=6, decimal_places=4, min_value=0, max_value=31, required=False, allow_null=True)
    leave_days = serializers.DecimalField(max_digits=6, decimal_places=4, min_value=0, max_value=31, required=False, allow_null=True)
    late_days = serializers.IntegerField(min_value=0, max_value=31, required=False, allow_null=True)
    early_days = serializers.IntegerField(min_value=0, max_value=31, required=False, allow_null=True)

    def to_internal_value(self, data):
        if isinstance(data, dict) and set(data) - set(FIELDS):
            raise ValidationError('Chỉ chỉnh công, nghỉ, ngày muộn và ngày về sớm.')
        return super().to_internal_value(data)


class MonthSummaryEditSerializer(serializers.Serializer):
    month = serializers.RegexField(r'^\d{4}-\d{2}$')
    revision = serializers.CharField(max_length=64)
    changes = MonthSummaryChangesSerializer()
    reason = serializers.CharField(max_length=500)


class AttendanceImportResultSerializer(serializers.Serializer):
    uuid = serializers.UUIDField()
    filename = serializers.CharField()
    month = serializers.CharField()
    created_at = serializers.DateTimeField()
    committed_at = serializers.DateTimeField(allow_null=True)
    row_count = serializers.IntegerField()
    replaced_count = serializers.IntegerField()
    imported_by = serializers.CharField()
    source = serializers.JSONField(required=False)
    mappings = serializers.DictField(required=False)
    saved_mappings = serializers.DictField(required=False)
    employee_options = serializers.ListField(child=serializers.DictField(), required=False)
    existing_days = serializers.DictField(required=False)


def require_import(user):
    get_actor_employee(user)
    from people_domain.attendance_access import can_view_attendance_code
    if not user.has_perm(IMPORT) or not can_view_attendance_code(user):
        raise PermissionDenied("Bạn không có quyền nhập bảng chấm công.")


def stamp(records):
    return {f"{r.employee_id}/{r.date.isoformat()}": r.version for r in records}


def import_summary(batch):
    return {"uuid": str(batch.pk), "filename": batch.filename, "month": batch.month.strftime("%Y-%m"),
            "created_at": batch.created_at, "committed_at": batch.committed_at,
            "row_count": batch.source["row_count"], "replaced_count": batch.replaced_count,
            "imported_by": batch.imported_by.get_username()}


def exact_employee_matches(rows, employees, existing, *, require_name=True):
    """Suggest unique MRE code + full-name pairs; never overwrite HR links."""
    def code_key(value):
        value = re.sub(r'\s+', '', value).upper()
        return value if re.fullmatch(r'MRE\d+', value) else None

    def full_name(value):
        return ' '.join(unicodedata.normalize('NFC', value).casefold().split())

    by_code = defaultdict(list)
    for employee in employees:
        key = code_key(employee.employee_code)
        if key:
            by_code[key].append(employee)
    source_counts = defaultdict(int)
    for row in rows:
        source_counts[code_key(row['code'])] += 1
    used = set(map(str, existing.values()))
    result = dict(existing)
    for row in rows:
        key = code_key(row['code'])
        choices = by_code.get(key, [])
        if row['code'] in existing or not key or source_counts[key] != 1 or len(choices) != 1:
            continue
        employee = choices[0]
        if (str(employee.pk) not in used and (not require_name or (full_name(row['name'])
                and full_name(row['name']) == full_name(employee.display_name)))):
            result[row['code']] = str(employee.pk)
            used.add(str(employee.pk))
    return result


def preview_payload(batch):
    # Re-read configured codes so HR can configure a profile and return to this file.
    configured = {m.source_code: str(m.employee_id) for m in AttendanceEmployeeMapping.objects.filter(
        source_code__in=[e['code'] for e in batch.source['employees']])}
    changed_people = set(AuditEvent.objects.filter(action='people.employee.updated',
        created_at__gt=batch.created_at, changes__has_key='attendance_code').values_list('target_uuid', flat=True))
    batch.mappings = {k: v for k, v in batch.mappings.items() if str(v) not in changed_people}
    batch.mappings.update(configured)
    employees = list(eligible_employees(batch))
    if batch.source.get('format') == 'hr-month-v1':
        batch.mappings = exact_employee_matches(batch.source['employees'], employees, batch.mappings)
    result = import_summary(batch)
    result.update(source=batch.source, mappings=batch.mappings,
                  employee_options=[{"uuid": str(e.pk), "code": e.employee_code, "name": e.display_name,
                                     "team": e.team.name if e.team else "Chưa vào Team"}
                                    for e in employees])
    existing = defaultdict(list)
    for key in batch.baseline:
        employee, day = key.split("/")
        existing[employee].append(day)
    result["existing_days"] = dict(existing)
    result['saved_mappings'] = {m.source_code: str(m.employee_id) for m in AttendanceEmployeeMapping.objects.filter(source_code__in=[e['code'] for e in batch.source['employees']])}
    return result


def apply_summary_mappings(batch, mappings):
    if batch.source.get('format') != 'hr-month-v1':
        return
    options = {s['row']: s for s in batch.source.get('summary_options', [])}
    codes = {e['code'] for e in batch.source['employees']}
    if set(mappings) - codes or any(v not in options for v in mappings.values() if v):
        raise ValidationError('Dòng tổng kết HR không hợp lệ.')
    selected = []
    for e in batch.source['employees']:
        key = mappings.get(e['code'], e.get('summary_row'))
        summary = options.get(key)
        e['summary_row'] = key
        e['hr_month_total'] = summary['workdays'] if summary else None
        e['hr_leave_days'] = summary['leave_days'] if summary else None
        if summary:
            selected.append(key)
        attach_hr_summary(e, summary)
    if len(selected) != len(set(selected)):
        raise ValidationError('Một dòng tổng kết HR chỉ ghép với một người.')


def eligible_employees(batch):
    employees = Employee.objects.filter(employment_status__in=['official', 'probation']).select_related("team").order_by("employee_code")
    if batch.source.get("team_uuid"):
        employees = employees.filter(team_id=batch.source["team_uuid"], team__is_active=True,
                                     employment_status__in=["official", "probation"])
    return employees


def reuse_summary_links(parsed):
    """Reuse only HR-confirmed within-file identity, never fuzzy-match an ERP person."""
    if parsed.get('format') != 'hr-month-v1':
        return
    unresolved = {e['code']: e for e in parsed['employees'] if not e.get('summary_row')}
    if not unresolved:
        return
    for previous in AttendanceImport.objects.filter(committed_at__isnull=False, source__format='hr-month-v1').order_by('-committed_at')[:100]:
        old_options = {o['row']: o for o in previous.source.get('summary_options', [])}
        for old in previous.source['employees']:
            current = unresolved.get(old['code'])
            old_summary = old_options.get(old.get('summary_row'))
            if not current or not old_summary or name_key(current['name']) != name_key(old['name']):
                continue
            matches = [o for o in parsed['summary_options'] if name_key(o['name']) == name_key(old_summary['name'])]
            used = {e.get('summary_row') for e in parsed['employees']}
            if len(matches) != 1 or matches[0]['row'] in used:
                continue
            current.update(summary_row=matches[0]['row'], hr_month_total=matches[0]['workdays'], hr_leave_days=matches[0]['leave_days'])
            for row in current['rows']:
                if row.get('hr_month_summary'):
                    row.update(hr_month_total=current['hr_month_total'], hr_leave_days=current['hr_leave_days'])
            del unresolved[old['code']]
        if not unresolved:
            break


def prepare_batch(user, filename, content, parsed, team=None, selected_month=None):
    """Shared preview; no AttendanceRecord is written until deliberate confirmation."""
    require_import(user)
    reuse_summary_links(parsed)
    if selected_month and selected_month != parsed["month"]:
        raise ValidationError(f"File thuộc tháng {parsed['month']}, khác tháng đã chọn. Chọn đúng tháng rồi tải lại.")
    if team:
        parsed["team_uuid"], parsed["team_name"] = str(team.pk), team.name
    start, end = month_bounds(parsed["month"])
    baseline = stamp(AttendanceRecord.objects.filter(date__range=(start, end)))
    mappings = {m.source_code: str(m.employee_id) for m in AttendanceEmployeeMapping.objects.filter(
        source_code__in=[e["code"] for e in parsed["employees"]])}
    return AttendanceImport.objects.create(filename=filename[:255], sha256=hashlib.sha256(content).hexdigest(),
        month=date.fromisoformat(parsed["month"] + "-01"), source=parsed, baseline=baseline,
        mappings=mappings, imported_by=user)


@transaction.atomic
def commit_batch(user, batch_uuid, mappings, replace_existing, summary_mappings=None, selected_codes=None):
    require_import(user)
    batch = get_object_or_404(AttendanceImport.objects.select_for_update(), pk=batch_uuid, imported_by=user)
    if batch.committed_at:
        return batch  # retry is idempotent
    if batch.source["errors"]:
        raise ValidationError("File còn lỗi. Hãy sửa file nguồn rồi tải lại.")
    if selected_codes is not None:
        if batch.source.get('format') != 'hr-month-v1':
            raise ValidationError('Nhập từng nhóm chỉ hỗ trợ mẫu Excel tháng HR.')
        selected = set(selected_codes)
        available = {e['code'] for e in batch.source['employees']}
        # Child receipt makes retries safe, including after the parent is reduced.
        receipt_key = hashlib.sha256('|'.join(sorted(selected)).encode()).hexdigest()
        receipt_id = batch.source.get('receipts', {}).get(receipt_key)
        if receipt_id:
            return get_object_or_404(AttendanceImport, pk=receipt_id, imported_by=user)
        if not selected or not selected <= available or len(selected) != len(selected_codes):
            raise ValidationError('Chọn những người đã ghép để nhập.')
        current_codes = {m.source_code: str(m.employee_id) for m in AttendanceEmployeeMapping.objects.all()}
        changed_people = set(AuditEvent.objects.filter(action='people.employee.updated',
            created_at__gt=batch.created_at, changes__has_key='attendance_code').values_list('target_uuid', flat=True))
        if any(str(person) in changed_people and current_codes.get(code) != str(person)
               for code, person in mappings.items() if code in selected):
            raise ImportConflict('Mã chấm công đã thay đổi. Hãy mở lại bản xem trước.')
        apply_summary_mappings(batch, summary_mappings or {})
        if selected != available:
            source = deepcopy(batch.source)
            source.pop('receipts', None)
            source['employees'] = [e for e in source['employees'] if e['code'] in selected]
            source['row_count'] = sum(len(e['rows']) for e in source['employees'])
            child = AttendanceImport.objects.create(filename=batch.filename, sha256=batch.sha256, month=batch.month,
                source=source, baseline=batch.baseline, mappings={}, imported_by=user)
            result = commit_batch(user, child.pk, {k:v for k,v in mappings.items() if k in selected}, replace_existing)
            used_rows = {e.get('summary_row') for e in source['employees']}
            batch.source['employees'] = [e for e in batch.source['employees'] if e['code'] not in selected]
            batch.source['summary_options'] = [o for o in batch.source['summary_options'] if o['row'] not in used_rows]
            batch.source['row_count'] = sum(len(e['rows']) for e in batch.source['employees'])
            batch.source.setdefault('receipts', {})[receipt_key] = str(result.pk)
            batch.mappings = {k:str(v) for k,v in mappings.items() if k in available-selected}
            batch.save(update_fields=['source','mappings','updated_at'])
            return result
    else:
        apply_summary_mappings(batch, summary_mappings or {})
    if batch.source.get('format') == 'hr-month-v1' and any(not e.get('summary_row') for e in batch.source['employees']):
        raise ValidationError('Hãy ghép đủ dòng tổng kết HR để giữ đúng công và số nghỉ.')
    mappings = {k: str(v) for k, v in mappings.items()}
    codes = {e["code"] for e in batch.source["employees"]}
    if set(mappings) != codes or len(set(mappings.values())) != len(codes):
        raise ValidationError("Ghép mỗi mã với một nhân sự khác nhau, không bỏ sót mã.")
    # Lock Employee in stable order: serializes first inserts as well as replacement.
    employees = list(Employee.objects.select_for_update().filter(pk__in=mappings.values()).order_by("pk"))
    if len(employees) != len(codes):
        raise ValidationError("Nhân sự được chọn không tồn tại.")
    if any(e.employment_status not in ('official', 'probation') for e in employees):
        raise ValidationError('Nhân sự đã nghỉ hoặc ngừng làm việc. Hãy kiểm tra lại liên kết.')
    if batch.source.get("team_uuid"):
        team_id = batch.source["team_uuid"]
        # Recheck current membership at commit; preview is not an authorization boundary.
        if not Team.objects.filter(pk=team_id, is_active=True).exists() or any(
            str(e.team_id) != team_id or e.employment_status not in ("official", "probation")
            for e in employees
        ):
            raise ValidationError("Chỉ ghép nhân sự đang làm việc trong Team đã chọn. Hãy xem trước lại.")
    # A verified ERP code identifies the person; it is not a request to replace
    # their one-to-one time-clock code. HR may explicitly confirm a name variant;
    # the chosen employee must still have the same unique MRE code.
    # Revalidate under the Employee locks; preview still requires both code and name.
    exact = exact_employee_matches(batch.source['employees'], employees, {}, require_name=False) if batch.source.get('format') == 'hr-month-v1' else {}
    exact = {code: person for code, person in exact.items() if mappings.get(code) == person}
    saved = AttendanceEmployeeMapping.objects.filter(Q(source_code__in=codes) | Q(employee_id__in=mappings.values()))
    for link in saved:
        if link.source_code not in codes and str(link.employee_id) in exact.values():
            continue
        if mappings.get(link.source_code) != str(link.employee_id):
            raise ImportConflict("Mã đã được ghép với nhân sự khác. Không thể đổi liên kết khi nhập.")
    configured = {m.source_code: str(m.employee_id) for m in saved}
    changed_people = set(AuditEvent.objects.filter(action='people.employee.updated',
        created_at__gt=batch.created_at, changes__has_key='attendance_code').values_list('target_uuid', flat=True))
    if any(person in changed_people and configured.get(code) != person and exact.get(code) != person for code, person in mappings.items()):
        raise ImportConflict('Mã chấm công trong hồ sơ đã thay đổi. Hãy mở lại bản xem trước để đối chiếu.')
    start, end = month_bounds(batch.month.strftime("%Y-%m"))
    records = list(AttendanceRecord.objects.filter(employee_id__in=mappings.values(), date__range=(start, end)))
    current = stamp(records)
    expected = {k: v for k, v in batch.baseline.items() if k.split("/")[0] in mappings.values()}
    if current != expected:
        raise ImportConflict()
    by_key = {(str(r.employee_id), r.date.isoformat()): r for r in records}
    replacements = sum((mappings[e["code"]], row["date"]) in by_key
                       for e in batch.source["employees"] for row in e["rows"])
    if replacements and not replace_existing:
        raise ImportConflict("Có ngày đã nhập. Chọn xác nhận thay thế trước khi lưu.")
    for item in batch.source["employees"]:
        employee_id = mappings[item["code"]]
        if exact.get(item['code']) != employee_id:
            AttendanceEmployeeMapping.objects.get_or_create(source_code=item["code"], defaults={"employee_id": employee_id})
        for row in item["rows"]:
            previous = by_key.get((employee_id, row["date"]))
            if previous:
                if 'hr_summary_override' in previous.data:
                    row = {**row, 'hr_summary_override': previous.data['hr_summary_override']}
                previous.data, previous.batch, previous.version = row, batch, previous.version + 1
                previous.save(update_fields=["data", "batch", "version", "updated_at"])
            else:
                AttendanceRecord.objects.create(employee_id=employee_id, date=row["date"], data=row, batch=batch)
    batch.mappings = mappings
    batch.committed_at = timezone.now()
    batch.replaced_count = replacements
    batch.save(update_fields=["source", "mappings", "committed_at", "replaced_count", "updated_at"])
    AuditEvent.objects.create(actor=user, action="attendance.import.committed", target_type="AttendanceImport",
                              target_uuid=str(batch.pk), changes={"rows": batch.source["row_count"], "replaced": replacements})
    return batch


class ActualAttendanceViewSet(viewsets.ViewSet):
    @extend_schema(parameters=[OpenApiParameter('id', OpenApiTypes.UUID, location=OpenApiParameter.PATH)],
                   request=MonthSummaryEditSerializer, responses=MonthSummaryResultSerializer)
    @action(detail=True, methods=['patch'], url_path='month-summary')
    @transaction.atomic
    def month_summary(self, request, pk=None):
        require_import(request.user)
        serializer = MonthSummaryEditSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data
        start, end = month_bounds(values['month'])
        employee = get_object_or_404(Employee.objects.select_for_update(), pk=pk,
                                    employment_status__in=['official', 'probation'])
        records = list(AttendanceRecord.objects.select_for_update().filter(employee=employee, date__range=(start, end)).order_by('date'))
        if not records:
            raise ValidationError('Nhân sự chưa có công đã nhập trong tháng này.')
        if revision(records) != values['revision']:
            raise ImportConflict('Bảng công đã thay đổi. Đóng phần sửa và mở lại sau khi tải lại dữ liệu.')
        changes = values['changes']
        if not changes or any(v is not None and v > end.day for v in changes.values()):
            raise ValidationError('Nhập chỉ số cần sửa, không vượt số ngày trong tháng.')
        limit = workday_limit(records)
        if changes.get('workdays') is not None and limit is not None and changes['workdays'] > limit:
            raise ValidationError(f'Số công không được vượt công tối đa của tháng: {limit}.')
        source, before, overrides, _ = summary_values(records)
        for key, value in changes.items():
            if value is None:
                overrides.pop(key, None)
            else:
                overrides[key] = str(value) if isinstance(value, Decimal) else value
        anchor = records[0]
        anchor.data = {**anchor.data, 'hr_summary_override': {
            'values': overrides, 'reason': values['reason'], 'actor': str(request.user.pk),
            'actor_name': request.user.employee_profile.display_name, 'at': timezone.now().isoformat(),
        }}
        anchor.version += 1
        anchor.save(update_fields=['data', 'version', 'updated_at'])
        _, after, _, _ = summary_values(records)
        AuditEvent.objects.create(actor=request.user, action='attendance.month_summary.updated',
            target_type='Employee', target_uuid=str(employee.pk), changes={
                'month': values['month'], 'before': before, 'after': after,
                'fields': list(changes), 'reason': values['reason'],
            })
        return Response({'month_summary': after, 'summary_revision': revision(records)})

    @extend_schema(parameters=[OpenApiParameter("month", OpenApiTypes.STR, required=True)], responses=AttendanceResultSerializer)
    def list(self, request):
        actor = get_actor_employee(request.user)
        scope = Q(pk__in=[])
        if request.user.has_perm(COMPANY):
            scope = Q()
        else:
            if request.user.has_perm(OWN):
                scope |= Q(employee=actor)
            if request.user.has_perm(TEAM):
                scope |= Q(employee__team__leaderships__leader=actor, employee__team__is_active=True,
                           employee__employment_status__in=['official', 'probation'])
            if not (request.user.has_perm(OWN) or request.user.has_perm(TEAM)):
                raise PermissionDenied("Bạn không có quyền xem bảng chấm công.")
        month = request.query_params.get("month", "")
        start, end = month_bounds(month)
        # A batch source can contain the whole company/month. Do not repeat that
        # JSON for every day in this read model; only its timestamp is needed.
        records = (AttendanceRecord.objects.filter(scope, date__range=(start, end))
                   .select_related("employee__team", "batch")
                   .defer("batch__source", "batch__baseline", "batch__mappings").distinct())
        from people_domain.attendance_access import can_view_attendance_code
        can_edit = request.user.has_perm(IMPORT) and can_view_attendance_code(request.user)
        grouped, grouped_records = {}, defaultdict(list)
        for record in records:
            e = record.employee
            key = str(e.pk)
            grouped_records[key].append(record)
            if key not in grouped:
                grouped[key] = {"uuid": key, "code": e.employee_code, "name": e.display_name,
                                "team": e.team.name if e.team else "Chưa vào Team", "team_uuid": str(e.team_id) if e.team_id else None, "days": []}
            # Deliberate allow-list: source employee names/codes, importer and other employees never leak.
            grouped[key]["days"].append({**{k: record.data.get(k) for k in (*METRICS, "punches")},
                                         "date": record.date.isoformat(), "imported_at": record.batch.committed_at,
                                         "hr_daily_mark": record.data.get('hr_daily_mark'),
                                         "timing": timing(record.data.get('punches'), record.data.get('workdays'))})
            if record.data.get('hr_month_summary'):
                grouped[key]['hr_month_total'] = record.data.get('hr_month_total')
                grouped[key]['hr_leave_days'] = record.data.get('hr_leave_days')
                grouped[key]['has_hr_month_summary'] = True
        for item in grouped.values():
            source, effective, overrides, edit = summary_values(grouped_records[item['uuid']])
            item['month_summary'] = effective
            limit = workday_limit(grouped_records[item['uuid']])
            item['max_workdays'] = str(limit) if limit is not None else None
            item['summary_overridden_fields'] = list(overrides)
            if can_edit:
                item.update(summary_source=source, summary_revision=revision(grouped_records[item['uuid']]), summary_edit=edit)
            item["totals"] = {key: str(sum((Decimal(d[key]) for d in item["days"] if d[key] is not None), Decimal(0)))
                              if any(d[key] is not None for d in item["days"]) else None for key in METRICS}
            item["incomplete"] = any(d["workdays"] is None or d["hours"] is None for d in item["days"])
            item['days'].sort(key=lambda d: d['date'])
            item['timing_counts'] = {field: sum(Decimal(d['timing'][field] or '0') > 0 for d in item['days']) for field in ('late_minutes', 'early_minutes')}
            item['timing_counts']['missing_punch'] = sum(d['timing']['missing_punch'] for d in item['days'])
        return Response({"month": month, "employees": list(grouped.values()), 'can_edit_summary': can_edit})


class AttendanceImportViewSet(viewsets.ViewSet):
    @extend_schema(parameters=[OpenApiParameter('id', OpenApiTypes.UUID, location=OpenApiParameter.PATH)], request=inline_serializer(name='AttendanceExcludeRowInput', fields={'code': serializers.CharField()}), responses=AttendanceImportResultSerializer)
    @action(detail=True, methods=['post'], url_path='exclude-row')
    @transaction.atomic
    def exclude_row(self, request, pk=None):
        require_import(request.user)
        batch = get_object_or_404(AttendanceImport.objects.select_for_update(), pk=pk,
                                 imported_by=request.user, committed_at__isnull=True)
        code = request.data.get('code')
        if not isinstance(code, str) or not code:
            raise ValidationError('Chọn dòng cần bỏ khỏi đợt nhập.')
        rows = batch.source['employees']
        removed = next((row for row in rows if row['code'] == code), None)
        if removed is None:
            if any(row['code'] == code for row in batch.source.get('excluded_rows', [])):
                return Response(preview_payload(batch))
            raise ValidationError('Dòng này không còn trong bản nháp. Hãy tải lại.')
        batch.source.setdefault('excluded_rows', []).append(removed)
        batch.source['employees'] = [row for row in rows if row['code'] != code]
        batch.source['row_count'] = sum(len(row['rows']) for row in batch.source['employees'])
        batch.mappings.pop(code, None)
        batch.save(update_fields=['source', 'mappings', 'updated_at'])
        AuditEvent.objects.create(actor=request.user, action='attendance.import.row_excluded',
            target_type='AttendanceImport', target_uuid=str(batch.pk), changes={'source_code': code})
        return Response(preview_payload(batch))

    @extend_schema(parameters=[OpenApiParameter("id", OpenApiTypes.UUID, location=OpenApiParameter.PATH)], request=DraftMappingSerializer, responses=AttendanceImportResultSerializer)
    @action(detail=True, methods=['post'])
    def save_mapping(self, request, pk=None):
        require_import(request.user)
        serializer = DraftMappingSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            batch = get_object_or_404(AttendanceImport.objects.select_for_update(), pk=pk, imported_by=request.user, committed_at__isnull=True)
            mappings = {k: str(v) for k, v in serializer.validated_data['mappings'].items()}
            codes = {e['code'] for e in batch.source['employees']}
            eligible = set(str(e.pk) for e in eligible_employees(batch))
            if set(mappings) - codes or set(mappings.values()) - eligible or len(set(mappings.values())) != len(mappings):
                raise ValidationError('Liên kết nhân sự không hợp lệ hoặc bị trùng.')
            saved = AttendanceEmployeeMapping.objects.filter(source_code__in=codes)
            if any(mappings.get(m.source_code) != str(m.employee_id) for m in saved):
                raise ImportConflict('Không được đổi liên kết đã lưu từ lần nhập trước.')
            apply_summary_mappings(batch, serializer.validated_data['summary_mappings'])
            batch.mappings = mappings
            batch.save(update_fields=['source', 'mappings', 'updated_at'])
        return Response(preview_payload(batch))

    @extend_schema(responses=AttendanceImportResultSerializer(many=True))
    @action(detail=False, methods=['get'])
    def pending(self, request):
        require_import(request.user)
        batches = AttendanceImport.objects.filter(imported_by=request.user, committed_at__isnull=True)
        month = request.query_params.get('month')
        if month:
            start, _ = month_bounds(month)
            batches = batches.filter(month=start)
        return Response([preview_payload(b) for b in batches.order_by('-created_at')[:1]])

    @extend_schema(responses=AttendanceTeamOptionSerializer(many=True))
    @action(detail=False, methods=["get"])
    def options(self, request):
        require_import(request.user)
        return Response([{"uuid": str(t.pk), "name": t.name} for t in Team.objects.filter(is_active=True)])

    @extend_schema(responses=AttendanceImportResultSerializer(many=True))
    def list(self, request):
        require_import(request.user)
        batches = AttendanceImport.objects.filter(committed_at__isnull=False).select_related("imported_by")[:100]
        return Response([import_summary(b) for b in batches])

    @extend_schema(request=UploadSerializer, responses={201: AttendanceImportResultSerializer})
    @action(detail=False, methods=["post"], parser_classes=[MultiPartParser, FormParser])
    def preview(self, request):
        require_import(request.user)
        serializer = UploadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        upload = serializer.validated_data["file"]
        if not upload.name.lower().endswith(".xlsx") or upload.size > MAX_BYTES:
            raise ValidationError("Chỉ nhận .xlsx tối đa 10 MB.")
        content = upload.read(MAX_BYTES + 1)
        try:
            parsed = parse_workbook(content)
        except (ParseError, DefusedXmlException, ValueError, TypeError, KeyError) as exc:
            raise ValidationError("File Excel hỏng hoặc cấu trúc không được hỗ trợ.") from exc
        selected_month = serializer.validated_data.get("month")
        reuse_summary_links(parsed)
        if selected_month and selected_month != parsed["month"]:
            raise ValidationError(f"File thuộc tháng {parsed['month']}, khác tháng đã chọn. Chọn đúng tháng rồi tải lại.")
        team_uuid = serializer.validated_data.get("team_uuid")
        if team_uuid:
            selected_team = get_object_or_404(Team, pk=team_uuid, is_active=True)
            parsed["team_uuid"] = str(selected_team.pk)
            parsed["team_name"] = selected_team.name
        start, end = month_bounds(parsed["month"])
        baseline = stamp(AttendanceRecord.objects.filter(date__range=(start, end)))
        mappings = {m.source_code: str(m.employee_id) for m in AttendanceEmployeeMapping.objects.filter(source_code__in=[e["code"] for e in parsed["employees"]])}
        batch = AttendanceImport.objects.create(filename=upload.name[:255], sha256=hashlib.sha256(content).hexdigest(),
                                               month=date.fromisoformat(parsed["month"] + "-01"), source=parsed,
                                               baseline=baseline, mappings=mappings, imported_by=request.user)
        return Response(preview_payload(batch), status=201)

    @extend_schema(parameters=[OpenApiParameter("id", OpenApiTypes.UUID, location=OpenApiParameter.PATH)], request=CommitSerializer, responses=AttendanceImportResultSerializer)
    @action(detail=True, methods=["post"])
    def commit(self, request, pk=None):
        require_import(request.user)
        serializer = CommitSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            batch = commit_batch(request.user, pk, **serializer.validated_data)
        except IntegrityError as exc:
            raise ImportConflict() from exc
        return Response(import_summary(batch))
