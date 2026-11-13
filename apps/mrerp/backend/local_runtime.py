"""Local Docker startup/readiness; never runs migrations or changes data."""
import json
import os
import sys
import time
from urllib.request import urlopen


def database_ready():
    from django.db import connection, OperationalError, InterfaceError

    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            return cursor.fetchone() == (1,)
    except (OperationalError, InterfaceError):
        return False
    finally:
        connection.close()


def wait_for_database(probe=database_ready, sleep=time.sleep):
    while not probe():
        print("[MRERP] Waiting for database readiness...", flush=True)
        sleep(3)


def session_ready(url="http://127.0.0.1:8000/api/v1/auth/session/"):
    try:
        with urlopen(url, timeout=5) as response:
            payload = json.load(response)
            return response.status == 200 and isinstance(payload.get("authenticated"), bool)
    except (OSError, ValueError, AttributeError):
        return False


def main():
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    import django
    django.setup()
    from django.db import connection
    if connection.vendor == "postgresql":
        connection.settings_dict.setdefault("OPTIONS", {})["connect_timeout"] = 5
    if sys.argv[1:] == ["check"]:
        return 0 if database_ready() and session_ready() else 1
    wait_for_database()
    print("[MRERP] Database ready; starting API.", flush=True)
    # No autoreloader parent left alive if the web server fails during startup.
    # Docker's restart policy then restarts this DB-gated entry point.
    os.execvp(sys.executable, [sys.executable, "manage.py", "runserver", "0.0.0.0:8000", "--noreload"])


if __name__ == "__main__":
    sys.exit(main())
