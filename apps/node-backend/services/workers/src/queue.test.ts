import { describe, expect, it } from 'vitest'
import { FakeQueue } from './fake_queue.js'
import { makeEnqueue, syncSchedulers } from './queue.js'

describe('makeEnqueue (task.delay / apply_async)', () => {
  it('adds a job named after the Celery task on the default queue', async () => {
    const queues: Record<string, FakeQueue> = {}
    const enqueue = makeEnqueue(n => (queues[n] ??= new FakeQueue(n)))
    await enqueue('crm_domain.collect_facebook', ['job-1'])
    expect(Object.keys(queues)).toEqual(['celery'])
    expect(queues.celery.added).toEqual([{ name: 'crm_domain.collect_facebook', data: { args: ['job-1'] }, opts: { removeOnComplete: true, removeOnFail: 1000 } }])
  })

  it('turns countdown into a delay and honours an explicit queue', async () => {
    const queues: Record<string, FakeQueue> = {}
    const enqueue = makeEnqueue(n => (queues[n] ??= new FakeQueue(n)))
    await enqueue('crm_domain.run_one_schedule', ['c', { retries: 1 }], { countdown: 3 })
    await enqueue('crm_domain.purge_sources', [], { queue: 'other', countdown: 0 })
    expect(queues.celery.added[0].opts).toEqual({ removeOnComplete: true, removeOnFail: 1000, delay: 3000 })
    expect(queues.celery.added[0].data).toEqual({ args: ['c', { retries: 1 }] })
    expect(queues.other.added[0].opts).toEqual({ removeOnComplete: true, removeOnFail: 1000 })
  })
})

describe('syncSchedulers (beat start-up)', () => {
  it('upserts the configured entries and removes the ones no longer in settings', async () => {
    const q = new FakeQueue()
    await q.upsertJobScheduler('identity-retry-locks', { every: 60_000 }, { name: 'identity_domain.retry_locks' })
    const result = await syncSchedulers(q, [{ id: 'approval-reminders', task: 'approval_domain.emit_reminders', args: [], repeat: { every: 300_000 } }])
    expect(result).toEqual({ upserted: ['approval-reminders'], removed: ['identity-retry-locks'] })
    expect([...q.schedulers.entries()]).toEqual([['approval-reminders', {
      repeat: { every: 300_000 }, template: { name: 'approval_domain.emit_reminders', data: { args: [] }, opts: { removeOnComplete: true, removeOnFail: 1000 } },
    }]])
  })

  it('is idempotent across restarts', async () => {
    const q = new FakeQueue()
    const specs = [{ id: 'crm-continue-insights', task: 'crm_domain.dispatch_collections', args: [], repeat: { every: 10_000 } }]
    await syncSchedulers(q, specs)
    expect(await syncSchedulers(q, specs)).toEqual({ upserted: ['crm-continue-insights'], removed: [] })
    expect(q.schedulers.size).toBe(1)
  })
})
