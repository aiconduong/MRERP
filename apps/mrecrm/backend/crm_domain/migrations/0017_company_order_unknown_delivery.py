from django.db import migrations
from django.utils import timezone


def correct_default(apps, schema_editor):
    Order = apps.get_model('crm_domain', 'Order')
    Audit = apps.get_model('crm_domain', 'Audit')
    # Only untouched orders whose provenance proves the company-file default.
    for order in Order.objects.filter(source='Webcake file', version=1,
            delivery='Chưa giao', company_source__state='accepted').iterator():
        history = Audit.objects.filter(kind='orders', object_uuid=order.pk)
        creation = history.filter(action='company_order.create').first()
        if not creation or history.exclude(action='company_order.create').exists():
            continue
        order.delivery = 'Chưa có dữ liệu giao hàng'
        order.version += 1
        order.updated_at = timezone.now()
        order.save(update_fields=['delivery', 'version', 'updated_at'])
        Audit.objects.create(actor_uuid=creation.actor_uuid,
            action='company_order.correct_default', kind='orders', object_uuid=order.pk,
            before={'delivery': 'Chưa giao', 'version': 1},
            after={'delivery': order.delivery, 'version': order.version},
            reason='Migration 0017: file nguồn không cung cấp trạng thái giao hàng; sửa mặc định khi nhập.')


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0016_company_order_intake')]
    operations = [migrations.RunPython(correct_default, migrations.RunPython.noop)]
