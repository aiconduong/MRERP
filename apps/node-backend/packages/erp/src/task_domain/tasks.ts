// Port of task_domain/tasks.py (Celery task "task_domain.process_recurrences").
import { currentDb, now } from '@mrerp/core'
import type { Recurrence } from './models.js'
import { generate_due_occurrences } from './services.js'

export const PROCESS_RECURRENCES = 'task_domain.process_recurrences'

/** logging.getLogger("mrerp.task_worker") */
export const logger = {
  exception(message: string, extra: Record<string, unknown>) {
    console.error(JSON.stringify({ logger: 'mrerp.task_worker', level: 'ERROR', message, ...extra }))
  },
}

/** @shared_task(name="task_domain.process_recurrences") */
export async function process_recurrences(): Promise<{ generated: number; failed_series: number }> {
  let total = 0
  let failed = 0
  const series_ids = (await currentDb().query<{ uuid: string }>(
    "SELECT uuid FROM task_domain_recurrence WHERE status = 'active' AND next_occurrence_at <= $1 ORDER BY created_at DESC", [now()])).rows.map(r => r.uuid)
  for (const series_id of series_ids) {
    try {
      const series = (await currentDb().query<Recurrence>('SELECT * FROM task_domain_recurrence WHERE uuid = $1', [series_id])).rows[0]
      if (!series) throw new Error('Recurrence matching query does not exist.')
      total += await generate_due_occurrences(series)
    } catch {
      failed += 1
      logger.exception('Recurring task generation failed', { recurrence_uuid: String(series_id) })
    }
  }
  return { generated: total, failed_series: failed }
}

/** Task name -> function, for the worker registry. */
export const tasks: Record<string, (...args: any[]) => Promise<unknown>> = { [PROCESS_RECURRENCES]: process_recurrences }
