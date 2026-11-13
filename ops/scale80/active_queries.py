"""Read-only local QA database activity sample; omit values and identities."""
from django.conf import settings
from django.db import connection
assert settings.DATABASES['default']['NAME']=='qa_crm'
with connection.cursor() as cursor:
 cursor.execute("select wait_event_type,wait_event,extract(epoch from now()-query_start),left(query,240) from pg_stat_activity where state='active' and pid<>pg_backend_pid()")
 print(cursor.fetchall())
