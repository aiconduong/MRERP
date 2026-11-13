from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('rewards_domain', '0003_gift_catalog_permission')]
    operations = [
        migrations.CreateModel(name='RankingSyncState', fields=[
            ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
            ('cursor', models.PositiveBigIntegerField(default=0)),
            ('lease_until', models.DateTimeField(null=True)),
            ('error', models.BooleanField(default=False)),
        ]),
        migrations.CreateModel(name='RankingSnapshot', fields=[
            ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
            ('month', models.CharField(max_length=7, unique=True)),
            ('generation', models.PositiveBigIntegerField(default=1)),
            *[(kind + '_generation', models.PositiveBigIntegerField(default=0)) for kind in ['ads', 'test']],
            *[(kind + '_data', models.JSONField(default=dict)) for kind in ['ads', 'test']],
            *[(kind + '_updated_at', models.DateTimeField(null=True)) for kind in ['ads', 'test']],
            *[(kind + '_failed', models.BooleanField(default=False)) for kind in ['ads', 'test']],
            *[(kind + '_attempts', models.PositiveIntegerField(default=0)) for kind in ['ads', 'test']],
            *[(kind + '_retry_at', models.DateTimeField(null=True)) for kind in ['ads', 'test']],
        ]),
    ]
