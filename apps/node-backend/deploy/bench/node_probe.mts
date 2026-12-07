// Đo thời gian Node cho bench/run.sh. Người dùng được "ép" giống DRF force_authenticate (bỏ qua session/view-as/identity
// middleware ở cả hai bên). Mỗi API chạy 8 lần, bỏ lần đầu, in trung vị (ms). Danh sách API và người ở BENCH_SPEC.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { ANONYMOUS, authUser, connectPostgres, createApp, loadSession, memoryCache, userById } from '/srv/packages/core/src/index.ts'
import { core_settings, erp_config, load_settings } from '/srv/packages/erp/src/config/settings.ts'
import { api_exception_handler } from '/srv/packages/erp/src/config/exceptions.ts'
import { CorrelationIdMiddleware } from '/srv/packages/erp/src/config/middleware.ts'
import { register } from '/srv/packages/erp/src/config/urls.ts'
const SPEC: any = JSON.parse(readFileSync(process.env.BENCH_SPEC ?? "/tmp/bench-spec.json", "utf8"))

const HOST = 'mrecom.vn'
const env = { ...process.env, MRERP_ALLOWED_HOSTS: `${process.env.MRERP_ALLOWED_HOSTS ?? ''},${HOST}` }
const s = load_settings(env)
const d = s.DATABASES.default
const db = connectPostgres(`postgres://${encodeURIComponent(d.USER ?? '')}:${encodeURIComponent(d.PASSWORD ?? '')}@${d.HOST}:${d.PORT}/${d.NAME}`, 2)
const cache = memoryCache()
const cfg = erp_config(s, cache, env)
const force = async (ctx: any, next: any) => {
  ctx.state.erp = cfg
  ctx.session = await loadSession(ctx.db, undefined, ctx.settings.secretKey)
  const id = ctx.headers['x-s3-user']
  ctx.user = id ? await authUser(ctx.db, (await userById(ctx.db, id))!) : ANONYMOUS
  ctx.realUser = ctx.user
  return next()
}
const app = createApp({ settings: core_settings(s), db, middleware: [force, CorrelationIdMiddleware], authenticate: async () => {}, errorBody: api_exception_handler, runtime: { cache, config: cfg } })
register(app, s)
await app.fastify.ready()
const q = async (sql: string) => (await db.query<any>(sql)).rows.map(r => Object.values(r)[0] as any)
const sha = (v: string) => createHash('sha256').update(v).digest('hex')
const out: Record<string, any> = { _meta: {} }
const params: Record<string, string[]> = {}
for (const [k, v] of Object.entries(SPEC.params)) params[k] = (await q(v)).map(String)
out._meta.params = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, sha(v.join('|')).slice(0, 10) + ':' + v.length]))
for (const [persona, sql] of Object.entries(SPEC.personas)) {
  const ids = await q(sql)
  if (!ids.length) { out._meta[persona] = null; continue }
  const user = (await userById(db, ids[0]))!
  out._meta[persona] = sha(user.username).slice(0, 10)
  for (const tmpl of SPEC.paths) {
    const key = Object.keys(params).find(k => tmpl.includes(`{${k}}`))
    for (const p of key ? params[key].map(v => tmpl.replace(`{${key}}`, v)) : [tmpl]) {
      try {
        const ts: number[] = []; let r: any
        for (let i = 0; i < 8; i++) { const t0 = performance.now(); r = await app.fastify.inject({ method: 'GET', url: p, headers: { host: HOST, 'x-s3-user': String(user.id) } }); ts.push(performance.now() - t0) }
        const sorted = ts.slice(1).sort((a, b) => a - b)
        out[`${persona}|${p}`] = { s: r.statusCode, ms: sorted[Math.floor(sorted.length / 2)] }
        continue
        const ct = String(r.headers['content-type'] ?? '').split(';')[0]
        let b: any
        if (ct.includes('json')) { try { b = JSON.parse(r.body || 'null') } catch { b = { sha: sha(r.body), len: r.rawPayload.length } } }
        else b = { sha: createHash('sha256').update(r.rawPayload).digest('hex'), len: r.rawPayload.length }
        out[`${persona}|${p}`] = { s: r.statusCode, ct, b }
      } catch (e: any) { out[`${persona}|${p}`] = { s: 'EXC', b: e?.constructor?.name } }
    }
  }
}
process.stdout.write('@@S3CMP@@' + JSON.stringify(out) + String.fromCharCode(10), () => process.exit(0))
