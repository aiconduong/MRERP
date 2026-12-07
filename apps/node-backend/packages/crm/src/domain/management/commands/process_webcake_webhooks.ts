// Port of crm_domain/management/commands/process_webcake_webhooks.py.
// Process the durable Webcake inbox; `--loop` checks again every second. No payloads, credentials or raw upstream
// errors in the output.
import { setTimeout as sleep } from 'node:timers/promises'
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { config } from '../../webcake_test.js'
import { process_pending } from '../../webcake_webhook.js'

export const help = 'Process durable Webcake inbox; no browser/session token or provider polling.'

export interface Options {
  loop?: boolean
  stdout?: CommandOutput
  stderr?: CommandOutput
  /** Stop a --loop run (tests, graceful shutdown). */
  signal?: AbortSignal
}

export async function handle({ loop = false, stdout, stderr, signal }: Options = {}): Promise<void> {
  const out = outputWrapper(stdout)
  const err = outputWrapper(stderr ?? process.stderr)
  while (true) {
    // close_old_connections(): every pass takes its own connection from the pool.
    try {
      const count = await process_pending(await config())
      if (count) out.write(`webcake_inbox_checked=${count}`)
    } catch {
      // No payloads, credentials or raw upstream errors in logs.
      err.write('webcake_inbox_retry_required')
    }
    if (!loop || signal?.aborted) return
    try {
      await sleep(1000, undefined, { signal })
    } catch {
      return
    }
  }
}
