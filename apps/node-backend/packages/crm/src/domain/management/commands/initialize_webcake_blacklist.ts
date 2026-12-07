// Port of crm_domain/management/commands/initialize_webcake_blacklist.py.
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { now } from '@mrerp/core'
import { pyIsoUtc, pyJsonDumps } from '../../../../../core/src/extra/crm-sheet-a-pyio.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { pyDecodeUtf8 } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { atomic_write, parse_numbers, path } from '../../webcake_blacklist.js'

export const help = 'Operator-only first initialization from a reviewed private list; never replaces an existing config.'

export interface Options { source: string; reason: string; stdout?: CommandOutput }

export async function handle(options: Options): Promise<void> {
  const stdout = outputWrapper(options.stdout)
  const target = path()
  if (existsSync(target)) throw new CommandError('Blacklist already exists. Use the versioned management API.')
  const source = JSON.parse(pyDecodeUtf8(await readFile(options.source)))
  if (!Object.prototype.hasOwnProperty.call(source ?? {}, 'numbers')) throw new Error("KeyError: 'numbers'")
  const [numbers, invalid, duplicates] = parse_numbers(source.numbers)
  if (invalid.length || !numbers.length) throw new CommandError('Source has invalid or empty data.')
  await mkdir(dirname(target), { recursive: true })
  const at = pyIsoUtc(now())
  const data = {
    version: 1, entries: numbers.map(n => ({ phone: n, blocked: true, reason: options.reason })),
    audit: [{ version: 1, actor: 'local_operator', at, reason: options.reason, count: numbers.length }],
  }
  await atomic_write(target, data)
  stdout.write(pyJsonDumps({ version: 1, imported: numbers.length, duplicate_input: duplicates, invalid: 0 }))
}
