"""Consistent committed report reads without waiting for a source publisher."""
from contextlib import contextmanager
from django.db import connection, transaction
from .request_memo import request_memo


@contextmanager
def report_snapshot():
    # Nested report calls share the outer snapshot. Policy preview/publication
    # calls already hold the writer lock and must retain their writable transaction.
    # The request memo lives exactly as long as the outermost report read.
    if connection.in_atomic_block:
        with request_memo():
            yield
        return
    with transaction.atomic(), request_memo():
        if connection.vendor == 'postgresql':
            with connection.cursor() as cursor:
                cursor.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
        yield
