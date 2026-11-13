import uuid
from django.db import migrations, models

class Migration(migrations.Migration):
    dependencies = [('crm_domain','0037_webcake_team_inbox')]
    operations = [migrations.CreateModel(name='WebcakeHistoryRun', fields=[
        ('uuid',models.UUIDField(primary_key=True,default=uuid.uuid4,editable=False,serialize=False)),
        ('team_uuid',models.UUIDField(db_index=True)),('actor_uuid',models.UUIDField()),
        ('organization_id',models.CharField(max_length=100)),('date_from',models.DateField()),
        ('until',models.DateTimeField()),('state',models.CharField(max_length=24,default='queued',db_index=True)),
        ('error_code',models.CharField(max_length=80,blank=True)),('credential_revision',models.CharField(max_length=64)),
        ('next_page',models.PositiveIntegerField(default=1)),('expected',models.PositiveIntegerField(null=True)),
        ('rows',models.JSONField(default=list)),('results',models.JSONField(default=list)),
        ('import_cursor',models.PositiveIntegerField(default=0)),('created_at',models.DateTimeField(auto_now_add=True)),
        ('updated_at',models.DateTimeField(auto_now=True)),
    ])]
