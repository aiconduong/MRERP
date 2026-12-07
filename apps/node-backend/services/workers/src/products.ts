// Per-product process state, built once per process from the same environment variables as Django settings:
// database pool, django.core.cache.cache, settings (runtime config), broker URL and timezone.
import { Redis } from 'ioredis'
import { type Db, type DjangoCache, connectPostgres, memoryCache, redisCache } from '@mrerp/core'
import { crm_config, crm_settings } from '../../../packages/crm/src/config/settings.js'
import { erp_config, load_settings } from '../../../packages/erp/src/config/settings.js'
import type { Product } from './roles.js'
import { CRM_TIMEZONE, ERP_TIMEZONE } from './schedules.js'

type Env = Record<string, string | undefined>

export interface ProductState {
  product: Product
  db: Db & { end?(): Promise<void> }
  cache: DjangoCache
  config: any
  brokerUrl: string
  timezone: string
}

const pgUrl = (d: { NAME: string; USER?: string; PASSWORD?: string; HOST?: string; PORT?: string }) =>
  `postgres://${encodeURIComponent(d.USER ?? '')}:${encodeURIComponent(d.PASSWORD ?? '')}@${d.HOST ?? '127.0.0.1'}:${d.PORT ?? '5432'}/${d.NAME}`

/** crm_config.settings: CACHES['default'] is the report cache when enabled (else LocMem), CACHES['security'] in production. */
export function crmProduct(env: Env = process.env): ProductState {
  const s = crm_settings(env)
  const d = s.DATABASES.default
  if (d.ENGINE !== 'django.db.backends.postgresql') throw new Error('The Node workers support PostgreSQL only (CRM_DB_ENGINE=postgres).')
  const db = connectPostgres(pgUrl(d as any), Number(env.NODE_DB_POOL ?? 10))
  const cache = s.CRM_REPORT_CACHE_ENABLED ? redisCache(new Redis(s.CACHES!.default.LOCATION), 'mrecrm-reports') : memoryCache()
  const security = s.CACHES?.security ? redisCache(new Redis(s.CACHES.security.LOCATION), 'mrecrm-security') : undefined
  const config = { ...crm_config(s, env), ...(security ? { securityCache: security } : {}) }
  return { product: 'crm', db, cache, config, brokerUrl: s.CELERY_BROKER_URL, timezone: CRM_TIMEZONE }
}

/** config.settings: CACHES['default'] is Redis (KEY_PREFIX mrerp-throttle) when MRERP_REDIS_URL is set. */
export function erpProduct(env: Env = process.env): ProductState {
  const s = load_settings(env)
  const d = s.DATABASES.default
  if (d.ENGINE !== 'django.db.backends.postgresql') throw new Error('The Node workers support PostgreSQL only.')
  const db = connectPostgres(pgUrl(d), Number(env.NODE_DB_POOL ?? 10))
  const cache = s.REDIS_URL ? redisCache(new Redis(s.REDIS_URL), s.CACHE_KEY_PREFIX) : memoryCache()
  const config = erp_config(s, cache, env)
  return { product: 'erp', db, cache, config, brokerUrl: s.CELERY_BROKER_URL, timezone: ERP_TIMEZONE }
}
