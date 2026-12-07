// Port of crm_domain/management/commands/sync_webcake.py.
// Read Webcake history into isolated staging; never creates business orders. `--loop` repeats every 30 seconds.
import { setTimeout as sleep } from 'node:timers/promises'
import { pyJsonDumps } from '../../../../../core/src/extra/crm-cpqc-py.js'
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { sync_once } from '../../webcake_sync.js'

export const help = 'Read Webcake history into isolated staging; never creates business orders.'

export interface Options {
  loop?: boolean
  force?: boolean
  stdout?: CommandOutput
  /** Stop a --loop run (tests, graceful shutdown). */
  signal?: AbortSignal
}

export async function handle({ loop = false, force = false, stdout, signal }: Options = {}): Promise<void> {
  const out = outputWrapper(stdout)
  while (true) {
    // close_old_connections(): the Node pool hands out a live connection per query.
    const result = await sync_once({ force })
    if (result.state !== 'waiting') out.write(pyJsonDumps(result))
    if (!loop || signal?.aborted) return
    try {
      await sleep(30_000, undefined, { signal })
    } catch {
      return
    }
  }
}
