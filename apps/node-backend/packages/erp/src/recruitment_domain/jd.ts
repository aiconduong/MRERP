// Port of recruitment_domain/jd.py: JD MRECOM documents a recruiter may pick, the JD text and the Lark view link.
import { type RequestUser, currentDb, validationError } from '@mrerp/core'
import { visible_documents } from '../documents_domain/access.js'
import type { JDDocument, RecruitmentJDContent } from './models.js'
import { catalog_entries } from './static_jds.js'

const VIEW_DOCUMENTS = 'documents_domain.view_documents'

/**
 * available_jds(user): visible_documents(user).filter(category='JD MRECOM', scope='company').exclude(external_url='')
 * .order_by('title'). documents_domain.access.visible_documents always includes company-scope documents and, without
 * include_archived, only unarchived ones (with or without view_company_documents), so after the company-scope filter
 * the visible set is exactly the unarchived company documents; visible_documents also requires a valid actor
 * (get_actor_employee). Returned as rows, title order (an empty list for Document.objects.none()).
 */
export async function available_jds(user: RequestUser, o: { pk?: string } = {}): Promise<JDDocument[]> {
  if (!user.hasPerm(VIEW_DOCUMENTS)) return []
  // visible_documents(user) from documents_domain/access.ts, so a change there applies here as in Python.
  const visible = await visible_documents(user as any)
  const params: unknown[] = [...visible.params]
  let extra = ''
  if (o.pk !== undefined) { params.push(o.pk); extra = ` AND d.uuid = $${params.length}` }
  const r = await currentDb().query<JDDocument>(
    `SELECT d.uuid, d.title, d.external_url, d.category, d.scope, d.archived_at, d.owner_id FROM documents_domain_document d
     WHERE (${visible.where}) AND d.category = 'JD MRECOM' AND d.scope = 'company' AND NOT (d.external_url = '')${extra}
     ORDER BY d.title`, params)
  return r.rows
}

export async function select_jd(user: RequestUser, document_id: string): Promise<JDDocument> {
  const document = (await available_jds(user, { pk: document_id }))[0]
  if (!document || !document.external_url.startsWith('https://')) {
    throw validationError({ jd_document: 'JD không còn khả dụng hoặc ngoài quyền xem.' })
  }
  return document
}

/** Python truthiness of the catalog "content" value. */
function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false
  if (Array.isArray(v)) return v.length > 0
  if (typeof v === 'object') return Object.keys(v as object).length > 0
  return true
}

export async function jd_content(document: Pick<JDDocument, 'uuid' | 'external_url'>): Promise<string> {
  const prepared = catalog_entries().get(document.external_url)?.content
  if (truthy(prepared)) return prepared as string
  const r = await currentDb().query<Pick<RecruitmentJDContent, 'content'>>(
    'SELECT content FROM recruitment_domain_recruitmentjdcontent WHERE document_id = $1 AND source_url = $2 ORDER BY id LIMIT 1',
    [document.uuid, document.external_url])
  return r.rows[0]?.content || ''
}

// ---------------------------------------------------------------- urllib.parse.urlsplit (the parts used here)

const SCHEME_CHARS = /^[A-Za-z0-9+\-.]+$/

interface Split { scheme: string; netloc: string; path: string; query: string; fragment: string }

function urlsplit(input: string): Split {
  // Leading C0 control/space stripped; ASCII tab and newlines removed (bpo-43882).
  let url = input.replace(/^[\x00-\x20]+/, '').replace(/[\t\r\n]/g, '')
  let scheme = '', netloc = '', query = '', fragment = ''
  const i = url.indexOf(':')
  if (i > 0 && /^[A-Za-z]$/.test(url[0]) && SCHEME_CHARS.test(url.slice(0, i))) {
    scheme = url.slice(0, i).toLowerCase()
    url = url.slice(i + 1)
  }
  if (url.startsWith('//')) {
    let end = url.length
    for (const c of '/?#') { const at = url.indexOf(c, 2); if (at >= 0) end = Math.min(end, at) }
    netloc = url.slice(2, end)
    url = url.slice(end)
    if ((netloc.includes('[') && !netloc.includes(']')) || (netloc.includes(']') && !netloc.includes('['))) throw new Error('Invalid IPv6 URL')
  }
  const h = url.indexOf('#')
  if (h >= 0) { fragment = url.slice(h + 1); url = url.slice(0, h) }
  const q = url.indexOf('?')
  if (q >= 0) { query = url.slice(q + 1); url = url.slice(0, q) }
  return { scheme, netloc, path: url, query, fragment }
}

function userinfo(netloc: string): { username: string | null; password: string | null; hostinfo: string } {
  const at = netloc.lastIndexOf('@')
  if (at < 0) return { username: null, password: null, hostinfo: netloc }
  const info = netloc.slice(0, at)
  const c = info.indexOf(':')
  return { username: c < 0 ? info : info.slice(0, c), password: c < 0 ? null : info.slice(c + 1), hostinfo: netloc.slice(at + 1) }
}

function hostPort(hostinfo: string): { hostname: string | null; port: number | null } {
  let host: string, port: string
  const br = hostinfo.indexOf('[')
  if (br >= 0) {
    const inner = hostinfo.slice(br + 1)
    const close = inner.indexOf(']')
    host = close >= 0 ? inner.slice(0, close) : inner
    const rest = close >= 0 ? inner.slice(close + 1) : ''
    const c = rest.indexOf(':')
    port = c >= 0 ? rest.slice(c + 1) : ''
  } else {
    const c = hostinfo.indexOf(':')
    host = c >= 0 ? hostinfo.slice(0, c) : hostinfo
    port = c >= 0 ? hostinfo.slice(c + 1) : ''
  }
  let portNum: number | null = null
  if (port) {
    if (!/^[0-9]+$/.test(port)) throw new Error(`Port could not be cast to integer value as '${port}'`)
    portNum = Number(port)
    if (portNum > 65535) throw new Error('Port out of range 0-65535')
  }
  if (!host) return { hostname: null, port: portNum }
  const pct = host.indexOf('%')
  const hostname = pct >= 0 ? host.slice(0, pct).toLowerCase() + host.slice(pct) : host.toLowerCase()
  return { hostname, port: portNum }
}

export function original_jd_view_url(url: string): string {
  let host: string, path: string
  try {
    const parts = urlsplit(url)
    const info = userinfo(parts.netloc)
    const hp = hostPort(info.hostinfo)
    host = hp.hostname || ''
    path = parts.path
    if (parts.scheme !== 'https' || !host.endsWith('.larksuite.com')
        || info.username || info.password || (hp.port !== null && hp.port !== 443)
        || !/^\/docx\/[A-Za-z0-9]+$/.test(path)) {
      return ''
    }
  } catch {
    return ''
  }
  return `https://${host}${path}`
}
