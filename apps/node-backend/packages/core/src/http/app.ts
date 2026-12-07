// Fastify app that behaves like the Django + DRF stack of MRERP/MRECRM (ADR-0140): same paths, JSON, status
// codes, cookies, CSRF and error payloads. Modules register views with app.view(); products add middleware.
import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import type { Db } from '../db.js'
import { type Runtime, runWith } from '../runtime.js'
import { setFormLists } from './form.js'
import { ANONYMOUS, type RequestUser } from '../django/auth.js'
import { CSRF_COOKIE_AGE, checkCsrf, mask, newSecret, secretFromCookie } from '../django/csrf.js'
import { type Session, saveSession } from '../django/session.js'
import { ApiError, errorPayload, methodNotAllowed, notAuthenticated, parseError, permissionDenied } from './errors.js'

export interface Settings {
  env: string
  secretKey: string
  trustProxyHeaders: boolean
  allowedHosts: string[]
  csrfTrustedOrigins: string[]
  sessionCookieName: string
  csrfCookieName: string
  /** SESSION_COOKIE_SECURE / CSRF_COOKIE_SECURE (production only). */
  secureCookies: boolean
}

export interface UploadedFile { field: string; filename: string; mimetype: string; data: Buffer }

export interface Ctx {
  req: FastifyRequest
  reply: FastifyReply
  db: Db
  settings: Settings
  correlationId: string
  method: string
  path: string
  /** request.get_full_path() */
  fullPath: string
  params: Record<string, string>
  query: Record<string, string>
  /** All values per key (QueryDict.getlist). */
  queryList(key: string): string[]
  data: any
  files: UploadedFile[]
  rawBody: Buffer
  headers: Record<string, string | undefined>
  secure: boolean
  host: string
  absoluteUrl(): string
  session: Session
  /** request.user after products' middleware (view-as may replace it). */
  user: RequestUser
  /** The real logged-in user (differs from user only during view-as). */
  realUser: RequestUser
  /** Django get_token(): masked token; sets the CSRF cookie on the response. */
  csrfToken(): string
  /** Django rotate_token() (on login). */
  rotateCsrf(): void
  /** DRF request.auth (the CRM context dict from ERP). */
  auth?: any
  /** URL kwargs as named in the Django urlconf (same as params). */
  /** Extra response headers. */
  responseHeaders: Record<string, string>
  state: Record<string, any>
}

export type Middleware = (ctx: Ctx, next: () => Promise<Out>) => Promise<Out>

/** A handler result: plain data means 200 JSON (DRF Response(data)). */
export class Out {
  constructor(public status: number, public body: unknown, public headers: Record<string, string> = {}, public kind: 'json' | 'raw' = 'json') {}
}
export const respond = (status: number, body: unknown, headers: Record<string, string> = {}) => new Out(status, body, headers)
export const noContent = () => new Out(204, undefined)
export const rawResponse = (status: number, body: Buffer | string, contentType: string, headers: Record<string, string> = {}) =>
  new Out(status, body, { 'content-type': contentType, ...headers }, 'raw')

export type Handler = (ctx: Ctx) => Promise<unknown> | unknown
/** A DRF permission: throw an ApiError to refuse. */
export type Permission = (ctx: Ctx) => Promise<void> | void
/** rest_framework.permissions.IsAuthenticated */
export const isAuthenticated: Permission = ctx => { if (!ctx.user.isAuthenticated) throw notAuthenticated() }
/** rest_framework.permissions.AllowAny */
export const allowAny: Permission = () => {}
export interface ViewOptions {
  /** DRF authentication_classes: 'session' (default) or 'none' (e.g. LoginView, public endpoints). */
  auth?: 'session' | 'none'  // 'session' = the product's authenticate()
  /** DRF permission_classes: 'authenticated' (default) or 'any' (AllowAny). */
  permission?: 'authenticated' | 'any'
  /** Per-view authentication_classes override (e.g. RewardsSessionBridge, service keys, webhook tokens). */
  authenticate?: (ctx: Ctx) => Promise<void>
  /** Per-view permission_classes override; replaces the app defaults when given. */
  permissions?: Permission[]
  /** Django @csrf_protect: full CSRF check even for anonymous requests. */
  csrfProtect?: boolean
  /** Django @ensure_csrf_cookie. */
  ensureCsrfCookie?: boolean
}
export type Methods = Partial<Record<'get' | 'post' | 'put' | 'patch' | 'delete', Handler>>
/** A ported DRF view class (class FooView(APIView)) -> export const FooView = defineView({ get, post }, { permissions }). */
export interface ViewDef { methods: Methods; options?: ViewOptions }
export const defineView = (methods: Methods, options?: ViewOptions): ViewDef => ({ methods, options })

export interface AppOptions {
  /**
   * DRF authentication for views with auth 'default'. ERP: SessionAuthentication (CSRF for active users).
   * CRM: the MRERP session bridge. Throw an ApiError to refuse; leave ctx.user anonymous to continue unauthenticated.
   */
  authenticate?: (ctx: Ctx) => Promise<void>
  /** Exception handler body (ERP config.exceptions vs CRM crm_domain.exceptions). Defaults to the ERP format. */
  errorBody?: (e: ApiError, ctx: Ctx) => unknown
  /** DEFAULT_PERMISSION_CLASSES (default: IsAuthenticated). */
  defaultPermissions?: Permission[]
  settings: Settings
  db: Db
  /** Runs before every view (session/user loading, product middleware), in order. */
  middleware: Middleware[]
  logger?: boolean
  /** Extra runtime for currentDb()/currentCache()/currentConfig() inside views (db is always o.db). */
  runtime?: Omit<Runtime, 'db'>
}

export interface App {
  fastify: FastifyInstance
  view(path: string, methods: Methods, opts?: ViewOptions): void
  /** urls.py path(route, FooView.as_view()) */
  mount(path: string, def: ViewDef): void
}

const DJANGO_404 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>Not Found</title>\n</head>\n<body>\n  <h1>Not Found</h1><p>The requested resource was not found on this server.</p>\n</body>\n</html>\n'
const DJANGO_500 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>Server Error (500)</title>\n</head>\n<body>\n  <h1>Server Error (500)</h1><p></p>\n</body>\n</html>\n'
const DJANGO_400 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>Bad Request (400)</title>\n</head>\n<body>\n  <h1>Bad Request (400)</h1><p></p>\n</body>\n</html>\n'
const CSRF_403 = '<!doctype html>\n<html lang="en">\n<head>\n  <title>403 Forbidden</title>\n</head>\n<body>\n  <h1>403 Forbidden</h1><p>CSRF verification failed. Request aborted.</p>\n</body>\n</html>\n'

/** DRF JSONRenderer: compact, ensure_ascii=False, U+2028/2029 escaped. */
export function renderJson(body: unknown): string {
  const bs = String.fromCharCode(92)
  return JSON.stringify(body).replace(new RegExp(String.fromCharCode(0x2028), 'g'), bs + 'u2028').replace(new RegExp(String.fromCharCode(0x2029), 'g'), bs + 'u2029')
}

function httpDate(ms: number) { return new Date(ms).toUTCString().replace(/GMT$/, 'GMT') }

function cookie(name: string, value: string, o: { maxAge?: number; httpOnly?: boolean; secure: boolean }) {
  const parts = [`${name}=${value}`]
  if (o.maxAge !== undefined) parts.push(`expires=${httpDate(Date.now() + o.maxAge * 1000)}`)
  if (o.httpOnly) parts.push('HttpOnly')
  if (o.maxAge !== undefined) parts.push(`Max-Age=${o.maxAge}`)
  parts.push('Path=/', 'SameSite=Lax')
  if (o.secure) parts.push('Secure')
  return parts.join('; ')
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim()
    if (k && !(k in out)) out[k] = v.replace(/^"(.*)"$/, '$1')
  }
  return out
}

/** Django path converters -> Fastify params; the converter is re-checked in the handler wrapper. */
function convertPath(path: string): { route: string; checks: [string, RegExp][] } {
  const checks: [string, RegExp][] = []
  const route = path.replace(/<(?:(\w+):)?(\w+)>/g, (_, conv: string | undefined, name: string) => {
    const re = conv === 'uuid' ? /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/ : conv === 'int' ? /^[0-9]+$/ : conv === 'slug' ? /^[-a-zA-Z0-9_]+$/ : conv === 'path' ? /^.+$/ : /^[^/]+$/
    checks.push([name, re])
    return conv === 'path' ? '*' : `:${name}`
  })
  return { route, checks }
}

export function createApp(o: AppOptions): App {
  const fastify = Fastify({ logger: o.logger ?? false, bodyLimit: 30 * 1024 * 1024, trustProxy: false, ignoreTrailingSlash: false })
  const s = o.settings

  // Keep the raw body (service signatures hash it) and parse like DRF: JSON, form, multipart; empty body -> {}.
  fastify.removeAllContentTypeParsers()
  fastify.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))

  const registered = new Map<string, Set<string>>()

  async function run(req: FastifyRequest, reply: FastifyReply, path: string, methods: Methods, opts: ViewOptions, checks: [string, RegExp][]) {
    const correlationId = randomUUID()
    const rawBody: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
    const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v]))
    const host = headers.host ?? ''
    const secure = s.trustProxyHeaders && headers['x-forwarded-proto'] === 'https'
    const url = new URL(req.url, 'http://x')
    const cookies = parseCookies(headers.cookie)
    let csrfSecret = secretFromCookie(cookies[s.csrfCookieName])
    let csrfNeedsUpdate = false
    const send = (out: Out, ctx?: Ctx) => finish(out, ctx)

    const hostName = host.replace(/:\d+$/, '')
    if (s.allowedHosts.length && !s.allowedHosts.includes(hostName) && !s.allowedHosts.includes('*')) {
      return reply.code(400).type('text/html; charset=utf-8').send(DJANGO_400)
    }

    const ctx: Ctx = {
      req, reply, db: o.db, settings: s, correlationId, method: req.method, path: url.pathname,
      fullPath: url.pathname + url.search, params: {}, query: {}, queryList: k => url.searchParams.getAll(k),
      data: {}, files: [], rawBody, headers, secure, host,
      absoluteUrl: () => `${secure ? 'https' : 'http'}://${host}${url.pathname}${url.search}`,
      session: undefined as any, user: ANONYMOUS, realUser: ANONYMOUS,
      csrfToken: () => { if (!csrfSecret) csrfSecret = newSecret(); csrfNeedsUpdate = true; return mask(csrfSecret) },
      rotateCsrf: () => { csrfSecret = newSecret(); csrfNeedsUpdate = true },
      responseHeaders: {}, state: {},
    }
    for (const [k, v] of url.searchParams) ctx.query[k] = v // QueryDict.get returns the last value
    ctx.params = Object.fromEntries(Object.entries((req.params ?? {}) as Record<string, string>).map(([k, v]) => [k === '*' ? (checks.find(c => c[1].source === '^.+$')?.[0] ?? k) : k, v]))

    async function finish(out: Out, c?: Ctx): Promise<FastifyReply> {
      const h: Record<string, string> = { 'x-correlation-id': correlationId, 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'cross-origin-opener-policy': 'same-origin', 'x-frame-options': 'DENY', ...(c?.responseHeaders ?? {}), ...out.headers }
      const setCookies: string[] = []
      if (c?.session) {
        const sess = c.session
        h['vary'] = h['vary'] ? `${h['vary']}, Cookie` : 'Accept, Cookie'
        // Django SessionMiddleware.process_response.
        if (cookies[s.sessionCookieName] !== undefined && sess.isEmpty()) {
          setCookies.push(`${s.sessionCookieName}=""; expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/; SameSite=Lax`)
        } else if (sess.modified && !sess.isEmpty() && out.status < 500) {
          await saveSession(o.db, sess, s.secretKey)
          setCookies.push(cookie(s.sessionCookieName, sess.key!, { maxAge: sess.expiryAge(), httpOnly: true, secure: s.secureCookies }))
        }
      }
      if (csrfNeedsUpdate && csrfSecret) setCookies.push(cookie(s.csrfCookieName, csrfSecret, { maxAge: CSRF_COOKIE_AGE, secure: s.secureCookies }))
      reply.code(out.status)
      for (const [k, v] of Object.entries(h)) reply.header(k, v)
      if (setCookies.length) reply.header('set-cookie', setCookies)
      if (out.status === 204 || out.body === undefined) return reply.send()
      if (out.kind === 'raw') return reply.send(out.body)
      reply.header('content-type', 'application/json')
      return reply.send(renderJson(out.body))
    }

    try {
      for (const [name, re] of checks) {
        const v = ctx.params[name]
        if (v === undefined || !re.test(v)) return reply.code(404).type('text/html; charset=utf-8').send(DJANGO_404)
      }
      // Body parsing (DRF parsers).
      const type = (headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
      if (rawBody.length) {
        if (type === 'application/json') {
          try { ctx.data = JSON.parse(rawBody.toString('utf8')) } catch (e) { throw parseError(`JSON parse error - ${(e as Error).message}`) }
        } else if (type === 'application/x-www-form-urlencoded') {
          const f = new URLSearchParams(rawBody.toString('utf8')); ctx.data = {}
          const lists: Record<string, string[]> = {}
          for (const [k, v] of f) { ctx.data[k] = v; (lists[k] ??= []).push(v) }
          setFormLists(ctx.data, lists)
        } else if (type === 'multipart/form-data') {
          const parsed = await parseMultipart(rawBody, headers['content-type']!)
          ctx.data = parsed.fields; ctx.files = parsed.files
          setFormLists(ctx.data, parsed.lists)
        }
      }
      const handler = methods[req.method.toLowerCase() as keyof Methods]
      const chain = [...o.middleware]
      const invoke = async (): Promise<Out> => {
        // DRF APIView.initial: authentication (SessionAuthentication enforces CSRF for active users), permissions.
        if (opts.csrfProtect) {
          const reason = csrfReason(ctx, cookies)
          if (reason) return new Out(403, CSRF_403, { 'content-type': 'text/html; charset=utf-8' }, 'raw')
        }
        // DRF APIView.dispatch runs initial() (authentication, permissions) before picking the method handler,
        // so an unauthenticated request to a method the view lacks gets 401/403, not 405.
        const authMode = opts.auth ?? 'session'
        // DRF request.user: anonymous for views without authentication classes.
        if (opts.authenticate) { ctx.user = ANONYMOUS; await opts.authenticate(ctx) }
        else if (authMode === 'none') ctx.user = ANONYMOUS
        else if (o.authenticate) await o.authenticate(ctx)
        const perms = opts.permissions ?? (opts.permission === 'any' ? [allowAny] : opts.permission === 'authenticated' ? [isAuthenticated] : (o.defaultPermissions ?? [isAuthenticated]))
        for (const p of perms) await p(ctx)
        if (!handler) {
          if (req.method === 'OPTIONS') return new Out(200, { name: '', description: '', renders: ['application/json', 'text/html'], parses: ['application/json', 'application/x-www-form-urlencoded', 'multipart/form-data'] })
          throw methodNotAllowed(req.method)
        }
        if (opts.ensureCsrfCookie) ctx.csrfToken()
        const result = await handler(ctx)
        return result instanceof Out ? result : new Out(200, result)
      }
      const next = async (i: number): Promise<Out> => (i < chain.length ? chain[i](ctx, () => next(i + 1)) : invoke())
      let out: Out
      try { out = await next(0) } catch (e) { out = toOut(e, ctx) }
      if (handler || req.method === 'OPTIONS') out.headers['allow'] ??= [...(registered.get(path) ?? [])].join(', ')
      return await send(out, ctx)
    } catch (e) {
      return send(toOut(e, ctx), ctx)
    }

    function toOut(e: unknown, c: Ctx): Out {
      if (e instanceof ApiError) return new Out(e.status, o.errorBody ? o.errorBody(e, c) : errorPayload(e, c.correlationId), e.headers)
      fastify.log.error(e)
      console.error(e)
      return new Out(500, DJANGO_500, { 'content-type': 'text/html; charset=utf-8' }, 'raw')
    }
  }

  function csrfReason(ctx: Ctx, cookies: Record<string, string> = parseCookies(ctx.headers.cookie)): string | null {
    return checkCsrf({
      method: ctx.method, secure: ctx.secure, host: ctx.host, origin: ctx.headers.origin, referer: ctx.headers.referer,
      cookie: cookies[s.csrfCookieName], headerToken: ctx.headers['x-csrftoken'],
      formToken: typeof ctx.data?.csrfmiddlewaretoken === 'string' ? ctx.data.csrfmiddlewaretoken : undefined,
      trustedOrigins: s.csrfTrustedOrigins,
    })
  }

  fastify.setNotFoundHandler((req, reply) => {
    const url = new URL(req.url, 'http://x')
    // Django CommonMiddleware APPEND_SLASH for GET/HEAD.
    if ((req.method === 'GET' || req.method === 'HEAD') && !url.pathname.endsWith('/') && fastify.hasRoute({ url: url.pathname + '/', method: 'GET' })) {
      return reply.code(301).header('location', url.pathname + '/' + url.search).send()
    }
    return reply.code(404).type('text/html; charset=utf-8').send(DJANGO_404)
  })

  const app: App = {
    fastify,
    mount(path, def) { app.view(path, def.methods, def.options) },
    view(path, methods, opts = {}) {
      const { route, checks } = convertPath(path)
      const allowed = new Set(Object.keys(methods).map(m => m.toUpperCase()))
      if (allowed.has('GET')) allowed.add('HEAD')
      allowed.add('OPTIONS')
      registered.set(path, allowed)
      const handler = (req: FastifyRequest, reply: FastifyReply) => runWith({ ...o.runtime, db: o.db }, () => run(req, reply, path, methods, opts, checks))
      fastify.route({ method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'], url: route, handler })
    },
  }
  return app
}

/** DRF SessionAuthentication: an active session user must pass Django's CSRF check on unsafe methods. */
export async function sessionAuthentication(ctx: Ctx): Promise<void> {
  if (!ctx.user.isAuthenticated) return
  const s = ctx.settings
  const cookies = parseCookies(ctx.headers.cookie)
  const reason = checkCsrf({
    method: ctx.method, secure: ctx.secure, host: ctx.host, origin: ctx.headers.origin, referer: ctx.headers.referer,
    cookie: cookies[s.csrfCookieName], headerToken: ctx.headers['x-csrftoken'],
    formToken: typeof ctx.data?.csrfmiddlewaretoken === 'string' ? ctx.data.csrfmiddlewaretoken : undefined,
    trustedOrigins: s.csrfTrustedOrigins,
  })
  if (reason) throw permissionDenied(`CSRF Failed: ${reason}`)
}

/** Minimal multipart/form-data parser (DRF MultiPartParser): text fields and files. */
async function parseMultipart(body: Buffer, contentType: string): Promise<{ fields: Record<string, any>; files: UploadedFile[]; lists: Record<string, string[]> }> {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType)
  if (!m) throw parseError('Multipart form parse error - Invalid boundary in multipart: None')
  const boundary = Buffer.from('--' + (m[1] ?? m[2]).trim())
  const fields: Record<string, any> = {}, files: UploadedFile[] = [], lists: Record<string, string[]> = {}
  let pos = body.indexOf(boundary)
  while (pos >= 0) {
    const start = pos + boundary.length
    if (body.slice(start, start + 2).toString() === '--') break
    const next = body.indexOf(boundary, start)
    if (next < 0) break
    const part = body.slice(start + 2, next - 2)
    const sep = part.indexOf('\r\n\r\n')
    const head = part.slice(0, sep).toString('utf8'), data = part.slice(sep + 4)
    const name = /name="([^"]*)"/i.exec(head)?.[1] ?? ''
    const filename = /filename="([^"]*)"/i.exec(head)?.[1]
    const type = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1]?.trim() ?? '' // Django: empty when the part has no Content-Type; callers guess from the file name
    if (filename !== undefined) files.push({ field: name, filename, mimetype: type, data })
    else { const v = data.toString('utf8'); fields[name] = v; (lists[name] ??= []).push(v) }
    pos = next
  }
  return { fields, files, lists }
}
