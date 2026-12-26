// Port of config/wsgi.py: builds the ERP application (gunicorn config.wsgi:application -> Fastify app).
// Same environment variables as config/settings.py; services/erp-api can call get_wsgi_application() and listen.
import { type App, type Db, type DjangoCache, connectPostgres, createApp, memoryCache, redisCache, runWith, sessionAuthentication } from '@mrerp/core'
import { runCalendarReminders } from '../calendar_domain/store.js'
import { runTaskDeadlineReminders, runTodoReminders } from '../taskboard_domain/urls.js'
import { api_exception_handler } from './exceptions.js'
import { erp_middleware } from './middleware.js'
import { type Env, type ErpSettings, core_settings, erp_config, load_settings } from './settings.js'
import { register } from './urls.js'
import { post_due_late_fines } from '../rewards_domain/late_fines.js'
import { send_pending } from '../push_domain/service.js'
import { purge_stories, vanish_due } from '../chat_domain/fade.js'
import { fire_chat_reminders } from '../chat_domain/more.js'
import { purge_old_files } from '../chat_domain/views.js'

export async function get_wsgi_application(env: Env = process.env, o: { reminders?: boolean } = {}): Promise<App> {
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
  const app = build_application(s, db, cache, env)
  if (o.reminders) start_reminders({ db, cache, config: erp_config(s, cache, env) })
  return app
}

/**
 * ADR-0145: calendar and task due-soon reminders every 60 s (the ERP worker and beat are off in production).
 * Each pass takes an advisory lock, so two API processes never send twice; a failed pass never stops the API.
 */
function start_reminders(rt: Parameters<typeof runWith>[0]): void {
  const pass = async () => {
    // ADR-0171: also adds a finished month's late fines to Quỹ trà sữa (one cheap query when nothing is due).
    for (const run of [runCalendarReminders, runTaskDeadlineReminders, runTodoReminders, post_due_late_fines, fire_chat_reminders, vanish_due, purge_stories]) {
      try { await runWith(rt, () => run()) } catch (e) { console.error('reminder pass failed', run.name, e instanceof Error ? e.message : e) }
    }
  }
  setInterval(pass, 60_000).unref()
  // ADR-0194: chat files past their keeping time leave the disk (one cheap query when nothing is due).
  setInterval(() => { runWith(rt, () => purge_old_files()).catch(e => console.error('chat purge failed', e instanceof Error ? e.message : e)) }, 3_600_000).unref()
  // ADR-0184: phones hear of a notification within seconds. One pass at a time; a slow Apple / Google only delays the next.
  let sending = false
  setInterval(async () => {
    if (sending) return
    sending = true
    try { await runWith(rt, () => send_pending()) } catch (e) { console.error('push pass failed', e instanceof Error ? e.message : e) } finally { sending = false }
  }, 3_000).unref()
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
