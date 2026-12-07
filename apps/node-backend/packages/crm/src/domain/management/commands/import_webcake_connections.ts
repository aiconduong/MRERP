// Port of crm_domain/management/commands/import_webcake_connections.py.
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'

/** Modules not ported yet are loaded lazily. */
const load = (name: string): Promise<any> => import(/* @vite-ignore */ `../../${name}.js`)

export const help = 'Import existing page ownership without changing orders or enabling dynamic mode.'

export interface Options {
  /** --refresh-policy: refresh connection template and dynamic-page publication flag, with audit. */
  refresh_policy?: boolean
  stdout?: CommandOutput
}

export async function handle(options: Options = {}): Promise<void> {
  const stdout = outputWrapper(options.stdout)
  const { config } = await load('webcake_test')
  const { import_existing } = await load('webcake_dynamic')
  const [connections, pages] = await import_existing(await config(), { refresh: options.refresh_policy ?? false })
  stdout.write(`Connections: ${connections}; pages: ${pages}`)
}
