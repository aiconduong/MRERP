"""Safety regression: QA fixtures must refuse live/local/demo databases."""
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/mrerp/frontend/e2e/fixtures'))
from scratch_database import require_scratch_database


class QADatabaseGuardTests(unittest.TestCase):
    def test_postgres_requires_exact_qa_name_and_test_environment(self):
        with patch.dict(os.environ, {'MRERP_ENV':'test', 'MRERP_QA_DATABASE':'mrerp_qa_ci'}, clear=True):
            require_scratch_database({'ENGINE':'django.db.backends.postgresql','NAME':'mrerp_qa_ci'}, '/scratch')
            for name in ['mrerp', 'mrerp_demo', 'mrerp_qa_other']:
                with self.assertRaises(SystemExit):
                    require_scratch_database({'ENGINE':'django.db.backends.postgresql','NAME':name}, '/scratch')
        for env in ['local', 'production', '']:
            with patch.dict(os.environ, {'MRERP_ENV':env,'MRERP_QA_DATABASE':'mrerp_qa_ci'}, clear=True):
                with self.assertRaises(SystemExit):
                    require_scratch_database({'ENGINE':'django.db.backends.postgresql','NAME':'mrerp_qa_ci'}, '/scratch')

    def test_renaming_demo_to_allowlist_does_not_bypass_qa_prefix(self):
        with patch.dict(os.environ, {'MRERP_ENV':'test','MRERP_QA_DATABASE':'mrerp_demo'}, clear=True):
            with self.assertRaises(SystemExit):
                require_scratch_database({'ENGINE':'django.db.backends.postgresql','NAME':'mrerp_demo'}, '/scratch')

    def test_sqlite_must_resolve_inside_scratch_directory(self):
        with TemporaryDirectory() as folder:
            scratch = Path(folder) / 'tmp'
            require_scratch_database({'ENGINE':'django.db.backends.sqlite3','NAME':scratch/'qa.sqlite3'}, scratch)
            for name in [Path(folder)/'live.sqlite3', scratch/'..'/'live.sqlite3', ':memory:']:
                with self.assertRaises(SystemExit):
                    require_scratch_database({'ENGINE':'django.db.backends.sqlite3','NAME':name}, scratch)


if __name__ == '__main__':
    unittest.main()
