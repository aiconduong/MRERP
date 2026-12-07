// Port of crm_domain/management/commands/purge_superseded_snapshots.py.
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { purge_superseded, superseded_rows } from '../../snapshot_purge.js'

export const help = 'ADR-0082: delete CPQC snapshot rows that no report publication points at. ' +
  'Keeps current coverage/overlays, open collections and identity-repair originals. Safe to repeat.'

export interface Options {
  /** --dry-run: only count rows that would be deleted. */
  dry_run?: boolean
  /** --min-age-minutes (default 10, never below 10) */
  min_age_minutes?: number
  stdout?: CommandOutput
}

export async function handle(options: Options = {}): Promise<void> {
  const stdout = outputWrapper(options.stdout)
  const min_age = Math.max(10, Math.trunc(options.min_age_minutes ?? 10)) * 60 * 1000
  if (options.dry_run) {
    stdout.write(`superseded_rows=${await (await superseded_rows(null, null, min_age)).count()}`)
    return
  }
  stdout.write(`deleted_rows=${await purge_superseded(null, null, min_age)}`)
}
