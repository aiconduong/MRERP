// Port of crm_domain/management/commands/recover_webcake_attribution.py.
import { pyJsonDumps } from '../../../../../core/src/extra/crm-sheet-a-pyio.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { recover_unassigned } from '../../webcake_attribution.js'

export const help = 'Recover only pending unassigned Webcake receipts from explicit Ads fields.'

export interface Options { team: string; apply?: boolean; stdout?: CommandOutput }

export async function handle(options: Options): Promise<void> {
  const stdout = outputWrapper(options.stdout)
  let team: string
  try {
    team = pyUUID(options.team) // argparse type=uuid.UUID
  } catch {
    throw new CommandError(`Error: argument --team: invalid UUID value: '${options.team}'`)
  }
  const result: unknown = await recover_unassigned(team, { apply: !!options.apply })
  stdout.write(pyJsonDumps(result instanceof Map ? Object.fromEntries(result) : result))
}
