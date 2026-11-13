"""Rename only identifiable local test records; do not seed or reset accounts."""
import json
import re
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from people_domain.demo_names import DEMO_ACCOUNT_NAMES, PROBATION_DEMO_NAME, SAMPLE_NAMES
from people_domain.models import Employee
from people_domain.services import audit
from recruitment_domain.models import Candidate

LEGACY_NAMES = {
    "CEO01": ("CEO Demo", DEMO_ACCOUNT_NAMES["ceo.demo"]),
    "HRA01": ("HR Demo", DEMO_ACCOUNT_NAMES["hr.demo"]),
    "LDR01": ("Leader Alpha", DEMO_ACCOUNT_NAMES["leader.demo"]),
    "STF01": ("Staff Alpha", DEMO_ACCOUNT_NAMES["staff.demo"]),
    "OTH01": ("Staff Beta", DEMO_ACCOUNT_NAMES["other.demo"]),
    "TRY-ALPHA-01": ("Nhân sự thử việc Alpha", PROBATION_DEMO_NAME),
}


def is_legacy_sample(employee):
    code, name = employee.employee_code, employee.display_name
    return (
        bool(re.fullmatch(r"ACC-\d{13}", code)) and not name
        or bool(re.fullmatch(r"E2E-\d{13}", code)) and name == "Nhân sự E2E"
        or bool(re.fullmatch(r"P3-\d{13}", code)) and name == f"Ứng viên {code[3:]}"
        or bool(re.fullmatch(r"TESTCC\d{3}", code)) and bool(re.fullmatch(r"\[MẪU\] Nhân sự \d{2}", name))
        or code in {"Test01", "te4st"} and not name
    )


class Command(BaseCommand):
    help = "Preview/apply readable Vietnamese names to known local demo/test records only."

    def add_arguments(self, parser):
        parser.add_argument("--apply", action="store_true")
        parser.add_argument("--backup", help="New private JSON file for the exact old/new name mapping.")

    @transaction.atomic
    def handle(self, *args, **options):
        if settings.APP_ENV not in {"development", "test"} or not settings.MOCK_IDENTITY_ENABLED:
            raise CommandError("Demo renaming requires local development/test with Mock Identity.")
        employees = list(Employee.objects.select_for_update().order_by("employee_code"))
        candidates = list(Candidate.objects.select_for_update().filter(anonymized_at__isnull=True).order_by("created_at", "uuid"))
        used = {e.display_name for e in employees} | {c.full_name for c in candidates} | set(DEMO_ACCOUNT_NAMES.values()) | {PROBATION_DEMO_NAME}
        available = iter(name for name in SAMPLE_NAMES if name not in used)
        changes = []
        employee_names = {}
        for employee in employees:
            legacy = LEGACY_NAMES.get(employee.employee_code)
            new_name = legacy[1] if legacy and employee.display_name == legacy[0] else None
            if is_legacy_sample(employee):
                new_name = next(available, None)
                if new_name is None:
                    raise CommandError("Demo name pool exhausted; no data was changed.")
            if new_name:
                changes.append((employee, "display_name", employee.display_name, new_name))
                employee_names[employee.pk] = new_name
        for candidate in candidates:
            if not re.fullmatch(r"Ứng viên \d{13}", candidate.full_name):
                continue
            converted_id = candidate.applications.filter(converted_employee__isnull=False).values_list("converted_employee_id", flat=True).first()
            new_name = employee_names.get(converted_id) or next(available, None)
            if new_name is None:
                raise CommandError("Demo name pool exhausted; no data was changed.")
            changes.append((candidate, "full_name", candidate.full_name, new_name))
        if options["apply"] and changes:
            if not options["backup"]:
                raise CommandError("--backup is required when applying names.")
            backup = Path(options["backup"])
            backup.parent.mkdir(parents=True, exist_ok=True)
            with backup.open("x", encoding="utf-8") as output:
                json.dump([{"model": obj._meta.label, "uuid": str(obj.pk), "field": field, "old": old, "new": new} for obj, field, old, new in changes], output, ensure_ascii=False, indent=2)
            for obj, field, old, new in changes:
                setattr(obj, field, new)
                fields = [field, "updated_at"]
                if isinstance(obj, Employee):
                    obj.version += 1
                    fields.append("version")
                obj.save(update_fields=fields)
                audit(actor=None, action="demo.name.updated", target=obj, changes={field: {"from": old, "to": new}})
        self.stdout.write(json.dumps({"apply": options["apply"], "employee_names": len(employee_names), "candidate_names": len(changes) - len(employee_names)}, ensure_ascii=False))
