// CPython urllib.parse stand-ins (3.12): urlsplit (+ hostname/username/password/port of SplitResult),
// urlunsplit, unquote (errors='replace') and parse_qs / parse_qsl with max_num_fields.
// Plus truthy(): Python truthiness for JSON-like values.

export class PyValueError extends Error {
  constructor(msg: string) { super(msg); this.name = 'ValueError' }
}

/** bool(x) for JSON-like values (None, False, 0, '', [], {} are falsy). */
export function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '' || Number.isNaN(v)) return false
  if (typeof v === 'bigint') return v !== 0n
  if (Array.isArray(v)) return v.length > 0
  if (v instanceof Map || v instanceof Set) return v.size > 0
  if (typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) return Object.keys(v as object).length > 0
  return true
}

const SCHEME_CHARS = /^[A-Za-z0-9+\-.]+$/

export interface SplitResult {
  scheme: string
  netloc: string
  path: string
  query: string
  fragment: string
  hostname: string | null
  username: string | null
  password: string | null
}

/** urllib.parse.urlsplit(url) (allow_fragments=True). Raises PyValueError on an invalid bracketed netloc. */
export function urlsplit(input: string, scheme = ''): SplitResult {
  // WHATWG C0 control or space stripped on the left; tabs/newlines removed anywhere.
  let url = input.replace(/^[\x00-\x20]+/, '').replace(/[\t\r\n]/g, '')
  scheme = scheme.replace(/[\t\r\n]/g, '')
  let netloc = '', query = '', fragment = ''
  const i = url.indexOf(':')
  if (i > 0 && /^[A-Za-z]/.test(url[0]) && SCHEME_CHARS.test(url.slice(0, i))) {
    scheme = url.slice(0, i).toLowerCase()
    url = url.slice(i + 1)
  }
  if (url.slice(0, 2) === '//') {
    let delim = url.length
    for (const c of '/?#') {
      const w = url.indexOf(c, 2)
      if (w >= 0) delim = Math.min(delim, w)
    }
    netloc = url.slice(2, delim)
    url = url.slice(delim)
    if ((netloc.includes('[') && !netloc.includes(']')) || (netloc.includes(']') && !netloc.includes('['))) {
      throw new PyValueError('Invalid IPv6 URL')
    }
  }
  const h = url.indexOf('#')
  if (h >= 0) { fragment = url.slice(h + 1); url = url.slice(0, h) }
  const q = url.indexOf('?')
  if (q >= 0) { query = url.slice(q + 1); url = url.slice(0, q) }
  // SplitResult properties
  const at = netloc.lastIndexOf('@')
  const userinfo = at >= 0 ? netloc.slice(0, at) : null
  const hostinfo = at >= 0 ? netloc.slice(at + 1) : netloc
  let username: string | null = null, password: string | null = null
  if (userinfo !== null) {
    const c = userinfo.indexOf(':')
    if (c >= 0) { username = userinfo.slice(0, c); password = userinfo.slice(c + 1) } else username = userinfo
  }
  let host: string
  if (hostinfo.startsWith('[')) {
    const end = hostinfo.indexOf(']')
    host = end >= 0 ? hostinfo.slice(1, end) : hostinfo.slice(1)
  } else {
    const c = hostinfo.indexOf(':')
    host = c >= 0 ? hostinfo.slice(0, c) : hostinfo
  }
  const hostname = host ? (host.includes('%') ? host.split('%')[0].toLowerCase() + '%' + host.split('%').slice(1).join('%') : host.toLowerCase()) : null
  return { scheme, netloc, path: url, query, fragment, hostname, username, password }
}

const USES_NETLOC = new Set(['', 'ftp', 'http', 'gopher', 'nntp', 'telnet', 'imap', 'wais', 'file', 'mms', 'https', 'shttp', 'snews', 'prospero', 'rtsp', 'rtsps', 'rtspu', 'rsync', 'svn', 'svn+ssh', 'sftp', 'nfs', 'git', 'git+ssh', 'ws', 'wss', 'itms-services'])

/** urllib.parse.urlunsplit((scheme, netloc, path, query, fragment)) */
export function urlunsplit([scheme, netloc, path, query, fragment]: [string, string, string, string, string]): string {
  let url = path
  if (netloc) {
    if (url && url[0] !== '/') url = '/' + url
    url = '//' + netloc + url
  } else if (url.slice(0, 2) === '//') {
    url = '//' + url
  } else if (scheme && USES_NETLOC.has(scheme) && (!url || url[0] === '/')) {
    url = '//' + url
  }
  if (scheme) url = scheme + ':' + url
  if (query) url = url + '?' + query
  if (fragment) url = url + '#' + fragment
  return url
}

/** urllib.parse.unquote(s, errors='replace') */
export function unquote(s: string): string {
  if (!s.includes('%')) return s
  const bytes: number[] = []
  const enc = new TextEncoder()
  for (let i = 0; i < s.length;) {
    if (s[i] === '%' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) {
      bytes.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 3; continue
    }
    const cp = s.codePointAt(i)!
    const ch = String.fromCodePoint(cp)
    bytes.push(...enc.encode(ch)); i += ch.length
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes))
}

/** urllib.parse.parse_qsl(qs, keep_blank_values=False, strict_parsing=False, max_num_fields=..., separator='&') */
export function parse_qsl(qs: string, { keep_blank_values = false, max_num_fields = null as number | null } = {}): [string, string][] {
  if (max_num_fields !== null) {
    const num = qs ? 1 + qs.split('&').length - 1 : 0
    if (max_num_fields < num) throw new PyValueError('Max number of fields exceeded')
  }
  const r: [string, string][] = []
  for (const nameValue of qs.split('&')) {
    if (!nameValue) continue
    const eq = nameValue.indexOf('=')
    const nv = eq >= 0 ? [nameValue.slice(0, eq), nameValue.slice(eq + 1)] : [nameValue]
    if (nv.length !== 2) {
      if (keep_blank_values) nv.push('')
      else continue
    }
    if (nv[1].length || keep_blank_values) {
      r.push([unquote(nv[0].replace(/\+/g, ' ')), unquote(nv[1].replace(/\+/g, ' '))])
    }
  }
  return r
}

/** urllib.parse.parse_qs: {name: [values]} in first-seen key order. */
export function parse_qs(qs: string, opts: { keep_blank_values?: boolean; max_num_fields?: number | null } = {}): Record<string, string[]> {
  const out: Record<string, string[]> = Object.create(null)
  for (const [k, v] of parse_qsl(qs, opts as any)) (out[k] ??= []).push(v)
  return out
}

/** Characters str.isspace() accepts (str.strip() with no argument). */
export const PY_SPACE = '\t\n\x0b\x0c\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000'
const STRIP = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, 'g')
/** str.strip() */
export const pystrip = (s: string): string => s.replace(STRIP, '')
