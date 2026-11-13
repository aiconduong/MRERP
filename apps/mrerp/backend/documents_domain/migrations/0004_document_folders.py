import uuid
import django.db.models.deletion
import django.db.models.functions.text
from django.db import migrations, models
from django.conf import settings
import documents_domain.models


def assign_initial_folder(apps, schema_editor):
    Folder = apps.get_model('documents_domain', 'DocumentFolder')
    Document = apps.get_model('documents_domain', 'Document')
    folder, _ = Folder.objects.using(schema_editor.connection.alias).get_or_create(
        pk=uuid.UUID('46072b6e-e720-45c6-b013-99ba27c1695a'), defaults={'name': 'JD tuyển dụng'})
    Document.objects.using(schema_editor.connection.alias).filter(folder__isnull=True).update(folder=folder)


class Migration(migrations.Migration):
    dependencies = [('documents_domain', '0003_document_external_url')]
    operations = [
        migrations.AlterField(model_name="documentversion",name="uploaded_by",field=models.ForeignKey(null=True,on_delete=django.db.models.deletion.PROTECT,to=settings.AUTH_USER_MODEL)),
        migrations.AddField(model_name="documentversion",name="uploaded_by_name_snapshot",field=models.CharField(max_length=255,blank=True,db_default="")),
        migrations.CreateModel(name='DocumentFolder', fields=[
            ('created_at', models.DateTimeField(auto_now_add=True)),
            ('updated_at', models.DateTimeField(auto_now=True)),
            ('uuid', models.UUIDField(primary_key=True,default=uuid.uuid4,editable=False,serialize=False)),
            ('name', models.CharField(max_length=120)),
            ('version', models.PositiveIntegerField(default=1)),
        ], options={'ordering':['created_at','uuid'], 'constraints':[
            models.UniqueConstraint(django.db.models.functions.text.Lower('name'),name='unique_document_folder_name')]}),
        migrations.AddField(model_name='document',name='folder',field=models.ForeignKey(null=True,on_delete=django.db.models.deletion.PROTECT,related_name='documents',to='documents_domain.documentfolder')),
        migrations.RunPython(assign_initial_folder,migrations.RunPython.noop),
        migrations.AlterField(model_name='document',name='folder',field=models.ForeignKey(db_default=uuid.UUID("46072b6e-e720-45c6-b013-99ba27c1695a"),default=documents_domain.models.default_document_folder,on_delete=django.db.models.deletion.PROTECT,related_name='documents',to='documents_domain.documentfolder')),
    ]
