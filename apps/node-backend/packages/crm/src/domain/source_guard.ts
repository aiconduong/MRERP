// crm_domain/source_guard.py — ADR-0115: CRM only reads its sources (Webcake, Pancake POS, Facebook, Google).
// It never writes back.
//
// Every call CRM makes to a source host goes through build_opener() / guarded_fetch() from this module. Anything
// but GET to a source host is refused before it leaves the machine. A host that is not a known source (CRM's own
// internal readers) is not this module's concern.
import { httpFetch } from '@mrerp/core'
import { urlsplit } from '../../../core/src/extra/crm-core-urllib.js'

export const SOURCE_HOSTS = new Set([
  'api.webcake.io', 'webcake.io', 'www.webcake.io',
  'pos.pages.fm', 'pages.fm',
  'graph.facebook.com', 'facebook.com', 'www.facebook.com',
  'googleads.googleapis.com', 'sheets.googleapis.com', 'docs.google.com',
  'api.ladipage.com', 'ladipage.com',
])

/** SourceWriteBlocked(PermissionError) */
export class SourceWriteBlocked extends Error {
  constructor(msg = 'source_write_blocked') { super(msg); this.name = 'SourceWriteBlocked' }
}

export function is_source(url: string): boolean {
  const host = (urlsplit(url).hostname || '').toLowerCase()
  return SOURCE_HOSTS.has(host) || [...SOURCE_HOSTS].some(h => host.endsWith('.' + h))
}

/** urllib Request: data present -> POST unless a method is given. */
export interface Request { full_url: string; method?: string | null; data?: unknown }
export const Request = (url: string, { method = null, data = null }: { method?: string | null; data?: unknown } = {}): Request => ({ full_url: url, method, data })
export const get_method = (r: Request): string => (r.method ?? (r.data !== null && r.data !== undefined ? 'POST' : 'GET')).toUpperCase()

/** Refuse anything but a read to a source host. */
export function check(request: Request): Request {
  if (is_source(request.full_url) && (get_method(request) !== 'GET' || (request.data !== null && request.data !== undefined))) {
    throw new SourceWriteBlocked('source_write_blocked') // never the URL: it may carry a key
  }
  return request
}

export interface OpenOptions { headers?: Record<string, string>; timeout?: number; redirect?: RequestRedirect }

/** The opener build_opener() returns: open(request) checks, then fetches through httpFetch(). */
export class _ReadOnlyOpener {
  constructor(private readonly _open: (request: Request, opts: OpenOptions) => Promise<Response>) {}
  async open(request: Request | string, opts: OpenOptions = {}): Promise<Response> {
    const r = typeof request === 'string' ? Request(request) : request
    check(r)
    return this._open(r, opts)
  }
}

const defaultOpen = (r: Request, opts: OpenOptions) => httpFetch(r.full_url, {
  method: get_method(r), headers: opts.headers, redirect: opts.redirect,
  body: r.data === null || r.data === undefined ? undefined : (r.data as any),
  signal: opts.timeout ? AbortSignal.timeout(opts.timeout * 1000) : undefined,
})

/** build_opener(*handlers): handlers do not apply in Node; `{redirect: 'manual'}` in open() replaces NoRedirect. */
export function build_opener(..._handlers: unknown[]): _ReadOnlyOpener {
  return new _ReadOnlyOpener(defaultOpen)
}

/** fetch() with the same guard: what source modules call instead of httpFetch(). */
export async function guarded_fetch(url: string, init: RequestInit = {}): Promise<Response> {
  check(Request(url, { method: init.method ?? null, data: init.body ?? null }))
  return httpFetch(url, init)
}
