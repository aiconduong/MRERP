// CRM API (replaces gunicorn crm_config.wsgi). Environment variables are the same as crm_config/settings.py.
// Database, caches and settings come from the same builder the workers use (crm_settings + crm_config), and views
// run with a runtime (cache, config, enqueue) so currentConfig()/currentCache()/task.delay() work like Django/Celery.
import { Redis } from 'ioredis'
import { Queue } from 'bullmq'
import { createApp } from '@mrerp/core'
import { crmDefaultPermissions, crmErrorBody, crmMiddleware, modules, sessionBridge } from '@mrerp/crm'
import { crm_settings } from '../../../packages/crm/src/config/settings.js'
import { crmProduct } from '../../workers/src/products.js'
import { makeEnqueue, type QueueLike } from '../../workers/src/queue.js'

const env = process.env
const s = crm_settings(env)
if (new URL(s.MRERP_CONTEXT_URL).pathname !== '/api/v1/integrations/crm/context/') throw new Error('Set a fixed MRERP context URL without credentials or query.')
const state = crmProduct(env)
const config = state.config

// Celery .delay() from views (collect_facebook, collect_campaigns, dispatch ...) -> the BullMQ queues the workers consume.
const connection = new Redis(state.brokerUrl, { maxRetriesPerRequest: null })
const queues = new Map<string, Queue>()
const queueFor = (name: string): QueueLike => {
  let q = queues.get(name)
  if (!q) { q = new Queue(name, { connection }); queues.set(name, q) }
  return q as unknown as QueueLike
}

const app = createApp({
  settings: { env: s.APP_ENV, secretKey: s.SECRET_KEY, trustProxyHeaders: false, allowedHosts: s.ALLOWED_HOSTS, csrfTrustedOrigins: [], sessionCookieName: 'crm-no-session', csrfCookieName: 'crm-no-csrf', secureCookies: false },
  db: state.db, middleware: crmMiddleware(config), authenticate: sessionBridge, errorBody: crmErrorBody, defaultPermissions: crmDefaultPermissions,
  runtime: { cache: state.cache, config, enqueue: makeEnqueue(queueFor) },
})
for (const register of modules) register(app, config)
await app.fastify.listen({ host: '0.0.0.0', port: Number(env.PORT ?? 8000) })
