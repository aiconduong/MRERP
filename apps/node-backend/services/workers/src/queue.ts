// Broker side: Celery's default queue on each product's Redis becomes one BullMQ queue of the same name.
// No CELERY_TASK_ROUTES exist in either product, so every task (beat or .delay()) goes to "celery".
// Job name = Celery task name, job data = the message args; results are ignored (CELERY_TASK_IGNORE_RESULT).
import type { SchedulerSpec } from './schedules.js'

/** Celery's default queue (task_default_queue). */
export const DEFAULT_QUEUE = 'celery'

export interface JobData { args: unknown[] }

export interface AddOptions { delay?: number; removeOnComplete?: boolean | number; removeOnFail?: boolean | number }

/** The slice of bullmq.Queue the workers use (tests inject a fake). */
export interface QueueLike {
  readonly name: string
  add(name: string, data: JobData, opts?: AddOptions): Promise<unknown>
  upsertJobScheduler(id: string, repeat: { every?: number; pattern?: string; tz?: string }, template?: { name?: string; data?: JobData; opts?: AddOptions }): Promise<unknown>
  getJobSchedulers(start?: number, end?: number, asc?: boolean): Promise<{ key: string; id?: string | null; name: string }[]>
  removeJobScheduler(id: string): Promise<boolean>
}

/** Results are not kept (ignore_result); a bounded tail of failures stays for inspection. */
export const JOB_OPTIONS: AddOptions = { removeOnComplete: true, removeOnFail: 1000 }

export type Enqueue = (task: string, args: unknown[], opts?: { countdown?: number; queue?: string }) => Promise<void>

/**
 * Runtime.enqueue for task.delay(*args) / apply_async(args, countdown=...). `queue` (apply_async(queue=...)) picks
 * another queue of the same broker; nothing in the Python code sets one today.
 */
export function makeEnqueue(queueFor: (name: string) => QueueLike): Enqueue {
  return async (task, args, opts) => {
    const queue = queueFor(opts?.queue ?? DEFAULT_QUEUE)
    const add: AddOptions = { ...JOB_OPTIONS }
    if (opts?.countdown !== undefined && opts.countdown > 0) add.delay = Math.round(opts.countdown * 1000)
    await queue.add(task, { args: [...(args ?? [])] }, add)
  }
}

/**
 * Celery beat start-up: keep exactly the configured entries. New or changed entries are upserted (idempotent, so a
 * restart or a second beat does not duplicate them); entries no longer in settings are removed, as beat drops keys
 * missing from CELERY_BEAT_SCHEDULE.
 */
export async function syncSchedulers(queue: QueueLike, specs: SchedulerSpec[]): Promise<{ upserted: string[]; removed: string[] }> {
  const wanted = new Set(specs.map(s => s.id))
  const removed: string[] = []
  for (const existing of await queue.getJobSchedulers(0, -1, true)) {
    const id = existing.id ?? existing.key
    if (!wanted.has(id)) {
      await queue.removeJobScheduler(id)
      removed.push(id)
    }
  }
  const upserted: string[] = []
  for (const spec of specs) {
    await queue.upsertJobScheduler(spec.id, spec.repeat, { name: spec.task, data: { args: spec.args }, opts: { ...JOB_OPTIONS } })
    upserted.push(spec.id)
  }
  return { upserted, removed }
}
