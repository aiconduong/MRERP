from django.db import migrations, models
from crm_domain.combo_price_v1 import extract


def backfill(apps, schema_editor):
    Source = apps.get_model('crm_domain', 'CompanyOrderSource')
    Audit = apps.get_model('crm_domain', 'Audit')
    for s in Source.objects.filter(state__in=['accepted', 'pending']).select_related('batch').iterator():
        if s.pricing:
            continue
        price = extract(s.row.get('package'))
        s.pricing = price
        s.version += 1
        s.save(update_fields=['pricing', 'version'])
        Audit.objects.create(actor_uuid=s.batch.actor_uuid, action='company_order.price_backfill',
            kind='company_orders', object_uuid=s.pk, before={}, after=price,
            reason='Migration 0018: nhận diện tiền hàng nguyên tệ từ gói mua, không cộng phí ship.')


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0017_company_order_unknown_delivery')]
    operations = [migrations.AddField(model_name='companyordersource', name='pricing', field=models.JSONField(default=dict)),
                  migrations.RunPython(backfill, migrations.RunPython.noop)]
