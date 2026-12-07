// Port of crm_domain/management/commands/google_sync.py.
// ADR-0096: read Google Ads costs at the Facebook slots. `--loop` checks every 60 seconds (own service,
// so the Facebook worker is never touched); without it, one pass for the current slot. `--since YYYY-MM-DD`: one
// backfill pass from that date (inside the current month) to today.
import { setTimeout as sleep } from 'node:timers/promises'
import { fromIsoDate } from '../../../../../core/src/extra/crm-facebook-helpers.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { backfill, tick } from '../../google_sync.js'

export const help = 'Read Google Ads costs owed by the current slot (ADR-0096).'

export interface Options {
  loop?: boolean
  interval?: number
  /** --since YYYY-MM-DD (date.fromisoformat) */
  since?: string | null
  stdout?: CommandOutput
  /** Stop a --loop run (tests, graceful shutdown). */
  signal?: AbortSignal
}

export async function handle({ loop = false, interval = 60, since = null, stdout, signal }: Options = {}): Promise<void> {
  const out = outputWrapper(stdout)
  if (since) {
    const day = fromIsoDate(since)
    if (day === null) throw new CommandError(`Error: argument --since: invalid fromisoformat value: '${since}'`, 2)
    const [ok, failed] = await backfill(day)
    out.write(`google_backfill ok=${ok} failed=${failed}`)
    return
  }
  while (true) {
    try {
      const done = await tick()
      if (done || !loop) out.write(`google_sync read=${done}`)
    } catch (e) {
      console.error('google_sync_pass_failed', (e as Error)?.name) // the next pass tries again
    }
    if (!loop || signal?.aborted) return
    try {
      await sleep(Math.max(15, Math.min(600, interval)) * 1000, undefined, { signal })
    } catch {
      return
    }
  }
}
