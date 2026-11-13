import logging
import re


class IdentityLogFilter(logging.Filter):
    def filter(self, record):
        if '/api/v1/auth/oidc/' in record.getMessage():
            record.msg = re.sub(r'(/api/v1/auth/oidc/[^ ?]*)(\?[^ ]*)', r'\1?[redacted]', record.getMessage())
            record.args = ()
        return True
