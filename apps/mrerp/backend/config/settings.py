import os
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent
KANBAN_RANKING_CONFIG = os.getenv('MRERP_KANBAN_RANKING_CONFIG', '/run/kanban-ranking/client.json')
# Enabled only after both products have passed the access regression suite.
CRM_TEAM_READ_ACCESS = os.getenv('MRERP_CRM_TEAM_READ_ACCESS', 'false').lower() == 'true'
CRM_BRIDGE_PUBLIC_KEYS = os.getenv('MRERP_CRM_BRIDGE_PUBLIC_KEYS', '/run/crm-session/public.json')
from uuid import UUID
try:
    CRM_COMPANY_READ_TEAM_UUIDS = tuple(str(UUID(value.strip())) for value in os.getenv('MRERP_CRM_COMPANY_READ_TEAM_UUIDS', '').split(',') if value.strip())
except ValueError:
    raise ImproperlyConfigured('CRM company-read Teams must be UUID values.') from None
MRERP_STATIC_JD_ROOT = Path(os.getenv('MRERP_STATIC_JD_ROOT', str(BASE_DIR / 'recruitment_static')))
MRERP_RECRUITMENT_STATIC_REQUIRED = os.getenv('MRERP_RECRUITMENT_STATIC_REQUIRED', 'false').lower() == 'true'
APP_ENV = os.getenv("MRERP_ENV", "development")
TRUST_PROXY_HEADERS = os.getenv('MRERP_TRUST_PROXY_HEADERS', 'false').lower() == 'true'
if TRUST_PROXY_HEADERS:
    SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
DEBUG = APP_ENV != "production"
# Company-confirmed workweek, 03/10/2026; imported HR attendance is never recalculated.
MRERP_WORK_WEEKDAYS = (0, 1, 2, 3, 4, 5)
MOCK_IDENTITY_ENABLED = os.getenv("MRERP_MOCK_IDENTITY", "true").lower() == "true"
# ADR-0099 (user, 19/11/2026): "Đặt lại mật khẩu" in HR sets this shared password. New accounts stay random.
EMPLOYEE_RESET_PASSWORD = os.getenv("MRERP_RESET_PASSWORD", "matkhaucuatoi")
IDENTITY_MODE = os.getenv('MRERP_IDENTITY_MODE', 'mock')
if IDENTITY_MODE not in {'mock', 'oidc', 'native'} or (IDENTITY_MODE != 'mock' and MOCK_IDENTITY_ENABLED):
    raise ImproperlyConfigured('OIDC and Mock Identity cannot be enabled together.')
OIDC_REALM = os.getenv('MRERP_OIDC_REALM', 'mrerp-pilot')
OIDC_ISSUER = os.getenv('MRERP_OIDC_ISSUER', 'http://127.0.0.1:8083/realms/mrerp-pilot')
OIDC_INTERNAL_BASE = os.getenv('MRERP_OIDC_INTERNAL_BASE', 'http://keycloak:8080')
OIDC_APP_URL = os.getenv('MRERP_OIDC_APP_URL', 'http://127.0.0.1:4193')
OIDC_REDIRECT_URI = OIDC_APP_URL + '/api/v1/auth/oidc/callback/'
OIDC_CLIENT_ID = 'mrerp-web'
OIDC_CLIENT_SECRET = os.getenv('MRERP_OIDC_CLIENT_SECRET', '')
OIDC_ADMIN_CLIENT_ID = 'mrerp-provisioner'
OIDC_ADMIN_CLIENT_SECRET = os.getenv('MRERP_OIDC_ADMIN_CLIENT_SECRET', '')
if IDENTITY_MODE == 'oidc' and (not OIDC_CLIENT_SECRET or not OIDC_ADMIN_CLIENT_SECRET):
    raise ImproperlyConfigured('OIDC client credentials are required.')
if IDENTITY_MODE == 'oidc' and APP_ENV not in {'development', 'test'}:
    raise ImproperlyConfigured('OIDC pilot is local-only; production rollout requires separate approval/configuration.')
if IDENTITY_MODE == 'oidc':
    DEBUG = False
    LOGGING = {
        'version': 1, 'disable_existing_loggers': False,
        'filters': {'identity_redact': {'()': 'identity_domain.log_filter.IdentityLogFilter'}},
        'handlers': {'console': {'class': 'logging.StreamHandler', 'filters': ['identity_redact']}},
        'loggers': {'django.server': {'handlers': ['console'], 'level': 'INFO', 'propagate': False}},
    }

if APP_ENV == "production" and MOCK_IDENTITY_ENABLED:
    raise ImproperlyConfigured("Mock Identity must be disabled in production.")
if APP_ENV == 'production' and IDENTITY_MODE != 'native':
    raise ImproperlyConfigured('Production requires native Identity.')
if APP_ENV == 'production' and not os.getenv('MRERP_REDIS_URL'):
    raise ImproperlyConfigured('Production requires a shared Redis security cache.')

SECRET_KEY = os.getenv("MRERP_SECRET_KEY", "unsafe-development-key-change-me")
if APP_ENV == "production" and SECRET_KEY == "unsafe-development-key-change-me":
    raise ImproperlyConfigured("MRERP_SECRET_KEY is required in production.")
if APP_ENV == 'production':
    if len(SECRET_KEY) < 50 or not Path(CRM_BRIDGE_PUBLIC_KEYS).is_file():
        raise ImproperlyConfigured('Production requires a private key of at least 50 characters and CRM bridge verification keys.')
    try:
        import json
        from cryptography.hazmat.primitives.serialization import load_pem_public_key
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
        bridge_keys = json.loads(Path(CRM_BRIDGE_PUBLIC_KEYS).read_text())['public_keys']
        if not isinstance(bridge_keys, dict) or not bridge_keys:
            raise ValueError()
        for key_id, public_key in bridge_keys.items():
            if not key_id or not isinstance(load_pem_public_key(public_key.encode()), Ed25519PublicKey):
                raise ValueError()
    except Exception:
        raise ImproperlyConfigured('Invalid CRM bridge verification key configuration.') from None
if IDENTITY_MODE == 'oidc' and SECRET_KEY == 'unsafe-development-key-change-me':
    raise ImproperlyConfigured('OIDC requires a private MRERP_SECRET_KEY for session/token encryption.')

ALLOWED_HOSTS = [host for host in os.getenv("MRERP_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",") if host]
CSRF_TRUSTED_ORIGINS = [
    origin
    for origin in os.getenv(
        "MRERP_CSRF_TRUSTED_ORIGINS",
        "http://localhost:4173,http://127.0.0.1:4173",
    ).split(",")
    if origin
]

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "drf_spectacular",
    "people_domain.apps.PeopleDomainConfig",
    "leave_domain.apps.LeaveDomainConfig",
    "dashboard_domain.apps.DashboardDomainConfig",
    "feed_domain.apps.FeedDomainConfig",
    "task_domain.apps.TaskDomainConfig",
    "preferences_domain.apps.PreferencesDomainConfig",
    "recruitment_domain.apps.RecruitmentDomainConfig",
    "performance_domain.apps.PerformanceDomainConfig",
    "documents_domain.apps.DocumentsDomainConfig",
    "rewards_domain.apps.RewardsDomainConfig",
    "approval_domain.apps.ApprovalDomainConfig",
    "mock_identity.apps.MockIdentityConfig",
    'identity_domain.apps.IdentityDomainConfig',
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "config.middleware.CorrelationIdMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    'identity_domain.service_signatures.ServiceSignatureMiddleware',
    'identity_domain.native.NativeSessionMiddleware',
    # ADR-0095: Admin read-only view-as; after the native session check so the Admin's own session is validated first.
    'identity_domain.view_as.ViewAsMiddleware',
    'identity_domain.sessions.IdentityMiddleware',
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
TEMPLATES = [{
    "BACKEND": "django.template.backends.django.DjangoTemplates",
    "DIRS": [],
    "APP_DIRS": True,
    "OPTIONS": {"context_processors": [
        "django.template.context_processors.request",
        "django.contrib.auth.context_processors.auth",
        "django.contrib.messages.context_processors.messages",
    ]},
}]
WSGI_APPLICATION = "config.wsgi.application"

if os.getenv("MRERP_DB_ENGINE", "sqlite") == "postgres":
    DATABASES = {"default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.getenv("POSTGRES_DB", "mrerp"),
        "USER": os.getenv("POSTGRES_USER", "mrerp"),
        "PASSWORD": os.getenv("POSTGRES_PASSWORD", ""),
        "HOST": os.getenv("POSTGRES_HOST", "127.0.0.1"),
        "PORT": os.getenv("POSTGRES_PORT", "5432"),
    }}
else:
    DATABASES = {"default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": os.getenv("MRERP_SQLITE_PATH", BASE_DIR / "db.sqlite3"),
    }}

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "vi"
TIME_ZONE = "Asia/Bangkok"
USE_I18N = True
USE_TZ = True
STATIC_URL = "static/"
MEDIA_ROOT = Path(os.getenv("MRERP_MEDIA_ROOT", BASE_DIR / "media"))
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

CELERY_BROKER_URL = os.getenv("MRERP_REDIS_URL", "redis://127.0.0.1:6379/0")
CELERY_RESULT_BACKEND = None
CELERY_TASK_IGNORE_RESULT = True
CELERY_BROKER_CONNECTION_RETRY_ON_STARTUP = True
CELERY_BEAT_SCHEDULE = {
    'identity-retry-locks': {'task': 'identity_domain.retry_locks', 'schedule': 60.0},
    "task-recurrence-every-minute": {
        "task": "task_domain.process_recurrences",
        "schedule": 60.0,
    },
    "dashboard-deadline-notifications": {
        "task": "dashboard_domain.emit_deadline_notifications",
        "schedule": 900.0,
    },
    "retention-purge-daily": {
        "task": "dashboard_domain.purge_expired_data",
        "schedule": 86400.0,
    },
    "phase-3-retention-daily": {
        "task": "recruitment_domain.anonymize_expired_candidates",
        "schedule": 86400.0,
    },
    "documents-retention-daily": {
        "task": "documents_domain.purge_expired_documents",
        "schedule": 86400.0,
    },
    # ADR-0093: 2-working-hour reminders; deduplicated, so a 5-minute beat is safe.
    "approval-reminders": {"task": "approval_domain.emit_reminders", "schedule": 300.0},
    "attendance-source-retention-daily": {
        "task": "leave_domain.purge_expired_sources",
        "schedule": 86400.0,
    },
}

SESSION_COOKIE_HTTPONLY = True
if IDENTITY_MODE == 'native':
    CELERY_BEAT_SCHEDULE.pop('identity-retry-locks', None)
SESSION_COOKIE_NAME = os.getenv('MRERP_SESSION_COOKIE_NAME', 'sessionid')
CSRF_COOKIE_NAME = os.getenv('MRERP_CSRF_COOKIE_NAME', 'csrftoken')
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = APP_ENV == "production"
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SECURE = APP_ENV == "production"

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework.authentication.SessionAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 20,
    "EXCEPTION_HANDLER": "config.exceptions.api_exception_handler",
}
SPECTACULAR_SETTINGS = {
    "TITLE": "MRERP API",
    "DESCRIPTION": "MRERP modular-monolith API contract",
    "VERSION": "1.0.0",
    "ENUM_NAME_OVERRIDES": {
        "EmploymentStatusEnum": "people_domain.choices.EMPLOYMENT_STATUS_CHOICES",
        "NotificationKindEnum": "dashboard_domain.models.NOTIFICATION_KIND_CHOICES",
        "FeedReactionKindEnum": "feed_domain.models.ReactionKind.choices",
        "TaskAttachmentKindEnum": "task_domain.models.TASK_ATTACHMENT_KIND_CHOICES",
        "GoalScopeEnum": "task_domain.models.GOAL_SCOPE_CHOICES",
        "DocumentScopeEnum": "documents_domain.models.DOCUMENT_SCOPE_CHOICES",
        "OfficialRequestKindEnum": "approval_domain.models.OFFICIAL_REQUEST_KIND_CHOICES",
        "OfficialRequestStatusEnum": "approval_domain.models.OFFICIAL_REQUEST_STATUS_CHOICES",
    },
}

# Shared public-form throttling across workers when Redis is configured.
if os.getenv("MRERP_REDIS_URL"):
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.redis.RedisCache", "LOCATION": os.environ["MRERP_REDIS_URL"], "KEY_PREFIX": "mrerp-throttle"}}

RANKING_SYNC_CONFIG = os.getenv('MRERP_RANKING_SYNC_CONFIG', '/run/ranking-sync/client.json')
RANKING_SYNC_ENABLED = os.getenv('MRERP_RANKING_SYNC_ENABLED', 'false').lower() == 'true'
if RANKING_SYNC_ENABLED:
    CELERY_BEAT_SCHEDULE['rewards-ranking-sync'] = {'task':'rewards_domain.sync_rankings', 'schedule':30.0}
