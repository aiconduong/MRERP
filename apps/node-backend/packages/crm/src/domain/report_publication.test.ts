// Port of test_ranking_sync.PublicationTests.test_months_idempotency_and_rollback (record_publication).
import { atomic } from '@mrerp/core'
import { describe, expect, it } from 'vitest'
import { crmTestApp } from '../platform/testing.js'
import { record_publication } from './report_publication.js'

describe('PublicationTests', () => {
  it('test_months_idempotency_and_rollback', async () => {
    const t = await crmTestApp([])
    for (let i = 0; i < 2; i++) {
      await t.run(() => atomic(() => record_publication('sheet', 'fixture', '2026-09-30', '2026-10-02')))
    }
    expect((await t.db.query('SELECT month FROM crm_domain_reportpublication ORDER BY month')).rows.map((r: any) => r.month)).toEqual(['2026-09', '2026-10'])
    await expect(t.run(() => atomic(async () => {
      await record_publication('sheet', 'rolled-back', '2026-11-01', '2026-11-01')
      throw new Error('RuntimeError')
    }))).rejects.toThrow('RuntimeError')
    expect((await t.db.query('SELECT count(*)::int AS n FROM crm_domain_reportpublication')).rows[0].n).toBe(2)
    expect((await t.db.query("SELECT key FROM crm_domain_reportpublication ORDER BY key")).rows.map((r: any) => r.key)).toEqual(['sheet:fixture:2026-09', 'sheet:fixture:2026-10'])
  })
  // test_sheet_commit_emits_once_but_preview_does_not belongs to the sheet_metrics port.
})
