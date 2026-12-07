// Not in the Python suite: the auto_resolve_review command (ADR-0085) on synthetic waiting receipts.
// Phones and names are synthetic; the output carries only counts.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { stringIO } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { crmTestApp } from '../../../platform/testing.js'
import { create } from '../../models.js'
import { decide, handle, help } from './auto_resolve_review.js'

describe('auto_resolve_review', () => {
  let dir = ''
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = '' })

  async function setUp() {
    dir = mkdtempSync(join(tmpdir(), 'auto-resolve-'))
    const blacklist = join(dir, 'phone-blacklist.json')
    writeFileSync(blacklist, JSON.stringify({ version: 1, entries: [] }))
    const page = randomUUID(), team = randomUUID()
    const c = {
      enabled: true, token: 'synthetic-'.repeat(10), amount: '10000', currency: 'VND', report_webhook: {
        enabled: true, publish_enabled: true, verified_form_submitted: true, source_timezone: 'UTC', product: 'Synthetic product',
        organization_id: 'synthetic', actor_uuid: randomUUID(), team_uuid: team, location: `https://example.com/preview/${page}/`,
        report_binding: { employee_uuid: randomUUID(), employee_code: 'QA', page_id: page, currency: 'VND', price_mode: 'source',
          verified_page_currency: 'VND', date_from: '2026-01-01', new_orders_from: '2026-01-01T00:00:00Z' } },
    }
    const config = join(dir, 'config.json')
    writeFileSync(config, JSON.stringify(c))
    const t = await crmTestApp([], { config: { extra: { WEBCAKE_BLACKLIST_PATH: blacklist, WEBCAKE_TEST_CONFIG: config } } })
    t.rt.now = () => new Date('2026-12-05T03:00:00Z')
    const receipt = (display: string, second: number, over: Record<string, any>) => t.run(() => create('WebcakeWebhookInbox', {
      organization_id: 'synthetic', page_id: page, display_id: display, payload_hash: 'h' + display, config_hash: 'c',
      payload: { full_name: 'Synthetic ' + display, phone_number: '0900000001', inserted_at: '2026-12-05T02:00:00Z' },
      received_at: new Date(`2026-12-05T02:00:${String(second).padStart(2, '0')}Z`), last_received_at: new Date('2026-12-05T02:00:00Z'),
      team_uuid: team, source_day: '2026-12-05', state: 'pending', reason: 'received', normalized_phone: '900000001', ...over,
    }))
    const group = 'g'.repeat(64)
    await receipt('1', 1, { reason: 'suspected_duplicate', duplicate_group: group })
    await receipt('2', 2, { reason: 'suspected_duplicate', duplicate_group: group })
    await receipt('3', 3, { reason: 'ads_identity_unverified', payload: { full_name: 'Synthetic 3', phone_number: '123' }, normalized_phone: '' })
    await receipt('4', 4, { reason: 'ads_identity_unverified', normalized_phone: '900000004' })
    await receipt('5', 5, { state: 'accepted', reason: '' })
    return t
  }

  const states = (t: any) => t.db.query('SELECT display_id, state, reason, review_version FROM crm_domain_webcakewebhookinbox ORDER BY display_id').then((r: any) => r.rows)

  it('dry run counts what an applied run does and changes nothing', async () => {
    const t = await setUp()
    const before = await states(t)
    const out = stringIO()
    await t.run(() => handle({ dry_run: true, stdout: out }))
    expect(out.getvalue()).toBe('dry-run waiting=4 duplicate_auto_excluded=1 invalid_phone_auto_excluded=1 queue_first=1 unchanged=1\n')
    expect(await states(t)).toEqual(before)
    expect(help).toContain('--dry-run')
  })

  it('applied: the first of a group is queued, repeats and bad phones are dropped, the rest stays', async () => {
    const t = await setUp()
    const out = stringIO()
    await t.run(() => handle({ stdout: out }))
    expect(out.getvalue()).toBe('applied waiting=4 duplicate_auto_excluded=1 invalid_phone_auto_excluded=1 queue_first=1 unchanged=1\n')
    expect(await states(t)).toEqual([
      { display_id: '1', state: 'pending', reason: 'suspected_duplicate', review_version: 2 },
      { display_id: '2', state: 'excluded', reason: 'duplicate_auto_excluded', review_version: 2 },
      { display_id: '3', state: 'excluded', reason: 'invalid_phone_auto_excluded', review_version: 2 },
      { display_id: '4', state: 'pending', reason: 'ads_identity_unverified', review_version: 1 },
      { display_id: '5', state: 'accepted', reason: '', review_version: 1 },
    ])
    const first = (await t.db.query<any>("SELECT next_attempt_at FROM crm_domain_webcakewebhookinbox WHERE display_id = '1'")).rows[0]
    expect(first.next_attempt_at).not.toBeNull()
    // Safe to run again: the queued first order stays queued (it is the first of its group), nothing else moves.
    const again = stringIO()
    await t.run(() => handle({ stdout: again }))
    expect(again.getvalue()).toBe('applied waiting=2 queue_first=1 unchanged=1\n')
  })

  it('decide: no product and an unknown page', async () => {
    const t = await setUp()
    const row = (await t.db.query<any>("SELECT * FROM crm_domain_webcakewebhookinbox WHERE display_id = '4'")).rows[0]
    expect(await t.run(() => decide({ ...row, reason: 'book_selection_missing', normalized: {} }))).toBe('no_product_auto_excluded')
    expect(await t.run(() => decide({ ...row, reason: 'book_selection_missing', normalized: { selection_unread: true } }))).toBeNull()
    await t.db.query("UPDATE crm_domain_webcakewebhookinbox SET page_id = $1 WHERE display_id = '3'", [randomUUID()])
    const out = stringIO()
    await t.run(() => handle({ stdout: out }))
    expect(out.getvalue()).toContain('no_page_config=1')
  })
})
