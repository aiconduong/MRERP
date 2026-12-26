// Chạy trọn đường lên web thật với docker, curl giả và một repo Git tạm. node --test ops/len-prod/len-prod.test.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { after, test } from 'node:test'

const HERE = import.meta.dirname, MJS = join(HERE, '../../scripts/len-prod.mjs')
const ERP = ['backend', 'worker', 'beat']
const CRM = ['crm-backend', 'crm-worker', 'crm-beat', 'google-sync-worker', 'report-warmer', 'shopee-sync-worker', 'webcake-history-worker', 'webcake-webhook-worker']
const u = (p) => p.replaceAll('\\', '/').replace(/^([A-Z]):/i, (_, d) => `/${d.toLowerCase()}`)
const BASH = process.env.BASH_TEST ?? 'bash'
const tam = []
after(() => tam.forEach((d) => rmSync(d, { recursive: true, force: true })))

const dung = () => {
  const T = mkdtempSync(join(tmpdir(), 'len-prod-test-')); tam.push(T)
  const H = join(T, 'h'), R = join(T, 'repo'), B = join(T, 'bin'), F = join(T, 'docker.json'), SITE = join(T, 'site')
  for (const d of [H, R, B, join(T, 'rel')]) mkdirSync(d, { recursive: true })
  for (const f of ['chung.sh', 'nhan-prod.sh', 'ghi-nhan.sh', 'chay-sql.sh', 'thu-vien.Dockerfile']) copyFileSync(join(HERE, f), join(H, f))
  const lenh = (n, s) => { writeFileSync(join(B, n), `#!/bin/bash\n${s}\n`); chmodSync(join(B, n), 0o755) }
  lenh('docker', `exec node -- '${u(join(HERE, 'docker-gia.mjs'))}' "$@"`)
  lenh('curl', `cat '${u(SITE)}'`); writeFileSync(SITE, '200')
  if (process.platform === 'win32') lenh('flock', 'exit 0')
  const g = (...a) => execFileSync('git', a, { cwd: R, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'core.autocrlf', 'false')
  const ghi = (files) => {
    for (const [p, t] of Object.entries(files)) { mkdirSync(dirname(join(R, p)), { recursive: true }); writeFileSync(join(R, p), t) }
    g('add', '-A'); g('commit', '-qm', 'x'); g('update-ref', 'refs/remotes/origin/main', 'HEAD'); return g('rev-parse', 'HEAD')
  }
  const BE = 'apps/node-backend', FE = 'apps/mrerp/frontend'
  const c0 = ghi({
    [`${BE}/package.json`]: '{}', [`${BE}/package-lock.json`]: '{}', [`${BE}/tsconfig.json`]: '{}',
    [`${BE}/packages/core/src/a.ts`]: '1', [`${BE}/packages/erp/src/index.ts`]: '1', [`${BE}/packages/crm/src/index.ts`]: '1',
    [`${BE}/services/workers/src/main.ts`]: '1', [`${BE}/services/shopee-reader/src/server.ts`]: '1', [`${BE}/schema/erp-cu.sql`]: 'SELECT 1;',
    [`${FE}/src/App.tsx`]: '1', 'docs/a.md': '1',
  })
  const env = (x = {}) => ({
    ...process.env, PATH: `${B}${delimiter}${process.env.PATH}`, DOCKER_GIA: F, LEN_PROD_REPO: R, LEN_PROD_HOME: u(H), LEN_PROD_RELEASE: u(join(T, 'rel')),
    LEN_PROD_WAIT: '1', LEN_PROD_SETTLE: '0', LEN_PROD_SSH: JSON.stringify([BASH, u(join(T, 'ssh.sh'))]), ...x,
  })
  writeFileSync(join(T, 'ssh.sh'), `SSH_ORIGINAL_COMMAND="$1" exec bash '${u(join(H, 'nhan-prod.sh'))}'\n`)
  const chay = (cmd, a, x) => { const r = spawnSync(cmd, a, { env: env(x), encoding: 'utf8', cwd: R }); return { ma: r.status, ra: `${r.stdout}${r.stderr}` } }
  const sh = (f, ...a) => chay(BASH, [u(join(H, f)), ...a])
  const doc = () => JSON.parse(readFileSync(F, 'utf8')), sua = (f) => { const s = doc(); f(s); writeFileSync(F, JSON.stringify(s)) }
  const anh = (n) => (n === 'frontend' ? 'mrerp-frontend' : 'mrerp-node') + `:main-${c0.slice(0, 7)}`
  const may = Object.fromEntries([...ERP, ...CRM, 'frontend'].map((s) => [s, { image: anh(s), hash: `h-${s}` }]))
  writeFileSync(F, JSON.stringify({ may, hong: [], anh: [anh('backend'), anh('frontend')] }))
  const sha = (t) => execFileSync(BASH, ['-c', 'sha256sum | cut -d" " -f1'], { input: t, encoding: 'utf8' }).trim()
  writeFileSync(join(H, 'sql-da-chay'), `${sha('SELECT 1;')} erp-cu.sql\n`)
  for (const n of ['erp', 'crm', 'frontend', 'reader']) { const r = sh('ghi-nhan.sh', n, c0); assert.equal(r.ma, 0, r.ra) }
  const len = (commit) => {
    const P = mkdtempSync(join(T, 'goi-')); mkdirSync(join(P, 'frontend/dist'), { recursive: true })
    writeFileSync(join(P, 'frontend/dist/index.html'), 'x'); writeFileSync(join(P, 'frontend/production-server.mjs'), 'x')
    g('checkout', '-q', commit); cpSync(join(R, BE), join(P, 'node'), { recursive: true }); g('checkout', '-q', 'main')
    execFileSync('tar', ['czf', 'goi.tar.gz', 'frontend', 'node'], { cwd: P })
    return chay(process.execPath, [MJS, 'len', join(P, 'goi.tar.gz'), commit])
  }
  const chayAnh = (...s) => [...new Set(s.map((x) => doc().may[x].image))]
  const trang = () => Object.fromEntries(readFileSync(join(H, 'trang-thai'), 'utf8').trim().split('\n').map((l) => l.split(' ').slice(0, 2)))
  return { T, H, BE, FE, SITE, c0, ghi, g, len, sh, doc, sua, anh, chayAnh, trang, mjs: (...a) => chay(process.execPath, [MJS, ...a]), gh: (c, n = 'node') => `mrerp-${n}:gh-${c.slice(0, 12)}` }
}

test('lên thành công: cả nhóm ERP cùng một image, nhóm khác giữ nguyên, rồi quay lui', () => {
  const x = dung(), c = x.ghi({ [`${x.BE}/packages/erp/src/index.ts`]: '2' })
  const r = x.len(c); assert.equal(r.ma, 0, r.ra); assert.match(r.ra, /XONG: erp đang chạy/)
  assert.deepEqual(x.chayAnh(...ERP), [x.gh(c)]); assert.deepEqual(x.chayAnh(...CRM), [x.anh('backend')])
  assert.deepEqual(x.trang(), { erp: c, crm: x.c0, frontend: x.c0, reader: x.c0 })
  assert.match(x.len(c).ra, /không có phần nào/)
  const l = x.mjs('lui'); assert.equal(l.ma, 0, l.ra)
  assert.deepEqual(x.chayAnh(...ERP), [x.anh('backend')]); assert.equal(x.trang().erp, x.c0)
  assert.notEqual(x.mjs('lui').ma, 0)
})

test('phần dùng chung và giao diện đổi: máy chủ trước, giao diện sau, xóa báo cáo tính sẵn', () => {
  const x = dung(), c = x.ghi({ [`${x.BE}/packages/core/src/a.ts`]: '2', [`${x.FE}/src/App.tsx`]: '2' })
  const r = x.len(c); assert.equal(r.ma, 0, r.ra)
  assert.deepEqual(x.chayAnh(...ERP, ...CRM), [x.gh(c)]); assert.deepEqual(x.chayAnh('frontend'), [x.gh(c, 'frontend')])
  assert.deepEqual(x.doc().doi.map((d) => d.split(' ')[0]), [...ERP, ...CRM, 'frontend'])
  assert.ok(x.doc().nhat.some((n) => n.includes('published-report')))
})

test('việc nền hỏng thì mọi thứ đã đổi về bản cũ', () => {
  const x = dung(), c = x.ghi({ [`${x.BE}/packages/core/src/a.ts`]: '2' })
  x.sua((s) => { s.hong = [`crm-beat ${x.gh(c)}`] })
  const r = x.len(c); assert.notEqual(r.ma, 0); assert.match(r.ra, /web thật đã về bản cũ/)
  assert.deepEqual(x.chayAnh(...ERP, ...CRM), [x.anh('backend')]); assert.equal(x.trang().erp, x.c0)
  assert.equal(x.mjs('ban').ra.includes("lech: ''"), true)
})

test('trang chủ không trả 200 thì quay lui', () => {
  const x = dung(), c = x.ghi({ [`${x.FE}/src/App.tsx`]: '2' }); writeFileSync(x.SITE, '502')
  const r = x.len(c); assert.notEqual(r.ma, 0); assert.match(r.ra, /đã về bản cũ/); assert.deepEqual(x.chayAnh('frontend'), [x.anh('frontend')])
})

test('SQL chưa chạy thì dừng trước khi đổi gì, chạy SQL xong thì lên được', () => {
  const x = dung(), c = x.ghi({ [`${x.BE}/schema/erp-moi.sql`]: 'SELECT 2;', [`${x.BE}/packages/erp/src/index.ts`]: '2' })
  const r = x.len(c); assert.notEqual(r.ma, 0); assert.match(r.ra, /chay-sql\.sh erp-moi\.sql/); assert.equal(x.doc().doi, undefined)
  x.sua((s) => { s.dumpHong = true }); assert.match(x.sh('chay-sql.sh', 'erp-moi.sql').ra, /sao lưu hỏng/); assert.ok(existsSync(join(x.H, 'cho-chay/erp-moi.sql')))
  x.sua((s) => { s.dumpHong = false }); const q = x.sh('chay-sql.sh', 'erp-moi.sql'); assert.equal(q.ma, 0, q.ra)
  const l = x.len(c); assert.equal(l.ma, 0, l.ra); assert.deepEqual(x.chayAnh(...ERP), [x.gh(c)])
})

test('SQL lỗi thì không ghi nhận là đã chạy', () => {
  const x = dung(), c = x.ghi({ [`${x.BE}/schema/crm-moi.sql`]: 'LOI' }); x.len(c)
  assert.match(x.sh('chay-sql.sh', 'crm-moi.sql').ra, /SQL lỗi/); assert.doesNotMatch(readFileSync(join(x.H, 'sql-da-chay'), 'utf8'), /crm-moi/)
})

test('cấu hình compose lệch thì dừng trước khi đổi gì', () => {
  const x = dung(), c = x.ghi({ [`${x.BE}/packages/erp/src/index.ts`]: '2' }); x.sua((s) => { s.hashMoi = { beat: 'khac' } })
  const r = x.len(c); assert.notEqual(r.ma, 0); assert.match(r.ra, /cấu hình compose của beat/); assert.equal(x.doc().doi, undefined)
})

test('đổi bản bằng tay mà chưa ghi nhận thì dừng', () => {
  const x = dung(), c = x.ghi({ [`${x.BE}/packages/erp/src/index.ts`]: '2' }); x.sua((s) => { s.may.worker.image = 'mrerp-node:tay' })
  const r = x.len(c); assert.notEqual(r.ma, 0); assert.match(r.ra, /worker=mrerp-node:tay/)
  assert.notEqual(x.sh('ghi-nhan.sh', 'erp', c).ma, 0) // cả nhóm chưa cùng image
})

test('tài liệu, test không lên; commit cũ không hạ cấp; bộ đọc phải làm tay; commit ngoài main bị từ chối', () => {
  const x = dung(), d = x.ghi({ 'docs/a.md': '2', [`${x.BE}/packages/erp/src/a.test.ts`]: '2', [`${x.FE}/e2e/a.spec.ts`]: '1' })
  assert.match(x.len(d).ra, /không có phần nào/)
  const m = x.ghi({ [`${x.BE}/packages/erp/src/index.ts`]: '3' }); assert.equal(x.len(m).ma, 0); assert.match(x.len(d).ra, /không có phần nào/)
  assert.deepEqual(x.chayAnh(...ERP), [x.gh(m)])
  const b = x.ghi({ [`${x.BE}/services/shopee-reader/src/server.ts`]: '2', [`${x.BE}/packages/erp/src/index.ts`]: '4' }), r = x.len(b)
  assert.notEqual(r.ma, 0); assert.match(r.ra, /bộ đọc/); assert.deepEqual(x.chayAnh(...ERP), [x.gh(m)])
  x.g('checkout', '-qb', 'khac'); writeFileSync(join(x.T, 'repo/docs/a.md'), 'z'); x.g('commit', '-qam', 'k')
  assert.match(x.mjs('len', 'goi', x.g('rev-parse', 'HEAD')).ra, /chưa có trong main/)
})

test('khóa của GitHub không gọi được lệnh lạ', () => {
  const x = dung()
  for (const l of ['ghi-nhan erp', 'bash', `len ${x.c0} erp=${x.c0};id`, `len ${x.c0} erp=${x.c0} x`, 'lui x', ''])
    assert.notEqual(spawnSync(BASH, [u(join(x.H, 'nhan-prod.sh'))], { env: { ...process.env, LEN_PROD_HOME: u(x.H), SSH_ORIGINAL_COMMAND: l } }).status, 0, l)
})
