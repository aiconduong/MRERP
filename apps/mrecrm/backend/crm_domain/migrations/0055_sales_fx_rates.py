from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('crm_domain', '0054_webcake_workspace_sweep'),
    ]

    operations = [
        migrations.AddField(
            model_name='salesexchangerate',
            name='rates',
            field=models.JSONField(blank=True, db_default={}, default=dict),
        ),
    ]
