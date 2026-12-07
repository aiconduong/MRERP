// Port of leave_domain/management/commands/refresh_team_board_previews.py:
// rebuild derived Excel previews; never change source files or publication versions.
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { currentDb } from '@mrerp/core'
import { settings } from '../../../config/settings.js'
import type { TeamAttendancePublication } from '../../models.js'
import { source_available } from '../../source_retention.js'
import { sheet_preview } from '../../team_attendance.js'

export const help = 'Refresh stale Team XLSX previews from their unchanged private source.'

type Out = { write(s: string): unknown }

export async function handle(options: { stdout?: Out; stderr?: Out } = {}) {
  const stdout = options.stdout ?? process.stdout, stderr = options.stderr ?? process.stderr
  const root = path.resolve(settings().MEDIA_ROOT)
  let count = 0
  const db = currentDb()
  const items = (await db.query<TeamAttendancePublication>(
    `SELECT * FROM leave_domain_teamattendancepublication WHERE filename ILIKE '%.xlsx'`)).rows
  for (const item of items) {
    if (!source_available(item)) continue
    if (item.preview?.schema_version === 3) continue
    const source = path.resolve(root, item.storage_key)
    const rel = path.relative(root, source)
    const inside = !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
    if (!inside || !existsSync(source) || !statSync(source).isFile()) {
      stderr.write(`Missing source for publication ${item.uuid}\n`)
      continue
    }
    const preview = await sheet_preview(readFileSync(source))
    await db.query('UPDATE leave_domain_teamattendancepublication SET preview = $2 WHERE uuid = $1', [item.uuid, JSON.stringify(preview)])
    count += 1
  }
  stdout.write(`Refreshed ${count} derived previews; files and versions unchanged.\n`)
}
