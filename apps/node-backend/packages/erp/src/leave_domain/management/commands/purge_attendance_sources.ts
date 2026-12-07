// Port of leave_domain/management/commands/purge_attendance_sources.py
import { purge_expired_sources } from '../../source_retention.js'

export const help = 'Remove attendance source files older than three calendar months; retain workdays/history.'

export class CommandError extends Error {}

/** argparse: --dry-run (store_true), --limit (int, default 500) */
export function parse_args(argv: string[]): { dry_run: boolean; limit: number } {
  const out = { dry_run: false, limit: 500 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') out.dry_run = true
    else if (a === '--limit' || a.startsWith('--limit=')) {
      const v = a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[++i]
      if (v === undefined || !/^\s*[+-]?\d+\s*$/.test(v)) throw new CommandError(`argument --limit: invalid int value: '${v ?? ''}'`)
      out.limit = Number(v)
    } else throw new CommandError(`unrecognized arguments: ${a}`)
  }
  return out
}

export async function handle(options: { dry_run?: boolean; limit?: number; stdout?: { write(s: string): unknown } } = {}) {
  const limit = options.limit ?? 500
  if (!(1 <= limit && limit <= 500)) throw new CommandError('Limit must be between 1 and 500.')
  const report = await purge_expired_sources({ dry_run: options.dry_run ?? false, limit })
  const out = options.stdout ?? process.stdout
  // json.dumps(report): ", " and ": " separators.
  out.write(`{${Object.entries(report).map(([k, v]) => `${JSON.stringify(k)}: ${v}`).join(', ')}}\n`)
  if (report.failed) throw new CommandError('Some source files were not cleaned. Inspect worker logs; retry is safe.')
  return report
}
