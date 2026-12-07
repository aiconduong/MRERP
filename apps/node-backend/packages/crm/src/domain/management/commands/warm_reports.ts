// Port of crm_domain/management/commands/warm_reports.py.
// Keep recently viewed Team reports warm in the shared report cache (ADR-0081). Read-only on business data.
// The worker wraps each loop round in its runtime (runWith) the way close_old_connections() refreshed Django's.
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { warm_once } from '../../report_warm.js'
import { purge_superseded } from '../../snapshot_purge.js'

export const help = 'Keep recently viewed Team reports warm in the shared report cache (ADR-0081). Read-only on business data.'

export interface Options {
  /** --loop */
  loop?: boolean
  stdout?: CommandOutput
  stderr?: CommandOutput
  /** Test hook for time.sleep (seconds). */
  sleep?: (seconds: number) => Promise<void>
}

const monotonic = () => performance.now() / 1000
const pyInt = (v: string): number => {
  const s = v.trim().replace(/(?<=\d)_(?=\d)/g, '')
  if (!/^[+-]?\d+$/.test(s)) throw new Error(`invalid literal for int() with base 10: '${v}'`)
  return Number(s)
}

export async function handle(options: Options = {}): Promise<void> {
  const stdout = outputWrapper(options.stdout)
  const stderr = outputWrapper(options.stderr ?? process.stderr)
  const sleep = options.sleep ?? (s => new Promise<void>(r => setTimeout(r, s * 1000)))
  const interval = Math.max(30, pyInt(process.env.CRM_REPORT_WARM_SECONDS ?? '60'))
  // ADR-0082: scheduled publications may run in an older worker image; clean up here too.
  const purge_every = Math.max(5, pyInt(process.env.CRM_SNAPSHOT_PURGE_MINUTES ?? '30')) * 60
  // Python started from 0.0 on a clock counting from boot, so the first round always purged.
  let last_purge = -Infinity
  for (;;) {
    const started = monotonic()
    try {
      const count = await warm_once(m => stdout.write(m))
      if (count) stdout.write(`report_warm_pages=${count} seconds=${(monotonic() - started).toFixed(1)}`)
    } catch {
      // No report data or identities in logs.
      stderr.write('report_warm_retry_required')
    }
    if (monotonic() - last_purge >= purge_every) {
      last_purge = monotonic()
      try {
        const removed = await purge_superseded()
        if (removed) stdout.write(`snapshot_rows_purged=${removed}`)
      } catch {
        stderr.write('snapshot_purge_retry_required')
      }
    }
    if (!options.loop) return
    await sleep(Math.max(1.0, interval - (monotonic() - started)))
  }
}
