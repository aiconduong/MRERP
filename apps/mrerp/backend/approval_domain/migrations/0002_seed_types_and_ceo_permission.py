"""ADR-0093: starter resource types (CEO/Admin edit them later) and the settings permission for People CEO."""
from django.db import migrations

TYPES = [("gmail", "Gmail"), ("via", "Via"), ("page", "Page"), ("bm", "BM"), ("tkqc", "TK quảng cáo"),
         ("chatgpt", "ChatGPT"), ("capcut", "CapCut"), ("proxy", "Proxy")]


def forward(apps, schema_editor):
    ResourceType = apps.get_model("approval_domain", "ResourceType")
    for index, (code, name) in enumerate(TYPES):
        ResourceType.objects.get_or_create(code=code, defaults={"name": name, "sort": (index + 1) * 10})
    ct, _ = apps.get_model("contenttypes", "ContentType").objects.get_or_create(app_label="approval_domain", model="officialrequest")
    permission, _ = apps.get_model("auth", "Permission").objects.get_or_create(
        content_type=ct, codename="manage_approval_settings", defaults={"name": "Can manage approval positions and resource types"})
    for group in apps.get_model("auth", "Group").objects.filter(name="People CEO"):
        group.permissions.add(permission)


def backward(apps, schema_editor):
    apps.get_model("approval_domain", "ResourceType").objects.filter(code__in=[c for c, _ in TYPES], requests__isnull=True).delete()


class Migration(migrations.Migration):
    dependencies = [("approval_domain", "0001_initial"), ("auth", "0012_alter_user_first_name_max_length"), ("contenttypes", "0002_remove_content_type_name")]
    operations = [migrations.RunPython(forward, backward)]
