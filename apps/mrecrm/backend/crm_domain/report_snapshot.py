"""Consistent committed report reads without waiting for a source publisher."""
from contextlib import contextmanager
from django.db import connection, transaction


@contextmanager
def report_snapshot():
    # Nested report calls share the outer snapshot. Policy preview/publication
    # calls already hold the writer lock and must retain their writable transaction.
    if connection.in_atomic_block:
        yield
        return
    with transaction.atomic():
        if connection.vendor == 'postgresql':
            with connection.cursor() as cursor:
                cursor.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
        yield
