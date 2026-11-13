from django.db import migrations, models
import django.db.models.deletion


def bootstrap_ceo(apps, schema_editor):
    Employee = apps.get_model("people_domain", "Employee")
    Grant = apps.get_model("people_domain", "CRMAccessGrant")
    for e in Employee.objects.filter(rank="ceo", identity_user__is_active=True, employment_status__in=["official", "probation"]):
        Grant.objects.get_or_create(employee=e, defaults={"role": "ceo"})


class Migration(migrations.Migration):
    dependencies = [("people_domain", "0006_add_assetcontrol_product_entitlement")]
    operations = [
        migrations.CreateModel(name="CRMAccessGrant", fields=[
            ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
            ("created_at", models.DateTimeField(auto_now_add=True)),
            ("updated_at", models.DateTimeField(auto_now=True)),
            ("role", models.CharField(blank=True, choices=[("", "Không cấp"), ("ceo", "CEO"), ("leader", "Leader"), ("accountant", "Kế toán"), ("ads", "Ads")], max_length=16)),
            ("version", models.PositiveIntegerField(default=1)),
            ("employee", models.OneToOneField(on_delete=django.db.models.deletion.PROTECT, related_name="crm_access", to="people_domain.employee")),
        ]),
        migrations.RunPython(bootstrap_ceo, migrations.RunPython.noop),
    ]
