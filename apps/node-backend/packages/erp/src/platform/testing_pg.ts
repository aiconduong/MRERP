// Real PostgreSQL for the tests that need row locks between connections (Django's TransactionTestCase concurrency
// tests). PGlite has one connection, so those tests are skipped unless TEST_PG_URL points at a throwaway Postgres
// server (never prod): each realPgDb() creates its own database there with the ERP (or CRM) schema, and drop() removes it.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { type Db, connectPostgres } from '@mrerp/core'

const SCHEMA = fileURLToPath(new URL('../../../../schema/', import.meta.url))

export const TEST_PG_URL = process.env.TEST_PG_URL ?? ''

export interface RealPgDb extends Db {
  /** Closes the pool and drops the database (call in afterAll / afterEach). */
  drop(): Promise<void>
}

async function admin<T>(fn: (c: pg.Client) => Promise<T>, url = TEST_PG_URL): Promise<T> {
  const c = new pg.Client({ connectionString: url })
  await c.connect()
  try { return await fn(c) } finally { await c.end() }
}

/** The ERP schema by default; CRM tests pass crmSchema (crm.sql + the WriteLock rows its migrations seed). */
export const erpSchema = () => [readFileSync(SCHEMA + 'erp.sql', 'utf8'), readFileSync(SCHEMA + 'erp-reference.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-actions.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-group.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-list.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-tag-all.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-live.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-more.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-fade.sql', 'utf8'), readFileSync(SCHEMA + 'erp-wall.sql', 'utf8'), readFileSync(SCHEMA + 'erp-feed-interactions.sql', 'utf8'), readFileSync(SCHEMA + 'erp-work.sql', 'utf8'), readFileSync(SCHEMA + 'erp-notes.sql', 'utf8'), readFileSync(SCHEMA + 'erp-org-chart.sql', 'utf8'), readFileSync(SCHEMA + 'erp-leave-hr-follower.sql', 'utf8'), readFileSync(SCHEMA + 'erp-leave-hr-follower-list.sql', 'utf8'), readFileSync(SCHEMA + 'erp-calendar-repeat.sql', 'utf8'), readFileSync(SCHEMA + 'erp-star-wallets.sql', 'utf8'), readFileSync(SCHEMA + 'erp-star-one-wallet.sql', 'utf8'), readFileSync(SCHEMA + 'erp-hire-details.sql', 'utf8'), readFileSync(SCHEMA + 'erp-employee-contact.sql', 'utf8'), readFileSync(SCHEMA + 'erp-profile-approval.sql', 'utf8'), readFileSync(SCHEMA + 'erp-employee-avatar.sql', 'utf8'), readFileSync(SCHEMA + 'erp-start-screen.sql', 'utf8'), readFileSync(SCHEMA + 'erp-push.sql', 'utf8'), readFileSync(SCHEMA + 'erp-role-matrix.sql', 'utf8'), readFileSync(SCHEMA + 'erp-reports.sql', 'utf8'), readFileSync(SCHEMA + 'erp-calendar-checkin.sql', 'utf8')]
export const crmSchema = () => [readFileSync(SCHEMA + 'crm.sql', 'utf8'), readFileSync(SCHEMA + 'crm-page-owner.sql', 'utf8'), 'INSERT INTO public.crm_domain_writelock (id) VALUES (1), (2) ON CONFLICT DO NOTHING;']

export async function realPgDb(schema: string[] = erpSchema()): Promise<RealPgDb> {
  if (!TEST_PG_URL) throw new Error('TEST_PG_URL is not set')
  const name = `mrerp_test_${randomUUID().replace(/-/g, '')}`
  await admin(c => c.query(`CREATE DATABASE ${name}`))
  const url = new URL(TEST_PG_URL)
  url.pathname = `/${name}`
  try {
    // On a connection of its own: the pg_dump schema empties search_path for the session that loads it.
    await admin(async c => { for (const sql of schema) await c.query(sql) }, url.toString())
  } catch (e) {
    await admin(c => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`))
    throw e
  }
  const db = connectPostgres(url.toString())
  return Object.assign(db, {
    async drop() {
      await db.end()
      await admin(c => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`))
    },
  })
}
