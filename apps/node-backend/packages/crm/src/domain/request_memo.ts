// crm_domain/request_memo.py — per-report-request memo for pure read-only lookups; never shared across requests.
//
// Opened by the outermost report_snapshot and dropped when it exits, so one memo lives exactly as long as one
// consistent DB snapshot. Outside a snapshot nothing is remembered and every call reads the database as before.
// contextvars.ContextVar -> AsyncLocalStorage; `with request_memo():` -> `await request_memo(async () => ...)`.
import { AsyncLocalStorage } from 'node:async_hooks'

const _memo = new AsyncLocalStorage<Map<string, unknown>>()

/** Keys are tuples in Python; any JSON-serialisable value here (strings are used as-is). */
const keyOf = (key: unknown) => typeof key === 'string' ? key : JSON.stringify(key)

export async function request_memo<T>(fn: () => Promise<T> | T): Promise<T> {
  if (_memo.getStore() !== undefined) return fn()
  return _memo.run(new Map(), async () => fn())
}

/** Return compute() once per request for this key (call sites copy mutable parts). An async compute's
 * promise is what is remembered, so concurrent callers share one read. */
export function remember<T>(key: unknown, compute: () => T): T {
  const memo = _memo.getStore()
  if (memo === undefined) return compute()
  const k = keyOf(key)
  if (!memo.has(k)) memo.set(k, compute())
  return memo.get(k) as T
}

export function active(): boolean {
  return _memo.getStore() !== undefined
}
