"""Fail closed before fixtures can mutate an application database."""
import os
from pathlib import Path
import re


def require_scratch_database(database, scratch_root):
    engine, name = database['ENGINE'], str(database['NAME'])
    if engine == 'django.db.backends.sqlite3' and Path(name).resolve().is_relative_to(Path(scratch_root).resolve()):
        return
    expected = os.environ.get('MRERP_QA_DATABASE', '')
    if (engine == 'django.db.backends.postgresql'
            and os.environ.get('MRERP_ENV') == 'test'
            and re.fullmatch(r'mrerp_qa_[a-z0-9_]+', expected)
            and name == expected):
        return
    raise SystemExit('Fixture requires scratch SQLite under tmp/ or explicitly named mrerp_qa_ PostgreSQL in test mode.')
