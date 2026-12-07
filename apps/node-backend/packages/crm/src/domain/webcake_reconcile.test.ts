// webcake_reconcile has no Python test; these are Node checks of the ported behaviour (ADR-0098).
// webcake_test.config / webcake_webhook.page_configs (not ported yet) give the Team's automation identity.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'

const pages = vi.hoisted(() => ({ configs: [] as any[] }))
vi.mock('./webcake_test.js', () => ({ config: async () => ({}) }))
vi.mock('./webcake_webhook.js', () => ({ page_configs: async () => pages.configs }))

const reconcile = await import('./webcake_reconcile.js')

const A = randomUUID()
const KEY = { organization_id: '144218', team_uuid: A, token: 'x'.repeat(40), enabled: true }

describe('webcake_reconcile', () => {
  let t: CrmTestApp
  let dir = ''
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wc-reconcile-'))
    const file = join(dir, 'config.json')
    writeFileSync(file, JSON.stringify({ connections: [KEY] }))
    t = await crmTestApp([], { config: { extra: { WEBCAKE_HISTORY_CONFIG: file, WEBCAKE_AUTO_RECONCILE: '1' } } })
    t.rt.now = () => new Date('2026-12-07T05:00:00Z')
    pages.configs = [{ team_uuid: A, actor_uuid: '00000000-0000-4000-8000-0000000000aa' }]
  })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  it('is off unless WEBCAKE_AUTO_RECONCILE=1, and drop statuses are digits only', async () => {
    t.config.extra.WEBCAKE_AUTO_RECONCILE = '0'
    expect(await t.run(() => reconcile.auto_reconcile())).toBe(false)
    t.config.extra.WEBCAKE_RECONCILE_DROP_STATUSES = ' 4, x,15,,٦'
    expect([...t.run(() => reconcile.drop_statuses())]).toEqual([4, 15, 6])
  })

  it('starts one hourly run over yesterday and today, then waits an hour', async () => {
    expect(await t.run(() => reconcile.auto_reconcile())).toBe(true)
    const runs = (await t.db.query<any>('SELECT * FROM crm_domain_webcakehistoryrun')).rows
    expect(runs.map(r => [r.date_from, r.state, r.organization_id, r.actor_uuid])).toEqual([['2026-12-06', 'queued', '144218', '00000000-0000-4000-8000-0000000000aa']])
    const audit = (await t.db.query<any>('SELECT * FROM crm_domain_audit')).rows
    expect(audit.map(a => [a.action, a.after, a.object_uuid])).toEqual([['webcake_reconcile.started', { team_uuid: A, date_from: '2026-12-06' }, runs[0].uuid]])
    await t.db.query(`UPDATE crm_domain_webcakehistoryrun SET state = 'done'`)
    t.rt.now = () => new Date('2026-12-07T05:30:00Z')
    expect(await t.run(() => reconcile.auto_reconcile())).toBe(false)
    t.rt.now = () => new Date(Date.now() + 2 * 3600_000)
    pages.configs = []
    expect(await t.run(() => reconcile.auto_reconcile())).toBe(false) // no automation identity: no run
  })

  it('a ready automatic run goes to import and reports cancelled orders already counted', async () => {
    const page = randomUUID()
    const run = await t.run(() => create('WebcakeHistoryRun', { team_uuid: A, actor_uuid: randomUUID(), organization_id: '144218',
      date_from: '2026-12-06', until: '2026-12-07T04:55:00Z', credential_revision: 'r', state: 'ready',
      rows: [{ display_id: '7', page_id: page, details: { status: 4 } }, { display_id: '8', page_id: page, details: { status: 1 } }],
      results: [{ reason: 'ready' }, { reason: 'existing' }] }))
    await t.run(async () => {
      await create('Audit', { actor_uuid: run.actor_uuid, action: reconcile.STARTED, kind: 'webcake_history', object_uuid: run.uuid,
        after: { team_uuid: A }, created_at: new Date('2026-12-07T04:00:00Z') })
      const source = await create('WebcakeSourceOrder', { organization_id: '144218', source_id: randomUUID(), display_id: '7',
        source_created_at: new Date(), source_updated_at: new Date(), details: { page_id: page }, last_seen_at: new Date() })
      const binding = (await t.db.query<any>(`INSERT INTO crm_domain_webcakereportbinding (attribution_key, reporting_enabled, organization_id, page_id, employee_uuid,
        team_uuid, employee_code, date_from, new_orders_from, price_mode, currency) VALUES ('', true, '144218', $1, $2, $3, 'QA', '2026-12-01', now(), 'x', 'PHP') RETURNING id`,
        [page, randomUUID(), A])).rows[0]
      await t.db.query(`INSERT INTO crm_domain_webcakereportorder (date, state, reason, currency, business_hash, revision, updated_at, binding_id, source_id)
        VALUES ('2026-12-06', 'accepted', '', 'PHP', 'h', 1, now(), $1, $2)`, [binding.id, source.id])
    })
    expect(await t.run(() => reconcile.auto_reconcile())).toBe(true)
    const after = (await t.db.query<any>('SELECT state FROM crm_domain_webcakehistoryrun WHERE uuid = $1', [run.uuid])).rows[0]
    expect(after.state).toBe('importing')
    const audit = (await t.db.query<any>(`SELECT after FROM crm_domain_audit WHERE action = 'webcake_reconcile.import'`)).rows[0]
    expect(audit.after).toEqual({ team_uuid: A, ready: 1, status_review: [{ display_id: '7', status: 4, dropped: false }] })
    expect((await t.db.query<any>('SELECT state FROM crm_domain_webcakereportorder')).rows[0].state).toBe('accepted')
    // With status 4 listed, the order is dropped.
    t.config.extra.WEBCAKE_RECONCILE_DROP_STATUSES = '4'
    expect(await t.run(() => reconcile.drop_cancelled(run))).toEqual([{ display_id: '7', status: 4, dropped: true }])
    const report = (await t.db.query<any>('SELECT state, reason, revision FROM crm_domain_webcakereportorder')).rows[0]
    expect(report).toEqual({ state: 'excluded', reason: 'source_status_cancelled', revision: 2 })
  })
})
