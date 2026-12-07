# Chạy trong container ERP Django prod: in ra JSON ngữ cảnh CRM của CEO (giao dịch chỉ đọc). Kết quả ghi vào file trên VPS, không in ra màn hình.
import json, sys
from django.db import connection, transaction
from people_domain.models import Employee
from people_domain.crm_bridge import crm_context

with transaction.atomic():
    with connection.cursor() as c:
        c.execute('SET TRANSACTION READ ONLY')
    ceo = Employee.objects.filter(rank='ceo', employment_status__in=['probation', 'official'], identity_user__isnull=False).order_by('employee_code').first()
    ctx = crm_context(ceo.identity_user)
    sys.stdout.write(json.dumps(ctx, default=str))
