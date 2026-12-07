// crm_domain/report_snapshot.py — consistent committed report reads without waiting for a source publisher.
// `with report_snapshot():` -> `await report_snapshot(async () => ...)`.
import { atomic, currentDb } from '@mrerp/core'
import { request_memo } from './request_memo.js'

/** connection.in_atomic_block: SAVEPOINT only succeeds inside a transaction block. */
export async function in_atomic_block(): Promise<boolean> {
  const db = currentDb()
  try {
    await db.query('SAVEPOINT crm_report_snapshot_probe')
  } catch {
    return false
  }
  await db.query('RELEASE SAVEPOINT crm_report_snapshot_probe')
  return true
}

export async function report_snapshot<T>(fn: () => Promise<T> | T): Promise<T> {
  // Nested report calls share the outer snapshot. Policy preview/publication
  // calls already hold the writer lock and must retain their writable transaction.
  // The request memo lives exactly as long as the outermost report read.
  if (await in_atomic_block()) return request_memo(fn)
  return atomic(() => request_memo(async () => {
    await currentDb().query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
    return fn()
  }))
}
