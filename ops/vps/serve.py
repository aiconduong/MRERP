"""Candidate WSGI startup. Existing production identity guards remain active."""
import os
import sys
import time

sys.path.insert(0, '/app')
module = os.environ.get('DJANGO_SETTINGS_MODULE')
if module not in {'config.settings', 'crm_config.settings'}:
    raise SystemExit('Set an explicit ERP or CRM settings module.')
import django
django.setup()
from django.db import connection, OperationalError, InterfaceError

if connection.vendor == 'postgresql':
    connection.settings_dict.setdefault('OPTIONS', {})['connect_timeout'] = 5
while True:
    try:
        with connection.cursor() as cursor:
            cursor.execute('SELECT 1')
        break
    except (OperationalError, InterfaceError):
        print('Waiting for database readiness.', flush=True)
        time.sleep(3)
    finally:
        connection.close()

application = module.replace('.settings', '.wsgi:application')
workers = int(os.environ.get('GUNICORN_WORKERS', '2'))
if not 1 <= workers <= 16:
    raise SystemExit('GUNICORN_WORKERS must be between 1 and 16.')
os.execvp('gunicorn', ['gunicorn', application, '--bind', '0.0.0.0:8000',
                     '--workers', str(workers), '--threads', '2', '--timeout', '60',
                     '--max-requests', '1000', '--max-requests-jitter', '100',
                     '--error-logfile', '-'])
