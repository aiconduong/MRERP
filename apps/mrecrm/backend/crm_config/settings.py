import os
from pathlib import Path
from urllib.parse import urlsplit
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent
APP_ENV = os.getenv("CRM_ENV", "development")
if APP_ENV not in {"development", "test", "production"}:
    raise ImproperlyConfigured("CRM local identity bridge is forbidden outside development/test.")
DEBUG = False
MRERP_SESSION_COOKIE_NAME = os.getenv('MRERP_SESSION_COOKIE_NAME', 'sessionid')
MRERP_CSRF_COOKIE_NAME = os.getenv('MRERP_CSRF_COOKIE_NAME', 'csrftoken')
SECRET_KEY = os.environ.get("CRM_SECRET_KEY", "local-only-crm-development")
CRM_BRIDGE_SIGNING_CONFIG = os.getenv('CRM_BRIDGE_SIGNING_CONFIG', '/run/crm-session/config.json')
if APP_ENV == 'production':
    if SECRET_KEY == 'local-only-crm-development' or len(SECRET_KEY) < 50:
        raise ImproperlyConfigured('Set a private CRM_SECRET_KEY of at least 50 characters.')
    if not Path(CRM_BRIDGE_SIGNING_CONFIG).is_file():
        raise ImproperlyConfigured('Production requires CRM session bridge signing config.')
    try:
        import json
        from cryptography.hazmat.primitives.serialization import load_pem_private_key
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
        signing_config = json.loads(Path(CRM_BRIDGE_SIGNING_CONFIG).read_text())
        if not isinstance(signing_config['key_id'], str) or not signing_config['key_id']:
            raise ValueError()
        if not isinstance(load_pem_private_key(Path(signing_config['private_key_path']).read_bytes(), password=None), Ed25519PrivateKey):
            raise ValueError()
    except Exception:
        raise ImproperlyConfigured('Invalid CRM session bridge signing key configuration.') from None
ALLOWED_HOSTS = os.getenv("CRM_ALLOWED_HOSTS", "localhost,127.0.0.1,crm-backend,testserver").split(",")
MRERP_CONTEXT_URL = os.getenv("MRERP_CONTEXT_URL", "http://127.0.0.1:8000/api/v1/integrations/crm/context/")
parsed = urlsplit(MRERP_CONTEXT_URL)
if parsed.scheme not in {"http", "https"} or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path != "/api/v1/integrations/crm/context/":
    raise ImproperlyConfigured("Set a fixed MRERP context URL without credentials or query.")
INSTALLED_APPS = ["django.contrib.contenttypes", "rest_framework", "drf_spectacular", "crm_domain"]
MIDDLEWARE = ["django.middleware.security.SecurityMiddleware", "django.middleware.common.CommonMiddleware",
              "crm_domain.ads_units.TeamUnitMiddleware"]  # ADR-0092
ROOT_URLCONF = "crm_config.urls"
WSGI_APPLICATION = "crm_config.wsgi.application"
if os.getenv("CRM_DB_ENGINE", "postgres") == "sqlite":
    DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": os.getenv("CRM_SQLITE_PATH", BASE_DIR / "crm.sqlite3")}}
else:
    DATABASES = {"default": {"ENGINE": "django.db.backends.postgresql", "NAME": os.getenv("CRM_DB_NAME", "mrecrm"), "USER": os.getenv("CRM_DB_USER", "mrecrm"), "PASSWORD": os.getenv("CRM_DB_PASSWORD", ""), "HOST": os.getenv("CRM_DB_HOST", "127.0.0.1"), "PORT": os.getenv("CRM_DB_PORT", "5432")}}
TIME_ZONE = "Asia/Ho_Chi_Minh"
USE_TZ = True
FACEBOOK_READER_CA = "/run/reader-client/ca.crt"
FACEBOOK_READER_CERT = "/run/reader-client/client.crt"
FACEBOOK_READER_KEY = "/run/reader-client/client.key"
FACEBOOK_CONFIG_DESIGNATION = "/run/facebook-configurator.json"
FACEBOOK_API_VERSION = os.getenv("FACEBOOK_API_VERSION", "v26.0")
LANGUAGE_CODE = "vi"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
MEDIA_ROOT = Path(os.getenv("CRM_MEDIA_ROOT", BASE_DIR / "media"))
DATA_UPLOAD_MAX_MEMORY_SIZE = 11 * 1024 * 1024
REST_FRAMEWORK = {
    "EXCEPTION_HANDLER": "crm_domain.exceptions.crm_exception_handler",
    "DEFAULT_AUTHENTICATION_CLASSES": ["crm_domain.identity.MRERPSessionBridge"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated", "crm_domain.history_access.CRMHistoryPermission"],
    "UNAUTHENTICATED_USER": None,
    "DEFAULT_SCHEMA_CLASS": "crm_domain.schema.CRMSchema",
    "DEFAULT_RENDERER_CLASSES": ["crm_domain.renderers.CRMJSONRenderer"],
}
SPECTACULAR_SETTINGS = {"TITLE": "MRECRM local", "VERSION": "1.0.0", "SERVE_INCLUDE_SCHEMA": False}
CELERY_BROKER_URL = os.getenv("CRM_REDIS_URL", "redis://127.0.0.1:6380/0")
CRM_REPORT_CACHE_ENABLED = os.getenv('CRM_REPORT_CACHE_ENABLED', 'false').lower() == 'true'
if CRM_REPORT_CACHE_ENABLED:
    CACHES = {'default': {'BACKEND':'django.core.cache.backends.redis.RedisCache',
                         'LOCATION':os.environ['CRM_REPORT_CACHE_URL'], 'KEY_PREFIX':'mrecrm-reports'}}
if APP_ENV == 'production':
    if not os.getenv('CRM_REDIS_URL'):
        raise ImproperlyConfigured('Production requires shared Redis for service replay protection.')
    CACHES = globals().get('CACHES', {'default': {'BACKEND':'django.core.cache.backends.locmem.LocMemCache'}})
    CACHES['security'] = {'BACKEND':'django.core.cache.backends.redis.RedisCache',
                          'LOCATION':os.environ['CRM_REDIS_URL'], 'KEY_PREFIX':'mrecrm-security'}
CELERY_RESULT_BACKEND = None
CELERY_TASK_IGNORE_RESULT = True
CELERY_BROKER_CONNECTION_RETRY_ON_STARTUP = True
CELERY_BEAT_SCHEDULE = {"crm-source-retention": {"task": "crm_domain.purge_sources", "schedule": 86400.0}}
CELERY_BEAT_SCHEDULE['crm-continue-insights'] = {'task':'crm_domain.dispatch_collections', 'schedule':10.0}
CELERY_BEAT_SCHEDULE['crm-daily-schedules'] = {'task':'crm_domain.run_schedules', 'schedule':60.0}
CELERY_IMPORTS = ('crm_domain.campaign_schedule',)
CELERY_BEAT_SCHEDULE['crm-webcake-inbox'] = {'task': 'crm_domain.process_webcake_receipts', 'schedule': 15.0}
LOGGING = {
    'version': 1, 'disable_existing_loggers': False,
    'handlers': {'webcake_console': {'class': 'logging.StreamHandler'}},
    'loggers': {'crm_domain.webcake_test': {'handlers': ['webcake_console'], 'level': 'INFO', 'propagate': False}},
}

RANKING_SYNC_KEYS = os.getenv('CRM_RANKING_SYNC_KEYS', '/run/ranking-sync/public.json')

FACEBOOK_COMBINED_READ = os.getenv('FACEBOOK_COMBINED_READ', '0') == '1'

WEBCAKE_TEST_CONFIG = os.getenv('WEBCAKE_TEST_CONFIG', '/run/webcake-test/config.json')

WEBCAKE_SYNC_CONFIG = os.getenv('WEBCAKE_SYNC_CONFIG', '/run/webcake-sync/config.json')
WEBCAKE_HISTORY_CONFIG = os.getenv('WEBCAKE_HISTORY_CONFIG', '/run/webcake-history/config.json')
# ADR-0107: per-Team read keys typed on "Cấu hình chung" (backend writes, history worker reads).
WEBCAKE_SWEEP_KEYS_DIR = os.getenv('WEBCAKE_SWEEP_KEYS_DIR', '/run/webcake-sweep-keys')
# ADR-0111: Pancake POS account keys, one file per Team; only crm-backend writes them.
POS_KEYS_DIR = os.getenv('POS_KEYS_DIR', '/run/pos-keys')
# ADR-0105: summaries of deliveries the webcake-buffer refused (shared volume, no customer data).
WEBCAKE_BUFFER_REJECTED = os.getenv('WEBCAKE_BUFFER_REJECTED', '/run/webcake-buffer-rejected')
# Tests run on a November 2026 clock (the month their fixed data is written for); see crm_config/test_runner.py.
TEST_RUNNER = 'crm_config.test_runner.FrozenMonthRunner'
