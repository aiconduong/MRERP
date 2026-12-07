// Per-request / per-job runtime, the Node stand-in for Django's global ORM connection, cache and settings.
// Ported modules keep Python signatures and reach the database with currentDb() instead of a parameter.
// createApp runs every request inside runWith(); workers and tests call runWith() themselves.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Db } from './db.js'
import type { DjangoCache } from './cache/cache.js'

export interface Runtime {
  db: Db
  /** django.core.cache.cache */
  cache?: DjangoCache
  /** Product settings (ErpConfig / CrmConfig and anything modules read from django.conf.settings). */
  config?: any
  /** Frozen clock for tests (timezone.now()). */
  now?: () => Date
  /** Outbound HTTP (urllib/requests) so tests can stub external services. */
  fetch?: typeof fetch
  /** Celery .delay() / .apply_async(): enqueue a named task. */
  enqueue?: (task: string, args: unknown[], opts?: { countdown?: number; queue?: string }) => Promise<void> | void
}

const als = new AsyncLocalStorage<Runtime>()

export function runWith<T>(rt: Runtime, fn: () => T): T { return als.run(rt, fn) }

export function runtime(): Runtime {
  const r = als.getStore()
  if (!r) throw new Error('No runtime: wrap the call in runWith({ db, ... }).')
  return r
}

/** The connection for the current request/job (the transaction connection inside atomic()). */
export const currentDb = (): Db => runtime().db
export const currentCache = (): DjangoCache => {
  const c = runtime().cache
  if (!c) throw new Error('No cache configured in the runtime.')
  return c
}
export const currentConfig = <T = any>(): T => runtime().config as T

/** django.db.transaction.atomic(): nested calls become savepoints; currentDb() inside fn is the transaction. */
export function atomic<T>(fn: () => Promise<T>): Promise<T> {
  const r = runtime()
  return r.db.tx(q => als.run({ ...r, db: q }, fn))
}

/** django.utils.timezone.now() */
export const now = (): Date => als.getStore()?.now?.() ?? new Date()

/** Outbound fetch (stubbable). */
export const httpFetch: typeof fetch = (input, init) => (als.getStore()?.fetch ?? fetch)(input, init)

/** task.delay(*args) */
export async function enqueue(task: string, args: unknown[] = [], opts?: { countdown?: number; queue?: string }): Promise<void> {
  const e = als.getStore()?.enqueue
  if (e) await e(task, args, opts)
}
