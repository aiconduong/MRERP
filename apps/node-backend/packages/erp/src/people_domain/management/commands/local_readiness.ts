// Port of people_domain/management/commands/local_readiness.py: read-only local pilot inventory. Never a production
// approval or a data export; prints counts only (no names, no usernames).
import { accessSync, constants, statSync } from 'node:fs'
import { currentDb } from '@mrerp/core'
import { pyJsonDumpsUnicode } from '../../../../../core/src/extra/crm-sales-py.js'
import { settings } from '../../../config/settings.js'

export const help = 'Report local pilot prerequisites without changing accounts or printing personal data.'

export class CommandError extends Error {}

const isDir = (p: string) => { try { return statSync(p).isDirectory() } catch { return false } }
const writable = (p: string) => { try { accessSync(p, constants.W_OK); return true } catch { return false } }

/**
 * MigrationExecutor.migration_plan(leaf_nodes()): the Node backend has no Django migration graph. The schema is the
 * production dump, so this reports 0 (see TODO-PORT.md).
 */
async function pending_migrations(): Promise<number> {
  return 0
}

export async function handle(options: { stdout?: { write(s: string): unknown } } = {}) {
  const s = settings()
  if (!['development', 'test'].includes(s.APP_ENV)) throw new CommandError('This inventory is restricted to development/test.')
  const db = currentDb()
  const n = async (sql: string) => (await db.query<{ n: number }>(sql)).rows[0].n
  const active = `employment_status IN ('probation', 'official')`
  const report = {
    environment: s.APP_ENV,
    mock_identity: s.MOCK_IDENTITY_ENABLED,
    debug: s.DEBUG,
    database_vendor: 'postgresql',
    pending_migrations: await pending_migrations(),
    employees: await n('SELECT count(*)::int AS n FROM people_domain_employee'),
    active_employees: await n(`SELECT count(*)::int AS n FROM people_domain_employee WHERE ${active}`),
    active_without_account: await n(`SELECT count(*)::int AS n FROM people_domain_employee WHERE ${active} AND identity_user_id IS NULL`),
    active_without_team: await n(`SELECT count(*)::int AS n FROM people_domain_employee WHERE ${active} AND NOT (rank = 'ceo') AND team_id IS NULL`),
    active_teams_without_available_leader: await n(
      `SELECT count(*)::int AS n FROM people_domain_team t WHERE t.is_active AND NOT EXISTS (
         SELECT 1 FROM people_domain_teamleadership tl
         JOIN people_domain_employee e ON e.uuid = tl.leader_id
         JOIN auth_user u ON u.id = e.identity_user_id
         WHERE tl.team_id = t.uuid AND e.employment_status IN ('probation', 'official') AND u.is_active)`),
    demo_accounts: await n(`SELECT count(*)::int AS n FROM auth_user WHERE username LIKE '%.demo'`),
    media_directory_exists: isDir(s.MEDIA_ROOT),
    media_directory_writable: writable(s.MEDIA_ROOT),
    production_ready: false,
    production_blockers: [
      'Identity Provider and account lifecycle adapter have not been selected/implemented.',
      'Local Docker uses development web servers and publishes database ports.',
      'VPS capacity, HTTPS, off-host backup and operational policies need review.',
    ],
  }
  const out = options.stdout ?? process.stdout
  out.write(pyJsonDumpsUnicode(report) + '\n')
  return report
}
