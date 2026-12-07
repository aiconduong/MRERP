// Node checks of the process_webcake_webhooks command (no Python test exists for it).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { stringIO } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { crmTestApp } from '../../../platform/testing.js'
import { handle, help } from './process_webcake_webhooks.js'

describe('process_webcake_webhooks', () => {
  it('reports a retry without details when the Webcake configuration is unreadable', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'webcake-command-'))
    try {
      const t = await crmTestApp([], { config: { extra: { WEBCAKE_TEST_CONFIG: join(dir, 'missing.json') } } })
      const stdout = stringIO(), stderr = stringIO()
      await t.run(() => handle({ stdout, stderr }))
      expect(stdout.getvalue()).toBe('')
      expect(stderr.getvalue()).toBe('webcake_inbox_retry_required\n')
      expect(help).toBe('Process durable Webcake inbox; no browser/session token or provider polling.')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('writes nothing when no receipt is due', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'webcake-command-'))
    try {
      const file = join(dir, 'webcake-test.json')
      writeFileSync(file, JSON.stringify({
        enabled: true, token: 'synthetic-'.repeat(10), amount: '1', currency: 'VND',
        report_webhook: { enabled: true, publish_enabled: true, report_binding: { page_id: '00000000-0000-4000-8000-000000000009' } },
      }))
      const t = await crmTestApp([], { config: { extra: { WEBCAKE_TEST_CONFIG: file } } })
      const stdout = stringIO(), stderr = stringIO()
      await t.run(() => handle({ stdout, stderr }))
      expect([stdout.getvalue(), stderr.getvalue()]).toEqual(['', ''])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
