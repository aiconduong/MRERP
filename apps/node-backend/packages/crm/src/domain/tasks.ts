// Port of crm_domain/tasks.py: the source-file retention task and the worker task registry.
// Python imported collect_facebook, collect_campaigns, advance_collection, dispatch_collections,
// publish_employee_collection and process_webcake_receipts here only to register them with Celery; TASKS maps
// every crm_domain Celery task name (incl. crm_config CELERY_IMPORTS campaign_schedule) to its function, loaded lazily
// so a worker can run `enqueue('crm_domain.<name>', args)` jobs.
import { realpathSync, unlinkSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { atomic, currentDb, now } from '@mrerp/core'
import { crmMediaRoot } from '../../../core/src/extra/crm-sales-py.js'

type TaskFn = (...args: any[]) => Promise<unknown> | unknown

/** Path.resolve(): absolute, '..' collapsed, symlinks of existing parts followed. */
function resolvePath(path: string): string {
  const abs = resolve(path)
  try { return realpathSync(abs) } catch { /* not there: keep the lexical path */ }
  let head = abs, tail = ''
  for (;;) {
    const parent = resolve(head, '..')
    if (parent === head) return abs
    tail = tail ? `${head.slice(parent.length).replace(/^[\/]/, '')}/${tail}` : head.slice(parent.length).replace(/^[\/]/, '')
    head = parent
    try { return resolve(realpathSync(head), tail) } catch { /* keep walking up */ }
  }
}

/** Path.is_relative_to(base) */
function isRelativeTo(path: string, base: string): boolean {
  const rel = relative(base, path)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** Task crm_domain.purge_sources: remove expired source files only; imported data and audit stay. */
export async function purge_sources(): Promise<{ purged: number }> {
  let count = 0
  const ids = (await currentDb().query<{ uuid: string }>(
    'SELECT uuid FROM crm_domain_importbatch WHERE expires_at <= $1 AND purged_at IS NULL', [now()])).rows.map(r => r.uuid)
  for (const batch_id of ids) {
    const purged = await atomic(async () => {
      const db = currentDb()
      const batch = (await db.query<any>('SELECT uuid, kind, storage_key, purged_at FROM crm_domain_importbatch WHERE uuid = $1 FOR UPDATE', [batch_id])).rows[0]
      if (!batch) throw new Error('ImportBatch matching query does not exist.')
      if (batch.purged_at) return false
      if (batch.kind === 'sheet_metrics') {
        await db.query(`UPDATE crm_domain_importbatch SET rows = '[]'::jsonb, purged_at = $2 WHERE uuid = $1`, [batch.uuid, now()])
        return true
      }
      const media = crmMediaRoot()
      const path = resolvePath(resolve(media, batch.storage_key))
      if (!isRelativeTo(path, resolvePath(media))) return false
      try { unlinkSync(path) } catch (e: any) { if (e?.code !== 'ENOENT') throw e }
      await db.query('UPDATE crm_domain_importbatch SET purged_at = $2 WHERE uuid = $1', [batch.uuid, now()])
      return true
    })
    if (purged) count += 1
  }
  return { purged: count }
}

const lazy = (load: () => Promise<any>, name: string): TaskFn => async (...args: any[]) => (await load())[name](...args)

export const collect_facebook = lazy(() => import('./facebook.js'), 'collect_facebook')
export const collect_campaigns = lazy(() => import('./campaigns.js'), 'collect_campaigns')
export const advance_collection = lazy(() => import('./campaign_collection.js'), 'advance_collection')
export const dispatch_collections = lazy(() => import('./campaign_collection.js'), 'dispatch_collections')
export const publish_employee_collection = lazy(() => import('./employee_cpqc.js'), 'publish_employee_collection')
export const process_webcake_receipts = lazy(() => import('./webcake_test.js' as string), 'process_webcake_receipts')

/** Celery task name -> function (shared_task(name=...)). */
export const TASKS: Record<string, TaskFn> = {
  'crm_domain.purge_sources': purge_sources,
  'crm_domain.collect_facebook': collect_facebook,
  'crm_domain.collect_campaigns': collect_campaigns,
  'crm_domain.advance_collection': advance_collection,
  'crm_domain.dispatch_collections': dispatch_collections,
  'crm_domain.publish_employee_collection': publish_employee_collection,
  'crm_domain.process_webcake_receipts': process_webcake_receipts,
  'crm_domain.run_schedules': lazy(() => import('./campaign_schedule.js'), 'run_schedules'),
  'crm_domain.run_one_schedule': lazy(() => import('./campaign_schedule.js'), 'run_one_schedule'),
  'crm_domain.publish_scheduled_collection': lazy(() => import('./campaign_schedule.js'), 'publish_scheduled_collection'),
  'crm_domain.sample_api_quota': lazy(() => import('./api_quota.js'), 'sample_api_quota'), // ADR-0144
}
