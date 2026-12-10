import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { currentDb } from '@mrerp/core'
import { FakeQueue } from './fake_queue.js'
import { ROLES, type RoleDeps, commandSpecifier, concurrencyFor, selectRole, startRole } from './roles.js'
import type { JobLike, Logger } from './runner.js'
import { CRM_TIMEZONE, crmBeatSchedule, schedulerSpecs } from './schedules.js'

const quiet: Logger = { info: () => {}, warn: () => {}, error: () => {} }

function deps(over: Partial<RoleDeps> = {}): RoleDeps & { consumed: { queue: string; concurrency: number; processor: (job: JobLike) => Promise<unknown> }[]; queue_: FakeQueue } {
  const q = new FakeQueue()
  const consumed: { queue: string; concurrency: number; processor: (job: JobLike) => Promise<unknown> }[] = []
  return {
    consumed, queue_: q,
    runtime: () => ({ db: { marker: 'crm-db' } as any }),
    registry: {},
    schedule: () => schedulerSpecs(crmBeatSchedule({ CRM_ENV: 'test' }), CRM_TIMEZONE),
    queue: () => q,
    consume: (queue, processor, concurrency) => { consumed.push({ queue, processor, concurrency }); return { close: async () => {} } },
    env: {},
    log: quiet,
    ...over,
  }
}

describe('selectRole', () => {
  it('reads argv first, then WORKER_ROLE, and maps the ERP compose names', () => {
    expect(selectRole(['node', 'main.ts', 'crm-beat'], { WORKER_ROLE: 'crm-worker' }).name).toBe('crm-beat')
    expect(selectRole(['node', 'main.ts'], { WORKER_ROLE: 'report-warmer' }).name).toBe('report-warmer')
    expect(selectRole(['node', 'main.ts', 'worker'], {}).name).toBe('erp-worker')
    expect(selectRole(['node', 'main.ts', 'beat'], {}).name).toBe('erp-beat')
    expect(() => selectRole(['node', 'main.ts', 'flower'], {})).toThrow("Unknown worker role 'flower'")
    expect(() => selectRole(['node', 'main.ts'], {})).toThrow('Unknown worker role')
  })

  it('covers every production role', () => {
    expect(Object.keys(ROLES)).toEqual(['crm-worker', 'crm-beat', 'google-sync-worker', 'shopee-sync-worker', 'webcake-history-worker', 'webcake-webhook-worker', 'report-warmer', 'erp-worker', 'erp-beat'])
    expect(['google-sync-worker', 'webcake-history-worker', 'webcake-webhook-worker', 'report-warmer'].map(r => {
      const role = ROLES[r]
      return role.kind === 'loop' ? [role.command, role.options] : null
    })).toEqual([
      ['google_sync', { loop: true }], ['process_webcake_history', { loop: true }], ['process_webcake_webhooks', { loop: true }], ['warm_reports', { loop: true }],
    ])
  })
})

describe('concurrency', () => {
  it('is 1 for crm-worker (facebook_celery.py --concurrency=1), CPU count for the ERP worker, WORKER_CONCURRENCY overrides', () => {
    const crm = ROLES['crm-worker'], erp = ROLES['erp-worker']
    if (crm.kind !== 'worker' || erp.kind !== 'worker') throw new Error('worker roles')
    expect(concurrencyFor(crm, {})).toBe(1)
    expect(concurrencyFor(crm, { WORKER_CONCURRENCY: '4' })).toBe(4)
    expect(concurrencyFor(erp, {})).toBeGreaterThanOrEqual(1)
  })
})

describe('startRole', () => {
  it('worker: consumes the celery queue and runs jobs through the registry', async () => {
    const seen: unknown[] = []
    const d = deps({ registry: { 'crm_domain.collect_facebook': async (id: string) => { seen.push(id, (currentDb() as any).marker) } } })
    await startRole(ROLES['crm-worker'], d)
    expect(d.consumed.map(c => [c.queue, c.concurrency])).toEqual([['celery', 1]])
    expect(await d.consumed[0].processor({ id: '1', name: 'crm_domain.collect_facebook', data: { args: ['job'] } })).toBe('succeeded')
    expect(seen).toEqual(['job', 'crm-db'])
  })

  // ADR-0144: crm-worker runs one job at a time, so a queued sample waited 7-20 minutes behind collections.
  it('crm-worker: samples the API quota every minute without waiting for the queue', async () => {
    vi.useFakeTimers()
    try {
      let samples = 0
      const d = deps({ registry: { 'crm_domain.sample_api_quota': async () => { samples++ } } })
      const handle = await startRole(ROLES['crm-worker'], d)
      await vi.advanceTimersByTimeAsync(120_000)
      expect(samples).toBe(2)
      await handle.close()
      await vi.advanceTimersByTimeAsync(120_000)
      expect(samples).toBe(2)
    } finally { vi.useRealTimers() }
  })

  it('beat: installs the schedule as job schedulers on the celery queue', async () => {
    const d = deps()
    await startRole(ROLES['crm-beat'], d)
    expect([...d.queue_.schedulers.entries()].map(([id, s]) => [id, s.template.name, s.repeat])).toEqual([
      ['crm-source-retention', 'crm_domain.purge_sources', { every: 86_400_000 }],
      ['crm-continue-insights', 'crm_domain.dispatch_collections', { every: 10_000 }],
      ['crm-daily-schedules', 'crm_domain.run_schedules', { every: 60_000 }],
      ['crm-webcake-inbox', 'crm_domain.process_webcake_receipts', { every: 15_000 }],
    ])
    expect(d.consumed).toEqual([])
  })

  it('loop: runs the command handle({loop: true}) inside the runtime', async () => {
    const calls: unknown[] = []
    const d = deps({
      loadCommand: async name => ({ handle: async (o?: Record<string, unknown>) => { calls.push(name, o, (currentDb() as any).marker) } }),
    })
    await startRole(ROLES['webcake-webhook-worker'], d)
    expect(calls).toEqual(['process_webcake_webhooks', { loop: true }, 'crm-db'])
  })

  it('loop: an exception from handle() ends the role (the container restarts it)', async () => {
    const d = deps({ loadCommand: async () => ({ handle: async () => { throw new Error('db gone') } }) })
    await expect(startRole(ROLES['webcake-history-worker'], d)).rejects.toThrow('db gone')
  })

  it('loop: passes the shutdown signal to the command', async () => {
    const abort = new AbortController()
    let got: unknown
    const d = deps({ signal: abort.signal, loadCommand: async () => ({ handle: async (o?: Record<string, unknown>) => { got = o } }) })
    await startRole(ROLES['google-sync-worker'], d)
    expect(got).toEqual({ loop: true, signal: abort.signal })
  })

  it('resolves loop commands to the ported management commands', () => {
    for (const command of ['google_sync', 'warm_reports']) {
      const path = fileURLToPath(commandSpecifier(command)).replace(/\.js$/, '.ts')
      expect(path.replace(/\\/g, '/')).toMatch(new RegExp(`packages/crm/src/domain/management/commands/${command}\\.ts$`))
      expect(existsSync(path)).toBe(true)
    }
  })
})
