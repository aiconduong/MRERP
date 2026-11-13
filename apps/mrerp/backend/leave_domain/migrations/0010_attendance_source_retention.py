from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('leave_domain', '0009_board_calendar_period')]

    operations = [migrations.AddField(
        model_name='teamattendancepublication', name='file_deleted_at',
        field=models.DateTimeField(blank=True, db_index=True, null=True),
    )]
