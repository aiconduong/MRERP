// Port of config/wsgi.py: builds the ERP application (gunicorn config.wsgi:application -> Fastify app).
// Same environment variables as config/settings.py; services/erp-api can call get_wsgi_application() and listen.
import { type App, type Db, type DjangoCache, connectPostgres, createApp, memoryCache, redisCache, sessionAuthentication } from '@mrerp/core'
import { api_exception_handler } from './exceptions.js'
import { erp_middleware } from './middleware.js'
import { type Env, type ErpSettings, core_settings, erp_config, load_settings } from './settings.js'
import { register } from './urls.js'

export async function get_wsgi_application(env: Env = process.env): Promise<App> {
  const s = load_settings(env)
  if (s.DATABASES.default.ENGINE !== 'django.db.backends.postgresql') {
    throw new Error('The Node ERP backend runs on PostgreSQL only (MRERP_DB_ENGINE=postgres).')
  }
  const d = s.DATABASES.default
  const db = connectPostgres(`postgres://${encodeURIComponent(d.USER ?? '')}:${encodeURIComponent(d.PASSWORD ?? '')}@${d.HOST}:${d.PORT}/${d.NAME}`, Number(env.NODE_DB_POOL ?? 10))
  let cache
  if (s.REDIS_URL) {
    const { Redis } = await import('ioredis')
    cache = redisCache(new Redis(s.REDIS_URL), s.CACHE_KEY_PREFIX)
  } else {
    cache = memoryCache()
  }
  return build_application(s, db, cache, env)
}

/**
 * The application for given settings, database and cache: settings.MIDDLEWARE, the ERP exception handler, a runtime
 * (cache, config) for currentCache()/currentConfig() inside views, and the full urls.py map.
 */
export function build_application(s: ErpSettings, db: Db, cache: DjangoCache, env: Env = process.env): App {
  const config = erp_config(s, cache, env)
  const app = createApp({
    settings: core_settings(s), db, middleware: erp_middleware(config), authenticate: sessionAuthentication,
    errorBody: api_exception_handler, runtime: { cache, config },
  })
  register(app, s)
  return app
}

/** application */
export const application = get_wsgi_application
