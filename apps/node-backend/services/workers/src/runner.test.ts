import { describe, expect, it, vi } from 'vitest'
import { type Runtime, currentConfig, currentDb, enqueue } from '@mrerp/core'
import { crmTestApp } from '@mrerp/crm/testing'
import { task_retry } from '../../../packages/core/src/extra/crm-campaigns-b-py.js'
import { FakeQueue } from './fake_queue.js'
import { makeEnqueue } from './queue.js'
import { CRM_TASKS, ERP_TASKS, UnregisteredTask, dispatch } from './registry.js'
import { type Logger, runJob } from './runner.js'

function memoryLog(): Logger & { lines: string[] } {
  const lines: string[] = []
  return { lines, info: m => lines.push('INFO ' + m), warn: m => lines.push('WARN ' + m), error: m => lines.push('ERROR ' + m) }
}

describe('task registry', () => {
  it('knows every crm_domain shared_task name', () => {
    expect(Object.keys(CRM_TASKS).sort()).toEqual([
      'crm_domain.advance_collection', 'crm_domain.collect_campaigns', 'crm_domain.collect_facebook', 'crm_domain.dispatch_collections',
      'crm_domain.process_webcake_receipts', 'crm_domain.publish_employee_collection', 'crm_domain.publish_scheduled_collection',
      'crm_domain.purge_sources', 'crm_domain.run_one_schedule', 'crm_domain.run_schedules', 'crm_domain.sample_api_quota',
    ])
  })

  it('knows every ERP shared_task name', () => {
    expect(Object.keys(ERP_TASKS).sort()).toEqual([
      'approval_domain.create_recurring', 'approval_domain.emit_reminders', 'approval_domain.weekly_report', 'dashboard_domain.emit_deadline_notifications', 'dashboard_domain.purge_expired_data',
      'documents_domain.purge_expired_documents', 'identity_domain.retry_locks', 'leave_domain.purge_expired_sources',
      'recruitment_domain.anonymize_expired_candidates', 'rewards_domain.sync_rankings', 'task_domain.process_recurrences',
    ])
    for (const fn of Object.values(ERP_TASKS)) expect(fn).toBeTypeOf('function')
  })

  it('dispatches by name with the message args and refuses unknown names', async () => {
    const calls: unknown[][] = []
    const registry = { 'crm_domain.collect_facebook': (...a: unknown[]) => { calls.push(a); return 'ok' } }
    expect(await dispatch(registry, 'crm_domain.collect_facebook', ['j'])).toBe('ok')
    expect(calls).toEqual([['j']])
    await expect(dispatch(registry, 'crm_domain.nope', [])).rejects.toBeInstanceOf(UnregisteredTask)
    await expect(dispatch(registry, 'toString', [])).rejects.toBeInstanceOf(UnregisteredTask)
  })
})

describe('runJob', () => {
  const fakeRuntime = (over: Partial<Runtime> = {}): Runtime => ({ db: { marker: 'db' } as any, config: { marker: 'cfg' }, ...over })

  it('runs the task inside the runtime', async () => {
    const seen: unknown[] = []
    const registry = { 't.x': async (a: string) => { seen.push(a, (currentDb() as any).marker, currentConfig().marker) } }
    expect(await runJob({ id: '1', name: 't.x', data: { args: ['arg'] } }, registry, () => fakeRuntime(), memoryLog())).toBe('succeeded')
    expect(seen).toEqual(['arg', 'db', 'cfg'])
  })

  it('runs the real crm_domain.purge_sources against the CRM schema', async () => {
    const t = await crmTestApp([])
    let result: unknown
    const registry = { 'crm_domain.purge_sources': async () => { result = await CRM_TASKS['crm_domain.purge_sources']() } }
    expect(await runJob({ name: 'crm_domain.purge_sources', data: { args: [] } }, registry, () => t.rt)).toBe('succeeded')
    expect(result).toEqual({ purged: 0 })
  })

  it('routes .delay() from inside a task to the queue', async () => {
    const q = new FakeQueue()
    const registry = { 'crm_domain.run_schedules': async () => { await enqueue('crm_domain.run_one_schedule', ['conn']) } }
    await runJob({ name: 'crm_domain.run_schedules', data: { args: [] } }, registry, () => fakeRuntime({ enqueue: makeEnqueue(() => q) }), memoryLog())
    expect(q.added.map(a => [a.name, a.data])).toEqual([['crm_domain.run_one_schedule', { args: ['conn'] }]])
  })

  it('treats self.retry() as a re-enqueued task, not a failure', async () => {
    const q = new FakeQueue()
    const log = memoryLog()
    const registry = {
      'crm_domain.run_one_schedule': async (id: string, { retries = 0 }: { retries?: number } = {}) => {
        await task_retry('crm_domain.run_one_schedule', [id], { retries, max_retries: 12, countdown: Math.min(2 + retries, 10) })
      },
    }
    expect(await runJob({ id: '9', name: 'crm_domain.run_one_schedule', data: { args: ['conn', { retries: 3 }] } }, registry, () => fakeRuntime({ enqueue: makeEnqueue(() => q) }), log)).toBe('retry')
    expect(q.added).toEqual([{ name: 'crm_domain.run_one_schedule', data: { args: ['conn', { retries: 4 }] }, opts: { removeOnComplete: true, removeOnFail: 1000, delay: 5000 } }])
    expect(log.lines).toEqual(['INFO Task crm_domain.run_one_schedule[9] retry: Retry in 5s'])
  })

  it('fails the job after max_retries', async () => {
    const log = memoryLog()
    const registry = { 'crm_domain.run_one_schedule': async () => { await task_retry('crm_domain.run_one_schedule', ['c'], { retries: 12, max_retries: 12, countdown: 10 }) } }
    await expect(runJob({ id: '2', name: 'crm_domain.run_one_schedule', data: { args: ['c', { retries: 12 }] } }, registry, () => fakeRuntime(), log)).rejects.toThrow("Can't retry")
    expect(log.lines).toEqual(["ERROR Task crm_domain.run_one_schedule[2] raised unexpected: MaxRetriesExceededError: Can't retry crm_domain.run_one_schedule"])
  })

  it('drops unregistered tasks and logs no payload on failure', async () => {
    const log = memoryLog()
    expect(await runJob({ id: '3', name: 'crm_domain.gone', data: { args: ['0900000000'] } }, {}, () => fakeRuntime(), log)).toBe('unregistered')
    const registry = { 't.boom': async () => { throw new TypeError('bad state') } }
    await expect(runJob({ id: '4', name: 't.boom', data: { args: ['0900000000'] } }, registry, () => fakeRuntime(), log)).rejects.toThrow('bad state')
    expect(log.lines).toEqual([
      "ERROR Received unregistered task of type 'crm_domain.gone'. The message has been ignored and discarded.",
      'ERROR Task t.boom[4] raised unexpected: TypeError: bad state',
    ])
    expect(log.lines.join('\n')).not.toContain('0900000000')
  })
})

describe('hard time limit (Celery time_limit)', () => {
  const runtime = () => ({}) as Runtime

  it('calls the hard-limit handler when a task outlives its time_limit', async () => {
    vi.useFakeTimers()
    try {
      const hits: [string, number][] = []
      const registry = { 'crm_domain.collect_facebook': () => new Promise(() => {}) }
      void runJob({ id: '7', name: 'crm_domain.collect_facebook', data: { args: [] } as any }, registry, runtime, memoryLog(), (l, s) => hits.push([l, s]))
      await vi.advanceTimersByTimeAsync(599_000)
      expect(hits).toEqual([])
      await vi.advanceTimersByTimeAsync(1_000)
      expect(hits).toEqual([['crm_domain.collect_facebook[7]', 600]])
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not fire after the task finishes, nor for tasks without a time_limit', async () => {
    vi.useFakeTimers()
    try {
      const hits: unknown[] = []
      const registry = { 'crm_domain.collect_facebook': () => 'ok', 'crm_domain.dispatch_collections': () => new Promise(() => {}) }
      expect(await runJob({ id: '1', name: 'crm_domain.collect_facebook', data: { args: [] } as any }, registry, runtime, memoryLog(), () => hits.push(1))).toBe('succeeded')
      void runJob({ id: '2', name: 'crm_domain.dispatch_collections', data: { args: [] } as any }, registry, runtime, memoryLog(), () => hits.push(2))
      await vi.advanceTimersByTimeAsync(3_600_000)
      expect(hits).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })
})
