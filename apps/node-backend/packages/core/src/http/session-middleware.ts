// Django SessionMiddleware + AuthenticationMiddleware.
import { sessionUser } from '../django/auth.js'
import { loadSession } from '../django/session.js'
import type { Middleware } from './app.js'

export const djangoSession: Middleware = async (ctx, next) => {
  const raw = /(?:^|;\s*)([^=;\s]+)=([^;]*)/g
  let key: string | undefined
  for (const m of (ctx.headers.cookie ?? '').matchAll(raw)) if (m[1] === ctx.settings.sessionCookieName && key === undefined) key = m[2].replace(/^"(.*)"$/, '$1')
  ctx.session = await loadSession(ctx.db, key, ctx.settings.secretKey)
  ctx.user = await sessionUser(ctx.db, ctx.session, ctx.settings.secretKey)
  ctx.realUser = ctx.user
  return next()
}
