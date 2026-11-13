from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0032_webcake_report_cutover_guard')]
    operations = [migrations.AddField(model_name='webcakewebhookinbox', name='normalized', field=models.JSONField(default=dict)),
        migrations.CreateModel(name='WebcakeDeliveryEvidence',fields=[
            ('id',models.BigAutoField(auto_created=True,primary_key=True,serialize=False,verbose_name='ID')),
            ('payload_hash',models.CharField(max_length=64)),('payload',models.JSONField(default=dict)),
            ('received_at',models.DateTimeField(auto_now_add=True)),
            ('receipt',models.ForeignKey(to='crm_domain.webcakewebhookinbox',related_name='deliveries',on_delete=django.db.models.deletion.PROTECT)),
        ],options={'constraints':[models.UniqueConstraint(fields=('receipt','payload_hash'),name='webcake_delivery_evidence_unique')]})]
