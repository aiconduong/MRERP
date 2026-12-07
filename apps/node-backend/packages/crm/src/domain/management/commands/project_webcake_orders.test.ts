// project_webcake_orders has no Python test; Node check with no Webcake page configured.
import { describe, expect, it, vi } from 'vitest'
import { stringIO } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { crmTestApp } from '../../../platform/testing.js'

vi.mock('../../webcake_test.js', () => ({ config: async () => ({}) }))
vi.mock('../../webcake_webhook.js', () => ({ page_configs: async () => [] }))
const { handle } = await import('./project_webcake_orders.js')

describe('project_webcake_orders', () => {
  it('reports how many accepted orders were projected', async () => {
    const t = await crmTestApp([])
    const out = stringIO()
    await t.run(() => handle({ stdout: out }))
    expect(out.getvalue()).toBe('Projected 0 accepted orders; no revenue change.\n')
  })
})
