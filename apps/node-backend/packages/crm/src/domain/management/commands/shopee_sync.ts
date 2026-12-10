// ADR-0149: read Shopee Ads costs and Shopee orders at the Facebook/Google slots. `--loop` checks every 60 seconds
// in its own service (the other CRM workers stay stopped); without it, one pass for the current slot.
// `--backfill YYYY-MM-DD`: one pass from that date (inside the current month, never before 01/12/2026) to today.
import { setTimeout as sleep } from 'node:timers/promises'
import { fromIsoDate } from '../../../../../core/src/extra/crm-facebook-helpers.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { backfill, tick } from '../../shopee_sync.js'

export const help = 'Read Shopee Ads costs and orders owed by the current slot (ADR-0149).'

export interface Options {
  loop?: boolean
  interval?: number
  /** --backfill YYYY-MM-DD */
  backfill?: string | null
  stdout?: CommandOutput
  /** Stop a --loop run (tests, graceful shutdown). */
  signal?: AbortSignal
}

export async function handle({ loop = false, interval = 60, backfill: since = null, stdout, signal }: Options = {}): Promise<void> {
  const out = outputWrapper(stdout)
  if (since) {
    const day = fromIsoDate(since)
    if (day === null) throw new CommandError(`Error: argument --backfill: invalid fromisoformat value: '${since}'`, 2)
    const [ok, failed] = await backfill(day)
    out.write(`shopee_backfill ok=${ok} failed=${failed}`)
    return
  }
  while (true) {
    try {
      const done = await tick()
      if (done || !loop) out.write(`shopee_sync read=${done}`)
    } catch (e) {
      console.error('shopee_sync_pass_failed', (e as Error)?.name) // the next pass tries again
    }
    if (!loop || signal?.aborted) return
    try {
      await sleep(Math.max(15, Math.min(600, interval)) * 1000, undefined, { signal })
    } catch {
      return
    }
  }
}
