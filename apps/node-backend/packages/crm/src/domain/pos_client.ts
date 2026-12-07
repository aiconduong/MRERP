// crm_domain/pos_client.py — ADR-0111: read-only calls to Pancake POS (https://pos.pages.fm/api/v1). Never writes to POS.
//
// The account key (pos_user_…) reads every shop its owner belongs to. It travels as the `api_key` query parameter
// (POS's documented way), so a URL is never logged. The key lives in POS_KEYS_DIR, one file per Team.
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, chown, mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { PyValueError } from '../../../core/src/extra/crm-core-urllib.js'
import { pyUuidOrNull } from '../../../core/src/extra/crm-cpqc-py.js'
import { pyStr, urlencode } from '../../../core/src/extra/crm-facebook-helpers.js'
import { isDict, pyDecodeUtf8, pyEnv, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { Request, build_opener } from './source_guard.js' // ADR-0115: GET only to source hosts
import { SyncError } from './webcake_sync.js'

export const BASE = 'https://pos.pages.fm/api/v1/'
export const KEY = /^[A-Za-z0-9_\-]{20,200}$/
export const SHOP = /^\d{1,20}$/
export const PAGE_SIZE = 50 // 01/12: a Thai shop's orders weigh ~20 KB each (long histories); 100 per page passed the 8 MB cap
export const MAX_PAGES = 400 // 20.000 orders per window; more means the window is wrong, never a silent cut

const syncError = (code: string): Error => new (SyncError as any)(code)

/** settings.POS_KEYS_DIR */
function keysDir(): string {
  return pyEnv('POS_KEYS_DIR') ?? '/run/pos-keys'
}

/** One private file per key (user 01/12/2026: several keys per Team). The first key of a Team has the Team's uuid. */
export function key_path(key_id: unknown): string {
  const id = pyUuidOrNull(pyStr(key_id))
  if (id === null) throw new PyValueError('badly formed hexadecimal UUID string')
  return join(keysDir(), `${id}.json`)
}

/** Atomic private write, same as the Webcake read keys (ADR-0107). */
export async function save_key(team: unknown, key: string): Promise<void> {
  const path = key_path(team)
  const folder = join(path, '..')
  await mkdir(folder, { recursive: true })
  const temporary = join(folder, '.key-' + randomBytes(6).toString('hex'))
  try {
    const f = await open(temporary, 'wx', 0o600)
    try {
      await f.writeFile(JSON.stringify({ key }).replace('{"key":', '{"key": '), 'utf8') // json.dump separators
      await f.sync()
    } finally {
      await f.close()
    }
    await chmod(temporary, 0o600)
    const st = await stat(folder)
    const euid = typeof process.geteuid === 'function' ? process.geteuid() : null
    if (euid === 0 && (st.uid !== 0 || st.gid !== 0)) await chown(temporary, st.uid, st.gid)
    await rename(temporary, path)
  } finally {
    if (existsSync(temporary)) await unlink(temporary)
  }
}

export async function delete_key(key_id: unknown): Promise<void> {
  try {
    await unlink(key_path(key_id))
  } catch (e: any) {
    if (e?.code !== 'ENOENT') throw e
  }
}

export async function read_key(team: unknown): Promise<string | null> {
  let key: unknown
  try {
    const data = JSON.parse(pyDecodeUtf8(await readFile(key_path(team))))
    if (!isDict(data)) throw new TypeError()
    if (!Object.prototype.hasOwnProperty.call(data, 'key')) throw new Error('KeyError')
    key = data.key
  } catch {
    return null // OSError, ValueError, KeyError, TypeError
  }
  return typeof key === 'string' && KEY.test(key) ? key : null
}

const MAX_BYTES = 8_000_000

/** response.read(8_000_001) */
async function readLimited(response: Response): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let size = 0
  try {
    while (size <= MAX_BYTES) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(Buffer.from(value))
      size += value.byteLength
    }
  } finally {
    if (size > MAX_BYTES) await reader.cancel().catch(() => {})
  }
  return Buffer.concat(chunks).subarray(0, MAX_BYTES + 1)
}

export async function _get(path: string, key: string, query: Record<string, unknown> | null = null): Promise<Record<string, any>> {
  const url = BASE + path + '?' + urlencode({ ...(query ?? {}), api_key: key })
  let raw: Buffer
  try {
    const response = await build_opener().open(Request(url), { headers: { Accept: 'application/json' }, timeout: 45 })
    if (response.status >= 400) {
      await response.body?.cancel().catch(() => {})
      const code = response.status
      throw syncError(code === 401 || code === 403 ? 'auth_required' : code === 429 ? 'rate_limited' : 'upstream_unavailable')
    }
    raw = await readLimited(response)
  } catch (e) {
    if (e instanceof (SyncError as any)) throw e
    throw syncError('upstream_unavailable') // never the URL: it carries the key
  }
  if (raw.length > MAX_BYTES) throw syncError('response_too_large')
  let data: unknown
  try {
    data = JSON.parse(pyDecodeUtf8(raw, { sig: true }))
  } catch {
    throw syncError('invalid_response')
  }
  if (!isDict(data) || data.success === false) throw syncError('invalid_response')
  return data
}

/** [{'shop_id', 'name'}] the key can read. */
export async function shops(key: string): Promise<{ shop_id: string; name: string }[]> {
  const rows = (await _get('shops', key)).shops
  if (!Array.isArray(rows)) throw syncError('invalid_response')
  const result: { shop_id: string; name: string }[] = []
  for (const row of rows) {
    if (pyTruthy(row) && !isDict(row)) throw new TypeError(`'${typeof row}' object has no attribute 'get'`)
    const r: Record<string, any> = pyTruthy(row) ? row : {}
    const shop = pyStr(Object.prototype.hasOwnProperty.call(r, 'id') ? r.id : '')
    if (!SHOP.test(shop)) throw syncError('invalid_response')
    result.push({ shop_id: shop, name: Array.from(pyTruthy(r.name) ? pyStr(r.name) : '').slice(0, 200).join('') })
  }
  return result
}

export async function shop_currency(key: string, shop: unknown): Promise<string> {
  const data = (await _get(`shops/${pyStr(shop)}`, key)).shop
  const d: Record<string, any> = pyTruthy(data) ? data : {}
  const currency = (pyTruthy(d.currency) ? pyStr(d.currency) : '').toUpperCase()
  return /^[A-Z]{3}$/.test(currency) ? currency : ''
}

/** Every order of a shop updated in [start, end] (unix seconds), one page (100 orders) at a time, so a long first
 * read never holds thousands of orders in memory (the history worker has 256 MB). */
export async function* iter_orders(key: string, shop: unknown, start: number, end: number, max_pages: number | null = MAX_PAGES): AsyncGenerator<Record<string, any>> {
  if (!SHOP.test(pyStr(shop))) throw syncError('invalid_response')
  let page = 1
  while (true) {
    const data = await _get(`shops/${pyStr(shop)}/orders`, key, {
      page_number: page, page_size: PAGE_SIZE, updateStatus: 'updated_at',
      startDateTime: Math.trunc(start), endDateTime: Math.trunc(end),
    })
    const rows = data.data, pages = data.total_pages
    if (!Array.isArray(rows) || typeof pages !== 'number' || !Number.isInteger(pages) || pages < 0) throw syncError('invalid_response')
    if (max_pages && pages > max_pages) {
      // Known from the first page: say so at once instead of reading 200 pages first (a busy shop blocked the
      // worker 20 minutes per try on 01/12); the caller reads a smaller window.
      throw syncError('page_limit')
    }
    for (const r of rows) if (isDict(r)) yield r
    if (page >= pages || !rows.length) return
    if (max_pages && page >= max_pages) throw syncError('page_limit')
    page += 1
  }
}

/** Every order of a shop updated in [start, end] (unix seconds), all pages. */
export async function orders(key: string, shop: unknown, start: number, end: number): Promise<Record<string, any>[]> {
  const out: Record<string, any>[] = []
  for await (const order of iter_orders(key, shop, start, end)) out.push(order)
  return out
}
