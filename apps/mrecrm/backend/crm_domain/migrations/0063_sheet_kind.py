"""User 02/12/2026: several Sheets per Team, each "Đơn hàng" (orders, ADR-0119) or "Chi phí" (compared only)."""
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0062_report_tab')]
    operations = [
        migrations.AddField(model_name='webcakesheetsource', name='kind',
                            field=models.CharField(choices=[('orders', 'Đơn hàng'), ('costs', 'Chi phí')], default='orders', max_length=16)),
    ]
