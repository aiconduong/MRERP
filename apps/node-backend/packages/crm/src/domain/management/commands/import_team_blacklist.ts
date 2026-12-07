// Port of crm_domain/management/commands/import_team_blacklist.py.
// ADR-0125 phase B (user 03/12/2026): the Thai/Malay/Trend order files' `sdt` tab loaded once into each Team's list;
// asked how, the user chose "Nạp một lần từ file".
//
// Adds the numbers of a private text file (one per line, column A of the `sdt` tab) to one Team's list. Only adds: a
// number already listed stays, nothing is removed. Dry run unless --commit. Phones never printed; the file is not kept.
import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { atomic, currentDb, now } from '@mrerp/core'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { pyDecodeUtf8, pySplitlines, pyStrip, pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { blacklist_keys } from '../../sheet_backfill.js'

export const help = "ADR-0125: add the numbers of a text file to one Team's blacklist (dry run unless --commit)."

export interface Options { team: string; file: string; commit?: boolean; stdout?: CommandOutput }

export async function handle(o: Options): Promise<void> {
  const stdout = outputWrapper(o.stdout)
  let team: string
  try {
    team = pyUUID(o.team)
  } catch {
    throw new CommandError('Team UUID không hợp lệ.')
  }
  const info = await stat(o.file).catch(() => null)
  if (!info || !info.isFile() || info.size > 5 * 1024 * 1024) throw new CommandError('Không đọc được file (tối đa 5 MB).')
  const lines = pySplitlines(pyDecodeUtf8(await readFile(o.file), { sig: true }))
  const keys: Set<string> = new Set(await blacklist_keys(lines.map(line => [pyStrip(line.split(',')[0].split('\t')[0])])))
  if (!keys.size) throw new CommandError('File không có số điện thoại nào; không làm gì.')
  const current = new Set((await currentDb().query<{ key: string }>('SELECT key FROM crm_domain_teamphoneblock WHERE team_uuid = $1', [team])).rows.map(r => r.key))
  const added = [...keys].filter(k => !current.has(k))
  const both = [...keys].filter(k => current.has(k)).length
  stdout.write(`Đọc ${lines.length} dòng · ${keys.size} số hợp lệ · đã có ${both} · thêm mới ${added.length}`
    + (o.commit ? '' : ' (chạy thử, chưa ghi gì)'))
  if (!o.commit || !added.length) return
  await atomic(async () => {
    const db = currentDb()
    const at = now().toISOString()
    for (const k of added) {
      await db.query(`INSERT INTO crm_domain_teamphoneblock (team_uuid, key, first_seen_at, source_id) VALUES ($1, $2, $3, NULL)
        ON CONFLICT DO NOTHING`, [team, k, at])
    }
    await db.query(
      `INSERT INTO crm_domain_audit (uuid, actor_uuid, action, kind, object_uuid, before, after, reason, created_at)
       VALUES ($1, '00000000-0000-0000-0000-000000000000', 'team_blacklist.imported', 'webcake', $2, '{}', $3, $4, $5)`,
      [randomUUID(), team, JSON.stringify({ team_uuid: team, read: keys.size, added: added.length, total: current.size + added.length }),
        'ADR-0125 nạp một lần từ file tab sdt', at])
  })
  stdout.write(`Đã thêm ${added.length} số; Team có ${current.size + added.length} số.`)
}
