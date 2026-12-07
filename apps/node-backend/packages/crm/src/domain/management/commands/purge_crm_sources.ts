// Port of crm_domain/management/commands/purge_crm_sources.py.
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { purge_sources } from '../../tasks.js'

export const help = 'Remove expired CRM source files only; retain imported data and audit.'

/** Writes str(purge_sources()), i.e. "{'purged': N}". */
export async function handle(options: { stdout?: CommandOutput } = {}): Promise<void> {
  const result = await purge_sources()
  outputWrapper(options.stdout).write(`{'purged': ${result.purged}}`)
}
