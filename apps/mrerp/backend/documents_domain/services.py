from datetime import timedelta

from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError

from config.file_storage import delete_stored_file
from people_domain.models import Employee, Team, TeamLeadership
from people_domain.services import audit

from .access import can_manage_document
from .capabilities import MANAGE_ALL_DOCUMENTS
from .models import Document, DocumentFolder
from people_domain.access import get_actor_employee


def _validate_audience(*, actor_user, scope, teams, employees):
    actor = actor_user.employee_profile
    manage_all = actor_user.has_perm(MANAGE_ALL_DOCUMENTS)
    if scope in {Document.Scope.COMPANY, Document.Scope.HR_CONFIDENTIAL}:
        if not manage_all:
            raise PermissionDenied("Chỉ HR/CEO được phát hành tài liệu phạm vi này.")
        if teams or employees:
            raise ValidationError({"audience": "Phạm vi company/HR confidential không kết hợp audience khác."})
        return
    if scope == Document.Scope.TEAMS:
        if not teams:
            raise ValidationError({"team_uuids": "Chọn ít nhất một Team."})
        if not manage_all:
            led = set(TeamLeadership.objects.filter(leader=actor).values_list("team_id", flat=True))
            if any(team.pk not in led for team in teams):
                raise PermissionDenied("Leader chỉ được phát hành cho Team mình lãnh đạo.")
        if employees:
            raise ValidationError({"employee_uuids": "Audience Team không kết hợp Employee."})
        return
    if scope == Document.Scope.EMPLOYEES:
        if not employees:
            raise ValidationError({"employee_uuids": "Chọn ít nhất một nhân sự."})
        if not manage_all:
            led = set(TeamLeadership.objects.filter(leader=actor).values_list("team_id", flat=True))
            if any(employee.team_id not in led for employee in employees):
                raise PermissionDenied("Leader chỉ được phát hành cho nhân sự trong Team mình lãnh đạo.")
        if teams:
            raise ValidationError({"team_uuids": "Audience Employee không kết hợp Team."})
        return
    raise ValidationError({"scope": "Phạm vi tài liệu không hợp lệ."})


def create_document(*, actor_user, title, description, category, scope, teams, employees, uploaded_files, note="", external_url="", folder=None):
    if uploaded_files or not external_url:
        raise ValidationError({"external_url": "Tài liệu chỉ lưu liên kết HTTPS, không nhận file."})
    from .serializers import DocumentCreateSerializer
    DocumentCreateSerializer().fields['external_url'].run_validation(external_url)
    DocumentCreateSerializer().validate_external_url(external_url)
    _validate_audience(actor_user=actor_user, scope=scope, teams=teams, employees=employees)
    with transaction.atomic():
        document = Document.objects.create(
            title=title,
            description=description,
            external_url=external_url,
            category=category,
            owner=actor_user.employee_profile,
            scope=scope,
            **({"folder": folder} if folder is not None else {}),
        )
        document.audience_teams.set(teams)
        document.audience_employees.set(employees)
        audit(
            actor=actor_user,
            action="documents.document.created",
            target=document,
            changes={"scope": scope, "version": None, "file_count": 0},
        )
        return document


class FolderConflict(APIException):
    status_code = 409
    default_detail = "Thư mục đã thay đổi. Tải lại trước khi đổi tên."
    default_code = "folder_conflict"


def save_folder(*, actor_user, name, folder=None, expected_version=None):
    get_actor_employee(actor_user)
    if not actor_user.has_perm(MANAGE_ALL_DOCUMENTS):
        raise PermissionDenied("Bạn không có quyền quản lý thư mục.")
    name = name.strip()
    if not name or len(name) > 120:
        raise ValidationError({"name": "Tên thư mục cần từ 1 đến 120 ký tự."})
    try:
        with transaction.atomic():
            if folder is None:
                folder = DocumentFolder.objects.create(name=name)
                audit(actor=actor_user, action="documents.folder.created", target=folder, changes={"name": name})
            else:
                folder = DocumentFolder.objects.select_for_update().get(pk=folder.pk)
                if expected_version != folder.version:
                    raise FolderConflict()
                old_name = folder.name
                folder.name = name
                folder.version += 1
                folder.save(update_fields=["name", "version", "updated_at"])
                audit(actor=actor_user, action="documents.folder.renamed", target=folder, changes={"before": old_name, "after": name})
            return folder
    except IntegrityError as exc:
        raise ValidationError({"name": "Tên thư mục đã tồn tại."}) from exc


def add_document_version(*, actor_user, document, uploaded_files, note=""):
    raise ValidationError({"document": "Tài liệu chỉ lưu liên kết, không nhận phiên bản file."})


def archive_document(*, actor_user, document):
    if not can_manage_document(actor_user, document):
        raise PermissionDenied("Bạn không có quyền lưu trữ tài liệu này.")
    if document.archived_at:
        return document
    document.archived_at = timezone.now()
    document.archived_by = actor_user
    document.save(update_fields=["archived_at", "archived_by", "updated_at"])
    audit(actor=actor_user, action="documents.document.archived", target=document, changes={"retention_days": 30})
    return document


def restore_document(*, actor_user, document):
    if not can_manage_document(actor_user, document):
        raise PermissionDenied("Bạn không có quyền khôi phục tài liệu này.")
    if not document.archived_at:
        return document
    document.archived_at = None
    document.archived_by = None
    document.save(update_fields=["archived_at", "archived_by", "updated_at"])
    audit(actor=actor_user, action="documents.document.restored", target=document)
    return document


def purge_expired_documents():
    cutoff = timezone.now() - timedelta(days=30)
    documents = list(Document.objects.filter(archived_at__lt=cutoff).prefetch_related("versions__files"))
    for document in documents:
        for version in document.versions.all():
            for file in version.files.all():
                delete_stored_file(file.storage_key)
        document.delete()
    return len(documents)
