// crm_domain/snapshot_cache.py — bounded compressed cache of immutable report fragments, never authorization.
// Python stored zlib(pickle(value)); Node stores 'node-json-z:' + base64(zlib(JSON)) (PyDecimal tagged). Each side
// treats the other's entries as unreadable, which read() turns into a miss, exactly like any cache error.
import { deflateSync, inflateSync } from 'node:zlib'
import { currentCache, currentConfig } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'

const PREFIX = 'node-json-z:'

export function enabled(): boolean {
  const cfg = currentConfig<any>() ?? {}
  const v = cfg.CRM_REPORT_CACHE_ENABLED ?? cfg.extra?.CRM_REPORT_CACHE_ENABLED
  return v === true || String(v ?? 'false').toLowerCase() === 'true'
}

const replacer = function (this: any, key: string, value: unknown) {
  const raw = this[key]
  if (raw instanceof PyDecimal) return { __pydecimal__: raw.toString() }
  if (raw instanceof Set) return { __set__: [...raw] }
  return value
}
const reviver = (_k: string, v: any) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const keys = Object.keys(v)
    if (keys.length === 1 && keys[0] === '__pydecimal__') return PyDecimal.of(v.__pydecimal__)
    if (keys.length === 1 && keys[0] === '__set__') return new Set(v.__set__)
  }
  return v
}

export async function read(key: string): Promise<any> {
  if (!enabled()) return null
  try {
    const value = await currentCache().get(key)
    if (value === null || value === undefined) return null
    if (!value.startsWith(PREFIX)) return null
    return JSON.parse(inflateSync(Buffer.from(value.slice(PREFIX.length), 'base64')).toString('utf8'), reviver)
  } catch {
    return null
  }
}

export async function write(key: string, value: unknown, ttl = 600): Promise<void> {
  if (!enabled()) return
  try {
    const packed = Buffer.from(JSON.stringify(value, replacer), 'utf8')
    if (packed.length <= 16 * 1024 * 1024) {
      const compressed = deflateSync(packed, { level: 1 })
      if (compressed.length <= 512 * 1024) await currentCache().set(key, PREFIX + compressed.toString('base64'), ttl)
    }
  } catch {
    // never fail a report on the cache
  }
}
