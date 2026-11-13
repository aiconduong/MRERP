"""Synthetic fixture for hr-demo-upgrade.spec.ts, only in an explicitly isolated QA DB.

Run after migrate and seed_demo on a fresh database under the repository tmp/.
Never run against the Docker/pilot database.
"""
from pathlib import Path

import django

django.setup()
from django.conf import settings
from people_domain.models import Employee
from performance_domain.models import PerformanceReview, PerformanceKPI
from recruitment_domain.models import HiringRequest, JobOpening, Candidate, Application

scratch_root = Path(__file__).resolve().parents[5] / "tmp"
from scratch_database import require_scratch_database
require_scratch_database(settings.DATABASES['default'], scratch_root)
if PerformanceReview.objects.filter(month="2026-10-01").exists():
    raise SystemExit("Use a fresh scratch database before running the HR demo E2E suite.")

staff = Employee.objects.get(employee_code="STF01")
leader = Employee.objects.get(employee_code="LDR01")
review, _ = PerformanceReview.objects.get_or_create(employee=staff, month="2026-09-01", defaults={"team": staff.team, "leader": leader, "leader_comment": "Nhận xét tháng cũ"})
PerformanceKPI.objects.get_or_create(review=review, position=0, defaults={"title": "Hiệu quả chiến dịch", "description": "Theo mục tiêu Leader giao", "weight": 100, "completion": 80, "comment": "Nhận xét cũ"})
if not Application.objects.filter(candidate__email="candidate@example.test").exists():
    hiring = HiringRequest.objects.create(team=staff.team, requester=leader, title="Ads Demo 06/10", description="Quản lý chiến dịch quảng cáo.", location="Hà Nội", employment_type="Toàn thời gian", requirements="Có kinh nghiệm Ads.", benefits="Trao đổi khi phỏng vấn.", deadline="2030-12-31", justification="Nội bộ")
    opening = JobOpening.objects.create(team=staff.team, hiring_request=hiring, title=hiring.title)
    Application.objects.create(opening=opening, candidate=Candidate.objects.create(full_name="Trần Minh Khôi", email="candidate@example.test", phone="0900000000"))
# Hiring positions must be chosen from a company JD in Documents (ADR-0042/0050).
from documents_domain.models import Document
JD_URL = "https://example.test/jd/nhan-vien-ads-qa"
Document.objects.get_or_create(title="Nhân viên Ads QA", category="JD MRECOM", scope="company", defaults={
    "owner": leader, "external_url": JD_URL, "description": "JD giả cho E2E."})
# Submitting needs a static JD (static_jd_ready). Write a synthetic catalog only
# under tmp/, at the MRERP_STATIC_JD_ROOT the QA backend was started with.
import hashlib, json, os
static_root = Path(os.environ.get("MRERP_STATIC_JD_ROOT", "")).resolve()
if os.environ.get("MRERP_STATIC_JD_ROOT") and static_root.is_relative_to(scratch_root.resolve()):
    folder = static_root / "nhan-vien-ads-qa"
    folder.mkdir(parents=True, exist_ok=True)
    files = {}
    for name in ("index.html", "jd.css", "apply.js", "cover.webp", "logo.webp"):
        body = f"Synthetic E2E {name}".encode()
        (folder / name).write_bytes(body)
        files[name] = hashlib.sha256(body).hexdigest()
    (static_root / "registry.json").write_text(json.dumps({"version": 2, "openings": [], "templates": [
        {"key": "nhan-vien-ads-qa", "title": "Nhân viên Ads QA", "source_url": JD_URL,
         "content": "JD giả cho E2E.", "files": files}]}), encoding="utf-8")
# The debug role switcher only lists preset local names or this group; add the
# synthetic seed_demo accounts so specs can switch between them.
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from mock_identity.views import DEBUG_PERSONA_GROUP
personas, _ = Group.objects.get_or_create(name=DEBUG_PERSONA_GROUP)
for user in get_user_model().objects.filter(username__in=["ceo.demo", "hr.demo", "leader.demo", "staff.demo", "other.demo"]):
    user.groups.add(personas)
print("Synthetic HR E2E fixture ready in isolated QA database.")
