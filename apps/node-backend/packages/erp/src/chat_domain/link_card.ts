// Tin nhắn, đợt 1: what a link in a message leads to (title, picture, site), read once by the server after the message
// is sent. The address comes from a user, so the request is fenced in: http(s) on the usual ports only, a public address
// only (checked on the very address the connection is made to), a few redirects, a short time and a small page.
import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP } from 'node:net'

export interface Card { url: string; title: string; site: string; image: string; description: string }

const TIMEOUT_MS = 4000
const MAX_BYTES = 300_000
const MAX_REDIRECTS = 3
const LINK = /https?:\/\/[^\s<>"'`]+/i

const inside = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) inside.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 127], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) inside.addSubnet(net, bits, 'ipv6')
/** An address out on the internet: not this machine, not the company's network, not a cloud's own service address. */
export function is_public(address: string): boolean {
  const family = isIP(address)
  if (!family) return false
  if (family === 4) return !inside.check(address, 'ipv4')
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
  if (mapped) return !inside.check(mapped[1], 'ipv4')
  return !/^::ffff:/i.test(address) && !inside.check(address, 'ipv6')
}

/** The first link of a text, without the full stop or bracket that ends the sentence around it. */
export function first_link(text: string): string | null {
  const found = LINK.exec(text)?.[0].replace(/[.,;:!?)\]]+$/, '')
  return found && found.length <= 2000 ? found : null
}

type Page = { html: string } | { next: string } | null
async function get(url: URL): Promise<Page> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.port || url.username || url.password) return null
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const found = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true }).catch(() => [])
  if (!found.length || !found.every(a => is_public(a.address))) return null
  const to = [...found].sort((a, b) => a.family - b.family) // IPv4 first: a server without an IPv6 route fails at once on the other
  return new Promise<Page>(done => {
    const ask = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method: 'GET', timeout: TIMEOUT_MS, headers: { 'user-agent': 'Mozilla/5.0 (compatible; LinkPreview/1.0)', accept: 'text/html,application/xhtml+xml', 'accept-language': 'vi,en;q=0.8' },
      // The connection goes to the address checked above, whatever the name says a moment later.
      lookup: (_name, options, cb) => { if ((options as { all?: boolean }).all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, to); else cb(null, to[0].address, to[0].family) },
    }, res => {
      const status = res.statusCode ?? 0, where = res.headers.location
      if ([301, 302, 303, 307, 308].includes(status) && where) { res.destroy(); try { done({ next: new URL(where, url).href }) } catch { done(null) } return }
      if (status !== 200 || !/^(text\/html|application\/xhtml\+xml)/i.test(res.headers['content-type'] ?? '')) { res.destroy(); done(null); return }
      const parts: Buffer[] = []; let size = 0
      const finish = () => done({ html: Buffer.concat(parts).toString('utf8') })
      res.on('data', (piece: Buffer) => { parts.push(piece); size += piece.length; if (size >= MAX_BYTES) { res.destroy(); finish() } })
      res.on('end', finish); res.on('error', () => done(null))
    })
    const clock = setTimeout(() => ask.destroy(), TIMEOUT_MS) // the whole answer, not only the wait for its first byte
    ask.on('timeout', () => ask.destroy()); ask.on('error', () => done(null)); ask.on('close', () => { clearTimeout(clock); done(null) })
    ask.end()
  })
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const plain = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name: string) => {
  if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? all
  const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
}).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
const cut = (s: string, n: number) => Array.from(s).slice(0, n).join('')

/** The card of a page already read: nothing without a title. */
export function card_of(html: string, url: string): Card | null {
  const head = html.slice(0, MAX_BYTES), metas = new Map<string, string>()
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = /\b(?:property|name)\s*=\s*["']?([\w:.-]+)/i.exec(tag)?.[1].toLowerCase(), value = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
    if (key && value && !metas.has(key)) metas.set(key, plain(value[1] ?? value[2] ?? ''))
  }
  const title = metas.get('og:title') || plain(/<title[^>]*>([^<]*)<\/title>/i.exec(head)?.[1] ?? '')
  if (!title) return null
  const address = new URL(url)
  let image = ''
  const shown = metas.get('og:image') || metas.get('twitter:image')
  if (shown) try { const picture = new URL(shown, address); if (picture.protocol === 'https:' && picture.href.length <= 600) image = picture.href } catch { /* no picture */ }
  return { url, title: cut(title, 200), site: cut(metas.get('og:site_name') || address.hostname.replace(/^www\./, ''), 120), image, description: cut(metas.get('og:description') || metas.get('description') || '', 300) }
}

export async function read_card(link: string): Promise<Card | null> {
  let url: URL
  try { url = new URL(link) } catch { return null }
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const page = await get(url)
    if (!page) return null
    if ('html' in page) return card_of(page.html, link)
    try { url = new URL(page.next) } catch { return null }
  }
  return null
}

/** What reads a card; tests put their own here. Off under the test runner so no test reaches the internet by accident. */
export const cards: { read: ((link: string) => Promise<Card | null>) | null } = { read: process.env.VITEST ? null : read_card }
