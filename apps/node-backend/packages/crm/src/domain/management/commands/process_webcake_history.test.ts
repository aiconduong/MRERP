// process_webcake_history has no Python test; Node check of the order of one worker pass.
import { describe, expect, it, vi } from 'vitest'
import { stringIO } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { crmTestApp } from '../../../platform/testing.js'

const calls = vi.hoisted(() => [] as string[])
const answers = vi.hoisted(() => ({ history: false }))
vi.mock('../../webcake_history.js', () => ({ process_history: async () => { calls.push('history'); return answers.history } }))
vi.mock('../../webcake_reconcile.js', () => ({ auto_reconcile: async () => { calls.push('reconcile'); return false } }))
vi.mock('../../sheet_backfill.js', () => ({
  auto_backfill: async () => { calls.push('backfill'); return false },
  auto_blacklist: async () => { calls.push('blacklist'); return false },
}))
vi.mock('../../pos_sync.js', () => ({ auto_pos: async () => { calls.push('pos'); throw new TypeError('x') } }))
vi.mock('../../sales_reconciliation.js', () => ({ process_reconciliation: async () => { calls.push('reconciliation'); return false } }))
vi.mock('../../product_auto.js', () => ({ auto_products: async () => { calls.push('products'); return false } }))
const { handle } = await import('./process_webcake_history.js')

describe('process_webcake_history', () => {
  it('runs the other steps only when no history run worked; a POS failure is named, never raised', async () => {
    const t = await crmTestApp([])
    const err = stringIO()
    await t.run(() => handle({ stderr: err }))
    expect(calls).toEqual(['history', 'reconcile', 'backfill', 'blacklist', 'pos', 'reconciliation', 'products'])
    expect(err.getvalue()).toBe('auto_pos: TypeError\n')
    calls.length = 0
    answers.history = true
    await t.run(() => handle({ stderr: err }))
    expect(calls).toEqual(['history'])
  })
})
