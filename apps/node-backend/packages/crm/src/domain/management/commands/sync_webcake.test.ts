// sync_webcake has no Python test; Node check of the command's output.
import { describe, expect, it } from 'vitest'
import { stringIO } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { crmTestApp } from '../../../platform/testing.js'
import { handle } from './sync_webcake.js'

describe('sync_webcake', () => {
  it('prints the result of one pass as Python json.dumps', async () => {
    const t = await crmTestApp([], { config: { extra: { WEBCAKE_SYNC_CONFIG: '/nonexistent/webcake-sync.json' } } })
    const out = stringIO()
    await t.run(() => handle({ stdout: out }))
    expect(out.getvalue()).toBe('{"state": "disabled_or_invalid_configuration"}\n')
  })
})
