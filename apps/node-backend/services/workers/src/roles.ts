// One process per production role, selected by argv[2] or WORKER_ROLE (the container `command:` of each service):
//   crm-worker             python /opt/mrerp/facebook_celery.py worker --concurrency=1
//   crm-beat               python /opt/mrerp/facebook_celery.py beat (only 2 tasks, see crmProdBeatSchedule)
//   google-sync-worker     python manage.py google_sync --loop
//   webcake-history-worker python manage.py process_webcake_history --loop
//   webcake-webhook-worker python manage.py process_webcake_webhooks --loop
//   report-warmer          python manage.py warm_reports --loop
//   erp-worker (worker)    celery -A config worker
//   erp-beat (beat)        celery -A config beat
// Loop roles run the ported management command's handle({loop: true}); the sleep/interval lives in the command, as in
// Python. An exception that escapes handle() ends the process (non-zero), and the container restarts it, as before.
import { cpus } from 'node:os'
import { type Runtime, runWith } from '@mrerp/core'
import { DEFAULT_QUEUE, type JobData, type QueueLike, syncSchedulers } from './queue.js'
import type { Registry } from './registry.js'
import { type HardLimitHandler, type JobLike, type Logger, consoleLogger, runJob } from './runner.js'
import type { SchedulerSpec } from './schedules.js'

export type Product = 'crm' | 'erp'

export type Role =
  | { name: string; product: Product; kind: 'worker'; concurrency: number | 'cpus'; every?: { task: string; seconds: number } }
  | { name: string; product: Product; kind: 'beat' }
  | { name: string; product: 'crm'; kind: 'loop'; command: string; options: Record<string, unknown> }

export const ROLES: Record<string, Role> = {
  // ADR-0144: the quota sample runs on a timer here, not through the queue, so a long collection never delays it.
  'crm-worker': { name: 'crm-worker', product: 'crm', kind: 'worker', concurrency: 1, every: { task: 'crm_domain.sample_api_quota', seconds: 60 } },
  'crm-beat': { name: 'crm-beat', product: 'crm', kind: 'beat' },
  'google-sync-worker': { name: 'google-sync-worker', product: 'crm', kind: 'loop', command: 'google_sync', options: { loop: true } },
  // ADR-0149: Shopee Ads cost and order reads, alone so the other CRM workers can stay stopped.
  'shopee-sync-worker': { name: 'shopee-sync-worker', product: 'crm', kind: 'loop', command: 'shopee_sync', options: { loop: true } },
  'webcake-history-worker': { name: 'webcake-history-worker', product: 'crm', kind: 'loop', command: 'process_webcake_history', options: { loop: true } },
  'webcake-webhook-worker': { name: 'webcake-webhook-worker', product: 'crm', kind: 'loop', command: 'process_webcake_webhooks', options: { loop: true } },
  'report-warmer': { name: 'report-warmer', product: 'crm', kind: 'loop', command: 'warm_reports', options: { loop: true } },
  // Celery's default concurrency is the number of CPUs (compose: `celery -A config worker --loglevel=INFO`).
  'erp-worker': { name: 'erp-worker', product: 'erp', kind: 'worker', concurrency: 'cpus' },
  'erp-beat': { name: 'erp-beat', product: 'erp', kind: 'beat' },
}

/** ERP compose service names. */
const ALIASES: Record<string, string> = { worker: 'erp-worker', beat: 'erp-beat' }

/** Role from argv[2] (after `tsx src/main.ts`) or WORKER_ROLE. */
export function selectRole(argv: string[] = process.argv, env: Record<string, string | undefined> = process.env): Role {
  const raw = (argv[2] ?? env.WORKER_ROLE ?? '').trim()
  const role = ROLES[ALIASES[raw] ?? raw]
  if (!role) throw new Error(`Unknown worker role '${raw}'. Use one of: ${Object.keys(ROLES).join(', ')}.`)
  return role
}

/** Worker concurrency: WORKER_CONCURRENCY overrides like --concurrency. */
export function concurrencyFor(role: Extract<Role, { kind: 'worker' }>, env: Record<string, string | undefined> = process.env): number {
  const override = Number.parseInt(env.WORKER_CONCURRENCY ?? '', 10)
  if (Number.isFinite(override) && override > 0) return override
  return role.concurrency === 'cpus' ? Math.max(1, cpus().length) : role.concurrency
}

/** Module specifier of a ported CRM management command (loaded at run time; some are ported in parallel). */
export function commandSpecifier(command: string): string {
  return new URL(`../../../packages/crm/src/domain/management/commands/${command}.js`, import.meta.url).href
}

export interface CommandModule { handle(options?: Record<string, unknown>): Promise<void> }

export interface RoleDeps {
  /** A fresh runtime ({db, cache, config, enqueue}) for each job / loop. */
  runtime: () => Runtime
  registry: Registry
  /** Beat entries for this product. */
  schedule: () => SchedulerSpec[]
  queue: (name: string) => QueueLike
  /** Start consuming `queue` with `processor` (bullmq.Worker). Returns a closer. */
  consume: (queue: string, processor: (job: JobLike) => Promise<unknown>, concurrency: number) => { close(): Promise<void> }
  loadCommand?: (command: string) => Promise<CommandModule>
  env?: Record<string, string | undefined>
  log?: Logger
  signal?: AbortSignal
  /** Called when a task passes its Celery time_limit (production: exit so the container restarts). */
  onHardLimit?: HardLimitHandler
}

const defaultLoad = async (command: string): Promise<CommandModule> => await import(commandSpecifier(command)) as CommandModule

/** Start a role. Worker and beat resolve once started (the process stays up); a loop resolves when handle() returns. */
export async function startRole(role: Role, deps: RoleDeps): Promise<{ close(): Promise<void> }> {
  const log = deps.log ?? consoleLogger
  if (role.kind === 'worker') {
    const concurrency = concurrencyFor(role, deps.env)
    const consumer = deps.consume(DEFAULT_QUEUE, job => runJob(job as JobLike & { data: JobData }, deps.registry, deps.runtime, log, deps.onHardLimit), concurrency)
    log.info(`${role.name}: consuming '${DEFAULT_QUEUE}' with concurrency ${concurrency}`)
    if (!role.every) return consumer
    const { task, seconds } = role.every
    let running = false
    const timer = setInterval(() => {
      if (running) return
      running = true
      // runJob logs the failure; the next tick tries again.
      void runJob({ id: 'tick', name: task, data: { args: [] } }, deps.registry, deps.runtime, log)
        .catch(() => {}).finally(() => { running = false })
    }, seconds * 1000)
    return { close: async () => { clearInterval(timer); await consumer.close() } }
  }
  if (role.kind === 'beat') {
    const { upserted, removed } = await syncSchedulers(deps.queue(DEFAULT_QUEUE), deps.schedule())
    log.info(`${role.name}: schedule ${upserted.join(', ')}${removed.length ? `; removed ${removed.join(', ')}` : ''}`)
    return { close: async () => {} }
  }
  const mod = await (deps.loadCommand ?? defaultLoad)(role.command)
  await runWith(deps.runtime(), () => mod.handle({ ...role.options, ...(deps.signal ? { signal: deps.signal } : {}) }))
  return { close: async () => {} }
}
