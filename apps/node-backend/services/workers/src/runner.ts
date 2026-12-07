// Worker side: run one queued message the way a Celery worker ran it, inside runWith({db, cache, config, enqueue})
// so ported code reaches currentDb()/currentCache()/currentConfig()/enqueue() like Django's globals.
import { type Runtime, runWith } from '@mrerp/core'
import { MaxRetriesExceededError, Retry } from '../../../packages/core/src/extra/crm-campaigns-b-py.js'
import { type Registry, TASK_OPTIONS, UnregisteredTask, dispatch } from './registry.js'
import type { JobData } from './queue.js'

/** The fields of a bullmq Job the runner reads. */
export interface JobLike { id?: string; name: string; data: JobData }

export interface Logger { info(msg: string): void; warn(msg: string): void; error(msg: string): void }

export const consoleLogger: Logger = {
  info: m => console.log(m),
  warn: m => console.warn(m),
  error: m => console.error(m),
}

export type JobOutcome = 'succeeded' | 'retry' | 'unregistered' | 'failed'

/**
 * Run one job. Like Celery:
 * - an unknown task name is logged and the message dropped;
 * - `raise self.retry(...)` (Retry) already re-enqueued the task with a countdown, so the job ends without failure;
 * - any other exception fails the job (no automatic retry: no task sets autoretry_for), and is rethrown so the queue
 *   records it. Only the task name, job id and exception class/message are logged (no payloads, no customer data).
 */
/**
 * Celery's hard time_limit kills the pool process running the task. Node cannot stop a running promise, so the
 * production worker exits (the container restarts, like a replaced pool child) instead of hanging on a stuck task.
 */
export type HardLimitHandler = (label: string, seconds: number) => void

export const exitOnHardLimit: HardLimitHandler = (label, seconds) => {
  console.error(`Hard time limit (${seconds}s) exceeded for ${label}; exiting so the worker restarts.`)
  process.exit(1)
}

export async function runJob(job: JobLike, registry: Registry, runtime: () => Runtime, log: Logger = consoleLogger, onHardLimit?: HardLimitHandler): Promise<JobOutcome> {
  const task = job.name
  const args = Array.isArray(job.data?.args) ? job.data.args : []
  const label = `${task}[${job.id ?? '?'}]`
  const soft = TASK_OPTIONS[task]?.soft_time_limit
  const hard = TASK_OPTIONS[task]?.time_limit
  const timer = soft ? setTimeout(() => log.warn(`Soft time limit (${soft}s) exceeded for ${label}`), soft * 1000) : undefined
  timer?.unref?.()
  const hardTimer = hard && onHardLimit ? setTimeout(() => onHardLimit(label, hard), hard * 1000) : undefined
  hardTimer?.unref?.()
  try {
    await runWith(runtime(), () => dispatch(registry, task, args))
    return 'succeeded'
  } catch (e) {
    if (e instanceof UnregisteredTask) {
      log.error(`${e.message} The message has been ignored and discarded.`)
      return 'unregistered'
    }
    if (e instanceof Retry) {
      log.info(`Task ${label} retry: Retry in ${e.countdown}s`)
      return 'retry'
    }
    const err = e as Error
    log.error(`Task ${label} raised unexpected: ${e instanceof MaxRetriesExceededError ? 'MaxRetriesExceededError' : err?.name ?? 'Error'}: ${err?.message ?? ''}`)
    throw e
  } finally {
    if (timer) clearTimeout(timer)
    if (hardTimer) clearTimeout(hardTimer)
  }
}
