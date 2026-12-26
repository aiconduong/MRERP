// Port of config/settings.py (ADR-0140): the Django settings module becomes an ErpSettings reader.
// load_settings(env) reads the same environment variables with the same defaults and raises ImproperlyConfigured
// with the same messages; settings() gives the settings of the running request/job (built from the runtime
// ErpConfig, so tests override them through erpTestApp({ config: { extra, settings } })).
import { createPublicKey } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { currentConfig, type Settings } from '@mrerp/core'
import type { ErpConfig } from '../platform/identity.js'

export class ImproperlyConfigured extends Error {}

export type Env = Record<string, string | undefined>

export interface BeatEntry { task: string; schedule: number }

export interface ErpSettings {
  BASE_DIR: string
  KANBAN_RANKING_CONFIG: string
  CRM_TEAM_READ_ACCESS: boolean
  CRM_BRIDGE_PUBLIC_KEYS: string
  CRM_COMPANY_READ_TEAM_UUIDS: string[]
  MRERP_STATIC_JD_ROOT: string
  MRERP_RECRUITMENT_STATIC_REQUIRED: boolean
  APP_ENV: string
  TRUST_PROXY_HEADERS: boolean
  SECURE_PROXY_SSL_HEADER: [string, string] | null
  DEBUG: boolean
  MRERP_WORK_WEEKDAYS: number[]
  MOCK_IDENTITY_ENABLED: boolean
  EMPLOYEE_RESET_PASSWORD: string
  IDENTITY_MODE: string
  OIDC_REALM: string
  OIDC_ISSUER: string
  OIDC_INTERNAL_BASE: string
  OIDC_APP_URL: string
  OIDC_REDIRECT_URI: string
  OIDC_CLIENT_ID: string
  OIDC_CLIENT_SECRET: string
  OIDC_ADMIN_CLIENT_ID: string
  OIDC_ADMIN_CLIENT_SECRET: string
  SECRET_KEY: string
  ALLOWED_HOSTS: string[]
  CSRF_TRUSTED_ORIGINS: string[]
  INSTALLED_APPS: string[]
  MIDDLEWARE: string[]
  ROOT_URLCONF: string
  DATABASES: { default: { ENGINE: string; NAME: string; USER?: string; PASSWORD?: string; HOST?: string; PORT?: string } }
  LANGUAGE_CODE: string
  TIME_ZONE: string
  USE_I18N: boolean
  USE_TZ: boolean
  STATIC_URL: string
  MEDIA_ROOT: string
  CELERY_BROKER_URL: string
  CELERY_TASK_IGNORE_RESULT: boolean
  CELERY_BEAT_SCHEDULE: Record<string, BeatEntry>
  SESSION_COOKIE_HTTPONLY: boolean
  SESSION_COOKIE_NAME: string
  CSRF_COOKIE_NAME: string
  SESSION_COOKIE_SAMESITE: string
  SESSION_COOKIE_SECURE: boolean
  CSRF_COOKIE_SAMESITE: string
  CSRF_COOKIE_SECURE: boolean
  REST_FRAMEWORK: { PAGE_SIZE: number; EXCEPTION_HANDLER: string }
  /** CACHES: the Redis URL when MRERP_REDIS_URL is set (KEY_PREFIX "mrerp-throttle"), else Django's local memory cache. */
  REDIS_URL: string | null
  CACHE_KEY_PREFIX: string
  /** ADR 20261226: client file of single sign-on for Trello and Tài sản; empty means off. */
  SSO_CONFIG: string
  RANKING_SYNC_CONFIG: string
  RANKING_SYNC_ENABLED: boolean
}

const UNSAFE_KEY = 'unsafe-development-key-change-me'
const truthy = (v: string | undefined, d: string) => (v ?? d).toLowerCase() === 'true'
const UUID_RE = /^[0-9a-f]{32}$/

/** uuid.UUID(value) accepted forms -> canonical lowercase text; throws on invalid. */
export function canonical_uuid(value: string): string {
  let hex = value.replace(/^urn:/, '').replace(/^uuid:/, '')
  hex = hex.replace(/^\{/, '').replace(/\}$/, '').replace(/-/g, '').toLowerCase()
  if (!UUID_RE.test(hex)) throw new Error('badly formed hexadecimal UUID string')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export const INSTALLED_APPS = [
  'django.contrib.admin', 'django.contrib.auth', 'django.contrib.contenttypes', 'django.contrib.sessions',
  'django.contrib.messages', 'django.contrib.staticfiles', 'rest_framework', 'drf_spectacular',
  'people_domain.apps.PeopleDomainConfig', 'leave_domain.apps.LeaveDomainConfig', 'dashboard_domain.apps.DashboardDomainConfig',
  'feed_domain.apps.FeedDomainConfig', 'task_domain.apps.TaskDomainConfig', 'preferences_domain.apps.PreferencesDomainConfig',
  'recruitment_domain.apps.RecruitmentDomainConfig', 'performance_domain.apps.PerformanceDomainConfig',
  'documents_domain.apps.DocumentsDomainConfig', 'rewards_domain.apps.RewardsDomainConfig', 'approval_domain.apps.ApprovalDomainConfig',
  'mock_identity.apps.MockIdentityConfig', 'identity_domain.apps.IdentityDomainConfig',
]

export const MIDDLEWARE = [
  'django.middleware.security.SecurityMiddleware',
  'config.middleware.CorrelationIdMiddleware',
  'django.contrib.sessions.middleware.SessionMiddleware',
  'django.middleware.common.CommonMiddleware',
  'django.middleware.csrf.CsrfViewMiddleware',
  'django.contrib.auth.middleware.AuthenticationMiddleware',
  'identity_domain.service_signatures.ServiceSignatureMiddleware',
  'identity_domain.native.NativeSessionMiddleware',
  // ADR-0095: Admin read-only view-as; after the native session check so the Admin's own session is validated first.
  'identity_domain.view_as.ViewAsMiddleware',
  'identity_domain.sessions.IdentityMiddleware',
  'django.contrib.messages.middleware.MessageMiddleware',
  'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

function baseBeatSchedule(): Record<string, BeatEntry> {
  return {
    'identity-retry-locks': { task: 'identity_domain.retry_locks', schedule: 60.0 },
    'task-recurrence-every-minute': { task: 'task_domain.process_recurrences', schedule: 60.0 },
    'dashboard-deadline-notifications': { task: 'dashboard_domain.emit_deadline_notifications', schedule: 900.0 },
    'retention-purge-daily': { task: 'dashboard_domain.purge_expired_data', schedule: 86400.0 },
    'phase-3-retention-daily': { task: 'recruitment_domain.anonymize_expired_candidates', schedule: 86400.0 },
    'documents-retention-daily': { task: 'documents_domain.purge_expired_documents', schedule: 86400.0 },
    // ADR-0093: 2-working-hour reminders; deduplicated, so a 5-minute beat is safe.
    'approval-reminders': { task: 'approval_domain.emit_reminders', schedule: 300.0 },
    // ADR-0210: one request per period (unique), so the same beat is safe.
    'approval-recurring': { task: 'approval_domain.create_recurring', schedule: 300.0 },
    // ADR-0211: tells each person once a week (deduplication key), from Monday 08:00.
    'approval-weekly-report': { task: 'approval_domain.weekly_report', schedule: 300.0 },
    'attendance-source-retention-daily': { task: 'leave_domain.purge_expired_sources', schedule: 86400.0 },
  }
}

/** Verifies the CRM bridge key file like settings.py does in production (Ed25519 PEM keys, at least one). */
function checkBridgeKeys(path: string): void {
  try {
    const keys = JSON.parse(readFileSync(path, 'utf8')).public_keys
    if (typeof keys !== 'object' || keys === null || Array.isArray(keys) || !Object.keys(keys).length) throw new Error()
    for (const [kid, pem] of Object.entries(keys)) {
      if (!kid || createPublicKey(String(pem)).asymmetricKeyType !== 'ed25519') throw new Error()
    }
  } catch {
    throw new ImproperlyConfigured('Invalid CRM bridge verification key configuration.')
  }
}

/**
 * config/settings.py evaluated against an environment. validate=false skips the ImproperlyConfigured checks
 * (used for the per-request view of an already validated process).
 */
export function load_settings(env: Env = process.env, o: { validate?: boolean } = {}): ErpSettings {
  const validate = o.validate ?? true
  const BASE_DIR = env.MRERP_BASE_DIR ?? process.cwd()
  let teamUuids: string[]
  try {
    teamUuids = (env.MRERP_CRM_COMPANY_READ_TEAM_UUIDS ?? '').split(',').filter(v => v.trim()).map(v => canonical_uuid(v.trim()))
  } catch {
    if (validate) throw new ImproperlyConfigured('CRM company-read Teams must be UUID values.')
    teamUuids = []
  }
  const APP_ENV = env.MRERP_ENV ?? 'development'
  const TRUST_PROXY_HEADERS = truthy(env.MRERP_TRUST_PROXY_HEADERS, 'false')
  let DEBUG = APP_ENV !== 'production'
  const MOCK_IDENTITY_ENABLED = truthy(env.MRERP_MOCK_IDENTITY, 'true')
  const IDENTITY_MODE = env.MRERP_IDENTITY_MODE ?? 'mock'
  if (validate && (!['mock', 'oidc', 'native'].includes(IDENTITY_MODE) || (IDENTITY_MODE !== 'mock' && MOCK_IDENTITY_ENABLED))) {
    throw new ImproperlyConfigured('OIDC and Mock Identity cannot be enabled together.')
  }
  const OIDC_APP_URL = env.MRERP_OIDC_APP_URL ?? 'http://127.0.0.1:4193'
  const OIDC_CLIENT_SECRET = env.MRERP_OIDC_CLIENT_SECRET ?? ''
  const OIDC_ADMIN_CLIENT_SECRET = env.MRERP_OIDC_ADMIN_CLIENT_SECRET ?? ''
  if (validate) {
    if (IDENTITY_MODE === 'oidc' && (!OIDC_CLIENT_SECRET || !OIDC_ADMIN_CLIENT_SECRET)) throw new ImproperlyConfigured('OIDC client credentials are required.')
    if (IDENTITY_MODE === 'oidc' && !['development', 'test'].includes(APP_ENV)) {
      throw new ImproperlyConfigured('OIDC pilot is local-only; production rollout requires separate approval/configuration.')
    }
  }
  // OIDC: LOGGING routes django.server through identity_domain.log_filter.IdentityLogFilter.
  if (IDENTITY_MODE === 'oidc') DEBUG = false
  if (validate) {
    if (APP_ENV === 'production' && MOCK_IDENTITY_ENABLED) throw new ImproperlyConfigured('Mock Identity must be disabled in production.')
    if (APP_ENV === 'production' && IDENTITY_MODE !== 'native') throw new ImproperlyConfigured('Production requires native Identity.')
    if (APP_ENV === 'production' && !env.MRERP_REDIS_URL) throw new ImproperlyConfigured('Production requires a shared Redis security cache.')
  }
  const SECRET_KEY = env.MRERP_SECRET_KEY ?? UNSAFE_KEY
  const CRM_BRIDGE_PUBLIC_KEYS = env.MRERP_CRM_BRIDGE_PUBLIC_KEYS ?? '/run/crm-session/public.json'
  if (validate) {
    if (APP_ENV === 'production' && SECRET_KEY === UNSAFE_KEY) throw new ImproperlyConfigured('MRERP_SECRET_KEY is required in production.')
    if (APP_ENV === 'production' && (SECRET_KEY.length < 50 || !existsSync(CRM_BRIDGE_PUBLIC_KEYS))) {
      throw new ImproperlyConfigured('Production requires a private key of at least 50 characters and CRM bridge verification keys.')
    }
    if (APP_ENV === 'production') checkBridgeKeys(CRM_BRIDGE_PUBLIC_KEYS)
    if (IDENTITY_MODE === 'oidc' && SECRET_KEY === UNSAFE_KEY) throw new ImproperlyConfigured('OIDC requires a private MRERP_SECRET_KEY for session/token encryption.')
  }
  const split = (v: string | undefined, d: string) => (v ?? d).split(',').filter(Boolean)
  const postgres = (env.MRERP_DB_ENGINE ?? 'sqlite') === 'postgres'
  const beat = baseBeatSchedule()
  if (IDENTITY_MODE === 'native') delete beat['identity-retry-locks']
  const RANKING_SYNC_ENABLED = truthy(env.MRERP_RANKING_SYNC_ENABLED, 'false')
  if (RANKING_SYNC_ENABLED) beat['rewards-ranking-sync'] = { task: 'rewards_domain.sync_rankings', schedule: 30.0 }
  return {
    BASE_DIR,
    KANBAN_RANKING_CONFIG: env.MRERP_KANBAN_RANKING_CONFIG ?? '/run/kanban-ranking/client.json',
    // Enabled only after both products have passed the access regression suite.
    CRM_TEAM_READ_ACCESS: truthy(env.MRERP_CRM_TEAM_READ_ACCESS, 'false'),
    CRM_BRIDGE_PUBLIC_KEYS,
    CRM_COMPANY_READ_TEAM_UUIDS: teamUuids,
    MRERP_STATIC_JD_ROOT: env.MRERP_STATIC_JD_ROOT ?? resolve(BASE_DIR, 'recruitment_static'),
    MRERP_RECRUITMENT_STATIC_REQUIRED: truthy(env.MRERP_RECRUITMENT_STATIC_REQUIRED, 'false'),
    APP_ENV,
    TRUST_PROXY_HEADERS,
    SECURE_PROXY_SSL_HEADER: TRUST_PROXY_HEADERS ? ['HTTP_X_FORWARDED_PROTO', 'https'] : null,
    DEBUG,
    // Company-confirmed workweek, 03/10/2026; imported HR attendance is never recalculated.
    MRERP_WORK_WEEKDAYS: [0, 1, 2, 3, 4, 5],
    MOCK_IDENTITY_ENABLED,
    // ADR-0099 (user, 19/11/2026): "Đặt lại mật khẩu" in HR sets this shared password. New accounts stay random.
    EMPLOYEE_RESET_PASSWORD: env.MRERP_RESET_PASSWORD ?? 'matkhaucuatoi',
    IDENTITY_MODE,
    OIDC_REALM: env.MRERP_OIDC_REALM ?? 'mrerp-pilot',
    OIDC_ISSUER: env.MRERP_OIDC_ISSUER ?? 'http://127.0.0.1:8083/realms/mrerp-pilot',
    OIDC_INTERNAL_BASE: env.MRERP_OIDC_INTERNAL_BASE ?? 'http://keycloak:8080',
    OIDC_APP_URL,
    OIDC_REDIRECT_URI: OIDC_APP_URL + '/api/v1/auth/oidc/callback/',
    OIDC_CLIENT_ID: 'mrerp-web',
    OIDC_CLIENT_SECRET,
    OIDC_ADMIN_CLIENT_ID: 'mrerp-provisioner',
    OIDC_ADMIN_CLIENT_SECRET,
    SECRET_KEY,
    ALLOWED_HOSTS: split(env.MRERP_ALLOWED_HOSTS, 'localhost,127.0.0.1'),
    CSRF_TRUSTED_ORIGINS: split(env.MRERP_CSRF_TRUSTED_ORIGINS, 'http://localhost:4173,http://127.0.0.1:4173'),
    INSTALLED_APPS: [...INSTALLED_APPS],
    MIDDLEWARE: [...MIDDLEWARE],
    ROOT_URLCONF: 'config.urls',
    DATABASES: postgres
      ? { default: { ENGINE: 'django.db.backends.postgresql', NAME: env.POSTGRES_DB ?? 'mrerp', USER: env.POSTGRES_USER ?? 'mrerp', PASSWORD: env.POSTGRES_PASSWORD ?? '', HOST: env.POSTGRES_HOST ?? '127.0.0.1', PORT: env.POSTGRES_PORT ?? '5432' } }
      : { default: { ENGINE: 'django.db.backends.sqlite3', NAME: env.MRERP_SQLITE_PATH ?? resolve(BASE_DIR, 'db.sqlite3') } },
    LANGUAGE_CODE: 'vi',
    TIME_ZONE: 'Asia/Bangkok',
    USE_I18N: true,
    USE_TZ: true,
    STATIC_URL: 'static/',
    MEDIA_ROOT: env.MRERP_MEDIA_ROOT ?? resolve(BASE_DIR, 'media'),
    CELERY_BROKER_URL: env.MRERP_REDIS_URL ?? 'redis://127.0.0.1:6379/0',
    CELERY_TASK_IGNORE_RESULT: true,
    CELERY_BEAT_SCHEDULE: beat,
    SESSION_COOKIE_HTTPONLY: true,
    SESSION_COOKIE_NAME: env.MRERP_SESSION_COOKIE_NAME ?? 'sessionid',
    CSRF_COOKIE_NAME: env.MRERP_CSRF_COOKIE_NAME ?? 'csrftoken',
    SESSION_COOKIE_SAMESITE: 'Lax',
    SESSION_COOKIE_SECURE: APP_ENV === 'production',
    CSRF_COOKIE_SAMESITE: 'Lax',
    CSRF_COOKIE_SECURE: APP_ENV === 'production',
    REST_FRAMEWORK: { PAGE_SIZE: 20, EXCEPTION_HANDLER: 'config.exceptions.api_exception_handler' },
    // Shared public-form throttling across workers when Redis is configured.
    REDIS_URL: env.MRERP_REDIS_URL || null,
    CACHE_KEY_PREFIX: 'mrerp-throttle',
    SSO_CONFIG: env.MRERP_SSO_CONFIG ?? '',
    RANKING_SYNC_CONFIG: env.MRERP_RANKING_SYNC_CONFIG ?? '/run/ranking-sync/client.json',
    RANKING_SYNC_ENABLED,
  }
}

/** core Settings (createApp) from ErpSettings. */
export function core_settings(s: ErpSettings): Settings {
  return {
    env: s.APP_ENV, secretKey: s.SECRET_KEY, trustProxyHeaders: s.TRUST_PROXY_HEADERS, allowedHosts: s.ALLOWED_HOSTS,
    csrfTrustedOrigins: s.CSRF_TRUSTED_ORIGINS, sessionCookieName: s.SESSION_COOKIE_NAME, csrfCookieName: s.CSRF_COOKIE_NAME,
    secureCookies: s.SESSION_COOKIE_SECURE,
  }
}

/** ErpConfig (platform runtime config) from ErpSettings and the process environment. */
export function erp_config(s: ErpSettings, cache: ErpConfig['cache'], env: Env = process.env): ErpConfig & { settings: ErpSettings } {
  return {
    env: s.APP_ENV, identityMode: s.IDENTITY_MODE as ErpConfig['identityMode'], cache, crmBridgePublicKeysPath: s.CRM_BRIDGE_PUBLIC_KEYS,
    resetPassword: s.EMPLOYEE_RESET_PASSWORD, extra: Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith('MRERP_'))),
    settings: s,
  }
}

/** Runtime config shape this module understands: the platform ErpConfig, optionally with explicit settings overrides. */
export type ErpRuntimeConfig = ErpConfig & { settings?: Partial<ErpSettings> }

/**
 * django.conf.settings for the current request/job. Built from the runtime ErpConfig: env, identity mode, reset
 * password and bridge key path come from its fields, everything else from config.extra (MRERP_* variables), and
 * config.settings (when present) overrides individual values (Django override_settings).
 * MRERP_MOCK_IDENTITY defaults to "identity mode is mock" here, so a native/oidc runtime is never seen as mock.
 */
export function settings(): ErpSettings {
  let cfg: ErpRuntimeConfig | undefined
  try { cfg = currentConfig<ErpRuntimeConfig | undefined>() } catch { cfg = undefined }
  if (!cfg) return load_settings(process.env, { validate: false })
  const env: Env = { ...(cfg.extra ?? {}) }
  if (cfg.env !== undefined) env.MRERP_ENV = cfg.env
  if (cfg.identityMode !== undefined) env.MRERP_IDENTITY_MODE = cfg.identityMode
  if (cfg.resetPassword !== undefined) env.MRERP_RESET_PASSWORD = cfg.resetPassword
  if (cfg.crmBridgePublicKeysPath) env.MRERP_CRM_BRIDGE_PUBLIC_KEYS = cfg.crmBridgePublicKeysPath
  if (env.MRERP_MOCK_IDENTITY === undefined) env.MRERP_MOCK_IDENTITY = env.MRERP_IDENTITY_MODE === 'native' || env.MRERP_IDENTITY_MODE === 'oidc' ? 'false' : 'true'
  return { ...load_settings(env, { validate: false }), ...(cfg.settings ?? {}) }
}
