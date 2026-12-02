"""ADR (dev copy, chưa đánh số): fake accounts and settings for the dev copy only. Never run against production.

Run inside dev-backend:
  docker compose -p mrerp-dev ... exec -T dev-backend python manage.py shell < seed_dev.py
Password comes from DEV_SEED_PASSWORD in the container environment (set it with `exec -e`).
"""
import os

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission

from approval_domain.models import ApprovalPosition, PurchaseCategory
from people_domain.management.commands.seed_demo import CEO_GROUP, GROUP_PERMISSIONS, HR_GROUP, LEADER_GROUP, STAFF_GROUP
from people_domain.models import Employee, Team, TeamLeadership

allowed = {h.strip() for h in settings.ALLOWED_HOSTS}
if not any(h.startswith("dev.") or "sslip.io" in h for h in allowed):
    raise SystemExit("Refusing: this does not look like the dev copy (ALLOWED_HOSTS has no dev domain).")
password = os.environ.get("DEV_SEED_PASSWORD", "")
if len(password) < 8:
    raise SystemExit("Set DEV_SEED_PASSWORD (8+ characters).")

APPS = ["people_domain", "leave_domain", "feed_domain", "task_domain", "performance_domain", "preferences_domain",
        "recruitment_domain", "documents_domain", "rewards_domain", "approval_domain"]
groups = {}
for name, codenames in GROUP_PERMISSIONS.items():
    group, _ = Group.objects.get_or_create(name=name)
    group.permissions.set(Permission.objects.filter(codename__in=codenames, content_type__app_label__in=APPS))
    groups[name] = group

edu, _ = Team.objects.update_or_create(code="DEVEDU", defaults={"name": "EDU (dev)", "department": None})
sales, _ = Team.objects.update_or_create(code="DEVSALE", defaults={"name": "Sale (dev)", "department": None})

U = get_user_model()
PEOPLE = [
    # username, code, name, rank, group, team, job title, superuser
    ("dev.admin", "DEV00", "Admin (dev)", Employee.Rank.STAFF, STAFF_GROUP, None, "", True),
    ("dev.ceo", "DEV01", "CEO (dev)", Employee.Rank.CEO, CEO_GROUP, None, "", False),
    ("dev.hr", "DEV02", "HR (dev)", Employee.Rank.STAFF, HR_GROUP, None, "", False),
    ("dev.leader", "DEV03", "Leader EDU (dev)", Employee.Rank.LEADER, LEADER_GROUP, edu, "", False),
    ("dev.staff", "DEV04", "Nhân sự EDU (dev)", Employee.Rank.STAFF, STAFF_GROUP, edu, "", False),
    ("dev.staff2", "DEV05", "Nhân sự Sale (dev)", Employee.Rank.STAFF, STAFF_GROUP, sales, "", False),
    ("dev.thuquy", "DEV06", "Thủ quỹ (dev)", Employee.Rank.STAFF, STAFF_GROUP, None, "", False),
    ("dev.kttt", "DEV07", "KT thanh toán (dev)", Employee.Rank.STAFF, STAFF_GROUP, None, "Kế toán", False),
    ("dev.ktth", "DEV08", "KT tổng hợp (dev)", Employee.Rank.STAFF, STAFF_GROUP, None, "Kế toán", False),
    ("dev.ktt", "DEV09", "Kế toán trưởng (dev)", Employee.Rank.STAFF, STAFF_GROUP, None, "Kế toán", False),
    ("dev.muahang", "DEV10", "Mua hàng (dev)", Employee.Rank.STAFF, STAFF_GROUP, None, "", False),
    ("dev.tpmua", "DEV11", "Trưởng bộ phận mua (dev)", Employee.Rank.STAFF, STAFF_GROUP, None, "", False),
]
emp = {}
for username, code, name, rank, group, team, job, superuser in PEOPLE:
    user, _ = U.objects.get_or_create(username=username)
    user.set_password(password)
    user.is_active = True
    user.is_superuser = superuser
    user.is_staff = superuser
    user.save()
    user.groups.set([groups[group]])
    emp[username], _ = Employee.objects.update_or_create(identity_user=user, defaults={
        "employee_code": code, "display_name": name, "rank": rank, "department": None, "team": team,
        "employment_status": Employee.EmploymentStatus.OFFICIAL, "job_title": job})

TeamLeadership.objects.get_or_create(team=edu, leader=emp["dev.leader"])
ApprovalPosition.objects.all().delete()
for username, position in [("dev.thuquy", "treasurer"), ("dev.kttt", "payment_accountant"), ("dev.ktth", "general_accountant"),
                           ("dev.ktt", "chief_accountant"), ("dev.tpmua", "purchase_head")]:
    ApprovalPosition.objects.create(position=position, employee=emp[username])
for sort, name in enumerate(["Vật tư, thiết bị", "Đồ ăn uống", "Tài nguyên"]):
    PurchaseCategory.objects.update_or_create(name=name, defaults={"buyer": emp["dev.muahang"], "sort": (sort + 1) * 10})
print("dev seed ready:", ", ".join(p[0] for p in PEOPLE))
