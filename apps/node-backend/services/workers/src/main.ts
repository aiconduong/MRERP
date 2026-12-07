// Node replacement for the Celery worker/beat containers and the `manage.py <command> --loop` containers.
// Usage: tsx src/main.ts <role>   (or WORKER_ROLE=<role>); roles are listed in roles.ts.
import { Redis } from 'ioredis'
import { Queue, Worker } from 'bullmq'
import { makeEnqueue, type QueueLike } from './queue.js'
import { crmProduct, erpProduct } from './products.js'
import { CRM_TASKS, ERP_TASKS } from './registry.js'
import { selectRole, startRole } from './roles.js'
import { exitOnHardLimit } from './runner.js'
import { crmProdBeatSchedule, erpBeatSchedule, schedulerSpecs } from './schedules.js'

const role = selectRole()
const state = role.product === 'crm' ? crmProduct() : erpProduct()
// BullMQ needs maxRetriesPerRequest: null on blocking connections (CELERY_BROKER_CONNECTION_RETRY_ON_STARTUP: keep retrying).
const connection = new Redis(state.brokerUrl, { maxRetriesPerRequest: null })
const queues = new Map<string, Queue>()
const queueFor = (name: string): QueueLike => {
  let q = queues.get(name)
  if (!q) { q = new Queue(name, { connection }); queues.set(name, q) }
  return q as unknown as QueueLike
}
const enqueue = makeEnqueue(queueFor)
const abort = new AbortController()

const handle = await startRole(role, {
  runtime: () => ({ db: state.db, cache: state.cache, config: state.config, enqueue }),
  registry: role.product === 'crm' ? CRM_TASKS : ERP_TASKS,
  schedule: () => schedulerSpecs(role.product === 'crm' ? crmProdBeatSchedule() : erpBeatSchedule(), state.timezone),
  queue: queueFor,
  consume: (name, processor, concurrency) => new Worker(name, job => processor(job as any), { connection, concurrency, maxStalledCount: 1 }),
  signal: abort.signal,
  onHardLimit: exitOnHardLimit,
})

async function shutdown(code: number): Promise<never> {
  abort.abort()
  try {
    await handle.close()
    for (const q of queues.values()) await q.close()
    await state.db.end?.()
  } finally {
    process.exit(code)
  }
}
process.on('SIGTERM', () => void shutdown(0))
process.on('SIGINT', () => void shutdown(0))
// A loop command returned (no --loop, or its signal fired): exit like `manage.py` does.
if (role.kind === 'loop') await shutdown(0)
