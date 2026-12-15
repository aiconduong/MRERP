// ERP API (replaces gunicorn config.wsgi). Environment variables are the same as config/settings.py.
// The app comes from config/wsgi.ts, the port of config.wsgi: the start-up checks of settings.py, settings.MIDDLEWARE
// (with view-as ACTING_ADMIN and the OIDC IdentityMiddleware), the ERP exception handler, the full urls.py map, and a
// runtime (cache, config) so currentCache()/currentConfig() work inside views like django.core.cache and
// django.conf.settings.
import { get_wsgi_application } from '../../../packages/erp/src/config/wsgi.js'

const app = await get_wsgi_application(process.env, { reminders: true })
await app.fastify.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 8000) })
