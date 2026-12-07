// Django cache semantics on Redis (django.core.cache.backends.redis.RedisCache): key "<prefix>:<version>:<key>",
// integers stored as plain numbers so Django and Node can share counters and nonces.
import type { Redis } from 'ioredis'

export interface DjangoCache {
  /** cache.add(): set only if missing; true when stored. */
  add(key: string, value: string | number, timeoutSeconds: number): Promise<boolean>
  incr(key: string): Promise<number>
  get(key: string): Promise<string | null>
  set(key: string, value: string | number, timeoutSeconds: number): Promise<void>
  delete(key: string): Promise<void>
}

export function redisCache(client: Redis, prefix: string, version = 1): DjangoCache {
  const k = (key: string) => `${prefix}:${version}:${key}`
  return {
    async add(key, value, ttl) { return (await client.set(k(key), String(value), 'EX', ttl, 'NX')) === 'OK' },
    async incr(key) {
      if (!(await client.exists(k(key)))) throw new Error(`Key '${key}' not found`)
      return client.incr(k(key))
    },
    get: key => client.get(k(key)),
    async set(key, value, ttl) { await client.set(k(key), String(value), 'EX', ttl) },
    async delete(key) { await client.del(k(key)) },
  }
}

/** In-process cache for tests (LocMemCache). */
export function memoryCache(): DjangoCache {
  const store = new Map<string, { v: string; until: number }>()
  const live = (key: string) => { const e = store.get(key); if (e && e.until <= Date.now()) { store.delete(key); return undefined } return e }
  return {
    async add(key, value, ttl) { if (live(key)) return false; store.set(key, { v: String(value), until: Date.now() + ttl * 1000 }); return true },
    async incr(key) { const e = live(key); if (!e) throw new Error(`Key '${key}' not found`); e.v = String(Number(e.v) + 1); return Number(e.v) },
    async get(key) { return live(key)?.v ?? null },
    async set(key, value, ttl) { store.set(key, { v: String(value), until: Date.now() + ttl * 1000 }) },
    async delete(key) { store.delete(key) },
  }
}
