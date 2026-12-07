// Port of people_domain/test_local_pilot_load.py (LocalPilotConcurrencyTests): bounded HTTP concurrency smoke test,
// not a VPS capacity or SLA certification. Python runs it on PostgreSQL only (LiveServerTestCase); here it runs only
// with TEST_PG_URL (platform/testing_pg.ts): the full ERP app (index.ts modules) listens on a local port and ten
// cookie-keeping HTTP clients log in with a password and read dashboard, tasks and people at the same time.
import { afterEach, describe, expect, it } from 'vitest'
import { identityTestApp } from '../config/testing.js'
import { modules } from '../index.js'
import { makeEmployee, makeUser } from '../platform/testing.js'
import { TEST_PG_URL, type RealPgDb, realPgDb } from '../platform/testing_pg.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { makePassword } from '@mrerp/core'

const PASSWORD = 'Test-Only-Pilot-1234!'
/** statistics.median of a sorted list. */
const median = (xs: number[]) => xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2
seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

/** urllib build_opener(HTTPCookieProcessor(CookieJar())): one cookie jar per client. */
class Opener {
  cookies = new Map<string, string>()
  constructor(private base: string) {}
  async open(path: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) {
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ')
    const r = await fetch(this.base + path, { method: init.method ?? 'GET', body: init.body,
      headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}) } })
    for (const c of r.headers.getSetCookie()) {
      const [pair] = c.split(';')
      const eq = pair.indexOf('=')
      this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim())
    }
    return { status: r.status, json: await r.json() as any }
  }
}

describe.skipIf(!TEST_PG_URL)('LocalPilotConcurrencyTests', () => {
  let db: RealPgDb | null = null
  let close: (() => Promise<void>) | null = null
  afterEach(async () => { await close?.(); close = null; await db?.drop(); db = null })

  it('test_ten_distinct_staff_sessions_read_without_cross_scope_or_http_errors', async () => {
    db = await realPgDb()
    const t = await identityTestApp(modules, { db, settings: { allowedHosts: ['127.0.0.1'] } })
    await t.run(() => seed_demo({ password: PASSWORD, stdout: { write: () => true } }))
    const q = async (sql: string, p: unknown[] = []) => (await t.db.query<any>(sql, p)).rows
    const [team] = await q("SELECT uuid FROM people_domain_team WHERE code = 'ALPHA'")
    const [creator] = await q(`SELECT e.uuid FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id
      WHERE u.username = 'leader.demo'`)
    const groups = (await q(`SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id
      JOIN auth_user u ON u.id = ug.user_id WHERE u.username = 'staff.demo'`)).map(r => r.name)
    const usernames: string[] = []
    for (let i = 0; i < 10; i++) {
      const user = await makeUser(t.db, { username: `load.fixture.${i}`, password: PASSWORD, groups })
      const employee = await makeEmployee(t.db, { code: `LOAD-${i}`, name: `Fixture ${i}`, teamId: team.uuid, userId: user, status: 'official' })
      await t.db.query(`INSERT INTO task_domain_task (created_at, updated_at, uuid, title, description, due_at, progress, status, review_note,
          version, assignee_id, creator_id, team_id)
        SELECT now(), now(), gen_random_uuid(), 'Load fixture ' || $1 || '-' || j, '', now() + interval '1 day', 0, 'in_progress', '', 1, $2, $3, $4
        FROM generate_series(0, 49) AS j`, [i, employee, creator.uuid, team.uuid])
      usernames.push(`load.fixture.${i}`)
    }
    await t.app.fastify.listen({ port: 0, host: '127.0.0.1' })
    close = () => t.app.fastify.close()
    const address = t.app.fastify.server.address() as { port: number }
    const live_server_url = `http://127.0.0.1:${address.port}`

    // threading.Barrier(10): every client is logged in before the reads start together.
    let arrived = 0
    let release!: () => void
    const barrier = new Promise<void>(r => { release = r })
    const wait = () => { if (++arrived === 10) release(); return barrier }

    async function read_session(username: string): Promise<number[]> {
      const opener = new Opener(live_server_url)
      const token = (await opener.open('/api/v1/auth/session/')).json.csrf_token
      const login = await opener.open('/api/v1/auth/login/', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD }),
        headers: { 'content-type': 'application/json', 'x-csrftoken': token, origin: live_server_url } })
      if (!login.json.authenticated) throw new Error(`Fixture session did not authenticate (${login.status}).`)
      await wait()
      const timings: number[] = []
      for (let n = 0; n < 5; n++) {
        for (const path of ['/api/v1/dashboard/', '/api/v1/tasks/tasks/', '/api/v1/people/employees/']) {
          const started = performance.now()
          const r = await opener.open(path)
          if (r.status !== 200) throw new Error(`Authenticated read failed: ${path} ${r.status}`)
          if (path === '/api/v1/tasks/tasks/' && r.json.count !== 50) throw new Error('Staff task scope leaked or omitted assigned fixtures.')
          timings.push(performance.now() - started)
        }
      }
      return timings
    }

    const timings = (await Promise.all(usernames.map(read_session))).flat().sort((a, b) => a - b)
    expect(timings.length).toBe(150)
    console.log(JSON.stringify({ local_http_concurrency: 10, fixture_tasks: 500, authenticated_reads: 150, http_errors: 0,
      p50_ms: Math.round(median(timings) * 100) / 100, p95_ms: Math.round(timings[Math.floor(timings.length * 0.95) - 1] * 100) / 100,
      max_ms: Math.round(Math.max(...timings) * 100) / 100, scope: 'isolated PostgreSQL test DB + Node erp-api; not production capacity' }))
  }, 180_000)
})
