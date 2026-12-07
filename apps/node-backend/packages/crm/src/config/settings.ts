// Port of crm_config/settings.py: the CRM settings read from the environment, with the same checks
// (ImproperlyConfigured -> thrown Error with the same message) and the same defaults.
// crm_settings() returns every Django setting the CRM modules read; crm_config() builds the CrmConfig the platform
// (session bridge, modules) uses, with every environment value in `extra` (settings.<NAME> lookups).
import { createPrivateKey } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { CrmConfig } from '../platform/identity.js'
import { urlsplit } from '../../../core/src/extra/crm-core-urllib.js'

/** django.core.exceptions.ImproperlyConfigured */
export class ImproperlyConfigured extends Error {
  constructor(message: string) { super(message); this.name = 'ImproperlyConfigured' }
}

type Env = Record<string, string | undefined>

const isFile = (path: string) => { try { return statSync(path).isFile() } catch { return false } }

export interface CrmSettings {
  BASE_DIR: string
  APP_ENV: string
  DEBUG: false
  MRERP_SESSION_COOKIE_NAME: string
  MRERP_CSRF_COOKIE_NAME: string
  SECRET_KEY: string
  CRM_BRIDGE_SIGNING_CONFIG: string
  ALLOWED_HOSTS: string[]
  MRERP_CONTEXT_URL: string
  DATABASES: { default: Record<string, string> }
  TIME_ZONE: 'Asia/Ho_Chi_Minh'
  USE_TZ: true
  FACEBOOK_READER_CA: string
  FACEBOOK_READER_CERT: string
  FACEBOOK_READER_KEY: string
  FACEBOOK_CONFIG_DESIGNATION: string
  FACEBOOK_API_VERSION: string
  LANGUAGE_CODE: 'vi'
  MEDIA_ROOT: string
  DATA_UPLOAD_MAX_MEMORY_SIZE: number
  CELERY_BROKER_URL: string
  CRM_REPORT_CACHE_ENABLED: boolean
  CACHES: Record<string, Record<string, string>> | undefined
  CELERY_BEAT_SCHEDULE: Record<string, { task: string; schedule: number }>
  RANKING_SYNC_KEYS: string
  FACEBOOK_COMBINED_READ: boolean
  WEBCAKE_TEST_CONFIG: string
  WEBCAKE_SYNC_CONFIG: string
  WEBCAKE_HISTORY_CONFIG: string
  WEBCAKE_SWEEP_KEYS_DIR: string
  POS_KEYS_DIR: string
  WEBCAKE_BUFFER_REJECTED: string
}

/** crm_config/settings.py evaluated against `env` (default: process.env). `base_dir` stands for BASE_DIR. */
export function crm_settings(env: Env = process.env, base_dir: string = process.cwd()): CrmSettings {
  const get = (name: string, fallback: string) => env[name] ?? fallback
  const APP_ENV = get('CRM_ENV', 'development')
  if (!['development', 'test', 'production'].includes(APP_ENV)) {
    throw new ImproperlyConfigured('CRM local identity bridge is forbidden outside development/test.')
  }
  const SECRET_KEY = get('CRM_SECRET_KEY', 'local-only-crm-development')
  const CRM_BRIDGE_SIGNING_CONFIG = get('CRM_BRIDGE_SIGNING_CONFIG', '/run/crm-session/config.json')
  if (APP_ENV === 'production') {
    if (SECRET_KEY === 'local-only-crm-development' || Array.from(SECRET_KEY).length < 50) {
      throw new ImproperlyConfigured('Set a private CRM_SECRET_KEY of at least 50 characters.')
    }
    if (!isFile(CRM_BRIDGE_SIGNING_CONFIG)) throw new ImproperlyConfigured('Production requires CRM session bridge signing config.')
    try {
      const signing = JSON.parse(readFileSync(CRM_BRIDGE_SIGNING_CONFIG, 'utf8'))
      if (typeof signing.key_id !== 'string' || !signing.key_id) throw new Error()
      const key = createPrivateKey(readFileSync(signing.private_key_path))
      if (key.asymmetricKeyType !== 'ed25519') throw new Error()
    } catch {
      throw new ImproperlyConfigured('Invalid CRM session bridge signing key configuration.')
    }
  }
  const ALLOWED_HOSTS = get('CRM_ALLOWED_HOSTS', 'localhost,127.0.0.1,crm-backend,testserver').split(',')
  const MRERP_CONTEXT_URL = get('MRERP_CONTEXT_URL', 'http://127.0.0.1:8000/api/v1/integrations/crm/context/')
  let parsed
  try { parsed = urlsplit(MRERP_CONTEXT_URL) } catch { throw new ImproperlyConfigured('Set a fixed MRERP context URL without credentials or query.') }
  if (!['http', 'https'].includes(parsed.scheme) || parsed.username || parsed.password || parsed.query || parsed.fragment || parsed.path !== '/api/v1/integrations/crm/context/') {
    throw new ImproperlyConfigured('Set a fixed MRERP context URL without credentials or query.')
  }
  const DATABASES: CrmSettings['DATABASES'] = get('CRM_DB_ENGINE', 'postgres') === 'sqlite'
    ? { default: { ENGINE: 'django.db.backends.sqlite3', NAME: get('CRM_SQLITE_PATH', join(base_dir, 'crm.sqlite3')) } }
    : { default: { ENGINE: 'django.db.backends.postgresql', NAME: get('CRM_DB_NAME', 'mrecrm'), USER: get('CRM_DB_USER', 'mrecrm'), PASSWORD: get('CRM_DB_PASSWORD', ''), HOST: get('CRM_DB_HOST', '127.0.0.1'), PORT: get('CRM_DB_PORT', '5432') } }
  const CRM_REPORT_CACHE_ENABLED = get('CRM_REPORT_CACHE_ENABLED', 'false').toLowerCase() === 'true'
  let CACHES: CrmSettings['CACHES']
  if (CRM_REPORT_CACHE_ENABLED) {
    const location = env.CRM_REPORT_CACHE_URL
    if (location === undefined) throw new Error("KeyError: 'CRM_REPORT_CACHE_URL'")
    CACHES = { default: { BACKEND: 'django.core.cache.backends.redis.RedisCache', LOCATION: location, KEY_PREFIX: 'mrecrm-reports' } }
  }
  if (APP_ENV === 'production') {
    if (!env.CRM_REDIS_URL) throw new ImproperlyConfigured('Production requires shared Redis for service replay protection.')
    CACHES = CACHES ?? { default: { BACKEND: 'django.core.cache.backends.locmem.LocMemCache' } }
    CACHES.security = { BACKEND: 'django.core.cache.backends.redis.RedisCache', LOCATION: env.CRM_REDIS_URL, KEY_PREFIX: 'mrecrm-security' }
  }
  const CELERY_BEAT_SCHEDULE: CrmSettings['CELERY_BEAT_SCHEDULE'] = { 'crm-source-retention': { task: 'crm_domain.purge_sources', schedule: 86400.0 } }
  CELERY_BEAT_SCHEDULE['crm-continue-insights'] = { task: 'crm_domain.dispatch_collections', schedule: 10.0 }
  CELERY_BEAT_SCHEDULE['crm-daily-schedules'] = { task: 'crm_domain.run_schedules', schedule: 60.0 }
  CELERY_BEAT_SCHEDULE['crm-webcake-inbox'] = { task: 'crm_domain.process_webcake_receipts', schedule: 15.0 }
  CELERY_BEAT_SCHEDULE['crm-api-quota'] = { task: 'crm_domain.sample_api_quota', schedule: 60.0 } // ADR-0144
  return {
    BASE_DIR: base_dir, APP_ENV, DEBUG: false,
    MRERP_SESSION_COOKIE_NAME: get('MRERP_SESSION_COOKIE_NAME', 'sessionid'),
    MRERP_CSRF_COOKIE_NAME: get('MRERP_CSRF_COOKIE_NAME', 'csrftoken'),
    SECRET_KEY, CRM_BRIDGE_SIGNING_CONFIG, ALLOWED_HOSTS, MRERP_CONTEXT_URL, DATABASES,
    TIME_ZONE: 'Asia/Ho_Chi_Minh', USE_TZ: true,
    FACEBOOK_READER_CA: '/run/reader-client/ca.crt', FACEBOOK_READER_CERT: '/run/reader-client/client.crt',
    FACEBOOK_READER_KEY: '/run/reader-client/client.key', FACEBOOK_CONFIG_DESIGNATION: '/run/facebook-configurator.json',
    FACEBOOK_API_VERSION: get('FACEBOOK_API_VERSION', 'v26.0'),
    LANGUAGE_CODE: 'vi',
    MEDIA_ROOT: get('CRM_MEDIA_ROOT', join(base_dir, 'media')),
    DATA_UPLOAD_MAX_MEMORY_SIZE: 11 * 1024 * 1024,
    CELERY_BROKER_URL: get('CRM_REDIS_URL', 'redis://127.0.0.1:6380/0'),
    CRM_REPORT_CACHE_ENABLED, CACHES, CELERY_BEAT_SCHEDULE,
    RANKING_SYNC_KEYS: get('CRM_RANKING_SYNC_KEYS', '/run/ranking-sync/public.json'),
    FACEBOOK_COMBINED_READ: get('FACEBOOK_COMBINED_READ', '0') === '1',
    WEBCAKE_TEST_CONFIG: get('WEBCAKE_TEST_CONFIG', '/run/webcake-test/config.json'),
    WEBCAKE_SYNC_CONFIG: get('WEBCAKE_SYNC_CONFIG', '/run/webcake-sync/config.json'),
    WEBCAKE_HISTORY_CONFIG: get('WEBCAKE_HISTORY_CONFIG', '/run/webcake-history/config.json'),
    WEBCAKE_SWEEP_KEYS_DIR: get('WEBCAKE_SWEEP_KEYS_DIR', '/run/webcake-sweep-keys'),
    POS_KEYS_DIR: get('POS_KEYS_DIR', '/run/pos-keys'),
    WEBCAKE_BUFFER_REJECTED: get('WEBCAKE_BUFFER_REJECTED', '/run/webcake-buffer-rejected'),
  }
}

/** The platform CrmConfig for these settings; `extra` holds the environment plus CRM_MEDIA_ROOT (settings.MEDIA_ROOT). */
export function crm_config(settings: CrmSettings, env: Env = process.env): CrmConfig {
  return {
    env: settings.APP_ENV, contextUrl: settings.MRERP_CONTEXT_URL,
    mrerpSessionCookieName: settings.MRERP_SESSION_COOKIE_NAME, mrerpCsrfCookieName: settings.MRERP_CSRF_COOKIE_NAME,
    bridgeSigningConfigPath: settings.CRM_BRIDGE_SIGNING_CONFIG, contextEnrichers: [],
    extra: { ...env, CRM_MEDIA_ROOT: settings.MEDIA_ROOT },
  }
}
