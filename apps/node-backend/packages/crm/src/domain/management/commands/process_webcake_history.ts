// Port of crm_domain/management/commands/process_webcake_history.py.
// Process Webcake history runs; the hourly reconciliation (ADR-0098) runs only with WEBCAKE_AUTO_RECONCILE=1.
import { setTimeout as sleep } from 'node:timers/promises'
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { process_reconciliation } from '../../sales_reconciliation.js'
import { auto_backfill, auto_blacklist } from '../../sheet_backfill.js' // ADR-0119 orders; ADR-0125 Team blacklist tab
import { process_history } from '../../webcake_history.js'
import { auto_reconcile } from '../../webcake_reconcile.js'

export const help = 'Process Webcake history runs; the hourly reconciliation (ADR-0098) runs only with WEBCAKE_AUTO_RECONCILE=1.'

export interface Options {
  loop?: boolean
  stderr?: CommandOutput
  /** Stop a --loop run (tests, graceful shutdown). */
  signal?: AbortSignal
}

const errorName = (e: unknown) => (e instanceof Error && e.name) || 'Error'

export async function handle({ loop = false, stderr, signal }: Options = {}): Promise<void> {
  const err = outputWrapper(stderr ?? process.stderr)
  while (true) {
    // close_old_connections(): the Node pool hands out a live connection per query.
    if (!await process_history()) {
      // User 02/12/2026: "Tự đọc đơn" (ADR-0107) removed; the older file-based hourly run stays off by default.
      if (!await auto_reconcile() && !await auto_backfill() && !await auto_blacklist()) {
        try {
          const { auto_pos } = await import('../../pos_sync.js')
          await auto_pos() // ADR-0111: LadiPage orders read from Pancake POS
        } catch (exc) { // POS never stops Webcake order processing
          err.write(`auto_pos: ${errorName(exc)}`)
        }
        await process_reconciliation()
        const { auto_products } = await import('../../product_auto.js')
        try {
          await auto_products() // ADR-0108: a new Team's first product list
        } catch (exc) { // never stop order processing for the catalog
          err.write(`auto_products: ${errorName(exc)}`)
        }
      }
    }
    if (!loop || signal?.aborted) return
    try {
      await sleep(1000, undefined, { signal })
    } catch {
      return
    }
  }
}
