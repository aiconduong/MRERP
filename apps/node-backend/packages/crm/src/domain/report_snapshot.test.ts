// Port of test_report_snapshot.py. PGlite is one connection: the tests that need a second, concurrent writer
// connection (Postgres MVCC under a held lock) cannot run here and stay todo.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { atomic, currentDb } from '@mrerp/core'
import { describe, expect, it } from 'vitest'
import { crmTestApp } from '../platform/testing.js'
import { create, get_or_create } from './models.js'
import { report_snapshot } from './report_snapshot.js'
import { active, remember } from './request_memo.js'

const has = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))

async function setup() {
  const t = await crmTestApp([])
  const connection = await t.run(async () => {
    await get_or_create('WriteLock', { id: 1 })
    return create('CampaignConnection', { team_uuid: randomUUID() })
  })
  return { t, connection }
}

describe('SnapshotConcurrencyTests', () => {
  it.todo('test_report_returns_previous_committed_data_while_publisher_holds_lock (needs two PostgreSQL connections)')
  it.todo('test_snapshot_stays_consistent_when_writer_commits_between_queries (needs two PostgreSQL connections)')

  it('test_read_context_rejects_writes', async () => {
    const { t, connection } = await setup()
    await expect(t.run(() => report_snapshot(async () => {
      await currentDb().query('UPDATE crm_domain_campaignconnection SET revision = 2 WHERE uuid = $1', [connection.uuid])
    }))).rejects.toThrow()
    expect((await t.db.query('SELECT revision FROM crm_domain_campaignconnection')).rows[0].revision).toBe(1)
  })

  it.todo('test_schedule_does_not_occupy_worker_waiting_for_another_publisher (needs two PostgreSQL connections)')

  it.skipIf(!has('./campaign_schedule.ts'))('test_schedule_removed_before_delivery_is_a_noop', async () => {
    const { t, connection } = await setup()
    const { run_schedule } = await import('./campaign_schedule.js' as string)
    const count = async () => (await t.db.query('SELECT count(*)::int AS n FROM crm_domain_campaignschedule WHERE connection_id = $1', [connection.uuid])).rows[0].n
    expect(await count()).toBe(0)
    await t.run(() => run_schedule(connection.uuid))
    expect(await count()).toBe(0)
  })

  // Not in the Python suite: nesting and the request memo lifetime.
  it('nested snapshots share one transaction and one memo; writers keep their transaction', async () => {
    const { t, connection } = await setup()
    let computed = 0
    await t.run(() => report_snapshot(async () => {
      expect(active()).toBe(true)
      expect(remember(['k', 1], () => ++computed)).toBe(1)
      await report_snapshot(async () => { expect(remember(['k', 1], () => ++computed)).toBe(1) })
    }))
    expect(computed).toBe(1)
    await t.run(async () => { expect(active()).toBe(false); expect(remember('k', () => 'fresh')).toBe('fresh') })
    // Inside an atomic block (a publisher), the snapshot keeps the writable transaction.
    await t.run(() => atomic(() => report_snapshot(async () => {
      await currentDb().query('UPDATE crm_domain_campaignconnection SET revision = 3 WHERE uuid = $1', [connection.uuid])
    })))
    expect((await t.db.query('SELECT revision FROM crm_domain_campaignconnection')).rows[0].revision).toBe(3)
  })
})
