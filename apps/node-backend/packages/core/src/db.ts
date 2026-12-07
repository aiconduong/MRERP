// One small SQL interface over node-postgres (production) and PGlite (tests). Plain SQL with $1 params.
// Type parsing is identical on both: int8 -> number, numeric/date/timestamp(tz) -> the raw Postgres text
// (microseconds kept), so serializers format them exactly like Django REST framework does.
import pg from 'pg'

export interface QueryResult<T> { rows: T[]; rowCount: number }
export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<QueryResult<T>>
}
export interface Db extends Queryable {
  /** Runs fn in a transaction (a savepoint when already inside one). */
  tx<T>(fn: (q: Db) => Promise<T>): Promise<T>
}

const OID = { int8: 20, numeric: 1700, date: 1082, timestamp: 1114, timestamptz: 1184, time: 1083 }
const raw = (v: string) => v
const parsers: Record<number, (v: string) => unknown> = {
  [OID.int8]: v => Number(v),
  [OID.numeric]: raw, [OID.date]: raw, [OID.timestamp]: raw, [OID.timestamptz]: raw, [OID.time]: raw,
}

class PgDb implements Db {
  constructor(private runner: pg.Pool | pg.PoolClient, private depth = 0) {}
  async query<T>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
    const r = await this.runner.query({ text: sql, values: params, types: { getTypeParser: (oid: number, fmt?: any) => parsers[oid] ?? pg.types.getTypeParser(oid, fmt) } })
    return { rows: r.rows as T[], rowCount: r.rowCount ?? 0 }
  }
  async tx<T>(fn: (q: Db) => Promise<T>): Promise<T> {
    if (this.depth > 0) {
      const sp = `sp${this.depth}`
      await this.query(`SAVEPOINT ${sp}`)
      try { const out = await fn(new PgDb(this.runner, this.depth + 1)); await this.query(`RELEASE SAVEPOINT ${sp}`); return out }
      catch (e) { await this.query(`ROLLBACK TO SAVEPOINT ${sp}`); throw e }
    }
    const client = this.runner instanceof pg.Pool ? await this.runner.connect() : this.runner as pg.PoolClient
    const inner = new PgDb(client, 1)
    try {
      await inner.query('BEGIN')
      const out = await fn(inner)
      await inner.query('COMMIT')
      return out
    } catch (e) { await inner.query('ROLLBACK').catch(() => {}); throw e }
    finally { if (this.runner instanceof pg.Pool) (client as pg.PoolClient).release() }
  }
}

export function connectPostgres(url: string, max = 10): Db & { end(): Promise<void> } {
  const pool = new pg.Pool({ connectionString: url, max, options: '-c timezone=UTC' })
  const db = new PgDb(pool) as PgDb & { end(): Promise<void> }
  db.end = () => pool.end()
  return db
}

/** PGlite-backed Db for tests (same parsers, same savepoint semantics). */
export async function pgliteDb(schemaSql: string[]): Promise<Db & { pg: any }> {
  const { PGlite, types } = await import('@electric-sql/pglite')
  const lite = new PGlite({ parsers: parsers as any })
  await lite.exec('SET timezone = \'UTC\'')
  for (const sql of schemaSql) await lite.exec(sql)
  await lite.exec("SELECT pg_catalog.set_config('search_path', 'public', false)")
  void types
  let depth = 0
  const make = (d: number): Db => ({
    async query<T>(sql: string, params: unknown[] = []) {
      const r = await lite.query<T>(sql, params)
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length }
    },
    async tx<T>(fn: (q: Db) => Promise<T>) {
      const sp = d === 0 ? null : `sp${d}`
      await lite.exec(sp ? `SAVEPOINT ${sp}` : 'BEGIN')
      depth = d + 1
      try { const out = await fn(make(d + 1)); await lite.exec(sp ? `RELEASE SAVEPOINT ${sp}` : 'COMMIT'); return out }
      catch (e) { await lite.exec(sp ? `ROLLBACK TO SAVEPOINT ${sp}` : 'ROLLBACK'); throw e }
      finally { depth = d }
    },
  })
  return Object.assign(make(0), { pg: lite })
}
