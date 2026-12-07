// django.db.transaction.on_commit stand-in for the ported CRM CPQC views (crm-cpqc).
// Wrap the outer transaction with withOnCommit(() => atomic(...)): callbacks registered by onCommit() inside run in
// order once it resolved, and are dropped when it throws (rollback). Outside withOnCommit they run at once, like
// Django's on_commit outside an atomic block.
import { AsyncLocalStorage } from 'node:async_hooks'

const pending = new AsyncLocalStorage<(() => unknown)[]>()

export async function withOnCommit<T>(fn: () => Promise<T>): Promise<T> {
  const callbacks: (() => unknown)[] = []
  const out = await pending.run(callbacks, fn)
  for (const cb of callbacks) await cb()
  return out
}

export async function onCommit(cb: () => unknown): Promise<void> {
  const list = pending.getStore()
  if (list) list.push(cb)
  else await cb()
}
