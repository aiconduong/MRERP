// Port of recruitment_domain/static_jds.py: read-only deployment catalog owned by Recruitment, never an external
// product DB. registry.json lists static JD folders whose five assets must match their SHA-256; any problem makes the
// whole catalog empty (fail closed).
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { validationError } from '@mrerp/core'
import { settings } from '../config/settings.js'

export const FILES = new Set(['index.html', 'jd.css', 'apply.js', 'cover.webp', 'logo.webp'])

export interface CatalogEntry { content: unknown; key: string; template: boolean }
export type Catalog = Map<string, CatalogEntry>

/** Path.resolve() (non-strict): symlinks of the existing part are followed. */
function resolveLoose(p: string): string {
  const abs = resolve(p)
  try { return realpathSync(abs) } catch {
    try { return join(realpathSync(dirname(abs)), abs.slice(dirname(abs).length + 1)) } catch { return abs }
  }
}

/** Path.resolve(strict=True): raises (OSError) when the path does not exist. */
const resolveStrict = (p: string): string => realpathSync(resolve(p))

/** PurePath.is_relative_to */
const isRelativeTo = (target: string, root: string) => target === root || target.startsWith(root.endsWith(sep) ? root : root + sep)

class CatalogValueError extends Error {}

/** Python truthiness of a JSON value. */
const truthy = (v: unknown): boolean =>
  !(v === null || v === undefined || v === false || v === 0 || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length))

/** set(x) of a JSON value: dict keys, list items or string characters. */
function pySet(v: unknown): Set<unknown> {
  if (Array.isArray(v)) return new Set(v)
  if (typeof v === 'string') return new Set(Array.from(v))
  if (v && typeof v === 'object') return new Set(Object.keys(v))
  throw new TypeError('not iterable')
}

function readCatalogUncached(root_name: string): Catalog {
  const root = resolveLoose(root_name)
  const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(join(root, 'registry.json')))
  const registry = JSON.parse(text)
  const get = (o: any, k: string) => (o && typeof o === 'object' && !Array.isArray(o) ? o[k] : (() => { throw new TypeError('not a dict') })())
  const version = get(registry, 'version')
  // registry.get('version') not in (1, 2): JSON true == 1 in Python.
  if (!(version === 1 || version === 2 || version === true) || !Array.isArray(get(registry, 'openings'))) throw new CatalogValueError('Invalid static JD registry')
  if (version === 2 && !Array.isArray(get(registry, 'templates'))) throw new CatalogValueError('Invalid static JD catalog')
  const templates = get(registry, 'templates')
  if (templates !== undefined && !Array.isArray(templates)) throw new TypeError('can only concatenate list')
  const entries: Catalog = new Map()
  for (const item of [...registry.openings, ...(templates ?? [])]) {
    const ownKey = get(item, 'key')
    const key = truthy(ownKey) ? ownKey : get(item, 'slug')
    if (typeof key !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)) throw new CatalogValueError('Invalid static JD key')
    const directory = resolveStrict(join(root, key))
    const files = get(item, 'files') ?? {}
    const names = pySet(files)
    if (!isRelativeTo(directory, root) || directory === root || names.size !== FILES.size || [...names].some(n => !FILES.has(n as string))) {
      throw new CatalogValueError('Invalid static JD assets')
    }
    if (!files || typeof files !== 'object' || Array.isArray(files)) throw new TypeError('files is not a dict')
    for (const [name, digest] of Object.entries(files)) {
      const asset = resolveStrict(join(directory, name))
      if (!isRelativeTo(asset, directory) || createHash('sha256').update(readFileSync(asset)).digest('hex') !== digest) {
        throw new CatalogValueError('Invalid static JD checksum')
      }
    }
    const source = get(item, 'source_url')
    if (typeof source !== 'string' || !source.startsWith('https://')) throw new CatalogValueError('Invalid static JD source')
    const content = Object.prototype.hasOwnProperty.call(item, 'content') ? item.content : ''
    entries.set(source, { content, key, template: truthy(ownKey) })
  }
  return entries
}

const LRU_MAX = 4
const lru = new Map<string, Catalog>()

/** @lru_cache(maxsize=4) _read_catalog(root_name, modified_ns, size); _read_catalog.cache_clear() empties it. */
export const _read_catalog = Object.assign(
  (root_name: string, modified_ns: bigint | number | string, size: bigint | number): Catalog => {
    const k = `${root_name}\u0000${String(modified_ns)}\u0000${String(size)}`
    const hit = lru.get(k)
    if (hit) { lru.delete(k); lru.set(k, hit); return hit }
    const value = readCatalogUncached(root_name)
    lru.set(k, value)
    if (lru.size > LRU_MAX) lru.delete(lru.keys().next().value!)
    return value
  },
  { cache_clear: () => lru.clear() },
)

export function catalog_entries(): Catalog {
  try {
    const root = String(settings().MRERP_STATIC_JD_ROOT)
    const stat = statSync(join(root, 'registry.json'), { bigint: true })
    return _read_catalog(root, stat.mtimeNs, stat.size)
  } catch {
    // (OSError, ValueError, TypeError, KeyError)
    return new Map()
  }
}

export function static_jd_ready(source_url: string): boolean {
  return !!catalog_entries().get(source_url)?.template
}

export function require_static_jd(source_url: string): void {
  if (settings().MRERP_RECRUITMENT_STATIC_REQUIRED && !static_jd_ready(source_url)) {
    throw validationError({ jd_document: 'JD chưa có bản tĩnh.' })
  }
}
